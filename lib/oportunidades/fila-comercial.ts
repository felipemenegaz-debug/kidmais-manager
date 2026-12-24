import { sqlAtribuicaoOportunidadeVisivelCom132 } from "../marketing/atribuicao.ts";
import type { Alvo, TIPOS_ACAO } from './modelo.ts';
import type { DbExecutor } from '../db/contracts.ts';
import { ambienteDoDeploy } from './ambiente.ts';
import { SQL_MENSAGEM_PROPOSTA, SQL_SAIDA_DA_EQUIPE, sqlSaidaResponde } from './mensagem-proposta.ts';

/*
 * Regra da fila comercial. `dataPrometida`, `promessaVigente` e `classificar` são a referência legível da regra; a leitura
 * usa a mesma regra em SQL (sqlDataPrometida, sqlPromessaVigente, sqlSituacoes/sqlMotivo, sqlFilaDoItem e sqlDataDoItem), para classificar, ordenar, contar e
 * paginar no banco. Um teste de paridade compara as duas sobre uma matriz de casos (o apoio fila-comercial-sequencias, ao lado deste arquivo).
 */

// Só compromissos afirmativos com data explícita. A data da festa e perguntas sobre disponibilidade não são retornos.
// A frase do compromisso é a última oração (ancorada no fim). Quem a diz decide se vale: a equipe promete ("te retorno",
// "vou te ligar") numa saída; o cliente pede ("pode me ligar", "me chame") numa entrada.
const VERBO_EQUIPE = String.raw`eu (?:te |lhe )?retorno|(?:te |lhe )retorno|(?:vou |vamos )(?:te |lhe )?(?:retornar|ligar|chamar)`;
const VERBO_CLIENTE = String.raw`pode me (?:chamar|ligar)|me (?:chame|ligue)`;
const DATA_RETORNO = String.raw`\s+(?:no dia |dia |na |no )?(hoje|amanhã|amanha|segunda(?:-feira)?|terça(?:-feira)?|quarta(?:-feira)?|quinta(?:-feira)?|sexta(?:-feira)?|sábado|domingo|\d{2}\/\d{2}\/\d{4})[.! ]*$`;
const INICIO_ORACAO = String.raw`(?:^|[.!]\s+)`;
const fraseRetorno = new RegExp(`${INICIO_ORACAO}(?:${VERBO_EQUIPE}|(?:${VERBO_CLIENTE}))${DATA_RETORNO}`, 'i');
export const FRASE_RETORNO = fraseRetorno.source;
/** Compromisso dito pela equipe (vale numa saída) e pedido do cliente (vale numa entrada), só na frase do compromisso. */
export const FRASE_RETORNO_EQUIPE = `${INICIO_ORACAO}(?:${VERBO_EQUIPE})${DATA_RETORNO}`;
export const FRASE_RETORNO_CLIENTE = `${INICIO_ORACAO}(?:${VERBO_CLIENTE})${DATA_RETORNO}`;
/**
 * Regra de autoria da promessa (referência de `sqlAutoriaPromessa`): a saída vale quando a frase do compromisso é da
 * equipe; a entrada, quando é o pedido do cliente. Outra frase da mesma mensagem não decide ("Você pode me mandar os
 * detalhes. Eu te retorno amanhã." é promessa da equipe).
 */
export function autoriaDaPromessa(direcao: 'ENTRADA' | 'SAIDA', texto: string) {
  return new RegExp(direcao === 'SAIDA' ? FRASE_RETORNO_EQUIPE : FRASE_RETORNO_CLIENTE, 'i').test(texto.trim());
}
export function dataPrometida(frase:string, dia:string) {
  const termo=fraseRetorno.exec(frase.trim())?.[1]?.toLowerCase();
  if (!termo) return null;
  if (termo.includes('/')) {
    const [d,m,a]=termo.split('/'), iso=`${a}-${m}-${d}`;
    if (Number(a) < 1) return null;
    const data=new Date(iso+'T12:00:00Z');
    return Number.isFinite(data.getTime()) && data.toISOString().startsWith(iso) ? iso : null;
  }
  const base=new Date(dia+'T12:00:00Z');
  const semana=['domingo','segunda','terça','quarta','quinta','sexta','sábado'];
  const indice=semana.indexOf(termo.split('-')[0]);
  const dias=termo==='hoje'?0:indice<0?1:((indice-base.getUTCDay()+7)%7 || 7);
  base.setUTCDate(base.getUTCDate()+dias);
  return base.toISOString().slice(0,10);
}
/** Mensagem elegível como promessa (entrada do cliente ou saída comprovada da equipe), como a subconsulta a lê. */
export type MensagemPromessa = { id: string; direcao: 'ENTRADA' | 'SAIDA'; texto: string; criadaEm: string };
const DIA_SAO_PAULO = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
/**
 * A promessa vigente (referência de `sqlPromessaVigente`), Astra r7: entre as mensagens com autoria de promessa, só as
 * que dão data válida são candidatas; a mais recente delas vale, com a data e o instante dela. Uma data impossível
 * ("31/11/2026") não ocupa o lugar de uma promessa válida anterior.
 */
