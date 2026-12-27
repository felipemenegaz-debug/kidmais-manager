/**
 * Leitura da cobrança Pix das parcelas no provedor (166, desenho "confirmar com um clique"). NUNCA grava dinheiro nem
 * altera o provedor: só lê e mantém a lista pix_a_conferir (PRONTO ou CONFERIR). O recebimento é gravado por uma pessoa
 * autorizada (confirmacao.ts).
 *
 * Cada item: observa o provedor FORA da transação (observar: id gravado, ids conhecidos, busca pela referência e devoluções
 * de todo pagamento com crédito), classifica numa função pura (decisao.ts: NADA, PRONTO ou CONFERIR; o padrão é CONFERIR)
 * e aplica numa transação curta com a cobrança travada (pagamento → cobrança). registrarLinha() é a única saída para a
 * equipe: uma linha aberta por cobrança, fato novo só uma vez (pix_cobranca_vistos), PRONTO só desce a CONFERIR e linha
 * resolvida nunca é reaberta.
 *
 * Leitura periódica de CRIANDO, INCERTA e ATIVA a cada rodada. Sem conclusão por 24 h vira CONFERIR.
 *
 * Releitura das encerradas (CANCELADA, EXPIRADA) e das PAGA (decisão de 22/12/2026, revê o limite L-B): nada é cancelado no
 * provedor, então a família ainda pode pagar um QR antigo, e um Pix já confirmado pode ser devolvido. Só com a MESMA conta
 * conectada, a cada RELEITURA_HORAS (ou logo depois de reconectar), por RELEITURA_DIAS. Só abre CONFERIR; nunca PRONTO,
 * nunca muda a cobrança. FALHOU não é relida (nada foi criado no provedor).
 *
 * Avisos do webhook, sem rede: ligam TODAS as cobranças da conta pelo id gravado, por id já descoberto ou pela referência.
 * Na cobrança lida pela rotina, o aviso normal só acorda (acordada_em). Tipo fora da lista normal, id diferente do gravado,
 * referência de outra cobrança, cobrança terminal ou aviso que liga duas cobranças abrem CONFERIR (AVISO:<evento>) em cada
 * uma; a terminal não é acordada. O aviso é concluído na mesma transação.
 *
 * Fila sem fome: avisos por tentado_em e cobranças por consultado_em, avançados antes de cada tentativa; orçamento por
 * empresa dividido entre as filas (cada uma tenta ao menos um item), uma rodada por empresa por vez (reserva no banco,
 * posse conferida em toda transação) e rodízio persistente entre empresas.
 */
import { randomUUID } from 'node:crypto';
import type { DbExecutor } from '../../../db/contracts';
import { travarPagamentoParaPix } from '../../services/pagamento.service';
import { ProvedorPixError, type CobrancaProvedor, type ProvedorPix } from '../provedor/contrato.ts';
import { apagarCredenciaisDrenadas, conexaoPorId, credencialDaConta, provedorDaConexao, type LinhaConexao } from './conexao.ts';
import { cadeiaDaParcela, contratanteDoPix } from './elegibilidade.ts';
import { escopoPix, pixProvedorInstalado, sha256, type DepsPix } from './banco.ts';
import { buscaDaCobranca, completa, CRIANDO_PARADO_MS, decidir, evidenciasDe, ehMarcaDeValor, idsDaCobranca, pagamentosDe, PRAZO_SEM_CONCLUSAO_MS, STATUS_CREDITO, valorDevolvidoDe, versoesDe,
  decidirEncerrada, fatosNovos, type CobrancaObservada, type Decisao, type Observacao } from './decisao.ts';

export { CRIANDO_PARADO_MS, PRAZO_SEM_CONCLUSAO_MS };

export type LinhaCobrancaPix = {
  id: string; empresa_id: string; conexao_id: string; pagamento_id: string; parcela_id: string; valor_centavos: string;
  vencimento: string; id_externo: string | null; copia_e_cola: string | null; estado: string;
  motivo_cancelamento: string | null; recebimento_id: string | null; criado_em: string;
  parcela_vencimento: string; expira_em: string | null; acordada_em: string | null; sem_conclusao_desde: string | null;
  /** Contador monotônico de avisos ligados a esta cobrança: gravado na linha PRONTO e comparado pelo clique (G3). */
  avisos_ligados: string;
};
const ISO = (coluna: string) => `to_char(${coluna} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS ${coluna}`;
const COLUNAS = `id::text, empresa_id::text, conexao_id::text, pagamento_id::text, parcela_id::text, valor_centavos::text, vencimento::text,
  id_externo, copia_e_cola, estado, motivo_cancelamento, recebimento_id::text, ${ISO('criado_em')},
  parcela_vencimento::text, ${ISO('expira_em')}, ${ISO('acordada_em')}, ${ISO('sem_conclusao_desde')}, avisos_ligados::text`;

/** Orçamento de tempo de uma empresa numa rodada (uma empresa lenta não trava as outras). */
export const ORCAMENTO_EMPRESA_MS = 45_000;
/** Prazo total da rodada de todas as empresas (abaixo do teto da rodada embutida). */
export const PRAZO_RODADA_MS = 10 * 60_000;
/** Tempo de um item, bem abaixo da reserva da rodada: estourado, as chamadas seguintes ao provedor viram incertas. */
export const PRAZO_ITEM_MS = 60_000;
/** Tipos de aviso que só acordam a consulta; qualquer outro (devolução, disputa, desconhecido) já abre CONFERIR. */
export const TIPOS_NORMAIS: ReadonlySet<string> = new Set(['PAYMENT_CREATED', 'PAYMENT_UPDATED', 'PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED',
  'PAYMENT_OVERDUE', 'PAYMENT_DELETED', 'PAYMENT_BANK_SLIP_VIEWED', 'PAYMENT_CHECKOUT_VIEWED']);

/** Estados lidos a cada rodada; aviso de qualquer outro (terminal) abre CONFERIR direto e não acorda. */
export const ESTADOS_LIDOS: ReadonlySet<string> = new Set(['CRIANDO', 'INCERTA', 'ATIVA']);
const LIDA = `estado IN ('CRIANDO', 'INCERTA', 'ATIVA')`;

/** Terminais que ainda podem receber ou devolver dinheiro no provedor. */
export const ESTADOS_RELIDOS: ReadonlySet<string> = new Set(['CANCELADA', 'EXPIRADA', 'PAGA']);
/** Intervalo entre duas releituras da mesma cobrança terminal: poucas chamadas ao provedor, sem disputar com as abertas. */
export const RELEITURA_HORAS = 6;
/**
 * Período da releitura, contado do mais recente entre emissão, vencimento, pagamento e o último fato visto no provedor (o
 * crédito tardio de uma encerrada, que não tem pago_em): cobre os 90 dias em que um Pix pode ser devolvido.
 */
export const RELEITURA_DIAS = 100;
/**
 * Terminais na vez de reler ($1 = empresa). A conta da cobrança tem de ser a conectada agora (qualquer versão): desconectada
 * ou trocada, nada é consultado nem adiado. Reconectar põe todas na vez. Ficam fora as que o gatilho da 166 não deixa mais
 * atualizar (recebimento que não está mais confirmado ou parcela que mudou de plano): sem isso falhariam para sempre
 * na frente da fila. Lê as cobranças da empresa pelo kidmais166_cobranca_empresa_id_uk; são centenas, não pede índice novo.
 */
