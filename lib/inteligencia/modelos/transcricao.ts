import type { IdProvedor, ModelUsage } from "../contratos.ts";
import type { Ambiente } from "../flags.ts";
import { TTL_RESERVA_MS, periodosDe, planejarReserva, type OrcamentoConfigurado, type RegistroUso } from "./orcamento.ts";
import { detalheDoErro } from "./openai-compativel.ts";
import { custoPorMinutos, type TabelaPrecos } from "./precos.ts";
import { ErroModelo, type Buscador } from "./tipos.ts";

/**
 * Wall-e A1: transcrição do áudio que o cliente mandou no WhatsApp (workload TRANSCREVER_AUDIO).
 *
 * - O áudio chega aqui já baixado (bytes em memória) e sai só para o provedor; nada é gravado.
 * - O provedor de TRANSCRIÇÃO é um papel próprio (decisão de 29/11/2026), separado do provedor de conversa: nunca lê
 *   AI_PROVIDER_PRIMARY nem o roteador. AI_TRANSCRIPTION_PROVIDER (ausente = OPENAI) escolhe o adaptador no mapa
 *   ADAPTADORES_TRANSCRICAO; AI_TRANSCRIPTION_MODEL (ausente = gpt-transcribe) é o modelo. Valor desconhecido,
 *   provedor sem adaptador (hoje DEEPSEEK), modelo inválido ou sem a chave do próprio provedor ⇒ indisponível (o áudio
 *   vai para a equipe), nunca erro. Novo provedor = um arquivo com a fábrica + uma entrada no mapa. FAKE só nos testes
 *   (injetado; nunca escolhido pela variável).
 * - Cobrança por minuto (`porMinuto` em AI_PRICING_JSON). Sem `porMinuto` a transcrição é SEMPRE recusada, qualquer que
 *   seja o orçamento; sem teto de CUSTO aplicável à empresa/capacidade também (tokens 0 não limitariam nada).
 * - Reserva antes da chamada: 1 token (a 055a exige tokens > 0) e o custo de 60 s. O uso fica com tokens 0/0 e o custo
 *   segundos medidos no Ogg/Opus. Só aceita uma duração local de até 60 s antes da reserva e do envio.
 *   Duração maior informada pelo provedor recusa o texto.
 * - Sem retry: qualquer falha devolve uma causa fechada e o chamador encaminha a conversa para a equipe.
 */

export const SEGUNDOS_MAXIMOS_AUDIO = 60;
export const BYTES_MAXIMOS_AUDIO = 1024 * 1024;
export const TEXTO_MAXIMO_TRANSCRICAO = 4000;
/**
 * Prazo padrão da chamada de transcrição (áudio de até 1 MiB / 60 s). Cabe no lote do worker: a transcrição é uma tarefa
 * própria (download de até 8 s + 20 s), que começa no máximo aos 30 s do lote e termina antes dos 60 s do chamador.
 */
export const PRAZO_TRANSCRICAO_MS = 20_000;
const MAX_CORPO_RESPOSTA = 64 * 1024;
const MODELO_VALIDO = /^[A-Za-z0-9._:\-/]{1,120}$/;

/** Variáveis próprias da transcrição (não as da conversa). */
export const VARIAVEL_PROVEDOR_TRANSCRICAO = "AI_TRANSCRIPTION_PROVIDER";
export const VARIAVEL_MODELO_TRANSCRICAO = "AI_TRANSCRIPTION_MODEL";
export const PROVEDOR_TRANSCRICAO_PADRAO = "OPENAI";
export const MODELO_TRANSCRICAO_PADRAO = "gpt-transcribe";

/** Modelo de transcrição configurado (ausente = padrão); fora do formato ⇒ null (indisponível). */
export function modeloDeTranscricao(env: Ambiente): string | null {
  const m = env[VARIAVEL_MODELO_TRANSCRICAO]?.trim() ?? MODELO_TRANSCRICAO_PADRAO;
  return MODELO_VALIDO.test(m) ? m : null;
}

