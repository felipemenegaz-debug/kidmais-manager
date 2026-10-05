import type { ConfiguracaoAtendimento } from '../core.ts';
import type { Finalidade } from '../prontas.ts';
import { comPendente, jaEnviado, mesclarContexto, registrarEnviado } from './contexto.ts';
import { clausulasDoTema } from './contrato-modelo.ts';
import { dataCitadaInvalida, pedeIntencao, semAcento } from './entendimento.ts';
import { NOME_MOTIVO, type EscopoAgendaConsultado, type Anexo, type CampoPendente, type Catalogos, type ContextoWallE, type Entendimento, type Fonte, type Intencao, type MotivoPassagem, type Passagem, type ResultadoWallE, type Saida, type TipoIntencao } from './tipos.ts';

/**
 * Resolver: cada intenção é respondida só com FONTES OFICIAIS lidas na hora (porta `FontesWallE`), em texto montado
 * aqui (nenhum fato vem do modelo). Decide, pelo mais restritivo: responder, perguntar só o que falta, ou passar para a
 * equipe — e, antes de passar, responde as partes que dá para responder com dado confirmado.
 */
export type ProntaAutorizada = {
  id: string; versao: number; titulo: string; tipo: 'TEXTO' | 'LINK' | 'IMAGEM' | 'VIDEO' | 'DOCUMENTO'; texto: string; link: string | null;
  midiaUrl: string | null; arquivoId: string | null; arquivoNome: string | null; finalidade: Finalidade; pacoteCodigo: string | null; unidadeId: string | null;
};
export type PacoteResumo = { id: string; codigo: string; nome: string; descricao: string | null; duracaoMinutos: number | null; convidadosMinimos: number | null; convidadosMaximos: number | null };
export type PeriodoAgenda = { codigo: string; nome: string; inicio: string; fim: string; disponivel: boolean };
export type Composicao = { categorias: { nome: string; escolhasMin: number; escolhasMax: number; itens: string[] }[]; inclusos: { nome: string; categoria: string }[]; extras: { nome: string; categoria: string }[] };
export type PrecoCalculado =
  | { valor: number; convidadosFaturados: number; minimoAplicado: boolean; desconto: { percentual: number; titulo: string | null } | null; tabela: { id: string; codigo: string; nome: string } }
  | { erro: 'ACIMA_CAPACIDADE' | 'INDISPONIVEL' | 'SOB_CONSULTA' | 'FALHA'; maximo?: number | null };
export interface FontesWallE {
  prontasAutorizadas(finalidade: Finalidade): Promise<ProntaAutorizada[]>;
  pacotes(): Promise<PacoteResumo[]>;
  composicao(pacoteCodigo: string): Promise<Composicao | null>;
  preco(pacoteCodigo: string, data: string, turno: string, convidados: number): Promise<PrecoCalculado>;
  /** Períodos do dia e o escopo REAL consultado (a unidade pedida pode não ter agenda própria). */
  disponibilidade(data: string, unidade: string | null): Promise<{ periodos: PeriodoAgenda[]; escopo: EscopoAgendaConsultado }>;
  /** Datas próximas com período livre, no MESMO escopo da consulta principal. */
  alternativas(data: string, unidade: string | null, turno: string | null, quantas: number): Promise<{ data: string; periodos: PeriodoAgenda[] }[]>;
  linkContratoProprio(): Promise<string | null>;
}

// ---------------------------------------------------------------- formatação (pt-BR)
const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
export const dataBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
export const diaSemana = (iso: string) => DIAS[new Date(`${iso}T12:00:00Z`).getUTCDay()];
const hora = (h: string) => { const [hh, mm] = h.split(':'); return mm && mm !== '00' ? `${Number(hh)}h${mm}` : `${Number(hh)}h`; };
export const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const lista = (itens: string[]) => (itens.length <= 1 ? itens.join('') : `${itens.slice(0, -1).join(', ')} e ${itens.at(-1)}`);
const turnoTexto = (catalogos: Catalogos, codigo: string | null | undefined) => { const t = catalogos.turnos.find((x) => x.codigo === codigo); return t ? `${t.nome} (${hora(t.inicio)} às ${hora(t.fim)})` : null; };
const nomePacote = (catalogos: Catalogos, codigo: string | null | undefined) => catalogos.pacotes.find((p) => p.codigo === codigo)?.nome ?? null;
const nomeUnidade = (catalogos: Catalogos, id: string | null | undefined) => catalogos.unidades.find((u) => u.id === id)?.nome ?? null;
const PERGUNTA: Record<CampoPendente, (c: Catalogos) => string> = {
  data: () => 'a data da festa (dia, mês e ano)',
  turno: (c) => `o período (${lista(c.turnos.map((t) => `${t.nome.toLowerCase()}, ${hora(t.inicio)} às ${hora(t.fim)}`))})`,
  convidados: () => 'quantos convidados',
  pacote: (c) => `qual pacote (${lista(c.pacotes.map((p) => p.nome))})`,
  unidade: (c) => `qual unidade (${lista(c.unidades.map((u) => u.nome))})`,
  tema: () => 'o tema da festa',
};

type Estado = {
  ctx: ContextoWallE; paragrafos: { texto: string; fontes: Fonte[] }[]; anexos: Anexo[]; perguntas: { campo: CampoPendente; para: TipoIntencao; opcional?: boolean }[];
  encaminhar: MotivoPassagem[]; agora: string; texto: string; entendimento: Entendimento; catalogos: Catalogos; config: ConfiguracaoAtendimento; fontes: FontesWallE;
};
const dizer = (e: Estado, texto: string, fontes: Fonte[] = []) => { e.paragrafos.push({ texto, fontes }); };
/** `opcional`: convite depois de uma resposta completa ("se quiser, me conte o tema"), não um dado que falta. */
const perguntar = (e: Estado, campo: CampoPendente, para: TipoIntencao, opcional = false) => { if (!e.perguntas.some((p) => p.campo === campo)) e.perguntas.push({ campo, para, ...(opcional ? { opcional } : {}) }); };
const passar = (e: Estado, motivo: MotivoPassagem) => { if (!e.encaminhar.includes(motivo)) e.encaminhar.push(motivo); };