export function promessaVigente(mensagens: readonly MensagemPromessa[]): { data: string | null; prometidaEm: string | null } {
  const vigente = mensagens.filter((m) => autoriaDaPromessa(m.direcao, m.texto))
    .map((m) => ({ m, data: dataPrometida(m.texto, DIA_SAO_PAULO.format(new Date(m.criadaEm))) }))
    .filter((c) => c.data !== null)
    .sort((a, b) => Date.parse(b.m.criadaEm) - Date.parse(a.m.criadaEm) || (a.m.id < b.m.id ? 1 : a.m.id > b.m.id ? -1 : 0))[0];
  return vigente ? { data: vigente.data, prometidaEm: vigente.m.criadaEm } : { data: null, prometidaEm: null };
}
/**
 * `saida`: resposta comprovada da equipe (submetida, entregue ou eco do app do WhatsApp). `envio`: mensagem da equipe
 * ainda sem comprovação (pendente, enviando ou incerta); só segura a janela de 1 hora contra contato duplicado. Entram
 * nos dois as saídas que respondem (saidaResponde, opção A de Felipe): as da equipe sempre; as do Wall-e só com a
 * conversa em IA, nunca em AGUARDANDO_HUMANO nem HUMANO. Promessa e proposta exigem autoria da equipe em qualquer estado.
 * `prometidaEm` e `acaoCriadaEm`: quando nasceram a promessa e a ação aberta. Só uma saída posterior a esses compromissos
 * cumpre o retorno: o que a equipe disse antes de agendar não responde ao agendamento.
 */
export type Sinal = {
  data: string | null; entrada: string | null; saida: string | null; envio?: string | null;
  proposta: string | null; feita: string | null; prometidaEm?: string | null; acaoCriadaEm?: string | null;
};
/*
 * Redesenho após o Astra r6: situações independentes, calculadas dos mesmos fatos, e uma ordem única de prioridade, sem
 * retorno antecipado. Um compromisso cumprido só deixa de ser candidato; o resto da avaliação segue.
 * - compromisso: a promessa e a ação aberta formam um compromisso só, com a data mais tarde das duas (a ação reagenda a
 *   promessa; é o `data` da CTE ef). Está cumprido quando a equipe respondeu depois da promessa e da ação e no dia do
 *   compromisso ou depois; uma entrada do cliente depois disso não o reabre.
 * - compromissoFuturo: data depois de hoje. Tira o alvo da fila (tem dia marcado).
 * - janela: interação (entrada, saída ou envio sem comprovação) há menos de 1 h. Tira o alvo da fila.
 * - retornoVencido / retornoHoje: compromisso pendente (não cumprido) com data antes de hoje / hoje.
 * - mensagem: entrada do cliente depois da última saída e da última ação concluída.
 * - proposta: proposta enviada depois da última ação concluída, sem entrada depois dela, e 48 h sem saída.
 */
const H = 3_600_000;
const instante = (v: string | null | undefined) => v ? new Date(v).getTime() : -Infinity;
type Situacao = 'compromissoFuturo' | 'janela' | 'retornoVencido' | 'retornoHoje' | 'mensagem' | 'proposta';
export type Motivo = 'Retorno vencido' | 'Retorno para hoje' | 'Mensagem aguardando resposta' | 'Proposta aguardando cliente';
/** A ordem única de prioridade: a primeira situação presente decide o motivo (null = fora da fila). TS, SQL e ?resumo. */
export const PRIORIDADE_FILA: readonly (readonly [Situacao, Motivo | null])[] = [
  ['compromissoFuturo', null],
  ['janela', null],
  ['retornoVencido', 'Retorno vencido'],
  ['retornoHoje', 'Retorno para hoje'],
  ['mensagem', 'Mensagem aguardando resposta'],
  ['proposta', 'Proposta aguardando cliente'],
];
const MOTIVOS_RETORNO: readonly string[] = ['Retorno vencido', 'Retorno para hoje'];