export type AudioParaTranscrever = { bytes: Uint8Array; mime: string | null };

/** Resposta bruta do provedor: texto e duração (segundos) informada; null = não informada. */
export type TranscricaoBruta = { texto: string; segundos: number | null; modelo: string };

export interface TranscritorAudio {
  readonly id: IdProvedor;
  /** Modelo configurado ou null. Nenhum nome de modelo é inventado no código. */
  modelo(): string | null;
  disponivel(): boolean;
  /** Lança ErroModelo classificado (nunca com corpo, chave ou áudio na mensagem). */
  transcrever(audio: AudioParaTranscrever, modelo: string, sinal: AbortSignal): Promise<TranscricaoBruta>;
}

/** Formatos que o endpoint aceita, pelo tipo que a Meta informa (parâmetros como "; codecs=opus" são ignorados). */
const EXTENSOES: Readonly<Record<string, string>> = {
  "audio/ogg": "ogg", "audio/opus": "ogg", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/mp4": "m4a", "audio/m4a": "m4a",
  "audio/x-m4a": "m4a", "audio/wav": "wav", "audio/x-wav": "wav", "audio/webm": "webm",
};

export function extensaoDoAudio(mime: string | null): string | null {
  const base = mime?.split(";")[0]?.trim().toLowerCase() ?? "";
  return Object.hasOwn(EXTENSOES, base) ? EXTENSOES[base] : null;
}

function baseSegura(valor: string | undefined, padrao: string) {
  try {
    const url = new URL(valor?.trim() || padrao);
    return url.protocol === "https:" ? url.toString().replace(/\/+$/, "") : null;
  } catch {
    return null;
  }
}

/** Lê no máximo `max` bytes; acima disso, null (não interpreta). */
async function lerLimitado(resposta: Response, max: number): Promise<string | null> {
  if (!resposta.body) return "";
  const leitor = resposta.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) return null;
      partes.push(value);
    }
  } finally {
    if (total > max) await leitor.cancel().catch(() => undefined);
    else leitor.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) { bytes.set(p, pos); pos += p.byteLength; }
  return new TextDecoder().decode(bytes);
}

/**
 * Duração de um Ogg/Opus pelo próprio arquivo: granule da última página do fluxo (48 kHz) menos o pre-skip do OpusHead.
 * Aceita a ausência da marca de fim se o arquivo termina no limite da última página e sem pacote pendente.
 * Exige continuidade dos pacotes e avanço do granule nas páginas de áudio que concluem pacotes sem a marca de fim.
 * O granule da última página precisa ser válido para medir o fluxo inteiro.
 * Recusa outros contêineres, páginas truncadas e mais de um fluxo lógico. Não valida CRC nem decodifica as amostras.
 */