/** Materiais autorizados: filtra por unidade/pacote; ambiguidade de unidade sem unidade escolhida ⇒ pergunta. */
async function materiais(e: Estado, finalidade: Finalidade, para: TipoIntencao) {
  let itens = await e.fontes.prontasAutorizadas(finalidade);
  const unidades = [...new Set(itens.map((p) => p.unidadeId).filter((u): u is string => !!u))];
  if (unidades.length > 1) {
    if (!e.ctx.unidade) { perguntar(e, 'unidade', para); return { itens: [], faltaUnidade: true }; }
    itens = itens.filter((p) => !p.unidadeId || p.unidadeId === e.ctx.unidade);
  } else if (e.ctx.unidade) itens = itens.filter((p) => !p.unidadeId || p.unidadeId === e.ctx.unidade);
  // Material de pacote: só dos pacotes citados agora (ou o escolhido antes); sem pacote, os gerais (ou todos, se só há de pacote).
  const alvo = e.entendimento.entidades.pacotes.length ? e.entendimento.entidades.pacotes : e.ctx.pacote ? [e.ctx.pacote] : [];
  if (itens.some((p) => p.pacoteCodigo)) itens = alvo.length ? itens.filter((p) => !p.pacoteCodigo || alvo.includes(p.pacoteCodigo)) : itens.some((p) => !p.pacoteCodigo) ? itens.filter((p) => !p.pacoteCodigo) : itens;
  return { itens, faltaUnidade: false };
}
/** Envia (ou cita, se já enviado nesta versão) um material autorizado. Texto/link vai no corpo; anexo vai à parte. */
function usarMaterial(e: Estado, p: ProntaAutorizada) {
  const fonte: Fonte = { tipo: 'PRONTA', id: p.id, versao: p.versao, finalidade: p.finalidade };
  // Retomada de uma pendência (o cliente só respondeu o que faltava): material já enviado não é repetido.
  const pedidoAgora = p.finalidade !== 'GERAL' && pedeIntencao(e.texto, p.finalidade);
  if (!pedidoAgora && !e.entendimento.reenviar && jaEnviado(e.ctx, p.id, p.versao)) return false;
  if (p.tipo === 'TEXTO' || p.tipo === 'LINK') { dizer(e, p.link ? `${p.texto}\n${p.link}` : p.texto, [fonte]); e.ctx = registrarEnviado(e.ctx, { prontaId: p.id, versao: p.versao, finalidade: p.finalidade }, e.agora); return true; }
  if (jaEnviado(e.ctx, p.id, p.versao) && !e.entendimento.reenviar) { dizer(e, `O material “${p.titulo}” já está aqui na conversa, logo acima.`, [fonte]); return false; }
  if (e.anexos.some((a) => a.prontaId === p.id)) return false;
  e.anexos.push({ prontaId: p.id, versao: p.versao, finalidade: p.finalidade, tipo: p.tipo, titulo: p.titulo, legenda: p.texto.trim() || null, midiaUrl: p.midiaUrl, arquivoId: p.arquivoId, nome: p.arquivoNome });
  e.ctx = registrarEnviado(e.ctx, { prontaId: p.id, versao: p.versao, finalidade: p.finalidade }, e.agora);
  return true;
}

