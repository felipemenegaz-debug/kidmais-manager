import { dataDoItem, type Sinal } from './fila-comercial.ts';

/**
 * Apoio de teste da fila comercial (só testes importam este arquivo). Usado pelo teste da referência em TypeScript
 * (fila-comercial.test.ts) e pelo de paridade com o SQL e os contadores do ?resumo (fila-comercial.postgres.test.ts).
 *
 * 1. SEQUENCIAS (Astra r5): linhas nomeadas, com o motivo e a fila esperados escritos à mão.
 * 2. TABELA (Astra r6): produto cartesiano dos fatos (promessa × proposta × entrada × ação aberta), com o esperado
 *    derivado da ESPEC, uma especificação curta escrita sobre os fatos, sem passar pelo código da fila.
 * 3. ciclo(): o efeito de revisar, adiar e concluir sobre os fatos, para reler a fila depois da escrita.
 * 4. PROMESSAS_EM_MENSAGENS (Astra r7): qual mensagem é a promessa vigente quando há datas inválidas.
 * 5. AUTORIA_X_ESTADO e SEQUENCIAS_DA_PASSAGEM (Astra r10; opção A de Felipe): autoria da saída (equipe × Wall-e) ×
 *    passagem para humano (e o estado atual que ela deixa), e as sequências (i) a (iv) de passar, assumir e devolver.
 */
type Motivo = 'Retorno vencido' | 'Retorno para hoje' | 'Mensagem aguardando resposta' | 'Proposta aguardando cliente' | null;
type Fila = 'Follow-up' | 'Propostas a retomar' | null;
const z = (iso: string) => `${iso}Z`;
const VAZIO: Sinal = { data: null, entrada: null, saida: null, envio: null, proposta: null, feita: null, prometidaEm: null, acaoCriadaEm: null };

// ---------------------------------------------------------------------------------------------------------------------
// 1. Sequências nomeadas. Relógio: agora = 02/12/2026 12:00 em Brasília (15:00Z); "ontem" é 01/12.
export const AGORA_SEQUENCIAS = Date.parse('2026-12-02T15:00:00Z');
export const HOJE_SEQUENCIAS = '2026-12-02';
const ONTEM = '2026-12-01', HOJE = HOJE_SEQUENCIAS;
// Promessa ontem 10:00 e saída ontem 15:00 (Brasília); a entrada típica é hoje 10:00, 2 h antes de agora.
const PROMESSA_ONTEM = z('2026-12-01T13:00:00'), SAIDA_ONTEM = z('2026-12-01T18:00:00'), ENTRADA_2H = z('2026-12-02T13:00:00');
const base = { prometidaEm: PROMESSA_ONTEM, saida: SAIDA_ONTEM };