const ENCERRADAS_NA_VEZ = `FROM empresa_pix_provedor a
  JOIN empresa_pix_provedor d ON d.empresa_id = a.empresa_id AND d.provedor = a.provedor AND d.ambiente = a.ambiente AND d.conta_id = a.conta_id
  JOIN parcela_cobrancas_pix c ON c.empresa_id = d.empresa_id AND c.conexao_id = d.id
 WHERE a.empresa_id = $1::uuid AND a.estado <> 'DESCONECTADA' AND a.estado = 'ATIVA' AND c.estado IN ('CANCELADA', 'EXPIRADA', 'PAGA')
   AND (c.consultado_em < clock_timestamp() - interval '${RELEITURA_HORAS} hours' OR c.consultado_em < a.criado_em)
   AND greatest(c.criado_em, c.vencimento::timestamptz, c.pago_em,
         (SELECT max(v.visto_em) FROM pix_cobranca_vistos v WHERE v.cobranca_id = c.id AND v.tipo = 'FATO')) > clock_timestamp() - interval '${RELEITURA_DIAS} days'
   AND coalesce((SELECT r.status FROM pagamento_recebimentos r WHERE r.id = c.recebimento_id), 'CONFIRMADO') = 'CONFIRMADO'
   AND kidmais166_empresa_da_cadeia(c.parcela_id, c.plano_id, c.pagamento_id) = c.empresa_id`;

export type ResultadoConciliacao = 'PRONTO' | 'CONFERIR' | 'AGUARDANDO' | 'CANCELADA' | 'LIGADA' | 'SEM_ACAO';

/** Reserva da rodada tomada por outro dono (a nossa venceu): a rodada para sem tocar em mais nada. */
class RodadaPerdida extends Error {}

export async function lerCobranca(tx: DbExecutor, empresaId: string, cobrancaId: string, travar = false) {
  await escopoPix(tx, empresaId);
  return (await tx.query<LinhaCobrancaPix>(`SELECT ${COLUNAS} FROM parcela_cobrancas_pix WHERE id = $1::uuid AND empresa_id = $2::uuid${travar ? ' FOR UPDATE' : ''}`,
    [cobrancaId, empresaId])).rows[0] ?? null;
}

/** Cobrança travada na ordem única (pagamento antes) e relida já travada. */
export async function travarCobranca(tx: DbExecutor, empresaId: string, pagamentoId: string, cobrancaId: string) {
  await travarPagamentoParaPix(tx, empresaId, pagamentoId);
  const atual = await lerCobranca(tx, empresaId, cobrancaId, true);
  if (!atual) throw new Error('cobrança sumiu');
  return atual;
}

/**
 * Transação sobre a cobrança; mudou de estado ou de id desde a observação = nada (a próxima rodada observa de novo). Os ids
 * da observação (só os da referência da cobrança) são guardados na MESMA transação, mesmo quando nada mais é aplicado
 * (r9 nº 4): evidência gravada nunca fica sem o vínculo do id que a gerou.
 */
async function naMesma<T>(deps: DepsPix, c: LinhaCobrancaPix, ids: readonly string[], trabalho: (tx: DbExecutor, atual: LinhaCobrancaPix) => Promise<T>) {
  return deps.transacao(async (tx) => {
    const atual = await travarCobranca(tx, c.empresa_id, c.pagamento_id, c.id);
    await guardarIds(tx, atual, ids);
    return atual.estado === c.estado && atual.id_externo === c.id_externo ? trabalho(tx, atual) : null;
  });
}

/**
 * O id externo já está gravado em OUTRA cobrança da mesma conexão (kidmais166_cobranca_externo_uk)? Quem grava o id
 * (ligação da conciliação e emissão) consulta antes: a colisão vira CONFERIR em vez de desfazer e repetir sem fim.
 */
export async function idDeOutraCobranca(tx: DbExecutor, c: Pick<LinhaCobrancaPix, 'id' | 'empresa_id' | 'conexao_id'>, idExterno: string) {
  await escopoPix(tx, c.empresa_id);
  return (await tx.query(`SELECT 1 FROM parcela_cobrancas_pix WHERE conexao_id = $1::uuid AND id_externo = $2 AND id <> $3::uuid LIMIT 1`,
    [c.conexao_id, idExterno, c.id])).rows.length > 0;
}

/** Tamanho do resumo de evidências de uma linha (CHECK da 166); o total conta todas, e a identidade fica em pix_cobranca_vistos. */
export const EVIDENCIAS_RESUMO = 20;
/** Evidência acima de 200 caracteres (CHECK da 166) vira prefixo + hash do texto inteiro: dois fatos nunca viram o mesmo texto. */
export function evidenciaCabe(e: string) {
  return e.length <= 200 ? e : `${e.slice(0, 150)}#${sha256(e).slice(0, 32)}`;
}

/**
 * Crédito sugerido numa linha PRONTO: id do pagamento no provedor, valor, tarifa, a DATA do provedor (YYYY-MM-DD) e o
 * contador de avisos da cobrança lido ANTES da observação que a gerou (G3: o clique exige o mesmo contador).
 */
export type Sugestao = { pagamentoId: string; valorCentavos: number; taxaCentavos: number; pagoEm: string; avisos: string };
export type Registro = { tipo: 'PRONTO'; evidencias: readonly string[]; sugestao: Sugestao } | { tipo: 'CONFERIR'; evidencias: readonly string[] };

type LinhaAberta = {
  id: string; tipo: 'PRONTO' | 'CONFERIR'; evidencias: string[]; sugestao_pagamento_id: string | null;
  sugestao_valor_centavos: string | null; sugestao_taxa_centavos: string | null; sugestao_pago_em: string | null; sugestao_avisos: string | null;
};

/**
 * A ÚNICA saída para a equipe (cobrança já travada; o estado da cobrança não muda). Fato novo = ainda não está em
 * pix_cobranca_vistos desta cobrança (gravado ali na mesma transação). Com linha aberta: os novos entram no topo do resumo
 * (até 20), o total soma, a revisão sobe e o tipo só fica PRONTO se a linha era PRONTO e chega o MESMO crédito; qualquer
 * outra coisa desce a CONFERIR. PRONTO que continua PRONTO com contador de avisos novo grava o contador e sobe a revisão.
 * Sem linha aberta: abre uma (revisão 1) só com fato novo. Linha resolvida nunca é tocada. Devolve se havia fato novo.
 */
export async function registrarLinha(tx: DbExecutor, c: Pick<LinhaCobrancaPix, 'id' | 'empresa_id' | 'parcela_id'>, r: Registro, log?: DepsPix['log']) {
  await escopoPix(tx, c.empresa_id);
  const evidencias = [...new Set(r.evidencias.map(evidenciaCabe))];
  const gravadas = new Set(evidencias.length ? (await tx.query<{ valor: string }>(
    `INSERT INTO pix_cobranca_vistos (empresa_id, cobranca_id, tipo, valor) SELECT $1::uuid, $2::uuid, 'FATO', v FROM unnest($3::text[]) AS u(v)
     ON CONFLICT DO NOTHING RETURNING valor`, [c.empresa_id, c.id, evidencias])).rows.map((x) => x.valor) : []);
  const novas = evidencias.filter((e) => gravadas.has(e));
  const aberta = (await tx.query<LinhaAberta>(
    `SELECT id::text, tipo, evidencias, sugestao_pagamento_id, sugestao_valor_centavos::text, sugestao_taxa_centavos::text, sugestao_pago_em::text,
            sugestao_avisos::text
       FROM pix_a_conferir WHERE cobranca_id = $1::uuid AND estado = 'ABERTO' FOR UPDATE`, [c.id])).rows[0];
  const s = r.tipo === 'PRONTO' ? r.sugestao : null;
  if (aberta) {
    const mesmoCredito = s !== null && aberta.sugestao_pagamento_id === s.pagamentoId && Number(aberta.sugestao_valor_centavos) === s.valorCentavos
      && Number(aberta.sugestao_taxa_centavos) === s.taxaCentavos && aberta.sugestao_pago_em === s.pagoEm;
    const tipo = aberta.tipo === 'PRONTO' && mesmoCredito ? 'PRONTO' : 'CONFERIR';
    const avisos = tipo === 'PRONTO' ? s!.avisos : aberta.sugestao_avisos;
    if (!novas.length && tipo === aberta.tipo && avisos === aberta.sugestao_avisos) return false;
    // Fato novo tira o valor devolvido da leitura anterior (anotarValorDevolvido põe o desta, na mesma transação).
    const resumo = [...novas, ...aberta.evidencias.filter((e) => !gravadas.has(e) && !(novas.length && ehMarcaDeValor(e)))].slice(0, EVIDENCIAS_RESUMO);
    await tx.query(`UPDATE pix_a_conferir SET tipo = $2, evidencias = $3::text[], evidencias_total = evidencias_total + $4, sugestao_avisos = $5::bigint,
                           revisao = revisao + 1 WHERE id = $1::uuid`, [aberta.id, tipo, resumo, novas.length, avisos]);
  } else if (novas.length) {
    await tx.query(
      `INSERT INTO pix_a_conferir (empresa_id, cobranca_id, parcela_id, tipo, evidencias, evidencias_total,
         sugestao_pagamento_id, sugestao_valor_centavos, sugestao_taxa_centavos, sugestao_pago_em, sugestao_avisos)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::text[], $6, $7, $8, $9, $10::date, $11::bigint)`,
      [c.empresa_id, c.id, c.parcela_id, r.tipo, novas.slice(0, EVIDENCIAS_RESUMO), novas.length,
        s?.pagamentoId ?? null, s?.valorCentavos ?? null, s?.taxaCentavos ?? null, s?.pagoEm ?? null, s?.avisos ?? null]);
  }
  if (novas.length) log?.('pix_parcela_a_conferir', { tipo: r.tipo });
  return novas.length > 0;
}