export function duracaoOggOpus(bytes: Uint8Array): number | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 27) return null;
  const serial = v.getUint32(14, true);
  let preSkip = 0;
  let granule = 0n;
  let ultimoGranuleValido = 0n;
  let fimDoFluxo = false;
  let pacotePendente = false;
  let antesDoAudio = true;
  for (let p = 0; p < bytes.length;) {
    if (fimDoFluxo || p + 27 > bytes.length || v.getUint32(p) !== 0x4f676753 || bytes[p + 4] !== 0 || v.getUint32(p + 14, true) !== serial) return null;
    const flags = bytes[p + 5];
    if (((flags & 2) !== 0) !== (p === 0)) return null;
    const segmentos = bytes[p + 26];
    const continuaPacote = (flags & 1) !== 0;
    if (continuaPacote !== (segmentos > 0 && pacotePendente)) return null;
    const inicio = p + 27 + segmentos;
    if (inicio > bytes.length) return null;
    let fim = inicio;
    let pacotesConcluidos = 0;
    for (let i = p + 27; i < inicio; i++) {
      const tamanho = bytes[i];
      // O OpusHead ocupa sozinho a primeira página.
      if (p === 0 && i < inicio - 1 && tamanho < 255) return null;
      if (tamanho < 255) pacotesConcluidos++;
      fim += tamanho;
    }
    if (fim > bytes.length) return null;
    // O OpusTags é o primeiro pacote após o OpusHead e pode continuar em outras páginas.
    const paginaOpusTags: boolean = p !== 0 && antesDoAudio && segmentos > 0 && (continuaPacote || (
      bytes[p + 27] >= 8 && new TextDecoder().decode(bytes.subarray(inicio, inicio + 8)) === "OpusTags"
    ));
    const audioConcluido = p !== 0 && pacotesConcluidos > Number(paginaOpusTags);
    if (p !== 0 && segmentos > 0) antesDoAudio = paginaOpusTags && pacotesConcluidos === 0;
    if (segmentos > 0) pacotePendente = bytes[inicio - 1] === 255;
    if (p === 0) {
      const tamanho = fim - inicio;
      if (pacotePendente || tamanho < 19 || new TextDecoder().decode(bytes.subarray(inicio, inicio + 8)) !== "OpusHead") return null;
      const versao = bytes[inicio + 8];
      const canais = bytes[inicio + 9];
      const familia = bytes[inicio + 18];
      if (versao >= 16 || canais === 0) return null;

      let tamanhoMinimo = 19;
      if (familia === 0) {
        if (canais > 2) return null;
      } else {
        if (tamanho < 21 || (familia === 1 && canais > 8)) return null;
        if (familia === 2 || familia === 3) {
          // Uma ordem ambissônica completa tem (ordem + 1)² canais, com par estéreo opcional.
          if (!Number.isInteger(Math.sqrt(canais)) && !(canais >= 3 && Number.isInteger(Math.sqrt(canais - 2)))) return null;
        }
        const fluxos = bytes[inicio + 19];
        const acoplados = bytes[inicio + 20];
        const canaisCodificados = fluxos + acoplados;
        if (fluxos === 0 || acoplados > fluxos || canaisCodificados > 255) return null;

        // A família 3 usa uma matriz de coeficientes de 16 bits no lugar da tabela de canais.
        tamanhoMinimo = 21 + (familia === 3 ? 2 * canais * canaisCodificados : canais);
        if (tamanho < tamanhoMinimo) return null;
        if (familia !== 3) {
          for (let i = inicio + 21; i < inicio + tamanhoMinimo; i++) {
            if (bytes[i] !== 255 && bytes[i] >= canaisCodificados) return null;
          }
        }
      }
      if (versao <= 1 && tamanho !== tamanhoMinimo) return null;
      preSkip = v.getUint16(inicio + 10, true);
    }
    granule = v.getBigInt64(p + 6, true);
    fimDoFluxo = (flags & 4) !== 0;
    if (granule === -1n && pacotesConcluidos > 0) return null;
    if (granule !== -1n) {
      if (granule < ultimoGranuleValido) return null;
      if (audioConcluido && !fimDoFluxo && granule === ultimoGranuleValido) return null;
      ultimoGranuleValido = granule;
    }
    p = fim;
  }
  const amostras = granule - BigInt(preSkip);
  if ((!fimDoFluxo && pacotePendente) || amostras <= 0n) return null;
  return Number(amostras) / 48_000;
}

/** Duração informada: `duration` (verbose_json) ou `usage` do tipo duração. Ausente ou inválida ⇒ null. */
function duracaoInformada(dados: Record<string, unknown>): number | null {
  const valida = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
  const direta = valida(dados.duration);
  if (direta !== null) return direta;
  const uso = dados.usage;
  if (uso && typeof uso === "object" && (uso as Record<string, unknown>).type === "duration") return valida((uso as Record<string, unknown>).seconds);
  return null;
}

