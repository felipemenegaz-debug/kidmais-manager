import { MOTIVOS_PASSAGEM, type LimitePassagem, type MotivoPassagem } from './walle/tipos.ts';
import { diaFalado, mesDoInstante, nomeDoMes, viradaDoMes, type UsoDoMes } from './uso-mes.ts';
import type { SilencioCelular } from './silencio-celular.ts';

/**
 * F2 do Wall-e no Essencial (29/12/2026): por que o Wall-e está quieto nesta conversa, em linguagem da equipe. Só texto
 * fixo, escolhido pelo estado e pelos CÓDIGOS gravados na passagem; nunca leva trecho da conversa. Puro: a tela calcula
 * com o que a lista já trouxe. null = o Wall-e pode responder (ou a conversa foi encerrada).
 */
export type OrigemSilencio = 'AUDIO_NAO_TRANSCRITO' | 'ENTRADA_VENCIDA' | 'AUTOMACAO_DESLIGADA';
const ORIGENS: readonly OrigemSilencio[] = ['AUDIO_NAO_TRANSCRITO', 'ENTRADA_VENCIDA', 'AUTOMACAO_DESLIGADA'];
/** Saída do Wall-e sem motivo na passagem: gravada em `contexto.silencio` ao entrar na fila (aviso-equipe.ts, contextoNaFila). */
export type CausaSilencio = 'DESLIGADO_AO_CHEGAR' | 'SEM_TEXTO' | 'JA_COM_A_EQUIPE' | 'SEM_RESPOSTA_CADASTRADA' | 'DADO_SENSIVEL' | 'SEM_INTERPRETACAO' | 'FALHA_AO_RESPONDER'
  | 'RESPOSTA_REVOGADA' | 'ARQUIVO_INDISPONIVEL' | 'ENVIO_FALHOU' | 'ENVIO_INCERTO' | 'SEM_CONTAGEM';
/** Lido da conversa no servidor: motivos e dados da passagem atual e se há pausa pedida. */
export type SinalSilencio = { motivos: MotivoPassagem[]; origem: OrigemSilencio | null; limite: LimitePassagem | null; causa: CausaSilencio | null; pausaPedida: boolean;
  /** A resposta automática da versão atual passou do prazo na fila e não saiu; a conversa segue com o Wall-e. */
  respostaVencida: boolean;
  /** F3: a equipe respondeu pelo celular e o período escolhido ainda não acabou. */
  celular?: SilencioCelular | null };
export type ContextoSilencio = {
  /** Envio, chave da IA e atendimento da empresa ligados. */
  ligado: boolean;
  uso: Pick<UsoDoMes, 'mes' | 'limite' | 'estado'> | null;
  /** O plano transcreve áudio? null = não foi possível saber. */
  audioNoPlano: boolean | null;
  agora: Date;
};
/** `tipo`: para a tela não repetir a mesma informação (LIMITE_MES), mostrar como ligar (DESLIGADO) e permitir devolver antes do prazo (CELULAR). */
export type MotivoSilencio = { motivo: string; detalhe: string; tipo?: 'LIMITE_MES' | 'DESLIGADO' | 'CELULAR' };