export const SEQUENCIAS: [string, Sinal, Motivo, Fila][] = ([
  // Promessa de ontem para ontem, cumprida ontem: a entrada de hoje é mensagem nova, não reabre o retorno.
  ['Astra r5: promessa de ontem cumprida ontem, cliente escreve hoje há 2 h', { data: ONTEM, ...base, entrada: ENTRADA_2H }, 'Mensagem aguardando resposta', 'Follow-up'],
  ['cumprida, entrada há 30 min (janela de 1 h)', { data: ONTEM, ...base, entrada: z('2026-12-02T14:30:00') }, null, null],
  ['cumprida, entrada há exatamente 1 h', { data: ONTEM, ...base, entrada: z('2026-12-02T14:00:00') }, 'Mensagem aguardando resposta', 'Follow-up'],
  ['cumprida, entrada há 59 min', { data: ONTEM, ...base, entrada: z('2026-12-02T14:01:00') }, null, null],
  ['cumprida, envio sem comprovação há 30 min', { data: ONTEM, ...base, entrada: ENTRADA_2H, envio: z('2026-12-02T14:30:00') }, null, null],
  ['cumprida, sem entrada nova', { data: ONTEM, ...base }, null, null],
  ['cumprida, entrada antes da saída', { data: ONTEM, ...base, entrada: z('2026-12-01T16:00:00') }, null, null],
  ['cumprida, entrada no mesmo instante da saída', { data: ONTEM, ...base, entrada: SAIDA_ONTEM }, null, null],
  ['cumprida, ação concluída depois da entrada', { data: ONTEM, ...base, entrada: ENTRADA_2H, feita: z('2026-12-02T13:30:00') }, null, null],
  // Data prometida para hoje: a saída de ontem é anterior à data e não cumpre.
  ['promessa de ontem para hoje, saída ontem, entrada hoje', { data: HOJE, ...base, entrada: ENTRADA_2H }, 'Retorno para hoje', 'Follow-up'],
  ['promessa de ontem para hoje, saída ontem, sem entrada', { data: HOJE, ...base }, 'Retorno para hoje', 'Follow-up'],
  ['promessa de ontem para hoje, saída hoje cedo, sem entrada', { data: HOJE, prometidaEm: PROMESSA_ONTEM, saida: z('2026-12-02T11:00:00') }, null, null],
  ['promessa de ontem para hoje, saída hoje cedo, entrada depois', { data: HOJE, prometidaEm: PROMESSA_ONTEM, saida: z('2026-12-02T11:00:00'), entrada: ENTRADA_2H }, 'Mensagem aguardando resposta', 'Follow-up'],
  ['promessa de hoje para hoje, saída depois, entrada depois', { data: HOJE, prometidaEm: z('2026-12-02T10:00:00'), saida: z('2026-12-02T11:00:00'), entrada: ENTRADA_2H }, 'Mensagem aguardando resposta', 'Follow-up'],
  ['promessa de hoje para hoje, saída antes da promessa, entrada', { data: HOJE, prometidaEm: z('2026-12-02T10:00:00'), saida: z('2026-12-02T09:00:00'), entrada: ENTRADA_2H }, 'Retorno para hoje', 'Follow-up'],
  // Saída anterior à promessa ou à ação não cumpre.
  ['saída anterior à promessa, entrada hoje', { data: ONTEM, prometidaEm: PROMESSA_ONTEM, saida: z('2026-12-01T12:00:00'), entrada: ENTRADA_2H }, 'Retorno vencido', 'Follow-up'],
  ['sem saída, entrada hoje', { data: ONTEM, prometidaEm: PROMESSA_ONTEM, entrada: ENTRADA_2H }, 'Retorno vencido', 'Follow-up'],
  ['ação criada depois da saída, entrada hoje', { data: ONTEM, ...base, acaoCriadaEm: z('2026-12-01T20:00:00'), entrada: ENTRADA_2H }, 'Retorno vencido', 'Follow-up'],
  ['ação criada antes da saída, sem promessa, entrada hoje', { data: ONTEM, saida: SAIDA_ONTEM, acaoCriadaEm: z('2026-12-01T12:00:00'), entrada: ENTRADA_2H }, 'Mensagem aguardando resposta', 'Follow-up'],
  ['ação para amanhã, entrada hoje', { data: '2026-12-03', acaoCriadaEm: z('2026-12-01T12:00:00'), entrada: ENTRADA_2H }, null, null],
  // Com proposta.
  ['cumprida com proposta anterior, entrada hoje', { data: ONTEM, ...base, proposta: z('2026-12-01T12:00:00'), entrada: ENTRADA_2H }, 'Mensagem aguardando resposta', 'Follow-up'],
  ['cumprida com proposta de 72 h, sem entrada', { data: ONTEM, ...base, proposta: z('2026-11-29T15:00:00') }, null, null],
  ['não cumprida com proposta, sem entrada', { data: ONTEM, proposta: z('2026-11-29T15:00:00') }, 'Retorno vencido', 'Propostas a retomar'],
  ['não cumprida com proposta, entrada depois da proposta', { data: ONTEM, proposta: z('2026-11-29T15:00:00'), entrada: ENTRADA_2H }, 'Retorno vencido', 'Follow-up'],
  ['proposta há exatamente 48 h', { proposta: z('2026-11-30T15:00:00') }, 'Proposta aguardando cliente', 'Propostas a retomar'],
  ['proposta há 47 h 59 min', { proposta: z('2026-11-30T15:01:00') }, null, null],
  ['proposta antiga e saída há 47 h', { proposta: z('2026-11-29T15:00:00'), saida: z('2026-11-30T16:00:00') }, null, null],
  ['proposta antiga e saída há 48 h', { proposta: z('2026-11-29T15:00:00'), saida: z('2026-11-30T15:00:00') }, 'Proposta aguardando cliente', 'Propostas a retomar'],
  ['proposta seguida de entrada do cliente', { proposta: z('2026-11-29T15:00:00'), entrada: ENTRADA_2H }, 'Mensagem aguardando resposta', 'Follow-up'],
  // Astra r6: promessa cumprida e proposta depois dela (há mais de 48 h), sem entrada: a proposta volta à fila.
  ['Astra r6: promessa cumprida, proposta depois, sem entrada', { data: '2026-11-28', prometidaEm: z('2026-11-28T13:00:00'), saida: z('2026-11-29T15:00:00'), proposta: z('2026-11-29T15:00:00') }, 'Proposta aguardando cliente', 'Propostas a retomar'],
  // Sem promessa nem ação.
  ['entrada sem resposta', { entrada: ENTRADA_2H }, 'Mensagem aguardando resposta', 'Follow-up'],
  ['entrada respondida', { entrada: z('2026-12-02T10:00:00'), saida: ENTRADA_2H }, null, null],
] as [string, Partial<Sinal>, Motivo, Fila][]).map(([nome, s, motivo, fila]) => [nome, { ...VAZIO, ...s }, motivo, fila]);

