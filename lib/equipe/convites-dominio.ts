import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Convites da equipe (M02-F2) — regras puras, sem banco.
 *
 * Termos: o que a pessoa aceita. A aprovação de uma reserva (só a Gestão) e a oferta guardam o hash destes termos; mudou
 * função, tarefas, turno, local, valor ou compensação, o hash muda e a aprovação antiga não serve mais.
 * Segredo do link: 32 bytes aleatórios em base64url (43 caracteres); no banco, só o sha256 em hex. O segredo vai no
 * fragmento (#t=), que não chega ao servidor, aos logs, ao Referer nem ao Umami.
 */

export type Termos = {
  funcao: string; tarefas: string; inicio: string; fim: string;
  estabelecimentoId: string | null; salaoId: string | null;
  valorCentavos: number | null; compensacaoCentavos: number | null;
};

export type VagaTermos = { funcao: string; tarefas: string | null; inicio: Date | string; fim: Date | string; ref_estabelecimento_id: string | null; ref_salao_id: string | null };

/**
 * Mesmo turno de verdade (B1b-2, P2 do Astra): o hash dos termos usa o horário em milissegundos, então 22:00:00 e 22:00:00.000001
 * dariam o mesmo grupo. Duas vagas são do mesmo turno se forem a mesma ou se início e fim, lidos pelo banco em microssegundos
 * (inicio_us, fim_us), forem iguais. Sem a leitura, cada vaga fica sozinha (fail-closed). Com a 182 o banco só aceita minuto cheio.
 */
export type TurnoExato = { id: string; inicio_us?: string | null; fim_us?: string | null };
export const mesmoTurnoExato = (a: TurnoExato, b: TurnoExato) => a.id === b.id
  || (a.inicio_us != null && a.fim_us != null && a.inicio_us === b.inicio_us && a.fim_us === b.fim_us);

/** Termos atuais da vaga com o valor e a compensação dados (instantes em ISO UTC: independem do fuso de quem lê). */
export function termosDaVaga(v: VagaTermos, valorCentavos: number | null, compensacaoCentavos: number | null): Termos {
  return {
    funcao: v.funcao, tarefas: v.tarefas ?? '', inicio: new Date(v.inicio).toISOString(), fim: new Date(v.fim).toISOString(),
    estabelecimentoId: v.ref_estabelecimento_id ?? null, salaoId: v.ref_salao_id ?? null,
    valorCentavos: valorCentavos ?? null, compensacaoCentavos: compensacaoCentavos ?? null,
  };
}

/** Hash estável dos termos (ordem fixa dos campos). */
export function hashTermos(t: Termos) {
  const ordem = [t.funcao, t.tarefas, t.inicio, t.fim, t.estabelecimentoId, t.salaoId, t.valorCentavos, t.compensacaoCentavos];
  return createHash('sha256').update(JSON.stringify(ordem)).digest('hex');
}

export const FORMATO_SEGREDO = /^[A-Za-z0-9_-]{43}$/;

/** Segredo novo do link: só volta na resposta de quem criou ou reemitiu; nunca é gravado nem registrado. */
export function novoSegredo() {
  const segredo = randomBytes(32).toString('base64url');
  return { segredo, hash: hashSegredo(segredo) };
}
export function hashSegredo(segredo: string) { return createHash('sha256').update(segredo, 'utf8').digest('hex'); }
export function segredoConfere(segredo: string, hashGravado: string) {
  const a = Buffer.from(hashSegredo(segredo), 'hex'), b = Buffer.from(hashGravado, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Prazo do convite: de 1 hora a 7 dias (o mesmo na tela, no servidor e na restrição da 168; decisão 4 do maestro). */
export const PRAZO_MIN_MINUTOS = 60;
export const PRAZO_MAX_MINUTOS = 7 * 24 * 60;

export type ReservaVersao = { id: string; ordem: number; aprovada_em: string | null; termos_hash: string | null; valor_centavos: number | null; compensacao_centavos: number | null;
  aprovacao_id?: string | null };

/**
 * Versão da lista de reservas ativas de uma vaga (r2, P1): o hash de id, ordem e aprovação (data, termos, valor e
 * compensação e id da aprovação, r3) de cada reserva ativa, na ordem da lista. A tela manda a versão que viu; com a vaga travada, versão
 * diferente = "a lista mudou" (reordenar, aprovar, adicionar ou remover sobre uma lista que outra pessoa já mudou).
 * Não muda a revisão da vaga: reordenar não derruba o convite aberto.
 */
export function versaoDaLista(reservas: ReservaVersao[]) {
  const linhas = reservas.map(r => [r.id, r.ordem, r.aprovada_em ?? '', r.termos_hash ?? '', r.valor_centavos ?? '', r.compensacao_centavos ?? '', r.aprovacao_id ?? ''].join('|'));
  return createHash('sha256').update(linhas.join('\n'), 'utf8').digest('hex');
}

/** Vencida quando agora >= prazo (pela hora do servidor; nada depende de rotina). */
export function vencida(prazo: Date | string, agora: Date) { return agora.getTime() >= new Date(prazo).getTime(); }

/** ESPERA (175): aceitou quando as vagas iguais da chamada já estavam preenchidas; fica na fila sem prazo. */
export type EstadoOferta = 'ABERTA' | 'ACEITA' | 'RECUSADA' | 'VENCIDA' | 'REVOGADA' | 'ESPERA';
export type SituacaoVaga = 'ENCERRADA' | 'ACEITA' | 'COBERTA' | 'AGUARDANDO' | 'RECUSADA' | 'VENCIDA' | 'DESCOBERTA';

/**
 * Situação da vaga no painel: titular por aceite = ACEITA; titular direto = COBERTA; oferta aberta no prazo = AGUARDANDO;
 * última oferta recusada ou vencida (inclusive aberta com prazo passado) = RECUSADA/VENCIDA; senão DESCOBERTA.
 */
export function situacaoDaVaga(e: { encerrada: boolean; titular: boolean; titularPorAceite: boolean; ultima: { estado: EstadoOferta; prazo: Date | string; vencida?: boolean } | null }, agora: Date): SituacaoVaga {
  if (e.encerrada) return 'ENCERRADA';
  if (e.titular) return e.titularPorAceite ? 'ACEITA' : 'COBERTA';
  const u = e.ultima;
  if (!u) return 'DESCOBERTA';
  // vencida dada: comparada no banco em microssegundos por quem chama (painel, B1b-3); sem ela, a conta em milissegundos.
  if (u.estado === 'ABERTA') return (u.vencida ?? vencida(u.prazo, agora)) ? 'VENCIDA' : 'AGUARDANDO';
  if (u.estado === 'RECUSADA') return 'RECUSADA';
  if (u.estado === 'VENCIDA') return 'VENCIDA';
  return 'DESCOBERTA';
}

export type ReservaResumo = { id: string; prestadorId: string; ordem: number; aprovada: boolean; termosValem: boolean; ativo: boolean };

/**
 * Próxima reserva elegível depois de recusa ou vencimento: a primeira na ordem, aprovada para os termos atuais, com cadastro
 * ativo e que ainda não teve oferta nesta vaga (quem recusou ou deixou vencer não volta sozinho). Só indica: nada é automático.
 */
export function proximaReserva(reservas: ReservaResumo[], jaOfertados: Set<string>) {
  return [...reservas].sort((a, b) => a.ordem - b.ordem).find(r => r.aprovada && r.termosValem && r.ativo && !jaOfertados.has(r.prestadorId)) ?? null;
}

/** Ordem nova: exatamente as mesmas reservas ativas, sem repetição. */
export function ordemValida(atuais: string[], nova: string[]) {
  return nova.length === atuais.length && new Set(nova).size === nova.length && nova.every(id => atuais.includes(id));
}

// Mensagem pronta e links (sem node:crypto, usados também na tela): lib/equipe/convites-mensagem.ts.
export { linkDoConvite, linkWhatsApp, mensagemPronta, textoCompensacao, textoValor, type DadosMensagem } from './convites-mensagem.ts';

/**
 * Conflito como a tela viu (M02-F2 r5, P2 do Astra): a designação E o intervalo dela. A confirmação ao convidar e o aceite
 * comparam este texto: a mesma escala em outro horário é outro conflito. Instantes em ISO UTC (precisão de milissegundo,
 * a mesma do turno gravado pela F1, que só aceita minutos).
 */
/**
 * Extremo do token em ISO: com o instante em microssegundos do banco (inicio_us/fim_us), o extremo leva sempre os seis dígitos
 * (B1b-3 r1, P2 do Astra: sem a 182, mudar a escala em um microssegundo muda o token). Token com três dígitos é da versão
 * anterior (tokenLegado): o aceite só o honra se a vaga do conflito não foi editada depois do convite (r2, P2 do Astra).
 */
const extremoDoToken = (d: Date | string, us?: string) => {
  if (us === undefined) return new Date(d).toISOString();
  const n = BigInt(us), resto = ((n % 1000n) + 1000n) % 1000n;
  const iso = new Date(Number((n - resto) / 1000n)).toISOString();
  return iso.slice(0, -1) + String(resto).padStart(3, '0') + 'Z';
};
export const tokenConflito = (c: { designacao_id: string; inicio: Date | string; fim: Date | string; inicio_us?: string; fim_us?: string }) =>
  `${c.designacao_id}|${extremoDoToken(c.inicio, c.inicio_us)}|${extremoDoToken(c.fim, c.fim_us)}`;
/** Token como a versão anterior gravava: instantes truncados no milissegundo. */
export const tokenLegado = (c: { designacao_id: string; inicio: Date | string; fim: Date | string }) =>
  `${c.designacao_id}|${new Date(c.inicio).toISOString()}|${new Date(c.fim).toISOString()}`;
export const TOKEN_CONFLITO_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}(?:\d{3})?Z\|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}(?:\d{3})?Z$/;

/**
 * O que fazer agora em cada vaga (texto curto para a tela).
 * Usabilidade (20/12): a frase fala com quem lê. Tela A (21/12): a frase aponta para o botão de destaque do cartão, "Chamar
 * pelo WhatsApp", que junta reserva, aprovação do valor e convite. A Gestão confirma o valor ali; quem opera sem ver valores
 * indica a pessoa e pede a aprovação à Gestão; quem só consulta não recebe ordem de tocar em botão. O prazo do convite e a
 * pendência de aprovação continuam ditos. A frase não repete a situação ("Vaga descoberta", "Convite recusado"): o cartão já a
 * mostra na linha de cima.
 * Rodada 2 (P2-1 da Fable): com convite aguardando, a frase vale com e sem o link à mão (não manda enviar uma mensagem que
 * pode não estar na tela nem aponta "Gerar link novo" para Mais opções, onde ele não está quando é o destaque).
 */
export function oQueFazer(sit: SituacaoVaga, e: { noPlano: boolean; gestao: boolean; opera: boolean; pendente: boolean; reconvidar?: boolean; chamada?: boolean; proxima: string | null; aprovadas: number; reservas: number; prazo: string | null }) {
  if (sit === 'ENCERRADA' || sit === 'ACEITA' || sit === 'COBERTA') return null;
  // Fora do plano, só o aviso do topo da equipe (P3 da r1): nada repetido em cada vaga.
  if (!e.noPlano) return null;
  if (e.pendente) return 'A festa foi remarcada ou mudou de unidade: revise o turno antes de convidar.';
  // Tela B r5 (P2 do Astra): com convite da chamada aberto nesta vaga, o convite individual não sai; a orientação é acompanhar.
  if (e.chamada) return 'Chamada em andamento: acompanhe as respostas na chamada desta função.';
  const chamar = 'Toque em Chamar pelo WhatsApp.';
  // r4 (P1 do Astra): o aceite deixou de valer com a mudança dos termos.
  if (e.reconvidar) return `Os termos mudaram depois do aceite: convide de novo. ${e.proxima ? `Próxima reserva: ${e.proxima}.${e.opera ? ' ' + chamar : ''}` : !e.opera ? 'Nenhuma reserva está aprovada para os termos atuais.' : e.gestao ? `${chamar} Você confirma o valor de novo.` : 'Peça à Gestão para aprovar de novo o valor de uma reserva.'}`;
  if (sit === 'AGUARDANDO') return `Aguardando resposta até ${e.prazo}.${e.opera ? ' Se a mensagem ainda não foi enviada, mande pelo WhatsApp. Para revogar o convite, abra Mais opções.' : ''}`;
  if (e.proxima) return `Próxima reserva: ${e.proxima}.${e.opera ? ' ' + chamar : ''}`;
  if (e.aprovadas) return `Não há outra reserva aprovada para estes termos${!e.opera ? '' : e.gestao ? ': toque em Chamar pelo WhatsApp para chamar outra pessoa' : ': peça à Gestão para aprovar o valor de outra reserva'}.`;
  if (e.reservas) return `${!e.opera ? 'Há reserva aguardando a aprovação do valor.' : e.gestao ? 'Há reserva aguardando a sua aprovação do valor: toque em Chamar pelo WhatsApp e confirme o valor.' : 'Peça à Gestão para aprovar o valor de uma reserva; depois, toque em Chamar pelo WhatsApp.'}`;
  if (!e.opera) return `Ninguém foi chamado ainda.`;
  // Rodada 2: para a Gestão a frase só repetiria o botão de destaque do cartão; sem informação nova, a linha não aparece.
  return e.gestao ? null : 'Toque em Chamar pelo WhatsApp para indicar alguém: a Gestão aprova o valor antes do convite.';
}