/** As situações do alvo, cada uma calculada sozinha (referência de sqlSituacoes). */
export function situacoes(s: Sinal, hoje: string, agora: number): Record<Situacao, boolean> {
  const entrada = instante(s.entrada), saida = instante(s.saida), feita = instante(s.feita), proposta = instante(s.proposta);
  const cumprido = Boolean(s.data) && saida > Math.max(instante(s.prometidaEm), instante(s.acaoCriadaEm))
    && saida >= Date.parse(s.data + 'T00:00:00-03:00');
  const pendente = Boolean(s.data) && !cumprido;
  return {
    compromissoFuturo: Boolean(s.data) && s.data! > hoje,
    janela: agora - Math.max(entrada, saida, instante(s.envio)) < H,
    retornoVencido: pendente && s.data! < hoje,
    retornoHoje: pendente && s.data === hoje,
    mensagem: entrada > Math.max(saida, feita),
    proposta: Boolean(s.proposta) && proposta >= feita && entrada <= proposta && agora - Math.max(proposta, saida) >= 48 * H,
  };
}

export function classificar(s: Sinal, hoje: string, agora: number): Motivo | null {
  const sit = situacoes(s, hoje, agora);
  return PRIORIDADE_FILA.find(([situacao]) => sit[situacao])?.[1] ?? null;
}

/** Proposta ainda em aberto: enviada depois da última ação concluída e sem entrada do cliente depois dela. */
function propostaAtiva(s: Sinal) {
  return Boolean(s.proposta) && instante(s.proposta) >= instante(s.feita) && (!s.entrada || instante(s.entrada) <= instante(s.proposta));
}
/**
 * Fila do item classificado (referência de sqlFilaDoItem): "Propostas a retomar" quando o motivo é a proposta ou um
 * retorno (vencido ou de hoje) sobre proposta em aberto; "Follow-up" no resto (mensagem nova inclusive).
 */
export function filaDoItem(s: Sinal, motivo: string) {
  return motivo === 'Proposta aguardando cliente' || (MOTIVOS_RETORNO.includes(motivo) && propostaAtiva(s)) ? 'Propostas a retomar' : 'Follow-up';
}
/** Data do item: a do compromisso só quando ele é o motivo (retorno vencido ou de hoje); nos outros motivos, nenhuma. */
export function dataDoItem(motivo: string | null, data: string | null) {
  return motivo !== null && MOTIVOS_RETORNO.includes(motivo) ? data : null;
}

const inf = (c: string) => `coalesce(${c}, '-infinity'::timestamptz)`;
/**
 * Texto em minúsculas, inclusive as letras acentuadas: o `~*` do PostgreSQL não iguala "Ã" a "ã" em toda base, e o
 * JavaScript iguala. Como a expressão só tem letras minúsculas, casar sobre o texto em minúsculas dá o mesmo resultado.
 */
const sqlMinusculas = (texto: string) => `translate(lower(${texto}), 'ÃÇÁÂÀÉÊÍÓÔÕÚ', 'ãçáâàéêíóôõú')`;
/** O texto como `dataPrometida` o lê (`frase.trim()`), em minúsculas. A seleção e a extração da promessa usam este mesmo. */
const sqlNormalizado = (texto: string) => `regexp_replace(${sqlMinusculas(texto)}, '^\\s+|\\s+$', '', 'g')`;