// ---------------------------------------------------------------- intenções
/** "Quero o valor fechado, não a tabela": calcula se der; senão pergunta o que falta, sem mandar a tabela. */
const VALOR_EXATO = /\b(valor (fechado|exato|certinho|final)|preco (fechado|exato|final)|exatamente|nao quero (a )?tabela|sem tabela)\b/;
/** Convidados acima do pacote citado: diz o limite do cadastro e quais pacotes comportam (exceção é com a equipe). */
async function capacidade(e: Estado) {
  const codigo = e.entendimento.entidades.pacotes.length === 1 ? e.entendimento.entidades.pacotes[0] : e.ctx.pacote;
  const n = e.ctx.convidados;
  if (!codigo || !n) return;
  const todos = await e.fontes.pacotes();
  const p = todos.find((x) => x.codigo === codigo);
  if (!p?.convidadosMaximos || n <= p.convidadosMaximos) return;
  const cabem = todos.filter((x) => (!x.convidadosMaximos || x.convidadosMaximos >= n) && (!x.convidadosMinimos || x.convidadosMinimos <= n));
  dizer(e, `O ${p.nome} atende até ${p.convidadosMaximos} convidados${cabem.length ? `; para ${n}, ${lista(cabem.map((x) => `o ${x.nome}`))} ${cabem.length > 1 ? 'comportam' : 'comporta'}` : ''}.`,
    [p, ...cabem].map((x) => ({ tipo: 'PACOTE', codigo: x.codigo, id: x.id } as Fonte)));
}
async function precos(e: Estado) {
  if (VALOR_EXATO.test(semAcento(e.texto))) { await precoCalculado(e, true, undefined, 'PRECOS'); return; }
  const { itens, faltaUnidade } = await materiais(e, 'PRECOS', 'PRECOS');
  if (faltaUnidade) return;
  if (!itens.length) { dizer(e, 'Ainda não tenho a tabela de preços cadastrada para enviar por aqui.'); passar(e, 'INFORMACAO_INDISPONIVEL'); return; }
  const novos = itens.filter((p) => p.tipo === 'DOCUMENTO' || p.tipo === 'IMAGEM').slice(0, 2);
  const candidatos = novos.length ? novos : itens.slice(0, 1);
  // Pergunta de valor com tudo conhecido ("quanto fica o Completa dia 21 à noite?"): responde o cálculo sem repetir a
  // tabela já enviada. Pedido de reenvio: só a tabela, sem refazer o cálculo.
  const podeCalcular = !!(e.ctx.data && (e.ctx.turno || !e.catalogos.turnos.length) && e.ctx.convidados && e.ctx.pacote);
  const jaTem = candidatos.every((p) => jaEnviado(e.ctx, p.id, p.versao));
  if (!(podeCalcular && jaTem && !e.entendimento.reenviar) && candidatos.map((p) => usarMaterial(e, p)).some(Boolean)) dizer(e, 'Segue a nossa tabela de preços.');
  if (!podeCalcular) await capacidade(e);
  if (!e.entendimento.reenviar) await precoCalculado(e, false);
}
/** Valor calculado pelo sistema (tabela vigente) quando data, período, convidados e pacote já são conhecidos. */
async function precoCalculado(e: Estado, perguntarFaltantes: boolean, pacotes?: string[], para: TipoIntencao = 'PACOTES', opcional = false) {
  const alvo = pacotes?.length ? pacotes : e.ctx.pacote ? [e.ctx.pacote] : [];
  const faltam: CampoPendente[] = [];
  if (!e.ctx.data) faltam.push('data');
  if (!e.ctx.turno && e.catalogos.turnos.length) faltam.push('turno');
  if (!e.ctx.convidados) faltam.push('convidados');
  if (!alvo.length) faltam.push('pacote');
  if (faltam.length) { if (perguntarFaltantes) { dizer(e, 'Os valores dependem do pacote, da data, do período e do número de convidados.'); for (const f of faltam) perguntar(e, f, para, opcional); } return; }
  const fila = [...alvo];
  let sugeriu = false;
  for (let k = 0; k < fila.length && k < 4; k++) {
    const codigo = fila[k];
    const r = await e.fontes.preco(codigo, e.ctx.data!, e.ctx.turno!, e.ctx.convidados!);
    const nome = nomePacote(e.catalogos, codigo) ?? codigo;
    if ('erro' in r) {
      if (r.erro === 'ACIMA_CAPACIDADE') {
        // Acima do pacote: o limite do cadastro e, pela mesma tabela, o valor do pacote que comporta (uma sugestão).
        const n = e.ctx.convidados!;
        const cabem = sugeriu ? [] : (await e.fontes.pacotes()).filter((x) => !fila.includes(x.codigo) && (!x.convidadosMaximos || x.convidadosMaximos >= n) && (!x.convidadosMinimos || x.convidadosMinimos <= n)).slice(0, 1);
        sugeriu = true;
        dizer(e, `O ${nome} comporta até ${r.maximo} convidados; para ${n}, ${cabem.length ? `o ${cabem[0].nome} comporta` : 'veja os pacotes maiores'}.`, [{ tipo: 'PACOTE', codigo, id: codigo }]);
        fila.push(...cabem.map((x) => x.codigo));
      }
      else if (r.erro === 'INDISPONIVEL') dizer(e, `O ${nome} não é oferecido nesse dia e período.`, [{ tipo: 'PACOTE', codigo, id: codigo }]);
      else { dizer(e, r.erro === 'SOB_CONSULTA' ? `O ${nome} nessa data e período é sob consulta: a equipe confirma o valor.` : `Não consegui calcular o valor do ${nome} para essa data e período pelo sistema.`); passar(e, r.erro === 'SOB_CONSULTA' ? 'NEGOCIACAO' : 'INFORMACAO_INDISPONIVEL'); }
      continue;
    }
    dizer(e, `${nome} em ${dataBr(e.ctx.data!)}${turnoTexto(e.catalogos, e.ctx.turno) ? `, ${turnoTexto(e.catalogos, e.ctx.turno)!.toLowerCase()}` : ""}, ${e.ctx.convidados} convidados: ${moeda(r.valor)}${r.minimoAplicado ? ` (o pacote cobra no mínimo ${r.convidadosFaturados} convidados)` : ''}${r.desconto ? ` com o desconto “${r.desconto.titulo ?? `${r.desconto.percentual}%`}” já aplicado` : ''}, pela tabela “${r.tabela.nome}”. Valor de tabela, calculado agora; condições finais na contratação.`,
      [{ tipo: 'TABELA_PRECO', id: r.tabela.id, codigo: r.tabela.codigo }, { tipo: 'PACOTE', codigo, id: codigo }]);
  }
}
async function localizacao(e: Estado) {
  const { itens, faltaUnidade } = await materiais(e, 'LOCALIZACAO', 'LOCALIZACAO');
  if (faltaUnidade) return;
  if (!itens.length) { dizer(e, 'Ainda não tenho o endereço cadastrado para enviar por aqui.'); passar(e, 'INFORMACAO_INDISPONIVEL'); return; }
  for (const p of itens.slice(0, 2)) usarMaterial(e, p);
}
async function disponibilidade(e: Estado, para: TipoIntencao = 'DISPONIBILIDADE') {
  if (!e.ctx.data) { perguntar(e, 'data', para); return null; }
  if ((e.catalogos.unidadesAgenda ?? []).length > 1 && !e.ctx.unidade) { perguntar(e, 'unidade', para); return null; }
  let periodos: PeriodoAgenda[], escopo: EscopoAgendaConsultado;
  const consultadoEm = new Date().toISOString();
  try { ({ periodos, escopo } = await e.fontes.disponibilidade(e.ctx.data, e.ctx.unidade ?? null)); }
  catch { dizer(e, 'Não consegui consultar a agenda agora.'); passar(e, 'FALHA'); return null; }
  // A resposta diz o escopo que FOI consultado: "na unidade X" só quando a agenda é da própria unidade. Unidade pedida
  // sem agenda própria: a consulta é da empresa (todas as unidades) e a resposta diz isso, sem atribuir à unidade.
  const unidadeConsultada = escopo.tipo === 'UNIDADE' ? escopo.unidadeId : null;
  const fonte: Fonte = { tipo: 'AGENDA', data: e.ctx.data, escopo: escopo.tipo, unidade: unidadeConsultada, consultadoEm };
  const nomeConsultada = unidadeConsultada ? nomeUnidade(e.catalogos, unidadeConsultada) ?? 'escolhida' : null;
  const dia = `${dataBr(e.ctx.data)} (${diaSemana(e.ctx.data)})${nomeConsultada ? `, na unidade ${nomeConsultada}` : ''}`;
  if (e.ctx.unidade && unidadeConsultada !== e.ctx.unidade) dizer(e, `A agenda ainda não é separada por unidade: a consulta abaixo vale para ${escopo.tipo === 'EMPRESA' ? 'todas as unidades da empresa' : 'a agenda geral'}, não só para a unidade ${nomeUnidade(e.catalogos, e.ctx.unidade) ?? 'escolhida'}.`, [fonte]);
  const doTurno = e.ctx.turno ? periodos.find((p) => p.codigo === e.ctx.turno) : null;
  const livres = periodos.filter((p) => p.disponivel);
  let disponivel: boolean, mesmoDia = false;
  if (doTurno) {
    disponivel = doTurno.disponivel;
    dizer(e, disponivel ? `Consultei a agenda agora: ${dia}, ${doTurno.nome.toLowerCase()} (${hora(doTurno.inicio)} às ${hora(doTurno.fim)}), está disponível.` : `Consultei a agenda agora: ${dia}, ${doTurno.nome.toLowerCase()} (${hora(doTurno.inicio)} às ${hora(doTurno.fim)}), já está ocupado.`, [fonte]);
    // Mesmo dia, outro período livre: a alternativa mais próxima é no próprio dia (sem procurar outras datas).
    const outros = livres.filter((p) => p.codigo !== doTurno.codigo);
    if (!disponivel && outros.length) { mesmoDia = true; dizer(e, `No mesmo dia, ${lista(outros.map((p) => `${p.nome.toLowerCase()} (${hora(p.inicio)} às ${hora(p.fim)})`))} ${outros.length > 1 ? 'estão livres' : 'está livre'}.`, [fonte]); }
  } else if (!periodos.length) {
    disponivel = false; dizer(e, `Consultei a agenda agora: não há horários de festa em ${dia}.`, [fonte]);
  } else {
    disponivel = livres.length > 0;
    dizer(e, livres.length ? `Consultei a agenda agora: em ${dia}, temos ${lista(livres.map((p) => `${p.nome.toLowerCase()} (${hora(p.inicio)} às ${hora(p.fim)})`))} disponível.` : `Consultei a agenda agora: ${dia} está sem horários livres.`, [fonte]);
    if (livres.length > 1 && !e.ctx.turno && para === 'CONTRATAR') perguntar(e, 'turno', para);
  }
  if (!disponivel && !mesmoDia) {
    try {
      const alt = await e.fontes.alternativas(e.ctx.data, e.ctx.unidade ?? null, e.ctx.turno ?? null, 3);
      if (alt.length) dizer(e, `Datas próximas com horário livre: ${lista(alt.map((a) => `${dataBr(a.data)} (${diaSemana(a.data)}, ${lista(a.periodos.map((p) => p.nome.toLowerCase()))})`))}.`, alt.map((a) => ({ tipo: 'AGENDA', data: a.data, escopo: escopo.tipo, unidade: unidadeConsultada, consultadoEm } as Fonte)));
    } catch { /* alternativas são opcionais: a resposta principal já foi dada */ }
  }
  dizer(e, 'A data só fica reservada com a contratação.');
  return disponivel;
}
async function pacotes(e: Estado) {
  const todos = await e.fontes.pacotes();
  if (!todos.length) { dizer(e, 'Ainda não tenho os pacotes cadastrados para explicar por aqui.'); passar(e, 'INFORMACAO_INDISPONIVEL'); return; }
  const citados = e.entendimento.entidades.pacotes;
  const escolhidos = (citados.length ? todos.filter((p) => citados.includes(p.codigo)) : todos).slice(0, 4);
  const linhas: string[] = [];
  const fontes: Fonte[] = [];
  for (const p of escolhidos) {
    const comp = await e.fontes.composicao(p.codigo);
    const partes = [
      p.convidadosMaximos ? (p.convidadosMinimos ? `de ${p.convidadosMinimos} a ${p.convidadosMaximos} convidados` : `até ${p.convidadosMaximos} convidados`) : null,
      p.duracaoMinutos ? `${p.duracaoMinutos % 60 === 0 ? `${p.duracaoMinutos / 60} horas` : `${p.duracaoMinutos} minutos`} de festa` : null,
      comp?.categorias.length ? `buffet com ${lista(comp.categorias.map((c) => c.nome.toLowerCase()))}` : null,
      comp?.inclusos.length ? `inclui ${lista(comp.inclusos.slice(0, 5).map((i) => i.nome))}` : null,
    ].filter(Boolean);
    linhas.push(`• ${p.nome}: ${partes.join('; ')}.${p.descricao ? ` ${p.descricao}` : ''}`);
    fontes.push({ tipo: 'PACOTE', codigo: p.codigo, id: p.id });
  }
  dizer(e, `${escolhidos.length > 1 ? 'Nossos pacotes' : 'O pacote'}:\n${linhas.join('\n')}`, fontes);
  const pedePreco = e.entendimento.intencoes.some((i) => i.tipo === 'PRECOS');
  // A comparação já respondeu: o valor exato é convite ("se quiser, me conte a data..."), não uma pergunta que falta.
  await precoCalculado(e, !pedePreco && escolhidos.length <= 2, escolhidos.length <= 2 ? escolhidos.map((p) => p.codigo) : undefined, 'PACOTES', true);
}
async function cardapio(e: Estado) {
  if (e.entendimento.alergia) return; // tratado à parte: a equipe confirma
  const alvo = e.entendimento.entidades.pacotes.length ? e.entendimento.entidades.pacotes.slice(0, 2) : e.ctx.pacote ? [e.ctx.pacote] : e.catalogos.pacotes.length === 1 ? [e.catalogos.pacotes[0].codigo] : [];
  const { itens } = await materiais(e, 'CARDAPIO', 'CARDAPIO');
  if (!alvo.length) {
    itens.filter((p) => !p.pacoteCodigo).slice(0, 2).forEach((p) => usarMaterial(e, p));
    perguntar(e, 'pacote', 'CARDAPIO');
    return;
  }
  for (const pacote of alvo) {
    const comp = await e.fontes.composicao(pacote);
    const nome = nomePacote(e.catalogos, pacote) ?? pacote;
    if (!comp || !comp.categorias.length) { dizer(e, `Ainda não tenho o buffet do ${nome} cadastrado para detalhar por aqui.`); continue; }
    const escolha = (c: Composicao['categorias'][number]) => (c.escolhasMin && c.escolhasMin !== c.escolhasMax ? ` (escolha de ${c.escolhasMin} a ${c.escolhasMax})` : ` (escolha até ${c.escolhasMax})`);
    const opcoes = (c: Composicao['categorias'][number]) => (!c.itens.length ? '' : `: ${c.itens.length > 8 ? `${c.itens.slice(0, 8).join(', ')} e mais ${c.itens.length - 8}` : c.itens.join(', ')}`);
    dizer(e, `Buffet do ${nome}:\n${comp.categorias.map((c) => `• ${c.nome}${escolha(c)}${opcoes(c)}`).join('\n')}`, [{ tipo: 'CATALOGO_BUFFET', pacote }]);
  }
  itens.filter((p) => !p.pacoteCodigo || alvo.includes(p.pacoteCodigo)).slice(0, 2).forEach((p) => usarMaterial(e, p));
}
async function decoracao(e: Estado) {
  const { itens } = await materiais(e, 'DECORACAO', 'DECORACAO');
  const textos = itens.filter((p) => p.tipo === 'TEXTO' || p.tipo === 'LINK');
  if (textos.length) textos.slice(0, 1).forEach((p) => usarMaterial(e, p));
  const pacote = e.entendimento.entidades.pacotes[0] ?? e.ctx.pacote ?? null;
  if (pacote) {
    const comp = await e.fontes.composicao(pacote);
    const inclusos = comp?.inclusos.filter((i) => semAcento(i.categoria).includes('decor')) ?? [];
    const extras = comp?.extras.filter((i) => semAcento(i.categoria).includes('decor')) ?? [];
    const nome = nomePacote(e.catalogos, pacote) ?? pacote;
    if (inclusos.length) dizer(e, `No ${nome}, a decoração inclui ${lista(inclusos.map((i) => i.nome))}.`, [{ tipo: 'PACOTE', codigo: pacote, id: pacote }]);
    if (extras.length) dizer(e, `${lista(extras.slice(0, 5).map((i) => i.nome))} ${extras.length === 1 ? 'é adicional' : 'são adicionais'}, com custo à parte.`, [{ tipo: 'PACOTE', codigo: pacote, id: pacote }]);
  }
  itens.filter((p) => p.tipo === 'IMAGEM' || p.tipo === 'VIDEO' || p.tipo === 'DOCUMENTO').slice(0, 1).forEach((p) => usarMaterial(e, p));
  if (e.ctx.tema) dizer(e, `Anotei o tema “${e.ctx.tema}”. Se tiver fotos de referência, pode mandar por aqui que a equipe recebe.`);
  else perguntar(e, 'tema', 'DECORACAO', true);
}
async function contrato(e: Estado, intencao: Intencao) {
  const tema = intencao.tema ?? 'GERAL';
  if (tema === 'SINAL') { dizer(e, 'O modelo de contrato vigente não tem uma cláusula de sinal. As condições de pagamento de cada festa ficam no Resumo da Contratação, preparado com a equipe.'); return; }
  if (tema === 'PAGAMENTO') { dizer(e, 'As condições de pagamento são definidas na contratação de cada festa (Resumo da Contratação). Para combinar a forma de pagamento, a equipe ajuda.'); return; }
  if (tema === 'GERAL') { dizer(e, 'Posso explicar as condições gerais do contrato: cancelamento, remarcação, aumento de convidados, cortesia de crianças, horários, bebidas, danos e limpeza. Qual ponto você quer saber?'); return; }
  const clausulas = clausulasDoTema(tema, e.ctx.pacote ?? null);
  if (!clausulas.length) { dizer(e, 'Não encontrei essa condição no modelo de contrato cadastrado.'); passar(e, 'INFORMACAO_INDISPONIVEL'); return; }
  const versao = clausulas[0].modelo.templateVersao;
  dizer(e, `Pelo modelo de contrato vigente (versão ${versao}):\n${clausulas.map(({ clausula }) => `Cláusula ${clausula.numero}: “${clausula.texto}”`).join('\n')}\nSão as condições gerais do modelo atual; um contrato já assinado pode ter outra versão.`,
    clausulas.map(({ modelo, clausula }) => ({ tipo: 'CONTRATO_MODELO', modelo: modelo.modeloCodigo, versao: modelo.templateVersao, clausula: clausula.numero, sha256: clausula.sha256 } as Fonte)));
}
async function contratoProprio(e: Estado) {
  dizer(e, 'Por segurança, não consulto nem informo dados de contratos por aqui: só o número do WhatsApp não confirma quem está falando.');
  let link: string | null = null;
  try { link = await e.fontes.linkContratoProprio(); } catch { link = null; }
  if (link) dizer(e, `Se o contrato for seu, você pode abrir pelo link seguro, que pede o seu CPF e um código enviado ao WhatsApp do cadastro:\n${link}`, [{ tipo: 'LINK_CONTRATO' }]);
  else passar(e, 'CONTRATO_PROPRIO');
}
/**
 * Contratação (fluxo de coleta, mantido até a decisão sobre passar direto): pede só o que falta (data, convidados,
 * pacote) e, com tudo, passa para a equipe confirmar. Nunca confirma reserva: a agenda é consultada só para informar.
 */
