import { withTransaction, db } from '../../db/postgres.ts';
import { ambienteAtendimento, atendimentoAtivo, audioAtivo, contatoPermitido, empresaPiloto, entendimentoSoRegras, origemMidia } from './configuracao.ts';
import { AVISO_TRANSCRICAO, comAvisoDeTranscricao, LIMITE_TEXTO_SAIDA, MARCA_AVISO_TRANSCRICAO, semAvisoDeTranscricao, temMarcaDeAviso, ehEncaminhamentoFixo, fonteEncaminhamento, mensagemEncaminhamento, dadoSensivel, entradaFaseB, comandoDireto, passagemSemRespostaAutomatica, pausaPedidaNaRecepcao, semAutomatico, dataDeInteresse, hojeOperacao, janelaAberta, responder, type ConfiguracaoAtendimento, type Interpretacao, type OrigemMarcaPausa } from './core.ts';
import { aplicarControlesDaRecepcao, configuracao, correlacionarStatus, encaminharAudioNaoTranscrito, existeEntradaPosteriorTratada, LIMITE_LEGENDA_ENVIO, limparStatusExpirados, recuperarTrabalhosInterrompidos, registroDaPausa, suprimirPesquisasDoContato, tem082, tem144, temControlesPrivacidade, tratarSaidaQueFalhou, type Conversa, type Mensagem, type SaidaQueFalhou } from './service.ts';
import { conteudoDaMensagem, type ConteudoSaida } from './transporte.ts';
import { motivoSeguro } from './motivo-falha.ts';
import { registrar } from '../../log/registro.ts';
import { contaNoTeto, reservarConsumo, tem135, tetoDoMes, tetoMensal, type ConsumoSomado, type SituacaoTeto } from './teto-mensal.ts';
import { ARQUIVO_DISPONIVEL_SQL, urlPublicaArquivo } from './arquivos.ts';
import type { LimitePassagem, Passagem, ResultadoWallE } from './walle/tipos.ts';
import { campanhaDaMensagemSite, capturarOportunidadesPendentes, qualificaPedidoFesta, SQL_MARCA_PENDENTE, temMarcaPendente } from './walle/oportunidade.ts';
import { gravarRespostaDeOrigem, perguntaDeOrigem, respostaDeOrigem } from './walle/pergunta-origem.ts';
import { comFraseDaCampanha, contextoDaCampanha, MARCA_CAMPANHA } from './walle/campanha.ts';
import type { DbExecutor } from '../../db/contracts.ts';
import { CHAVE_RODIZIO, eTransitorio, ehPilotoDe, empresaOperaAtendimento, empresasNaOrdemDoRodizio, lerPortao, modoEfetivo, pilotoOpcional, registrarVezDoRodizio, tentarAudioDaEmpresaCompartilhada, tentarLimpezaDeAudio, travarAudioDaEmpresa, travarProvedor } from './multiempresa.ts';
import { avisarPassagensPendentes, contextoNaFila, marcaNaFila } from './aviso-equipe.ts';
import { avisarLimitesPendentes, marcarAvisoLimite } from './aviso-limite.ts';
import type { CausaSilencio } from './silencio.ts';
import { automaticaCalada } from './silencio-celular.ts';
import type { EnviarEmail } from '../../acessos/email.ts';
import { AudioIndisponivel, baixarAudioDaEmpresa, type AudioBaixado } from './midia-meta.ts';

/**
 * Porta do Wall-e (082), montada na composition root: entende a mensagem (modelo revalidado ou regras locais) e
 * resolve com as fontes oficiais da empresa, só lendo. O worker grava o resultado sob a trava da conversa.
 */
export type PortaWallE = { responder(entrada: { empresa: string; ambiente: string; contato: string; texto: string; historico: string[]; contexto: unknown; config: ConfiguracaoAtendimento; hoje: string; agora: string }): Promise<ResultadoWallE> };
/**
 * `interpretar` (fase B, modelo): null quando a composition root está em modo regras. O worker também confere o modo a cada
 * uso (entendimentoSoRegras): em modo regras a fase B nunca chama o modelo, mesmo que uma porta tenha sido passada.
 */
/**
 * `enviar` recebe SEMPRE o alvo da saída reservada (E-ME1, §3; P3 da revisão): empresa dona, ambiente, conversa e a própria
 * saída. A piloto segue o canal de sempre; outra empresa só pela conexão Meta dela (sem Gupshup). O transporte recusa um
 * ambiente diferente do processo.
 */
export type AlvoEnvio = { empresaId: string; ambiente: string; conversaId: string; saidaId: string; piloto: boolean };
/** `avisoEquipe` (fatia 8): porta de e-mail e origem pública do painel para o aviso de passagem; ausente = sem aviso. */
export type DependenciasWorker = { interpretar: ((empresa: string, texto: string, config: ConfiguracaoAtendimento) => Promise<Interpretacao>) | null; enviar(contato: string, conteudo: ConteudoSaida, alvo: AlvoEnvio): Promise<string>; wallE?: PortaWallE; direitoModelo?: (empresa: string, ex?: DbExecutor) => Promise<boolean>;
  /** D-WE-2: direito do plano à nota de voz em texto (além de direitoModelo). Ausente = nenhum áudio é transcrito. */
  direitoAudio?: (empresa: string, ex?: DbExecutor) => Promise<boolean>; avisoEquipe?: PortaAvisoEquipe;
  /** Fatia 9: relógio das frases ao cliente (horário da equipe), na composição e no despacho. Padrão: o relógio do sistema. */
  agora?: () => Date;
  /**
   * Wall-e A1 (áudio vira texto): `transcrever` vem da composition root só no modo modelo (orçamento, preço por minuto e
   * registro de uso ficam lá); nunca lança, devolve o texto ou a causa. `baixarAudio`: padrão = conexão Meta da empresa dona
   * (midia-meta.ts); injetável nos testes. Sem `transcrever`, áudio na fila vai para a equipe.
   */
  transcrever?: (empresa: string, audio: AudioBaixado, autorizarEnvio: () => Promise<boolean>) => Promise<{ ok: true; texto: string } | { ok: false; causa: string }>;
  /** Checagem barata e sem rede da composition root (adaptador, chave, modelo, porMinuto). false ⇒ equipe SEM baixar o áudio. */
  transcricaoDisponivel?: () => boolean;
  baixarAudio?: (empresa: string, midiaId: string) => Promise<AudioBaixado> };
export type PortaAvisoEquipe = { enviar: EnviarEmail; origem: () => string };
/**
 * Saída parada na fila além deste prazo (automação, chave da IA ou empresa desligadas e religadas depois) não sai mais:
 * uma resposta de horas atrás chegaria fora de contexto. O atendente vê "Não enviada" e pode responder de novo.
 */
export const PRAZO_SAIDA_MS = 15 * 60 * 1000;
export function mensagemAindaValida(mensagem: Mensagem, conversa: Conversa, agora = new Date()) {
  // E-ME1: a mensagem precisa ser da MESMA empresa e ambiente da conversa (nunca cruza tenants).
  if (mensagem.empresa_id !== conversa.empresa_id || mensagem.ambiente !== conversa.ambiente) return false;
  if (conversa.nao_contatar || !janelaAberta(new Date(conversa.ultima_entrada_em), agora)) return false;
  if (mensagem.direcao === 'SAIDA' && agora.getTime() - new Date(mensagem.criada_em).getTime() > PRAZO_SAIDA_MS) return false;
  if (mensagem.autor_usuario_id) return janelaAberta(new Date(mensagem.criada_em),agora) && mensagem.direcao === 'SAIDA' && conversa.estado === 'HUMANO' && conversa.responsavel_id === mensagem.autor_usuario_id;
  // Rodada 22: depois de um pedido de parar (mesmo sem bloqueio), nada automático: nem entrada processada, nem saída.
  if (semAutomatico(conversa)) return false;
  return Number(mensagem.versao_conversa) === Number(conversa.versao) && (mensagem.direcao === 'ENTRADA' ? conversa.estado === 'IA' : ['IA','AGUARDANDO_HUMANO'].includes(conversa.estado));
}
/**
 * F2 do Essencial: a resposta automática da versão atual passou do prazo na fila e não sai; a conversa segue com o Wall-e,
 * mas a família ficou sem resposta. O sinal guarda a versão: uma entrada nova muda a versão e ele deixa de valer sozinho.
 */
async function marcarRespostaVencida(tx: DbExecutor, mensagem: Mensagem, conversa: Conversa) {
  if (mensagem.direcao !== 'SAIDA' || mensagem.autor_usuario_id || Date.now() - new Date(mensagem.criada_em).getTime() <= PRAZO_SAIDA_MS) return;
  if (mensagem.empresa_id !== conversa.empresa_id || mensagem.ambiente !== conversa.ambiente || conversa.estado !== 'IA' || Number(mensagem.versao_conversa) !== Number(conversa.versao)) return;
  if (await tem082(tx)) await tx.query("UPDATE whatsapp_atendimento_conversas SET contexto=COALESCE(contexto,'{}'::jsonb)||jsonb_build_object('respostaVencida',versao) WHERE id=$1", [conversa.id]);
}
/**
 * Revisão final (M4): entrada parada na fila além deste prazo (worker parado, automação religada depois, entrega
 * atrasada do provedor) não recebe resposta automática: responder agora trataria uma mensagem antiga como atual. Ela
 * vai para a equipe sem nada ser enviado ao cliente (encaminharSemResposta). PARAR inequívoco já foi aplicado na
 * recepção; pedido de pausa é aplicado no encaminhamento.
 */
export const PRAZO_ENTRADA_MS = 15 * 60 * 1000;
export function entradaVencida(mensagem: Pick<Mensagem, 'direcao' | 'criada_em'>, agora = new Date()) {
  return mensagem.direcao === 'ENTRADA' && agora.getTime() - new Date(mensagem.criada_em).getTime() > PRAZO_ENTRADA_MS;
}
/**
 * Por que a entrada não terá resposta automática: vencida na fila, automação global desligada ou (M1) limite diário de
 * respostas esgotado. As duas primeiras também viram a origem da marca de pausa quando o texto pede pausa.
 */
export type OrigemSemResposta = 'ENTRADA_VENCIDA' | 'AUTOMACAO_DESLIGADA' | 'LIMITE_DIARIO' | 'LIMITE_MENSAL';
/**
 * Entrada que não terá resposta automática (vencida, automação desligada ou limite diário esgotado): fica PROCESSADA, a
 * conversa vai para a equipe (AGUARDANDO_HUMANO, versão nova: saídas automáticas antigas não saem) com o motivo
 * SEM_RESPOSTA_AUTOMATICA (ou LIMITE_DIARIO) e NADA é enviado ao cliente (nem o texto fixo). Marcas de pausa já gravadas
 * na conversa são preservadas (o contexto só recebe acréscimos). Vencida ou desligada: pedido de pausa reconhecido pelas
 * regras grava a marca persistente. Limite diário: nenhum pedido é classificado — o silêncio é só o limite, nunca uma
 * pausa reconhecida. Roda dentro da transação que já trava a mensagem e a conversa.
 */
async function encaminharSemResposta(tx: DbExecutor, conversa: Conversa, entrada: Pick<Mensagem, 'id' | 'texto'> | null, origem: OrigemSemResposta, limiteAplicado: LimitePassagem | null = null) {
  const empresa = conversa.empresa_id, ambiente = conversa.ambiente;
  if (entrada) await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1 AND estado IN ('PENDENTE','PROCESSANDO')", [entrada.id]);
  if (await tem082(tx)) {
    const em = new Date().toISOString();
    // Limites (diário por conversa ou teto mensal da Meta, 3b): nada é classificado, o silêncio é só o limite.
    const limite = origem === 'LIMITE_DIARIO' || origem === 'LIMITE_MENSAL';
    const pausa = !limite && !!entrada && !semAutomatico(conversa) && pausaPedidaNaRecepcao(entrada.texto);
    const passagem = { ...passagemSemRespostaAutomatica(conversa.contexto, em, pausa, limite ? origem : 'SEM_RESPOSTA_AUTOMATICA'), ...(limite ? limiteAplicado ? { limite: limiteAplicado } : {} : { origem }) };
    const marca = pausa && !limite ? { semAutomatico: { motivo: 'PARAR_A_CONFIRMAR', em, origem: origem as OrigemMarcaPausa } } : {};
    await tx.query(`UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO',passagem=$2::jsonb,contexto=${contextoNaFila("COALESCE(contexto,'{}'::jsonb)||$3::jsonb", "'AGUARDANDO_HUMANO'", '$2::jsonb')},versao=versao+1,atualizada_em=clock_timestamp() WHERE id=$1 AND estado='IA'`,
      [conversa.id, JSON.stringify(passagem), JSON.stringify(marca)]);
  } else await tx.query("UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO',versao=versao+1,atualizada_em=clock_timestamp() WHERE id=$1 AND estado='IA'", [conversa.id]);
  // Saídas automáticas ainda na fila desta conversa não saem mais (as do atendente não são tocadas).
  await tx.query(`UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id IN (SELECT id FROM whatsapp_atendimento_mensagens
    WHERE conversa_id=$1 AND empresa_id=$2 AND ambiente=$3 AND direcao='SAIDA' AND estado='PENDENTE' AND autor_usuario_id IS NULL FOR UPDATE SKIP LOCKED)`, [conversa.id, empresa, ambiente]);
}
/**
 * Revisão final (M3): chave GLOBAL da IA desligada (lida só na composition root, que chama processarLote com
 * `semAutomacao`; o Core não lê a chave). Nada automático sai,
 * e nada fica esperando uma resposta automática para quando a IA voltar: entradas válidas vão para a equipe sem resposta,
 * notas atrasadas com a chave do áudio ligada ficam como histórico e saídas AUTOMÁTICAS na fila são canceladas.
 * Saídas do atendente não são tocadas. Mesma ordem de travas da reserva (mensagem → conversa), SKIP LOCKED.
 * Com o atendimento desligado (flag/receptor) não consulta o banco, como o processador normal.
 */