/**
 * CONFERIR da releitura (cobrança terminal, já travada): só entra o que a equipe ainda não viu (fatosNovos). Nada depende da
 * hora do clique: uma devolução a mais avisa mesmo se a equipe conferiu a anterior durante a consulta. Sem novidade ainda
 * passa por registrarLinha (um PRONTO aberto desce).
 * Limite aceito: o aviso do provedor não diz o que houve (valor, quantas devoluções), então não desconta nada; conferido
 * antes de a releitura rodar, o mesmo acontecimento abre UMA linha a mais, já com os detalhes. Na dúvida, avisa.
 */
async function registrarEncerrada(tx: DbExecutor, c: LinhaCobrancaPix, evidencias: readonly string[], log?: DepsPix['log']) {
  await escopoPix(tx, c.empresa_id);
  const vistos = (await tx.query<{ valor: string }>(`SELECT valor FROM pix_cobranca_vistos WHERE cobranca_id = $1::uuid AND tipo = 'FATO'`, [c.id])).rows.map((v) => v.valor);
  return registrarLinha(tx, c, { tipo: 'CONFERIR', evidencias: fatosNovos(evidencias, vistos) }, log);
}

/**
 * O valor devolvido na linha CONFERIR aberta (cobrança travada) é sempre o da última leitura: troca o anterior ou, sem certeza, tira. Não é
 * fato: não abre linha, não vai a pix_cobranca_vistos e não reabre o conferido. Mudou o número na tela = revisão nova. Resumo cheio: sem
 * número (nunca toma o lugar de um fato). evidencias_total (não aparece na tela) nunca desce, pela trava da 166: pode contar a marca uma vez.
 */
async function anotarValorDevolvido(tx: DbExecutor, c: LinhaCobrancaPix, valor: ReturnType<typeof valorDevolvidoDe>) {
  await escopoPix(tx, c.empresa_id);
  const l = (await tx.query<{ id: string; evidencias: string[] }>(
    `SELECT id::text, evidencias FROM pix_a_conferir WHERE cobranca_id = $1::uuid AND estado = 'ABERTO' AND tipo = 'CONFERIR' FOR UPDATE`, [c.id])).rows[0];
  if (!l) return;
  const fatos = l.evidencias.filter((e) => !ehMarcaDeValor(e));
  // O valor só vale para a devolução de que esta linha fala: a de outro pagamento da mesma cobrança pode já ter sido conferida.
  const daLinha = fatos.filter((e) => /:DEVOLUCAO_(\d|NA_COBRANCA)|:(REFUND|PARTIALLY_REFUNDED)/.test(e));
  const cabe = valor !== null && fatos.length < EVIDENCIAS_RESUMO && daLinha.length > 0 && daLinha.every((e) => e.startsWith(`${valor.pagamentoId}:`));
  const novas = cabe ? [valor.marca, ...fatos] : fatos;
  if (!fatos.length || novas.join('\n') === l.evidencias.join('\n')) return;
  await tx.query(`UPDATE pix_a_conferir SET evidencias = $2::text[], evidencias_total = greatest(evidencias_total, cardinality($2::text[])), revisao = revisao + 1
                   WHERE id = $1::uuid`, [l.id, novas]);
}

/** Guarda os ids do provedor descobertos para esta cobrança (fora do resumo): a leitura seguinte os consulta direto. */
export async function guardarIds(tx: DbExecutor, c: LinhaCobrancaPix, ids: readonly string[]) {
  const novos = [...new Set(ids)].filter((id) => id !== c.id_externo && /^[A-Za-z0-9_-]{1,100}$/.test(id));
  if (!novos.length) return;
  await escopoPix(tx, c.empresa_id);
  await tx.query(`INSERT INTO pix_cobranca_vistos (empresa_id, cobranca_id, tipo, valor) SELECT $1::uuid, $2::uuid, 'ID', v FROM unnest($3::text[]) AS u(v)
                   ON CONFLICT DO NOTHING`, [c.empresa_id, c.id, novos]);
}

/** Referência do provedor qualificada por empresa, ambiente e conta (cabe em 160; senão o hash do mesmo texto). */
export function referenciaProvedor(conexao: Pick<LinhaConexao, 'ambiente' | 'conta_id' | 'empresa_id'>, pagamentoExternoId: string) {
  const texto = `ASAAS:${conexao.ambiente}:${conexao.conta_id}:${conexao.empresa_id}:${pagamentoExternoId}`;
  return texto.length <= 160 ? texto : `ASAAS:H:${sha256(texto)}`;
}

/** Teto de ids conhecidos (além do gravado) consultados direto por observação; acima dele, AVISADOS_DEMAIS (e segue consultando os que cabem). */
export const AVISADOS_MAX = 5;

/** Mesma conta da cobrança (empresa, provedor, ambiente e conta), por qualquer versão da conexão. Parâmetro: $3 = conexao_id da cobrança. */
const DA_CONTA_DA_COBRANCA = `JOIN empresa_pix_provedor r ON r.id = e.conexao_id
  JOIN empresa_pix_provedor d ON d.id = $3::uuid AND r.empresa_id = d.empresa_id AND r.provedor = d.provedor AND r.ambiente = d.ambiente AND r.conta_id = d.conta_id`;

/**
 * Ids conhecidos da cobrança além do gravado: os avisados com a nossa referência na mesma conta e os já descobertos
 * (pix_cobranca_vistos ID). Um a mais que o teto revela "demais".
 */
export async function idsConhecidos(tx: DbExecutor, c: LinhaCobrancaPix) {
  await escopoPix(tx, c.empresa_id);
  return (await tx.query<{ id: string }>(
    `SELECT id FROM (SELECT e.pagamento_externo_id AS id FROM pix_provedor_eventos e ${DA_CONTA_DA_COBRANCA}
                      WHERE e.empresa_id = $1::uuid AND e.referencia = $2::uuid AND e.pagamento_externo_id IS NOT NULL
                     UNION SELECT valor FROM pix_cobranca_vistos WHERE cobranca_id = $2::uuid AND tipo = 'ID') x
      WHERE id IS DISTINCT FROM $4::text ORDER BY 1 LIMIT $5`,
    [c.empresa_id, c.id, c.conexao_id, c.id_externo, AVISADOS_MAX + 1])).rows.map((x) => x.id);
}

/** Avisos PENDENTES da cobrança na mesma conta: pela referência, pelo id gravado ou por qualquer id conhecido. */
export async function avisoPendente(tx: DbExecutor, c: LinhaCobrancaPix) {
  await escopoPix(tx, c.empresa_id);
  return (await tx.query(
    `SELECT 1 FROM pix_provedor_eventos e ${DA_CONTA_DA_COBRANCA}
      WHERE e.empresa_id = $1::uuid AND e.estado = 'PENDENTE'
        AND (e.referencia = $2::uuid OR e.pagamento_externo_id = $4::text
             OR e.pagamento_externo_id IN (SELECT valor FROM pix_cobranca_vistos WHERE cobranca_id = $2::uuid AND tipo = 'ID'))
      LIMIT 1`, [c.empresa_id, c.id, c.conexao_id, c.id_externo])).rows.length > 0;
}