/** `dataPrometida` em SQL. `frase`, `dia` (date) e `regex` (o parâmetro com FRASE_RETORNO) são expressões SQL. */
export function sqlDataPrometida(frase: string, dia: string, regex: string) {
  const termo = `(regexp_match(${sqlNormalizado(frase)}, ${regex}, 'i'))[1]`;
  return `(SELECT CASE
      WHEN t.termo IS NULL THEN NULL
      -- Só dígitos ASCII chegam ao ::int (o \\d do PostgreSQL pode aceitar outros dígitos; o do JavaScript não).
      WHEN t.termo LIKE '%/%' THEN CASE WHEN t.termo ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$' THEN (SELECT CASE WHEN x.a >= 1 AND x.m BETWEEN 1 AND 12 THEN CASE
          WHEN x.d BETWEEN 1 AND extract(day FROM make_date(x.a, x.m, 1) + interval '1 month' - interval '1 day')::int
          THEN make_date(x.a, x.m, x.d)::text END END
        FROM (SELECT substr(t.termo, 1, 2)::int AS d, substr(t.termo, 4, 2)::int AS m, substr(t.termo, 7, 4)::int AS a) x) END
      ELSE ((${dia})::date + CASE WHEN t.termo = 'hoje' THEN 0
        ELSE coalesce(nullif(((array_position(ARRAY['domingo','segunda','terça','quarta','quinta','sexta','sábado'], split_part(t.termo, '-', 1)) - 1)
          - extract(dow FROM (${dia})::date)::int + 7) % 7, 0), CASE WHEN array_position(ARRAY['domingo','segunda','terça','quarta','quinta','sexta','sábado'], split_part(t.termo, '-', 1)) IS NULL THEN 1 ELSE 7 END) END)::text
    END FROM (SELECT ${termo} AS termo) t)`;
}

/** `autoriaDaPromessa` em SQL. `regexEquipe` e `regexCliente`: os parâmetros com FRASE_RETORNO_EQUIPE e _CLIENTE. */
export function sqlAutoriaPromessa(direcao: string, texto: string, regexEquipe: string, regexCliente: string) {
  return `((${direcao}='SAIDA' AND ${sqlNormalizado(texto)} ~* ${regexEquipe}) OR (${direcao}='ENTRADA' AND ${sqlNormalizado(texto)} ~* ${regexCliente}))`;
}

/**
 * `promessaVigente` em SQL: `mensagens` é um SELECT com id, direcao, texto e criada_em das mensagens elegíveis. A data
 * civil é calculada em cada candidata e as de data nula saem ANTES do ORDER BY e do LIMIT 1; devolve texto, criada_em e
 * data da mesma candidata válida.
 */
export function sqlPromessaVigente(mensagens: string, regex: string, regexEquipe: string, regexCliente: string) {
  return `SELECT c.id, c.texto, c.criada_em, c.data FROM (SELECT m.id, m.texto, m.criada_em,
      ${sqlDataPrometida('m.texto', "(m.criada_em AT TIME ZONE 'America/Sao_Paulo')::date", regex)} AS data
      FROM (${mensagens}) m WHERE ${sqlAutoriaPromessa('m.direcao', 'm.texto', regexEquipe, regexCliente)}) c
    WHERE c.data IS NOT NULL ORDER BY c.criada_em DESC, c.id DESC LIMIT 1`;
}

type ColunasSinal = { data: string; entrada: string; saida: string; envio: string; proposta: string; feita: string; prometidaEm: string; acaoCriadaEm: string };
/** `situacoes` em SQL: cada situação é uma expressão booleana que nunca dá NULL. `hoje`: texto AAAA-MM-DD; `agora`: timestamptz. */
export function sqlSituacoes(s: ColunasSinal, hoje: string, agora: string): Record<Situacao, string> {
  const cumprido = sqlCumprido(s);
  const pendente = `(${s.data} IS NOT NULL AND NOT ${cumprido})`;
  return {
    compromissoFuturo: `coalesce(${s.data} > ${hoje}, false)`,
    janela: `(greatest(${inf(s.entrada)}, ${inf(s.saida)}, ${inf(s.envio)}) > ${agora} - interval '1 hour')`,
    retornoVencido: `coalesce(${pendente} AND ${s.data} < ${hoje}, false)`,
    retornoHoje: `coalesce(${pendente} AND ${s.data} = ${hoje}, false)`,
    mensagem: `(${inf(s.entrada)} > greatest(${inf(s.saida)}, ${inf(s.feita)}))`,
    proposta: `coalesce(${s.proposta} IS NOT NULL AND ${s.proposta} >= ${inf(s.feita)} AND ${inf(s.entrada)} <= ${s.proposta}
      AND greatest(${s.proposta}, ${inf(s.saida)}) <= ${agora} - interval '48 hours', false)`,
  };
}
function sqlCumprido(s:ColunasSinal){
  return `coalesce(${s.data} IS NOT NULL AND ${inf(s.saida)} > greatest(${inf(s.prometidaEm)}, ${inf(s.acaoCriadaEm)})
      AND ${inf(s.saida)} >= (${s.data} || ' 00:00:00-03')::timestamptz, false)`;
}
const literal = (m: string | null) => m === null ? 'NULL' : `'${m}'`;
/** `classificar` em SQL: a mesma PRIORIDADE_FILA sobre sqlSituacoes. */
export function sqlMotivo(s: ColunasSinal, hoje: string, agora: string) {
  const sit = sqlSituacoes(s, hoje, agora);
  return `CASE ${PRIORIDADE_FILA.map(([situacao, motivo]) => `WHEN ${sit[situacao]} THEN ${literal(motivo)}`).join('\n    ')} END`;
}
/** `filaDoItem` em SQL, sobre o item já classificado. */
export function sqlFilaDoItem(s: ColunasSinal, motivo: string) {
  return `CASE WHEN ${motivo} = 'Proposta aguardando cliente' OR (${motivo} IN (${MOTIVOS_RETORNO.map(literal).join(',')})
      AND ${s.proposta} IS NOT NULL AND ${s.proposta} >= ${inf(s.feita)} AND (${s.entrada} IS NULL OR ${s.entrada} <= ${s.proposta}))
    THEN 'Propostas a retomar' ELSE 'Follow-up' END`;
}
/** `dataDoItem` em SQL. */
export function sqlDataDoItem(motivo: string, data: string) {
  return `CASE WHEN ${motivo} IN (${MOTIVOS_RETORNO.map(literal).join(',')}) THEN ${data} END`;
}