// ---------------------------------------------------------------------------------------------------------------------
// 2. Produto cartesiano. Relógio: agora = 05/12/2026 12:00 em Brasília (15:00Z).
export const AGORA_TABELA = Date.parse('2026-12-05T15:00:00Z');
export const HOJE_TABELA = '2026-12-05';
const AMANHA_TABELA = '2026-12-06';

export type Fatos = {
  promessa: 'nenhuma' | 'pendente futura' | 'pendente hoje' | 'vencida' | 'cumprida';
  proposta: 'nenhuma' | 'antes da promessa' | 'depois, menos de 48 h' | 'depois, mais de 48 h';
  entrada: 'nenhuma' | 'menos de 1 h' | 'mais de 1 h';
  acao: 'nenhuma' | 'futura' | 'hoje' | 'vencida';
};
/** Toda promessa nasce numa saída da equipe em 01/12 10:00 (Brasília); a cumprida é para 01/12 e respondida às 15:00. */
const PROMETIDA_EM = z('2026-12-01T13:00:00'), CUMPRIDA_EM = z('2026-12-01T18:00:00');
const DATA_PROMESSA = { 'pendente futura': '2026-12-07', 'pendente hoje': HOJE_TABELA, vencida: '2026-12-02', cumprida: '2026-12-01' } as const;
// "antes da promessa" é anterior a 01/12; as outras são saídas da equipe depois dela (72 h e 24 h antes de agora).
const PROPOSTA_EM = { 'antes da promessa': z('2026-11-30T15:00:00'), 'depois, mais de 48 h': z('2026-12-02T15:00:00'), 'depois, menos de 48 h': z('2026-12-04T15:00:00') } as const;
// As entradas são posteriores à última saída da equipe.
const ENTRADA_EM = { 'menos de 1 h': z('2026-12-05T14:30:00'), 'mais de 1 h': z('2026-12-05T13:00:00') } as const;
const ACAO = { futura: { data: '2026-12-07', criada: z('2026-12-03T15:00:00') }, hoje: { data: HOJE_TABELA, criada: z('2026-12-03T15:00:00') },
  vencida: { data: '2026-12-03', criada: z('2026-12-02T15:00:00') } } as const;

const maior = <T extends string>(...v: (T | null)[]) => v.filter((x): x is T => x !== null).sort().at(-1) ?? null;
/** As saídas comprovadas da equipe que os fatos produzem (mensagem da promessa, resposta que cumpre e proposta). */
function saidasDe(f: Fatos) {
  return [f.promessa !== 'nenhuma' ? PROMETIDA_EM : null, f.promessa === 'cumprida' ? CUMPRIDA_EM : null,
    f.proposta !== 'nenhuma' ? PROPOSTA_EM[f.proposta] : null].filter((x): x is string => x !== null);
}
/** O sinal que a leitura monta para os fatos: a data é a mais tarde entre promessa e ação (a CTE ef). */
export function sinalDe(f: Fatos): Sinal {
  const acao = f.acao === 'nenhuma' ? null : ACAO[f.acao];
  return { ...VAZIO,
    data: maior(f.promessa === 'nenhuma' ? null : DATA_PROMESSA[f.promessa], acao?.data ?? null),
    prometidaEm: f.promessa === 'nenhuma' ? null : PROMETIDA_EM, acaoCriadaEm: acao?.criada ?? null,
    saida: maior(...saidasDe(f)), proposta: f.proposta === 'nenhuma' ? null : PROPOSTA_EM[f.proposta],
    entrada: f.entrada === 'nenhuma' ? null : ENTRADA_EM[f.entrada] };
}