export async function encaminharFilaSemAutomacao(opcoes: { maxTarefas?: number; ate?: number; relogio?: () => number } = {}) {
  if (!atendimentoAtivo()) return { estado: 'DESLIGADO' as const, tarefas: 0 };
  // A recuperação de trabalhos EM VOO (PROCESSANDO/ENVIANDO vencidos) vale para todo o ambiente, em qualquer modo.
  await recuperarTrabalhosInterrompidos();
  // F9 (revisão da E-ME1, §6.5): a seleção de PENDENTES segue o modo efetivo. MULTI: todas as empresas do ambiente. PILOTO
  // (inclusive depois do rollback): só a piloto; as pendentes das outras empresas ficam PRESERVADAS (nada é tocado).
  const ambiente = ambienteAtendimento(), max = opcoes.maxTarefas ?? 200;
  const piloto = pilotoOpcional(empresaPiloto);
  // Fatia 8 (Astra r2, P2): com `ate` (instante absoluto no `relogio`), nenhuma tarefa nova começa depois dele.
  const relogio = opcoes.relogio ?? Date.now, ate = opcoes.ate ?? Infinity;
  let tarefas = 0;
  while (tarefas < max && relogio() < ate) {
    const tratou = await withTransaction(async tx => {
      const multi = (await modoEfetivo(tx)) === 'MULTI';
      if (!multi && !piloto) return false;
      const mensagem = (await tx.query<Mensagem>(`SELECT m.* FROM whatsapp_atendimento_mensagens m
        WHERE m.ambiente=$1 AND m.estado='PENDENTE' AND (m.direcao='ENTRADA' OR m.autor_usuario_id IS NULL)${multi ? '' : ' AND m.empresa_id=$2::uuid'}
        ORDER BY m.criada_em,m.id FOR UPDATE OF m SKIP LOCKED LIMIT 1`, multi ? [ambiente] : [ambiente, piloto])).rows[0];
      if (!mensagem) return false;
      const conversa = (await tx.query<Conversa>('SELECT * FROM whatsapp_atendimento_conversas WHERE id=$1 FOR UPDATE', [mensagem.conversa_id])).rows[0];
      const valida = !!conversa && mensagemAindaValida(mensagem, conversa);
      // Entrada válida: equipe, sem resposta. Saída automática com a conversa ainda na IA: a conversa vai para a equipe
      // (o cliente ficaria sem resposta) e a saída é cancelada junto. Demais casos (obsoletas): canceladas.
      if (conversa && conversa.empresa_id === mensagem.empresa_id && conversa.ambiente === mensagem.ambiente && mensagem.entrada_midia_tipo === 'AUDIO' && mensagem.texto === null) {
        const atrasada = audioAtivo() && await existeEntradaPosteriorTratada(tx, mensagem);
        await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1 AND estado='PENDENTE'", [mensagem.id]);
        if (!atrasada) await encaminharAudioNaoTranscrito(tx, conversa);
      } else if (mensagem.direcao === 'ENTRADA' && valida) await encaminharSemResposta(tx, conversa, mensagem, 'AUTOMACAO_DESLIGADA');
      else if (mensagem.direcao === 'SAIDA' && valida && conversa.estado === 'IA') await encaminharSemResposta(tx, conversa, null, 'AUTOMACAO_DESLIGADA');
      else if (conversa) await marcarRespostaVencida(tx, mensagem, conversa);
      await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id=$1 AND estado='PENDENTE'", [mensagem.id]);
      return true;
    });
    if (!tratou) break;
    tarefas++;
  }
  return { estado: 'DESLIGADO' as const, tarefas };
}
/**
 * Uma resposta automática custa duas tarefas (interpretar a entrada e enviar a saída). Por isso cada chamada do
 * processador esvazia a fila em lote, até `maxTarefas` ou `prazoMs` (o prazo fica abaixo do timeout de 60 s do
 * worker externo, contando a pior tarefa: 15 s de modelo ou 10 s de envio). Vários workers podem rodar em paralelo:
 * a reserva usa SKIP LOCKED e cada conversa tem no máximo uma tarefa ativa.
 */
export async function processarLote(deps: DependenciasWorker, opcoes: { maxTarefas?: number; prazoMs?: number; relogio?: () => number; semAutomacao?: boolean } = {}) {
  const max = opcoes.maxTarefas ?? 20, prazo = opcoes.prazoMs ?? 30000, relogio = opcoes.relogio ?? Date.now;
  // Fatia 8 (Astra r2, P2): o orçamento conta desde a ENTRADA do lote, inclusive limpeza e fila sem automação.
  const inicio = relogio();
  if (!atendimentoAtivo()) return { estado: 'DESLIGADO' as const, tarefas: 0 };
  // Revisão final (M3): automação global desligada ⇒ esvazia a fila para a equipe, sem modelo, Wall-e nem envio.
  if (opcoes.semAutomacao) {
    // Fatia 8: sem automação, a fila vai inteira para a equipe; o aviso por e-mail vale igual. Um prazo só, desde a entrada:
    // a fila para nele e o aviso não começa nada depois dele (a fila que sobrar segue no próximo lote).
    const ate = inicio + AVISO_PRAZO_SEM_AUTOMACAO_MS;
    const r = await encaminharFilaSemAutomacao({ ate, relogio });
    await avisarEquipeDoLote(deps.avisoEquipe, { prazo: ate, relogio });
    return r;
  }
  await limparStatusExpirados();
  let tarefas = 0;
  let estado: 'DESLIGADO' | 'SEM_TAREFA' | 'LIMITE' = 'LIMITE';
  while (tarefas < max && relogio() - inicio < prazo) {
    const resultado = await processarAtendimento(deps);
    if (resultado === 'DESLIGADO' || resultado === 'SEM_TAREFA') { estado = resultado; break; }
    tarefas++;
    // E-ME1: leitura transitória (plano, conexão) devolveu a tarefa à fila: o lote para aqui e o próximo ciclo tenta de novo.
    if (resultado === 'ADIADA') break;
  }
  // Wall-e 1a: depois das respostas e envios do lote, os cartões do funil das conversas marcadas (recuperação própria).
  if (estado !== 'DESLIGADO') await capturarOportunidadesDoLote();
  // Fatia 8: aviso por e-mail das conversas que passaram para a equipe (um por passagem).
  if (estado !== 'DESLIGADO') await avisarEquipeDoLote(deps.avisoEquipe, { prazo: inicio + prazo + AVISO_FOLGA_MS, relogio });
  return { estado, tarefas };
}
/**
 * Fatia 8: e-mail à equipe das passagens ainda sem aviso (aviso-equipe.ts). Nunca lança: falha fica no log (só o
 * código) e a marca deixa repetir com a mesma chave. Sem a 082 (marca em `contexto`) ou sem a porta, nada acontece.
 */
/** Astra r1 (P2): o aviso cabe no orçamento do lote (60 s do chamador): um e-mail só COMEÇA até 5 s depois do prazo do laço (30 s), com timeout de 10 s cada; o que sobrar fica PARCIAL para o lote seguinte. */
const AVISO_FOLGA_MS = 5000, AVISO_PRAZO_SEM_AUTOMACAO_MS = 20000;
export async function avisarEquipeDoLote(porta: PortaAvisoEquipe | undefined, limite: { prazo?: number; relogio?: () => number } = {}) {
  if (!porta) return;
  try {
    if (!(await tem082(db()))) return;
    // Astra r3 (P2): o mesmo modo efetivo da fila (PILOTO depois do rollback: só a piloto).
    const escopo = async (tx: DbExecutor) => ({ multi: (await modoEfetivo(tx)) === 'MULTI', piloto: pilotoOpcional(empresaPiloto) });
    const r = await avisarPassagensPendentes(withTransaction, ambienteAtendimento(), porta.enviar, porta.origem(), {
      prazo: limite.prazo, relogio: limite.relogio, escopo,
    });
    for (const codigo of r.falhas) registrar('[Atendimento WhatsApp]', 'aviso à equipe não enviado', { falha: codigo });
    // F2 do Essencial: e-mails de 80% e 100% do limite do mês, no tempo que sobrar do mesmo prazo.
    if (!(await tem135(db()))) return;
    const l = await avisarLimitesPendentes(withTransaction, ambienteAtendimento(), porta.enviar, porta.origem(), { prazo: limite.prazo, relogio: limite.relogio, escopo });
    for (const codigo of l.falhas) registrar('[Atendimento WhatsApp]', 'aviso do limite do mês não enviado', { falha: codigo });
  } catch (erro) {
    registrar('[Atendimento WhatsApp]', 'aviso à equipe não enviado', { falha: motivoSeguro(erro) });
  }
}
/**
 * Wall-e 1a: captura dos cartões do funil marcados pela resposta. Nunca lança: falha fica no log (só o código) e a marca
 * fica para o próximo lote.
 */
async function capturarOportunidadesDoLote() {
  try {
    const r = await capturarOportunidadesPendentes(withTransaction, ambienteAtendimento());
    for (const codigo of r.falhas) registrar('[Atendimento WhatsApp]', 'cartão do funil não gravado', { falha: codigo });
    // r3 (P3): o cartão foi gravado; só a campanha do site não foi atribuída (sem nova tentativa, a equipe atribui à mão).
    if (r.atribuicoesFalhas) registrar('[Atendimento WhatsApp]', 'campanha do site não atribuída', { quantidade: r.atribuicoesFalhas });
  } catch (erro) {
    registrar('[Atendimento WhatsApp]', 'cartão do funil não gravado', { falha: motivoSeguro(erro) });
  }
}
export async function processarAtendimento(deps: DependenciasWorker) {
  if (!atendimentoAtivo()) return 'DESLIGADO';
  await recuperarTrabalhosInterrompidos();
  const ambiente = ambienteAtendimento();
  // Wall-e A1 r5 (Astra r4, P2): empresas com recusa DEFINITIVA vista nesta reserva. A limpeza delas roda DEPOIS, cada
  // uma em transação própria (limparAudiosSemDireito), fora da trava global do rodízio: sob ela nada espera linha nem
  // trava de empresa.
  const recusadas: string[] = [];
  const tarefa = await withTransaction(async tx => {
    // E-ME1 (§4): no MULTI, rodízio entre as empresas com fila, sob a trava consultiva do ambiente (quem nunca foi
    // atendida primeiro, depois a vez mais antiga). No PILOTO, só a piloto, exatamente como antes.
    if (await modoEfetivo(tx) !== 'MULTI') return reservarDaEmpresa(tx, empresaPiloto(), ambiente, true, false);
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [CHAVE_RODIZIO(ambiente)]);
    const piloto = pilotoOpcional(empresaPiloto);
    for (const empresa of await empresasNaOrdemDoRodizio(tx, ambiente)) {
      let reservada: Awaited<ReturnType<typeof reservarDaEmpresa>>;
      // Leitura transitória de uma empresa (C1–C4) não trava as demais: ela fica para o próximo ciclo.
      await tx.query('SAVEPOINT reserva_empresa');
      try { reservada = await reservarDaEmpresa(tx, empresa, ambiente, ehPilotoDe(empresa, piloto), true); }
      catch (erro) { if (!eTransitorio(erro)) throw erro; await tx.query('ROLLBACK TO SAVEPOINT reserva_empresa'); continue; }
      await tx.query('RELEASE SAVEPOINT reserva_empresa');
      if (reservada === SEM_DIREITO) { recusadas.push(empresa); continue; }
      if (reservada === null) continue;
      await registrarVezDoRodizio(tx, empresa, ambiente);
      return reservada;
    }
    return null;
  });
  // A tarefa reservada vem primeiro (uma limpeza que espere a linha de uma nota não atrasa a tarefa de outra empresa); a
  // limpeza roda mesmo se a tarefa falhar.
  let resultado: Exclude<typeof tarefa, object | typeof SEM_DIREITO> | Awaited<ReturnType<typeof executarTarefa>> = null;
  let notasConcluidas = 0;
  try {
    // Mensagem obsoleta cancelada (ou entrada vencida encaminhada) na reserva: conta como tarefa; o lote segue para a próxima.
    // (SEM_DIREITO só sai da reserva de empresa não piloto no MULTI, que o laço acima consome; aqui vira "sem tarefa".)
    resultado = !tarefa || tarefa === SEM_DIREITO ? null : typeof tarefa === 'string' ? tarefa : await executarTarefa(deps, tarefa);
  } finally {
    for (const empresa of recusadas) notasConcluidas += await limparAudiosSemDireito(empresa, ambiente);
  }
  if (resultado) return resultado;
  return notasConcluidas ? 'ENCAMINHADA' as const : 'SEM_TAREFA' as const;
}
/**
 * Reserva a tarefa mais antiga de UMA empresa (regras de antes). Empresa que não é a piloto (só no MULTI) passa também
 * por C2 + C4 (empresaOperaAtendimento); sem direito, nada é reservado dela (null).
 *
 * `multi` (F1 e F7 da revisão da E-ME1): sob a trava global do rodízio nenhuma espera é permitida. A conversa é travada
 * com SKIP LOCKED; ocupada (outra transação a segura, ou já tem tarefa ativa), a PRÓXIMA conversa da mesma empresa é
 * tentada. Nada reservado ⇒ null (a empresa NÃO conta como atendida e o rodízio segue para a próxima). As leituras de
 * C1/C3 viram transitórias (a empresa fica para o próximo ciclo, as demais seguem). No PILOTO, exatamente como antes.
 */
