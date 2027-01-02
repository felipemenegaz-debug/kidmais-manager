import type { DbExecutor } from '../db/contracts.ts';
import { chaveTravaTelefone } from '../marketing/contatos.ts';
import { naoEncontrado } from '../marketing/erros.ts';
import { unidadeDoPerfil } from '../convites/bloco-local.ts';
import { nomePublicoDaEmpresa } from '../perfil/nome-publico.ts';
import { paginaDaVisita } from './endereco.ts';
import { etapaDoEstado, type Alvo } from '../oportunidades/modelo.ts';
import { CARTAO, exigirInstalada, festasPertoDe, lerAgora, lerConfiguracao, lerConfiguracoes, lerOcupacao, lerParaContar, lerVisitas, real, unidades, type VisitaContada, type VisitaLida } from './leitura.ts';
import { festaNoHorario, horariosLivres, janela, passou, type Agora, type Horario } from './regras.ts';

/** O que o painel lê das visitas (189, fatia 2): lista, detalhe, número do menu e o que a equipe pode fazer em cada uma. Só leitura. */
export const noFunil = (v: Pick<VisitaContada, 'cartaoStatus' | 'alvo'>) => etapaDoEstado(v.cartaoStatus, v.alvo.tipo === 'CONTATO') !== null;

/** Os comandos que a visita aceita agora. A mesma conta decide o botão na tela e a recusa em `comandarVisita`. */
export function podeFazer(v: VisitaLida, agora: Agora, gestao: boolean) {
  const situacao = real(v, agora), pedida = v.situacao === 'PEDIDA', confirmada = v.situacao === 'CONFIRMADA', frente = confirmada && !passou(agora, v);
  return {
    aprovar: situacao === 'AGUARDANDO' || situacao === 'TROCA_PEDIDA',
    sugerir: v.cartaoAberto && (pedida || frente),
    recusar: situacao === 'TROCA_PEDIDA' || pedida,
    cancelar: frente,
    presenca: confirmada && v.cartaoAberto && !frente,
    resultado: v.situacao === 'REALIZADA' && v.resultado === null,
    avisar: v.avisoPendente,
    trocarAcao: v.funilPendente && frente && v.cartaoAberto,
    manterAcao: v.funilPendente,
    /** Regra 24: negociação aberta só a Gestão perde; com contrato assinado, só pela tela do contrato. Cartão que já saiu do funil: a resposta vale só para a visita. */
    perder: !noFunil(v) ? 'SO_VISITA' as const : v.alvo.tipo === 'CONTATO' ? 'SIM' as const : etapaDoEstado(v.cartaoStatus) === 'Sinal' ? 'CONTRATO' as const : gestao ? 'SIM' as const : 'GESTAO' as const,
  };
}

const EM_ABERTO = `(v.aviso_pendente OR v.funil_pendente OR (v.situacao='REALIZADA' AND v.resultado IS NULL) OR (v.situacao IN ('PEDIDA','CONFIRMADA') AND ${CARTAO}))`;

export async function listarVisitas(tx: DbExecutor, empresaId: string, podeEditar: boolean, gestao = false) {
  await exigirInstalada(tx);
  const agora = await lerAgora(tx);
  // O que ainda pede resposta vem inteiro; o corte vale só para o histórico. A lista sai em ordem de data.
  const lidas = (await lerVisitas(tx, empresaId, `NOT ${EM_ABERTO} AND v.data >= $2::date-60 ORDER BY v.data DESC,v.inicio DESC,v.id DESC LIMIT 500`, [agora.data]))
    .concat(await lerVisitas(tx, empresaId, EM_ABERTO)).sort((x, y) => `${x.data} ${x.inicio} ${x.id}` < `${y.data} ${y.inicio} ${y.id}` ? -1 : 1);
  const itens = await avaliar(tx, empresaId, agora, lidas, podeEditar, gestao);
  const buffet = await nomePublicoDaEmpresa(tx, empresaId, { propagarErroDeBanco: true }) ?? '';
  const lista = await unidades(tx, empresaId);
  return { hoje: agora.data, buffet, unidades: lista, pagina: await paginaDaVisita(tx, empresaId), endereco: lista.length === 1 ? (await unidadeDoPerfil(tx, empresaId))?.endereco ?? '' : '', itens, precisam: itens.filter(i => i.precisa).length };
}

/** Número do menu "Visitas ao buffet": o mesmo "Precisam de você" da lista. null = item oculto (sem a 189 ou falha de leitura); nunca derruba a sessão. */
export async function precisamNoMenu(tx: DbExecutor, empresaId: string): Promise<number | null> {
  try {
    if (!(await tx.query<{ ok: boolean }>("SELECT to_regclass('public.visitas') IS NOT NULL AS ok")).rows[0]?.ok) return null;
    const lidas = await lerParaContar(tx, empresaId, EM_ABERTO);
    if (!lidas.length) return 0;
    // Festa que entrou depois: só das visitas que ainda não contam por outro motivo.
    const agora = await lerAgora(tx), resto = lidas.filter(v => !motivos(v, agora).precisa), futuras = resto.filter(v => v.festaImpede && confirmadaPelaFrente(v, agora)), festas = await festasPertoDe(tx, empresaId, futuras);
    return lidas.length - resto.length + futuras.filter(v => festaNoHorario(v, v, festas.get(v.unidadeId)!)).length;
  } catch { return null; }
}