type Item = { id: string; tipo: 'CONTATO' | 'FECHAMENTO'; nome: string;
  conversa: string | null; responsavel: string | null; responsavelId: string | null; data: string | null;
  tipoAcao: (typeof TIPOS_ACAO)[number] | null; acao: string | null; observacao: string | null; rascunho: string | null;
  feita: string | null; proposta: string | null; entrada: string | null; saida: string | null; campanha: string | null;
  prometidaEm: string | null; acaoCriadaEm: string | null; motivo: string; fila: 'Propostas a retomar' | 'Follow-up' };
export type Pagina = { inicio: number; limite: number };

const COLUNAS: ColunasSinal = { data: 'e.data', entrada: 'e.entrada', saida: 'e.saida', envio: 'e.envio', proposta: 'e.proposta', feita: 'e.feita', prometidaEm: 'e."prometidaEm"', acaoCriadaEm: 'e."acaoCriadaEm"' };
const ORDEM = (x: string) => `${x}.ordem_data NULLS LAST, ${x}.id, ${x}.conversa NULLS LAST, ${x}.acao NULLS LAST`;
/**
 * A fila classificada (CTE `fi`), a mesma para a listagem e para o resumo. Parâmetros: $1 empresa, $2 ambiente,
 * $3 FRASE_RETORNO, $4/$5 alvo, $6 hoje, $7 agora, $8 FRASE_RETORNO_EQUIPE, $9 FRASE_RETORNO_CLIENTE.
 */