/**
 * ESPEC: a regra da fila em linguagem de negócio, sobre os fatos. A primeira linha que vale decide; nenhuma = fora.
 * - O compromisso é a promessa e a ação aberta, com a data mais tarde das duas. Ele está cumprido quando alguma saída da
 *   equipe veio depois da promessa e da ação e no dia do compromisso ou depois.
 * - Proposta em aberto: existe e o cliente não escreveu depois dela.
 */
const compromisso = (f: Fatos) => maior(f.promessa === 'nenhuma' ? null : DATA_PROMESSA[f.promessa], f.acao === 'nenhuma' ? null : ACAO[f.acao].data);
const cumprido = (f: Fatos) => {
  const desde = maior(f.promessa === 'nenhuma' ? null : PROMETIDA_EM, f.acao === 'nenhuma' ? null : ACAO[f.acao].criada);
  const dia = Date.parse(`${compromisso(f)}T00:00:00-03:00`);
  return saidasDe(f).some((s) => (desde === null || s > desde) && Date.parse(s) >= dia);
};
const pendente = (f: Fatos) => compromisso(f) !== null && !cumprido(f);
const propostaEmAberto = (f: Fatos) => f.proposta !== 'nenhuma' && f.entrada === 'nenhuma';
const H48 = AGORA_TABELA - 48 * 3_600_000;
export const ESPEC: [string, Motivo, (f: Fatos) => boolean][] = [
  ['compromisso com data futura: fora da fila', null, (f) => (compromisso(f) ?? '') > HOJE_TABELA],
  ['cliente escreveu há menos de 1 h: fora da fila', null, (f) => f.entrada === 'menos de 1 h'],
  ['compromisso pendente com data passada', 'Retorno vencido', (f) => pendente(f) && compromisso(f)! < HOJE_TABELA],
  ['compromisso pendente para hoje', 'Retorno para hoje', (f) => pendente(f) && compromisso(f) === HOJE_TABELA],
  ['cliente escreveu depois da última saída', 'Mensagem aguardando resposta', (f) => f.entrada === 'mais de 1 h'],
  ['proposta em aberto e 48 h sem saída', 'Proposta aguardando cliente',
    (f) => propostaEmAberto(f) && Date.parse(maior(...saidasDe(f))!) <= H48],
];
export function esperadoDaEspec(f: Fatos): [Motivo, Fila] {
  const motivo = ESPEC.find(([, , vale]) => vale(f))?.[1] ?? null;
  if (motivo === null) return [null, null];
  const naProposta = motivo === 'Proposta aguardando cliente' || ((motivo === 'Retorno vencido' || motivo === 'Retorno para hoje') && propostaEmAberto(f));
  return [motivo, naProposta ? 'Propostas a retomar' : 'Follow-up'];
}

const PROMESSAS: Fatos['promessa'][] = ['nenhuma', 'pendente futura', 'pendente hoje', 'vencida', 'cumprida'];
const PROPOSTAS: Fatos['proposta'][] = ['nenhuma', 'antes da promessa', 'depois, menos de 48 h', 'depois, mais de 48 h'];
const ENTRADAS: Fatos['entrada'][] = ['nenhuma', 'menos de 1 h', 'mais de 1 h'];
const ACOES: Fatos['acao'][] = ['nenhuma', 'futura', 'hoje', 'vencida'];
export const TABELA: { nome: string; fatos: Fatos; sinal: Sinal; motivo: Motivo; fila: Fila }[] =
  PROMESSAS.flatMap((promessa) => PROPOSTAS.flatMap((proposta) => ENTRADAS.flatMap((entrada) => ACOES.map((acao) => {
    const fatos: Fatos = { promessa, proposta, entrada, acao };
    const [motivo, fila] = esperadoDaEspec(fatos);
    return { nome: `promessa ${promessa}; proposta ${proposta}; entrada ${entrada}; ação ${acao}`, fatos, sinal: sinalDe(fatos), motivo, fila };
  }))));

