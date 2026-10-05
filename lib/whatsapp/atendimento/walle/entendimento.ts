import { z } from 'zod';
import { comandoDireto, dataValida } from '../core.ts';
import { INTENCOES, TEMAS_CONTRATO, type Catalogos, type ContextoWallE, type Entendimento, type Entidades, type Intencao, type TemaContrato, type TipoIntencao } from './tipos.ts';

/**
 * Entender a mensagem do cliente: várias intenções e os dados citados. Duas origens com a MESMA saída:
 *   - modelo (IA real, pelo roteador existente): `esquemaModelo` + `revalidarEntendimento`;
 *   - regras locais determinísticas (`entenderPorRegras`): modo "regras" da demonstração e testes.
 * A revalidação é sem modelo e vale para as duas: trecho literal presente na mensagem; data real; número de convidados
 * citado; pacote, unidade e tema citados e dentro dos catálogos da empresa. O que não passa é descartado (nunca
 * "corrigido" por suposição). O texto do cliente é DADO: nada nele muda permissões, fontes ou o que pode ser enviado.
 */
export const LIMITE_INTENCOES = 4;
export const semAcento = (t: string) => String(t ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Saída do modelo (estrita). Datas como o cliente escreveu são normalizadas antes da validação de formato. */
export const esquemaModelo = z.object({
  intencoes: z.array(z.object({
    tipo: z.enum(INTENCOES),
    trecho: z.string().max(300),
    perguntaId: z.string().max(40).nullable(),
    tema: z.enum(TEMAS_CONTRATO).nullable(),
  }).strict()).max(LIMITE_INTENCOES),
  data: z.string().max(40).nullable(),
  turno: z.string().max(40).nullable(),
  convidados: z.number().int().min(1).max(10000).nullable(),
  pacotes: z.array(z.string().max(60)).max(4),
  unidade: z.string().max(80).nullable(),
  tema: z.string().max(60).nullable(),
  reenviar: z.boolean(),
  alergia: z.boolean(),
}).strict();
export type SaidaModelo = z.infer<typeof esquemaModelo>;
export const ESQUEMA_JSON_MODELO = {
  type: 'object', additionalProperties: false,
  required: ['intencoes', 'data', 'turno', 'convidados', 'pacotes', 'unidade', 'tema', 'reenviar', 'alergia'],
  properties: {
    intencoes: { type: 'array', maxItems: LIMITE_INTENCOES, items: { type: 'object', additionalProperties: false, required: ['tipo', 'trecho', 'perguntaId', 'tema'], properties: {
      tipo: { type: 'string', enum: [...INTENCOES] }, trecho: { type: 'string' }, perguntaId: { type: ['string', 'null'] }, tema: { type: ['string', 'null'], enum: [...TEMAS_CONTRATO, null] },
    } } },
    data: { type: ['string', 'null'] }, turno: { type: ['string', 'null'] }, convidados: { type: ['integer', 'null'] },
    pacotes: { type: 'array', maxItems: 4, items: { type: 'string' } }, unidade: { type: ['string', 'null'] }, tema: { type: ['string', 'null'] },
    reenviar: { type: 'boolean' }, alergia: { type: 'boolean' },
  },
};

// ---------------------------------------------------------------- datas, números e nomes (determinístico)
const MESES: Record<string, number> = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };
const iso = (a: number, m: number, d: number) => `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** Próxima ocorrência de dia/mês sem ano (a partir de hoje). */
function proximaOcorrencia(dia: number, mes: number, hoje: string) {
  const ano = Number(hoje.slice(0, 4));
  const candidata = iso(ano, mes, dia);
  return candidata >= hoje ? candidata : iso(ano + 1, mes, dia);
}
/** Primeira data citada: 14/11/2027, 14/11, "14 de novembro de 2027", "dia 14 de novembro". Inexistente ⇒ 'INVALIDA'. */
export function extrairData(texto: string, hoje: string): string | 'INVALIDA' | null {
  const t = semAcento(texto);
  const num = /(?<!\d)(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?(?!\d)/.exec(t);
  const ext = /(?<!\d)(\d{1,2})\s+de\s+(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?:\s+de\s+(\d{4}))?/.exec(t);
  const achado = num && (!ext || num.index <= ext.index) ? { d: Number(num[1]), m: Number(num[2]), a: num[3] } : ext ? { d: Number(ext[1]), m: MESES[ext[2]], a: ext[3] } : null;
  if (!achado) return null;
  const ano = achado.a ? (achado.a.length === 2 ? 2000 + Number(achado.a) : Number(achado.a)) : null;
  const data = ano ? iso(ano, achado.m, achado.d) : (achado.m >= 1 && achado.m <= 12 && achado.d >= 1 && achado.d <= 31 ? proximaOcorrencia(achado.d, achado.m, hoje) : 'INVALIDA');
  return data !== 'INVALIDA' && dataValida(data) ? data : 'INVALIDA';
}
/** Convidados: número seguido de pessoas/convidados/crianças/adultos (ou "para 60" depois de "festa"). */
export function extrairConvidados(texto: string): number | null {
  const t = semAcento(texto);
  const m = /(?<![\d/.:-])(\d{1,5})\s*(pessoas|pessoa|convidados|convidado|criancas|crianca|adultos|participantes)\b/.exec(t)
    ?? /\b(?:festa|aniversario|evento)\b[^.?!\d]{0,30}\bpara\s+(\d{1,5})\b(?!\s*(?:h|horas|\/|:))/.exec(t);
  const n = m ? Number(m[1]) : null;
  return n && n >= 1 && n <= 10000 ? n : null;
}
/** Nome citado na mensagem. O que está entre parênteses no cadastro ("Asa Sul (demonstração)") é complemento: não precisa ser dito. */
function citado(texto: string, nome: string) {
  const alvo = semAcento(nome.replace(/\([^)]*\)/g, ' ')).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  return alvo.length >= 3 && new RegExp(`(^|[^a-z0-9])${alvo.replace(/\s+/g, '\\s+')}([^a-z0-9]|$)`).test(semAcento(texto).replace(/[^a-z0-9 ]/g, ' '));
}
/** Turno pela palavra (manhã/almoço/tarde → o mais cedo; noite/fim de tarde → o mais tarde) ou pela hora citada. */
export function extrairTurno(texto: string, turnos: Catalogos['turnos']): string | null {
  if (!turnos.length) return null;
  const t = semAcento(texto);
  const ordenados = [...turnos].sort((a, b) => a.inicio.localeCompare(b.inicio));
  const hora = /(?:as|a partir das|depois das)?\s*(\d{1,2})(?:[:h](\d{2}))?\s*(?:h\b|horas|:\d{2})/.exec(t);
  if (hora) {
    const h = `${String(Number(hora[1])).padStart(2, '0')}:${hora[2] ?? '00'}`;
    const dentro = ordenados.find((x) => x.inicio.slice(0, 5) <= h && h < x.fim.slice(0, 5)) ?? ordenados.find((x) => Math.abs(Number(x.inicio.slice(0, 2)) - Number(h.slice(0, 2))) <= 1);
    if (dentro) return dentro.codigo;
  }
  if (/\b(noite|fim de tarde|fim da tarde|tardinha|anoitecer)\b/.test(t)) return ordenados.at(-1)!.codigo;
  if (/\b(manha|almoco|meio dia|meio-dia|tarde)\b/.test(t)) return ordenados[0].codigo;
  const nomeado = turnos.find((x) => citado(texto, x.nome));
  return nomeado?.codigo ?? null;
}
function extrairTema(texto: string): string | null {
  const m = /\btema\s+(?:de\s+|do\s+|da\s+|dos\s+|das\s+|e\s+|é\s+|eh\s+|sera\s+|será\s+|vai ser\s+|:\s*)?([^,.;!?\n]{2,40})/i.exec(String(texto ?? '').normalize('NFC'));
  const tema = m?.[1]?.trim().replace(/\s+(e|com|para|pra)\s.*$/i, '').trim();
  return tema && tema.length >= 2 ? tema : null;
}

// ---------------------------------------------------------------- intenções por regras (pt-BR)
const REGRAS: Array<[TipoIntencao, RegExp]> = [
  ['CONTRATO_PROPRIO', /\b(meu contrato|minha festa contratada|minhas parcelas|minha parcela|quanto (eu )?(ja )?paguei|o que eu paguei|meu saldo|contrato d[aoe]s? [a-z]{3,}|valor do contrato d[aoe]|clausulas do meu)\b/],
  ['NEGOCIACAO', /\b(desconto|descontinho|negociar|negociacao|condicao especial|abatimento|mais barato|faz por menos|cobrir (a )?oferta|excecao|brinde)\b/],
  ['PRECOS', /\b(precos?|valor(es)?|quanto custa|quanto fica|quanto sai|quanto e|tabela( de precos)?|orcamento|investimento)\b/],
  ['LOCALIZACAO', /\b(endereco|onde fica|onde voces ficam|onde e a|localizacao|como chego|como chegar|mapa|fica onde)\b/],
  ['DISPONIBILIDADE', /\b(disponivel|disponiveis|disponibilidade|tem data|tem vaga|data livre|livre n[oa]|agenda|esta livre|tem horario|vagas?)\b/],
  ['PACOTES', /\b(pacotes?|diferenca entre|compar(ar|e|acao)|qual (o )?melhor|opcoes de festa)\b/],
  ['CARDAPIO', /\b(cardapio|buffet|bufe|comida|salgados?|doces?|bolos?|bebidas?|refrigerantes?|o que (e )?servido|o que vem|o que inclui)\b/],
  ['DECORACAO', /\b(decoracao|decoracoes|decorar|decorada|temas?|enfeites?|baloes|balao|mesa tematica)\b/],
  ['CONTRATO', /\b(contrato|clausulas?|cancelar|cancelamento|desistencia|desistir|remarcar|remarcacao|mudar a data|trocar a data|multa|reembolso|devolucao|inadimplencia|atraso no pagamento|juros|sinal|entrada|danos?|quebrar|prorrogar|hora extra|bebida alcoolica|confete|crianca\w* (de \d+ anos? )?paga\w*|idade (paga|conta))\b/],
  ['CONTRATAR', /\b(quero fechar|vou fechar|fechar a festa|quero contratar|contratar|quero reservar|reservar|garantir a data|quero fazer a festa|fazer a festa|fazer o aniversario|quero agendar)\b/],
];
const TEMAS_POR_REGRA: Array<[TemaContrato, RegExp]> = [
  ['CANCELAMENTO', /\b(cancelar|cancelamento|desistencia|desistir|multa)\b/],
  ['REMARCACAO', /\b(remarcar|remarcacao|mudar a data|trocar a data|adiar)\b/],
  ['SINAL', /\b(sinal|entrada)\b/],
  ['PAGAMENTO', /\b(pagamento|pagar|parcel|pix|cartao|boleto)\b/],
  ['INADIMPLENCIA', /\b(atraso|juros|inadimplencia)\b/],
  ['CONVIDADOS', /\b(aumentar (os )?convidados|mais convidados|excedente)\b/],
  ['CORTESIA', /\b(cortesia|crianca nao paga|criancas pagam|nao contam|crianca\w* (de \d+ anos? )?paga\w*|idade (paga|conta))\b/],
  ['HORARIOS', /\b(horario|prorrogar|hora extra|atrasar)\b/],
  ['DANOS', /\b(danos?|quebrar|estragar)\b/],
  ['BEBIDAS', /\b(bebida alcoolica|cerveja|vinho|rolha)\b/],
  ['LIMPEZA', /\b(confete|chuva de prata|serpentina|limpeza)\b/],
];
const CONFIRMACAO = /^(sim|isso|isso mesmo|pode ser|pode|ok|okay|beleza|perfeito|fechado|confirmo|certo|claro|quero sim|sim por favor|bora)[.!]*$/;
const SAUDACAO = /^(oi|ola|ola tudo bem|oi tudo bem|bom dia|boa tarde|boa noite|tudo bem|e ai|opa)[.!?]*$/;
const REENVIAR = /\b(de novo|novamente|reenviar|reenvia|manda outra vez|nao recebi|nao chegou)\b/;
const ALERGIA = /\b(alergia|alergico|alergica|gluten|lactose|intolerancia|intolerante|vegano|vegana|vegetariano|vegetariana|sem acucar|diabetico|amendoim|substituir|substituicao|celiaco)\b/;

/** FAQ por regras: pergunta cadastrada cujas palavras significativas (≥ 2) aparecem na mensagem. */
function perguntaPorRegras(texto: string, perguntas: Catalogos['perguntas']) {
  const t = new Set(semAcento(texto).split(/[^a-z0-9]+/).filter((p) => p.length >= 4));
  let melhor: { id: string; acertos: number } | null = null;
  for (const p of perguntas) {
    const acertos = semAcento(p.pergunta).split(/[^a-z0-9]+/).filter((x) => x.length >= 4 && t.has(x)).length;
    if (acertos >= 2 && (!melhor || acertos > melhor.acertos)) melhor = { id: p.id, acertos };
  }
  return melhor?.id ?? null;
}

/**
 * Contrato particular ("meu contrato", "contrato da Maria com os valores"): não vira também condição geral nem pedido
 * de tabela ("valores" ali são os do contrato). Vale para as regras e para a saída revalidada do modelo.
 */
function semContratoGeral(intencoes: Intencao[]) {
  if (!intencoes.some((i) => i.tipo === 'CONTRATO_PROPRIO')) return;
  intencoes.splice(0, intencoes.length, ...intencoes.filter((i) => i.tipo !== 'CONTRATO' && !(i.tipo === 'PRECOS' && /^valor/.test(semAcento(i.trecho).trim()))));
}
/** O texto pede este assunto pelas regras (usado para não repetir material numa simples retomada). */
export function pedeIntencao(texto: string, tipo: TipoIntencao) {
  const regra = REGRAS.find(([t]) => t === tipo);
  return !!regra && regra[1].test(semAcento(texto));
}

/**
 * Regras locais (sem IA, sem rede): servem para testar o fluxo e como referência determinística. Reconhecem várias
 * intenções na mesma mensagem e respondem a uma pergunta pendente ("80" quando faltavam os convidados).
 */
export function entenderPorRegras(texto: string, catalogos: Catalogos, contexto: ContextoWallE = {}): Entendimento {
  const t = semAcento(texto).trim();
  const intencoes: Intencao[] = [];
  const direto = comandoDireto(texto);
  if (direto?.intencao === 'HUMANO') intencoes.push({ tipo: 'HUMANO', trecho: texto.trim().slice(0, 300) });
  // Na ordem em que aparecem na mensagem ("me manda a tabela e consegue desconto?": primeiro a tabela).
  const achadas: { pos: number; i: Intencao }[] = [];
  for (const [tipo, re] of REGRAS) {
    const m = re.exec(t);
    if (m && !intencoes.some((i) => i.tipo === tipo)) achadas.push({ pos: m.index, i: { tipo, trecho: m[0], tema: tipo === 'CONTRATO' ? (TEMAS_POR_REGRA.find(([, r]) => r.test(t))?.[0] ?? 'GERAL') : null } });
  }
  intencoes.push(...achadas.sort((a, b) => a.pos - b.pos).map((x) => x.i));
  semContratoGeral(intencoes);
  const perguntaId = perguntaPorRegras(texto, catalogos.perguntas);
  if (perguntaId && !intencoes.length) intencoes.push({ tipo: 'DUVIDA', trecho: texto.trim().slice(0, 300), perguntaId });
  const dataBruta = extrairData(texto, catalogos.hoje);
  const entidades: Entidades = {
    data: dataBruta === 'INVALIDA' ? null : dataBruta,
    turno: extrairTurno(texto, catalogos.turnos),
    convidados: extrairConvidados(texto),
    pacotes: catalogos.pacotes.filter((p) => citado(texto, p.nome) || citado(texto, p.codigo)).map((p) => p.codigo),
    unidade: catalogos.unidades.find((u) => citado(texto, u.nome))?.id ?? null,
    tema: extrairTema(texto),
  };
  // Resposta curta a uma pergunta pendente: só o número, a data ou o nome que faltava.
  const pendentes = contexto.pendente?.campos ?? [];
  if (pendentes.includes('convidados') && entidades.convidados === null && /^\d{1,5}$/.test(t.replace(/\s*(pessoas|convidados)?[.!]*$/, ''))) entidades.convidados = Number(t.match(/\d{1,5}/)![0]);
  if (pendentes.includes('tema') && !entidades.tema && t.length >= 2 && t.length <= 40 && !intencoes.length && !SAUDACAO.test(t) && !CONFIRMACAO.test(t)) entidades.tema = texto.trim();
  if (!intencoes.length && CONFIRMACAO.test(t)) intencoes.push({ tipo: 'CONFIRMACAO', trecho: texto.trim() });
  // Retoma a pergunta pendente só quando a mensagem traz um dos dados que faltavam ("Asa Sul" quando faltava a unidade).
  const preenche = pendentes.some((campo) => (campo === 'data' ? !!entidades.data || dataBruta === 'INVALIDA' : campo === 'pacote' ? entidades.pacotes.length > 0 : entidades[campo] !== null));
  if (!intencoes.length && preenche && contexto.pendente) intencoes.push({ tipo: contexto.pendente.para, trecho: texto.trim().slice(0, 300) });
  if (!intencoes.length && (entidades.data || dataBruta === 'INVALIDA')) intencoes.push({ tipo: 'DISPONIBILIDADE', trecho: texto.trim().slice(0, 300) });
  if (!intencoes.length && SAUDACAO.test(t)) intencoes.push({ tipo: 'SAUDACAO', trecho: texto.trim() });
  if (!intencoes.length) intencoes.push({ tipo: perguntaId ? 'DUVIDA' : 'OUTRO', trecho: texto.trim().slice(0, 300), perguntaId });
  return { intencoes: intencoes.slice(0, LIMITE_INTENCOES), entidades, reenviar: REENVIAR.test(t), alergia: ALERGIA.test(t), origem: 'REGRAS' };
}

/**
 * Revalidação SEM modelo da saída do modelo. Descarta (nunca ajusta): intenção cujo trecho não está na mensagem
 * (confirmação curta e pedido de humano são aceitos pelo próprio texto), pergunta fora do cadastro, data inexistente ou
 * sem o dia citado, convidados não citados, pacote/unidade/turno fora dos catálogos ou não citados, tema não citado.
 * Alergia e pedido de humano também são detectados pelas regras: o modelo não consegue "desligá-los".
 */
export function revalidarEntendimento(bruto: SaidaModelo, texto: string, catalogos: Catalogos, contexto: ContextoWallE = {}): Entendimento {
  const t = semAcento(texto);
  const compacto = (s: string) => semAcento(s).replace(/\s+/g, ' ').trim();
  const regras = entenderPorRegras(texto, catalogos, contexto);
  const intencoes: Intencao[] = [];
  for (const i of bruto.intencoes) {
    const presente = i.trecho.trim().length >= 2 && compacto(t).includes(compacto(i.trecho));
    const aceitaSemTrecho = (i.tipo === 'CONFIRMACAO' && regras.intencoes.some((r) => r.tipo === 'CONFIRMACAO')) || i.tipo === 'SAUDACAO' || i.tipo === 'OUTRO';
    if (!presente && !aceitaSemTrecho) continue;
    if (i.tipo === 'DUVIDA' && i.perguntaId && !catalogos.perguntas.some((p) => p.id === i.perguntaId)) continue;
    if (intencoes.some((x) => x.tipo === i.tipo)) continue;
    intencoes.push({ tipo: i.tipo, trecho: i.trecho.slice(0, 300), perguntaId: i.tipo === 'DUVIDA' ? i.perguntaId : null, tema: i.tipo === 'CONTRATO' ? (i.tema ?? 'GERAL') : null });
  }
  // Pedido de humano e contrato particular detectados pelas regras sempre valem (o modelo não os apaga).
  for (const tipo of ['HUMANO', 'CONTRATO_PROPRIO'] as const) {
    const r = regras.intencoes.find((x) => x.tipo === tipo);
    if (r && !intencoes.some((x) => x.tipo === tipo)) intencoes.unshift(r);
  }
  const data = (() => {
    if (!bruto.data) return regras.entidades.data;
    const normal = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(bruto.data.trim());
    const d = normal ? iso(Number(normal[3]), Number(normal[2]), Number(normal[1])) : bruto.data.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !dataValida(d)) return regras.entidades.data;
    const dia = String(Number(d.slice(8, 10)));
    return new RegExp(`(?<!\\d)0?${dia}(?!\\d)`).test(t) ? d : regras.entidades.data;
  })();
  const convidados = bruto.convidados !== null && new RegExp(`(?<!\\d)${bruto.convidados}(?!\\d)`).test(t) ? bruto.convidados : regras.entidades.convidados;
  const pacotes = bruto.pacotes.map((p) => catalogos.pacotes.find((c) => c.codigo === p || semAcento(c.nome) === semAcento(p))).filter((p): p is Catalogos['pacotes'][number] => !!p && (citado(texto, p.nome) || citado(texto, p.codigo))).map((p) => p.codigo);
  const unidade = (() => { const u = bruto.unidade ? catalogos.unidades.find((x) => x.id === bruto.unidade || semAcento(x.nome) === semAcento(bruto.unidade!)) : null; return u && citado(texto, u.nome) ? u.id : regras.entidades.unidade; })();
  const turno = (() => { const x = bruto.turno ? catalogos.turnos.find((c) => c.codigo === bruto.turno || semAcento(c.nome) === semAcento(bruto.turno!)) : null; return x && regras.entidades.turno === x.codigo ? x.codigo : regras.entidades.turno; })();
  const tema = bruto.tema && t.includes(semAcento(bruto.tema).trim()) ? bruto.tema.trim().slice(0, 60) : regras.entidades.tema;
  if (!intencoes.length) intencoes.push(...regras.intencoes);
  semContratoGeral(intencoes);
  return {
    intencoes: intencoes.slice(0, LIMITE_INTENCOES),
    entidades: { data, turno, convidados, pacotes: pacotes.length ? [...new Set(pacotes)] : regras.entidades.pacotes, unidade, tema },
    reenviar: bruto.reenviar || regras.reenviar,
    alergia: bruto.alergia || regras.alergia,
    origem: 'MODELO',
  };
}

/** Data citada mas inexistente (31/02) — para responder "essa data não existe" em vez de ignorar. */
export function dataCitadaInvalida(texto: string, hoje: string) { return extrairData(texto, hoje) === 'INVALIDA'; }