/**
 * A mesma observação para todos os estados; cada fonte que falha só torna a observação incompleta. Consulta TODOS os ids
 * conhecidos da cobrança: o gravado e os conhecidos (até AVISADOS_MAX; a referência devolvida é conferida pela decisão,
 * outra = evidência), a busca pela referência (o que já veio de uma busca que parou fica como parcial) e as devoluções de
 * cada pagamento com crédito, em qualquer versão vista. Também usada pelo clique (confirmacao.ts), inteira.
 */
export async function observar(provedor: ProvedorPix, c: Pick<LinhaCobrancaPix, 'id' | 'id_externo'>, conhecidos: readonly string[] = []): Promise<Observacao> {
  const codigo = (e: unknown) => (e instanceof ProvedorPixError ? e.code : null);
  const consultar = (id: string) => provedor.consultar(id).catch((e) => (codigo(e) === 'NAO_ENCONTRADA' ? 'AUSENTE' as const : 'FALHOU' as const));
  const principal: Observacao['principal'] = c.id_externo ? await consultar(c.id_externo) : null;
  const outros = [...new Set(conhecidos)].filter((id) => id !== c.id_externo);
  const consultados: { id: string; r: CobrancaProvedor | 'AUSENTE' | 'FALHOU' }[] = [];
  for (const id of outros.slice(0, AVISADOS_MAX)) consultados.push({ id, r: await consultar(id) });
  let parcial: readonly CobrancaProvedor[] = [];
  const bruta: Observacao['busca'] = await provedor.buscarPorReferencia(c.id).catch((e) => {
    parcial = e instanceof ProvedorPixError ? e.parciais : [];
    return codigo(e) === 'LISTA_LONGA' ? 'LISTA_LONGA' as const : 'FALHOU' as const;
  });
  // Filtro violado = busca inconclusiva; item alheio só compara versões de id já ligado (r9 nº 6).
  const ligados = new Set([...(c.id_externo ? [c.id_externo] : []), ...outros]);
  const { busca, buscaParcial } = buscaDaCobranca(c.id, ligados, bruta, parcial);
  const devolucao = new Map<string, number | 'FALHOU'>();
  const devolvido = new Map<string, number>();
  const o: Observacao = { principal, avisados: consultados, avisadosDemais: outros.length > AVISADOS_MAX, busca, buscaParcial, devolucao, devolvido };
  for (const p of pagamentosDe(o))
    if (versoesDe(o).some((v) => v.id === p.id && STATUS_CREDITO.has(v.status)))
      devolucao.set(p.id, await provedor.devolucoes(p.id, (centavos) => devolvido.set(p.id, centavos)).catch(() => 'FALHOU' as const));
  return o;
}

const naoObservada: Observacao = { principal: 'FALHOU', busca: 'FALHOU', devolucao: new Map() };

/** Ação decidida que não se completou (QR que falhou): o item conta como sem conclusão. */
const NAO_FEITA = 'NAO_FEITA';

export const observada = (c: LinhaCobrancaPix): CobrancaObservada => ({
  id: c.id, estado: c.estado, idExterno: c.id_externo, valorCentavos: Number(c.valor_centavos), criadaEm: new Date(c.criado_em),
  temQr: Boolean(c.copia_e_cola), vencimento: c.vencimento,
});

type LinhaSugerida = { id: string; sugestao_pagamento_id: string | null; sugestao_valor_centavos: string | null;
  sugestao_taxa_centavos: string | null; sugestao_pago_em: string | null };

/**
 * A leitura contradiz a sugestão da linha PRONTO (r10 nº 2 e vizinhos)? PRONTO e CONFERIR já passam por registrarLinha (o
 * crédito diferente desce). Nas outras decisões: alguma versão do id sugerido diferente do crédito sugerido (status,
 * valor, líquido, data ou exclusão), mesmo com outra fonte sem resposta; ou leitura completa que não refaz o PRONTO
 * (pendente, ausente, excluída, confirmada sem crédito). Cada fonte obrigatória vale SOZINHA (r11 nº 1), com a outra
 * falhando: 404 na consulta do id sugerido (gravado ou conhecido) ou busca COMPLETA sem esse id. Busca parcial ou lista
 * longa não provam ausência; fonte que só falhou não contradiz.
 */
export function contradizSugestao(o: Observacao, d: Decisao, l: LinhaSugerida, idExterno: string | null = null) {
  if (d.acao === 'PRONTO' || d.acao === 'CONFERIR') return false;
  const id = l.sugestao_pagamento_id;
  const valor = Number(l.sugestao_valor_centavos);
  const liquido = valor - Number(l.sugestao_taxa_centavos);
  const igual = (p: CobrancaProvedor) => p.status === 'RECEIVED' && !p.excluida && p.valorCentavos === valor && p.liquidoCentavos === liquido
    && p.pagoEm === l.sugestao_pago_em;
  const ausente = (o.principal === 'AUSENTE' && idExterno !== null && idExterno === id) || (o.avisados ?? []).some((a) => a.id === id && a.r === 'AUSENTE');
  const foraDaBusca = Array.isArray(o.busca) && !o.busca.some((p) => p.id === id);
  return ausente || foraDaBusca || versoesDe(o).some((p) => p.id === id && !igual(p)) || completa(o);
}

/**
 * Sob a trava da cobrança (a mesma do clique): linha PRONTO aberta que a leitura contradiz desce a CONFERIR com revisão
 * nova; o clique que leu antes e grava depois recusa pela revisão (REVISAO_MUDOU). Devolve se desceu. Também usada pelo
 * clique que achou a linha resolvida ou com revisão nova (r11 nº 4).
 */
export async function descerSeContradiz(tx: DbExecutor, atual: LinhaCobrancaPix, c: LinhaCobrancaPix, leitura: { o: Observacao; d: Decisao }, log?: DepsPix['log']) {
  await escopoPix(tx, atual.empresa_id);
  const pronta = (await tx.query<LinhaSugerida>(
    `SELECT id::text, sugestao_pagamento_id, sugestao_valor_centavos::text, sugestao_taxa_centavos::text, sugestao_pago_em::text
       FROM pix_a_conferir WHERE cobranca_id = $1::uuid AND estado = 'ABERTO' AND tipo = 'PRONTO' FOR UPDATE`, [atual.id])).rows[0];
  if (!pronta || !contradizSugestao(leitura.o, leitura.d, pronta, c.id_externo)) return false;
  await registrarLinha(tx, atual, { tipo: 'CONFERIR',
    evidencias: [`LEITURA_CONTRADIZ:${pronta.sugestao_pagamento_id}`, ...evidenciasDe(observada(c), leitura.o)] }, log);
  return true;
}

/**
 * Linha PRONTO da decisão: o crédito exato com a DATA do provedor (nunca o horário sintetizado da leitura) e o contador de
 * avisos lido antes da observação.
 */
export function registroPronto(d: Extract<Decisao, { acao: 'PRONTO' }>, avisos: string): Registro {
  return { tipo: 'PRONTO', evidencias: d.evidencias, sugestao: {
    pagamentoId: d.pagamento.id, valorCentavos: d.pagamento.valorCentavos, taxaCentavos: d.dados.taxaCentavos, pagoEm: d.pagamento.pagoEm!, avisos } };
}