// ---------------------------------------------------------------------------------------------------------------------
// 3. Ciclos de escrita (gestao-followup.ts), sobre os fatos de uma linha da TABELA já na fila, no mesmo relógio.
// revisar: com ação aberta, só o rascunho muda; sem ela, nasce uma ação com a data do item (dataDoItem) ou a de hoje.
// adiar: a ação passa para amanhã. concluir: a ação (a aberta ou a criada) vira FEITA agora, e a promessa anterior à
// ação concluída deixa de contar (a leitura só lê promessa posterior à última ação FEITA).
export type Operacao = 'revisar' | 'adiar' | 'concluir';
export function ciclo(f: Fatos, motivo: Motivo, operacao: Operacao): Sinal {
  const s = sinalDe(f), agora = new Date(AGORA_TABELA).toISOString();
  const dataPromessa = f.promessa === 'nenhuma' ? null : DATA_PROMESSA[f.promessa];
  if (operacao === 'concluir') return { ...s, data: null, acaoCriadaEm: null, feita: agora };
  if (operacao === 'revisar' && f.acao !== 'nenhuma') return s;
  const dataAcao = operacao === 'adiar' ? AMANHA_TABELA : dataDoItem(motivo, s.data) ?? HOJE_TABELA;
  return { ...s, data: maior(dataPromessa, dataAcao), acaoCriadaEm: agora };
}
/** Esperado depois do ciclo: revisar mantém o motivo ou, sem ação, vira retorno do dia da ação criada; adiar e concluir tiram da fila. */
export function esperadoDoCiclo(motivo: Motivo, operacao: Operacao, tinhaAcao: boolean): Motivo {
  if (operacao !== 'revisar') return null;
  if (tinhaAcao) return motivo;
  return motivo === 'Retorno vencido' ? 'Retorno vencido' : 'Retorno para hoje';
}

// ---------------------------------------------------------------------------------------------------------------------
// 4. Promessa nas mensagens (Astra r7): a candidata com data inválida não ocupa o lugar da promessa válida anterior.
// Relógio: agora = 06/12/2026 12:00 em Brasília (15:00Z). Cada linha traz as mensagens elegíveis da conversa, a promessa
// vigente esperada (data e instante) e o motivo e a fila do cartão sem ação aberta (entrada e saída tiradas das mensagens).
export const AGORA_MENSAGENS = Date.parse('2026-12-06T15:00:00Z');
export const HOJE_MENSAGENS = '2026-12-06';
type Mensagem = { id: string; direcao: 'ENTRADA' | 'SAIDA'; texto: string; criadaEm: string };
const msg = (n: number, direcao: Mensagem['direcao'], texto: string, criadaEm: string): Mensagem =>
  ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, direcao, texto, criadaEm: z(criadaEm) });