/**
 * Base efetiva da transcrição pela OpenAI: AI_OPENAI_BASE_URL (vazia/ausente = API oficial), só HTTPS; senão null.
 * É a MESMA leitura que o transcritor usa para enviar o áudio; a conferência de publicação confere a origem por ela.
 */
export function baseDaTranscricaoOpenAI(env: Ambiente): string | null {
  return baseSegura(env.AI_OPENAI_BASE_URL, "https://api.openai.com/v1");
}

function adicionarIdiomasGptTranscribe(formulario: FormData): void {
  // O multipart usa um campo languages[] por código de idioma.
  formulario.append("languages[]", "pt");
}

export function criarTranscritorOpenAI(env: Ambiente, buscar: Buscador): TranscritorAudio {
  const chave = env.OPENAI_API_KEY?.trim() ?? "";
  const base = baseDaTranscricaoOpenAI(env);
  return {
    id: "OPENAI",
    modelo: () => modeloDeTranscricao(env),
    disponivel: () => chave.length >= 20 && base !== null,
    async transcrever(audio, nomeModelo, sinal) {
      if (chave.length < 20 || !base) throw new ErroModelo("SEM_CHAVE", false);
      const extensao = extensaoDoAudio(audio.mime);
      if (!extensao) throw new ErroModelo("SEM_MODELO", false);
      const formulario = new FormData();
      const copia = new Uint8Array(audio.bytes.byteLength);
      copia.set(audio.bytes);
      formulario.append("file", new Blob([copia.buffer], { type: audio.mime?.split(";")[0]?.trim() || "application/octet-stream" }), `audio.${extensao}`);
      formulario.append("model", nomeModelo);
      if (nomeModelo.startsWith("gpt-transcribe")) {
        adicionarIdiomasGptTranscribe(formulario);
      } else {
        // whisper-1 informa a duração em verbose_json. Nos outros modelos deste ramo, ela pode vir em `usage`.
        formulario.append("response_format", nomeModelo.startsWith("whisper") ? "verbose_json" : "json");
        formulario.append("language", "pt");
      }
      let resposta: Response;
      try {
        resposta = await buscar(`${base}/audio/transcriptions`, { method: "POST", redirect: "error", headers: { authorization: `Bearer ${chave}` }, body: formulario, signal: sinal });
      } catch {
        if (sinal.aborted) throw new ErroModelo("TIMEOUT", false);
        throw new ErroModelo("REDE", false);
      }
      if (!resposta.ok) {
        const detalhe = await detalheDoErro(resposta);
        throw new ErroModelo(resposta.status >= 500 ? "HTTP_5XX" : "HTTP_4XX", false, { detalhe });
      }
      let dados: Record<string, unknown>;
      try {
        const bruto = await lerLimitado(resposta, MAX_CORPO_RESPOSTA);
        if (bruto === null) throw new Error("grande");
        const lido = JSON.parse(bruto) as unknown;
        if (!lido || typeof lido !== "object") throw new Error("formato");
        dados = lido as Record<string, unknown>;
      } catch {
        // Corpo ilegível: não dá para saber a duração ⇒ uso desconhecido.
        throw new ErroModelo("RESPOSTA_INVALIDA", false);
      }
      return { texto: typeof dados.text === "string" ? dados.text : "", segundos: duracaoInformada(dados), modelo: nomeModelo };
    },
  };
}

/** Só para testes: devolve o que o roteiro mandar (ou lança o ErroModelo do roteiro). */
export function criarTranscritorFake(roteiro: (audio: AudioParaTranscrever) => TranscricaoBruta | ErroModelo, modelo = "transcricao-fake"): TranscritorAudio & { chamadas: AudioParaTranscrever[] } {
  const chamadas: AudioParaTranscrever[] = [];
  return {
    id: "FAKE",
    chamadas,
    modelo: () => modelo,
    disponivel: () => true,
    async transcrever(audio) {
      chamadas.push(audio);
      const r = roteiro(audio);
      if (r instanceof ErroModelo) throw r;
      return r;
    },
  };
}