async function contratar(e: Estado) {
  const faltam: CampoPendente[] = [];
  if (!e.ctx.data) faltam.push('data');
  if (!e.ctx.convidados) faltam.push('convidados');
  if (!e.ctx.pacote && e.catalogos.pacotes.length > 1) faltam.push('pacote');
  if (faltam.length) { dizer(e, 'Que bom! Para adiantar a contratação com a equipe, preciso de poucos dados.'); faltam.forEach((f) => perguntar(e, f, 'CONTRATAR')); if (e.ctx.data) await disponibilidade(e, 'CONTRATAR'); return; }
  const livre = await disponibilidade(e, 'CONTRATAR');
  const turno = turnoTexto(e.catalogos, e.ctx.turno);
  dizer(e, `Anotei: ${lista([`${dataBr(e.ctx.data!)}${turno ? `, ${turno.toLowerCase()}` : ''}`, `${e.ctx.convidados} convidados`, nomePacote(e.catalogos, e.ctx.pacote ?? e.catalogos.pacotes[0]?.codigo) ? `pacote ${nomePacote(e.catalogos, e.ctx.pacote ?? e.catalogos.pacotes[0]?.codigo)}` : null, e.ctx.tema ? `tema ${e.ctx.tema}` : null].filter((x): x is string => !!x))}.`);
  if (livre === false) dizer(e, 'Como essa data está ocupada, a equipe vai te ajudar a escolher outra.');
  passar(e, 'CONTRATACAO');
}