const FICA = 'O Wall-e só volta a esta conversa se você devolver.';
const NADA = 'Nada foi enviado à família.';
const TEXTO: Record<Exclude<MotivoPassagem, 'SEM_RESPOSTA_AUTOMATICA' | 'LIMITE_DIARIO' | 'LIMITE_MENSAL'>, MotivoSilencio> = {
  PEDIDO_CLIENTE: { motivo: 'Pediu para falar com uma pessoa.', detalhe: FICA },
  NEGOCIACAO: { motivo: 'Pediu desconto ou condição especial.', detalhe: 'Desconto fora da tabela é decisão da equipe.' },
  INFORMACAO_INDISPONIVEL: { motivo: 'Perguntou algo que não está cadastrado.', detalhe: 'Responda e, se for comum, cadastre a resposta em Configurações.' },
  CONTRATACAO: { motivo: 'Quer contratar.', detalhe: 'A equipe confirma data, pacote e valores.' },
  CONTRATO_PROPRIO: { motivo: 'Assunto de uma festa já contratada.', detalhe: 'O Wall-e não fala de contrato particular.' },
  RESTRICAO_ALIMENTAR: { motivo: 'Falou de alergia ou restrição alimentar.', detalhe: 'A equipe confirma os ingredientes com segurança.' },
  RECLAMACAO: { motivo: 'Fez uma reclamação.', detalhe: 'Reclamação é sempre com a equipe.' },
  PAGAMENTO: { motivo: 'Falou de pagamento.', detalhe: 'A equipe confere pagamentos e cobranças.' },
  INSTRUCAO_SUSPEITA: { motivo: 'A mensagem tentou dar ordens ao Wall-e.', detalhe: 'Leia a conversa antes de responder.' },
  FALHA: { motivo: 'O Wall-e não conseguiu consultar uma informação.', detalhe: FICA },
  PARAR_A_CONFIRMAR: { motivo: 'Pediu uma pausa nas mensagens.', detalhe: 'O Wall-e não volta a esta conversa. Só a equipe responde.' },
  BLOQUEADO_A_PEDIDO: { motivo: 'A família pediu para não receber mensagens.', detalhe: 'Novos envios estão bloqueados.' },
};
const SEM_CONTAGEM: MotivoSilencio = { motivo: 'Não foi possível conferir o limite do mês.', detalhe: `Sem essa conta, o Wall-e não responde. ${FICA}` };
const CAUSA: Record<CausaSilencio, MotivoSilencio> = {
  DESLIGADO_AO_CHEGAR: { motivo: 'O Wall-e estava desligado quando a mensagem chegou.', detalhe: FICA },
  SEM_TEXTO: { motivo: 'Chegou uma mensagem sem texto.', detalhe: 'O Wall-e não lê foto nem arquivo. Veja no celular e responda.' },
  JA_COM_A_EQUIPE: { motivo: 'A conversa anterior deste contato estava com a equipe.', detalhe: FICA },
  SEM_RESPOSTA_CADASTRADA: TEXTO.INFORMACAO_INDISPONIVEL,
  DADO_SENSIVEL: { motivo: 'Falou de saúde ou de um dado sensível.', detalhe: 'Esse assunto é sempre com a equipe.' },
  SEM_INTERPRETACAO: { motivo: 'A leitura automática de mensagens não estava disponível.', detalhe: FICA },
  FALHA_AO_RESPONDER: { motivo: 'O Wall-e teve uma falha ao responder.', detalhe: 'Confira a conversa e responda.' },
  RESPOSTA_REVOGADA: { motivo: 'A resposta foi cancelada antes de sair.', detalhe: 'As configurações ou o material mudaram. Responda por aqui.' },
  ARQUIVO_INDISPONIVEL: { motivo: 'O arquivo da resposta não está mais disponível.', detalhe: 'A resposta não saiu completa. Confira a conversa e responda.' },
  ENVIO_FALHOU: { motivo: 'A resposta do Wall-e não saiu pelo WhatsApp.', detalhe: 'A família pode não ter recebido tudo. Confira a conversa e responda.' },
  ENVIO_INCERTO: { motivo: 'Não deu para confirmar se a resposta chegou.', detalhe: 'Confira no celular antes de responder de novo.' },
  SEM_CONTAGEM,
};
const VENCIDA: MotivoSilencio = { motivo: 'O prazo acabou antes de o Wall-e enviar a resposta completa.', detalhe: 'Confira o que já saiu, assuma a conversa e responda. O Wall-e só responde se a família escrever de novo.' };
const DESLIGADO: MotivoSilencio = { motivo: 'O Wall-e está desligado.', detalhe: 'As conversas ficam com a equipe até ele ser ligado.', tipo: 'DESLIGADO' };