const sqlFilaClassificada = (ambiente: ReturnType<typeof ambienteDoDeploy>, painel=false) => `WITH alvos AS (
    SELECT k.id, 'CONTATO' AS tipo, k.nome, k.responsavel_id, k.id AS contato
    FROM marketing_contatos k WHERE k.empresa_id=$1 AND ${painel ? '($4::uuid[] IS NULL OR k.id=ANY($4))' : "($4::uuid IS NULL OR ($5::text='CONTATO' AND k.id=$4))"} AND k.fechamento_id IS NULL AND k.status IN ('NOVO','EM_ATENDIMENTO')
    UNION ALL
    SELECT f.id, 'FECHAMENTO', c.nome_completo, f.usuario_responsavel_id,
      (SELECT k.id FROM marketing_contatos k WHERE k.empresa_id=$1 AND k.fechamento_id=f.id ORDER BY k.recebido_em DESC,k.id LIMIT 1)
    FROM fechamentos f LEFT JOIN clientes c ON c.id=f.cliente_id AND c.empresa_id=$1
    WHERE f.empresa_id=$1 AND ${painel ? '$5::text IS NULL' : "($4::uuid IS NULL OR ($5::text='FECHAMENTO' AND f.id=$4))"}
      AND f.status IN ('RASCUNHO','AGUARDANDO_APROVACAO','APROVADO'${painel ? ",'AGUARDANDO_CONTRATO','CONTRATO_ASSINADO','AGUARDANDO_PAGAMENTO'" : ''})
  ), base AS (
  SELECT a.id,a.tipo,coalesce(a.nome,'Sem cliente') AS nome,cv.id AS conversa,u.nome AS responsavel,
    u.id AS "responsavelId",p.data AS ordem_data,p.data::text AS data_acao,p.tipo AS "tipoAcao",p.id AS acao,p.observacao,p.rascunho_followup AS rascunho,p.criada_em AS "acaoCriadaEm",
    h.feita,greatest(h.proposta,m.proposta) AS proposta,m.entrada,m.saida,m.envio,cp.nome AS campanha,
    -- 162: chegou pelo WhatsApp com origem conhecida e sem campanha nossa (anúncio da Meta ou clique do Google).
    CASE WHEN at.campanha_id IS NULL AND at.canal_atendimento='WHATSAPP' AND at.origem_codigo IN ('META_ANUNCIO','GOOGLE') THEN at.origem_codigo END AS "origemAnuncio",coalesce(cv.nao_contatar,false) AS bloqueada,
    NOT coalesce(cv.nao_contatar,false) AND coalesce(cv.estado,'') <> 'ENCERRADA'
      AND (a.tipo='CONTATO' OR f.status IN ('RASCUNHO','AGUARDANDO_APROVACAO','APROVADO'))
      AND (p.tipo IS NULL OR p.tipo IN ('WhatsApp','Ligar','Cobrar')) AS acompanha,
    promessa.id AS promessa_id,promessa.criada_em AS "prometidaEm",
    CASE WHEN promessa.criada_em > ${inf('h.feita')} THEN promessa.data END AS prometida
  FROM alvos a LEFT JOIN whatsapp_atendimento_oportunidades w ON w.contato_id=a.contato AND w.empresa_id=$1
  LEFT JOIN whatsapp_atendimento_conversas cv ON cv.id=w.conversa_id AND cv.empresa_id=$1 AND cv.ambiente=$2
  -- Saída e envio (opção A de Felipe, 07/12/2026): a da equipe (autor registrado ou eco do app do WhatsApp) sempre; a
  -- automática do Wall-e só com a conversa em IA. Em AGUARDANDO_HUMANO e HUMANO só a equipe fecha a pendência.
  LEFT JOIN LATERAL (SELECT max(criada_em) FILTER (WHERE direcao='ENTRADA') AS entrada,
    max(criada_em) FILTER (WHERE direcao='SAIDA' AND estado IN ('SUBMETIDA','ENTREGUE')
      AND ${sqlSaidaResponde('cv.estado')}) AS saida,
    -- Sem comprovação de envio: não é resposta, só evita um segundo contato na mesma hora.
    max(criada_em) FILTER (WHERE direcao='SAIDA' AND estado IN ('PENDENTE','ENVIANDO','INCERTO')
      AND ${sqlSaidaResponde('cv.estado')}) AS envio,
    max(criada_em) FILTER (WHERE ${SQL_MENSAGEM_PROPOSTA}) AS proposta
    FROM whatsapp_atendimento_mensagens WHERE conversa_id=cv.id AND empresa_id=$1 AND ambiente=$2) m ON true
  LEFT JOIN LATERAL (${sqlPromessaVigente(`SELECT id,direcao,texto,criada_em FROM whatsapp_atendimento_mensagens
    WHERE conversa_id=cv.id AND empresa_id=$1 AND ambiente=$2 AND
      (direcao='ENTRADA' OR (direcao='SAIDA' AND estado IN ('SUBMETIDA','ENTREGUE') AND ${SQL_SAIDA_DA_EQUIPE}))`,
    '$3', '$8', '$9')}) promessa ON true
  LEFT JOIN oportunidades_acoes p ON p.empresa_id=$1 AND p.encerrada_em IS NULL
    AND (CASE WHEN a.tipo='CONTATO' THEN p.contato_id ELSE p.fechamento_id END)=a.id
  -- Ações concluídas da OPORTUNIDADE (Astra r9): a negociação e o contato vinculado a ela. Na conversão só a ação aberta
  -- passa para a negociação (herdarAcoesDoContato); as concluídas ficam com o contato_id e continuam valendo.
  LEFT JOIN LATERAL (SELECT max(encerrada_em) AS feita, max(encerrada_em) FILTER (WHERE tipo='Enviar proposta') AS proposta
    FROM oportunidades_acoes WHERE empresa_id=$1 AND resultado='FEITA'
    AND (contato_id=a.contato OR (a.tipo='FECHAMENTO' AND fechamento_id=a.id))) h ON true
  -- Responsável exibido (decisão de Felipe, Astra r8 e r10): com ação aberta, o da AÇÃO; sem ela (ou ação sem
  -- responsável), o do CARTÃO; cartão sem responsável fica sem responsável. Nunca o da conversa: quem assume o WhatsApp
  -- não vira responsável comercial. É o mesmo valor do seletor do painel, do responsavelId do MCP e da versão.
  LEFT JOIN usuarios_administrativos u ON u.id=coalesce(p.responsavel_id,a.responsavel_id)
  -- Campanha pela atribuição EFETIVA da oportunidade (negociação, herdada do cliente ou contato vinculado), com a regra
  -- única de visibilidade: a mesma da conversão por campanha e do painel de Marketing.
  LEFT JOIN marketing_contatos k ON k.id=a.contato AND k.empresa_id=$1
  LEFT JOIN fechamentos f ON a.tipo='FECHAMENTO' AND f.id=a.id AND f.empresa_id=$1
  LEFT JOIN LATERAL (${sqlAtribuicaoOportunidadeVisivelCom132(ambiente)}) at ON true
  LEFT JOIN marketing_campanhas cp ON cp.id=at.campanha_id AND cp.empresa_id=$1
  WHERE w.anonimizado_em IS NULL AND (w.contato_id IS NULL OR w.ambiente=$2)
    ${painel?'':"AND NOT coalesce(cv.nao_contatar,false) AND coalesce(cv.estado,'') <> 'ENCERRADA' AND (p.tipo IS NULL OR p.tipo IN ('WhatsApp','Ligar','Cobrar'))"}
  ), ef AS (
    SELECT b.*, CASE WHEN b.prometida IS NOT NULL AND (b.data_acao IS NULL OR b.prometida > b.data_acao) THEN b.prometida ELSE b.data_acao END AS data
    FROM base b
  ), cl AS (
    SELECT e.*, ${sqlMotivo(COLUNAS, '$6::text', '$7::timestamptz')} AS motivo FROM ef e
  ), fi AS (
    SELECT e.*, ${sqlFilaDoItem(COLUNAS, 'e.motivo')} AS fila FROM cl e WHERE e.motivo IS NOT NULL
  )`;