const EQUIPE_0512 = (n: number) => msg(n, 'SAIDA', 'Te retorno dia 07/12/2026', '2026-12-05T13:00:00');
export const PROMESSAS_EM_MENSAGENS: { nome: string; mensagens: Mensagem[]; data: string | null; prometidaEm: string | null; motivo: Motivo; fila: Fila }[] = [
  ...['31/11/2026', '30/02/2027', '00/13/2026'].map((invalida, i) => ({
    nome: `Astra r7: equipe "te retorno dia 07/12" em 05/12, cliente "me ligue dia ${invalida}" depois`,
    mensagens: [EQUIPE_0512(10 * i + 1), msg(10 * i + 2, 'ENTRADA', `Me ligue dia ${invalida}`, '2026-12-05T18:00:00')],
    data: '2026-12-07', prometidaEm: z('2026-12-05T13:00:00'), motivo: null, fila: null })),
  { nome: 'só a promessa com data inválida: nenhuma promessa, a entrada é mensagem',
    mensagens: [msg(31, 'ENTRADA', 'Me ligue dia 31/11/2026', '2026-12-05T18:00:00')],
    data: null, prometidaEm: null, motivo: 'Mensagem aguardando resposta', fila: 'Follow-up' },
  { nome: 'inválida antes, válida depois: vale a válida mais recente',
    mensagens: [msg(41, 'SAIDA', 'Te retorno 31/11/2026', '2026-12-04T13:00:00'), msg(42, 'ENTRADA', 'Me ligue amanhã', '2026-12-05T13:00:00')],
    data: '2026-12-06', prometidaEm: z('2026-12-05T13:00:00'), motivo: 'Retorno para hoje', fila: 'Follow-up' },
  { nome: 'frase sem autoria (pedido numa saída) não ocupa o lugar',
    mensagens: [EQUIPE_0512(51), msg(52, 'SAIDA', 'Me ligue dia 08/12/2026', '2026-12-05T14:00:00')],
    data: '2026-12-07', prometidaEm: z('2026-12-05T13:00:00'), motivo: null, fila: null },
  { nome: 'duas válidas: vale a mais recente, mesmo com data anterior',
    mensagens: [EQUIPE_0512(61), msg(62, 'ENTRADA', 'Me ligue hoje', '2026-12-05T18:00:00')],
    data: '2026-12-05', prometidaEm: z('2026-12-05T18:00:00'), motivo: 'Retorno vencido', fila: 'Follow-up' },
];
/** O sinal do cartão sem ação aberta para a promessa vigente e as mensagens (última entrada e última saída). */
export function sinalDasMensagens(mensagens: Mensagem[], promessa: { data: string | null; prometidaEm: string | null }): Sinal {
  const ultima = (d: Mensagem['direcao']) => mensagens.filter((m) => m.direcao === d).map((m) => m.criadaEm).sort().at(-1) ?? null;
  return { ...VAZIO, ...promessa, entrada: ultima('ENTRADA'), saida: ultima('SAIDA') };
}