export type FabricaTranscritor = (env: Ambiente, buscar: Buscador) => TranscritorAudio;

/** Adaptadores de transcrição por provedor. DEEPSEEK não transcreve (fica de fora = indisponível). */
export const ADAPTADORES_TRANSCRICAO: Readonly<Partial<Record<IdProvedor, FabricaTranscritor>>> = {
  OPENAI: criarTranscritorOpenAI,
};

/**
 * Transcritor escolhido pelo ambiente (AI_TRANSCRIPTION_PROVIDER, ausente = OPENAI), independente do provedor de
 * conversa. null = indisponível (provedor desconhecido, sem adaptador, FAKE pela variável, sem chave ou modelo inválido).
 */
/** Nome do provedor de transcrição configurado (ausente = padrão, OPENAI), em maiúsculas; usado também pela conferência de publicação. */
export function provedorDeTranscricao(env: Ambiente): string {
  return (env[VARIAVEL_PROVEDOR_TRANSCRICAO]?.trim() ?? PROVEDOR_TRANSCRICAO_PADRAO).toUpperCase();
}

export function criarTranscritorDoAmbiente(env: Ambiente, buscar: Buscador, adaptadores: Readonly<Partial<Record<string, FabricaTranscritor>>> = ADAPTADORES_TRANSCRICAO): TranscritorAudio | null {
  const nome = provedorDeTranscricao(env);
  if (nome === "FAKE" || !Object.hasOwn(adaptadores, nome)) return null;
  const fabrica = adaptadores[nome];
  const transcritor = fabrica ? fabrica(env, buscar) : null;
  return transcritor && transcritor.id === nome && transcritor.disponivel() && transcritor.modelo() ? transcritor : null;
}

/**
 * Checagem barata e sem rede, para o worker decidir ANTES de baixar o áudio: provedor com adaptador, chave, modelo
 * válido (o transcritor só existe assim) e porMinuto para o par provedor+modelo. O orçamento da empresa NÃO entra aqui:
 * continua conferido na transcrição (depois do download).
 */
export function transcricaoDisponivel(transcritor: TranscritorAudio | null, precos: TabelaPrecos | null): boolean {
  const modelo = transcritor?.modelo() ?? null;
  return !!transcritor && transcritor.disponivel() && !!modelo && custoPorMinutos(precos, transcritor.id, modelo, SEGUNDOS_MAXIMOS_AUDIO) !== null;
}

export type CausaTranscricao =
  | "SEM_PROVEDOR" | "FORMATO" | "GRANDE_DEMAIS" | "SEM_PRECO" | "ORCAMENTO"
  | "FALHA_PROVEDOR" | "SEM_DURACAO" | "LONGO_DEMAIS" | "TEXTO_INVALIDO" | "USO_NAO_REGISTRADO" | "SEM_AUTORIZACAO";

export type ResultadoTranscricao = { ok: true; texto: string; segundos: number } | { ok: false; causa: CausaTranscricao };

export type DependenciasTranscricao = {
  /** null = transcrição indisponível no ambiente. */
  transcritor: TranscritorAudio | null;
  precos: TabelaPrecos | null;
  orcamento: OrcamentoConfigurado;
  registro: RegistroUso | null;
  novoId: () => string;
  agora: () => Date;
  relogio: () => number;
  prazoMs?: number;
  autorizarEnvio?: () => Promise<boolean>;
  /** Falha ao persistir o uso: nunca silenciosa (só códigos e ids). */
  alertar?: (alerta: { codigo: "USO_NAO_REGISTRADO"; empresaId: string; correlationId: string }) => void;
};

export type AlvoTranscricao = { empresaId: string; capacidade: string; correlationId: string; hoje: string };