/**
 * Fila comercial da empresa: classificada, ordenada e contada no banco. Sem `pagina`, devolve todos os itens; com ela,
 * só os da página, e `total` conta todos sem trazê-los.
 */
export async function filaComercial(tx: DbExecutor, empresa: string, hoje: string, agora = Date.now(), alvo?: Alvo, pagina?: Pagina) {
  const ambiente = ambienteDoDeploy();
  const resultado = await tx.query<Item & { total: number }>(`${sqlFilaClassificada(ambiente)}
  SELECT pg.id,pg.tipo,pg.nome,pg.conversa,pg.responsavel,pg."responsavelId",${sqlDataDoItem('pg.motivo', 'pg.data')} AS data,pg."tipoAcao",pg.acao,pg.observacao,pg.rascunho,
    pg.feita,pg.proposta,pg.entrada,pg.saida,pg.campanha,pg."prometidaEm",pg."acaoCriadaEm",pg.motivo,pg.fila,(SELECT count(*)::int FROM fi) AS total
  FROM (SELECT 1) um LEFT JOIN LATERAL (SELECT * FROM fi ORDER BY ${ORDEM('fi')} LIMIT $11::int OFFSET $10::bigint) pg ON true
  ORDER BY ${ORDEM('pg')}`, [empresa, ambiente, FRASE_RETORNO, alvo?.id ?? null, alvo?.tipo ?? null,
    hoje, new Date(agora).toISOString(), FRASE_RETORNO_EQUIPE, FRASE_RETORNO_CLIENTE, pagina?.inicio ?? 0, pagina?.limite ?? null]);
  const total = resultado.rows[0]?.total ?? 0;
  const itens: Item[] = resultado.rows.filter((l) => l.id !== null).map((l) => {
    const item: Item & { total?: number } = { ...l };
    delete item.total;
    return item;
  });
  return { itens, total };
}

