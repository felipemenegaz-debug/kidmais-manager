'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { erroHumano } from '@/lib/festas/ux';
import { centavosParaCampo, lerValorEmReais } from '@/lib/equipe/dinheiro';
import { decidir, desfecho, formularioLiberado, leiturasConferidas, LIVRE, MSG_CONFLITO_NOVO, MSG_RESULTADO_INCERTO, type EnvioEfetivo, type EnvioTela, type EstadoEnvio, type Pedido, type RespostaApi } from '@/lib/equipe/comando-pendente';
import { MSG_HORARIO_NAO_INFORMADO, MSG_TURNO_VAZIO, turnoVazio } from '@/lib/equipe/domain';
import { textoFaixa } from '@/lib/equipe/faixa-texto';
import { diaEHora, linkDoConvite, linkWhatsApp, mensagemDeAviso, mensagemPronta, nomeNaSaudacao, numeroWhatsApp, textoCompensacao } from '@/lib/equipe/convites-mensagem';
import { MSG_CHAMADA_MUDOU, MSG_CHAMADA_SEM_RECARGA, MSG_GESTAO_APROVA, MSG_SEM_RECARGA, detalhesDoTopo, fraseDoTopo, origemDasVagas, pendenciasDoResumo, proximoPassoDaChamada, resumoDaEquipe, type AcaoDaChamada, type PedidoChamada, type PassoDaChamada } from '@/lib/equipe/chamar';
import { ancoraQueCabe, bloqueadosDaLinha, MSG_RESERVAS_CHEIAS, origensParaCopiar, vagaDaEscala, candidatosDaChamada, combinaBusca, conflitosPorPessoa, contagemDaLinha, filaDaResposta, linhasPorFuncao, mensagemDeLembrete, mensagemDoGrupo, motivoSemTurno,
  nomesDoGrupo, resumoDasLinhas, apagarLinkNasFilas, linksSuperados, marcaDoTexto, semResposta, trocarLinkNasFilas,
  LIMITE_PESSOAS, MSG_ESPERA_EXPLICA, MSG_GRUPO_NOMES_IGUAIS, MSG_JA_COMBINEI_UMA, MSG_NAO_ENVIA, MSG_REPETIDA_SEM_LINKS, MSG_SEM_TURNO_LIVRE,
  type Candidato, type ChamadaDaTela, type FilaDeEnvio, type LinhaDaFuncao, type SituacaoEtiqueta, type UltimaFesta } from '@/lib/equipe/chamada-tela';
import styles from './festa.module.css';

/**
 * Equipe da festa (M02-F1): vagas, titulares, troca com motivo, pendências e previsto. Valores só aparecem quando a API
 * os devolve (Gestão). O sistema avisa conflito de horário e turno fora do horário da festa e deixa decidir.
 *
 * - Envio (C2, D1, D2, D3): um estado só para todos os botões que enviam, com a regra em lib/equipe/comando-pendente.ts
 *   (decidir). Enquanto envia, com aviso aberto ou com resultado incerto, o formulário fica travado. Resultado incerto:
 *   "Tentar de novo" (e Salvar, Enter) repete o envio efetivo guardado com a mesma chave, ou "Conferir o que foi salvo"
 *   recarrega a equipe; nenhum outro caminho envia nem troca de alvo antes disso. Aviso: preso ao corpo que o originou;
 *   "Voltar e ajustar" destrava o formulário. Resposta de envio antigo é descartada (seq).
 * - Editor (C3): remontado por tipo e id; trocar de alvo pede confirmação para descartar o que foi digitado.
 * - Valor (C4): lib/equipe/dinheiro.ts, mesma regra em todos os campos.
 * - Reservas e convites (M02-F2): por vaga, a lista de reservas em ordem, o convite aguardando e o que fazer agora. Os
 *   comandos passam pela mesma regra de envio. O link do convite só existe na memória desta tela (o servidor guarda só o
 *   hash): a mensagem pronta é copiada ou aberta no WhatsApp pela pessoa; o sistema não envia nada. Recarregou a página,
 *   "Gerar link novo" mantém a oferta e o prazo e invalida o link anterior. Essencial: só a F1, com aviso claro.
 * - Foco (P3 da F1): "Voltar e ajustar" devolve o foco ao primeiro campo do editor; resultado incerto foca "Tentar de novo".
 * - Recarga (P3 da F1): depois de um sucesso, os botões que abrem editor ficam travados até a equipe recarregar, para
 *   nenhum editor abrir com a revisão antiga da vaga.
 * - Tela A (21/12/2026, simplificação escolhida por Felipe): só tela e texto. Resumo de relance no topo; em cada cartão de
 *   vaga, UMA ação de destaque que muda com a situação (descoberta: "Chamar pelo WhatsApp"; convite aguardando: a mensagem
 *   pronta ou "Gerar link novo"; coberta: "Avisar pelo WhatsApp", texto sem link e sem aceite, que o sistema não envia nem
 *   registra); o que é raro fica no recolhível "Mais opções" (nada sumiu). O formulário da vaga abre dentro do cartão dela.
 *   "Chamar pelo WhatsApp" é um formulário só que encadeia os comandos que já existem (adicionar reserva → aprovar →
 *   criar convite), um por vez, pela mesma regra de envio e com a chave de repetição de cada um; a regra do próximo passo
 *   está em lib/equipe/chamar.ts. Falhou no meio: para, mostra o erro no formulário, e tocar de novo continua de onde parou.
 * - Tela A, rodada 2 (achados da Fable): a recarga entre dois comandos é tentada duas vezes e, se falhar, a tela se declara
 *   antiga e oferece "Recarregar a equipe"; o cartão não pinta botão enquanto o formulário dele está aberto; falha ao copiar
 *   aparece no cartão; "Avisar pelo WhatsApp" sem telefone no cadastro não abre o WhatsApp vazio.
 * - Proposta C, parte 1 (27/12/2026, só tela): o topo é uma frase ("Faltam 4 de 6 pessoas") que conta também os convites de "Chamar
 *   pessoas"; cada pessoa é uma linha com a situação dela e o que há para fazer; função completa e sem pendência fica recolhida, com os
 *   nomes à vista; pacote, previsto, profissionais e histórico ficam em "Mais". O sistema só sabe que a mensagem foi aberta ou copiada:
 *   nunca diz "enviada".
 */

type Titular = { designacaoId: string; prestadorId: string; nome: string; tipo: string; desde: string; valorCentavos?: number | null; aConfirmar?: boolean;
  conflitos: { festaId: string; funcao: string; inicio: string; fim: string }[] };
type LadoRevisao = { data: string | null; inicio: string | null; fim: string | null; estabelecimento: string | null; salao: string | null; turnoInicio: string | null; turnoFim: string | null };
type Vaga = {
  id: string; revisao: number; funcao: string; tarefas: string; inicio: string; fim: string; encerrada: boolean; encerradaMotivo: string | null;
  valorCentavos?: number | null; foraDoHorario: boolean;
  revisar: null | { mudou: string[]; antes: LadoRevisao; depois: LadoRevisao };
  titular: Titular | null;
  historico: { designacaoId: string; nome: string; inicio: string; fim: string | null; motivoFim: string | null; valorCentavos?: number | null; aConfirmar?: boolean }[];
};
/** Equipe sugerida (M02-F1c.2): diferença por função entre a regra do pacote e as vagas abertas. Nunca traz valores. */
type FuncaoSugerida = { chave: string; rotulo: string; exigidas: number; abertas: number; faltam: number; sobram: number; titularesFaltando: number;
  inicioLocal: string; fimLocal: string; foraDoHorario: boolean; ajuste: null | { motivo: string; mensagem: string };
  /** r2 (P2-2 do Astra): função só das vagas da festa, fora da regra; exige zero e só avisa a sobra. */
  soNaFesta?: boolean };
type Sugestao = { aplicavel: boolean; podeEditarRegra?: boolean; regraId: string | null; regraRevisao: number | null; convidados: number | null } & (
  | { ok: true; faixa: { de: number; ate: number }; funcoes: FuncaoSugerida[]; faltam: number; sobram: number; titularesFaltando: number; ajustes: number; faltamAjuste?: number }
  | { ok: false; motivo: string; mensagem: string });
type Equipe = {
  festaId: string; versaoId: string; horarioFesta: { data: string | null; inicio: string | null; fim: string | null }; horarioInformado: boolean; cancelada: boolean; removida: boolean;
  podeOperar: boolean; veValores: boolean; vagas: Vaga[];
  /** null: a regra de equipe (169) ainda não existe neste banco; a tela fica como antes. */
  sugestao?: Sugestao | null;
  pendentes: { descobertas: number; aRevisar: number; conflitos: number; aConfirmar?: number };
  previsto: { texto?: string; vagasDescobertas: number };
  eventos: { tipo: string; em: string; usuario: string | null; vagaId: string | null; dados: Record<string, unknown>; valores?: Record<string, unknown> | null }[];
};
type ReservaConvite = { id: string; prestadorId: string; nome: string; telefone: string | null; ordem: number; ativo: boolean; aprovada: boolean; aprovacaoVale: boolean;
  jaConvidado: boolean; valorCentavos?: number | null; compensacaoCentavos?: number | null;
  /** Id opaco da aprovação (sem valores): volta no criar_oferta. */ aprovacao?: string | null; aprovacaoInvalidada?: boolean };
type VagaConvites = {
  vagaId: string; revisao: number; lista: string; funcao: string; inicio: string; fim: string; encerrada: boolean; revisarTurno: boolean;
  /** r4: o aceite deixou de valer porque os termos da vaga mudaram (a vaga está descoberta). */ termosMudaramDepoisDoAceite?: boolean;
  situacao: 'ENCERRADA' | 'ACEITA' | 'COBERTA' | 'AGUARDANDO' | 'RECUSADA' | 'VENCIDA' | 'DESCOBERTA'; oQueFazer: string | null;
  reservas: ReservaConvite[]; proxima: { reservaId: string; nome: string | null } | null;
  convite: null | { id: string; prestadorId: string; nome: string; telefone: string | null; prazo: string; emissoes: number; linkAbertoEm: string | null; valorCentavos?: number | null; compensacaoCentavos?: number | null };
  historico: { id: string; prestadorId?: string; nome: string; estado: string; criadoEm: string; prazo: string; encerradaEm: string | null; motivoFim: string | null; valorCentavos?: number | null }[];
};
type Convites = { instalado: boolean; convitesNoPlano: boolean; veValores?: boolean; podeOperar?: boolean; buffet?: string; vagas: VagaConvites[];
  /** B2: chamada em lote (175) instalada, as chamadas da festa e a equipe da última festa (só nomes, por função). */
  chamadaInstalada?: boolean; chamadas?: ChamadaDaTela[]; ultimaFesta?: UltimaFesta };
/** Link recém-gerado: só nesta tela (o servidor não o guarda). */
type LinkNovo = { vagaId: string; ofertaId: string; segredo: string; prazo: string };
/** Tela A: a vaga sem titular e sem convite aguardando diz, numa frase só, por que está descoberta. */
const DESCOBERTA: Partial<Record<VagaConvites['situacao'], string>> = {
  RECUSADA: 'Vaga descoberta: o convite foi recusado.', VENCIDA: 'Vaga descoberta: o convite venceu sem resposta.',
};
export const MSG_ESCALADO_DIRETO = 'Escalado direto: não há link nem aceite.';
export const MSG_RESERVAS_DE_VAGA_COBERTA = 'Vaga coberta: as reservas só são chamadas se a vaga ficar descoberta.';
export const MSG_ESCALAR_SEM_ACEITE = 'Escalar direto põe a pessoa na vaga agora, sem convite e sem aceite. Para ela confirmar pelo link, use Chamar pelo WhatsApp.';
export const MSG_SEM_TELEFONE = '(sem telefone no cadastro: copie a mensagem)';
export const MSG_AVISO_SEM_REGISTRO = 'Aviso simples, sem link (o sistema não envia nem registra nada):';
const PRAZOS = [{ m: 60, t: '1 hora' }, { m: 180, t: '3 horas' }, { m: 720, t: '12 horas' }, { m: 1440, t: '24 horas' }, { m: 2880, t: '2 dias' }, { m: 4320, t: '3 dias' }, { m: 10080, t: '7 dias' }];
type Prestador = { id: string; tipo: string; nome: string; telefone: string | null; funcoes: string[]; ativo: boolean; revisao: number; valorPadraoCentavos?: number | null };
type Form =
  | { tipo: 'vaga'; vaga?: Vaga }
  | { tipo: 'designar'; vaga: Vaga }
  | { tipo: 'remover'; vaga: Vaga }
  /** naLinha: aberto pela linha da pessoa (proposta C); o formulário aparece nela, e não no cartão da vaga. */
  | { tipo: 'valor'; vaga: Vaga; naLinha?: true }
  | { tipo: 'revisar'; vaga: Vaga; naLinha?: true }
  | { tipo: 'encerrar'; vaga: Vaga }
  | { tipo: 'prestador'; prestador?: Prestador }
  | { tipo: 'reserva'; vaga: Vaga }
  | { tipo: 'chamar'; vaga: Vaga }
  | { tipo: 'aprovar'; vaga: Vaga; reserva: ReservaConvite }
  | { tipo: 'oferta'; vaga: Vaga; reserva: ReservaConvite }
  | { tipo: 'revogar'; vaga: Vaga; ofertaId: string }
  | { tipo: 'sugestao' }
  /** B2: chamar pessoas para uma função (as vagas livres iguais da linha; a âncora é a vaga do turno escolhido). */
  | { tipo: 'lote'; funcao: string; chave: string };