const TENTATIVAS_POR_EMPRESA = 20;
/** Wall-e A1 r5: recusa definitiva de C2/C4 de empresa não piloto no MULTI (a limpeza roda depois, fora do rodízio). */
const SEM_DIREITO = 'SEM_DIREITO' as const;
async function reservarDaEmpresa(tx: DbExecutor, empresa: string, ambiente: string, piloto: boolean, multi: boolean) {
    function ler<T>(motivo: string, f: () => Promise<T>) { return multi ? lerPortao(motivo, f) : f(); }
    const config = await ler('LEITURA_CONFIGURACAO', () => configuracao(tx, empresa));
    // Wall-e A1 r3: C1/C3 desligados (configuração inativa, empresa suspensa) só pulam a empresa, para texto e áudio
    // igualmente: nada é reservado e a nota continua PENDENTE com o id; ao voltar, segue o fluxo normal, e se o prazo da
    // entrada vencer antes, reservarMensagem a encaminha à equipe (AUDIO_NAO_TRANSCRITO).
    if (!config?.ativo || !(await ler('LEITURA_EMPRESA', async () => (await tx.query("SELECT id FROM empresas WHERE id=$1 AND status='ATIVA' FOR SHARE", [empresa])).rows.length))) return null;
    // Wall-e A1 r5 (Astra r4, P2): empresa não piloto no MULTI só é reservada com a trava das notas de voz dela em modo
    // COMPARTILHADO, obtida por TENTATIVA (sob a trava global nada espera). Limpeza dela em curso (exclusiva obtida ou na
    // fila) ⇒ a empresa é pulada neste ciclo e as demais seguem: nada dela é reservado até a limpeza terminar.
    if (!piloto && multi && !(await tentarAudioDaEmpresaCompartilhada(tx, ambiente, empresa))) return null;
    // Wall-e A1 r3/r5: recusa DEFINITIVA de C2/C4 (false, sem exceção): nada é reservado e a empresa vai para a limpeza
    // (limparAudiosSemDireito, depois desta transação). Falha transitória lança e volta pelo SAVEPOINT, sem limpeza.
    if (!piloto && !(await empresaOperaAtendimento(tx, empresa, { piloto: null, ambiente }))) return SEM_DIREITO;
    const puladas: string[] = [];
    for (let tentativa = 0; tentativa < (multi ? TENTATIVAS_POR_EMPRESA : 1); tentativa++) {
      // Uma única tarefa por conversa; não mantém transação aberta durante chamada de IA.
      const mensagem = (await tx.query<Mensagem>(`SELECT m.* FROM whatsapp_atendimento_mensagens m
        WHERE m.empresa_id=$1 AND m.ambiente=$2 AND m.estado='PENDENTE' AND NOT (m.conversa_id = ANY($3::uuid[]))
        AND NOT EXISTS(SELECT 1 FROM whatsapp_atendimento_mensagens ativa WHERE ativa.conversa_id=m.conversa_id AND ativa.estado IN ('PROCESSANDO','ENVIANDO'))
        ORDER BY m.criada_em,m.id FOR UPDATE OF m SKIP LOCKED LIMIT 1`, [empresa, ambiente, puladas])).rows[0];
      if (!mensagem) return null;
      const conversa = (await tx.query<Conversa>(`SELECT * FROM whatsapp_atendimento_conversas WHERE id=$1 AND empresa_id=$2 AND ambiente=$3 FOR UPDATE${multi ? ' SKIP LOCKED' : ''}`, [mensagem.conversa_id, empresa, ambiente])).rows[0];
      if (!conversa) { if (!multi) return null; puladas.push(mensagem.conversa_id); continue; }
      // Revalidação após lock da conversa evita dois workers gerarem respostas simultâneas.
      // Perdeu a corrida para outro worker nesta conversa: não é fila vazia, o lote segue para as demais conversas.
      if ((await tx.query("SELECT id FROM whatsapp_atendimento_mensagens WHERE conversa_id=$1 AND estado IN ('PROCESSANDO','ENVIANDO')", [conversa.id])).rows.length) {
        if (!multi) return 'OCUPADA' as const;
        puladas.push(conversa.id); continue;
      }
      return reservarMensagem(tx, mensagem, conversa, config);
    }
    return null;
}
/**
 * Wall-e A1 r3 (Astra r2, P1): empresa sem direito (recusa definitiva no MULTI): cada nota de voz sem texto ainda PENDENTE
 * vira PROCESSADA (o gatilho da 144 apaga o id). Com a chave do áudio ligada, a nota atrasada fica só no histórico.
 * As demais seguem o encaminhamento à equipe por áudio não transcrito.
 * Conversa ocupada por outra transação (SKIP LOCKED) fica para o próximo ciclo. Devolve quantas concluiu. r5: só roda
 * dentro de limparAudiosSemDireito (144 conferida, trava exclusiva das notas de voz da empresa e recusa relida).
 *
 * Wall-e A1 r4 (Astra r3, P1): antes dos lotes, UM UPDATE sem LIMIT apaga o id da mídia de TODAS as notas de voz PENDENTES
 * da empresa neste ambiente, inclusive as que ficam para os próximos lotes (mais de 20, ou conversa ocupada). Sem id não há
 * download: se o direito voltar antes da passagem, a reserva leva a nota a transcreverAudioDaEntrada com causa
 * SEM_ID_DE_MIDIA, que a entrega à equipe (AUDIO_NAO_TRANSCRITO) sem baixar nada.
 * Ordem de travas: o UPDATE trava SÓ linhas de mensagem PENDENTE desta empresa, sem tocar a conversa; nesta transação,
 * antes dele só há as travas consultivas da limpeza e das notas de voz da empresa (r5: NÃO há mais a do rodízio). Os caminhos que
 * travam essas linhas seguem mensagem → conversa (reserva e fila sem automação, ambas curtas e sem rede) ou usam SKIP
 * LOCKED; a recepção insere linhas novas (invisíveis ao UPDATE, sem espera) sob a trava da conversa. Uma conversa travada
 * por outra transação não bloqueia o UPDATE; ele só espera o fim de uma transação curta que segure a própria linha da
 * nota, sem ciclo com esta (que não segura conversa nem mensagem desta empresa até aqui).
 */