async function aplicar(deps: DepsPix, c: LinhaCobrancaPix, provedor: ProvedorPix, d: Decisao, ids: readonly string[], o: Observacao): Promise<ResultadoConciliacao | typeof NAO_FEITA | null> {
  switch (d.acao) {
    case 'ESPERAR': case 'INCONCLUSIVO':
      return 'AGUARDANDO';
    case 'NADA':
      return 'SEM_ACAO';
    case 'APOSENTAR': {
      // ATIVA excluída no provedor (ou ausente na leitura completa): aposenta do nosso lado. A linha PRONTO desce na MESMA
      // transação que aposenta (r10 vizinho b): depois dela o estado mudou e fecharItem não a vê.
      const feito = await naMesma(deps, c, ids, async (tx, atual) => {
        await descerSeContradiz(tx, atual, c, { o, d }, deps.log);
        return tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'CANCELADA', motivo_cancelamento = coalesce(motivo_cancelamento, 'EXCLUIDA_NO_PROVEDOR')
                          WHERE id = $1::uuid AND estado = 'ATIVA'`, [atual.id]);
      });
      return feito ? 'CANCELADA' : null;
    }
    case 'LIGAR': {
      // CRIANDO/INCERTA passam a ATIVA com o id. Id já gravado em outra cobrança da mesma conexão (r13 P2): ligar bateria em
      // kidmais166_cobranca_externo_uk e repetiria para sempre; a reserva fica como está (o vínculo original é preservado)
      // e vai à equipe (CONFERIR), que a libera com "Já conferi".
      const ligada = await naMesma(deps, c, ids, async (tx, atual) => {
        if (await idDeOutraCobranca(tx, atual, d.id)) {
          await registrarLinha(tx, atual, { tipo: 'CONFERIR', evidencias: [evidenciaCabe(`ID_DE_OUTRA_COBRANCA:${d.id}`)] }, deps.log);
          return 'CONFERIR' as const;
        }
        await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'ATIVA', id_externo = $2 WHERE id = $1::uuid AND estado IN ('CRIANDO', 'INCERTA')`, [atual.id, d.id]);
        return 'LIGADA' as const;
      });
      if (ligada === 'CONFERIR') return 'CONFERIR';
      // Ligada: observa de novo já com o id (essa passada fecha o item).
      return ligada ? (await conciliarCobranca(deps, c.empresa_id, c.id), 'LIGADA') : null;
    }
    case 'PRONTO': {
      // G3: só publica se nenhum aviso chegou desde a leitura que precedeu a consulta externa (o contador sob a trava é o
      // lido antes). Chegou: nada é publicado; a cobrança segue acordada e a próxima passada observa de novo.
      const feito = await naMesma(deps, c, ids, async (tx, atual) =>
        atual.avisos_ligados === c.avisos_ligados ? registrarLinha(tx, atual, registroPronto(d, c.avisos_ligados), deps.log) : null);
      return feito === null ? null : 'PRONTO';
    }
    case 'CONFERIR': {
      const feito = await naMesma(deps, c, ids, async (tx, atual) => {
        if (ESTADOS_RELIDOS.has(atual.estado)) await registrarEncerrada(tx, atual, d.evidencias, deps.log);
        else await registrarLinha(tx, atual, { tipo: 'CONFERIR', evidencias: d.evidencias }, deps.log);
        await anotarValorDevolvido(tx, atual, valorDevolvidoDe(o));
        return true;
      });
      return feito ? 'CONFERIR' : null;
    }
    case 'BUSCAR_QR': {
      // Antes de existir QR: a cobrança recuperada tem de ser do contratante. A emissão pode ainda estar esperando a resposta
      // do POST (ou tê-la perdido), então só aqui dá para conferir. `customer` ausente segue aceito, como na emissão.
      const cliente = typeof o.principal === 'object' && o.principal !== null ? o.principal.cliente : undefined;
      if (cliente !== undefined) {
        const documento = await deps.transacao(async (tx) => {
          const cadeia = await cadeiaDaParcela(tx, c.empresa_id, c.parcela_id);
          return cadeia ? (await contratanteDoPix(tx, cadeia.contrato_id)).documento : null;
        });
        const doContratante = documento ? await provedor.clienteTemDocumento(cliente, documento.valor).catch(() => null) : null;
        if (doContratante === null) return NAO_FEITA; // sem prova, sem QR; persistindo, vira CONFERIR pelo prazo
        if (!doContratante) {
          const feito = await naMesma(deps, c, ids, async (tx, atual) => {
            if (atual.copia_e_cola) return null; // a emissão já provou o cliente e gravou o QR
            await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'CANCELADA', motivo_cancelamento = 'CLIENTE_DIVERGENTE' WHERE id = $1::uuid AND estado = 'ATIVA'`, [atual.id]);
            await registrarLinha(tx, atual, { tipo: 'CONFERIR', evidencias: evidenciasDe(observada(c), o) }, deps.log);
            return true;
          });
          return feito ? 'CONFERIR' : null;
        }
      }
      const qr = await provedor.qrCode(c.id_externo!, Number(c.valor_centavos)).catch(() => null);
      if (!qr) return NAO_FEITA;
      await naMesma(deps, c, ids, (tx, atual) => tx.query(
        `UPDATE parcela_cobrancas_pix SET copia_e_cola = $2, expira_em = $3 WHERE id = $1::uuid AND copia_e_cola IS NULL`, [atual.id, qr.copiaECola, qr.expiraEm]));
      return 'AGUARDANDO';
    }
  }
}

/**
 * Fecha o item e guarda os ids vistos. Observação completa com decisão: limpa sem_conclusao_desde e limpa acordada_em só
 * se ainda for a lida no início (aviso novo durante a consulta não se perde). Sem conclusão: marca o início e, passadas
 * 24 h, abre CONFERIR (SEM_CONCLUSAO:<acordada_em ou, sem ela, o início>) e solta a acordada. Só CRIANDO, INCERTA e ATIVA
 * têm o prazo; a terminal relida só guarda os ids e desce uma linha PRONTO que a leitura contradiz.
 */
async function fecharItem(deps: DepsPix, c: LinhaCobrancaPix, concluiu: boolean, ids: readonly string[],
  leitura: { o: Observacao; d: Decisao } | null): Promise<boolean> {
  return deps.transacao(async (tx) => {
    const atual = await travarCobranca(tx, c.empresa_id, c.pagamento_id, c.id);
    await guardarIds(tx, atual, ids);
    // Leitura que contradiz a linha PRONTO (r10 nº 2): sob a trava da cobrança (a mesma do clique), desce a CONFERIR com
    // revisão nova; o clique que leu antes e grava depois recusa pela revisão (REVISAO_MUDOU).
    const desceu = leitura !== null && atual.estado === c.estado && atual.id_externo === c.id_externo
      && await descerSeContradiz(tx, atual, c, leitura, deps.log);
    if (leitura !== null && atual.id_externo === c.id_externo) await anotarValorDevolvido(tx, atual, valorDevolvidoDe(leitura.o));
    // Terminal (relida, ou que saiu da leitura no meio): nada de prazo.
    if (!ESTADOS_LIDOS.has(atual.estado)) return desceu;
    if (concluiu) {
      await tx.query(`UPDATE parcela_cobrancas_pix SET sem_conclusao_desde = NULL,
                        acordada_em = CASE WHEN acordada_em IS NOT DISTINCT FROM $2::timestamptz THEN NULL ELSE acordada_em END WHERE id = $1::uuid`,
        [atual.id, c.acordada_em]);
      return desceu;
    }
    const desde = atual.sem_conclusao_desde ?? (await tx.query<{ sem_conclusao_desde: string }>(
      `UPDATE parcela_cobrancas_pix SET sem_conclusao_desde = clock_timestamp() WHERE id = $1::uuid RETURNING ${ISO('sem_conclusao_desde')}`,
      [atual.id])).rows[0].sem_conclusao_desde;
    const vencido = deps.agora().getTime() - new Date(desde).getTime() >= PRAZO_SEM_CONCLUSAO_MS;
    if (vencido) {
      await registrarLinha(tx, atual, { tipo: 'CONFERIR', evidencias: [`SEM_CONCLUSAO:${atual.acordada_em ?? desde}`] }, deps.log);
      await tx.query(`UPDATE parcela_cobrancas_pix SET acordada_em = NULL WHERE id = $1::uuid`, [atual.id]);
      return true;
    }
    return desceu;
  });
}

/**
 * Lê uma cobrança (empresa já comprovada pelo chamador). A consulta usa a credencial mais nova da MESMA conta
 * (credencialDaConta): a devolução depois da reconexão não se perde. Sem credencial viva = sem conclusão.
 * Terminal (ESTADOS_RELIDOS): só com a conta conectada agora, e só NADA ou CONFERIR. Quem chama decide a vez dela.
 */
export async function conciliarCobranca(deps: DepsPix, empresaId: string, cobrancaId: string): Promise<ResultadoConciliacao> {
  const lido = await deps.transacao(async (tx) => {
    if (!await pixProvedorInstalado(tx)) return null;
    const c = await lerCobranca(tx, empresaId, cobrancaId);
    const conexao = c ? await conexaoPorId(tx, empresaId, c.conexao_id) : null;
    if (!c || !conexao || !(ESTADOS_LIDOS.has(c.estado) || ESTADOS_RELIDOS.has(c.estado))) return null;
    const fonte = await credencialDaConta(tx, conexao);
    if (ESTADOS_RELIDOS.has(c.estado) && fonte?.estado !== 'ATIVA') return null;
    return { c, conhecidos: await idsConhecidos(tx, c), fonte };
  });
  if (!lido) return 'SEM_ACAO';
  const { c } = lido;
  const agora = deps.agora();
  if (c.estado === 'CRIANDO' && agora.getTime() - new Date(c.criado_em).getTime() < CRIANDO_PARADO_MS) return 'AGUARDANDO';
  let provedor: ProvedorPix | null = null;
  try { provedor = lido.fonte ? provedorDaConexao(lido.fonte, deps) : null; } catch { provedor = null; }
  const o = provedor ? await observar(provedor, c, lido.conhecidos) : naoObservada;
  const d = ESTADOS_RELIDOS.has(c.estado) ? decidirEncerrada(observada(c), o) : decidir(observada(c), o, agora);
  // Sem provedor nada é registrado: a observação vazia nunca abre linha nem conclui.
  const ids = idsDaCobranca(c.id, o);
  const r = provedor ? await aplicar(deps, c, provedor, d, ids, o) : 'AGUARDANDO';
  if (r === null) return 'SEM_ACAO'; // mudou no meio: a próxima rodada observa de novo
  const concluiu = Boolean(provedor) && completa(o) && d.acao !== 'INCONCLUSIVO' && r !== NAO_FEITA;
  if (d.acao !== 'LIGAR' && await fecharItem(deps, c, concluiu, ids, provedor ? { o, d } : null)) return 'CONFERIR';
  return r === NAO_FEITA ? 'AGUARDANDO' : r;
}

type Prazo = { esgotado: () => boolean };
const relogioDe = (deps: DepsPix) => deps.relogioMs ?? (() => performance.now());
function prazoDe(deps: DepsPix, ms: number): Prazo {
  const relogio = relogioDe(deps);
  const inicio = relogio();
  return { esgotado: () => relogio() - inicio >= ms };
}

type EventoPix = { id: string; conexao_id: string; evento_id: string; tipo: string | null; pagamento_externo_id: string | null; referencia: string | null };

/** Mesma conta da versão que recebeu o aviso (empresa, provedor, ambiente e conta_id), qualquer versão dela. */
const DA_MESMA_CONTA = `JOIN empresa_pix_provedor d ON d.id = c.conexao_id
  JOIN empresa_pix_provedor r ON r.id = $2::uuid AND r.empresa_id = d.empresa_id AND r.provedor = d.provedor AND r.ambiente = d.ambiente AND r.conta_id = d.conta_id`;

/**
 * Um aviso, só banco: liga TODAS as cobranças da mesma conta pelo id gravado, por id já descoberto ou pela referência
 * (travadas em ordem de id, cada uma com o seu pagamento antes). Não liga = DESCARTADO. Tipo normal com o id gravado (ou
 * sem id ainda em CRIANDO/INCERTA) numa única cobrança lida pela rotina só acorda; qualquer outra coisa (inclusive aviso
 * cruzado, que liga duas, e todo aviso de cobrança terminal) abre CONFERIR com AVISO:<evento> em cada uma. Só a cobrança
 * lida pela rotina é acordada; todas sobem o contador. Tudo na mesma transação, com a conclusão do aviso; erro deixa o
 * aviso PENDENTE.
 */
async function tratarAviso(tx: DbExecutor, empresaId: string, ev: EventoPix, log?: DepsPix['log']) {
  await escopoPix(tx, empresaId);
  const ligadas = (await tx.query<{ id: string; pagamento_id: string }>(
    `SELECT c.id::text, c.pagamento_id::text FROM parcela_cobrancas_pix c ${DA_MESMA_CONTA}
      WHERE c.empresa_id = $1::uuid AND (c.id_externo = $3 OR c.id = $4::uuid
            OR ($3::text IS NOT NULL AND EXISTS (SELECT 1 FROM pix_cobranca_vistos v WHERE v.cobranca_id = c.id AND v.tipo = 'ID' AND v.valor = $3::text)))
      ORDER BY c.id`,
    [empresaId, ev.conexao_id, ev.pagamento_externo_id, ev.referencia])).rows;
  const cruzado = ligadas.length > 1;
  for (const ligada of ligadas) {
    const c = await travarCobranca(tx, empresaId, ligada.pagamento_id, ligada.id);
    const lida = ESTADOS_LIDOS.has(c.estado);
    const semIdAinda = !c.id_externo && (c.estado === 'CRIANDO' || c.estado === 'INCERTA');
    const doId = c.id_externo !== null && c.id_externo === ev.pagamento_externo_id;
    // Id de uma cobrança com referência de outra nunca é normal; aviso de cobrança terminal vai direto à equipe.
    const outraReferencia = ev.referencia !== null && ev.referencia !== c.id;
    const normal = lida && !cruzado && TIPOS_NORMAIS.has(ev.tipo ?? '') && (semIdAinda || doId) && !outraReferencia;
    if (!normal) await registrarLinha(tx, c, { tipo: 'CONFERIR', evidencias: [`AVISO:${ev.evento_id}`] }, log);
    // Todo aviso ligado sobe o contador (G3: o clique compara o número gravado na sugestão); só a lida é acordada. A terminal
    // vai para a frente da releitura, na mesma rodada: o que o aviso conta entra na MESMA linha, e não numa segunda linha
    // depois que a equipe já conferiu esta.
    await tx.query(`UPDATE parcela_cobrancas_pix SET avisos_ligados = avisos_ligados + 1,
                      acordada_em = CASE WHEN $2 THEN clock_timestamp() ELSE acordada_em END,
                      consultado_em = CASE WHEN $2 THEN consultado_em ELSE to_timestamp(0) END WHERE id = $1::uuid`, [c.id, lida]);
  }
  await tx.query(`UPDATE pix_provedor_eventos SET estado = $2, tentado_em = clock_timestamp(), processado_em = clock_timestamp()
                   WHERE id = $1::uuid AND estado = 'PENDENTE'`, [ev.id, ligadas.length ? 'PROCESSADO' : 'DESCARTADO']);
}

/** Avisos pendentes da empresa (fila por tentado_em, avançado também na falha). O primeiro sempre é tentado. */
export async function processarEventosPendentes(deps: DepsPix, empresaId: string, limite = 50, prazo: Prazo = prazoDe(deps, ORCAMENTO_EMPRESA_MS), antesDeCada?: () => Promise<void>) {
  const eventos = await deps.transacao(async (tx) => {
    await escopoPix(tx, empresaId);
    return (await tx.query<EventoPix>(
      `SELECT id::text, conexao_id::text, evento_id, tipo, pagamento_externo_id, referencia::text FROM pix_provedor_eventos
        WHERE empresa_id = $1::uuid AND estado = 'PENDENTE' ORDER BY tentado_em, recebido_em, id LIMIT $2`, [empresaId, limite])).rows;
  });
  let processados = 0;
  for (const [i, ev] of eventos.entries()) {
    if (i > 0 && prazo.esgotado()) { deps.log?.('pix_parcela_empresa_no_limite', {}); break; }
    await antesDeCada?.();
    try {
      await deps.transacao((tx) => tratarAviso(tx, empresaId, ev, deps.log));
      processados += 1;
    } catch (e) {
      if (e instanceof RodadaPerdida) throw e;
      deps.log?.('pix_parcela_aviso_erro', { codigo: String((e as { code?: unknown })?.code ?? 'ERRO') });
      await deps.transacao(async (tx) => {
        await escopoPix(tx, empresaId);
        await tx.query(`UPDATE pix_provedor_eventos SET tentado_em = clock_timestamp() WHERE id = $1::uuid AND estado = 'PENDENTE'`, [ev.id]);
      }).catch(() => undefined);
    }
  }
  return processados;
}

const daEmpresa = (filtro: string) => `SELECT id::text FROM parcela_cobrancas_pix WHERE empresa_id = $1::uuid AND ${filtro} ORDER BY consultado_em, id LIMIT $2`;
/** Filas de cobranças, na ordem: as lidas acordadas por aviso, todas as lidas (CRIANDO, INCERTA, ATIVA) e as terminais na vez de reler. */
const FILAS = [daEmpresa(`${LIDA} AND acordada_em IS NOT NULL`), daEmpresa(LIDA), `SELECT c.id::text ${ENCERRADAS_NA_VEZ} ORDER BY c.consultado_em, c.id LIMIT $2`];
/** Fração acumulada do orçamento ao fim de cada fila (avisos e as três de cobranças): o que uma não usa passa adiante. */
const FATIAS_DO_ORCAMENTO = [0.3, 0.6, 0.9, 1] as const;

/**
 * Rodada de uma empresa: avisos, as três filas de cobranças e o apagamento da credencial drenada. Cada fila tem a sua
 * fatia e sempre tenta ao menos um item; consultado_em avança ANTES de cada tentativa (nada depende de memória).
 */
export async function conciliarEmpresa(deps: DepsPix, empresaId: string, limite = 50, orcamentoMs = ORCAMENTO_EMPRESA_MS, antesDeCada?: () => Promise<void>) {
  const relogio = relogioDe(deps);
  const inicio = relogio();
  const fatia = (i: number): Prazo => ({ esgotado: () => relogio() - inicio >= orcamentoMs * FATIAS_DO_ORCAMENTO[i] });
  await processarEventosPendentes(deps, empresaId, limite, fatia(0), antesDeCada);
  const resultados: ResultadoConciliacao[] = [];
  const vistos = new Set<string>();
  let n = -1;
  for (const fila of FILAS) {
    n += 1;
    const ids = await deps.transacao(async (tx) => {
      await escopoPix(tx, empresaId);
      return (await tx.query<{ id: string }>(fila, [empresaId, limite])).rows.map((r) => r.id).filter((id) => !vistos.has(id));
    });
    for (const [i, id] of ids.entries()) {
      if (i > 0 && fatia(n + 1).esgotado()) { deps.log?.('pix_parcela_empresa_no_limite', {}); break; }
      await antesDeCada?.();
      vistos.add(id);
      try {
        await deps.transacao(async (tx) => {
          await escopoPix(tx, empresaId);
          await tx.query(`UPDATE parcela_cobrancas_pix SET consultado_em = clock_timestamp() WHERE id = $1::uuid AND empresa_id = $2::uuid`, [id, empresaId]);
        });
        resultados.push(await conciliarCobranca({ ...deps, esgotado: prazoDe(deps, PRAZO_ITEM_MS).esgotado }, empresaId, id));
      } catch (e) {
        if (e instanceof RodadaPerdida) throw e;
        deps.log?.('pix_parcela_conciliacao_erro', { cobrancaId: id, codigo: String((e as { code?: unknown })?.code ?? 'erro') });
      }
    }
  }
  await antesDeCada?.();
  await deps.transacao((tx) => apagarCredenciaisDrenadas(tx, empresaId));
  return resultados;
}

/** Prazo da reserva da rodada de uma empresa (renovado antes de cada item): processo que cai deixa a reserva vencer sozinha. */
export const RESERVA_RODADA_MS = 5 * 60_000;
/** Rodadas seguidas que um mesmo dono faz quando chegam avisos durante a rodada (depois, o ciclo periódico continua). */
export const RODADAS_SEGUIDAS_MAX = 3;

/**
 * Reserva a rodada da empresa no banco (transação curta; a rede roda fora dela). Ocupada por outra rodada viva: registra
 * o pedido (pedida_em) para o dono rodar de novo ao terminar, então o aviso que chegou no meio não é esquecido.
 */
async function reservarRodada(deps: DepsPix, empresaId: string, dono: string) {
  return deps.transacao(async (tx) => {
    const r = await tx.query(
      `INSERT INTO pix_conciliacao_rodadas (empresa_id, dono, reservada_ate, pedida_em)
       VALUES ($1::uuid, $2::uuid, clock_timestamp() + make_interval(secs => $3), NULL)
       ON CONFLICT (empresa_id) DO UPDATE SET dono = EXCLUDED.dono, reservada_ate = EXCLUDED.reservada_ate, pedida_em = NULL
        WHERE pix_conciliacao_rodadas.dono IS NULL OR pix_conciliacao_rodadas.reservada_ate < clock_timestamp()
       RETURNING 1`, [empresaId, dono, RESERVA_RODADA_MS / 1000]);
    if (r.rows.length) return true;
    // A linha ficou travada pelo ON CONFLICT: o dono, ao terminar (FOR UPDATE), vê o pedido.
    await tx.query(`UPDATE pix_conciliacao_rodadas SET pedida_em = clock_timestamp() WHERE empresa_id = $1::uuid AND dono IS NOT NULL`, [empresaId]);
    return false;
  });
}

/** Fim da rodada: com pedido pendente (e vez sobrando) renova a reserva e roda de novo; senão libera e marca o fim. */
async function encerrarRodada(deps: DepsPix, empresaId: string, dono: string, podeRepetir: boolean) {
  return deps.transacao(async (tx) => {
    const r = (await tx.query<{ pedida: boolean }>(
      `SELECT pedida_em IS NOT NULL AS pedida FROM pix_conciliacao_rodadas WHERE empresa_id = $1::uuid AND dono = $2::uuid FOR UPDATE`, [empresaId, dono])).rows[0];
    if (!r) return 'FIM' as const; // a reserva venceu e outra rodada a tomou: ela segue.
    if (r.pedida && podeRepetir) {
      await tx.query(`UPDATE pix_conciliacao_rodadas SET pedida_em = NULL, reservada_ate = clock_timestamp() + make_interval(secs => $2)
                        WHERE empresa_id = $1::uuid`, [empresaId, RESERVA_RODADA_MS / 1000]);
      return 'DE_NOVO' as const;
    }
    await tx.query(`UPDATE pix_conciliacao_rodadas SET dono = NULL, reservada_ate = NULL, concluida_em = clock_timestamp() WHERE empresa_id = $1::uuid`, [empresaId]);
    return 'FIM' as const;
  });
}

const POSSE_DA_RODADA =
  `SELECT 1 FROM pix_conciliacao_rodadas WHERE empresa_id = $1::uuid AND dono = $2::uuid AND reservada_ate > clock_timestamp() FOR SHARE`;

/**
 * Rodada da empresa com reserva no banco: uma por empresa por vez, entre processos e instâncias. Ocupada = 'OCUPADA' (o
 * pedido fica para o dono). A reserva vence sozinha se o processo cair. Usada pelo aviso (webhook) e pelo ciclo.
 */
export async function conciliarEmpresaReservada(deps: DepsPix, empresaId: string, limite = 50, orcamentoMs = ORCAMENTO_EMPRESA_MS) {
  const dono = randomUUID();
  if (!await reservarRodada(deps, empresaId, dono)) return 'OCUPADA' as const;
  // Toda transação da rodada começa conferindo a posse (FOR SHARE, primeira trava): perdida no meio do item, nada é gravado.
  const comPosse: DepsPix = { ...deps, transacao: (trabalho) => deps.transacao(async (tx) => {
    if (!(await tx.query(POSSE_DA_RODADA, [empresaId, dono])).rows.length) throw new RodadaPerdida();
    return trabalho(tx);
  }) };
  const manter = async () => {
    const minha = await deps.transacao(async (tx) => (await tx.query(
      `UPDATE pix_conciliacao_rodadas SET reservada_ate = clock_timestamp() + make_interval(secs => $3) WHERE empresa_id = $1::uuid AND dono = $2::uuid RETURNING 1`,
      [empresaId, dono, RESERVA_RODADA_MS / 1000])).rows.length > 0);
    if (!minha) throw new RodadaPerdida();
  };
  for (let rodada = 1; ; rodada += 1) {
    try {
      await conciliarEmpresa(comPosse, empresaId, limite, orcamentoMs, manter);
    } catch (e) {
      if (e instanceof RodadaPerdida) { deps.log?.('pix_parcela_rodada_perdida', {}); return 'PERDIDA' as const; }
      await encerrarRodada(deps, empresaId, dono, false).catch(() => undefined);
      throw e;
    }
    if (await encerrarRodada(deps, empresaId, dono, rodada < RODADAS_SEGUIDAS_MAX) === 'FIM') return 'RODOU' as const;
  }
}

/** r25 P2: empresas lidas por ciclo, no máximo (o rodízio persistente leva o resto aos ciclos seguintes). */
export const LOTE_CICLO = 25;

/**
 * r26 P2: a seleção do ciclo lê SÓ a fila pix_conciliacao_rodadas (uma linha por empresa, criada pelo gatilho da conexão
 * da 166; reconexões não acrescentam linha) pelo índice kidmais166_rodadas_fila, na ordem do rodízio (nunca rodou
 * primeiro, depois a rodada concluída há mais tempo), e para no LIMIT: o histórico de rotas não é lido. Empresa com
 * rodada viva de outro processo fica de fora (o dono dela marca concluida_em ao terminar); reserva vencida volta à fila
 * na posição dela. Exportada para o teste conferir o plano.
 */
// r27 P2: duas buscas limitadas, cada uma pelo seu índice parcial, sem percorrer as reservas vivas: (1) as livres
// (dono NULL) na ordem do rodízio, pelo kidmais166_rodadas_fila; (2) as reservas já vencidas, pelo
// kidmais166_rodadas_reservadas (reservada_ate <= o instante do comando; statement_timestamp, STABLE, pode ser condição
// do índice, ao contrário de clock_timestamp). Cada uma para no LIMIT; a união (no máximo 2 × lote) volta à ordem do
// rodízio e é cortada no lote. Reserva viva não é lida por nenhuma das duas.
// Colunas qualificadas no ORDER BY: sem o "c." o nome empresa_id seria o da saída (texto) e a ordem não seguiria o índice.
export const SELECAO_DO_CICLO = `SELECT f.empresa_id::text AS empresa_id FROM (
    (SELECT c.empresa_id, c.concluida_em FROM pix_conciliacao_rodadas c WHERE c.dono IS NULL
      ORDER BY c.concluida_em NULLS FIRST, c.empresa_id LIMIT $1)
    UNION ALL
    (SELECT c.empresa_id, c.concluida_em FROM pix_conciliacao_rodadas c WHERE c.dono IS NOT NULL AND c.reservada_ate <= statement_timestamp()
      ORDER BY c.reservada_ate LIMIT $1)
  ) f
  ORDER BY f.concluida_em NULLS FIRST, f.empresa_id LIMIT $1`;

/**
 * A empresa tem trabalho? Cada parte pelo seu índice parcial da 166: cobranças em leitura (kidmais166_cobranca_abertas),
 * avisos pendentes (kidmais166_eventos_pendentes) e, r27 P2, conexões desconectadas com credencial ainda por apagar
 * (kidmais166_provedor_drenando): as versões já drenadas de muitas reconexões não são lidas. Por último, só sem nada disso,
 * as terminais na vez de reler. Exportada para o teste do plano.
 */
export const CHECAGEM_DE_TRABALHO = `SELECT 1 FROM parcela_cobrancas_pix WHERE empresa_id = $1::uuid AND ${LIDA}
           UNION ALL SELECT 1 FROM pix_provedor_eventos WHERE empresa_id = $1::uuid AND estado = 'PENDENTE'
           UNION ALL SELECT 1 FROM empresa_pix_provedor WHERE empresa_id = $1::uuid AND estado = 'DESCONECTADA' AND credencial_cifrada IS NOT NULL
           UNION ALL SELECT 1 ${ENCERRADAS_NA_VEZ}
           LIMIT 1`;

/**
 * Ciclo das empresas com rota (rotas nunca são apagadas) que têm trabalho: cobrança lida pela rotina (CRIANDO, INCERTA,
 * ATIVA), aviso PENDENTE, credencial de conexão desconectada ainda por apagar ou cobrança terminal na vez de reler. Sem a
 * 166: nada.
 *
 * r25 P2 (trabalho limitado): o orçamento do ciclo começa ANTES da seleção e vale para ela e para as rodadas. A seleção lê
 * só um LOTE da fila das empresas conectadas (SELECAO_DO_CICLO, r26: pelo índice da fila, sem ler as rotas), na ordem do
 * rodízio persistente (concluida_em, nunca rodou primeiro; empresa com rodada viva de outro processo fica de fora, porque é
 * o dono dela que a marca ao terminar e ela não pode ocupar a frente a cada ciclo). Cada empresa do lote é conferida com o escopo dela (RLS forçada: uma
 * consulta única sobre todas as empresas não passaria pela política de cada uma sem mudar a 166) numa consulta curta pelos
 * índices da 166; a que tem trabalho roda na hora; a que não tem vai para o FIM do rodízio (concluida_em = agora, sem
 * tocar na reserva de outra rodada viva), então uma empresa drenada custa uma consulta por volta completa, não uma por
 * ciclo, e a empresa ativa no fim da ordem recebe a vez em no máximo ceil(empresas / LOTE_CICLO) ciclos. Esgotado o
 * orçamento, as empresas do lote ainda não vistas ficam onde estão (vêm primeiro no próximo ciclo).
 * Devolve quantas empresas com trabalho foram encontradas neste ciclo.
 */
export async function cicloPixParcelas(deps: DepsPix, prazoTotalMs = PRAZO_RODADA_MS, orcamentoMs = ORCAMENTO_EMPRESA_MS, lote = LOTE_CICLO) {
  const prazo = prazoDe(deps, prazoTotalMs);
  const candidatas = await deps.transacao(async (tx) => {
    if (!await pixProvedorInstalado(tx)) return [] as string[];
    return (await tx.query<{ empresa_id: string }>(SELECAO_DO_CICLO, [lote])).rows.map((r) => r.empresa_id);
  });
  let comTrabalho = 0;
  for (const [i, empresa] of candidatas.entries()) {
    if (i > 0 && prazo.esgotado()) { deps.log?.('pix_parcela_empresa_no_limite', {}); break; }
    try {
      const tem = await deps.transacao(async (tx) => {
        await escopoPix(tx, empresa);
        const achou = (await tx.query(CHECAGEM_DE_TRABALHO, [empresa])).rows.length > 0;
        // Nada a ler: vai para o fim do rodízio (a reserva de uma rodada viva de outro processo não é tocada). Reserva VENCIDA
        // é solta junto: presa, a empresa seguiria entre as vencidas mais antigas e tomaria o lote delas em todo ciclo.
        if (!achou) await tx.query(
          `INSERT INTO pix_conciliacao_rodadas (empresa_id, concluida_em) VALUES ($1::uuid, clock_timestamp())
           ON CONFLICT (empresa_id) DO UPDATE SET concluida_em = clock_timestamp(), dono = NULL, reservada_ate = NULL
            WHERE pix_conciliacao_rodadas.dono IS NULL OR pix_conciliacao_rodadas.reservada_ate < clock_timestamp()`, [empresa]);
        return achou;
      });
      if (!tem) continue;
      comTrabalho += 1;
      // A rodada marca concluida_em ao terminar (também no erro); OCUPADA: o dono marca.
      await conciliarEmpresaReservada(deps, empresa, 50, orcamentoMs);
    } catch (e) {
      deps.log?.('pix_parcela_ciclo_erro', { codigo: String((e as { code?: unknown })?.code ?? 'erro') });
    }
  }
  return comTrabalho;
}