/** O JSON gravado é lido como dado: só códigos e números conhecidos passam. A origem e o limite só valem com o motivo deles. */
export function lerSinalSilencio(l: { motivos: unknown; origem: unknown; limite: unknown; causa: unknown; pausa: unknown; vencida: unknown }): SinalSilencio {
  const motivos = (Array.isArray(l.motivos) ? l.motivos : []).filter((m): m is MotivoPassagem => (MOTIVOS_PASSAGEM as readonly unknown[]).includes(m));
  const q = (l.limite && typeof l.limite === 'object' ? l.limite : {}) as Record<string, unknown>;
  const causaLimite = motivos.includes('LIMITE_DIARIO') && q.causa === 'DIARIO' ? q.causa
    : motivos.includes('LIMITE_MENSAL') && (q.causa === 'MES_ATINGIDO' || q.causa === 'SEM_VAGA' || q.causa === 'SEM_CONTAGEM') ? q.causa : null;
  return { motivos, origem: motivos.includes('SEM_RESPOSTA_AUTOMATICA') ? ORIGENS.find((o) => o === l.origem) ?? null : null,
    limite: causaLimite ? { causa: causaLimite, total: Number.isInteger(q.total) ? Number(q.total) : null, mes: typeof q.mes === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(q.mes) ? q.mes : null } : null,
    causa: typeof l.causa === 'string' && Object.hasOwn(CAUSA, l.causa) ? l.causa as CausaSilencio : null, pausaPedida: l.pausa === true, respostaVencida: l.vencida === true };
}

/** Conversa que foi para a equipe pelo limite do mês: o que a parou é o da passagem; o que fazer agora depende de hoje. */
function paradaPeloMes({ limite: l, motivos, celular }: SinalSilencio, ctx: ContextoSilencio): MotivoSilencio {
  if (l?.causa === 'SEM_CONTAGEM') return SEM_CONTAGEM;
  // Passagem anterior à F2: não guardou o mês nem o tipo, e por isso não volta sozinha (paradaSoPeloLimiteDe).
  if (!l?.mes) return { motivo: 'Parou pelo limite de mensagens do mês.', detalhe: `${NADA} ${FICA}` };
  const antigo = mesDoInstante(ctx.agora) > l.mes, semVaga = l.causa === 'SEM_VAGA';
  const motivo = semVaga ? 'A resposta não cabia nas mensagens que restavam no mês.' : antigo ? `Parou pelo limite de mensagens de ${nomeDoMes(l.mes)}.` : l.total === null ? 'Limite de mensagens do mês atingido.' : `Limite de ${l.total.toLocaleString('pt-BR')} mensagens do mês atingido.`;
  if (!ctx.ligado) return { motivo, detalhe: 'O Wall-e está desligado agora.', tipo: 'DESLIGADO' };
  // Outro motivo junto: não volta sozinha (paradaSoPeloLimiteDe).
  if (motivos.length > 1) return { motivo, detalhe: FICA };
  // A equipe também respondeu pelo celular: vale o que acabar depois, a virada ou o silêncio.
  const calada = celular && Date.parse(celular.ate) > ctx.agora.getTime() ? celular : null;
  const depoisDoCelular = (c: SilencioCelular) => `A equipe também respondeu pelo celular em ${partes(c.em).dia}. O Wall-e volta em ${partes(c.ate).dia}, às ${partes(c.ate).hora}, quando a família escrever de novo.`;
  const voltaEm = (mes: string) => calada && mesDoInstante(calada.ate) > mes ? depoisDoCelular(calada) : `O Wall-e volta em ${diaFalado(viradaDoMes(mes))}, quando a família escrever de novo.`;
  if (ctx.uso?.estado === 'ATINGIDO') return { motivo, detalhe: `${antigo ? 'O limite deste mês também acabou.' : NADA} ${voltaEm(ctx.uso.mes)}`, tipo: 'LIMITE_MES' };
  // Sem o uso de hoje não dá para dizer que ele voltou.
  if (!ctx.uso) return { motivo, detalhe: `${NADA} ${antigo ? 'Se quiser o Wall-e aqui, devolva a conversa.' : voltaEm(l.mes)}` };
  if (antigo && calada) return { motivo, detalhe: `${depoisDoCelular(calada)} Para voltar antes, devolva a conversa.` };
  return { motivo, detalhe: antigo ? 'O Wall-e já voltou. Ele responde aqui quando a família escrever de novo.' : `${voltaEm(l.mes)} Para voltar antes, devolva a conversa.` };
}

/**
 * F3 (R7): a conversa saiu do Wall-e SÓ pelo limite de um mês que já acabou? Então a próxima mensagem da família pode voltar
 * para ele. Qualquer outro motivo na passagem atual, ou passagem que não guardou o mês (anterior à F2), fica com a equipe.
 */