const PRAZO_MS = 20000;
export const MSG_REPETIDO_SEM_LINK = 'O convite já estava criado. Toque em Gerar link novo para montar a mensagem.';
export const MSG_REPETIDO_LINK_TROCADO = 'O link já tinha sido trocado. Toque em Gerar link novo para montar a mensagem.';
/** O link guardado nesta tela foi trocado em outro lugar (ou pode ter sido): não há mensagem pronta para copiar. */
export const MSG_LINK_TROCADO_FORA = 'O link foi trocado em outra aba ou por outra pessoa. Para mandar por aqui, use Gerar link novo.';
export const MSG_CONVITE_VENCEU = 'O convite venceu antes do comando: nenhum link novo foi gerado. Convide de novo para mandar outro prazo.';
export const MSG_SEM_COPIAR = 'Não foi possível copiar: selecione o texto acima.';
export const MSG_ENVIANDO = 'Enviando… aguarde a resposta.';
/** Link novo de quem está em "Mensagens para mandar": o mesmo texto à vista, na lista, e na área que o leitor de tela lê. */
export const mensagemGerandoLink = (nome: string) => `Gerando o link novo de ${nome}. Até lá, fica fora das mensagens.`;
export const MSG_AGUARDE_RECARGA = 'Aguarde a equipe recarregar.';
/** P3 (g) do teste de 28/12: o aviso verde chega antes da releitura (3 a 5 s em staging); até ela voltar, o aviso diz que os números vão mudar. */
export const MSG_ATUALIZANDO = 'Atualizando a equipe…';
/** O comando deu certo, mas a releitura falhou: o aviso verde fica e este erro diz que a lista é a de antes. */
export const MSG_SALVO_SEM_RECARGA = 'O comando foi salvo, mas não foi possível recarregar a equipe: a tela ainda mostra os dados de antes. Toque em Recarregar a equipe.';
const hora = (iso: string | null | undefined) => (iso ? iso.slice(11, 16) : '');
const diaBr = (data: string | null | undefined) => (data ? data.slice(0, 10).split('-').reverse().join('/') : 'sem data');
const turnoTexto = (ini: string, fim: string) => `${diaBr(ini)} ${hora(ini)} – ${ini.slice(0, 10) === fim.slice(0, 10) ? '' : diaBr(fim) + ' '}${hora(fim)}`;
const reais = (c: number | null | undefined) => (c === null || c === undefined ? 'sem valor' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const nomesEvento: Record<string, string> = {
  VAGA_CRIADA: 'Vaga criada', APROVACAO_INVALIDADA: 'Aprovação desfeita: os termos da vaga mudaram', VAGA_ATUALIZADA: 'Vaga alterada', VAGA_ENCERRADA: 'Vaga encerrada', TITULAR_DESIGNADO: 'Titular escalado', TITULAR_TROCADO: 'Titular trocado',
  TITULAR_REMOVIDO: 'Titular removido', VALOR_CONFIRMADO: 'Valor confirmado pela Gestão', TURNO_REVISADO: 'Turno revisado', EQUIPE_ENCERRADA_CANCELAMENTO: 'Equipe encerrada pelo cancelamento',
  EQUIPE_ENCERRADA_FESTA_REMOVIDA: 'Equipe encerrada: festa removida', SUGESTAO_APLICADA: 'Vagas da equipe sugerida criadas',
};
/** "Monitor: faltam 2" / "sobra 1" / "completo", na língua do buffet. */
export function diferencaDaFuncao(f: Pick<FuncaoSugerida, 'faltam' | 'sobram'>) {
  if (f.faltam) return f.faltam === 1 ? 'falta 1 vaga' : `faltam ${f.faltam} vagas`;
  if (f.sobram) return f.sobram === 1 ? '1 vaga a mais que a regra' : `${f.sobram} vagas a mais que a regra`;
  return 'como a regra pede';
}
const horaLocal = (local: string) => local.slice(11, 16);
const turnoSugerido = (f: FuncaoSugerida, data: string | null) => {
  const dia = (l: string) => l.slice(0, 10).split('-').reverse().slice(0, 2).join('/');
  const ini = `${horaLocal(f.inicioLocal)}${data && f.inicioLocal.slice(0, 10) !== data ? ` (${dia(f.inicioLocal)})` : ''}`;
  const fim = `${horaLocal(f.fimLocal)}${data && f.fimLocal.slice(0, 10) !== data ? ` (${dia(f.fimLocal)})` : ''}`;
  return `${ini} às ${fim}`;
};
/** Aviso verde depois de criar as vagas da equipe sugerida (com o número que o servidor devolveu). */
export function mensagemDoLote(criadas: number, comAvisos: boolean) {
  if (criadas <= 0) return 'Nenhuma vaga nova: a equipe sugerida já estava aplicada.';
  const n = criadas === 1 ? '1 vaga criada' : `${criadas} vagas criadas`;
  return `${n} pela equipe sugerida${comAvisos ? ', com os avisos conferidos' : ''}, sem valor: escale e confirme o valor como numa vaga nova.`;
}
/**
 * Resumo do recibo do lote no histórico: o que a confirmação pediu por função, pelo RÓTULO gravado no recibo (r2, P3-2 da Fable;
 * o recibo r2 guarda cada função uma vez com o rótulo, o que faltava e o que foi pedido).
 */
export function resumoDoLote(d: Record<string, unknown>) {
  const funcoes = Array.isArray(d.funcoes) ? d.funcoes as Array<{ funcao?: unknown; pedidas?: unknown }> : [];
  const pedidas = funcoes.filter(p => typeof p.funcao === 'string' && typeof p.pedidas === 'number' && p.pedidas > 0) as Array<{ funcao: string; pedidas: number }>;
  if (!pedidas.length) return 'nenhuma vaga criada';
  return pedidas.map(p => `${p.funcao} ${p.pedidas}`).join(', ');
}
const ESTADO_DA_RESERVA = (r: ReservaConvite, gestao: boolean) => (r.aprovacaoVale ? 'aprovada' : r.aprovada || r.aprovacaoInvalidada ? 'termos mudaram: precisa de nova aprovação' : gestao ? 'aguardando sua aprovação' : 'aguardando aprovação da Gestão');
const ESTADO_CONVITE: Record<string, string> = { ABERTA: 'aguardando', ACEITA: 'aceito', ACEITE_ENCERRADO: 'aceito, deixou de valer', RECUSADA: 'recusado', VENCIDA: 'vencido', REVOGADA: 'revogado' };
/** Data e hora no fuso do buffet: dd/mm às hh:mm (P3 da Fable, r3). Sem new Date no texto: diaEHora lê ISO, texto do banco e
 * hora local sem fuso (já em São Paulo); data inválida aparece como veio, sem derrubar a tela (r4, P2 da Fable). */
const quando = (t: string) => diaEHora(t);
/** Linha do histórico (D4): a reconciliação automática não tem autor; mostra o que a provocou, quem estava na tela e a hora do fato. */
function linhaDoEvento(e: Equipe['eventos'][number]) {
  const d = e.dados;
  const partes = [quando(e.em), nomesEvento[e.tipo] ?? e.tipo];
  if (d.origem === 'RECONCILIACAO_AUTOMATICA') {
    partes.push(`reconciliação automática ${d.provocadaPor === 'EXPORTACAO' ? 'na exportação dos dados' : 'ao abrir a equipe da festa'}${e.usuario ? ` (tela de ${e.usuario})` : ''}`);
    // fatoEm é ISO em UTC (gravado pela retomada); mostrado na hora local de quem vê.
    if (typeof d.fatoEm === 'string' && !Number.isNaN(Date.parse(d.fatoEm))) partes.push(`fato em ${new Date(d.fatoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`);
  } else if (e.usuario) partes.push(e.usuario);
  if (e.tipo === 'SUGESTAO_APLICADA') partes.push(resumoDoLote(d));
  // P3 da Fable (r4): a mudança que encerrou a escala vinda de aceite diz de quem era o aceite.
  const encerrado = d.titularEncerrado as { nome?: unknown } | undefined;
  if (encerrado && typeof encerrado.nome === 'string' && encerrado.nome.trim()) partes.push(`aceite de ${encerrado.nome.trim().split(/\s+/)[0]} deixou de valer`);
  if (typeof d.motivo === 'string' && d.motivo) partes.push(`motivo: ${d.motivo}`);
  return partes.join(' · ');
}
/** Tela A: a ação de destaque. Nesta página, `primary` sozinho perde para a regra geral dos botões e não muda a aparência; `destaque` (festa.module.css) pinta de fato. */
const DESTAQUE = `${styles.primary} ${styles.destaque}`;
const CAMPO_EDITAVEL = 'input:not([type=hidden]):not(:disabled),select:not(:disabled),textarea:not(:disabled)';
/** Usabilidade (20/12): o formulário aberto vem para a vista (sem animação para quem pede menos movimento) e o foco vai ao primeiro campo; sem campo livre, ao primeiro botão. */
const semAnimacao = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
/** Tela A: formulário que ocupa quase a janela toda (mais de 85% da altura) começa pelo topo; centralizado, o título ficava cortado no celular, onde a área útil da rolagem é menor que a janela. */
export const FRACAO_ALTO = 0.85;
function rolarAte(el: Element) {
  const alto = typeof window !== 'undefined' && el.getBoundingClientRect().height > window.innerHeight * FRACAO_ALTO;
  el.scrollIntoView({ block: alto ? 'start' : 'center', behavior: semAnimacao() ? 'auto' : 'smooth' });
}
/** A rolagem é na section do editor (é ela que tem scroll-margin-top), não no form. */
export function mostrarEditor(ed: HTMLElement | null) {
  if (!ed) return;
  rolarAte(ed.closest('section') ?? ed);
  (ed.querySelector<HTMLElement>(CAMPO_EDITAVEL) ?? ed.querySelector<HTMLElement>('button:not(:disabled)'))?.focus({ preventScroll: true });
}
/** Link novo (convite criado ou "Gerar link novo"): a mensagem pronta nasce no cartão da vaga; vem para a vista com foco em Copiar. */
export function mostrarMensagem(bloco: HTMLElement | null) {
  if (!bloco) return;
  rolarAte(bloco);
  bloco.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
}
/** Aviso ou erro que acabou de aparecer: só rola se ele estiver fora da vista, e o mínimo necessário. */
export function trazerParaVista(el: HTMLElement | null) {
  el?.scrollIntoView({ block: 'nearest', behavior: semAnimacao() ? 'auto' : 'smooth' });
}
const alvoDoForm = (f: Form | null) => (!f ? '' : f.tipo === 'prestador' ? `prestador:${f.prestador?.id ?? 'novo'}` : f.tipo === 'vaga' ? `vaga:${f.vaga?.id ?? 'nova'}`
  : f.tipo === 'sugestao' ? 'sugestao' : f.tipo === 'lote' ? `lote:${f.chave}` : f.tipo === 'aprovar' || f.tipo === 'oferta' ? `${f.tipo}:${f.vaga.id}:${f.reserva.id}` : `${f.tipo}:${f.vaga.id}${'naLinha' in f && f.naLinha ? ':linha' : ''}`);

/** O que mudou na festa desde que o turno foi definido (C7): data, início, fim, unidade e salão, cada um com antes e depois. */
function linhasDaMudanca(r: NonNullable<Vaga['revisar']>) {
  const nome = (v: string | null) => v ?? 'não informado';
  const linhas: string[] = [];
  for (const campo of r.mudou) {
    if (campo === 'data') linhas.push(`Data da festa: ${diaBr(r.antes.data)} → ${diaBr(r.depois.data)}`);
    if (campo === 'inicio') linhas.push(`Início da festa: ${nome(r.antes.inicio)} → ${nome(r.depois.inicio)}`);
    if (campo === 'fim') linhas.push(`Fim da festa: ${nome(r.antes.fim)} → ${nome(r.depois.fim)}`);
    if (campo === 'estabelecimento') linhas.push(`Mudou de unidade: ${nome(r.antes.estabelecimento)} → ${nome(r.depois.estabelecimento)}`);
    if (campo === 'salao') linhas.push(`${r.mudou.includes('estabelecimento') ? 'Salão' : 'Mudou de salão (mesma unidade)'}: ${nome(r.antes.salao)} → ${nome(r.depois.salao)}`);
  }
  return linhas;
}

/** B2: classe de cada etiqueta (a cor nunca é a única pista: o texto diz a situação). */
const CLASSE_ETIQUETA: Record<SituacaoEtiqueta, string> = { ok: styles.etiquetaOk, esp: styles.etiquetaEsp, espera: styles.etiquetaEspera, nao: styles.etiquetaNao };

export default function FestaEquipe({ festaId }: { festaId: string }) {
  const [dados, setDados] = useState<Equipe | null>(null);
  const [prestadores, setPrestadores] = useState<Prestador[]>([]);
  const [busca, setBusca] = useState('');
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  /** Vaga do comando que deu certo: o aviso verde aparece no cartão dela, perto de onde a pessoa clicou. */
  const [avisoVaga, setAvisoVaga] = useState('');
  const [telaAntiga, setTelaAntiga] = useState(false);
  const [form, setForm] = useState<Form | null>(null);
  /** Estado do envio: o ref decide na hora (duplo clique não passa); o state só desenha. */
  const envio = useRef<EstadoEnvio>(LIVRE);
  const [estado, setEstado] = useState<EstadoEnvio>(LIVRE);
  const [nota, setNota] = useState('');
  const seq = useRef(0);
  const sujo = useRef(false);
  const [convites, setConvites] = useState<Convites | null>(null);
  const [linkNovo, setLinkNovo] = useState<LinkNovo | null>(null);
  /** Convite com a troca de link em andamento: o link atual não é usado em nenhuma mensagem até a resposta. */
  const [trocando, setTrocando] = useState<string | null>(null);
  const linkPronto = linkNovo && linkNovo.ofertaId !== trocando ? linkNovo : null;
  /** Emissão de cada link que esta tela recebeu; uma leitura com emissão maior diz que ele foi trocado em outro lugar. */
  const emissoesMinhas = useRef<Record<string, number>>({});
  /** Convites cujo link desta tela foi trocado em outro lugar, até sair um novo daqui. */
  const [trocadosFora, setTrocadosFora] = useState<string[]>([]);
  const [copiado, setCopiado] = useState('');
  /** Rodada 2 (P3-9): marca do "Copiar" que falhou; a explicação aparece no cartão da vaga, ao lado do texto. */
  const [semCopiar, setSemCopiar] = useState('');
  const [recarregando, setRecarregando] = useState(false);
  /** Tela A: profissional escolhido em "Chamar pelo WhatsApp" (o valor sugerido depende dele). */
  const [chamarQuem, setChamarQuem] = useState('');
  /** Tela A: chamada em andamento (o pedido do formulário e os passos já enviados). Só existe entre o primeiro envio e o fim. */
  const cadeia = useRef<{ pedido: PedidoChamada; feitos: AcaoDaChamada[] } | null>(null);
  /** Entre dois comandos da mesma chamada (recarga): o "Enviando…" do leitor de tela não sai da área, para não ser lido a cada comando. */
  const [encadeando, setEncadeando] = useState(false);
  /** B2: painel "Chamar pessoas" (quem está marcado, busca, outras funções, turno e como chamar). */
  const [marcados, setMarcados] = useState<string[]>([]);
  const [buscaLote, setBuscaLote] = useState('');
  const [verOutras, setVerOutras] = useState(false);
  const [turnoLote, setTurnoLote] = useState('');
  const [comoChamar, setComoChamar] = useState<'whatsapp' | 'combinado'>('whatsapp');
  /** "+1 vaga" com mais de um turno na função: a vaga escolhida para copiar, por linha (r13, P2 do Astra). */
  const [origemMais, setOrigemMais] = useState<Record<string, string>>({});
  /** B2: avisos que o servidor devolveu na última tentativa da chamada; marcam o conflito ao lado do nome. */
  const [avisosLote, setAvisosLote] = useState<Array<{ tipo?: string; mensagem: string }>>([]);
  /** B2: o que a resposta do chamar_pessoas não traz (função, turno e lugares), guardado no envio. */
  const loteCtx = useRef<{ funcao: string; inicio: string; fim: string; lugares: number } | null>(null);
  /** B2: fila de envio de cada chamada criada nesta tela. Os links só existem aqui (nunca vão para o servidor nem para o navegador). */
  const [filas, setFilas] = useState<FilaDeEnvio[]>([]);
  /** Mensagens abertas no WhatsApp ou copiadas nesta tela. Se saíram mesmo, só a pessoa sabe. */
  const [abertas, setAbertas] = useState<string[]>([]);
  /** Função completa e sem pendência nasce recolhida; aqui ficam as que a pessoa abriu. Com algo a fazer, nunca recolhe. */
  const [verFuncao, setVerFuncao] = useState<Record<string, boolean>>({});
  const [paraGrupo, setParaGrupo] = useState<string[]>([]);
  const editorRef = useRef<HTMLFormElement | null>(null);
  const tentarRef = useRef<HTMLButtonElement | null>(null);
  const alertasRef = useRef<HTMLDivElement | null>(null);
  const avisoRef = useRef<HTMLParagraphElement | null>(null);
  /** Último aviso já tratado pela rolagem: o aviso só rola quando é novo, não quando um erro some com ele ainda na tela. */
  const avisoVisto = useRef('');
  const mensagemRef = useRef<HTMLDivElement | null>(null);
  const linkMostrado = useRef('');
  const faseAnterior = useRef<EstadoEnvio['fase']>('LIVRE');

  const buscarEquipe = useCallback(() => Promise.all([
    adminFetch(`/api/admin/festas/${festaId}/equipe`).then(r => r.json()),
    adminFetch('/api/admin/equipe/prestadores').then(r => r.json()),
    adminFetch(`/api/admin/festas/${festaId}/equipe/convites`).then(r => r.json()),
  ]), [festaId]);
  const aplicar = useCallback(([e, p, c]: Array<{ ok: boolean; data?: unknown; erro?: string }>) => {
    if (!e.ok) { setErro(erroHumano(e.erro)); return; }
    setDados(e.data as Equipe); setTelaAntiga(false);
    if (p.ok) setPrestadores((p.data as { prestadores: Prestador[] }).prestadores);
    if (!c?.ok) return;
    setConvites(c.data as Convites);
    // Convite respondido, vencido, revogado ou na espera: o link que esta tela guardava não vale mais, mesmo que alguém o reabra depois.
    // O mesmo vale para o link trocado em outra aba ou por outra pessoa, com o convite ainda aguardando.
    const lidos = ((c.data as Convites).chamadas ?? []).flatMap(x => x.convites), individuais = ((c.data as Convites).vagas ?? []).flatMap(x => (x.convite ? [{ ofertaId: x.convite.id, emissoes: x.convite.emissoes }] : []));
    const superados = linksSuperados(emissoesMinhas.current, [...lidos, ...individuais]);
    if (superados.length) {
      for (const o of superados) delete emissoesMinhas.current[o];
      setTrocadosFora(xs => [...new Set([...xs, ...superados])]); setAviso(MSG_LINK_TROCADO_FORA);
    }
    const acabou = new Set([...lidos.filter(o => o.estado !== 'ABERTA').map(o => o.ofertaId), ...superados]);
    if (acabou.size) { setFilas(fs => apagarLinkNasFilas(fs, o => acabou.has(o))); setLinkNovo(l => (l && acabou.has(l.ofertaId) ? null : l)); }
  }, []);
  /** Relê a equipe e diz se as três leituras vieram: resposta recusada (ok: false) também deixa a tela com dados de antes. */
  const carregar = useCallback(async () => { const rs = await buscarEquipe(); aplicar(rs); return leiturasConferidas(rs, 3); }, [buscarEquipe, aplicar]);
  useEffect(() => {
    let ativo = true;
    buscarEquipe().then(r => { if (ativo) aplicar(r); }).catch(() => { if (ativo) setErro('Não foi possível carregar a equipe.'); });
    return () => { ativo = false; };
  }, [buscarEquipe, aplicar]);

  // P3 da F1: o foco não pode cair no BODY. Voltar e ajustar (AVISOS → LIVRE com editor aberto) foca o primeiro campo;
  // resultado incerto foca "Tentar de novo".
  useEffect(() => {
    const antes = faseAnterior.current; faseAnterior.current = estado.fase;
    if (estado.fase === 'INCERTO' && antes !== 'INCERTO' && antes !== 'CONFERINDO') tentarRef.current?.focus();
    if (estado.fase === 'LIVRE' && antes === 'AVISOS') editorRef.current?.querySelector<HTMLElement>('input:not([type=hidden]),select,textarea')?.focus();
  }, [estado.fase]);

  // B2: os avisos da chamada ficam guardados para marcar o conflito ao lado do nome, também depois de "Voltar e ajustar".
  // (Ajuste durante a renderização, como a documentação do React indica para estado derivado; sem efeito em cascata.)
  if (estado.fase === 'AVISOS' && form?.tipo === 'lote' && avisosLote !== estado.avisos) setAvisosLote(estado.avisos);

  // Usabilidade (20/12): abrir ou trocar de formulário rola o editor para a vista e foca o primeiro campo. Ao fechar (cancelar ou
  // salvar, depois da recarga), o foco volta ao botão que abriu, se ele ainda existir e o foco tiver ficado sem dono.
  const alvoAberto = alvoDoForm(form);
  const abridor = useRef<HTMLElement | null>(null);
  const alvoMostrado = useRef('');
  useEffect(() => {
    const antes = alvoMostrado.current; alvoMostrado.current = alvoAberto;
    if (alvoAberto) { if (alvoAberto !== antes) mostrarEditor(editorRef.current); return; }
    if (recarregando) return;
    const b = abridor.current; abridor.current = null;
    if (b?.isConnected && (!document.activeElement || document.activeElement === document.body)) b.focus();
  }, [alvoAberto, recarregando]);

  // Usabilidade (20/12, P3 da Fable): nada do que responde a um clique pode nascer fora da vista.
  // Erro, avisos de conflito e resultado incerto (desenhados dentro do cartão do editor quando ele está aberto); a nota, só com o editor aberto.
  const temAlerta = !!erro || estado.fase === 'AVISOS' || estado.fase === 'INCERTO' || (!!nota && !!alvoAberto);
  useEffect(() => { if (temAlerta) trazerParaVista(alertasRef.current); }, [temAlerta, erro, nota, estado.fase]);
  // Aviso verde: depois da recarga, quando a tela já assentou (e depois de o foco voltar ao botão que abriu o formulário).
  // Com erro na tela (por exemplo, a releitura falhou), o alerta ganha a rolagem: o aviso não o tira da vista.
  useEffect(() => {
    const chave = aviso && !recarregando ? aviso : '';
    if (chave === avisoVisto.current) return;
    avisoVisto.current = chave;
    if (chave && !erro) trazerParaVista(avisoRef.current);
  }, [aviso, recarregando, erro]);
  // Mensagem pronta: uma vez por link novo, quando o bloco já existe no cartão da vaga.
  useEffect(() => {
    if (!linkNovo || recarregando || linkMostrado.current === marcaDoTexto(linkNovo.segredo) || !mensagemRef.current) return;
    linkMostrado.current = marcaDoTexto(linkNovo.segredo); mostrarMensagem(mensagemRef.current);
  }, [linkNovo, convites, recarregando]);

  /** Aplica a regra única do envio; o efeito ENVIAR dispara o POST. Devolve o efeito para quem chamou. */
  function despachar(p: Pedido) {
    const r = decidir(envio.current, p, { chave: () => crypto.randomUUID(), seq: () => ++seq.current });
    envio.current = r.estado; setEstado(r.estado);
    if (r.efeito.tipo === 'RECUSAR') setNota(r.efeito.mensagem);
    else if (r.efeito.tipo !== 'DESCARTAR' && r.efeito.tipo !== 'NENHUM') setNota('');
    if (r.efeito.tipo === 'ENVIAR') void postar(r.efeito.seq, r.efeito.efetivo);
    return r.efeito;
  }

  /** Troca o editor de alvo (C3), fecha (null) ou recarrega: recusado enquanto envia ou com resultado incerto. */
  function abrir(novo: Form | null) {
    if (novo && recarregando) { setNota(MSG_AGUARDE_RECARGA); return false; }
    const fase = envio.current.fase;
    if (fase === 'LIVRE' || fase === 'AVISOS') {
      if (form && sujo.current && alvoDoForm(novo) !== alvoDoForm(form) && !window.confirm('Descartar o que foi digitado neste formulário?')) return false;
    }
    if (despachar({ tipo: 'TROCAR_ALVO', alvo: alvoDoForm(novo) }).tipo === 'RECUSAR') return false;
    if (novo && typeof document !== 'undefined') abridor.current = document.activeElement as HTMLElement | null;
    // Mesmo botão com o formulário do mesmo alvo já aberto: o efeito não roda (o alvo não mudou); rola e foca de novo aqui
    // (depois de guardar o botão que abriu: o foco vai sair dele).
    if (novo && form && alvoDoForm(novo) === alvoDoForm(form)) mostrarEditor(editorRef.current);
    sujo.current = false; setErro(''); setTelaAntiga(false); setForm(novo);
    // Tela A: trocar de formulário ou fechar encerra a chamada em andamento; abrir "Chamar" já traz a próxima reserva aprovada.
    cadeia.current = null; setEncadeando(false);
    if (novo?.tipo === 'lote') { setMarcados([]); setBuscaLote(''); setVerOutras(false); setTurnoLote(''); setComoChamar('whatsapp'); setAvisosLote([]); }
    if (novo?.tipo === 'chamar') {
      const c = convites?.vagas.find(x => x.vagaId === novo.vaga.id);
      setChamarQuem(c?.reservas.find(r => r.id === c.proxima?.reservaId && r.ativo)?.prestadorId ?? '');
    }
    setNota(n => (n === MSG_AGUARDE_RECARGA ? '' : n));
    return true;
  }

  /**
   * Tela A: um passo intermediário da chamada deu certo (reserva adicionada ou valor aprovado). Recarrega a equipe e envia o
   * próximo comando com o que o servidor acabou de devolver; o formulário continua aberto até o convite sair. Parou (erro,
   * recarga que falhou, estado diferente do esperado): mostra o motivo no formulário e não envia mais nada.
   */
  async function seguirChamada(elo: { pedido: PedidoChamada; feitos: AcaoDaChamada[] }, salvo: string) {
    const vagaId = elo.pedido.vagaId;
    setRecarregando(true);
    let lidas: unknown = null, leu = false;
    // Rodada 2 (P3-1): a recarga é tentada duas vezes (a segunda só se a chamada ainda está aberta).
    try {
      for (let i = 0; i < 2 && !leu && (i === 0 || cadeia.current === elo); i++) {
        try { lidas = await buscarEquipe(); } catch { lidas = null; }
        leu = leiturasConferidas(lidas, 3);
      }
    } finally { setRecarregando(false); setNota(n => (n === MSG_AGUARDE_RECARGA ? '' : n)); }
    const rs = lidas as Array<{ ok: boolean; data?: unknown; erro?: string }>;
    if (leu) aplicar(rs);
    // A pessoa fechou o formulário enquanto a equipe recarregava: a chamada acabou ali. O que foi salvo aparece no cartão;
    // se a recarga falhou, o cartão é o de antes: o aviso verde diz o que ficou salvo (e continua se recarregar falhar de novo).
    if (cadeia.current !== elo) { if (!leu) { setAviso(salvo); setAvisoVaga(vagaId); setErro(MSG_SALVO_SEM_RECARGA); setTelaAntiga(true); } return; }
    // Sem recarga, a tela ficou com a lista antiga: o próximo salvar seria recusado. A saída é "Recarregar a equipe".
    if (!leu) { cadeia.current = null; setTelaAntiga(true); setErro(MSG_CHAMADA_SEM_RECARGA); return; }
    const eq = rs[0].data as Equipe, c = (rs[2].data as Convites).vagas?.find(x => x.vagaId === vagaId);
    const passo: PassoDaChamada = c && !c.encerrada ? proximoPassoDaChamada(elo.pedido, c, { gestao: eq.veValores, feitos: elo.feitos }) : { tipo: 'ERRO', mensagem: MSG_CHAMADA_MUDOU };
    if (passo.tipo === 'FIM') { cadeia.current = null; sujo.current = false; setForm(null); setAviso(passo.mensagem); setAvisoVaga(vagaId); return; }
    if (passo.tipo === 'ERRO') { cadeia.current = null; setErro(passo.mensagem); return; }
    elo.feitos.push(passo.acao);
    despachar({ tipo: 'SALVAR', alvo: `chamar:${vagaId}`, envio: { url: `/api/admin/festas/${festaId}/equipe/convites`, corpo: { versaoId: eq.versaoId, vagaId, ...passo.corpo }, sucesso: passo.sucesso } });
  }

  async function postar(meuSeq: number, e: EnvioEfetivo) {
    setErro(''); setAviso('');
    const ctl = new AbortController();
    const prazo = setTimeout(() => ctl.abort(), PRAZO_MS);
    let status = 0, corpo: unknown = null, falhou = false;
    const ofertaDoLink = (e.corpo.acao === 'gerar_link' || e.corpo.acao === 'reabrir_espera') && typeof e.corpo.ofertaId === 'string' ? e.corpo.ofertaId : null;
    setTrocando(ofertaDoLink);
    try {
      const resp = await adminFetch(e.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...e.corpo, chave: e.chave }), signal: ctl.signal });
      status = resp.status;
      corpo = await resp.json().catch(() => null);
    } catch { falhou = true; } finally { clearTimeout(prazo); }
    const d = falhou ? desfecho({ falhou: true }) : desfecho({ status, corpo });
    const ef = despachar({ tipo: 'RESPOSTA', seq: meuSeq, desfecho: d, resposta: d === 'DEFINITIVO' ? corpo as RespostaApi : null });
    // Gerar link novo ou reabrir sem um link novo à mão (resposta perdida, repetida, convite vencido ou encerrado): o anterior pode
    // já não valer e é apagado das mensagens; a pessoa continua na lista à espera de um novo. Com link novo, a troca é feita abaixo. Recusa do servidor não muda o link.
    setTrocando(null);
    if (ofertaDoLink && (ef.tipo === 'SUCESSO' || d !== 'DEFINITIVO') && typeof (corpo as { data?: { segredo?: unknown } } | null)?.data?.segredo !== 'string') {
      setFilas(fs => apagarLinkNasFilas(fs, o => o === ofertaDoLink)); setLinkNovo(l => (l?.ofertaId === ofertaDoLink ? null : l));
    }
    if (ef.tipo === 'SUCESSO') {
      // Tela A: reserva adicionada ou valor aprovado dentro de "Chamar pelo WhatsApp" não fecha o formulário: segue para o próximo comando.
      const elo = cadeia.current;
      if (elo && e.corpo.vagaId === elo.pedido.vagaId && (e.corpo.acao === 'adicionar_reserva' || e.corpo.acao === 'aprovar_reserva')) {
        setEncadeando(true);
        try { await seguirChamada(elo, ef.mensagem); } finally { setEncadeando(false); }
        return;
      }
      cadeia.current = null;
      sujo.current = false; setForm(null); setAviso(ef.mensagem); setAvisoVaga(typeof e.corpo.vagaId === 'string' ? e.corpo.vagaId : '');
      const d = (corpo as { data?: { segredo?: unknown; ofertaId?: unknown; vagaId?: unknown; prazo?: unknown } } | null)?.data;
      if (e.corpo.acao === 'chamar_pessoas' && loteCtx.current) {
        const r = filaDaResposta(d, loteCtx.current);
        if (r.fila) { const nova = r.fila; for (const it of nova.itens) emissoesMinhas.current[it.ofertaId] = 1; setFilas(fs => [nova, ...fs.filter(x => x.chamadaId !== nova.chamadaId)]); }
        else if (r.repetida) setAviso(MSG_REPETIDA_SEM_LINKS);
      } else if (d && (d as { encerrada?: unknown }).encerrada === true && (e.corpo.acao === 'reabrir_espera' || e.corpo.acao === 'gerar_link')) {
        const motivo = String((d as { motivo?: unknown }).motivo ?? 'a vaga mudou');
        setAviso(e.corpo.acao === 'gerar_link' ? `Nenhum link novo: ${motivo}.` : `Nada foi reaberto: ${motivo}.`);
      }
      else if (d && typeof d.segredo === 'string' && typeof d.ofertaId === 'string' && typeof d.vagaId === 'string') {
        // Oferta nova nasce na emissão 1; "Gerar link novo" soma 1 à que a tela tinha lido.
        const jaLida = (convites?.chamadas ?? []).flatMap(x => x.convites).find(o => o.ofertaId === d.ofertaId)?.emissoes ?? convites?.vagas.find(x => x.convite?.id === d.ofertaId)?.convite?.emissoes;
        const lida = jaLida ?? (e.corpo.acao === 'gerar_link' ? undefined : 0);
        setTrocadosFora(xs => xs.filter(o => o !== d.ofertaId));
        if (lida === undefined) delete emissoesMinhas.current[d.ofertaId]; else emissoesMinhas.current[d.ofertaId] = lida + 1;
        setLinkNovo({ vagaId: d.vagaId, ofertaId: d.ofertaId, segredo: d.segredo, prazo: String(d.prazo ?? '') });
        const novo = { ofertaId: d.ofertaId, segredo: d.segredo, prazo: String(d.prazo ?? '') };
        setFilas(fs => trocarLinkNasFilas(fs, novo)); setAbertas(xs => xs.filter(o => o !== novo.ofertaId));
      }
      else if (d && (d as { vencida?: unknown }).vencida === true) setAviso(MSG_CONVITE_VENCEU);
      // Equipe sugerida: o texto vem do que o servidor criou (na repetição, o resultado original), também depois de confirmar os avisos.
      else if (e.corpo.acao === 'aplicar_sugestao' && d && typeof (d as { criadas?: unknown }).criadas === 'number')
        setAviso(mensagemDoLote((d as { criadas: number }).criadas, e.corpo.confirmarAvisos === true));
      else if (d && (d as { repetido?: unknown }).repetido === true && typeof d.ofertaId === 'string' && (e.corpo.acao === 'criar_oferta' || e.corpo.acao === 'gerar_link'))
        setAviso(e.corpo.acao === 'gerar_link' ? MSG_REPETIDO_LINK_TROCADO : MSG_REPETIDO_SEM_LINK);
      setRecarregando(true);
      // O comando deu certo, mas a releitura pode falhar (rede ou recusa do servidor): o aviso verde fica, e o erro diz que a lista é a de antes e oferece "Recarregar a equipe".
      let leu = false;
      try { leu = await carregar(); } catch { leu = false; } finally { setRecarregando(false); setNota(n => (n === MSG_AGUARDE_RECARGA ? '' : n)); }
      if (!leu) { setErro(MSG_SALVO_SEM_RECARGA); setTelaAntiga(true); }
      return;
    }
    // Tela A: o comando foi recusado no meio da chamada. Para aqui; o formulário fica aberto com o erro e, ao salvar de novo, continua de onde parou.
    if (ef.tipo === 'ERRO') { cadeia.current = null; if (/Atualize a tela/.test(String(ef.resposta.erro))) setTelaAntiga(true); setErro(erroHumano(ef.resposta.erro)); }
  }

  /**
   * D3, E1 e E2 da r3: recarrega a equipe e os profissionais para a pessoa ver o que foi gravado. A regra única
   * (CONFERINDO) recusa qualquer outro pedido enquanto confere. Só libera com as DUAS leituras ok; a conclusão leva a
   * sequência e a chave da conferência e, se for de outra, é descartada antes de aplicar os dados ou fechar o editor.
   */
  async function conferir() {
    const inicio = despachar({ tipo: 'CONFERIR' });
    if (inicio.tipo !== 'CONFERIR') return;
    const { seq: meuSeq, chave } = inicio;
    let lidas: unknown = null;
    try { lidas = await buscarEquipe(); } catch { lidas = null; }
    if (!leiturasConferidas(lidas, 3)) {
      if (despachar({ tipo: 'FALHA_CONFERENCIA', seq: meuSeq, chave }).tipo === 'INCERTO') {
        setNota('Não foi possível conferir agora (a equipe ou a lista de profissionais pode estar indisponível). Tente de novo em instantes ou recarregue a página.');
      }
      return;
    }
    const fim = despachar({ tipo: 'CONFERIDO', seq: meuSeq, chave });
    if (fim.tipo !== 'CONFERIDO') return;
    aplicar(lidas as Array<{ ok: boolean; data?: unknown; erro?: string }>);
    cadeia.current = null;
    sujo.current = false; setForm(null); setErro('');
    // A lista de profissionais mostra só os ativos e os 200 primeiros (service.ts): orientar a busca antes de cadastrar de novo.
    const prestador = fim.efetivo.url === '/api/admin/equipe/prestadores';
    setAvisoVaga(''); setAviso(prestador
      ? 'Equipe recarregada. A lista de profissionais mostra só os ativos e os 200 primeiros: antes de concluir que o cadastro não foi salvo, busque pelo nome em Profissionais (a busca inclui inativos).'
      : 'Equipe recarregada: confira na lista se o comando foi salvo antes de fazer de novo.');
  }
  const conferindo = estado.fase === 'CONFERINDO';

  /**
   * "Recarregar a equipe" depois de um 409 de tela antiga. Na equipe sugerida (M02-F1c.2), a pessoa continua onde estava:
   * a equipe recarrega e o formulário de criar abre de novo, remontado, com a diferença e as quantidades novas (ou dizendo
   * que não falta mais nada). Nada do que foi escolhido antes é reenviado sozinho.
   */
  async function recarregarTela() {
    const naSugestao = form?.tipo === 'sugestao', avisoAntes = aviso;
    sujo.current = false;
    if (!abrir(null)) return;
    setRecarregando(true);
    let leu = false;
    try { leu = await carregar(); } catch { leu = false; } finally { setRecarregando(false); }
    // Rodada 2 (P3-1): a recarga falhou de novo; a tela continua antiga e o botão de recarregar continua à mão.
    if (!leu) { setErro(MSG_SEM_RECARGA); setTelaAntiga(true); return; }
    // Recarregou: o aviso verde antigo sai (se falhar, ele fica, porque confirma o que foi salvo); um aviso que a própria recarga pôs (link trocado em outra aba) fica.
    setAviso(a => (a === avisoAntes ? '' : a));
    if (naSugestao) abrir({ tipo: 'sugestao' });
  }

  const urlEquipe = `/api/admin/festas/${festaId}/equipe`;
  const urlConvites = `/api/admin/festas/${festaId}/equipe/convites`;
  /** Comando de um toque (reordenar, remover reserva, gerar link novo, convidar a próxima): mesma regra de envio. */
  function comandoRapido(vagaId: string, corpo: Record<string, unknown>, sucesso: string, url = urlConvites) {
    if (!dados) return;
    if (envio.current.fase !== 'LIVRE') { despachar({ tipo: 'SALVAR', alvo: `convite:${vagaId}` }); return; }
    if (form && sujo.current && !window.confirm('Descartar o que foi digitado neste formulário?')) return;
    sujo.current = false; setForm(null); cadeia.current = null; setEncadeando(false);
    despachar({ tipo: 'SALVAR', alvo: `convite:${vagaId}`, envio: { url, corpo: { versaoId: dados.versaoId, vagaId, ...corpo }, sucesso } });
  }
  /**
   * Tela A: quem pode ser chamado para a vaga. Primeiro as reservas ativas, na ordem da lista; depois os outros profissionais
   * ativos. Cada um com o valor sugerido: o da reserva, senão o da vaga, senão o padrão do profissional (só a Gestão recebe valores).
   */
  function candidatosDaVaga(v: Vaga) {
    const c = convites?.vagas.find(x => x.vagaId === v.id);
    const reservas = (c?.reservas ?? []).filter(r => r.ativo);
    const cadastro = (id: string) => prestadores.find(p => p.id === id);
    const sugerido = (r: ReservaConvite | null, p: Prestador | undefined) => (r?.aprovada ? r.valorCentavos : null) ?? v.valorCentavos ?? p?.valorPadraoCentavos ?? null;
    return [
      ...reservas.map(r => ({ id: r.prestadorId, nome: r.nome, funcoes: cadastro(r.prestadorId)?.funcoes ?? [], reserva: r as ReservaConvite | null, valorSugerido: sugerido(r, cadastro(r.prestadorId)) })),
      ...prestadores.filter(p => p.ativo && !(c?.reservas ?? []).some(r => r.prestadorId === p.id)).map(p => ({ id: p.id, nome: p.nome, funcoes: p.funcoes, reserva: null as ReservaConvite | null, valorSugerido: sugerido(null, p) })),
    ];
  }
  /** B2: linhas por função com o que a tela leu (vagas, chamadas, convites individuais e a regra do pacote, só para o aviso). */
  const linhasDaTela = (): LinhaDaFuncao<Vaga>[] => (dados ? linhasPorFuncao(dados.vagas, { chamadas: convites?.chamadas, individuais: convites?.vagas,
    regra: dados.sugestao?.ok ? dados.sugestao.funcoes : null }) : []);
  /** B2: turno escolhido no painel (o primeiro livre quando nada foi escolhido). */
  /** Turnos do painel: "Já combinei com ela" vê também as vagas guardadas para reaberturas (r14, P2 do Astra). */
  const turnosDoModo = (l: LinhaDaFuncao) => (comoChamar === 'combinado' ? l.turnosEscala : l.turnos);
  const turnoDaLinha = (l: LinhaDaFuncao) => turnosDoModo(l).find(t => t.ancoraId === turnoLote) ?? turnosDoModo(l)[0] ?? null;
  /** Versão da lista de reservas que esta tela mostra (o servidor recusa se outra pessoa mudou a lista). */
  const listaDaVaga = (vagaId: string) => convites?.vagas.find(x => x.vagaId === vagaId)?.lista ?? '';
  /** Revisão da vaga que a tela de convites mostrou (r3: comandos da lista conferem também a revisão). */
  const revisaoDaVaga = (vagaId: string, padrao: number) => convites?.vagas.find(x => x.vagaId === vagaId)?.revisao ?? padrao;
  function submeter(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault(); if (!dados || !form) return;
    const alvo = alvoDoForm(form);
    // Fora do LIVRE o formulário não é lido: a regra repete o envio guardado (incerto) ou recusa (enviando, aviso aberto).
    if (envio.current.fase !== 'LIVRE') { despachar({ tipo: 'SALVAR', alvo }); return; }
    const enviar = (e: EnvioTela) => { despachar({ tipo: 'SALVAR', alvo, envio: e }); };
    const f = new FormData(ev.currentTarget);
    const lido = dados.veValores && f.has('valor') ? lerValorEmReais(f.get('valor')) : null;
    if (lido && !lido.ok) { setErro(lido.erro); return; }
    const valor = lido ? lido.centavos : undefined;
    const comValor = valor === undefined ? {} : { valorCentavos: valor };
    const turno = { data: String(f.get('data')), horaInicio: String(f.get('horaInicio')), horaFim: String(f.get('horaFim')) };
    if ((form.tipo === 'vaga' || form.tipo === 'revisar') && turnoVazio(turno.horaInicio, turno.horaFim)) { setErro(MSG_TURNO_VAZIO); return; }
    const base = { versaoId: dados.versaoId };
    if (form.tipo === 'vaga') {
      const comum = { ...base, funcao: String(f.get('funcao')), tarefas: String(f.get('tarefas') ?? ''), ...turno, ...comValor };
      void enviar({ url: urlEquipe, corpo: form.vaga ? { acao: 'editar_vaga', vagaId: form.vaga.id, revisao: form.vaga.revisao, ...comum } : { acao: 'criar_vaga', ...comum }, sucesso: form.vaga ? 'Vaga alterada.' : 'Vaga criada.' });
    } else if (form.tipo === 'designar') {
      void enviar({ url: urlEquipe, corpo: { acao: 'designar', ...base, vagaId: form.vaga.id, revisao: form.vaga.revisao, prestadorId: String(f.get('prestadorId')), motivo: String(f.get('motivo') ?? ''), ...(valor === null ? {} : comValor) },
        sucesso: form.vaga.titular ? 'Titular trocado.' : 'Titular escalado.' });
    } else if (form.tipo === 'remover' || form.tipo === 'encerrar') {
      void enviar({ url: urlEquipe, corpo: { acao: form.tipo === 'remover' ? 'remover_titular' : 'encerrar_vaga', ...base, vagaId: form.vaga.id, revisao: form.vaga.revisao, motivo: String(f.get('motivo')) },
        sucesso: form.tipo === 'remover' ? 'Titular removido.' : 'Vaga encerrada.' });
    } else if (form.tipo === 'valor') {
      if (valor === null || valor === undefined) { setErro('Informe o valor.'); return; }
      void enviar({ url: urlEquipe, corpo: { acao: 'confirmar_valor', ...base, vagaId: form.vaga.id, revisao: form.vaga.revisao, valorCentavos: valor }, sucesso: 'Valor confirmado.' });
    } else if (form.tipo === 'revisar') {
      void enviar({ url: urlEquipe, corpo: { acao: 'revisar_turno', ...base, vagaId: form.vaga.id, revisao: form.vaga.revisao, ...turno }, sucesso: 'Turno revisado.' });
    } else if (form.tipo === 'reserva') {
      void enviar({ url: urlConvites, corpo: { acao: 'adicionar_reserva', ...base, vagaId: form.vaga.id, revisao: revisaoDaVaga(form.vaga.id, form.vaga.revisao), lista: listaDaVaga(form.vaga.id), prestadorId: String(f.get('prestadorId')) }, sucesso: 'Reserva adicionada.' });
    } else if (form.tipo === 'chamar') {
      // Tela A: um formulário, até três comandos. O primeiro sai daqui; os seguintes, de seguirChamada, depois de cada recarga.
      if (recarregando) { setNota(MSG_AGUARDE_RECARGA); return; }
      const c = convites?.vagas.find(x => x.vagaId === form.vaga.id);
      const quem = candidatosDaVaga(form.vaga).find(x => x.id === chamarQuem);
      if (!c || !quem) { setErro('Escolha o profissional.'); return; }
      let valorChamar: number | null = null, compensacao = 0;
      if (dados.veValores) {
        const v = lerValorEmReais(f.get('valorChamar')), k = lerValorEmReais(f.get('compensacaoChamar'));
        if (!v.ok) { setErro(v.erro); return; }
        if (v.centavos === null) { setErro('Informe o valor.'); return; }
        if (!k.ok) { setErro(k.erro); return; }
        valorChamar = v.centavos; compensacao = k.centavos ?? 0;
      }
      const prazoMinutos = Number(f.get('prazoMinutos') ?? 1440) || 1440;
      const pedido: PedidoChamada = { vagaId: form.vaga.id, prestadorId: quem.id, nome: quem.nome, valorCentavos: valorChamar, compensacaoCentavos: compensacao, prazoMinutos };
      const passo = proximoPassoDaChamada(pedido, c, { gestao: dados.veValores, feitos: [] });
      if (passo.tipo !== 'ENVIAR') { setErro(passo.mensagem); return; }
      cadeia.current = { pedido, feitos: [passo.acao] };
      void enviar({ url: urlConvites, corpo: { ...base, vagaId: form.vaga.id, ...passo.corpo }, sucesso: passo.sucesso });
    } else if (form.tipo === 'aprovar') {
      const v = lerValorEmReais(f.get('valorReserva')), c = lerValorEmReais(f.get('compensacao'));
      if (!v.ok) { setErro(v.erro); return; }
      if (v.centavos === null) { setErro('Informe o valor da reserva.'); return; }
      if (!c.ok) { setErro(c.erro); return; }
      void enviar({ url: urlConvites, corpo: { acao: 'aprovar_reserva', ...base, vagaId: form.vaga.id, revisao: form.vaga.revisao, lista: listaDaVaga(form.vaga.id), reservaId: form.reserva.id, valorCentavos: v.centavos, compensacaoCentavos: c.centavos ?? 0 },
        sucesso: `Reserva de ${form.reserva.nome} aprovada.` });
    } else if (form.tipo === 'oferta') {
      void enviar({ url: urlConvites, corpo: { acao: 'criar_oferta', ...base, vagaId: form.vaga.id, revisao: form.vaga.revisao, reservaId: form.reserva.id, aprovacao: form.reserva.aprovacao ?? '', prazoMinutos: Number(f.get('prazoMinutos')) },
        sucesso: `Convite criado para ${form.reserva.nome}. Copie a mensagem ou abra no WhatsApp para enviar.` });
    } else if (form.tipo === 'sugestao') {
      // M02-F1c.2: a prévia é o que a tela mostrou faltando por função; a seleção, quantas criar de cada (até o que falta).
      // Nada de valor: as vagas nascem sem valor e a Gestão confirma depois, como numa vaga nova sem valor.
      const s = dados.sugestao;
      if (!s || !s.ok || !s.aplicavel || !s.regraId || s.regraRevisao === null) { setTelaAntiga(true); setErro('A equipe sugerida mudou desde que a tela foi aberta. Atualize a tela.'); return; }
      const criaveis = s.funcoes.filter(x => !x.ajuste && !x.soNaFesta);
      const selecao = criaveis.map(x => ({ chave: x.chave, quantidade: x.faltam ? Number(f.get(`criar:${x.chave}`) ?? 0) : 0 }));
      if (selecao.some((x, i) => !Number.isInteger(x.quantidade) || x.quantidade < 0 || x.quantidade > criaveis[i].faltam)) { setErro('Escolha quantas vagas criar, no máximo o que falta em cada função.'); return; }
      const total = selecao.reduce((t, x) => t + x.quantidade, 0);
      if (!total) { setErro('Escolha ao menos uma vaga para criar.'); return; }
      void enviar({ url: urlEquipe, corpo: { acao: 'aplicar_sugestao', ...base, regraId: s.regraId, regraRevisao: s.regraRevisao, previa: criaveis.map(x => ({ chave: x.chave, faltam: x.faltam })), selecao },
        sucesso: mensagemDoLote(total, false) });
    } else if (form.tipo === 'lote') {
      // B2: um comando só. "Convidar pelo WhatsApp" manda chamar_pessoas na âncora do turno; "Já combinei com ela" escala direto.
      const l = linhasDaTela().find(x => x.chave === form.chave), t = l ? turnoDaLinha(l) : null;
      const ancora = t ? dados.vagas.find(v => v.id === t.ancoraId) : undefined;
      if (!l || !t || !ancora) { setErro(l ? motivoSemTurno(l) : MSG_SEM_TURNO_LIVRE); return; }
      if (!marcados.length) { setErro('Marque ao menos uma pessoa.'); return; }
      if (comoChamar === 'combinado') {
        if (marcados.length !== 1) { setErro(MSG_JA_COMBINEI_UMA); return; }
        const nome = prestadores.find(p => p.id === marcados[0])?.nome ?? 'A pessoa';
        // A vaga do convite individual da própria pessoa, ou uma sem convite de outra (r14, P2 do Astra).
        const destinoId = vagaDaEscala(t, convites?.vagas, marcados[0]), destino = dados.vagas.find(v => v.id === destinoId) ?? ancora;
        void enviar({ url: urlEquipe, corpo: { acao: 'designar', ...base, vagaId: destino.id, revisao: destino.revisao, prestadorId: marcados[0], motivo: '' }, sucesso: `${nome} escalada como ${l.funcao}.` });
        return;
      }
      const prazoMinutos = Number(f.get('prazoMinutos') ?? 1440) || 1440;
      const vagaId = ancoraQueCabe(t, convites?.vagas, marcados), alvo = dados.vagas.find(v => v.id === vagaId);
      if (!alvo) { setErro(MSG_RESERVAS_CHEIAS); return; }
      loteCtx.current = { funcao: l.funcao, inicio: ancora.inicio, fim: ancora.fim, lugares: t.livres };
      void enviar({ url: urlConvites, corpo: { acao: 'chamar_pessoas', ...base, vagaId: alvo.id, revisao: alvo.revisao, pessoas: marcados, prazoMinutos, ...(valor == null ? {} : { valorCentavos: valor }) },
        sucesso: marcados.length === 1 ? 'Convite criado. Agora é só mandar a mensagem.' : `${marcados.length} convites criados. Agora é só mandar as mensagens.` });
    } else if (form.tipo === 'revogar') {
      void enviar({ url: urlConvites, corpo: { acao: 'revogar_oferta', ...base, vagaId: form.vaga.id, ofertaId: form.ofertaId, motivo: String(f.get('motivo')) }, sucesso: 'Convite revogado: o link deixou de valer.' });
    } else {
      const p = form.prestador;
      const telefone = String(f.get('telefone') ?? '').trim();
      const funcoes = String(f.get('funcoes') ?? '').split(',').map(x => x.trim()).filter(Boolean);
      const padrao = dados.veValores ? lerValorEmReais(f.get('valorPadrao')) : null;
      if (padrao && !padrao.ok) { setErro(padrao.erro); return; }
      const vp = padrao ? { valorPadraoCentavos: padrao.centavos } : {};
      const corpo = { tipo: String(f.get('tipo')), nome: String(f.get('nome')), telefone: telefone || null, funcoes, ativo: f.get('ativo') === 'on', ...vp };
      void enviar({ url: '/api/admin/equipe/prestadores', corpo: p ? { acao: 'editar', id: p.id, revisao: p.revisao, ...corpo } : { acao: 'criar', ...corpo }, sucesso: p ? 'Profissional atualizado.' : 'Profissional cadastrado.' });
    }
  }

  async function buscar(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const r = await (await adminFetch('/api/admin/equipe/prestadores?inativos=1&busca=' + encodeURIComponent(busca))).json();
    if (r.ok) setPrestadores((r.data as { prestadores: Prestador[] }).prestadores); else setErro(erroHumano(r.erro));
  }

  if (!dados) return <section className={styles.card}><h2>Equipe</h2>{erro ? <p role="alert">{erro}</p> : <p>Carregando…</p>}</section>;
  const operar = dados.podeOperar;
  const ativos = prestadores.filter(p => p.ativo);
  const turnoPadrao = (v?: Vaga) => ({
    data: v ? v.inicio.slice(0, 10) : dados.horarioFesta.data ?? '', ini: v ? hora(v.inicio) : dados.horarioFesta.inicio ?? '', fim: v ? hora(v.fim) : dados.horarioFesta.fim ?? '',
  });
  const camposTurno = (d: { data: string; ini: string; fim: string }) => <div className={styles.grid}>
    <label>Data do início<input name="data" type="date" required defaultValue={d.data} /></label>
    <label>Início<input name="horaInicio" type="time" required defaultValue={d.ini} /></label>
    <label>Fim (antes do início = dia seguinte; igual ao início não vale)<input name="horaFim" type="time" required defaultValue={d.fim} /></label>
  </div>;

  /**
   * Equipe sugerida (M02-F1c.2): o que a regra do pacote pede para os convidados da festa, função a função, comparado com
   * as vagas abertas. Sobra só avisa (nada é encerrado sozinho). Função que pede ajuste de folga aparece com o motivo e
   * nunca é criada. Sem a regra no banco (null), o bloco não aparece.
   */
  const sug = dados.sugestao ?? null;
  const podeCriarSugestao = !!sug && sug.ok && sug.aplicavel && sug.faltam > 0 && operar;
  /** Festa sem nenhuma vaga e sem o que criar pela regra: o motivo aparece logo, e não dentro de "Mais". */
  const motivoNoTopo = !!sug && dados.vagas.every(v => v.encerrada) && !podeCriarSugestao;
  /** O que a regra pede e ainda não existe pede ação: fica à vista. A comparação completa está em "Mais". */
  const criarSugestao = podeCriarSugestao && sug && <section className={styles.card} aria-label="Vagas que a regra do pacote pede">
    <p>A regra do pacote pede {sug.faltam === 1 ? 'mais 1 vaga' : `mais ${sug.faltam} vagas`} nesta festa.</p>
    <div className={styles.actions}><button type="button" className={styles.primary} disabled={recarregando}
      onClick={() => abrir({ tipo: 'sugestao' })}>Criar as vagas que faltam</button></div></section>;
  const blocoSugestao = sug && <section className={styles.card} aria-labelledby="equipe-sugerida-titulo" data-equipe-sugerida="">
    <h3 id="equipe-sugerida-titulo">Equipe sugerida</h3>
    {!sug.ok ? <p data-motivo={sug.motivo}>{sug.mensagem}</p> : <>
      <p>Pela regra do pacote, para {sug.convidados} convidados (faixa {textoFaixa(sug.faixa)}):</p>
      <ul className={styles.sugestaoLista}>
        {sug.funcoes.map(f => <li key={f.chave} data-funcao={f.chave}>
          {f.soNaFesta
            ? <><strong>{f.rotulo}</strong>: a regra não pede, a festa tem {f.abertas} {f.abertas === 1 ? 'vaga aberta' : 'vagas abertas'} · {diferencaDaFuncao(f)}</>
            : <><strong>{f.rotulo}</strong>: a regra pede {f.exigidas}, a festa tem {f.abertas} {f.abertas === 1 ? 'vaga aberta' : 'vagas abertas'} · {f.ajuste ? 'não dá para criar' : diferencaDaFuncao(f)}</>}
          {/* r2 (P3-1 da Fable): a folga da regra sai do horário da festa quase sempre; o texto é neutro. O que a vaga não aceita
              vem como ajuste, com o motivo, e não é criado. */}
          {!f.ajuste && !f.soNaFesta && <> · turno {turnoSugerido(f, dados.horarioFesta.data)}{f.foraDoHorario ? ' (com a folga da regra)' : ''}</>}
          {f.titularesFaltando > 0 && <> · {f.titularesFaltando === 1 ? '1 vaga sem titular' : `${f.titularesFaltando} vagas sem titular`}</>}
          {f.ajuste && <span className={`${styles.warning} ${styles.sugestaoAjuste}`}>{f.ajuste.mensagem}</span>}
        </li>)}
      </ul>
      {sug.faltam === 0 && sug.ajustes === 0 && <p role="status">As vagas abertas já cobrem o que a regra pede.</p>}
      {sug.sobram > 0 && <p className={styles.muted}>Há vagas a mais do que a regra pede. Nada é encerrado sozinho: encerre na vaga, se quiser.</p>}
      {sug.faltam > 0 && !sug.aplicavel && (operar
        ? <p className={styles.muted}>Criar as vagas sugeridas ainda não está disponível. Crie em Nova vaga, se precisar.</p>
        : <p className={styles.muted}>Só quem opera a festa cria as vagas que faltam.</p>)}
    </>}
    <p className={styles.muted}><Link href="/admin/equipes/regra">{/* r2 (P3-3 da Fable): quem só consulta vê a regra. M02-F1c.3: o servidor diz quem pode mudá-la, sem deduzir de ver valores. */}{sug.podeEditarRegra ? 'Ver ou mudar a regra de equipe por pacote' : 'Ver a regra de equipe por pacote'}</Link></p>
  </section>;

  const avisoNoCartao = !!avisoVaga && dados.vagas.some(v => v.id === avisoVaga);
  /** Erro, envio, resultado incerto, avisos e nota: no topo sem editor; com o editor aberto, dentro do cartão dele, logo abaixo de Salvar. */
  const alertas = <div ref={alertasRef} className={styles.aVista}>
    {erro && <div className={styles.warning} role="alert"><p>{erro}</p>
      {telaAntiga && <button type="button" onClick={() => void recarregarTela()}>Recarregar a equipe</button>}</div>}
    {estado.fase === 'ENVIANDO' && <p className={styles.muted} data-enviando="">{MSG_ENVIANDO}</p>}
    {(estado.fase === 'INCERTO' || estado.fase === 'CONFERINDO') && <div className={styles.warning} role="alert" aria-label="Envio sem confirmação"><p>{MSG_RESULTADO_INCERTO}</p>
      <p className={styles.muted}>O formulário fica travado até você escolher uma das opções abaixo.</p>
      <div className={styles.actions}><button ref={tentarRef} type="button" disabled={conferindo} onClick={() => despachar({ tipo: 'TENTAR_DE_NOVO' })}>Tentar de novo</button>
        <button type="button" disabled={conferindo} onClick={() => void conferir()}>{conferindo ? 'Conferindo…' : 'Conferir o que foi salvo'}</button></div></div>}
    {estado.fase === 'AVISOS' && <div className={styles.warning} role="alertdialog" aria-label="Avisos antes de salvar"><p><strong>{estado.novo ? MSG_CONFLITO_NOVO : 'Confira antes de salvar:'}</strong></p>
      {estado.avisos.map((a, i) => <p key={i}>{a.mensagem}{a.tipo === 'ACEITE_ENCERRA' && convites?.instalado && convites.convitesNoPlano ? ' Depois de salvar, convide de novo.' : ''}</p>)}
      <p className={styles.muted}>O formulário fica travado enquanto estes avisos estão abertos. Para mudar algum campo, clique em Voltar e ajustar.</p>
      <div className={styles.actions}><button type="button" onClick={() => despachar({ tipo: 'CONFIRMAR_AVISOS' })}>Salvar mesmo assim</button><button type="button" onClick={() => despachar({ tipo: 'VOLTAR_E_AJUSTAR' })}>Voltar e ajustar</button></div></div>}
    {nota && <p className={styles.warning} role="alert">{nota}</p>}
  </div>;

  // Tela A (21/12): resumo do topo, formulário dentro do cartão da vaga e uma ação de destaque por situação.
  const vagaDoForm = form && 'vaga' in form ? form.vaga?.id ?? null : null;
  /** O formulário de uma vaga abre dentro do cartão dela; os demais (nova vaga, profissional, equipe sugerida), no topo. */
  const vagaDoEditor = vagaDoForm && dados.vagas.some(v => v.id === vagaDoForm) ? vagaDoForm : null;
  /** "Chamar pelo WhatsApp": quem pode ser chamado, quem está escolhido e se o convite sai agora (a Gestão sempre; quem não vê valores, só com a reserva já aprovada). */
  const chamar = form?.tipo === 'chamar' ? (() => {
    const ops = candidatosDaVaga(form.vaga), sel = ops.find(o => o.id === chamarQuem) ?? null, r = sel?.reserva ?? null;
    const convida = dados.veValores || !!r?.aprovacaoVale;
    return { ops, sel, r, convida, soExplica: !dados.veValores && !!r && !r.aprovacaoVale };
  })() : null;
  /** B2: com a chamada em lote (175) e os convites no plano, a equipe aparece por função; sem ela, os cartões da tela A, como antes. */
  const modoB2 = !!convites?.instalado && convites.convitesNoPlano && !!convites.chamadaInstalada;
  const linhas = modoB2 ? linhasDaTela() : [];
  const resumo = modoB2 ? resumoDasLinhas(linhas, convites?.vagas) : resumoDaEquipe(dados.vagas, convites?.instalado ? convites.vagas : null);
  /** B2: o painel "Chamar pessoas" aberto: a linha, o turno, os candidatos, os conflitos já avisados e quem é reserva sem convite. */
  const lote = form?.tipo === 'lote' ? (() => {
    const l = linhas.find(x => x.chave === form.chave);
    if (!l) return null;
    const t = turnoDaLinha(l), ancora = t ? dados.vagas.find(v => v.id === t.ancoraId) ?? null : null;
    // Bloqueio pelo turno escolhido (r12, P2 do Astra): titular ou convidada de manhã ainda pode ser chamada para a tarde.
    const cand = candidatosDaChamada(l.funcao, prestadores, convites?.ultimaFesta ?? null, bloqueadosDaLinha(l, convites?.vagas, t?.ancoraId, comoChamar === 'combinado'));
    const ids = new Set(l.vagas.map(v => v.id));
    // Selo "reserva sem convite": só quem está na lista de reservas e ainda não foi convidada nesta vaga (teste de 28/12/2026: quem já tinha convite ou aceite aparecia com o selo).
    const reservas = new Set((convites?.vagas ?? []).filter(c => ids.has(c.vagaId)).flatMap(c => c.reservas.filter(r => r.ativo && !r.jaConvidado).map(r => r.prestadorId)));
    // Vaga que vai no chamar_pessoas para as pessoas marcadas: o valor mostrado é o dela (r14, P2 do Astra).
    const alvoId = t ? ancoraQueCabe(t, convites?.vagas, marcados) : null, alvo = dados.vagas.find(v => v.id === alvoId) ?? ancora;
    return { l, t, ancora, alvo, cand, conflitos: conflitosPorPessoa(avisosLote, [...cand.ultima, ...cand.daFuncao, ...cand.outras], comoChamar === 'combinado' ? marcados[0] : null), reservas };
  })() : null;
  const rotuloSalvar = form?.tipo === 'sugestao' ? 'Criar as vagas' : form?.tipo === 'lote'
    ? (comoChamar === 'combinado' ? 'Escalar agora' : marcados.length ? `Chamar ${marcados.length === 1 ? '1 pessoa' : `${marcados.length} pessoas`}` : 'Chamar pessoas') : chamar ? (chamar.sel && !chamar.convida ? 'Adicionar à lista de reservas' : 'Criar convite') : 'Salvar';
  const copiar = (texto: string, marca: string, aoCopiar?: () => void) => {
    const cb = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!cb?.writeText) { setSemCopiar(marca); return; }
    void cb.writeText(texto).then(() => { setSemCopiar(''); setCopiado(`${marca}\n${marcaDoTexto(texto)}`); aoCopiar?.(); }, () => setSemCopiar(marca));
  };
  /** "Copiada" vale para o texto que foi copiado: se a mensagem muda, o botão volta a oferecer a cópia. */
  const foiCopiada = (texto: string, marca: string) => copiado === `${marca}\n${marcaDoTexto(texto)}`;
  const marcarAberta = (o: string) => setAbertas(xs => (xs.includes(o) ? xs : [...xs, o]));
  /** Telefone do cadastro (a lista de profissionais ou, na falta, a lista de reservas da vaga). Sem ele, "Avisar pelo WhatsApp" não abre o WhatsApp vazio: a tela diz por quê e destaca Copiar. */
  const telefoneDe = (prestadorId: string, c: VagaConvites | null) => prestadores.find(p => p.id === prestadorId)?.telefone ?? c?.reservas.find(r => r.prestadorId === prestadorId)?.telefone ?? null;
  /** Tipo do cadastro (pessoa ou fornecedor), para a saudação das mensagens; desconhecido quando o cadastro não está na lista carregada. */
  const tipoDe = (prestadorId: string) => prestadores.find(p => p.id === prestadorId)?.tipo ?? null;
  const naLinha = !!form && 'naLinha' in form && !!form.naLinha;
  const convitesValem = !!convites?.instalado && convites.convitesNoPlano;

  const avisoComRecarga = <>{aviso}{recarregando && <span className={styles.muted} data-atualizando=""> {MSG_ATUALIZANDO}</span>}</>;
  const editor = form && <section className={[styles.card, styles.editor].join(' ')} aria-labelledby="equipe-form-titulo"><form ref={editorRef} key={alvoDoForm(form)} onSubmit={submeter} onInput={() => { sujo.current = true; despachar({ tipo: 'EDITAR' }); }}><fieldset disabled={!formularioLiberado(estado) || (form.tipo === 'chamar' && recarregando)}>
      {form.tipo === 'vaga' && <><h3 id="equipe-form-titulo">{form.vaga ? `Alterar vaga ${form.vaga.funcao}` : 'Nova vaga'}</h3>
        <label>Função<input name="funcao" required maxLength={60} defaultValue={form.vaga?.funcao} placeholder="Ex.: Monitor, Garçom, Recepção" list="equipe-funcoes" /></label>
        {/* B2 ("Outra função"): sugestões da regra do pacote e das funções do cadastro; qualquer outro nome continua valendo. */}
        <datalist id="equipe-funcoes">{[...new Set([...(sug && sug.ok ? sug.funcoes.map(x => x.rotulo) : []), ...prestadores.flatMap(p => p.funcoes)].map(x => x.trim()).filter(Boolean))]
          .map(x => <option key={x} value={x} />)}</datalist>
        <label>Tarefas<textarea name="tarefas" maxLength={500} defaultValue={form.vaga?.tarefas} /></label>
        {camposTurno(turnoPadrao(form.vaga))}
        {dados.veValores && <label>Valor da vaga (R$, opcional; ex.: 180,50)<input name="valor" inputMode="decimal" defaultValue={centavosParaCampo(form.vaga?.valorCentavos)} /></label>}</>}
      {form.tipo === 'designar' && <><h3 id="equipe-form-titulo">{form.vaga.titular ? `Trocar titular de ${form.vaga.funcao}` : `Escalar ${form.vaga.funcao}`}</h3>
        <label>Profissional<select name="prestadorId" required defaultValue="">
          <option value="" disabled>Escolha</option>
          {ativos.filter(p => p.id !== form.vaga.titular?.prestadorId).map(p => <option key={p.id} value={p.id}>{p.nome}{p.funcoes.length ? ` (${p.funcoes.join(', ')})` : ''}</option>)}
        </select></label>
        {!form.vaga.titular && convitesValem && <p className={styles.muted}>{MSG_ESCALAR_SEM_ACEITE}</p>}
        {form.vaga.titular && <label>Motivo da troca<input name="motivo" required minLength={3} maxLength={300} /></label>}
        {dados.veValores ? <label>Valor (R$; vazio usa o valor da vaga ou o padrão do profissional)<input name="valor" inputMode="decimal" /></label>
          : <p className={styles.muted}>O valor fica a confirmar pela Gestão.</p>}</>}
      {(form.tipo === 'remover' || form.tipo === 'encerrar') && <><h3 id="equipe-form-titulo">{form.tipo === 'remover' ? `Remover titular de ${form.vaga.funcao}` : `Encerrar vaga ${form.vaga.funcao}`}</h3>
        <label>Motivo<input name="motivo" required minLength={3} maxLength={300} /></label></>}
      {form.tipo === 'valor' && <><h3 id="equipe-form-titulo">Confirmar valor de {form.vaga.titular?.nome}</h3>
        <p>{form.vaga.funcao} · {turnoTexto(form.vaga.inicio, form.vaga.fim)}</p>
        <label>Valor (R$; ex.: 220,00)<input name="valor" required inputMode="decimal" /></label></>}
      {form.tipo === 'revisar' && form.vaga.revisar && <><h3 id="equipe-form-titulo">Revisar turno: a festa mudou</h3>
        <ul>{linhasDaMudanca(form.vaga.revisar).map(l => <li key={l}>{l}</li>)}</ul>
        <p>Turno atual: {turnoTexto(form.vaga.inicio, form.vaga.fim)}{form.vaga.revisar.depois.turnoInicio && form.vaga.revisar.depois.turnoFim ? `; sugestão ${turnoTexto(form.vaga.revisar.depois.turnoInicio, form.vaga.revisar.depois.turnoFim)}` : ''}</p>
        {camposTurno({ data: (form.vaga.revisar.depois.turnoInicio ?? form.vaga.inicio).slice(0, 10), ini: hora(form.vaga.revisar.depois.turnoInicio ?? form.vaga.inicio), fim: hora(form.vaga.revisar.depois.turnoFim ?? form.vaga.fim) })}</>}
      {form.tipo === 'reserva' && <><h3 id="equipe-form-titulo">Adicionar reserva para {form.vaga.funcao}</h3>
        <p className={styles.muted}>A reserva entra no fim da lista. Ela só recebe convite depois que {dados.veValores ? 'você aprovar' : 'a Gestão aprovar'} valor e compensação.</p>
        <label>Profissional<select name="prestadorId" required defaultValue="">
          <option value="" disabled>Escolha</option>
          {ativos.filter(p => !(convites?.vagas.find(x => x.vagaId === form.vaga.id)?.reservas ?? []).some(r => r.prestadorId === p.id))
            .map(p => <option key={p.id} value={p.id}>{p.nome}{p.funcoes.length ? ` (${p.funcoes.join(', ')})` : ''}</option>)}
        </select></label></>}
      {form.tipo === 'chamar' && chamar && <><h3 id="equipe-form-titulo">Chamar pelo WhatsApp: {form.vaga.funcao}</h3>
        <p>{turnoTexto(form.vaga.inicio, form.vaga.fim)}</p>
        {(!chamar.sel || chamar.convida) && <p className={styles.muted}>O sistema não envia nada. Depois de criar o convite, a mensagem pronta aparece aqui, para copiar ou abrir no WhatsApp; a pessoa responde pelo link.</p>}
        <label>Profissional<select name="prestadorId" required value={chamarQuem} onChange={ev => setChamarQuem(ev.target.value)}>
          <option value="" disabled>Escolha</option>
          {chamar.ops.map(o => <option key={o.id} value={o.id}>{o.nome}{o.funcoes.length ? ` (${o.funcoes.join(', ')})` : ''}{o.reserva ? (o.reserva.aprovacaoVale ? ' · valor aprovado' : ' · na lista de reservas') : ''}{o.reserva?.jaConvidado ? ' · já convidada nesta vaga' : ''}</option>)}
        </select></label>
        {!chamar.ops.length && <p className={styles.muted}>Nenhum profissional ativo no cadastro. Feche este formulário e use Cadastrar profissional, em Mais.</p>}
        {dados.veValores && <>
          {/* A chave troca o campo quando muda a pessoa: o valor sugerido é o da reserva, senão o da vaga, senão o padrão do profissional. */}
          <label>Valor (R$; ex.: 180,00)<input key={`valor:${chamarQuem}`} name="valorChamar" required inputMode="decimal" defaultValue={centavosParaCampo(chamar.sel?.valorSugerido)} /></label>
          {chamar.r?.aprovacaoVale && <p className={styles.muted}>Este é o valor já aprovado para {chamar.sel?.nome}. Se você mudar, o convite sai com o valor novo.</p>}
          <details key={`compensacao:${chamarQuem}`} open={!!chamar.r?.compensacaoCentavos}><summary>Compensação se o buffet dispensar</summary>
            <label>Compensação se o buffet dispensar depois do aceite (R$; vazio = sem compensação)<input name="compensacaoChamar" inputMode="decimal" defaultValue={centavosParaCampo(chamar.r?.aprovada ? chamar.r.compensacaoCentavos || null : null)} /></label></details>
        </>}
        {!dados.veValores && chamar.sel && (chamar.convida
          ? <p className={styles.muted}>O convite usa o valor e a compensação aprovados pela Gestão.</p>
          : <p className={styles.warning} role="note">{MSG_GESTAO_APROVA} {chamar.r ? `${chamar.sel.nome} já está na lista de reservas: quando a Gestão aprovar, volte aqui para criar o convite.` : `Por enquanto, ${chamar.sel.nome} entra na lista de reservas.`}</p>)}
        {(!chamar.sel || chamar.convida) && <label>Prazo para responder<select name="prazoMinutos" defaultValue="1440">{PRAZOS.map(x => <option key={x.m} value={x.m}>{x.t}</option>)}</select></label>}</>}
      {form.tipo === 'lote' && !lote && <><h3 id="equipe-form-titulo">Chamar pessoas: {form.funcao}</h3><p role="status">Esta função não tem mais vaga aberta. Cancele para fechar.</p></>}
      {form.tipo === 'lote' && lote && (() => {
        const filtra = (xs: Candidato[]) => xs.filter(c => marcados.includes(c.id) || combinaBusca(c, buscaLote));
        const caixa = (c: Candidato) => {
          const marcado = marcados.includes(c.id), conflito = lote.conflitos.get(c.id);
          return <label key={c.id} className={styles.candidato}>
            <input type="checkbox" checked={marcado} disabled={!marcado && (marcados.length >= LIMITE_PESSOAS || (comoChamar === 'combinado' && marcados.length >= 1))}
              onChange={() => setMarcados(xs => (marcado ? xs.filter(x => x !== c.id) : [...xs, c.id]))} />{c.nome}
            {lote.reservas.has(c.id) && <span className={styles.badge}>reserva sem convite</span>}
            {!numeroWhatsApp(c.telefone) && <span className={styles.muted}>(sem telefone: copie a mensagem)</span>}
            {conflito && <span className={styles.conflitoNome}>Conflito: {conflito.join(' ')}</span>}
          </label>;
        };
        const { l, t, alvo, cand } = lote, turnosPainel = turnosDoModo(l);
        const outras = filtra(cand.outras);
        return <>
          <h3 id="equipe-form-titulo">Chamar pessoas: {l.funcao}</h3>
          {t ? <p>{turnoTexto(t.inicio, t.fim)}{t.tarefas ? ` · ${t.tarefas}` : ''} · {t.livres === 1 ? 'falta 1 pessoa' : `faltam ${t.livres} pessoas`}</p>
            : <p className={styles.warning}>{motivoSemTurno(l)}</p>}
          {turnosPainel.length > 1 && <label>Turno<select value={t?.ancoraId ?? ''} onChange={ev => { const novo = ev.target.value, b = bloqueadosDaLinha(l, convites?.vagas, novo, comoChamar === 'combinado'); setTurnoLote(novo); setMarcados(xs => xs.filter(x => !b.has(x))); }}>
            {turnosPainel.map(x => <option key={x.chave} value={x.ancoraId}>{turnoTexto(x.inicio, x.fim)}{x.tarefas ? ` · ${x.tarefas}` : ''} ({x.livres === 1 ? '1 lugar' : `${x.livres} lugares`})</option>)}</select></label>}
          <fieldset><legend>Como chamar</legend>
            <label className={styles.candidato}><input type="radio" name="comoChamar" checked={comoChamar === 'whatsapp'} onChange={() => { const b = bloqueadosDaLinha(l, convites?.vagas, t?.ancoraId); setComoChamar('whatsapp'); setMarcados(xs => xs.filter(x => !b.has(x))); }} />Convidar pelo WhatsApp (cada pessoa responde pelo próprio link)</label>
            <label className={styles.candidato}><input type="radio" name="comoChamar" checked={comoChamar === 'combinado'} onChange={() => setComoChamar('combinado')} />Já combinei com ela (entra na vaga agora, sem link e sem aceite)</label>
          </fieldset>
          <p className={styles.muted}>{comoChamar === 'whatsapp' ? MSG_ESPERA_EXPLICA : 'Marque só a pessoa com quem você já combinou.'}</p>
          <label>Buscar por nome, função ou telefone<input value={buscaLote} onChange={ev => setBuscaLote(ev.target.value)} /></label>
          {cand.ultima.length > 0 && <div role="group" aria-label="Trabalharam na última festa">
            <p><strong>Trabalharam na última festa ({diaBr(cand.dataUltima)})</strong></p>{filtra(cand.ultima).map(caixa)}</div>}
          <div role="group" aria-label={`Profissionais de ${l.funcao}`}>
            <p><strong>{cand.ultima.length ? 'Outros profissionais' : 'Profissionais'} de {l.funcao} no cadastro</strong></p>
            {filtra(cand.daFuncao).map(caixa)}
            {!cand.daFuncao.length && <p className={styles.muted}>Ninguém mais com esta função no cadastro.</p>}</div>
          {cand.outras.length > 0 && (verOutras || buscaLote.trim() || cand.outras.some(c => marcados.includes(c.id))
            ? <div role="group" aria-label="Pessoas de outras funções"><p><strong>Pessoas de outras funções</strong></p>{outras.map(caixa)}
              {!outras.length && <p className={styles.muted}>Ninguém encontrado.</p>}</div>
            : <button type="button" onClick={() => setVerOutras(true)}>Mostrar pessoas de outras funções ({cand.outras.length})</button>)}
          {comoChamar === 'whatsapp' && <>
            {dados.veValores ? (alvo?.valorCentavos != null ? <p>Valor por pessoa: {reais(alvo.valorCentavos)} (valor da vaga).</p>
              : <label>Valor da função (R$; vale só para quem não tiver valor no cadastro nem na regra do pacote)<input name="valor" inputMode="decimal" /></label>)
              : <p className={styles.muted}>Valor por pessoa: o da vaga, do cadastro da pessoa ou da regra do pacote. Só a Gestão muda.</p>}
            <label>Prazo para responder<select name="prazoMinutos" defaultValue="1440">{PRAZOS.map(x => <option key={x.m} value={x.m}>{x.t}</option>)}</select></label>
          </>}
          <p role="status"><strong>{marcados.length === 1 ? '1 pessoa marcada' : `${marcados.length} pessoas marcadas`}</strong>{t ? ` · ${t.livres === 1 ? '1 lugar' : `${t.livres} lugares`}` : ''}
            {marcados.length >= LIMITE_PESSOAS ? ` · no máximo ${LIMITE_PESSOAS} por vez` : ''}</p>
        </>;
      })()}
      {form.tipo === 'aprovar' && <><h3 id="equipe-form-titulo">Aprovar reserva de {form.reserva.nome}</h3>
        <p>{form.vaga.funcao} · {turnoTexto(form.vaga.inicio, form.vaga.fim)}</p>
        <p className={styles.muted}>A aprovação vale só para estes termos (função, tarefas, turno, local, valor e compensação). Se algum mudar, a reserva precisa de nova aprovação.</p>
        <label>Valor (R$; ex.: 180,00)<input name="valorReserva" required inputMode="decimal" defaultValue={centavosParaCampo(form.reserva.valorCentavos ?? form.vaga.valorCentavos)} /></label>
        <label>Compensação se o buffet dispensar depois do aceite (R$; vazio = sem compensação)<input name="compensacao" inputMode="decimal" defaultValue={centavosParaCampo(form.reserva.compensacaoCentavos)} /></label></>}
      {form.tipo === 'oferta' && <><h3 id="equipe-form-titulo">Convidar {form.reserva.nome}</h3>
        <p>{form.vaga.funcao} · {turnoTexto(form.vaga.inicio, form.vaga.fim)}{dados.veValores && form.reserva.valorCentavos != null ? ` · ${reais(form.reserva.valorCentavos)}` : ''}</p>
        <p className={styles.muted}>O convite usa o valor e a compensação aprovados pela Gestão. O sistema não envia nada: depois de criar, copie a mensagem ou abra no WhatsApp.</p>
        <label>Prazo para responder<select name="prazoMinutos" defaultValue="1440">{PRAZOS.map(x => <option key={x.m} value={x.m}>{x.t}</option>)}</select></label></>}
      {form.tipo === 'sugestao' && <><h3 id="equipe-form-titulo">Criar as vagas que faltam</h3>
        {sug && sug.ok && sug.faltam > 0 ? <>
          <p className={styles.muted}>Escolha quantas vagas criar em cada função (no máximo o que falta). As vagas nascem sem titular e sem valor, com o turno da regra; nada mais na festa muda.</p>
          {sug.funcoes.filter(f => !f.ajuste && !f.soNaFesta && f.faltam > 0).map(f => <label key={f.chave}>{f.rotulo} · turno {turnoSugerido(f, dados.horarioFesta.data)} (faltam {f.faltam})
            <input name={`criar:${f.chave}`} type="number" inputMode="numeric" min={0} max={f.faltam} step={1} required defaultValue={f.faltam} /></label>)}
          {sug.funcoes.some(f => f.ajuste) && <p className={styles.muted}>Funções que pedem ajuste na regra não entram: corrija a folga na regra de equipe.</p>}
        </> : <p role="status">Não falta mais nenhuma vaga pela regra. Cancele para fechar.</p>}</>}
      {form.tipo === 'revogar' && <><h3 id="equipe-form-titulo">Revogar convite de {form.vaga.funcao}</h3>
        <p className={styles.muted}>O link deixa de valer na hora, inclusive numa tela que já esteja aberta.</p>
        <label>Motivo<input name="motivo" required minLength={3} maxLength={300} /></label></>}
      {form.tipo === 'prestador' && <><h3 id="equipe-form-titulo">{form.prestador ? `Alterar profissional ${form.prestador.nome}` : 'Cadastrar profissional'}</h3>
        <label>Tipo<select name="tipo" defaultValue={form.prestador?.tipo ?? 'PESSOA'}><option value="PESSOA">Pessoa</option><option value="FORNECEDOR">Fornecedor</option></select></label>
        <label>Nome<input name="nome" required maxLength={120} defaultValue={form.prestador?.nome} /></label>
        <label>Telefone (opcional)<input name="telefone" inputMode="tel" defaultValue={form.prestador?.telefone ?? ''} /></label>
        <label>Funções (separadas por vírgula)<input name="funcoes" defaultValue={form.prestador?.funcoes.join(', ')} /></label>
        {dados.veValores && <label>Valor padrão (R$, opcional; ex.: 180,50)<input name="valorPadrao" inputMode="decimal" defaultValue={centavosParaCampo(form.prestador?.valorPadraoCentavos)} /></label>}
        {dados.veValores && form.prestador && <p className={styles.muted}>Mudar o valor padrão não altera escalas já feitas.</p>}
        <label><input name="ativo" type="checkbox" defaultChecked={form.prestador?.ativo ?? true} />Ativo</label></>}
      </fieldset>
      {/* Salvar fica fora do fieldset: com resultado incerto ele repete o envio guardado (mesma chave); enviando ou com aviso aberto a regra recusa e explica; conferindo, fica desabilitado e a regra também recusa (E2). */}
      <div className={styles.actions}>{!chamar?.soExplica && <button className={DESTAQUE} type="submit" disabled={conferindo}>{rotuloSalvar}</button>}<button type="button" onClick={() => { if (envio.current.fase === 'LIVRE' || envio.current.fase === 'AVISOS') sujo.current = false; abrir(null); }}>Cancelar</button></div>
    </form>{alertas}</section>;

  /**
   * Cartão da vaga (tela A). Uma ação de destaque, pela situação:
   *   turno a revisar → "Revisar turno"; coberta → "Avisar pelo WhatsApp" (texto sem link, o sistema não envia nem registra);
   *   convite aguardando → a mensagem pronta (com o link à mão) ou "Gerar link novo"; descoberta → "Chamar pelo WhatsApp" e, ao
   *   lado, "Escalar direto"; fora do plano dos convites ou sem a 168 → "Escalar", como antes.
   * Todo o resto fica em "Mais opções" (fechado): nada do que existia deixou de existir.
   */
  const cartaoDaVaga = (v: Vaga) => {
    const c = convites?.instalado ? convites.vagas.find(x => x.vagaId === v.id) ?? null : null;
    const noPlano = !!convites?.instalado && convites.convitesNoPlano;
    const ativa = operar && !v.encerrada;
    const pode = ativa && noPlano && !!c;
    const travado = recarregando || estado.fase !== 'LIVRE';
    const convite = c?.convite ?? null;
    const aguardando = !v.titular && !!convite;
    const link = linkPronto && convite && linkPronto.ofertaId === convite.id ? linkPronto : null;
    const texto = link && convite ? mensagemPronta({ nome: nomeNaSaudacao(convite.nome, tipoDe(convite.prestadorId)), buffet: convites?.buffet ?? '', funcao: v.funcao, inicio: v.inicio, fim: v.fim,
      prazo: convite.prazo, link: linkDoConvite(window.location.origin, link.segredo) }) : '';
    const aceite = c?.situacao === 'ACEITA' ? [...c.historico].reverse().find(h => h.estado === 'ACEITA') ?? null : null;
    const textoAviso = v.titular ? mensagemDeAviso({ nome: nomeNaSaudacao(v.titular.nome, v.titular.tipo), buffet: convites?.buffet ?? '', funcao: v.funcao, inicio: v.inicio, fim: v.fim }) : '';
    const ids = (c?.reservas ?? []).map(r => r.id);
    const mover = (i: number, d: -1 | 1) => { if (!c) return; const o = [...ids]; [o[i], o[i + d]] = [o[i + d], o[i]]; comandoRapido(v.id, { acao: 'reordenar_reservas', revisao: c.revisao, lista: c.lista, ordem: o }, 'Ordem das reservas atualizada.'); };
    const gerarLink = () => { if (convite) comandoRapido(v.id, { acao: 'gerar_link', ofertaId: convite.id }, 'Link novo gerado: o anterior deixou de valer. Copie a mensagem ou abra no WhatsApp.'); };
    const revogar = () => { if (convite) abrir({ tipo: 'revogar', vaga: v, ofertaId: convite.id }); };
    const escalar = () => abrir({ tipo: 'designar', vaga: v });
    const valor = () => abrir({ tipo: 'valor', vaga: v });
    /** Rodada 2 (P3-4): com o formulário desta vaga aberto, o destaque é o Salvar dele; o cartão não pinta outro botão. */
    const destaque = vagaDoEditor === v.id ? undefined : DESTAQUE;
    const destaqueLink = destaque ? `${styles.button} ${destaque}` : styles.button;
    const telefone = v.titular ? telefoneDe(v.titular.prestadorId, c) : null;
    const temMais = ativa || (c?.reservas.length ?? 0) > 0 || (c?.historico.length ?? 0) > 0 || v.historico.length > 0;

    const principal = !ativa ? null
      : v.revisar ? <button type="button" className={destaque} onClick={() => abrir({ tipo: 'revisar', vaga: v })} aria-label={`Revisar turno: ${v.funcao}`}>Revisar turno</button>
      : v.titular ? <>
        {/* Rodada 2 (P3-8): sem telefone no cadastro o WhatsApp abriria sem contato; o botão fica apagado, a tela diz por quê e o destaque passa para Copiar. */}
        {numeroWhatsApp(telefone) ? <a className={destaqueLink} href={linkWhatsApp(telefone, textoAviso)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
          aria-label={`Avisar pelo WhatsApp: ${v.titular.nome}`}>Avisar pelo WhatsApp</a>
          : <><button type="button" disabled aria-label={`Avisar pelo WhatsApp: ${v.titular.nome} ${MSG_SEM_TELEFONE}`}>Avisar pelo WhatsApp</button><span className={[styles.muted, styles.semTelefone].join(' ')}>{MSG_SEM_TELEFONE}</span></>}
        <button type="button" className={numeroWhatsApp(telefone) ? undefined : destaque} aria-label={`Copiar mensagem de aviso para ${v.titular.nome}`} onClick={() => copiar(textoAviso, `aviso:${v.id}`)}>{foiCopiada(textoAviso, `aviso:${v.id}`) ? 'Copiada' : 'Copiar mensagem'}</button>
        {dados.veValores && v.titular.aConfirmar && <button type="button" onClick={valor} aria-label={`Confirmar valor de ${v.titular.nome}`}>Confirmar valor</button>}
      </>
      : aguardando ? (pode && !link ? <button type="button" className={destaque} disabled={travado} onClick={gerarLink}>Gerar link novo</button>
        // Rodada 2 (P3-5): fora do plano, o aviso do topo manda escalar direto; o botão fica à vista, ao lado de revogar o convite antigo.
        : !noPlano && convite ? <><button type="button" className={destaque} onClick={escalar} aria-label={`Escalar direto: ${v.funcao}`}>Escalar direto</button>
          <button type="button" disabled={travado} onClick={revogar} aria-label={`Revogar convite de ${convite.nome}`}>Revogar convite</button></> : null)
      : pode && modoB2 ? <button type="button" onClick={escalar} aria-label={`Escalar direto: ${v.funcao}`}>Escalar direto</button>
      : pode ? <>
        <button type="button" className={destaque} onClick={() => abrir({ tipo: 'chamar', vaga: v })} aria-label={`Chamar pelo WhatsApp: ${v.funcao}`}>Chamar pelo WhatsApp</button>
        <button type="button" onClick={escalar} aria-label={`Escalar direto: ${v.funcao}`}>Escalar direto</button>
      </>
      : <button type="button" className={destaque} onClick={escalar} aria-label={`Escalar: ${v.funcao}`}>Escalar</button>;

    return <article className={styles.card} key={v.id} aria-label={`Vaga ${v.funcao}`}>
      <h3>{v.funcao}{v.encerrada ? ' (encerrada)' : ''}</h3>
      <p>{turnoTexto(v.inicio, v.fim)}{dados.veValores && v.valorCentavos != null ? ` · vaga ${reais(v.valorCentavos)}` : ''}</p>
      {v.tarefas && <p>{v.tarefas}</p>}
      {v.encerrada && <p className={styles.muted}>Motivo: {v.encerradaMotivo}</p>}
      {v.revisar && <div className={styles.warning}><p>A festa mudou: turno a revisar.</p><ul>{linhasDaMudanca(v.revisar).map(l => <li key={l}>{l}</li>)}</ul></div>}
      {v.foraDoHorario && <p className={styles.warning}>O turno passa do horário da festa.</p>}
      {/* Situação da vaga, em uma linha. */}
      {!v.encerrada && v.titular && <>
        <p><strong>Titular:</strong> {v.titular.nome}
          {dados.veValores && <> · {v.titular.aConfirmar ? 'valor a confirmar pela Gestão' : reais(v.titular.valorCentavos)}</>}</p>
        {c?.situacao === 'ACEITA' ? <p className={styles.muted}>Aceitou pelo link{aceite?.encerradaEm ? ` em ${quando(aceite.encerradaEm)}` : ''}.</p>
          : c && noPlano ? <p className={styles.muted}>{MSG_ESCALADO_DIRETO}</p> : null}
        {convite && <p className={styles.warning}>Há um convite aguardando {convite.nome} até {quando(convite.prazo)}. Se não vale mais, revogue em Mais opções.</p>}
        {c && c.reservas.length > 0 && <p className={styles.muted}>{MSG_RESERVAS_DE_VAGA_COBERTA}</p>}
      </>}
      {!v.encerrada && !v.titular && (aguardando && convite
        ? <p><strong>Aguardando {convite.nome}</strong> até {quando(convite.prazo)}{dados.veValores && convite.valorCentavos != null ? ` · ${reais(convite.valorCentavos)}` : ''}{convite.linkAbertoEm ? ' · link aberto' : ''}</p>
        : <p className={styles.warning}>{c?.termosMudaramDepoisDoAceite ? `Vaga descoberta: os termos mudaram depois do aceite.${noPlano ? ' Convide de novo.' : ''}` : (c && DESCOBERTA[c.situacao]) ?? 'Vaga descoberta.'}</p>)}
      {v.titular?.conflitos.map((k, i) => <p key={i} className={styles.warning}>Conflito: também escalado como {k.funcao} em {turnoTexto(k.inicio, k.fim)}.</p>)}
      {principal && <div className={styles.actions}>{principal}</div>}
      {ativa && v.titular && !v.revisar && <p className={[styles.muted, styles.quebra].join(' ')}>{MSG_AVISO_SEM_REGISTRO} {textoAviso}</p>}
      {semCopiar === `aviso:${v.id}` && <p className={styles.warning} role="alert">{MSG_SEM_COPIAR}</p>}
      {!modoB2 && aviso && avisoVaga === v.id && <p ref={avisoRef} className={[styles.success, styles.aVista].join(' ')} data-aviso="">{avisoComRecarga}</p>}
      {vagaDoEditor === v.id && !naLinha && editor}
      {convite && link && <div className={styles.success} ref={modoB2 ? undefined : mensagemRef}>
        <p><strong>Mensagem pronta</strong> (o sistema não envia; repetir não muda o convite nem o prazo):</p>
        <p className={styles.quebra}>{texto}</p>
        <div className={styles.actions}>
          <button type="button" onClick={() => copiar(texto, link.ofertaId, () => marcarAberta(link.ofertaId))}>{foiCopiada(texto, link.ofertaId) ? 'Copiada' : 'Copiar mensagem'}</button>
          <a className={destaqueLink} href={linkWhatsApp(convite.telefone, texto)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={() => marcarAberta(link.ofertaId)}>Abrir no WhatsApp</a>
        </div>
        {semCopiar === link.ofertaId && <p className={styles.warning} role="alert">{MSG_SEM_COPIAR}</p>}</div>}
      {pode && aguardando && !link && <p className={styles.muted}>O link só aparece logo depois de criado. Gerar link novo faz o link anterior parar de funcionar. O convite e o prazo continuam os mesmos.</p>}
      {c?.oQueFazer && <p className={styles.muted}><strong>O que fazer agora:</strong> {c.oQueFazer}</p>}

      {temMais && <details className={styles.maisOpcoes}>
        <summary aria-label={`Mais opções: ${v.funcao}`}>Mais opções</summary>
        {ativa && <div className={styles.actions}>
          {!v.revisar && <button type="button" onClick={() => abrir({ tipo: 'vaga', vaga: v })} aria-label={`Alterar vaga: ${v.funcao}`}>Alterar vaga</button>}
          {!v.revisar && v.titular && <button type="button" onClick={escalar} aria-label={`Trocar titular: ${v.funcao}`}>Trocar titular</button>}
          {!v.revisar && aguardando && noPlano && <button type="button" onClick={escalar} aria-label={`Escalar direto: ${v.funcao}`}>Escalar direto</button>}
          {v.titular && <button type="button" onClick={() => abrir({ tipo: 'remover', vaga: v })} aria-label={`Remover titular: ${v.funcao}`}>Remover titular</button>}
          {dados.veValores && v.titular && (!v.titular.aConfirmar || !!v.revisar) && <button type="button" onClick={valor} aria-label={`${v.titular.aConfirmar ? 'Confirmar valor' : 'Alterar valor'} de ${v.titular.nome}`}>{v.titular.aConfirmar ? 'Confirmar valor' : 'Alterar valor'}</button>}
          {pode && convite && (!!link || !!v.titular) && <button type="button" disabled={travado} onClick={gerarLink}>Gerar link novo</button>}
          {convite && !(aguardando && !noPlano) && <button type="button" disabled={travado} onClick={revogar} aria-label={`Revogar convite de ${convite.nome}`}>Revogar convite</button>}
          <button type="button" onClick={() => abrir({ tipo: 'encerrar', vaga: v })} aria-label={`Encerrar vaga: ${v.funcao}`}>Encerrar vaga</button>
        </div>}
        {pode && convite && (!!link || !!v.titular) && <p className={styles.muted}>Gerar link novo faz o link anterior parar de funcionar. O convite e o prazo continuam os mesmos.</p>}
        {c && (pode || c.reservas.length > 0) && <section aria-label={`Reservas de ${v.funcao}`} className={styles.row}>
          {c.reservas.length > 0 ? <p><strong>Reservas em ordem ({c.reservas.length})</strong></p> : <p><strong>Reservas:</strong> nenhuma nesta vaga.</p>}
          {!v.titular && !modoB2 && <p className={styles.muted}>Quem está na lista pode ser chamado, na ordem, se o convite for recusado ou vencer.</p>}
          {c.reservas.map((r, i) => <div key={r.id} className={styles.row}>
            <p><strong>{i + 1}. {r.nome}</strong>{r.ativo ? '' : ' · inativo'} · {ESTADO_DA_RESERVA(r, dados.veValores)}
              {dados.veValores && r.aprovada ? ` · ${reais(r.valorCentavos)} (${r.compensacaoCentavos ? `compensação ${textoCompensacao(r.compensacaoCentavos)}` : textoCompensacao(r.compensacaoCentavos)})` : ''}{r.jaConvidado ? ' · já convidada nesta vaga' : ''}</p>
            {pode && <div className={styles.actions}>
              {/* Rodada 2 (P3-10): as duas setas num grupo só, lado a lado também a 360 px. */}
              {!modoB2 && <span className={styles.setas}><button type="button" aria-label={`Subir ${r.nome}`} disabled={travado || i === 0} onClick={() => mover(i, -1)}>↑</button>
                <button type="button" aria-label={`Descer ${r.nome}`} disabled={travado || i === c.reservas.length - 1} onClick={() => mover(i, 1)}>↓</button></span>}
              {!modoB2 && dados.veValores && <button type="button" aria-label={`${r.aprovada ? 'Aprovar de novo' : 'Aprovar'} ${r.nome}`} disabled={travado} onClick={() => abrir({ tipo: 'aprovar', vaga: v, reserva: r })}>{r.aprovada ? 'Aprovar de novo' : 'Aprovar'}</button>}
              {!modoB2 && r.aprovacaoVale && !convite && !v.titular && !v.revisar && <button type="button" aria-label={`Convidar ${r.nome}`} disabled={travado} onClick={() => abrir({ tipo: 'oferta', vaga: v, reserva: r })}>Convidar</button>}
              <button type="button" aria-label={`Remover ${r.nome}`} disabled={travado || convite?.prestadorId === r.prestadorId} onClick={() => { if (window.confirm(`Remover ${r.nome} da lista de reservas?`)) comandoRapido(v.id, { acao: 'remover_reserva', revisao: c.revisao, lista: c.lista, reservaId: r.id }, 'Reserva removida.'); }}>Remover</button>
            </div>}
          </div>)}
          {pode && !modoB2 && <div className={styles.actions}><button type="button" disabled={travado} onClick={() => abrir({ tipo: 'reserva', vaga: v })} aria-label={`Adicionar reserva para ${v.funcao}`}>Adicionar reserva</button></div>}
        </section>}
        {c && c.historico.length > 0 && <details><summary>Convites desta vaga ({c.historico.length})</summary>
          {c.historico.map(h => <p key={h.id}>{quando(h.criadoEm)} · {h.nome} · {ESTADO_CONVITE[h.estado] ?? h.estado}{h.motivoFim ? ` (${h.motivoFim})` : ''}{dados.veValores && h.valorCentavos != null ? ` · ${reais(h.valorCentavos)}` : ''}</p>)}</details>}
        {v.historico.length > 0 && <details><summary>Histórico da vaga ({v.historico.length})</summary>
          {v.historico.map(h => <p key={h.designacaoId}>{h.nome}: {h.inicio.slice(0, 16).replace('T', ' ')}{h.fim ? ` até ${h.fim.slice(0, 16).replace('T', ' ')} (${h.motivoFim})` : ' (vigente)'}
            {dados.veValores && <> · {h.aConfirmar ? 'a confirmar' : reais(h.valorCentavos)}</>}</p>)}</details>}
      </details>}
    </article>;
  };

  /** B2: vagas encerradas ficam num bloco à parte; as abertas aparecem agrupadas por função. */
  const encerradas = modoB2 ? dados.vagas.filter(v => v.encerrada) : [];
  const avisoNaLinha = !!avisoVaga && linhas.some(l => l.vagas.some(v => v.id === avisoVaga));
  const travadoB2 = recarregando || estado.fase !== 'LIVRE';
  const telefoneDoProfissional = (id: string) => prestadores.find(p => p.id === id)?.telefone ?? null;
  const tipoDoProfissional = (id: string) => prestadores.find(p => p.id === id)?.tipo ?? 'PESSOA';

  /**
   * B2: um cartão por função ("Garçom · 1 de 3"). O denominador são as vagas abertas; a regra do pacote só avisa.
   * Proposta C: uma linha por pessoa, com a situação e o que há para fazer com ela; as vagas continuam em "Vagas desta função",
   * com tudo o que já existia.
   */
  const linhaDaFuncao = (l: LinhaDaFuncao<Vaga>) => {
    const { conta, falta } = contagemDaLinha(l);
    const ids = new Set(l.vagas.map(v => v.id));
    const ativa = operar && !dados.cancelada && !dados.removida;
    const aberto = form?.tipo === 'lote' && form.chave === l.chave;
    const destaqueChamar = !aberto && l.faltam > 0 && l.turnos.length > 0 ? DESTAQUE : undefined;
    /** Lista de mensagens: quem já respondeu ou venceu sai; quem ainda aguarda sem um link que valha fica, com o que fazer. */
    const acabou = new Set(l.chamadas.flatMap(c => c.convites.filter(x => x.estado !== 'ABERTA').map(x => x.ofertaId)));
    const minhasFilas = filas.filter(x => ids.has(x.vagaId)).map(f => ({ ...f, itens: f.itens.filter(i => !acabou.has(i.ofertaId)).map(i => (i.ofertaId === trocando ? { ...i, segredo: null } : i)) })).filter(f => f.itens.length > 0);
    const pendentes = semResposta(l, convites?.vagas);
    /** Convite cuja mensagem ainda não foi aberta, ou sem link que valha: a ação está na lista de mensagens, e não cabe lembrar. */
    const porMandar = new Set(minhasFilas.flatMap(f => f.itens.filter(i => !i.segredo || !abertas.includes(i.ofertaId)).map(i => i.ofertaId)));
    const reabrir = l.chamadas.flatMap(c => c.espera.filter(e => e.podeReabrir).slice(0, 1).map(e => ({ ...e, vagaId: c.vagaId, chamadaId: c.chamadaId })));
    const aRevisar = l.vagas.filter(v => v.revisar), valorAConfirmar = (v: Vaga) => dados.veValores && !!v.titular?.aConfirmar && !v.revisar;
    const temAcao = aRevisar.length > 0 || reabrir.length > 0 || minhasFilas.length > 0 || l.vagas.some(v => valorAConfirmar(v) || !!v.titular?.conflitos.length)
      || l.chamadas.some(c => c.aviso) || pendentes.length > 0 || aberto || (!!vagaDoEditor && ids.has(vagaDoEditor));
    const naEspera = new Set(l.chamadas.flatMap(c => c.espera.map(e => e.prestadorId))).size;
    const completa = l.faltam <= 0, recolhida = completa && !temAcao && !verFuncao[l.chave];
    /** Ação de uma vaga aberta pela linha da pessoa: revisar o turno ou confirmar o valor. */
    const acaoDaVaga = (v: Vaga, quem: string, comTurno = false) => { const nome = comTurno ? `${quem}, ${turnoTexto(v.inicio, v.fim)}` : quem; return <div key={v.id}>
      {comTurno && <p className={styles.muted}>{turnoTexto(v.inicio, v.fim)}</p>}
      {ativa && <div className={styles.actions}>{v.revisar
        ? <button type="button" onClick={() => abrir({ tipo: 'revisar', vaga: v, naLinha: true })} aria-label={`Revisar turno de ${nome}`}>Revisar turno</button>
        : <button type="button" onClick={() => abrir({ tipo: 'valor', vaga: v, naLinha: true })} aria-label={`Confirmar valor: ${nome}`}>Confirmar valor</button>}</div>}
      {naLinha && vagaDoEditor === v.id && editor}
    </div>; };
    const origens = origensParaCopiar(l);
    const copiarDe = origens.find(v => v.id === origemMais[l.chave]) ?? origens[0] ?? null;
    const turnos = [...new Set(l.vagas.map(v => turnoTexto(v.inicio, v.fim)))];
    const maisUma = () => {
      const v = copiarDe;
      if (!v) return;
      comandoRapido(v.id, { acao: 'mais_vagas', revisao: v.revisao, quantidade: 1 }, `Mais 1 vaga de ${l.funcao}. Agora é só chamar.`, urlEquipe);
    };
    /** Convite sem resposta na linha da pessoa: prazo, "Lembrar" e, em "Mais", "Gerar link novo". Com o link novo à mão, a mensagem pronta. */
    const semRespostaDa = (p: (typeof pendentes)[number]) => {
      const tel = p.telefone ?? telefoneDoProfissional(p.prestadorId), link = linkPronto?.ofertaId === p.ofertaId ? linkPronto : null;
      const msg = { nome: nomeNaSaudacao(p.nome, tipoDoProfissional(p.prestadorId)), buffet: convites?.buffet ?? '', funcao: l.funcao, inicio: p.inicio, fim: p.fim, prazo: p.prazo };
      const novo = link ? mensagemPronta({ ...msg, link: linkDoConvite(window.location.origin, link.segredo) }) : '';
      return <div key={p.ofertaId} className={styles.pessoaConvite}>
        <p className={styles.muted}>{turnos.length > 1 ? `${turnoTexto(p.inicio, p.fim)} · ` : ''}responder até {quando(p.prazo)} · {p.linkAbertoEm ? 'abriu o link' : 'ainda não abriu o link'}</p>
        {ativa && <>
          {trocadosFora.includes(p.ofertaId) && <p className={styles.warning}>{MSG_LINK_TROCADO_FORA}</p>}
          {!porMandar.has(p.ofertaId) && !trocadosFora.includes(p.ofertaId) && trocando !== p.ofertaId && (!link || abertas.includes(p.ofertaId)) && <div className={styles.actions}><a className={styles.button} href={linkWhatsApp(numeroWhatsApp(tel) ? tel : null, mensagemDeLembrete(msg))} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-label={`Lembrar pelo WhatsApp: ${p.nome}`}>Lembrar</a></div>}
          <details className={styles.maisDaPessoa}><summary aria-label={`Mais sobre o convite de ${p.nome}`}>Mais</summary>
            <p className={styles.muted}>Gerar link novo faz o link anterior parar de funcionar. O convite e o prazo continuam os mesmos.</p>
            <div className={styles.actions}><button type="button" disabled={travadoB2} onClick={() => comandoRapido(p.ancoraId, { acao: 'gerar_link', ofertaId: p.ofertaId }, 'Link novo gerado: o anterior deixou de valer. Copie a mensagem ou abra no WhatsApp.')} aria-label={`Gerar link novo: ${p.nome}`}>Gerar link novo</button></div>
          </details></>}
        {link && <div className={styles.success} ref={mensagemRef}>
          <p className={[styles.bolha, styles.quebra].join(' ')}>{novo}</p>
          <div className={styles.actions}>
            <a className={`${styles.button} ${DESTAQUE}`} href={linkWhatsApp(numeroWhatsApp(tel) ? tel : null, novo)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={() => marcarAberta(link.ofertaId)}>Abrir no WhatsApp</a>
            <button type="button" onClick={() => copiar(novo, link.ofertaId, () => marcarAberta(link.ofertaId))}>{foiCopiada(novo, link.ofertaId) ? 'Copiada' : 'Copiar mensagem'}</button>
          </div>
          {semCopiar === link.ofertaId && <p className={styles.warning} role="alert">{MSG_SEM_COPIAR}</p>}
        </div>}
      </div>;
    };
    return <article key={l.chave} className={[styles.card, styles.linhaFuncao].join(' ')} aria-label={`Função ${l.funcao}`}>
      <h3>{l.funcao} <span className={styles.contaFuncao}>{conta}</span></h3>
      <p>{turnos.join(' · ')} · <strong>{falta}</strong>{l.aguardando ? ` · ${l.aguardando} aguardando resposta` : ''}</p>
      {completa && !temAcao && <div className={styles.recolhidaLinha}>
        {recolhida && <p>{l.pessoas.filter(p => p.situacao === 'ok').map(p => p.nome).join(', ')}{naEspera ? ` · ${naEspera} na lista de espera` : ''}</p>}
        <button type="button" aria-expanded={!recolhida} aria-label={`${recolhida ? 'Ver detalhes' : 'Recolher'}: ${l.funcao}`} onClick={() => setVerFuncao(m => ({ ...m, [l.chave]: recolhida }))}>{recolhida ? 'Ver detalhes' : 'Recolher'}</button></div>}
      {l.avisoDaRegra && <p className={styles.muted} role="note">{l.avisoDaRegra}</p>}
      {aviso && avisoVaga && ids.has(avisoVaga) && <p ref={avisoRef} className={[styles.success, styles.aVista].join(' ')} data-aviso="">{avisoComRecarga}</p>}
      <div hidden={recolhida}>
      <ul className={styles.pessoas} aria-label={`Pessoas de ${l.funcao}`}>
        {l.pessoas.map(p => {
          const dela = l.vagas.filter(v => v.titular?.prestadorId === p.prestadorId);
          return <li key={p.prestadorId} className={CLASSE_ETIQUETA[p.situacao]}>
            <p><strong>{p.nome}</strong> · {p.texto}</p>
            {dela.flatMap(v => v.titular?.conflitos ?? []).map((k, i) => <p key={i} className={styles.warning}>Conflito: também escalado como {k.funcao} em {turnoTexto(k.inicio, k.fim)}.</p>)}
            {dela.filter(v => v.revisar || valorAConfirmar(v)).map(v => acaoDaVaga(v, p.nome, dela.length > 1))}
            {/* A etiqueta mostra só a situação mais forte: quem confirmou de manhã e espera vaga à tarde tem a espera dita aqui. */}
            {l.chamadas.filter(c => c.espera.some(e => e.prestadorId === p.prestadorId)).map((c, _, esperas) => {
              const v = l.vagas.find(x => c.vagas.includes(x.id)) ?? l.vagas.find(x => x.id === c.vagaId), turno = v ? turnoTexto(v.inicio, v.fim) : '';
              const e = reabrir.find(x => x.chamadaId === c.chamadaId && x.prestadorId === p.prestadorId);
              return <div key={c.chamadaId}>
                {(p.situacao !== 'espera' || turnos.length > 1) && <p className={styles.muted}>na lista de espera{turno && `: ${turno}`}</p>}
                {ativa && e && <div className={styles.actions}><button type="button" disabled={travadoB2} aria-label={esperas.length > 1 ? `Reabrir convite de ${e.nome}, ${turno}` : undefined}
                  onClick={() => comandoRapido(e.vagaId, { acao: 'reabrir_espera', ofertaId: e.ofertaId, prazoMinutos: 1440 }, `Convite de ${e.nome} reaberto. Copie a mensagem ou abra no WhatsApp.`)}>Reabrir convite de {e.nome}</button></div>}
              </div>; })}
            {pendentes.filter(x => x.prestadorId === p.prestadorId).map(semRespostaDa)}
          </li>;
        })}
        {l.vazios > 0 && <li className={styles.etiquetaVazia}>{l.vazios === 1 ? '1 vaga sem ninguém' : `${l.vazios} vagas sem ninguém`}</li>}
        {aRevisar.filter(v => !v.titular).map(v => <li key={v.id} className={styles.etiquetaNao}><p>Vaga com o turno a revisar: {turnoTexto(v.inicio, v.fim)}</p>{acaoDaVaga(v, l.funcao)}</li>)}
      </ul>
      {l.chamadas.filter(c => c.aviso || c.espera.length > 1).map(c => <div key={c.chamadaId} className={styles.warning}>
        {c.aviso && <p>{c.aviso}</p>}
        {c.espera.length > 1 && <p><strong>Lista de espera, em ordem:</strong> {c.espera.map(e => e.nome).join(', ')}</p>}
      </div>)}
      {ativa && <div className={styles.actions}>
        {(l.faltam > 0 || l.turnos.length > 0)
          && <button type="button" className={destaqueChamar} disabled={aberto} onClick={() => abrir({ tipo: 'lote', funcao: l.funcao, chave: l.chave })} aria-label={`Chamar pessoas: ${l.funcao}`}>Chamar pessoas</button>}
        {origens.length > 1 && <label>Turno da vaga nova<select value={copiarDe?.id ?? ''} onChange={ev => { const v = ev.target.value; setOrigemMais(m => ({ ...m, [l.chave]: v })); }}>
          {origens.map(v => <option key={v.id} value={v.id}>{turnoTexto(v.inicio, v.fim)}{v.tarefas.trim() ? ` · ${v.tarefas.trim()}` : ''}{dados.veValores && v.valorCentavos != null ? ` · ${reais(v.valorCentavos)}` : ''}</option>)}</select></label>}
        <button type="button" disabled={travadoB2 || !copiarDe} onClick={maisUma} aria-label={`Mais uma vaga de ${l.funcao}`}>+1 vaga</button>
      </div>}
      {aberto && editor}
      {minhasFilas.map(fila => {
        const comLink = fila.itens.flatMap(it => (it.segredo ? [{ ...it, link: linkDoConvite(window.location.origin, it.segredo) }] : []));
        const semLink = fila.itens.filter(it => !it.segredo && it.ofertaId !== trocando), gerando = fila.itens.find(it => it.ofertaId === trocando);
        const feitos = comLink.filter(it => abertas.includes(it.ofertaId)).length;
        // Primeiro nome repetido vai com o nome completo; se ainda repetir, só uma por pessoa (r12, P2 do Astra).
        // Com a lista inteira da chamada: quem está sem link agora continua no grupo, e "Ana" sozinha não diria de qual Ana é o link.
        const todos = filas.find(x => x.chamadaId === fila.chamadaId)?.itens ?? fila.itens;
        const doGrupo = nomesDoGrupo(todos, id => prestadores.find(x => x.id === id)?.nome);
        const nomeNoGrupo = (ofertaId: string) => doGrupo.nomes[todos.findIndex(x => x.ofertaId === ofertaId)] ?? '';
        const grupo = comLink.length > 1 && paraGrupo.includes(fila.chamadaId) && !doGrupo.ambiguo;
        const textoGrupo = mensagemDoGrupo({ buffet: convites?.buffet ?? '', funcao: fila.funcao, inicio: fila.inicio, fim: fila.fim, prazo: fila.prazo, lugares: l.chamadas.find(c => c.chamadaId === fila.chamadaId)?.livres ?? fila.lugares,
          pessoas: comLink.map(it => ({ nome: nomeNoGrupo(it.ofertaId), link: it.link })) });
        const textos = comLink.map(it => ({ it, texto: mensagemPronta({ nome: nomeNaSaudacao(it.nome, tipoDoProfissional(it.prestadorId)), buffet: convites?.buffet ?? '', funcao: fila.funcao,
          inicio: fila.inicio, fim: fila.fim, prazo: fila.prazo, link: it.link }) }));
        const todas = textos.map(x => x.texto).join('\n\n');
        return <section key={fila.chamadaId} className={styles.success} aria-label={`Mensagens para mandar: ${fila.funcao}`}>
          <p><strong>Mensagens para mandar</strong>{comLink.length > 0 && ` · ${feitos} de ${comLink.length} abertas ou copiadas`}</p>
          {gerando && <p className={styles.muted} data-gerando="">{mensagemGerandoLink(gerando.nome)}</p>}
          {semLink.length > 0 && <p className={styles.warning}>Sem link que valha: {semLink.map(it => it.nome).join(', ')}. No nome da pessoa, abra Mais e use Gerar link novo.</p>}
          <p className={styles.muted}>{MSG_NAO_ENVIA} Os links só ficam nesta tela: se fechar, use Gerar link novo.</p>
          {comLink.length > 1 && <div className={styles.tabs} role="group" aria-label="Como mandar">
            <button type="button" aria-pressed={!grupo} onClick={() => setParaGrupo(xs => xs.filter(x => x !== fila.chamadaId))}>Uma por pessoa</button>
            <button type="button" aria-pressed={grupo} disabled={doGrupo.ambiguo} onClick={() => setParaGrupo(xs => (xs.includes(fila.chamadaId) ? xs : [...xs, fila.chamadaId]))}>Uma para o grupo</button>
          </div>}
          {doGrupo.ambiguo && <p className={styles.muted} role="note">{MSG_GRUPO_NOMES_IGUAIS}</p>}
          {grupo ? <div className={styles.filaItem}>
            <p className={[styles.bolha, styles.quebra].join(' ')}>{textoGrupo}</p>
            <div className={styles.actions}>
              <a className={`${styles.button} ${DESTAQUE}`} href={linkWhatsApp(null, textoGrupo)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
                onClick={() => setAbertas(xs => [...new Set([...xs, ...comLink.map(it => it.ofertaId)])])}>Abrir no WhatsApp</a>
              <button type="button" onClick={() => copiar(textoGrupo, `grupo:${fila.chamadaId}`, () => setAbertas(xs => [...new Set([...xs, ...comLink.map(it => it.ofertaId)])]))}>{foiCopiada(textoGrupo, `grupo:${fila.chamadaId}`) ? 'Copiada' : 'Copiar mensagem'}</button>
            </div>
            {semCopiar === `grupo:${fila.chamadaId}` && <p className={styles.warning} role="alert">{MSG_SEM_COPIAR}</p>}
          </div> : textos.map(({ it, texto }) => {
            const tel = telefoneDoProfissional(it.prestadorId), feito = abertas.includes(it.ofertaId);
            return <div key={it.ofertaId} className={styles.filaItem}>
              <p><strong>{it.nome}</strong>{feito ? ' · mensagem aberta ou copiada' : ''}{numeroWhatsApp(tel) ? '' : ` · ${MSG_SEM_TELEFONE}`}</p>
              <p className={[styles.bolha, styles.quebra].join(' ')}>{texto}</p>
              <div className={styles.actions}>
                <a className={feito ? styles.button : `${styles.button} ${DESTAQUE}`} href={linkWhatsApp(numeroWhatsApp(tel) ? tel : null, texto)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
                  onClick={() => marcarAberta(it.ofertaId)} aria-label={`Abrir no WhatsApp: ${it.nome}`}>Abrir no WhatsApp</a>
                <button type="button" onClick={() => copiar(texto, it.ofertaId, () => marcarAberta(it.ofertaId))} aria-label={`Copiar mensagem de ${it.nome}`}>{foiCopiada(texto, it.ofertaId) ? 'Copiada' : 'Copiar mensagem'}</button>
              </div>
              {semCopiar === it.ofertaId && <p className={styles.warning} role="alert">{MSG_SEM_COPIAR}</p>}
            </div>;
          })}
          <div className={styles.actions}>
            {!grupo && textos.length > 1 && <button type="button" onClick={() => copiar(todas, `todas:${fila.chamadaId}`, () => setAbertas(xs => [...new Set([...xs, ...comLink.map(it => it.ofertaId)])]))}>{foiCopiada(todas, `todas:${fila.chamadaId}`) ? 'Copiadas' : 'Copiar todas'}</button>}
            <button type="button" onClick={() => { if (feitos === comLink.length || window.confirm('Fechar? Os links desta lista somem da tela; depois só com Gerar link novo.')) setFilas(xs => xs.filter(x => x.chamadaId !== fila.chamadaId)); }}>Fechar</button>
          </div>
        </section>;
      })}
      <details className={styles.maisOpcoes}>
        <summary>Vagas desta função ({l.vagas.length})</summary>
        {l.vagas.map(cartaoDaVaga)}
      </details>
      </div>
    </article>;
  };

  /** O que o leitor de tela ouve: o link novo sendo gerado (com o nome), o envio (um texto só por chamada) ou o aviso verde. */
  // Só no "Gerar link novo": ao reabrir um convite da espera, a pessoa não está na lista de mensagens e a tela diz "Enviando…".
  const gerandoLink = estado.fase === 'ENVIANDO' && estado.efetivo.corpo.acao === 'gerar_link';
  const trocandoDe = gerandoLink && trocando ? filas.flatMap(f => f.itens).find(it => it.ofertaId === trocando) : undefined;
  const anuncio = trocandoDe ? mensagemGerandoLink(trocandoDe.nome) : estado.fase === 'ENVIANDO' || encadeando ? MSG_ENVIANDO : aviso ? avisoComRecarga : null;
  return <section aria-labelledby="equipe-titulo">
    <section className={styles.card}>
      <h2 id="equipe-titulo">Equipe da festa</h2>
      {/* O leitor de tela só é avisado quando o texto entra numa área que já existia: esta fica sempre montada, vazia sem envio nem aviso.
          O "Enviando…", o "Gerando o link novo…" e o aviso verde, que nascem perto de onde a pessoa clicou, são só para a vista (sem role), para não serem lidos duas vezes. */}
      <p role="status" className={styles.soLeitor} data-anuncio="">{anuncio}</p>
      <p>Horário da festa: {diaBr(dados.horarioFesta.data)} {dados.horarioFesta.inicio ? `${dados.horarioFesta.inicio} – ${dados.horarioFesta.fim ?? '?'}` : '(horário não informado)'}</p>
      {!dados.horarioInformado && <p className={styles.muted}>{MSG_HORARIO_NAO_INFORMADO}</p>}
      {dados.cancelada && <p className={styles.warning}>Contratação cancelada: a equipe fica só para consulta.</p>}
      {dados.removida && <p className={styles.warning}>Festa removida: a equipe fica só para consulta.</p>}
      {/* Proposta C: uma frase com o que falta e, só quando existe, o que pede atenção. */}
      {resumo.total > 0 && <div role="status" aria-label="Resumo da equipe" aria-busy={recarregando || undefined}><p className={styles.fraseTopo}>{fraseDoTopo(resumo)}</p>
        {(detalhesDoTopo(resumo).length > 0 || pendenciasDoResumo(dados.pendentes).length > 0) && <ul className={styles.resumoEquipe}>
          {detalhesDoTopo(resumo).map(t => <li key={t}>{t}</li>)}
          {pendenciasDoResumo(dados.pendentes).map(t => <li key={t} className={styles.resumoAlerta}>{t}</li>)}
        </ul>}</div>}
      {resumo.total > resumo.confirmados && origemDasVagas(sug) && <p className={styles.muted} data-origem-vagas="">{origemDasVagas(sug)} <Link href="/admin/equipes/regra" target="_blank" rel="noopener" aria-label="Ver a regra de equipe por pacote em outra aba">Ver a regra</Link></p>}
      {convites?.instalado && !convites.convitesNoPlano && <p className={styles.muted} role="note">Reservas e convites com link valem nos planos Profissional e Premium com a assinatura confirmada. Por enquanto, escale direto na vaga; o histórico de convites continua visível.</p>}
      {operar && !modoB2 && <div className={styles.actions}><button type="button" onClick={() => abrir({ tipo: 'vaga' })}>Nova vaga</button></div>}
    </section>
    {criarSugestao}
    {aviso && !(modoB2 ? avisoNaLinha : avisoNoCartao) && <p ref={avisoRef} className={[styles.success, styles.aVista].join(' ')} data-aviso="">{avisoComRecarga}</p>}
    {!form && alertas}

    {form && !vagaDoEditor && (form.tipo !== 'lote' || !linhas.some(x => x.chave === form.chave)) && editor}

    {!dados.vagas.length && <section className={styles.card}><p>Nenhuma vaga criada para esta festa.</p></section>}
    {motivoNoTopo && blocoSugestao}
    {modoB2 ? <>
      {linhas.map(linhaDaFuncao)}
      {encerradas.length > 0 && <details className={styles.card}><summary>Vagas encerradas ({encerradas.length})</summary>{encerradas.map(cartaoDaVaga)}</details>}
      {operar && !dados.cancelada && !dados.removida && <div className={styles.actions}><button type="button" onClick={() => abrir({ tipo: 'vaga' })}>Acrescentar outra função</button></div>}
    </> : dados.vagas.map(cartaoDaVaga)}

    <details className={styles.card} data-mais=""><summary>Mais: {sug && !motivoNoTopo ? 'pacote, ' : ''}{dados.previsto.texto ? 'valores, ' : ''}profissionais e histórico</summary>
    {!motivoNoTopo && blocoSugestao}
    {dados.previsto.texto && <p><strong>Previsto da equipe:</strong> {dados.previsto.texto}</p>}
    <p className={styles.muted}>A equipe não cria contas a pagar nem muda a margem.</p>
    {operar && <div className={styles.actions}><button type="button" onClick={() => abrir({ tipo: 'prestador' })}>Cadastrar profissional</button></div>}
    <details className={styles.maisOpcoes}><summary>Profissionais ({prestadores.length})</summary>
      <form onSubmit={buscar} className={styles.actions}><label>Buscar por nome, função ou telefone<input value={busca} onChange={e => setBusca(e.target.value)} /></label><button type="submit">Buscar</button></form>
      {prestadores.map(p => <div className={styles.row} key={p.id}><p><strong>{p.nome}</strong> · {p.tipo === 'PESSOA' ? 'Pessoa' : 'Fornecedor'}{p.ativo ? '' : ' · inativo'}</p>
        <p>{p.funcoes.join(', ') || 'Sem função'}{p.telefone ? ` · ${p.telefone}` : ''}{dados.veValores && p.valorPadraoCentavos != null ? ` · padrão ${reais(p.valorPadraoCentavos)}` : ''}</p>
        <div className={styles.actions}>{operar && <button type="button" onClick={() => abrir({ tipo: 'prestador', prestador: p })}>Alterar</button>}
          {/* Em outra aba: sair daqui perderia o que foi digitado e os links de convite, que aparecem uma vez só. */}
          <Link className={styles.button} href={`/admin/equipes/profissionais?pessoa=${p.id}${p.ativo ? '' : '&inativos=1'}`} target="_blank" rel="noopener" aria-label={`Abrir a ficha de ${p.nome} em outra aba`} data-link-ficha="">Abrir a ficha</Link></div></div>)}
    </details>

    <details className={styles.maisOpcoes}><summary>Histórico da equipe ({dados.eventos.length})</summary>
      {dados.eventos.slice().reverse().map((e, i) => <p key={i}>{linhaDoEvento(e)}</p>)}
    </details>
    </details>
  </section>;
}