async function encaminharAudiosSemDireito(tx: DbExecutor, empresa: string, ambiente: string) {
  await tx.query(`UPDATE whatsapp_atendimento_mensagens SET entrada_midia_id=NULL
    WHERE empresa_id=$1 AND ambiente=$2 AND estado='PENDENTE' AND direcao='ENTRADA' AND texto IS NULL AND entrada_midia_tipo='AUDIO' AND entrada_midia_id IS NOT NULL`, [empresa, ambiente]);
  const notas = (await tx.query<Mensagem>(`SELECT m.* FROM whatsapp_atendimento_mensagens m
    WHERE m.empresa_id=$1 AND m.ambiente=$2 AND m.estado='PENDENTE' AND m.direcao='ENTRADA' AND m.texto IS NULL AND m.entrada_midia_tipo='AUDIO'
    ORDER BY m.criada_em,m.id FOR UPDATE OF m SKIP LOCKED LIMIT ${TENTATIVAS_POR_EMPRESA}`, [empresa, ambiente])).rows;
  let concluidas = 0;
  for (const nota of notas) {
    const conversa = (await tx.query<Conversa>('SELECT * FROM whatsapp_atendimento_conversas WHERE id=$1 AND empresa_id=$2 AND ambiente=$3 FOR UPDATE SKIP LOCKED', [nota.conversa_id, empresa, ambiente])).rows[0];
    if (!conversa) continue;
    const atrasada = audioAtivo() && await existeEntradaPosteriorTratada(tx, nota);
    if (!(await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1 AND estado='PENDENTE' RETURNING id", [nota.id])).rows.length) continue;
    if (!atrasada) await encaminharAudioNaoTranscrito(tx, conversa);
    concluidas++;
  }
  return concluidas;
}
/**
 * Wall-e A1 r5 (Astra r4, P1 e P2): limpeza da recusa definitiva de UMA empresa, em transação PRÓPRIA, depois da reserva
 * (a trava global do rodízio já foi liberada). Ordem de travas desta transação:
 *   limpeza da empresa (wa-audio-limpeza:<ambiente>:<empresa>, por TENTATIVA: outra limpeza da mesma empresa em curso ⇒
 *   desiste na hora) → notas de voz da empresa (wa-audio:<ambiente>:<empresa>, EXCLUSIVA: espera as recepções de áudio
 *   em curso, que a tomam COMPARTILHADA como PRIMEIRA trava e, enquanto esperam, não seguram nada) → relê a recusa sob a
 *   trava → UPDATE único das notas PENDENTES (pode esperar a linha de uma nota que outra transação segure; só este worker
 *   espera, e só a empresa em limpeza fica sem reserva e sem recepção de áudio) → lotes de passagem (mensagem e conversa
 *   com SKIP LOCKED).
 * A recusa que decide é a lida AQUI, sob a exclusiva: a da reserva só indica a empresa. Enquanto esta transação segura a
 * exclusiva, a reserva da empresa (tentativa compartilhada) e a recepção de áudio dela (compartilhada) não acontecem:
 * nenhuma nota é reservada nem gravada com id entre a recusa lida aqui e o fim da limpeza; a recepção que esperava relê o
 * direito depois e não grava. Direito de volta antes desta transação ⇒ nada é limpo (as notas seguem o fluxo normal).
 * Falha transitória: nada é limpo (próximo ciclo). Devolve quantas notas concluiu.
 */
async function limparAudiosSemDireito(empresa: string, ambiente: string) {
  try {
    return await withTransaction(async tx => {
      if (!(await tem144(tx))) return 0;
      if (!(await tentarLimpezaDeAudio(tx, ambiente, empresa))) return 0;
      await travarAudioDaEmpresa(tx, ambiente, empresa, 'EXCLUSIVA');
      if (await empresaOperaAtendimento(tx, empresa, { piloto: pilotoOpcional(empresaPiloto), ambiente })) return 0;
      return encaminharAudiosSemDireito(tx, empresa, ambiente);
    });
  } catch (erro) {
    if (!eTransitorio(erro)) throw erro;
    registrar('[Atendimento WhatsApp]', 'notas de voz sem direito não encaminhadas', { falha: motivoSeguro(erro) });
    return 0;
  }
}
/** Silêncio em vigor para esta tarefa, lido pelo portão: falha passageira da leitura devolve a tarefa à fila, nunca a equipe. */
const estaCalada = (tx: DbExecutor, mensagem: Mensagem, conversaId: string, config: ConfiguracaoAtendimento | null) =>
  lerPortao('LEITURA_SILENCIO', async () => automaticaCalada(tx, mensagem, conversaId, config, await tem082(tx)));
async function reservarMensagem(tx: DbExecutor, mensagem: Mensagem, conversa: Conversa, config: ConfiguracaoAtendimento) {
    // Sem travar a configuração: a reserva corre sob a trava do rodízio, onde nada espera. Quem decide é o passo seguinte.
    const calada = await estaCalada(tx, mensagem, conversa.id, config);
    const valido = !calada && mensagemAindaValida(mensagem,conversa);
    if (mensagem.entrada_midia_tipo === 'AUDIO' && mensagem.texto === null && (!valido || entradaVencida(mensagem))) {
      const obsoleta = await existeEntradaPosteriorTratada(tx, mensagem);
      await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1", [mensagem.id]);
      if (obsoleta) return 'PROCESSADA' as const;
      return await encaminharAudioNaoTranscrito(tx, conversa) ? 'PROCESSADA' as const : 'ENCAMINHADA' as const;
    }
    // Revisão final (M4): entrada válida, mas parada na fila além do prazo: equipe, sem resposta automática.
    if (valido && entradaVencida(mensagem)) { await encaminharSemResposta(tx, conversa, mensagem, 'ENTRADA_VENCIDA'); return 'VENCIDA' as const; }
    await tx.query('UPDATE whatsapp_atendimento_mensagens SET estado=$2,iniciada_em=clock_timestamp() WHERE id=$1', [mensagem.id, valido ? 'PROCESSANDO' : calada && mensagem.direcao === 'ENTRADA' ? 'PROCESSADA' : 'CANCELADA']);
    if (!valido && !calada) await marcarRespostaVencida(tx, mensagem, conversa);
    return valido ? { mensagem, conversa, config } : 'CANCELADA' as const;
}
/**
 * F3 do Essencial: o buffet aumentou os dias de silêncio enquanto a tarefa corria. O resultado automático não é aplicado (nem
 * saída, nem passagem, nem consumo): a entrada termina como histórico e a conversa segue com o Wall-e, quieta. Sob a trava da
 * conversa, ANTES de gravar qualquer coisa, com a configuração lida em FOR SHARE: um salvamento simultâneo ou já vale aqui ou
 * espera esta transação. Pedido de parar ou de pausa não passa por aqui: vale também no silêncio.
 */
async function calouNoMeio(tx: DbExecutor, mensagem: Mensagem, conversaId: string, config: ConfiguracaoAtendimento | null) {
  if (!(await estaCalada(tx, mensagem, conversaId, config))) return false;
  await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1 AND estado='PROCESSANDO'", [mensagem.id]);
  return true;
}
const pedePausa = (passagem: Passagem | null | undefined) => !!passagem?.motivos.includes('PARAR_A_CONFIRMAR');
async function executarTarefa(deps: DependenciasWorker, { mensagem, conversa, config }: { mensagem: Mensagem; conversa: Conversa; config: ConfiguracaoAtendimento }) {
  // Daqui em diante tudo é da empresa DONA da tarefa (nunca da piloto por padrão).
  const empresa = mensagem.empresa_id, ambiente = mensagem.ambiente;
  const piloto = pilotoOpcional(empresaPiloto);
  const ehPiloto = ehPilotoDe(empresa, piloto);
  // 3b: teto mensal para toda empresa menos a piloto, que fica fora em qualquer canal (recorte de 23/11, Astra r2 P1).
  const pelaMeta = contaNoTeto(empresa, piloto);
  // C2 + C4 de novo antes do modelo, na gravação e antes de ENVIANDO (a piloto não tem esses portões: true sem consulta).
  // F7: leitura que falha antes de ENVIANDO é transitória (a tarefa volta para a fila).
  const opera = (tx: DbExecutor) => lerPortao('LEITURA_HABILITACAO', () => empresaOperaAtendimento(tx, empresa, { piloto, ambiente }));
  const relogio = deps.agora ?? (() => new Date());
  try {
    if (mensagem.direcao === 'ENTRADA') {
      // Fatia 9 r2 (Astra r1, P-F9-3): UM instante por tarefa de entrada, capturado no início. A data da festa (hoje), a
      // previsão de retorno e o Wall-e leem o mesmo relógio. O despacho é outra tarefa (ver P-F9-4 abaixo).
      const instante = relogio();
      const agoraFrase = () => instante;
      // Ordem lógica: as entradas seguem o horário do evento, não a ordem de chegada. A tarefa válida é a da versão
      // atual (a última a chegar), mas a resposta considera a entrada mais recente e as anteriores, em ordem.
      // Entrada antiga que chegou atrasada (ex.: retry do provedor) depois de uma mais recente já tratada: vira só
      // histórico. Responder agora repetiria a resposta à mensagem mais recente.
      if (await existeEntradaPosteriorTratada(db(), mensagem)) {
        await db().query("UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1 AND estado='PROCESSANDO'", [mensagem.id]);
        return 'PROCESSADA';
      }
      // Wall-e A1: entrada de áudio (sem texto) na fila. A transcrição é uma tarefa própria: o texto transcrito volta para
      // a fila e a próxima tarefa segue o caminho normal (pausa, limites, dado sensível, Wall-e, confirmação de data e
      // convidados). Qualquer falha: equipe, sem resposta automática.
      if (mensagem.texto === null) return await transcreverAudioDaEntrada(deps, mensagem, opera);
      // Só a sessão atual (24 h antes da última entrada) vai ao modelo: conversas antigas do contato ficam de fora.
      // Wall-e A1 r2 (achado 1): a origem (texto_origem, 144) vem junto, da MESMA linha: a resposta e o aviso de transcrição
      // decidem pela entrada mais recente pelo horário do evento, não pela que disparou a tarefa. to_jsonb: sem a 144 a
      // coluna não existe e a origem vem nula (como a leitura do motivo_cancelamento no despacho).
      const historico = (await db().query<{ id: string; texto: string; texto_origem: string | null }>("SELECT texto,id,to_jsonb(m)->>'texto_origem' AS texto_origem FROM whatsapp_atendimento_mensagens m WHERE conversa_id=$1 AND empresa_id=$2 AND direcao='ENTRADA' AND texto IS NOT NULL AND criada_em > $3::timestamptz - interval '24 hours' ORDER BY criada_em DESC,id DESC LIMIT 8", [conversa.id, empresa, conversa.ultima_entrada_em])).rows.reverse();
      const ultima = historico.at(-1);
      const atual = ultima?.texto ?? mensagem.texto ?? '';
      const origemAtual = ultima ? ultima.texto_origem : mensagem.texto_origem ?? null;
      // Com a 082 uma resposta pode ter várias saídas (texto + PDF): o limite conta respostas (grupos), não linhas.
      const r082 = await tem082(db());
      // Correção da pausa (revisão da candidata final): pedido de PAUSA reconhecido pelas regras vem ANTES do limite diário
      // e de qualquer caminho fixo (encaminhamento, fase B, falha do Wall-e). Nada é enviado — nem o texto fixo —, a conversa
      // vai para a equipe com o resumo de pausa e a marca persistente; sem modelo nem Wall-e. A recepção já desvia esses
      // pedidos da fila; esta barreira cobre entradas já enfileiradas (por uma recepção anterior à correção) e examina só
      // o texto da entrada MAIS RECENTE (`atual`): uma pausa numa entrada anterior, seguida de outra mensagem ainda na fila,
      // não é vista aqui (depois da correção a recepção nunca enfileira a pausa).
      if (pausaPedidaNaRecepcao(atual)) return r082 ? await passarEmSilencio(mensagem, registroDaPausa(atual, new Date().toISOString(), conversa.contexto), 'FILA') : await pausarSemMarca(mensagem);
      // Ecos do app (F1): resposta da equipe pelo app WhatsApp Business não gasta o limite diário do Wall-e.
      const respondidas = Number((await db().query<{ n: string }>(`SELECT count(${r082 ? 'DISTINCT COALESCE(origem_grupo_id,id)' : '*'}) AS n FROM whatsapp_atendimento_mensagens WHERE conversa_id=$1 AND empresa_id=$2 AND direcao='SAIDA' AND autor_usuario_id IS NULL${r082 ? " AND (fonte IS NULL OR fonte->>'tipo' IS DISTINCT FROM 'APP_WHATSAPP')" : ''} AND estado<>'CANCELADA' AND criada_em > clock_timestamp()-interval '24 hours'`, [conversa.id, empresa])).rows[0]?.n ?? 0);
      // M1: limite diário esgotado ⇒ equipe em SILÊNCIO (sem modelo, sem Wall-e e sem o texto fixo de encaminhamento), para
      // qualquer mensagem — inclusive uma paráfrase de pausa que só o modelo reconheceria: nada é classificado aqui, então o
      // resumo diz LIMITE_DIARIO (nunca uma pausa) e as marcas já gravadas na conversa ficam como estão.
      if (respondidas >= config.limites.respostasPor24h) return await encaminharPorLimite(mensagem, 'LIMITE_DIARIO', { causa: 'DIARIO', total: config.limites.respostasPor24h, mes: null });
      // 3b (D-LAN-3): teto mensal de mensagens do número pela Cloud API (equipe + Wall-e) já atingido ⇒ o Wall-e nem é
      // chamado e a conversa vai para a equipe em SILÊNCIO, como no limite diário. Este é só o atalho antes do modelo; a
      // garantia é a reserva atômica na gravação (gravarNoTeto). Leitura pelo portão (Astra r1, P2): falha transitória
      // devolve a entrada à fila, nada sai. Sem a 135 (situação null) o consumo não pode ser apurado: o Wall-e também não é
      // chamado (Termos 2026-11-25, Astra r1 P1).
      if (pelaMeta) {
        const situacaoTeto = await lerPortao('LEITURA_TETO_MENSAL', () => tetoDoMes(db(), empresa, ambiente));
        if (!situacaoTeto || situacaoTeto.estado === 'ATINGIDO') return await encaminharPorLimite(mensagem, 'LIMITE_MENSAL', limiteDoMes(situacaoTeto), opera);
      }
      // E-ME1 + F5 (revisão): antes de qualquer fonte ou modelo, o portão COMPLETO de novo — C1 (empresa ATIVA), K-PROC,
      // C3 (configuração vigente ligada) e C2 + C4. Revogada no intervalo desde a reserva: a entrada é cancelada, nada é
      // consultado nem enviado. Leitura que falhou: transitória.
      const vigente = await portaoAntesDoModelo(empresa, opera);
      if (!vigente) { await cancelarEntrada(mensagem, 'PORTAO_ANTES_DO_MODELO'); return 'CANCELADA' as const; }
      // Wall-e: só com a 082, a porta montada e a configuração VIGENTE ligada. PARAR continua no caminho fixo.
      if (deps.wallE && r082 && vigente.wallE?.ativo && comandoDireto(atual)?.intencao !== 'PARAR') return await responderWallE(deps.wallE, mensagem, conversa, atual, historico.map(m => m.texto), opera, vigente, agoraFrase, origemAtual, ultima?.id ?? mensagem.id);
      // Proteção final: em modo regras (ou sem porta de modelo) a fase B NUNCA chama o modelo, qualquer que seja o orçamento.
      // Sem comando direto, a conversa vai para a equipe com o texto fixo de encaminhamento (como na falha do modelo).
      const comando = comandoDireto(atual);
      if (!comando && (entendimentoSoRegras() || !deps.interpretar)) return await encaminharSemModelo(mensagem, 'PROCESSADA', opera, agoraFrase, 'SEM_INTERPRETACAO');
      // D1: dado de saúde na mensagem atual nunca vai ao modelo; a equipe recebe com o texto fixo de encaminhamento.
      if (!comando && dadoSensivel(atual)) return await encaminharSemModelo(mensagem, 'PROCESSADA', opera, agoraFrase, 'DADO_SENSIVEL');
      // Astra r3 (R-5, P2-2): sem direito comercial ao atendimento (a piloto também), a fase B não chama o modelo.
      if (!comando && deps.direitoModelo && !(await deps.direitoModelo(empresa))) return await encaminharSemModelo(mensagem, 'PROCESSADA', opera, agoraFrase, 'SEM_INTERPRETACAO');
      let plano: Interpretacao;
      try { plano = comando ?? await deps.interpretar!(empresa, entradaFaseB(historico.map(m => m.texto), atual, conversa.interesse), vigente); }
      catch (erro) { registrar('[Atendimento WhatsApp]', 'interpretação falhou', { falha: motivoSeguro(erro) }); return await encaminharSemModelo(mensagem, 'FALHOU', opera, agoraFrase); }
      const hoje = hojeOperacao(instante);
      // Data passada ou inexistente não substitui nem conserva interesse: uma data anterior já vencida também é descartada.
      const interesse = { data: dataDeInteresse(plano.data, hoje) ?? dataDeInteresse(conversa.interesse.data, hoje), convidados: plano.convidados ?? conversa.interesse.convidados };
      await withTransaction(async tx => {
        const empresaAtiva = await empresaAtivaPortao(tx, empresa);
        const atual = (await tx.query<Conversa>('SELECT * FROM whatsapp_atendimento_conversas WHERE id=$1 AND empresa_id=$2 AND ambiente=$3 FOR UPDATE', [conversa.id, empresa, ambiente])).rows[0];
        // Configuração VIGENTE, travada até gravar a saída: resposta publicada removida ou corrigida durante a chamada
        // ao modelo não sai com o texto antigo. A classificação vale; o texto vem da versão atual.
        const vigente = await configuracaoPortao(tx, empresa, true);
        if (!empresaAtiva || !atual || !mensagemAindaValida(mensagem,atual) || !atendimentoAtivo() || !vigente?.ativo || !(await opera(tx))) {
          await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id=$1", [mensagem.id]); return;
        }
        if (plano.intencao !== 'PARAR' && await calouNoMeio(tx, mensagem, atual.id, vigente)) return;
        const resposta = responder(vigente, plano, interesse, hoje, agoraFrase());
        // 3b: a resposta só fica gravada se couber no teto mensal (reserva do que o INSERT gravou, gravarNoTeto); senão o
        // savepoint desfaz tudo desta transação e a equipe recebe em silêncio (LIMITE_MENSAL).
        const coube = await gravarNoTeto(tx, mensagem, async () => {
        // Fatia 9 (Astra r4 da fatia 8, P-F8-1): a passagem da fase B grava o motivo na marca do aviso (com a 082): pedido de
        // atendente = PEDIDO_CLIENTE; interesse completo encaminhado = CONTRATACAO. Só o código do motivo, nunca o texto.
        // Fatia 9 r2 (P-F9-1): dúvida sem resposta publicada não é contratação: sem motivo, o aviso fica no texto genérico.
        const com082 = await tem082(tx);
        const motivoFaseB = !resposta.humano ? null : plano.intencao === 'HUMANO' ? 'PEDIDO_CLIENTE' : plano.intencao === 'INTERESSE' ? 'CONTRATACAO' : null;
        const motivoDaPassagem = motivoFaseB ? JSON.stringify({ motivos: [motivoFaseB] }) : null;
        const argsConversa = [conversa.id, JSON.stringify(interesse), resposta.encerrada ? 'ENCERRADA' : resposta.humano ? 'AGUARDANDO_HUMANO' : 'IA', resposta.encerrada];
        await tx.query(`UPDATE whatsapp_atendimento_conversas SET interesse=$2::jsonb,estado=$3${marcaNaFila(com082, '$3::text', '$5::jsonb', "'SEM_RESPOSTA_CADASTRADA'")},nao_contatar=nao_contatar OR $4,atualizada_em=clock_timestamp() WHERE id=$1`, com082 ? [...argsConversa, motivoDaPassagem] : argsConversa);
        // PARAR entendido pelo modelo: mesmo alcance da recepção nas pesquisas (só o WhatsApp), na mesma transação.
        if (resposta.encerrada) await suprimirPesquisasDoContato(tx, empresa, atual.contato);
        await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1", [mensagem.id]);
        if (!resposta.texto) return 0;
        // Wall-e A1 (D-TA-2): a entrada respondida (a mais recente, `origemAtual`) é nota de voz transcrita com aviso ainda
        // devido ⇒ o aviso fixo abre a resposta e a saída leva a marca em `fonte` (r2); sem caber no limite, sai sem os dois.
        const comAviso = (await avisoDeTranscricaoDevido(tx, mensagem, origemAtual)) ? comAvisoDeTranscricao(resposta.texto, LIMITE_TEXTO_SAIDA) : null;
        if (comAviso !== null) return (await tx.query<{ id: string }>(`INSERT INTO whatsapp_atendimento_mensagens(conversa_id,empresa_id,ambiente,origem_id,direcao,texto,estado,versao_conversa,fonte) VALUES($1,$2,$3,$4,'SAIDA',$5,'PENDENTE',$6,$7::jsonb) ON CONFLICT(origem_id) DO NOTHING RETURNING id`, [conversa.id, empresa, ambiente, mensagem.id, comAviso, atual.versao, JSON.stringify({ [MARCA_AVISO_TRANSCRICAO]: true })])).rows.length;
        return (await tx.query<{ id: string }>(`INSERT INTO whatsapp_atendimento_mensagens(conversa_id,empresa_id,ambiente,origem_id,direcao,texto,estado,versao_conversa) VALUES($1,$2,$3,$4,'SAIDA',$5,'PENDENTE',$6) ON CONFLICT(origem_id) DO NOTHING RETURNING id`, [conversa.id, empresa, ambiente, mensagem.id, resposta.texto, atual.versao])).rows.length;
        });
        if (coube !== true) await encaminharSemResposta(tx, atual, mensagem, 'LIMITE_MENSAL', coube);
      });
      return 'PROCESSADA';
    }
    // Marca envio antes de chamar o provedor. Em queda/timeout, não reenviar automaticamente.
    const destino = await withTransaction(async tx => {
      const empresaAtiva = await empresaAtivaPortao(tx, empresa);
      const atual = (await tx.query<Conversa>('SELECT * FROM whatsapp_atendimento_conversas WHERE id=$1 AND empresa_id=$2 AND ambiente=$3 FOR UPDATE', [conversa.id, empresa, ambiente])).rows[0];
      if (!atual) { await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id=$1 AND estado='PROCESSANDO'", [mensagem.id]); return null; }
      // M2 (12/10): a mensagem só avança de PROCESSANDO. Cancelada no intervalo (revogação, encerramento, PARAR, expiração),
      // nada é sobrescrito e nada sai.
      // Cancelada pela revogação/expiração do arquivo com a conversa travada por outro: o tratamento da conversa (memória
      // de envio e equipe) é feito aqui. to_jsonb: a coluna do motivo só existe com a 082.
      const agora = (await tx.query<{ estado: string; motivo: string | null }>("SELECT m.estado,to_jsonb(m)->>'motivo_cancelamento' AS motivo FROM whatsapp_atendimento_mensagens m WHERE m.id=$1 FOR UPDATE", [mensagem.id])).rows[0];
      if (agora?.estado === 'CANCELADA' && agora.motivo?.startsWith('ARQUIVO_')) await tratarConversaSemArquivo(tx, mensagem, atual);
      if (agora?.estado !== 'PROCESSANDO') return null;
      // M2 (revisão de 5699dfc): outra parte do MESMO grupo já falhou, foi cancelada ou ficou incerta (ex.: "failed" do
      // provedor aplicado enquanto esta estava reservada e segura por este worker): esta não sai sozinha. Cancelada com
      // GRUPO_INCOMPLETO, memória ajustada e equipe chamada (tratarSaidaQueFalhou). Já sob a trava da conversa.
      const doGrupo = mensagem as MensagemDeGrupo;
      if (doGrupo.origem_grupo_id && (await tx.query("SELECT 1 FROM whatsapp_atendimento_mensagens WHERE origem_grupo_id=$1 AND id<>$2 AND empresa_id=$3 AND ambiente=$4 AND conversa_id=$5 AND direcao='SAIDA' AND estado IN ('FALHOU','CANCELADA','INCERTO') LIMIT 1", [doGrupo.origem_grupo_id, doGrupo.id, empresa, ambiente, conversa.id])).rows.length) {
        await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA',motivo_cancelamento='GRUPO_INCOMPLETO' WHERE id=$1 AND estado='PROCESSANDO'", [doGrupo.id]);
        await tratarSaidaQueFalhou(tx, saidaDe(doGrupo), { certamenteNaoSaiu: true });
        return null;
      }
      // M2/M3 (12/10): arquivos desta saída e das saídas do mesmo grupo ainda por sair, travados FOR SHARE até o COMMIT que
      // grava ENVIANDO (a revogação, que trava a conversa antes do arquivo, espera). Um indisponível (revogado, vencido, empresa inativa) cancela a
      // saída e o resto do grupo com motivo, tira os materiais da memória de envio e passa a conversa à equipe: nunca um
      // "segue o PDF" sem o PDF nem cancelamento silencioso.
      // Termos 2026-11-25 (Astra r2, P1): saída AUTOMÁTICA de empresa que paga a Meta só sai com a contagem disponível (135).
      // Sem ela (ex.: saída enfileirada por código anterior, sem reserva), a saída e o resto do grupo são cancelados, nada vai ao
      // provedor e a conversa passa à equipe. Nada é reservado aqui: a reserva é da gravação (gravarNoTeto), nunca duas vezes.
      // A equipe (autor_usuario_id) e a piloto não passam por esta trava.
      if (pelaMeta && !mensagem.autor_usuario_id && !(await lerPortao('LEITURA_TETO_MENSAL', () => tem135(tx)))) {
        // Astra r3: a validade é lida ANTES de qualquer mudança. Saída obsoleta (uma entrada nova já mudou a versão, janela
        // fechada, prazo vencido, não contatar) só é cancelada com as irmãs; a conversa não é encaminhada nem tem a versão
        // incrementada, para não invalidar a entrada nova, que segue o próprio caminho (sem a 135, vai à equipe).
        const aindaValida = mensagemAindaValida(mensagem, atual);
        await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id=$1 AND estado='PROCESSANDO'", [mensagem.id]);
        if (await temControlesPrivacidade(tx)) await tratarSaidaQueFalhou(tx, saidaDe(doGrupo), { certamenteNaoSaiu: true, encaminhar: aindaValida, versaoEsperada: atual.versao, causa: 'SEM_CONTAGEM' });
        if (aindaValida) await tx.query(`UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'${marcaNaFila(await tem082(tx), "'AGUARDANDO_HUMANO'", null, "'SEM_CONTAGEM'")},versao=versao+1,atualizada_em=clock_timestamp() WHERE id=$1 AND estado='IA' AND versao=$2`, [atual.id, atual.versao]);
        else await marcarRespostaVencida(tx, mensagem, atual);
        registrar('[Atendimento WhatsApp]', 'saída cancelada - contagem mensal indisponível');
        return null;
      }
      if (await arquivoDoGrupoIndisponivel(tx, mensagem)) { await cancelarGrupoSemArquivo(tx, mensagem, atual); return null; }
      const autorAtivo = !mensagem.autor_usuario_id || await lerPortao('LEITURA_AUTOR', async () => (await tx.query("SELECT u.id FROM usuarios_administrativos u JOIN memberships m ON m.usuario_id=u.id WHERE u.id=$1 AND u.ativo=true AND m.empresa_id=$2 AND m.status='ATIVA' AND m.papel IN ('ADMINISTRATIVO','REPRESENTANTE_AUTORIZADO')", [mensagem.autor_usuario_id,empresa])).rows.length > 0);
      // Resposta automática gerada antes da última alteração da configuração (resposta publicada removida, corrigida,
      // nome ou limites mudados) não sai: pode carregar texto revogado. Comparação no banco, com precisão total. A
      // mensagem fixa de encaminhamento e as mensagens humanas não dependem das respostas publicadas.
      // Alcance da trava: o FOR SHARE dura só até o COMMIT desta transação, que marca ENVIANDO. O POST ao provedor
      // acontece depois, fora dela. Um salvamento que chega antes do COMMIT espera e grava `atualizada_em` depois; um
      // salvamento depois do COMMIT NÃO retém o envio já iniciado: o texto lido aqui sai (ou termina INCERTO).
      const vigente = await configuracaoPortao(tx, empresa, true);
      const revogada = !mensagem.autor_usuario_id && !ehEncaminhamentoFixo(mensagem) && ((await tx.query("SELECT 1 FROM whatsapp_atendimento_config c JOIN whatsapp_atendimento_mensagens m ON m.empresa_id=c.empresa_id AND m.ambiente=c.ambiente WHERE m.id=$1 AND c.empresa_id=$2 AND c.ambiente=$3 AND c.atualizada_em > m.criada_em", [mensagem.id, empresa, ambiente])).rows.length > 0
        || !(await materialAindaAutorizado(tx, mensagem, empresa, ambiente)));
      const calada = await estaCalada(tx, mensagem, atual.id, vigente);
      const valida = !calada && mensagemAindaValida(mensagem,atual);
      const ok = empresaAtiva && autorAtivo && !revogada && contatoPermitido(atual.contato) && valida && atendimentoAtivo() && vigente?.ativo && await opera(tx);
      // Fatia 9 (Astra r4 da fatia 8, P-F8-3): a contingência fica isenta da revogação, mas o texto é RECOMPOSTO aqui com a
      // configuração vigente e o relógio do despacho (horário corrigido depois do enfileiramento vale; aberta agora, sai o
      // texto sem previsão). O texto gravado acompanha o que vai ao provedor.
      // Fatia 9 r3 (Astra r2, P-F9-4): o relógio do despacho é lido AQUI, uma vez, depois das travas (conversa, mensagem,
      // configuração FOR SHARE) e das validações, logo antes de recompor e marcar ENVIANDO: uma espera pela trava que
      // atravessa a abertura da equipe não promete previsão com a equipe já atendendo.
      const recomposto = ok && vigente && ehEncaminhamentoFixo(mensagem) ? mensagemEncaminhamento(vigente.horarioEquipe, relogio()) : null;
      if (recomposto !== null) await tx.query("UPDATE whatsapp_atendimento_mensagens SET texto=$2 WHERE id=$1 AND estado='PROCESSANDO'", [mensagem.id, recomposto]);
      // Wall-e A1 r2 (achado 3): a chave do áudio é revalidada no despacho. Desligada depois da gravação, a saída automática
      // que o worker marcou com o aviso (marca em `fonte`, nunca o começo do texto; eco e equipe não têm a marca) sai sem
      // ele: texto (ou legenda; anexo que não tinha legenda volta a nulo) e marca regravados antes de ENVIANDO, iguais ao envio.
      const semAviso = ok && !mensagem.autor_usuario_id && temMarcaDeAviso(mensagem.fonte) && !audioAtivo() ? semAvisoDeTranscricao(mensagem.texto) : undefined;
      if (semAviso !== undefined) await tx.query(`UPDATE whatsapp_atendimento_mensagens SET texto=$2,fonte=NULLIF(fonte-'${MARCA_AVISO_TRANSCRICAO}','{}'::jsonb) WHERE id=$1 AND estado='PROCESSANDO'`, [mensagem.id, semAviso]);
      await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado=$2,iniciada_em=clock_timestamp() WHERE id=$1 AND estado='PROCESSANDO'", [mensagem.id, ok ? 'ENVIANDO' : 'CANCELADA']);
      // Revogada quando ainda seria enviada, com a IA conduzindo: o cliente ficaria sem resposta, então a conversa vai
      // para a equipe. Estado humano (AGUARDANDO_HUMANO, HUMANO, ENCERRADA) e responsável não mudam.
      if (revogada && valida && atual.estado === 'IA') await tx.query(`UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'${marcaNaFila(await tem082(tx), "'AGUARDANDO_HUMANO'", null, "'RESPOSTA_REVOGADA'")},versao=versao+1,atualizada_em=clock_timestamp() WHERE id=$1 AND estado='IA'`, [atual.id]);
      if (!valida && !calada) await marcarRespostaVencida(tx, mensagem, atual);
      if (!ok) return null;
      // Arquivo próprio (082): URL pública com o token do arquivo, na origem https configurada; sem ela, nada sai (FALHOU).
      const arquivo = mensagem.midia_arquivo_id ? (await tx.query<{ token: string; nome: string }>('SELECT token,nome FROM whatsapp_atendimento_arquivos WHERE id=$1 AND empresa_id=$2 AND ambiente=$3', [mensagem.midia_arquivo_id, empresa, ambiente])).rows[0] : null;
      return { contato: atual.contato, texto: recomposto !== null ? recomposto : semAviso !== undefined ? semAviso : mensagem.texto, urlArquivo: arquivo ? urlPublicaArquivo(origemMidia() ?? undefined, mensagem.midia_arquivo_id!, arquivo.token, arquivo.nome) : null };
    });
    if (!destino) return 'CANCELADA';
    // Daqui em diante não há transação nem trava abertas (rede). Assumir durante ENVIANDO é recusado pela API até o
    // resultado; alteração da configuração neste intervalo não cancela o envio já marcado.
    // Foto/vídeo (081): tipo e URL vêm da própria linha (copiados da mensagem pronta no servidor); o texto é a legenda.
    const provedorId = await deps.enviar(destino.contato, conteudoDaMensagem({ ...mensagem, texto: destino.texto, url_arquivo: destino.urlArquivo }), { empresaId: empresa, ambiente, conversaId: conversa.id, saidaId: mensagem.id, piloto: ehPiloto });
    await withTransaction(async tx => {
      // E-ME1 (§5): trava por identificador ANTES de gravá-lo: um callback simultâneo vê a saída já com o identificador.
      await travarProvedor(tx, ambiente, provedorId);
      await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='SUBMETIDA',provedor_id=$2 WHERE id=$1 AND estado='ENVIANDO'", [mensagem.id, provedorId]);
      // Status que chegou antes do retorno do envio é aplicado agora e sai da tabela.
      await correlacionarStatus(tx, empresa, ambiente, provedorId);
    });
    return 'SUBMETIDA';
  } catch (erro) {
    // E-ME1 + F7: leitura transitória de C1–C4 (antes de ENVIANDO, nada saiu): a tarefa volta para a fila, sem fechar. A
    // transação que leu foi desfeita inteira: nenhuma saída, nenhuma mudança de conversa.
    if (eTransitorio(erro)) {
      await db().query("UPDATE whatsapp_atendimento_mensagens SET estado='PENDENTE',iniciada_em=NULL WHERE id=$1 AND estado='PROCESSANDO'", [mensagem.id]);
      return 'ADIADA' as const;
    }
    // Recusa do provedor ou transporte sem configuração: nada saiu, termina FALHOU. Demais falhas no envio: INCERTO.
    const naoEnviada = erro instanceof Error && ['ATENDIMENTO_ENVIO_RECUSADO', 'ATENDIMENTO_TRANSPORTE_NAO_CONFIGURADO'].includes(erro.message);
    return await withTransaction(async tx => {
      const final = (await tx.query<{ estado: string }>("UPDATE whatsapp_atendimento_mensagens SET estado=CASE WHEN estado='ENVIANDO' AND NOT $2::boolean THEN 'INCERTO' ELSE 'FALHOU' END WHERE id=$1 AND estado IN ('PROCESSANDO','ENVIANDO') RETURNING estado", [mensagem.id, naoEnviada])).rows[0]?.estado;
      // F3 do Essencial: a falha foi antes de responder. Só chama a equipe se a tarefa ainda era nossa e da versão atual da
      // conversa (eco, devolução ou mensagem nova já a invalidaram, como em recuperarTrabalhosInterrompidos) e se a equipe não
      // está na conversa pelo celular. Nos outros casos a entrada termina e a conversa fica como está. Se esta leitura também falhar, a tarefa fica para recuperarTrabalhosInterrompidos.
      if (mensagem.direcao === 'ENTRADA') {
        const versao = (await tx.query<{ versao: string }>('SELECT versao FROM whatsapp_atendimento_conversas WHERE id=$1 FOR UPDATE', [conversa.id])).rows[0]?.versao;
        if (!final || String(versao) !== String(mensagem.versao_conversa) || await estaCalada(tx, mensagem, conversa.id, await configuracaoPortao(tx, mensagem.empresa_id, true))) return 'PROCESSADA' as const;
      }
      // M3 (revisão de 69dc301) e M2 (revisão de 5699dfc): mesmo tratamento da falha informada depois pelo provedor
      // (correlacionarStatus) — irmãs na fila canceladas com GRUPO_INCOMPLETO, memória ajustada, equipe chamada. O que já saiu
      // continua com o cliente; INCERTO nunca é reenviado.
      // F2 do Essencial: a equipe lê se a resposta não saiu, se não há confirmação ou se o Wall-e parou antes de responder.
      const causa: CausaSilencio = mensagem.direcao === 'ENTRADA' ? 'FALHA_AO_RESPONDER' : final === 'INCERTO' ? 'ENVIO_INCERTO' : 'ENVIO_FALHOU';
      if (final && await temControlesPrivacidade(tx)) await tratarSaidaQueFalhou(tx, saidaDe(mensagem as MensagemDeGrupo), { certamenteNaoSaiu: final === 'FALHOU', causa });
      const com082 = await tem082(tx);
      await tx.query(`UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'${marcaNaFila(com082, "'AGUARDANDO_HUMANO'", null, '$2::text')},versao=versao+1,atualizada_em=clock_timestamp() WHERE id=$1 AND estado='IA'`, com082 ? [conversa.id, causa] : [conversa.id]);
      return 'ENCAMINHADA' as const;
    });
  }
}

/**
 * Modelo indisponível ou orçamento recusado: a conversa vai para a equipe e o contato recebe só o texto fixo de
 * encaminhamento (limite diário esgotado não passa por aqui: vai em silêncio, `encaminharPorLimite`). Revalida tudo sob a trava da conversa: se um atendente assumiu ou chegou
 * entrada nova durante a chamada, nada é criado (a entrada é cancelada).
 */
/** Leituras de portão (C1/C3) dentro das transações do worker: falha ⇒ transitória (F7). */
async function empresaAtivaPortao(tx: DbExecutor, empresa: string) {
  return lerPortao('LEITURA_EMPRESA', async () => (await tx.query("SELECT id FROM empresas WHERE id=$1 AND status='ATIVA' FOR SHARE", [empresa])).rows.length > 0);
}
function configuracaoPortao(tx: DbExecutor, empresa: string, travar = false) {
  return lerPortao('LEITURA_CONFIGURACAO', () => configuracao(tx, empresa, travar));
}
/**
 * F5 (revisão da E-ME1, §2.2): portão completo imediatamente antes de qualquer fonte (Wall-e) ou modelo (fase B): C1, K-PROC,
 * C3 e C2 + C4. Devolve a configuração VIGENTE (usada pela fase B e pelo Wall-e, nunca a capturada na reserva) ou null.
 */
async function portaoAntesDoModelo(empresa: string, opera: (tx: DbExecutor) => Promise<boolean>) {
  const leitor = db();
  if (!(await empresaAtivaPortao(leitor, empresa)) || !atendimentoAtivo()) return null;
  const vigente = await configuracaoPortao(leitor, empresa);
  if (!vigente?.ativo || !(await opera(leitor))) return null;
  return vigente;
}
/** Entrada recusada por um portão: CANCELADA, com o motivo só no log (sem empresa, contato ou texto). */
async function cancelarEntrada(mensagem: Mensagem, motivo: 'PORTAO_ANTES_DO_MODELO' | 'PORTAO_ENCAMINHAMENTO') {
  await db().query("UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id=$1 AND estado='PROCESSANDO'", [mensagem.id]);
  registrar('[Atendimento WhatsApp]', 'entrada cancelada pelo portão', { motivo });
}
/** Saídas ainda na fila da conversa viram CANCELADA. SKIP LOCKED (como no encerramento): a linha que outro worker
 *  segura agora é cancelada por ele mesmo ao revalidar sob a trava da conversa (nao_contatar ou versão nova). */
async function cancelarSaidasNaFila(tx: DbExecutor, conversaId: string, empresa: string, ambiente: string) {
  await tx.query(`UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id IN (SELECT id FROM whatsapp_atendimento_mensagens
    WHERE conversa_id=$1 AND empresa_id=$2 AND ambiente=$3 AND direcao='SAIDA' AND estado='PENDENTE' FOR UPDATE SKIP LOCKED)`, [conversaId, empresa, ambiente]);
}
/**
 * Pedido de parar reconhecido no worker: o MESMO bloqueio definitivo da recepção (ENCERRADA + nao_contatar, versão
 * nova), a entrada fica PROCESSADA e as saídas na fila são canceladas. Vale mesmo que a conversa tenha mudado nesse meio
 * tempo: o pedido do cliente é respeitado sempre. Nada depois desfaz o bloqueio: a recepção não reabre conversa com
 * nao_contatar, o worker não processa entradas dela e a equipe não envia (ATENDIMENTO_CONTATO_BLOQUEADO).
 */
async function bloquearPorPedido(mensagem: Mensagem, contato: string, registro: Passagem | null = null) {
  const empresa = mensagem.empresa_id, ambiente = mensagem.ambiente;
  await withTransaction(async tx => {
    // Rodada 18: reclamação junto do pedido de parar fica na fila da equipe (AGUARDANDO_HUMANO + passagem), com o mesmo
    // bloqueio (nao_contatar): nada é enviado e a equipe não consegue assumir nem responder (ATENDIMENTO_CONTATO_BLOQUEADO).
    if (registro) await tx.query(`UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'${marcaNaFila(true, "'AGUARDANDO_HUMANO'", '$3::jsonb')},nao_contatar=true,passagem=$3::jsonb,versao=versao+1,atualizada_em=clock_timestamp() WHERE id=$1 AND empresa_id=$2`, [mensagem.conversa_id, empresa, JSON.stringify(registro)]);
    else await tx.query("UPDATE whatsapp_atendimento_conversas SET estado='ENCERRADA',nao_contatar=true,versao=versao+1,atualizada_em=clock_timestamp() WHERE id=$1 AND empresa_id=$2", [mensagem.conversa_id, empresa]);
    await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1 AND estado='PROCESSANDO'", [mensagem.id]);
    await cancelarSaidasNaFila(tx, mensagem.conversa_id, empresa, ambiente);
    // Pesquisa de satisfação (110): mesmo alcance do PARAR da recepção (só o WhatsApp), na mesma transação.
    await suprimirPesquisasDoContato(tx, empresa, contato);
  });
  return 'PROCESSADA' as const;
}
/**
 * Pausa sem a 082 (não há onde gravar a marca nem o resumo): a conversa vai para a equipe e nada é enviado; as saídas
 * automáticas na fila são canceladas. Revalida sob a trava da conversa, como os demais caminhos.
 */
async function pausarSemMarca(mensagem: Mensagem) {
  const empresa = mensagem.empresa_id, ambiente = mensagem.ambiente;
  await withTransaction(async tx => {
    const atual = (await tx.query<Conversa>('SELECT * FROM whatsapp_atendimento_conversas WHERE id=$1 FOR UPDATE', [mensagem.conversa_id])).rows[0];
    if (!atual || !mensagemAindaValida(mensagem, atual)) { await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id=$1 AND estado='PROCESSANDO'", [mensagem.id]); return; }
    await tx.query(`UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'${marcaNaFila(await tem082(tx))},versao=versao+1,atualizada_em=clock_timestamp() WHERE id=$1`, [atual.id]);
    await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1 AND estado='PROCESSANDO'", [mensagem.id]);
    await tx.query(`UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id IN (SELECT id FROM whatsapp_atendimento_mensagens
      WHERE conversa_id=$1 AND empresa_id=$2 AND ambiente=$3 AND direcao='SAIDA' AND estado='PENDENTE' AND autor_usuario_id IS NULL FOR UPDATE SKIP LOCKED)`, [atual.id, empresa, ambiente]);
  });
  return 'PROCESSADA' as const;
}
/**
 * M1: limite diário de respostas esgotado. Revalida sob a trava da conversa (empresa, automação, configuração, versão) e
 * encaminha em silêncio (encaminharSemResposta, LIMITE_DIARIO). Obsoleta: CANCELADA, como nos demais caminhos.
 * Com `opera` (atalho do teto mensal, Astra r3 P2): revalida também a habilitação (C2 + C4) sob a trava; revogada ⇒ CANCELADA.
 */
async function encaminharPorLimite(mensagem: Mensagem, origem: Extract<OrigemSemResposta, 'LIMITE_DIARIO' | 'LIMITE_MENSAL'>, limite: LimitePassagem, opera?: (tx: DbExecutor) => Promise<boolean>) {
  const empresa = mensagem.empresa_id;
  return withTransaction(async tx => {
    const empresaAtiva = await empresaAtivaPortao(tx, empresa);
    const atual = (await tx.query<Conversa>('SELECT * FROM whatsapp_atendimento_conversas WHERE id=$1 AND empresa_id=$2 AND ambiente=$3 FOR UPDATE', [mensagem.conversa_id, empresa, mensagem.ambiente])).rows[0];
    const vigente = await configuracaoPortao(tx, empresa, true);
    if (!empresaAtiva || !atual || !mensagemAindaValida(mensagem, atual) || !atendimentoAtivo() || !vigente?.ativo || (opera && !(await opera(tx)))) {
      await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id=$1 AND estado='PROCESSANDO'", [mensagem.id]); return 'ENCAMINHADA' as const;
    }
    if (await calouNoMeio(tx, mensagem, atual.id, vigente)) return 'PROCESSADA' as const;
    await encaminharSemResposta(tx, atual, mensagem, origem, limite);
    return 'ENCAMINHADA' as const;
  });
}
/** F2 do Essencial: o que a equipe lê quando o limite do mês parou a conversa. Sem contagem ⇒ não apurável; com saldo ⇒ a
 *  resposta é que não cabia (texto + PDF), e o Wall-e segue nas outras conversas. */
const limiteDoMes = (s: Pick<SituacaoTeto, 'mes' | 'limite' | 'estado'> | null): LimitePassagem => !s ? { causa: 'SEM_CONTAGEM', total: null, mes: null } : { causa: s.estado === 'ATINGIDO' ? 'MES_ATINGIDO' : 'SEM_VAGA', total: s.limite, mes: s.mes };
/**
 * Wall-e A1: transcreve o áudio de uma entrada PROCESSANDO. O id da mídia veio da linha lida na reserva (o gatilho da 144
 * o apagou no mesmo UPDATE): um retry, uma recuperação ou uma reentrega nunca transcrevem de novo. Download e modelo fora
 * de qualquer transação e sem trava. Depois, numa transação curta sob a trava da conversa, revalida tudo e: texto válido ⇒
 * grava texto + texto_origem e devolve a entrada para a fila (PENDENTE); senão ⇒ equipe, sem resposta
 * (AUDIO_NAO_TRANSCRITO). Só transcreve com a porta (modo modelo), a chave
 * WHATSAPP_ATENDIMENTO_AUDIO, a 144, o direito da empresa (ao atendimento e ao áudio) e o portão completo; o orçamento é conferido na porta.
 */
async function transcreverAudioDaEntrada(deps: DependenciasWorker, mensagem: Mensagem, opera: (tx: DbExecutor) => Promise<boolean>) {
  const empresa = mensagem.empresa_id, ambiente = mensagem.ambiente;
  const midiaId = mensagem.entrada_midia_tipo === 'AUDIO' && typeof mensagem.entrada_midia_id === 'string' ? mensagem.entrada_midia_id : null;
  const conversaVigente = (ex: DbExecutor, travar = false) => ex.query<Conversa>(
    `SELECT * FROM whatsapp_atendimento_conversas WHERE id=$1 AND empresa_id=$2 AND ambiente=$3${travar ? ' FOR UPDATE' : ''}`, [mensagem.conversa_id, empresa, ambiente]);
  const linhaVigente = (ex: DbExecutor, travar = false) => ex.query<{ estado: string; vazia: boolean }>(
    `SELECT estado,texto IS NULL AS vazia FROM whatsapp_atendimento_mensagens WHERE id=$1 AND empresa_id=$2 AND ambiente=$3 AND conversa_id=$4${travar ? ' FOR UPDATE' : ''}`, [mensagem.id, empresa, ambiente, mensagem.conversa_id]);
  const direitoVigente = async (ex: DbExecutor) => !!deps.direitoModelo && !!deps.direitoAudio && await deps.direitoModelo(empresa, ex) && await deps.direitoAudio(empresa, ex) && audioAtivo() && !entendimentoSoRegras();
  // Wall-e A1 r3 (Astra r2, P1): conversa vigente, contato ainda permitido e entrada ainda PROCESSANDO e sem texto.
  // Conferido ANTES do download (contato retirado da lista entre a recepção e a reserva ⇒ nenhum byte baixado) e de novo
  // antes do provedor (autorizarEnvio).
  const entradaVigente = async (ex: DbExecutor) => {
    const atual = (await conversaVigente(ex)).rows[0];
    const linha = (await linhaVigente(ex)).rows[0];
    return !!atual && mensagemAindaValida(mensagem, atual) && contatoPermitido(atual.contato) && linha?.estado === 'PROCESSANDO' && linha.vazia;
  };
  const autorizarEnvio = async () => {
    if (!(await portaoAntesDoModelo(empresa, opera))) return false;
    const ex = db();
    return await entradaVigente(ex) && await direitoVigente(ex);
  };
  let texto: string | null = null, causa = 'SEM_ID_DE_MIDIA';
  if (midiaId) {
    if (!deps.transcrever || entendimentoSoRegras()) causa = 'SEM_MODELO';
    else if (!audioAtivo()) causa = 'DESLIGADO';
    else if (!(await tem144(db()))) causa = 'SEM_144';
    else if (!(await direitoVigente(db()))) causa = 'SEM_DIREITO';
    else if (deps.transcricaoDisponivel && !deps.transcricaoDisponivel()) causa = 'TRANSCRICAO_INDISPONIVEL';
    else if (!(await portaoAntesDoModelo(empresa, opera))) causa = 'PORTAO_ANTES_DO_MODELO';
    else if (!(await entradaVigente(db()))) causa = 'ENTRADA_OU_CONTATO_REVOGADO';
    else {
      try {
        const audio = await (deps.baixarAudio ?? ((e: string, id: string) => baixarAudioDaEmpresa(e, id)))(empresa, midiaId);
        if (!(await autorizarEnvio())) causa = 'SEM_AUTORIZACAO';
        else {
          const r = await deps.transcrever(empresa, audio, autorizarEnvio);
          if (r.ok) texto = r.texto; else causa = r.causa;
        }
      } catch (erro) { causa = erro instanceof AudioIndisponivel ? `DOWNLOAD_${erro.causa}` : motivoSeguro(erro); }
    }
  }
  if (texto === null) registrar('[Atendimento WhatsApp]', 'áudio não transcrito', { falha: causa });
  return withTransaction(async tx => {
    const empresaAtiva = await empresaAtivaPortao(tx, empresa);
    const atual = (await conversaVigente(tx, true)).rows[0];
    const linha = (await linhaVigente(tx, true)).rows[0];
    const escopo = [mensagem.id, empresa, ambiente, mensagem.conversa_id];
    // Só cancela quando a conversa sumiu ou a tarefa já não é nossa (outro caminho a concluiu, recuperou ou preencheu):
    // quem a tirou de PROCESSANDO cuidou dela. Wall-e A1 r3 (Astra r2, P2): empresa suspensa no intervalo NÃO cancela:
    // com a entrada ainda PROCESSANDO na conversa certa, cai abaixo na passagem por áudio não transcrito (sem texto
    // gravado), e a conversa fica com a equipe, sem retomada automática quando a empresa voltar.
    if (!atual || linha?.estado !== 'PROCESSANDO' || !linha.vazia) {
      await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id=$1 AND estado='PROCESSANDO' AND empresa_id=$2 AND ambiente=$3 AND conversa_id=$4", escopo);
      return 'CANCELADA' as const;
    }
    // Sem a 144 agora (rollback no intervalo), o texto não teria a marca: a equipe recebe o áudio, como antes.
    if (texto !== null && empresaAtiva && mensagemAindaValida(mensagem, atual) && contatoPermitido(atual.contato) && atendimentoAtivo() && (await configuracaoPortao(tx, empresa))?.ativo
      && await opera(tx) && await tem144(tx) && await direitoVigente(tx)) {
      const controlada = await aplicarControlesDaRecepcao(tx, atual, texto, new Date(mensagem.criada_em).toISOString());
      await tx.query("UPDATE whatsapp_atendimento_mensagens SET texto=$5,texto_origem='TRANSCRICAO_AUDIO',estado=$6,iniciada_em=NULL WHERE id=$1 AND empresa_id=$2 AND ambiente=$3 AND conversa_id=$4 AND estado='PROCESSANDO'",
        [...escopo, texto, controlada ? 'PROCESSADA' : 'PENDENTE']);
      return 'PROCESSADA' as const;
    }
    await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1 AND empresa_id=$2 AND ambiente=$3 AND conversa_id=$4 AND estado='PROCESSANDO'", escopo);
    // Trava o prazo do silêncio que encaminharAudioNaoTranscrito relê.
    await configuracaoPortao(tx, empresa, true);
    return await encaminharAudioNaoTranscrito(tx, atual) ? 'PROCESSADA' as const : 'ENCAMINHADA' as const;
  });
}
/**
 * 3b: grava as saídas (`gravar`, que devolve quantas o INSERT gravou: RETURNING) e reserva EXATAMENTE essas no teto
 * mensal do Wall-e (135), na mesma transação. Retry em que a saída já existe (ON CONFLICT DO NOTHING, por qualquer chave)
 * grava 0 e reserva 0 (Astra r3, P2). Não coube: ROLLBACK TO SAVEPOINT desfaz o que `gravar` fez; devolve o
 * limite da própria recusa (mês, total e causa lidos sob a trava da reserva), para a passagem não registrar outro momento.
 * Empresas fora do teto (a piloto) gravam sem reserva. Falha da reserva é transitória (lerPortao): a transação inteira
 * volta e a entrada, à fila.
 */
async function gravarNoTeto(tx: DbExecutor, mensagem: Mensagem, gravar: () => Promise<number>): Promise<true | LimitePassagem> {
  if (!contaNoTeto(mensagem.empresa_id, pilotoOpcional(empresaPiloto))) { await gravar(); return true; }
  await tx.query('SAVEPOINT teto_mensal');
  const gravadas = await gravar();
  // Nada gravado (sem texto ou retry): não reserva nem bloqueia, mesmo com o teto já baixado abaixo do usado.
  if (gravadas === 0) { await tx.query('RELEASE SAVEPOINT teto_mensal'); return true; }
  let somado = null as ConsumoSomado | null, recusa = null as ConsumoSomado | null;
  const limite = tetoMensal();
  if (await lerPortao('RESERVA_TETO_MENSAL', () => reservarConsumo(tx, mensagem.empresa_id, mensagem.ambiente, gravadas, limite, (c) => { somado = c; }, (c) => { recusa = c; }))) {
    await tx.query('RELEASE SAVEPOINT teto_mensal');
    // F2 do Essencial: passou de 80% ou de 100% agora ⇒ marca do e-mail, na mesma transação; falha dela não desfaz a resposta.
    await marcarAvisoLimite(tx, mensagem.conversa_id, somado, gravadas, () => tem082(tx));
    return true;
  }
  await tx.query('ROLLBACK TO SAVEPOINT teto_mensal');
  return limiteDoMes(recusa && { ...recusa, limite, estado: recusa.usadas >= limite ? 'ATINGIDO' : 'NORMAL' });
}
/**
 * Wall-e A1 (D-TA-2): a resposta automática leva o aviso de transcrição? Só quando a entrada RESPONDIDA (`origem`: a
 * texto_origem da entrada mais recente pelo horário do evento, a mesma cujo texto foi respondido — r2, achado 1) é texto
 * transcrito de nota de voz, com a chave do áudio ligada, a 082 (fonte) e a 144 presentes, e a conversa ainda não tem
 * nenhuma saída automática com a MARCA do aviso (fonte, r2 — achado 2: eco do app ou texto com o mesmo começo nunca têm a
 * marca) que o provedor ACEITOU (SUBMETIDA ou ENTREGUE; "read" também vira ENTREGUE). Sem coluna nova: a própria saída
 * gravada é o registro. Saída marcada ainda na fila, em envio, cancelada, FALHOU ou INCERTO não conta: na dúvida o aviso
 * sai de novo (duplicado é tolerável; aviso nunca enviado não é). Roda na transação que grava a resposta, sob a trava da
 * conversa.
 */
async function avisoDeTranscricaoDevido(tx: DbExecutor, mensagem: Mensagem, origem: string | null | undefined) {
  if (mensagem.direcao !== 'ENTRADA' || origem !== 'TRANSCRICAO_AUDIO' || !audioAtivo() || !(await tem082(tx)) || !(await tem144(tx))) return false;
  return !(await tx.query(`SELECT 1 FROM whatsapp_atendimento_mensagens WHERE conversa_id=$1 AND empresa_id=$2 AND ambiente=$3 AND direcao='SAIDA'
    AND autor_usuario_id IS NULL AND estado IN ('SUBMETIDA','ENTREGUE') AND fonte->>'${MARCA_AVISO_TRANSCRICAO}'='true' LIMIT 1`, [mensagem.conversa_id, mensagem.empresa_id, mensagem.ambiente])).rows.length;
}
/** Pedido de parar AMBÍGUO: nada é enviado (nem o texto fixo de encaminhamento); a equipe recebe a conversa com o resumo,
 *  sem o bloqueio definitivo, e decide. */
async function passarEmSilencio(mensagem: Mensagem, passagem: Passagem, origem: Extract<OrigemMarcaPausa, 'FILA' | 'WALLE'>) {
  const empresa = mensagem.empresa_id, ambiente = mensagem.ambiente;
  await withTransaction(async tx => {
    const atual = (await tx.query<Conversa>('SELECT * FROM whatsapp_atendimento_conversas WHERE id=$1 FOR UPDATE', [mensagem.conversa_id])).rows[0];
    if (!atual || !mensagemAindaValida(mensagem, atual)) { await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id=$1 AND estado='PROCESSANDO'", [mensagem.id]); return; }
    if (!pedePausa(passagem) && await calouNoMeio(tx, mensagem, atual.id, await configuracaoPortao(tx, empresa, true))) return;
    // Rodada 22: pedido de parar sem bloqueio definitivo marca a conversa: nenhum envio automático depois (só a equipe).
    // B5: a marca sempre registra a origem (FILA = barreira do worker; WALLE = silêncio do Wall-e).
    const marca = passagem.motivos.includes('PARAR_A_CONFIRMAR') ? { semAutomatico: { motivo: 'PARAR_A_CONFIRMAR', em: passagem.em, origem } } : {};
    await tx.query(`UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO',passagem=$2::jsonb,contexto=${contextoNaFila('contexto||$3::jsonb', "'AGUARDANDO_HUMANO'", '$2::jsonb')},versao=versao+1,atualizada_em=clock_timestamp() WHERE id=$1`, [atual.id, JSON.stringify(passagem), JSON.stringify(marca)]);
    await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1 AND estado='PROCESSANDO'", [mensagem.id]);
    await cancelarSaidasNaFila(tx, atual.id, empresa, ambiente);
  });
  return 'PROCESSADA' as const;
}
/**
 * F6 (revisão da E-ME1): TODO caminho que cria saída revalida o portão completo na transação que a grava, inclusive este
 * fallback (regras, falha do modelo, falha do Wall-e, resultado sem saídas): C1, K-PROC, C3 e C2 + C4 (modo, conexão e
 * direito). Revogada ou rollback depois da verificação anterior: a entrada é cancelada, nenhuma saída nasce.
 */
async function encaminharSemModelo(mensagem: Mensagem, estadoEntrada: 'FALHOU' | 'PROCESSADA', opera: (tx: DbExecutor) => Promise<boolean>, agoraFrase: () => Date, causa: CausaSilencio = 'FALHA_AO_RESPONDER') {
  const empresa = mensagem.empresa_id, ambiente = mensagem.ambiente;
  return withTransaction(async tx => {
    const empresaAtiva = await empresaAtivaPortao(tx, empresa);
    const atual = (await tx.query<Conversa>('SELECT * FROM whatsapp_atendimento_conversas WHERE id=$1 AND empresa_id=$2 AND ambiente=$3 FOR UPDATE', [mensagem.conversa_id, empresa, ambiente])).rows[0];
    const vigente = empresaAtiva && atual && mensagemAindaValida(mensagem, atual) && atendimentoAtivo() ? await configuracaoPortao(tx, empresa, true) : null;
    const valido = Boolean(vigente?.ativo && await opera(tx));
    if (!valido || !vigente) {
      await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id=$1 AND estado='PROCESSANDO'", [mensagem.id]);
      registrar('[Atendimento WhatsApp]', 'entrada cancelada pelo portão', { motivo: 'PORTAO_ENCAMINHAMENTO' }); return 'ENCAMINHADA' as const;
    }
    if (await calouNoMeio(tx, mensagem, atual.id, vigente)) return 'PROCESSADA' as const;
    // 3b: o texto fixo de encaminhamento também conta para a Meta; sem vaga no teto, a equipe recebe em silêncio. O estado
    // final da entrada fica DENTRO do savepoint (Astra r2, P3): sem vaga, ele é desfeito e encaminharSemResposta acha a
    // entrada em PROCESSANDO e a deixa PROCESSADA (LIMITE_MENSAL), em vez de FALHOU.
    const coube = await gravarNoTeto(tx, mensagem, async () => {
    await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado=$2 WHERE id=$1 AND estado='PROCESSANDO'", [mensagem.id, estadoEntrada]);
    const versao = Number(atual.versao) + 1, com082 = await tem082(tx);
    await tx.query(`UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'${marcaNaFila(com082, "'AGUARDANDO_HUMANO'", null, '$3::text')},versao=$2,atualizada_em=clock_timestamp() WHERE id=$1`, com082 ? [atual.id, versao, causa] : [atual.id, versao]);
    // Fatia 8 (Astra r2, P2): com a 082, a origem fica gravada na saída e é ela que isenta o envio da revogação.
    // Fatia 9 (Astra r4 da fatia 8, P-F8-2): com ou sem a 082, o texto usa o horário vigente. Sem a 082 não há origem
    // gravada: a saída não é isenta e passa pela revalidação da configuração no envio (como qualquer saída sem fonte).
    const texto = mensagemEncaminhamento(vigente.horarioEquipe, agoraFrase());
    return (await tx.query<{ id: string }>(com082
      ? `INSERT INTO whatsapp_atendimento_mensagens(conversa_id,empresa_id,ambiente,origem_id,direcao,texto,estado,versao_conversa,fonte) VALUES($1,$2,$3,$4,'SAIDA',$5,'PENDENTE',$6,$7::jsonb) ON CONFLICT(origem_id) DO NOTHING RETURNING id`
      : `INSERT INTO whatsapp_atendimento_mensagens(conversa_id,empresa_id,ambiente,origem_id,direcao,texto,estado,versao_conversa) VALUES($1,$2,$3,$4,'SAIDA',$5,'PENDENTE',$6) ON CONFLICT(origem_id) DO NOTHING RETURNING id`,
      com082 ? [atual.id, empresa, ambiente, mensagem.id, texto, versao, fonteEncaminhamento()] : [atual.id, empresa, ambiente, mensagem.id, texto, versao])).rows.length;
    });
    if (coube !== true) await encaminharSemResposta(tx, atual, mensagem, 'LIMITE_MENSAL', coube);
    return 'ENCAMINHADA' as const;
  });
}

/**
 * Saída automática do Wall-e que usa material da biblioteca: no envio, cada material citado na fonte precisa continuar
 * PUBLICADO, com envio automático autorizado e na MESMA versão (FOR SHARE até marcar ENVIANDO). Editado, arquivado ou
 * desautorizado depois da resposta: a saída não sai (revogada). Linhas sem fonte do Wall-e não dependem disto.
 */
type MensagemDeGrupo = Mensagem & { origem_grupo_id?: string | null; midia_pronta_id?: string | null };
const saidaDe = (m: MensagemDeGrupo): SaidaQueFalhou => ({ id: m.id, conversa_id: m.conversa_id, empresa_id: m.empresa_id, ambiente: m.ambiente, origem_grupo_id: m.origem_grupo_id ?? null, midia_pronta_id: m.midia_pronta_id ?? null, autor_usuario_id: m.autor_usuario_id });
/** Algum arquivo próprio desta saída ou das saídas ainda por sair do mesmo grupo está indisponível? (trava FOR SHARE) */
async function arquivoDoGrupoIndisponivel(tx: DbExecutor, mensagem: Mensagem) {
  const m = mensagem as MensagemDeGrupo;
  if (!m.midia_arquivo_id && !m.origem_grupo_id) return false;
  // F8: o arquivo e as irmãs só contam dentro da empresa e do ambiente da saída; arquivo referenciado de outra empresa
  // não existe para ela (indisponível: a saída não sai).
  const r = await tx.query<{ disponivel: boolean }>(`SELECT (${ARQUIVO_DISPONIVEL_SQL}) AND a.empresa_id=$4 AND a.ambiente=$5 AS disponivel FROM whatsapp_atendimento_arquivos a
    WHERE a.id IN (SELECT x.midia_arquivo_id FROM whatsapp_atendimento_mensagens x WHERE x.midia_arquivo_id IS NOT NULL AND x.conversa_id=$3 AND x.empresa_id=$4 AND x.ambiente=$5
      AND (x.id=$1 OR ($2::uuid IS NOT NULL AND x.origem_grupo_id=$2 AND x.direcao='SAIDA' AND x.estado IN ('PENDENTE','PROCESSANDO'))))
    ORDER BY a.id FOR SHARE OF a`, [m.id, m.origem_grupo_id ?? null, m.conversa_id, m.empresa_id, m.ambiente]);
  const esperados = Number((await tx.query<{ n: string }>(`SELECT count(DISTINCT x.midia_arquivo_id) AS n FROM whatsapp_atendimento_mensagens x WHERE x.midia_arquivo_id IS NOT NULL AND x.conversa_id=$3 AND x.empresa_id=$4 AND x.ambiente=$5
      AND (x.id=$1 OR ($2::uuid IS NOT NULL AND x.origem_grupo_id=$2 AND x.direcao='SAIDA' AND x.estado IN ('PENDENTE','PROCESSANDO')))`, [m.id, m.origem_grupo_id ?? null, m.conversa_id, m.empresa_id, m.ambiente])).rows[0]?.n ?? 0);
  return r.rows.length < esperados || r.rows.some((x) => !x.disponivel);
}
/** Cancela a saída e o que resta do grupo (motivo ARQUIVO_INDISPONIVEL), limpa a memória de envio e chama a equipe. */
async function cancelarGrupoSemArquivo(tx: DbExecutor, mensagem: Mensagem, atual: Conversa) {
  const m = mensagem as MensagemDeGrupo;
  const canceladas = (await tx.query<{ midia_pronta_id: string | null }>(`UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA',motivo_cancelamento='ARQUIVO_INDISPONIVEL'
    WHERE id IN (SELECT id FROM whatsapp_atendimento_mensagens WHERE (id=$1 OR ($2::uuid IS NOT NULL AND origem_grupo_id=$2 AND direcao='SAIDA' AND estado='PENDENTE'))
      AND empresa_id=$3 AND ambiente=$4 AND conversa_id=$5 AND estado IN ('PENDENTE','PROCESSANDO') FOR UPDATE SKIP LOCKED) RETURNING midia_pronta_id`, [m.id, m.origem_grupo_id ?? null, m.empresa_id, m.ambiente, m.conversa_id])).rows;
  await tratarConversaSemArquivo(tx, mensagem, atual, canceladas.map((x) => x.midia_pronta_id).filter((x): x is string => !!x));
}
/**
 * Conversa de uma saída cancelada por arquivo indisponível (ou de um grupo incompleto, M3): os materiais cancelados saem
 * da memória de envio do Wall-e e, se a saída era automática, a conversa vai para a equipe. Idempotente. Sem a lista, lê do banco as saídas do
 * grupo canceladas com motivo de arquivo.
 */
async function tratarConversaSemArquivo(tx: DbExecutor, mensagem: Mensagem, atual: Conversa, lista?: string[]) {
  const m = mensagem as MensagemDeGrupo;
  // F8: tudo filtrado pela empresa e pelo ambiente da saída.
  const prontas = lista ?? (await tx.query<{ midia_pronta_id: string }>(`SELECT midia_pronta_id FROM whatsapp_atendimento_mensagens WHERE (id=$1 OR ($2::uuid IS NOT NULL AND origem_grupo_id=$2))
    AND empresa_id=$3 AND ambiente=$4 AND conversa_id=$5 AND estado='CANCELADA' AND midia_pronta_id IS NOT NULL AND to_jsonb(whatsapp_atendimento_mensagens)->>'motivo_cancelamento' IN ('ARQUIVO_INDISPONIVEL','ARQUIVO_REVOGADO')`, [m.id, m.origem_grupo_id ?? null, m.empresa_id, m.ambiente, m.conversa_id])).rows.map((x) => x.midia_pronta_id);
  if (prontas.length) await tx.query(`UPDATE whatsapp_atendimento_conversas SET contexto=jsonb_set(contexto,'{enviados}',COALESCE((SELECT jsonb_agg(e) FROM jsonb_array_elements(contexto->'enviados') e
    WHERE NOT (e->>'prontaId' = ANY($2::text[]))),'[]'::jsonb)) WHERE id=$1 AND empresa_id=$3 AND ambiente=$4 AND jsonb_typeof(contexto->'enviados')='array'`, [atual.id, prontas, m.empresa_id, m.ambiente]);
  if (!mensagem.autor_usuario_id) await tx.query(`UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'${marcaNaFila(true, "'AGUARDANDO_HUMANO'", null, "'ARQUIVO_INDISPONIVEL'")},versao=versao+1,atualizada_em=clock_timestamp() WHERE id=$1 AND empresa_id=$2 AND ambiente=$3 AND estado='IA'`, [atual.id, m.empresa_id, m.ambiente]);
}
async function materialAindaAutorizado(tx: DbExecutor, mensagem: Mensagem, empresa: string, ambiente: string) {
  const fonte = mensagem.fonte as { tipo?: string; fontes?: { tipo?: string; id?: string; versao?: number }[] } | null | undefined;
  if (mensagem.autor_usuario_id || fonte?.tipo !== 'WALLE') return true;
  const prontas = new Map<string, number>();
  for (const f of fonte.fontes ?? []) if (f.tipo === 'PRONTA' && typeof f.id === 'string' && Number.isInteger(f.versao)) prontas.set(f.id, f.versao!);
  if (!prontas.size) return true;
  const r = await tx.query<{ id: string }>(`SELECT p.id FROM whatsapp_atendimento_mensagens_prontas p JOIN unnest($3::uuid[],$4::bigint[]) AS f(id,versao) ON p.id=f.id AND p.versao=f.versao
    WHERE p.empresa_id=$1 AND p.ambiente=$2 AND p.ativa AND p.estado='PUBLICADA' AND p.envio_automatico FOR SHARE OF p`, [empresa, ambiente, [...prontas.keys()], [...prontas.values()]]);
  return r.rows.length === prontas.size;
}

/**
 * Wall-e (082). Entender e resolver (modelo e leituras) ficam FORA de transação; a gravação revalida tudo sob a trava
 * da conversa: atendente assumiu, entrada nova, empresa/automação/Wall-e desligados ⇒ nada é criado (entrada cancelada).
 * Grava a memória e a passagem e cria as saídas da mesma entrada em ordem (texto, depois anexos), num grupo único
 * (origem_grupo_id + ordem): retry não duplica e uma entrada nova cancela as saídas ainda na fila (versão da conversa).
 * Falha ao entender/consultar: o caminho fixo de encaminhamento, sem inventar resposta.
 */
/** Memória do Wall-e na conversa; `marca` = SQL_MARCA_PENDENTE (com a 132, 6º parâmetro) ou vazio. */
function memoriaDaConversa(marca: string) {
  const base = "$3::jsonb || (SELECT COALESCE(jsonb_object_agg(k,v),'{}'::jsonb) FROM jsonb_each(COALESCE(contexto,'{}'::jsonb)) t(k,v) WHERE k IN ('semAutomatico','avisoEquipe','silencio','avisoLimite','origemDeclaradaEntradaId'))";
  return `UPDATE whatsapp_atendimento_conversas SET interesse=$2::jsonb,contexto=${contextoNaFila(base, '$5::text', '$4::jsonb')},passagem=COALESCE($4::jsonb,passagem),estado=$5,atualizada_em=clock_timestamp()${marca} WHERE id=$1`;
}
async function responderWallE(porta: PortaWallE, mensagem: Mensagem, conversa: Conversa, texto: string, historico: string[], opera: (tx: DbExecutor) => Promise<boolean>, config: ConfiguracaoAtendimento, agoraFrase: () => Date, origem: string | null | undefined, entradaId: string) {
  const empresa = mensagem.empresa_id, ambiente = mensagem.ambiente;
  const hoje = hojeOperacao(agoraFrase());
  const declaracao = entradaId === mensagem.id && !origem && !dadoSensivel(texto)
    ? await respostaDeOrigem(db(), mensagem, texto).catch(() => null) : null;
  let resultado: ResultadoWallE | null = null;
  if (!declaracao) {
    // F5: `config` é a VIGENTE lida pelo portão completo logo antes (ativo e Wall-e ligados), nunca a capturada na reserva.
    try {
      resultado = await porta.responder({ empresa, ambiente, contato: conversa.contato, texto, historico, contexto: conversa.contexto ?? {}, config, hoje, agora: agoraFrase().toISOString() });
    } catch (erro) {
      // 20/11: sem log, a falha em production ficou invisível. Só o código do motivo, nunca o texto do cliente.
      registrar('[Atendimento WhatsApp]', 'resposta do Wall-e falhou', { falha: motivoSeguro(erro) });
      return await encaminharSemModelo(mensagem, 'FALHOU', opera, agoraFrase);
    }
    // Pedido de parar entendido pelo Wall-e (paráfrase que a recepção não bloqueou, com o trecho validado sem modelo).
    if (resultado.parar) return await bloquearPorPedido(mensagem, conversa.contato, resultado.passagem);
    if (resultado.silencio && resultado.passagem) return await passarEmSilencio(mensagem, resultado.passagem, 'WALLE');
    if (!resultado.saidas.length) { registrar('[Atendimento WhatsApp]', 'resposta do Wall-e falhou', { falha: 'WALLE_SEM_SAIDAS' }); return await encaminharSemModelo(mensagem, 'FALHOU', opera, agoraFrase); }
  }
  await withTransaction(async tx => {
    const empresaAtiva = await empresaAtivaPortao(tx, empresa);
    const atual = (await tx.query<Conversa>('SELECT * FROM whatsapp_atendimento_conversas WHERE id=$1 AND empresa_id=$2 AND ambiente=$3 FOR UPDATE', [conversa.id, empresa, ambiente])).rows[0];
    const vigente = await configuracaoPortao(tx, empresa, true);
    if (!empresaAtiva || !atual || !mensagemAindaValida(mensagem, atual) || !atendimentoAtivo() || !vigente?.ativo || !vigente.wallE?.ativo || !(await opera(tx))) {
      await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id=$1", [mensagem.id]); return;
    }
    if (!pedePausa(resultado?.passagem) && await calouNoMeio(tx, mensagem, atual.id, vigente)) return;
    // 3b (Astra r1, P1 + r3, P2): o grupo INTEIRO gravado nesta tentativa (texto + anexos) é reservado de uma vez, pelo que o
    // INSERT gravou (retry com saída já existente reserva 0); não coube ⇒ o savepoint desfaz tudo, nenhuma saída, e a equipe
    // recebe em silêncio (LIMITE_MENSAL). Duas conversas ao mesmo tempo serializam na linha do consumo: nenhuma passa do teto.
    const coube = await gravarNoTeto(tx, mensagem, async () => {
    if (declaracao) return gravarRespostaDeOrigem(tx, atual, mensagem, declaracao);
    if (!resultado) throw new Error("WALLE_SEM_RESULTADO");
    // Memória sem o último entendimento (trechos do texto do cliente): só os dados da festa, enviados e correções.
    const contexto: typeof resultado.contexto & { campanhaSitePendente?: string; pedidoFestaMensagemId?: string; pedidoOrigemMensagemId?: string } = { ...resultado.contexto };
    delete contexto.campanhaSitePendente;
    delete contexto.pedidoFestaMensagemId;
    delete contexto.pedidoOrigemMensagemId;
    if (contexto.aguardandoInteresse && campanhaDaMensagemSite(empresa, texto)) delete contexto.aguardandoInteresse;
    const marca = await temMarcaPendente(tx);
    if (marca) {
      // Só o worker indica a entrada qualificada. Adiar uma tentativa ou receber
      // uma mensagem sem intenção comercial não muda a prova do pedido.
      const pedidoAnterior=atual.contexto?.pedidoFestaMensagemId;
      // A tarefa reservada pode ser de uma entrada atrasada. A prova e a referência
      // acompanham a mesma entrada que forneceu o texto classificado pelo Wall-e.
      if(qualificaPedidoFesta(resultado)) contexto.pedidoFestaMensagemId=entradaId;
      else if(atual.oportunidade_pendente_em && typeof pedidoAnterior==='string')
        contexto.pedidoFestaMensagemId=pedidoAnterior;
      // 162: o PRIMEIRO pedido ainda pendente decide a origem. Um anúncio que chega enquanto a captura está adiada não é
      // a origem do pedido que já existia.
      const primeiroAnterior=atual.contexto?.pedidoOrigemMensagemId ?? pedidoAnterior;
      const primeiro=atual.oportunidade_pendente_em && typeof primeiroAnterior==='string' ? primeiroAnterior : contexto.pedidoFestaMensagemId;
      if(primeiro) contexto.pedidoOrigemMensagemId=primeiro;
      // A referência pertence ao pedido pendente e vem da mensagem recebida, fora da interpretação do modelo.
      const anterior = atual.contexto?.campanhaSitePendente;
      const referencia = typeof anterior === 'string' && atual.oportunidade_pendente_em
        ? anterior : qualificaPedidoFesta(resultado) ? campanhaDaMensagemSite(empresa, texto) : null;
      if (referencia) contexto.campanhaSitePendente = referencia;
    }
    delete contexto.ultimoEntendimento;
    // U2r 7b: passagem do regime de várias unidades ⇒ o interesse fica o da conversa relida sob a trava (nada recalculado).
    const interesse = resultado.manterInteresse ? atual.interesse : { data: dataDeInteresse(contexto.data ?? null, hoje), convidados: contexto.convidados ?? null };
    // A marca de "sem automático" (rodada 22) nunca é apagada pela memória nova do Wall-e.
    // Wall-e 1a (r2): pedido de festa nova MARCA a conversa nesta mesma instrução (com a 132): a marca só se perde se a
    // resposta inteira for desfeita. O cartão é gravado ao fim do lote, fora desta transação.
    const memoria = [atual.id, JSON.stringify(interesse), JSON.stringify(contexto), resultado.passagem ? JSON.stringify(resultado.passagem) : null, resultado.passagem ? 'AGUARDANDO_HUMANO' : 'IA'];
    await tx.query(marca ? memoriaDaConversa(SQL_MARCA_PENDENTE) : memoriaDaConversa(''), marca ? [...memoria, qualificaPedidoFesta(resultado)] : memoria);
    await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1", [mensagem.id]);
    const base = (await tx.query<{ t: string }>('SELECT clock_timestamp()::text AS t')).rows[0].t;
    // Wall-e A1 (D-TA-2): a entrada respondida (`origem`, r2) é nota de voz transcrita com aviso ainda devido ⇒ o aviso fixo
    // abre a primeira saída do grupo, que leva a marca em `fonte` (r2); sem caber no limite, sai sem os dois.
    const aviso = await avisoDeTranscricaoDevido(tx, mensagem, origem);
    // 162: frase fixa da campanha comprovada pelo protocolo do site, escrita por código (walle/campanha.ts). O aviso do
    // áudio continua abrindo a resposta; sem caber no limite, sai sem a frase.
    const campanha = await contextoDaCampanha(tx, { id: atual.id, empresa, ambiente }, resultado, hoje, LIMITE_TEXTO_SAIDA - (aviso ? AVISO_TRANSCRICAO.length + 2 : 0));
    let gravadas = 0;
    for (const [ordem, s] of resultado.saidas.slice(0, 10).entries()) {
      const a = s.anexo;
      const resposta = a ? a.legenda : s.texto;
      const comCampanha = campanha && ordem === 0 && !a && resposta ? comFraseDaCampanha(resposta, campanha.frase) : null;
      const original = comCampanha ?? resposta;
      const comAviso = aviso && ordem === 0 ? comAvisoDeTranscricao(original, a ? LIMITE_LEGENDA_ENVIO : LIMITE_TEXTO_SAIDA, a ? 'UTF16' : 'CARACTERES') : null;
      const corpo = comAviso ?? original;
      // Acolhimento não é pedido. Só a pergunta é antecipada, nunca a marca de oportunidade.
      const antecipada = resultado.conviteInicial && !atual.oportunidade_pendente_em && !origem
        && entradaId === mensagem.id && !campanhaDaMensagemSite(empresa, texto);
      const pergunta = ordem === 0 && corpo && !a && !campanha && marca && !contexto.campanhaSitePendente
        && !resultado.passagem && !resultado.manterInteresse && !resultado.silencio && (antecipada || qualificaPedidoFesta(resultado))
        && !contexto.pendente?.confirmarData && !contexto.pendente?.campos.some(c => ['tema', 'pacote', 'unidade'].includes(c))
        ? await perguntaDeOrigem(tx, atual, hoje, contexto.unidade ?? null, LIMITE_TEXTO_SAIDA - [...corpo].length) : null;
      if (pergunta && antecipada) pergunta.menu.antecipada = true;
      gravadas += (await tx.query<{ id: string }>(`INSERT INTO whatsapp_atendimento_mensagens(conversa_id,empresa_id,ambiente,origem_id,origem_grupo_id,ordem,direcao,texto,estado,versao_conversa,midia_tipo,midia_url,midia_arquivo_id,midia_nome,midia_pronta_id,midia_pronta_versao,fonte,criada_em)
        VALUES($1,$2,$3,$4,$5,$6,'SAIDA',$7,'PENDENTE',$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::timestamptz + $17::interval) ON CONFLICT DO NOTHING RETURNING id`,
      [atual.id, empresa, ambiente, ordem === 0 ? mensagem.id : null, mensagem.id, ordem, pergunta ? corpo + pergunta.texto : corpo, atual.versao, a?.tipo ?? null, a && !a.arquivoId ? a.midiaUrl : null, a?.arquivoId ?? null, a?.arquivoId ? a.nome : null, a?.prontaId ?? null, a?.versao ?? null,
        JSON.stringify({ tipo: 'WALLE', fontes: s.fontes, ...(pergunta ? { origemDeclarada: pergunta.menu } : {}), ...(comAviso !== null ? { [MARCA_AVISO_TRANSCRICAO]: true } : {}), ...(comCampanha !== null ? { [MARCA_CAMPANHA]: campanha!.campanhaId } : {}) }), base, `${ordem} milliseconds`])).rows.length;
    }
    return gravadas;
    });
    if (coube !== true) await encaminharSemResposta(tx, atual, mensagem, 'LIMITE_MENSAL', coube);
  });
  return 'PROCESSADA' as const;
}