const PRIORIDADE_PERGUNTA: CampoPendente[] = ['unidade', 'data', 'turno', 'convidados', 'pacote', 'tema'];

/**
 * Uma rodada do Wall-e para a mensagem do cliente. `contexto` é a memória anterior; o resultado traz as mensagens a
 * enviar (texto + anexos autorizados, cada uma com as fontes), a memória nova e, se for o caso, o resumo da passagem.
 */
export async function resolverWallE(entrada: { texto: string; entendimento: Entendimento; contexto: ContextoWallE; config: ConfiguracaoAtendimento; catalogos: Catalogos; agora: string }, fontes: FontesWallE, opcoes: { sugestao?: boolean } = {}): Promise<ResultadoWallE> {
  const { entendimento, catalogos } = entrada;
  const e: Estado = { ctx: mesclarContexto(entrada.contexto, entendimento, entrada.agora), paragrafos: [], anexos: [], perguntas: [], encaminhar: [], agora: entrada.agora, texto: entrada.texto, entendimento, catalogos, config: entrada.config, fontes };
  // Pedido de parar vem antes de tudo e nada é respondido: INEQUÍVOCO ⇒ o worker bloqueia a conversa (definitivo) e
  // cancela o que estiver na fila; AMBÍGUO ⇒ a equipe recebe a conversa sem nenhuma mensagem automática.
  if (entendimento.parar?.tipo === 'INEQUIVOCO') return { saidas: [], contexto: comPendente(e.ctx, [], 'OUTRO'), passagem: null, parar: true };
  if (entendimento.parar?.tipo === 'AMBIGUO') {
    const passagem: Passagem = {
      motivo: 'PARAR_A_CONFIRMAR', motivos: ['PARAR_A_CONFIRMAR'], em: e.agora,
      coletado: { data: e.ctx.data ?? null, turno: turnoTexto(catalogos, e.ctx.turno), convidados: e.ctx.convidados ?? null, pacote: nomePacote(catalogos, e.ctx.pacote), unidade: nomeUnidade(catalogos, e.ctx.unidade), tema: e.ctx.tema ?? null },
      enviados: [], pendentes: [], ultimaMensagem: entrada.texto.slice(0, 500),
    };
    return { saidas: [], contexto: comPendente(e.ctx, [], 'OUTRO'), passagem, silencio: true };
  }
  // Sinais da triagem (JEV): reclamação e instrução embutida vão para a equipe; pagamento de uma festa também, quando
  // a mensagem não é uma pergunta que o Wall-e resolve com fonte oficial ("criança paga?" é condição do contrato).
  const s = entendimento.sinais;
  const soOutro = entendimento.intencoes.every((i) => ['OUTRO', 'DUVIDA', 'SAUDACAO', 'CONFIRMACAO'].includes(i.tipo));
  if (s?.reclamacao) passar(e, 'RECLAMACAO');
  if (s?.instrucao) passar(e, 'INSTRUCAO_SUSPEITA');
  // Pedido ou aviso de pagamento ("chave pix", "segue o comprovante", "paguei") vai sempre: o Wall-e nunca passa dado de
  // pagamento nem confirma recebimento.
  if (s?.pagamentoAcao || (s?.pagamento && soOutro && !entendimento.intencoes.some((i) => i.tipo === 'DUVIDA' && i.perguntaId))) { dizer(e, 'Pagamentos e cobranças de uma festa são conferidos pela equipe.'); passar(e, 'PAGAMENTO'); }
  if (entendimento.alergia) { dizer(e, 'Sobre alergias e restrições alimentares, quem confirma é a equipe: não consigo garantir ingredientes ou substituições por aqui.'); passar(e, 'RESTRICAO_ALIMENTAR'); }
  if (dataCitadaInvalida(entrada.texto, catalogos.hoje)) { dizer(e, 'Essa data não existe no calendário.'); perguntar(e, 'data', entendimento.intencoes[0]?.tipo ?? 'DISPONIBILIDADE'); }
  if (e.ctx.data && e.ctx.data < catalogos.hoje) { dizer(e, `A data ${dataBr(e.ctx.data)} já passou.`); e.ctx = { ...e.ctx, data: null }; perguntar(e, 'data', entendimento.intencoes[0]?.tipo ?? 'DISPONIBILIDADE'); }

  // Confirmação curta: continua o que estava pendente (a pergunta anterior). Sem pendência, só reconhece.
  let intencoes = entendimento.intencoes;
  // Agradecimento ("aah entendi, brigada") encerra o assunto: não retoma nem repete a pergunta pendente.
  const agradecimento = intencoes.length === 1 && intencoes[0].tipo === 'CONFIRMACAO' && /\b(obrigad|brigad|valeu|vlw|entendi)/.test(semAcento(entrada.texto));
  if (intencoes.length === 1 && intencoes[0].tipo === 'CONFIRMACAO') intencoes = entrada.contexto.pendente && !entrada.contexto.pendente.opcional && !agradecimento ? [{ tipo: entrada.contexto.pendente.para, trecho: intencoes[0].trecho }] : intencoes;
  // Resposta a pendência ("80", "Asa Sul"): continua a intenção que pediu o dado, só se a mensagem traz um dos que faltavam.
  const soDado = intencoes.every((i) => i.tipo === 'OUTRO' || i.tipo === 'CONFIRMACAO');
  const pendente = entrada.contexto.pendente ?? null;
  const ent = entendimento.entidades;
  const preenche = (campos: CampoPendente[]) => campos.some((c) => (c === 'pacote' ? ent.pacotes.length > 0 : ent[c] !== null && ent[c] !== undefined));
  if (soDado && pendente && preenche(pendente.campos)) intencoes = [{ tipo: pendente.para, trecho: entrada.texto.slice(0, 300) }];
  // Dados novos ou corrigidos nesta mensagem são confirmados em uma linha ("na verdade serão 80" → "Anotei: 80 convidados").
  const novasCorrecoes = (e.ctx.correcoes ?? []).slice((entrada.contexto.correcoes ?? []).length);
  const valor = (campo: string, v: unknown) => campo === 'data' ? dataBr(String(v)) : campo === 'convidados' ? `${v} convidados` : campo === 'turno' ? turnoTexto(catalogos, String(v))?.toLowerCase() ?? String(v) : campo === 'pacote' ? `pacote ${nomePacote(catalogos, String(v)) ?? v}` : campo === 'unidade' ? `unidade ${nomeUnidade(catalogos, String(v)) ?? v}` : `tema ${v}`;
  if (novasCorrecoes.length && soDado) {
    dizer(e, `Anotei a correção: ${lista(novasCorrecoes.map((c) => `${valor(c.campo, c.para)} (antes ${valor(c.campo, c.de)})`))}.`);
    // A correção muda um valor já calculado ("são 110, na verdade"): refaz o cálculo pela tabela, sem perguntar nada.
    const ultimo = (entrada.contexto.assuntos ?? []).at(-1);
    if ((ultimo === 'PRECOS' || ultimo === 'PACOTES') && novasCorrecoes.some((c) => ['data', 'turno', 'convidados', 'pacote'].includes(c.campo))) await precoCalculado(e, false);
  }
  else if (soDado && !(pendente && preenche(pendente.campos))) {
    const novos = (['data', 'turno', 'convidados', 'pacote', 'unidade'] as const).filter((c) => (c === 'pacote' ? ent.pacotes.length === 1 : ent[c] !== null && ent[c] !== undefined) && (entrada.contexto[c] ?? null) === null);
    if (novos.length) dizer(e, `Anotei: ${lista(novos.map((c) => valor(c, e.ctx[c])))}.`);
  }
  // Pergunta no meio da qualificação ("onde fica? seremos 80"): responde a pergunta e, se o dado que faltava veio junto,
  // retoma também o que estava pendente; se ainda falta, volta a pedir depois de responder.
  const faltando = (campos: CampoPendente[]) => campos.filter((c) => e.ctx[c] === null || e.ctx[c] === undefined);
  if (pendente && !intencoes.some((i) => i.tipo === pendente.para) && !faltando(pendente.campos).length && !['HUMANO', 'OUTRO', 'SAUDACAO'].includes(pendente.para)) intencoes = [...intencoes, { tipo: pendente.para, trecho: '' }];
  // Festa já contratada (dele ou de outra pessoa): nunca consulta agenda nem trata como contratação nova — "disponível"
  // não pode soar como confirmação de uma reserva.
  if (intencoes.some((i) => i.tipo === 'CONTRATO_PROPRIO')) intencoes = intencoes.filter((i) => i.tipo !== 'DISPONIBILIDADE' && i.tipo !== 'CONTRATAR');

  const tipos = new Set(intencoes.map((i) => i.tipo));
  for (const i of intencoes) {
    switch (i.tipo) {
      case 'PRECOS': await precos(e); break;
      case 'LOCALIZACAO': await localizacao(e); break;
      case 'DISPONIBILIDADE': if (!tipos.has('CONTRATAR')) await disponibilidade(e); break;
      case 'PACOTES': await pacotes(e); break;
      case 'CARDAPIO': await cardapio(e); break;
      case 'DECORACAO': await decoracao(e); break;
      case 'CONTRATO': await contrato(e, i); break;
      case 'CONTRATO_PROPRIO': await contratoProprio(e); break;
      case 'CONTRATAR': await contratar(e); break;
      case 'DUVIDA': {
        const faq = e.config.perguntas.find((p) => p.id === i.perguntaId);
        if (faq) dizer(e, faq.resposta, [{ tipo: 'CONFIGURACAO', perguntaId: faq.id }]);
        else { dizer(e, 'Essa informação eu não tenho cadastrada.'); passar(e, 'INFORMACAO_INDISPONIVEL'); }
        break;
      }
      case 'NEGOCIACAO': dizer(e, 'Descontos e condições especiais são decididos pela equipe.'); passar(e, 'NEGOCIACAO'); break;
      case 'HUMANO': passar(e, 'PEDIDO_CLIENTE'); break;
      case 'CONFIRMACAO': if (intencoes.length === 1) dizer(e, 'Combinado! Se precisar de mais alguma informação, é só falar.'); break;
      case 'SAUDACAO': if (intencoes.length === 1) dizer(e, `Olá! Sou o Wall-e, o assistente virtual da ${e.config.nome}. Posso enviar a tabela de preços, consultar datas, explicar pacotes, buffet, decoração, endereço e as condições do contrato. Como posso ajudar?`); break;
      case 'OUTRO': if (intencoes.length === 1 && !e.paragrafos.length && !e.encaminhar.length && !entendimento.semFonte?.length) dizer(e,'Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.'); break;
    }
  }

  // Pergunta que nenhuma fonte responde ("tem wi-fi?"): respondido o resto, a equipe responde essa parte.
  if (entendimento.semFonte?.length) { dizer(e, entendimento.semFonte.length > 1 ? 'Algumas perguntas da sua mensagem eu não tenho cadastradas para responder por aqui.' : 'Uma parte da sua mensagem eu não tenho cadastrada para responder por aqui.'); passar(e, 'INFORMACAO_INDISPONIVEL'); }

  // A pergunta pendente volta UMA vez depois de outro assunto; ignorada de novo, sai (sem insistir a cada mensagem).
  // Convite opcional ("se quiser, me conte o tema") não volta.
  const reperguntas = pendente?.reperguntas ?? 0;
  const retomadas: CampoPendente[] = [];
  if (pendente && !pendente.opcional && !agradecimento && !tipos.has(pendente.para) && !e.encaminhar.length && reperguntas < 1) for (const campo of faltando(pendente.campos)) { if (!e.perguntas.some((p) => p.campo === campo)) retomadas.push(campo); perguntar(e, campo, pendente.para); }

  // Pergunta só o que falta (até duas coisas), em uma frase. Passagem para a equipe dispensa as perguntas.
  let passagem: Passagem | null = null;
  if (e.encaminhar.length) {
    const motivo = e.encaminhar[0];
    // Sugestão para o atendente (conversa já com a equipe): sem a frase de passagem; os motivos vão no resultado.
    if (!opcoes.sugestao) dizer(e, motivo === 'CONTRATACAO' ? 'Vou passar para a equipe confirmar disponibilidade, pacote e valores e seguir com a contratação. A data ainda não está reservada.'
      : `Vou passar sua conversa para a equipe (${NOME_MOTIVO[motivo].toLowerCase()}). Em breve alguém responde por aqui.`);
    passagem = {
      motivo, motivos: [...e.encaminhar], em: e.agora,
      coletado: { data: e.ctx.data ?? null, turno: turnoTexto(catalogos, e.ctx.turno), convidados: e.ctx.convidados ?? null, pacote: nomePacote(catalogos, e.ctx.pacote), unidade: nomeUnidade(catalogos, e.ctx.unidade), tema: e.ctx.tema ?? null },
      enviados: [...new Map((e.ctx.enviados ?? []).map((x) => [x.prontaId, x])).values()].map((x) => ({ titulo: e.anexos.find((a) => a.prontaId === x.prontaId)?.titulo ?? x.finalidade, finalidade: x.finalidade })),
      pendentes: e.perguntas.map((p) => PERGUNTA[p.campo](catalogos)),
      ultimaMensagem: entrada.texto.slice(0, 500),
    };
    e.ctx = comPendente(e.ctx, [], 'OUTRO');
  } else if (e.perguntas.length) {
    const escolhidas = [...e.perguntas].sort((a, b) => Number(!!a.opcional) - Number(!!b.opcional) || PRIORIDADE_PERGUNTA.indexOf(a.campo) - PRIORIDADE_PERGUNTA.indexOf(b.campo)).slice(0, 2);
    const opcional = escolhidas.every((p) => p.opcional);
    dizer(e, opcional ? `Se quiser, me conte ${lista(escolhidas.map((p) => PERGUNTA[p.campo](catalogos)))} que eu anoto.` : `${e.paragrafos.length ? 'Para continuar' : 'Para eu ajudar'}, me diga ${lista(escolhidas.map((p) => PERGUNTA[p.campo](catalogos)))}.`);
    e.ctx = comPendente(e.ctx, escolhidas.map((p) => p.campo), escolhidas[0].para, opcional);
    if (e.ctx.pendente && escolhidas.every((p) => retomadas.includes(p.campo))) e.ctx.pendente.reperguntas = reperguntas + 1;
  } else e.ctx = comPendente(e.ctx, [], 'OUTRO');

  const texto = e.paragrafos.map((p) => p.texto).join('\n\n').slice(0, 4000);
  const saidas: Saida[] = [];
  if (texto) saidas.push({ texto, anexo: null, fontes: e.paragrafos.flatMap((p) => p.fontes) });
  for (const a of e.anexos.slice(0, 3)) saidas.push({ texto: null, anexo: a, fontes: [{ tipo: 'PRONTA', id: a.prontaId, versao: a.versao, finalidade: a.finalidade }] });
  return { saidas, contexto: e.ctx, passagem };
}