const confirmadaPelaFrente = (v: VisitaContada, agora: Agora) => v.situacao === 'CONFIRMADA' && v.cartaoAberto && !passou(agora, v);
/** Por que a visita pede resposta, menos a festa que entrou depois. A mesma conta serve à lista e ao número do menu. */
function motivos(v: VisitaContada, agora: Agora) {
  const situacao = real(v, agora), comoFoi = v.situacao === 'CONFIRMADA' && v.cartaoAberto && passou(agora, v), semResposta = v.situacao === 'PEDIDA' && situacao === 'NAO_MARCADA' && v.cartaoAberto, funilPendente = v.funilPendente && noFunil(v);
  return { situacao, comoFoi, semResposta, funilPendente,
    precisa: situacao === 'AGUARDANDO' || situacao === 'TROCA_PEDIDA' || comoFoi || semResposta || funilPendente || v.avisoPendente || (v.situacao === 'REALIZADA' && v.resultado === null) };
}

async function avaliar(tx: DbExecutor, empresaId: string, agora: Agora, lidas: VisitaLida[], podeEditar: boolean, gestao: boolean) {
  const configuracoes = await lerConfiguracoes(tx, empresaId);
  // Regra 8: a festa entrou depois. Lê as festas numa vez, só dos dias com visita confirmada pela frente.
  const futuras = lidas.filter(v => confirmadaPelaFrente(v, agora)), festas = await festasPertoDe(tx, empresaId, futuras);
  // Regra 12: a mesma família com mais de um pedido ou visita pela frente. As ativas vêm todas em EM_ABERTO.
  const ativa = (v: VisitaLida) => ['AGUARDANDO', 'OUTRO_HORARIO', 'TROCA_PEDIDA'].includes(real(v, agora)) || (real(v, agora) === 'CONFIRMADA' && !passou(agora, v));
  const chaves = (v: VisitaLida) => new Set(v.telefones.map(n => chaveTravaTelefone(empresaId, n))), porTelefone = new Map<string, number>();
  for (const v of lidas.filter(ativa)) for (const k of chaves(v)) porTelefone.set(k, (porTelefone.get(k) ?? 0) + 1);
  return lidas.map(v => {
    const { situacao, comoFoi, semResposta, funilPendente, precisa } = motivos(v, agora), c = configuracoes.find(x => x.unidadeId === v.unidadeId && x.tipo === v.tipo);
    const conflitoComFesta = futuras.includes(v) && !!c && festaNoHorario(c, v, festas.get(v.unidadeId)!);
    const novoHorario: Horario | null = situacao === 'OUTRO_HORARIO' || situacao === 'TROCA_PEDIDA' ? { data: v.novaData!, inicio: v.novaInicio!, fim: v.novaFim! } : null;
    return { id: v.id, unidadeId: v.unidadeId, tipo: v.tipo, origem: v.origem, situacao, data: v.data, inicio: v.inicio, fim: v.fim, pessoas: v.pessoas, festaData: v.festaData, festaConvidados: v.festaConvidados,
      novoHorario,
      /** A visita segura o horário dela agora (além do novo, se houver): é o que a Agenda mostra no dia. */
      seguraOAtual: v.cartaoAberto && (v.situacao === 'CONFIRMADA' || situacao === 'AGUARDANDO'), responderAte: situacao === 'AGUARDANDO' ? v.venceEm : situacao === 'TROCA_PEDIDA' ? v.novaVenceEm : null,
      jaTemVisita: ativa(v) && [...chaves(v)].some(k => porTelefone.get(k)! > 1), conflitoComFesta, comoFoi, semResposta, funilPendente, avisoPendente: v.avisoPendente, recado: v.recado, resultado: v.resultado, encerradaPor: v.encerradaPor, recebidaPor: v.recebidaPor, revisao: v.revisao, alvo: v.alvo, nome: v.nome,
      ...(podeEditar ? { telefone: v.telefone, pode: podeFazer(v, agora, gestao) } : {}), criadaEm: v.criadaEm,
      precisa: precisa || conflitoComFesta };
  });
}

/** Uma visita com a próxima ação aberta do cartão, para a tela avisar que ela será trocada (regra 15), e os horários que dá para oferecer. */
export async function detalharVisita(tx: DbExecutor, empresaId: string, id: string) {
  await exigirInstalada(tx);
  const [v] = await lerVisitas(tx, empresaId, 'v.id=$2::uuid', [id]);
  if (!v) return naoEncontrado('Visita não encontrada.');
  // Horários para oferecer: os da equipe, sem contar a vaga que a própria visita segura.
  const agora = await lerAgora(tx), c = await lerConfiguracao(tx, empresaId, v.unidadeId, v.tipo);
  const livres = c?.ativa && podeFazer(v, agora, false).sugerir ? horariosLivres(c, agora, await lerOcupacao(tx, empresaId, c, agora.data, janela(c, agora).ate, v.id), true)
    .filter(h => v.situacao !== 'CONFIRMADA' || h.data !== v.data || h.inicio !== v.inicio) : [];
  return { id: v.id, revisao: v.revisao, alvo: v.alvo, acaoAberta: await proximaDoAlvo(tx, empresaId, v.alvo), horariosLigados: c?.ativa === true, livres };
}
export async function proximaDoAlvo(tx: DbExecutor, empresaId: string, alvo: Alvo) {
  return (await tx.query<{ id: string; tipo: string; data: string }>(`SELECT id::text AS id,tipo,data::text AS data FROM oportunidades_acoes WHERE empresa_id=$1::uuid AND ${alvo.tipo === 'CONTATO' ? 'contato_id' : 'fechamento_id'}=$2::uuid AND encerrada_em IS NULL`,
    [empresaId, alvo.id])).rows[0] ?? null;
}