/** Os cinco contadores do Dashboard sobre linhas com `motivo` e `fila` (a fila classificada `fi`). */
export const SQL_CONTADORES_FILA = `count(*) FILTER (WHERE motivo='Mensagem aguardando resposta')::int AS mensagens,
    count(*) FILTER (WHERE fila='Follow-up' AND motivo='Retorno vencido')::int AS vencidos,
    count(*) FILTER (WHERE fila='Follow-up' AND motivo='Retorno para hoje')::int AS "paraHoje",
    count(*) FILTER (WHERE fila='Follow-up')::int AS followup,
    count(*) FILTER (WHERE fila='Propostas a retomar')::int AS propostas`;

/**
 * Os cinco contadores do Dashboard, contados no banco sobre a mesma fila classificada da listagem, sem trazer cartões
 * (nome, observação, rascunho) para a aplicação.
 */
export async function resumoFilaComercial(tx: DbExecutor, empresa: string, hoje: string, agora = Date.now()) {
  const ambiente = ambienteDoDeploy();
  const r = (await tx.query<{ mensagens: number; vencidos: number; paraHoje: number; followup: number; propostas: number }>(`${sqlFilaClassificada(ambiente)}
  SELECT ${SQL_CONTADORES_FILA}
  FROM fi`, [empresa, ambiente, FRASE_RETORNO, null, null, hoje, new Date(agora).toISOString(), FRASE_RETORNO_EQUIPE, FRASE_RETORNO_CLIENTE])).rows[0];
  return { mensagens: r.mensagens, vencidos: r.vencidos, paraHoje: r.paraHoje,
    contagens: { 'Follow-up': r.followup, 'Propostas a retomar': r.propostas } };
}

/** Mesma classificação da fila comercial, sem devolver textos ou rascunhos ao quadro. */
export async function sinaisDoPainel(tx:DbExecutor,empresa:string,hoje:string,ids?:string[],agora=Date.now(),emEnvio:string[]=[]){
  const ambiente=ambienteDoDeploy();
  const situacao=sqlSituacoes(COLUNAS,'$6::text','$7::timestamptz');
  // Uma ação feita ou promessa posterior supera a saída ainda sem confirmação.
  // O cumprimento da promessa independe da data e da criação de uma tarefa manual posterior.
  const aguardar=emEnvio.length?`,EXISTS (SELECT 1 FROM whatsapp_atendimento_mensagens t
       WHERE t.empresa_id=$1 AND t.ambiente=$2 AND t.conversa_id=e.conversa AND t.id=ANY($10::uuid[])
         AND t.criada_em>${inf('e.feita')} AND (e.promessa_id IS NULL OR
           (t.criada_em,t.id)>(e."prometidaEm",e.promessa_id))) AS aguardar`:'';
  return (await tx.query<{id:string;tipo:string;aguardar?:boolean;naoContatar:boolean;motivo:string|null;retorno:string|null;dataPromessa:string|null;promessa:string|null;ultima:string|null;campanha:string|null;origemAnuncio:string|null}>(
    `${sqlFilaClassificada(ambiente,true)}
     SELECT id,tipo,bloqueada AS "naoContatar",CASE WHEN acompanha THEN
       CASE WHEN NOT ${situacao.janela} AND NOT ${situacao.compromissoFuturo} AND ${situacao.mensagem}
         AND entrada>${inf('envio')} THEN 'Mensagem aguardando resposta' ELSE motivo END END AS motivo,
       CASE WHEN pendente AND acompanha THEN data ELSE data_acao END AS retorno,
       CASE WHEN pendente THEN prometida END AS "dataPromessa",
       CASE WHEN pendente THEN promessa_id::text END AS promessa,
       to_char(greatest(entrada,saida,feita) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ultima,campanha,"origemAnuncio"${aguardar}
     FROM (SELECT e.*, e.prometida IS NOT NULL AND NOT ${sqlCumprido({...COLUNAS,data:'e.prometida',acaoCriadaEm:'NULL::timestamptz'})} AS pendente FROM cl e) e`,
    [empresa,ambiente,FRASE_RETORNO,ids??null,ids?'CONTATO':null,hoje,new Date(agora).toISOString(),FRASE_RETORNO_EQUIPE,FRASE_RETORNO_CLIENTE,...(emEnvio.length?[emEnvio]:[])]
  )).rows;
}