export function paradaSoPeloLimiteDe(motivos: unknown, limite: unknown, mesAtual: string) {
  if (!Array.isArray(motivos) || motivos.length !== 1 || motivos[0] !== 'LIMITE_MENSAL') return false;
  const l = lerSinalSilencio({ motivos, origem: null, limite, causa: null, pausa: false, vencida: false }).limite;
  return (l?.causa === 'MES_ATINGIDO' || l?.causa === 'SEM_VAGA') && !!l.mes && l.mes < mesAtual;
}

/** A família escreveu (`em`, hora do WhatsApp) já no mês do teto atual, numa conversa parada só pelo limite de um mês anterior. */
export const voltaNaVirada = (motivos: unknown, limite: unknown, mesAtual: string, em: string) => mesDoInstante(em) === mesAtual && paradaSoPeloLimiteDe(motivos, limite, mesAtual);

const horaSp = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const partes = (iso: string) => { const p = Object.fromEntries(horaSp.formatToParts(new Date(iso)).map((x) => [x.type, x.value])); return { dia: `${p.day}/${p.month}`, hora: `${p.hour}:${p.minute}` }; };
function noCelular(c: SilencioCelular): MotivoSilencio {
  const ate = partes(c.ate);
  return { motivo: `A equipe respondeu pelo celular em ${partes(c.em).dia}.`, detalhe: `O Wall-e volta em ${ate.dia}, às ${ate.hora}, se a equipe não escrever de novo pelo celular.`, tipo: 'CELULAR' };
}

function semResposta(origem: OrigemSilencio | null, audioNoPlano: boolean | null): MotivoSilencio {
  if (origem === 'AUDIO_NAO_TRANSCRITO') return { motivo: 'Chegou um áudio.', detalhe: audioNoPlano === false
    ? 'No seu plano, o Wall-e lê só texto. Ouça no celular e responda.' : 'O Wall-e não conseguiu ler este áudio. Ouça no celular e responda.' };
  if (origem === 'ENTRADA_VENCIDA') return { motivo: 'A mensagem demorou a chegar.', detalhe: 'Melhor a equipe responder.' };
  if (origem === 'AUTOMACAO_DESLIGADA') return CAUSA.DESLIGADO_AO_CHEGAR;
  return { motivo: 'A mensagem ficou sem resposta automática.', detalhe: 'Ela demorou a chegar ou o Wall-e estava desligado.' };
}

export function silencioDoWallE(c: { estado: string; nao_contatar: boolean; silencio?: SinalSilencio | null }, ctx: ContextoSilencio): MotivoSilencio | null {
  if (c.nao_contatar) return TEXTO.BLOQUEADO_A_PEDIDO;
  if (c.estado === 'ENCERRADA') return null;
  const s = c.silencio;
  if (s?.pausaPedida) return TEXTO.PARAR_A_CONFIRMAR;
  if (c.estado === 'HUMANO') return { motivo: 'A equipe assumiu esta conversa.', detalhe: FICA };
  if (c.estado === 'IA') return !ctx.ligado ? DESLIGADO : ctx.uso?.estado !== 'ATINGIDO' ? s?.celular && Date.parse(s.celular.ate) > ctx.agora.getTime() ? noCelular(s.celular) : s?.respostaVencida ? VENCIDA : null
    : { motivo: `Limite de ${ctx.uso.limite.toLocaleString('pt-BR')} mensagens do mês atingido.`, detalhe: `O Wall-e volta em ${diaFalado(viradaDoMes(ctx.uso.mes))}.`, tipo: 'LIMITE_MES' };
  const motivo = s?.motivos[0];
  if (!motivo) return s?.causa ? CAUSA[s.causa] : ctx.ligado ? { motivo: 'O Wall-e passou esta conversa para a equipe.', detalhe: FICA } : DESLIGADO;
  if (motivo === 'LIMITE_MENSAL') return paradaPeloMes(s, ctx);
  if (motivo === 'LIMITE_DIARIO') return { motivo: s.limite?.total ? `Chegou ao limite de ${s.limite.total} respostas automáticas em 24 horas.` : 'Chegou ao limite de respostas automáticas em 24 horas.', detalhe: FICA };
  if (motivo === 'SEM_RESPOSTA_AUTOMATICA') return semResposta(s.origem, ctx.audioNoPlano);
  return TEXTO[motivo];
}