/** Contadores do ?resumo esperados para um conjunto de linhas classificadas. */
export function contadoresEsperados(linhas: { motivo: string | null; fila: string | null }[]) {
  const n = (f: (l: { motivo: string | null; fila: string | null }) => boolean) => linhas.filter((l) => l.motivo !== null && f(l)).length;
  return {
    mensagens: n((l) => l.motivo === 'Mensagem aguardando resposta'),
    vencidos: n((l) => l.fila === 'Follow-up' && l.motivo === 'Retorno vencido'),
    paraHoje: n((l) => l.fila === 'Follow-up' && l.motivo === 'Retorno para hoje'),
    followup: n((l) => l.fila === 'Follow-up'),
    propostas: n((l) => l.fila === 'Propostas a retomar'),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// 5. Autoria da saída × estado da conversa × passagem para humano (Astra r10; opção A de Felipe, 07/12/2026). Fatos: QUEM
// escreveu a saída (a equipe, com autor registrado ou eco do app do WhatsApp, ou o Wall-e, sem autor; fonte WALLE ou
// nula) e o estado ATUAL da conversa, que resulta da passagem (robô, espera, assumida, devolvida). Regra: a saída da
// equipe sempre responde (`saida`) ou segura a janela de 1 hora (`envio`); a do Wall-e só com a conversa em IA. Em
// AGUARDANDO_HUMANO e HUMANO só a equipe fecha a pendência. Não há registro histórico da passagem: decide o estado atual,
// e por isso, ao devolver a conversa ao robô, uma resposta antiga do Wall-e volta a contar (limitação conhecida, fixada
// em SEQUENCIAS_DA_PASSAGEM). Relógio: o da leitura (agora).
export type Autoria = 'equipe (autor)' | 'equipe (app do WhatsApp)' | 'Wall-e' | 'sem autor nem fonte';
export type EstadoConversa = 'IA' | 'AGUARDANDO_HUMANO' | 'HUMANO';
export type Comprovacao = 'comprovada' | 'sem comprovação';
export type Passagem = 'só com o robô' | 'passada para humano, em espera' | 'passada e assumida' | 'assumida direto do robô' | 'devolvida ao robô';
/** Estado atual da conversa depois de cada passagem (o que o atendimento grava: controlarAtendimento e o worker). */
export const ESTADO_DA_PASSAGEM: Record<Passagem, EstadoConversa> = {
  'só com o robô': 'IA',
  'passada para humano, em espera': 'AGUARDANDO_HUMANO',
  'passada e assumida': 'HUMANO',
  'assumida direto do robô': 'HUMANO',
  'devolvida ao robô': 'IA',
};
/** Como cada autoria aparece na mensagem gravada (autor e fonte), igual ao que o worker, o painel e o eco gravam. */
export const GRAVACAO_DA_AUTORIA: Record<Autoria, { autor: boolean; fonte: Record<string, unknown> | null }> = {
  'equipe (autor)': { autor: true, fonte: null },
  'equipe (app do WhatsApp)': { autor: false, fonte: { tipo: 'APP_WHATSAPP', id: 'wamid.sintetico' } },
  'Wall-e': { autor: false, fonte: { tipo: 'WALLE', fontes: [] } },
  'sem autor nem fonte': { autor: false, fonte: null },
};
/** Mensagem relativa ao relógio: `minutos` antes de agora. */
export type MensagemAutoria = { direcao: 'ENTRADA' | 'SAIDA'; autoria: Autoria | null; estado: 'PROCESSADA' | 'ENTREGUE' | 'PENDENTE'; minutos: number };
type Responde = (m: { autorUsuarioId: string | null; fonte: { tipo?: unknown } | null }, estado: string | null) => boolean;
/**
 * O sinal das mensagens com a regra de resposta (saidaResponde) sobre o estado atual da conversa: entrada, saída
 * comprovada e envio sem comprovação.
 */
export function sinalDasSaidas(mensagens: MensagemAutoria[], agora: number, estado: EstadoConversa, responde: Responde): Sinal {
  const quando = (m: MensagemAutoria) => new Date(agora - m.minutos * 60_000).toISOString();
  const conta = (m: MensagemAutoria) => {
    const g = m.autoria === null ? { autor: false, fonte: null } : GRAVACAO_DA_AUTORIA[m.autoria];
    return responde({ autorUsuarioId: g.autor ? 'autor' : null, fonte: g.fonte as { tipo?: unknown } | null }, estado);
  };
  const ultima = (f: (m: MensagemAutoria) => boolean) => mensagens.filter(f).map(quando).sort().at(-1) ?? null;
  return { ...VAZIO, entrada: ultima((m) => m.direcao === 'ENTRADA'),
    saida: ultima((m) => m.direcao === 'SAIDA' && m.estado === 'ENTREGUE' && conta(m)),
    envio: ultima((m) => m.direcao === 'SAIDA' && m.estado === 'PENDENTE' && conta(m)) };
}
const AUTORIAS: Autoria[] = ['equipe (autor)', 'equipe (app do WhatsApp)', 'Wall-e', 'sem autor nem fonte'];
const PASSAGENS = Object.keys(ESTADO_DA_PASSAGEM) as Passagem[];
/**
 * ESPEC, sem passar pelo código: o cliente escreveu há 4 h e a saída é de 2 h atrás (comprovada) ou de 20 min atrás
 * (sem comprovação, segura a janela). Responde a saída da equipe em qualquer passagem, e a do Wall-e ou sem autor só se
 * a conversa está com o robô (IA); nos outros casos a entrada continua "Mensagem aguardando resposta" no Follow-up.
 */
export const AUTORIA_X_ESTADO: { nome: string; autoria: Autoria; passagem: Passagem; estado: EstadoConversa; comprovacao: Comprovacao; mensagens: MensagemAutoria[]; motivo: Motivo; fila: Fila }[] =
  AUTORIAS.flatMap((autoria) => PASSAGENS.flatMap((passagem) => (['comprovada', 'sem comprovação'] as Comprovacao[]).map((comprovacao) => {
    const estado = ESTADO_DA_PASSAGEM[passagem];
    const responde = autoria.startsWith('equipe') || estado === 'IA';
    return { nome: `saída ${comprovacao} de ${autoria}; conversa ${passagem} (${estado})`, autoria, passagem, estado, comprovacao,
      mensagens: [{ direcao: 'ENTRADA', autoria: null, estado: 'PROCESSADA', minutos: 240 },
        { direcao: 'SAIDA', autoria, estado: comprovacao === 'comprovada' ? 'ENTREGUE' : 'PENDENTE', minutos: comprovacao === 'comprovada' ? 120 : 20 }],
      motivo: responde ? null : 'Mensagem aguardando resposta', fila: responde ? null : 'Follow-up' } as const;
  })));
/** Um passo: a conversa vai para `estado` (HUMANO = alguém assume; IA depois de humano = devolvida) e chega `nova`. */
export type PassoDaPassagem = { passo: string; estado: EstadoConversa; nova: MensagemAutoria | null; motivo: Motivo };
const entrada = (minutos: number): MensagemAutoria => ({ direcao: 'ENTRADA', autoria: null, estado: 'PROCESSADA', minutos });
const walle = (minutos: number): MensagemAutoria => ({ direcao: 'SAIDA', autoria: 'Wall-e', estado: 'ENTREGUE', minutos });
const equipe = (minutos: number): MensagemAutoria => ({ direcao: 'SAIDA', autoria: 'equipe (autor)', estado: 'ENTREGUE', minutos });
const AGUARDA = 'Mensagem aguardando resposta' as const;
/**
 * Sequências da passagem (pedido de Felipe na opção A), passo a passo, com o motivo esperado escrito à mão. As marcadas
 * como diferentes do comportamento anterior à r10 estão listadas em docs/FOLLOWUP_COMERCIAL_20261202.md.
 */
export const SEQUENCIAS_DA_PASSAGEM: Record<string, PassoDaPassagem[]> = {
  '(i) só com o robô: o Wall-e responde e a conversa não entra na fila': [
    { passo: 'cliente escreve há 4 h', estado: 'IA', nova: entrada(240), motivo: AGUARDA },
    { passo: 'Wall-e responde há 2 h', estado: 'IA', nova: walle(120), motivo: null },
  ],
  '(ii) passada para humano: pendente na espera e ao assumir, sai com a resposta da equipe': [
    { passo: 'cliente escreve há 4 h', estado: 'IA', nova: entrada(240), motivo: AGUARDA },
    { passo: 'Wall-e responde há 2 h', estado: 'IA', nova: walle(120), motivo: null },
    { passo: 'conversa passa para AGUARDANDO_HUMANO', estado: 'AGUARDANDO_HUMANO', nova: null, motivo: AGUARDA },
    { passo: 'atendente assume (HUMANO)', estado: 'HUMANO', nova: null, motivo: AGUARDA },
    { passo: 'resposta da equipe há 90 min', estado: 'HUMANO', nova: equipe(90), motivo: null },
  ],
  '(iii) devolvida ao robô: a resposta antiga do Wall-e volta a contar (limitação conhecida) e a nova responde': [
    { passo: 'cliente escreve há 5 h', estado: 'IA', nova: entrada(300), motivo: AGUARDA },
    { passo: 'Wall-e responde há 4 h 40', estado: 'IA', nova: walle(280), motivo: null },
    { passo: 'conversa passa para AGUARDANDO_HUMANO', estado: 'AGUARDANDO_HUMANO', nova: null, motivo: AGUARDA },
    { passo: 'atendente assume (HUMANO)', estado: 'HUMANO', nova: null, motivo: AGUARDA },
    { passo: 'devolvida ao robô sem resposta da equipe: a resposta antiga do Wall-e volta a contar', estado: 'IA', nova: null, motivo: null },
    { passo: 'cliente escreve de novo há 200 min', estado: 'IA', nova: entrada(200), motivo: AGUARDA },
    { passo: 'Wall-e responde há 3 h', estado: 'IA', nova: walle(180), motivo: null },
  ],
  '(iv) assumida direto do robô depois de o Wall-e responder: pendente até a resposta da equipe': [
    { passo: 'cliente escreve há 4 h', estado: 'IA', nova: entrada(240), motivo: AGUARDA },
    { passo: 'Wall-e responde há 2 h', estado: 'IA', nova: walle(120), motivo: null },
    { passo: 'atendente assume direto do IA (HUMANO)', estado: 'HUMANO', nova: null, motivo: AGUARDA },
    { passo: 'resposta da equipe há 90 min', estado: 'HUMANO', nova: equipe(90), motivo: null },
  ],
};