/** Texto aproveitável: sem espaços nas pontas, 1 a 4000 caracteres, sem U+0000. */
export function textoTranscritoValido(texto: string): string | null {
  const limpo = texto.trim();
  return limpo.length >= 1 && limpo.length <= TEXTO_MAXIMO_TRANSCRICAO && !limpo.includes("\u0000") ? limpo : null;
}

/**
 * Orquestra uma transcrição com orçamento: preço por minuto → plano → reserva (60 s) → chamada → reconciliação.
 * Nunca lança: falha vira causa fechada. Não há SQL aqui; o registro de uso é a porta recebida.
 */
export async function transcreverComOrcamento(deps: DependenciasTranscricao, audio: AudioParaTranscrever, alvo: AlvoTranscricao): Promise<ResultadoTranscricao> {
  const { transcritor } = deps;
  const modelo = transcritor?.modelo() ?? null;
  if (!transcritor || !transcritor.disponivel() || !modelo) return { ok: false, causa: "SEM_PROVEDOR" };
  if (!extensaoDoAudio(audio.mime) && transcritor.id !== "FAKE") return { ok: false, causa: "FORMATO" };
  if (audio.bytes.byteLength === 0 || audio.bytes.byteLength > BYTES_MAXIMOS_AUDIO) return { ok: false, causa: "GRANDE_DEMAIS" };
  // Duração medida no arquivo (Ogg/Opus): acima de 60 s nem reserva nem chama o provedor.
  const medida = duracaoOggOpus(audio.bytes);
  if (medida === null) return { ok: false, causa: "SEM_DURACAO" };
  if (medida > SEGUNDOS_MAXIMOS_AUDIO) return { ok: false, causa: "LONGO_DEMAIS" };
  // Sem `porMinuto` (ou moeda diferente da do orçamento): recusa sempre, antes de olhar o orçamento.
  const teto = custoPorMinutos(deps.precos, transcritor.id, modelo, SEGUNDOS_MAXIMOS_AUDIO);
  if (!teto) return { ok: false, causa: "SEM_PRECO" };
  const orcamento = deps.orcamento;
  if (typeof orcamento !== "object" || orcamento.moeda !== teto.moeda) return { ok: false, causa: orcamento === "AUSENTE" || orcamento === "INVALIDO" ? "ORCAMENTO" : "SEM_PRECO" };
  const plano = planejarReserva(orcamento, { capacidade: alvo.capacidade, hoje: alvo.hoje, moedaPreco: teto.moeda, precoConhecido: true });
  // Sem teto de CUSTO aplicável a transcrição não roda: o uso tem tokens 0 e um teto só de tokens não a limitaria.
  if (plano.tipo === "RECUSAR" || !plano.limites.some((l) => l.custoMaxMicros !== null)) return { ok: false, causa: "ORCAMENTO" };
  if (!deps.registro) return { ok: false, causa: "ORCAMENTO" };
  const registro = deps.registro;
  const reservaId = deps.novoId();
  try {
    await registro.recuperarOrfas(new Date(deps.agora().getTime() - TTL_RESERVA_MS).toISOString(), alvo.empresaId).catch(() => 0);
    const r = await registro.reservar({
      id: reservaId, empresaId: alvo.empresaId, capacidade: alvo.capacidade, correlationId: alvo.correlationId, em: deps.agora().toISOString(),
      periodos: periodosDe(alvo.hoje), tokens: 1, custoMicros: teto.micros, moeda: teto.moeda, limites: plano.limites,
    });
    if (!r.ok) return { ok: false, causa: "ORCAMENTO" };
  } catch {
    return { ok: false, causa: "ORCAMENTO" };
  }

  const uso = (parcial: Partial<ModelUsage>): ModelUsage => ({
    correlationId: alvo.correlationId, empresaId: alvo.empresaId, estabelecimentoId: null, capacidade: alvo.capacidade,
    workload: "TRANSCREVER_AUDIO", tier: "ECONOMY", provedor: transcritor.id, modelo, tokensEntrada: 0, tokensSaida: 0, tokensCache: null,
    duracaoMs: 0, custoEstimadoMicros: null, moeda: null, sucesso: false, erro: null, fallback: false, em: deps.agora().toISOString(), ...parcial,
  });
  const persistir = async (u: ModelUsage, modo: "RECONCILIAR" | "LIBERAR") => {
    try {
      if (modo === "LIBERAR") await registro.liberar(reservaId, u);
      else await registro.reconciliar(reservaId, u);
      return true;
    } catch {
      const alerta = { codigo: "USO_NAO_REGISTRADO" as const, empresaId: alvo.empresaId, correlationId: alvo.correlationId };
      try {
        if (deps.alertar) deps.alertar(alerta);
        else console.error(`[Kidmais IA alerta] ${JSON.stringify(alerta)}`);
      } catch {
        // O alerta nunca derruba o fluxo.
      }
      return false;
    }
  };

  if (deps.autorizarEnvio && !(await deps.autorizarEnvio().catch(() => false))) {
    const liberou = await persistir(uso({ custoEstimadoMicros: 0, moeda: teto.moeda }), "LIBERAR");
    return { ok: false, causa: liberou ? "SEM_AUTORIZACAO" : "USO_NAO_REGISTRADO" };
  }
  const inicio = deps.relogio();
  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), deps.prazoMs ?? PRAZO_TRANSCRICAO_MS);
  try {
    const bruta = await transcritor.transcrever(audio, modelo, controle.signal);
    const duracaoMs = Math.max(0, Math.round(deps.relogio() - inicio));
    const modeloUsado = MODELO_VALIDO.test(bruta.modelo) ? bruta.modelo : modelo;
    const segundos = medida;
    const custo = custoPorMinutos(deps.precos, transcritor.id, modeloUsado, segundos) ?? custoPorMinutos(deps.precos, transcritor.id, modelo, segundos);
    const consumo = { modelo: modeloUsado, duracaoMs, custoEstimadoMicros: custo?.micros ?? null, moeda: custo?.moeda ?? null };
    const texto = textoTranscritoValido(bruta.texto);
    const longo = bruta.segundos !== null && bruta.segundos > SEGUNDOS_MAXIMOS_AUDIO;
    const sucesso = !longo && texto !== null;
    if (!(await persistir(uso({ ...consumo, sucesso, erro: sucesso ? null : "RESPOSTA_INVALIDA" }), "RECONCILIAR"))) return { ok: false, causa: "USO_NAO_REGISTRADO" };
    if (longo) return { ok: false, causa: "LONGO_DEMAIS" };
    if (!texto) return { ok: false, causa: "TEXTO_INVALIDO" };
    return { ok: true, texto, segundos };
  } catch (erro) {
    const classificado = erro instanceof ErroModelo ? erro : new ErroModelo(controle.signal.aborted ? "TIMEOUT" : "INESPERADO", false);
    const duracaoMs = Math.max(0, Math.round(deps.relogio() - inicio));
    // Recusa comprovada antes do processamento libera a reserva (uso zero conhecido, custo zero na moeda do preço).
    const naoProcessado = classificado.causa === "HTTP_4XX" || classificado.causa === "SEM_CHAVE" || classificado.causa === "SEM_MODELO";
    const registrado = await persistir(uso({
      duracaoMs, erro: classificado.causa, detalheErro: classificado.detalhe,
      tokensEntrada: naoProcessado ? 0 : null, tokensSaida: naoProcessado ? 0 : null,
      custoEstimadoMicros: naoProcessado ? 0 : null, moeda: naoProcessado ? teto.moeda : null,
    }), naoProcessado ? "LIBERAR" : "RECONCILIAR");
    return { ok: false, causa: registrado ? "FALHA_PROVEDOR" : "USO_NAO_REGISTRADO" };
  } finally {
    clearTimeout(timer);
  }
}
