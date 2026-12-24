import { withTransacaoLeitura } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { consultarSessao } from '../autenticacao/service';
import { provarTenantParaLeitura } from '../saas/provar-tenant';
import { validarAmbienteFesta } from '../festas/ambiente';
import { exigir, FestaError } from '../festas/domain';
import { dataCalendarioSql } from '../contratos/services/lista-contratos';
import { localSaoPaulo } from './domain';
import { agruparFestas, MSG_PERIODO_INVALIDO, pacoteDaLinha, periodoDaLista, type FestaDaLista, type FestasDepois, type Linha } from './lista-festas';
import type { Regra } from './regra-calculo';
import { regrasDosPacotes, sugestaoInstalada } from './sugestao.service';
export type { FestaDaLista } from './lista-festas';
import type { Contexto } from './service';

/**
 * Página Equipes (M02-F1b): próximas festas da empresa com a situação da equipe. SÓ LEITURA.
 *
 * Mesma ordem da leitura da tela da festa (F1, lib/equipe/service.ts): ambiente das Festas → sessão → tenant
 * comprovado (a empresa vem sempre do vínculo autenticado) → tabelas da 167 presentes (senão o mesmo 503 da F1) →
 * FESTA_CONSULTAR → leitura. Tudo numa transação de leitura (withTransacaoLeitura, REPEATABLE READ READ ONLY) com a
 * prova de tenant sem trava (provarTenantParaLeitura): sessão, vínculo, capacidade e lista no mesmo instantâneo, sem
 * serializar duas aberturas da página da mesma empresa (r7 do Astra, P3).
 *
 * Diferenças deliberadas em relação à tela da festa:
 * - Não chama a retomada nem grava evento: a lista exclui ANTES da agregação as festas removidas e as de contratação
 *   cancelada (as únicas que a retomada encerraria), então o que sobra já é o estado correto mesmo depois de uma pausa
 *   da chave (parecer r6 do Astra, item 2).
 * - Uma consulta em lote pela cadeia festa → contrato → fechamento (fe.empresa_id = empresa comprovada), repetindo a
 *   empresa nas junções de vagas, designações, estabelecimento e salão. Só os campos exibidos saem do snapshot: nenhum
 *   valor, chave Pix, documento ou dado comercial; nenhum campo de dinheiro, para nenhum perfil.
 */

/** Mesmo texto da F1 (lib/equipe/service.ts, abrir) para chave ligada sem a migration 167. */
export const MSG_EQUIPE_INDISPONIVEL = 'A equipe da festa ainda não está disponível.';
/**
 * Teto de festas por resposta (o período já tem teto de 180 dias); `limitada` avisa quando ele é atingido. O teto vale
 * para as festas que passam no filtro: com "só incompletas", a leitura percorre o período em lotes, na mesma ordem
 * estável, até a 301ª pendente ou o fim do período (r7 do Astra, P2: 300 completas não escondem a pendente).
 */
export const LIMITE_FESTAS = 300;

export type FiltroLista = { de?: string | null; ate?: string | null; soIncompletas?: boolean };

async function schemaInstalado(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.festa_equipe_eventos') IS NOT NULL AS ok")).rows[0]?.ok === true;
}

// Dia civil que existe (r15 do Astra, P2-1): a mesma regra da lista de contratos sobre os dez primeiros caracteres da data do
// snapshot, sem cast que lance erro. Dia impossível (2028-02-30) ou texto malformado fica fora da lista e da conta das festas
// depois; timestamp com prefixo válido continua valendo. A comparação textual do período fica ao lado, igual a antes.
const DIA_EXISTE = `(${dataCalendarioSql("left(v.snapshot#>>'{evento,data}', 10)")}) IS NOT NULL`;

// $1 empresa comprovada, $2 início e $3 fim do período (datas locais), $4 festas por lote e $5 festas já lidas (ordem estável:
// data, início e id; o instantâneo único da transação de leitura mantém os lotes coerentes).
export const SQL_LISTA_FESTAS = `WITH periodo AS (
  SELECT f.id AS festa_id, fe.estabelecimento_id, fe.salao_id,
    left(v.snapshot#>>'{evento,data}', 10) AS evento_data,
    v.snapshot#>>'{evento,horarioInicio}' AS horario_inicio,
    v.snapshot#>>'{evento,horarioFim}' AS horario_fim,
    v.snapshot#>>'{evento,pacote,nome}' AS pacote,
    v.snapshot#>>'{evento,pacote,id}' AS pacote_id,
    v.snapshot#>'{evento,convidados}' AS convidados,
    v.snapshot#>>'{aniversariante,nome}' AS aniversariante_nome,
    v.snapshot#>>'{aniversariante,idadeNoEvento}' AS aniversariante_idade,
    v.snapshot#>>'{aniversariante,dataNascimento}' AS aniversariante_nascimento,
    (SELECT a.data_nascimento::text FROM aniversariantes a WHERE a.id = fe.aniversariante_id AND a.cliente_id = fe.cliente_id) AS nascimento_crm,
    e.nome AS estabelecimento, s.nome AS salao
  FROM festas f
  JOIN contratos co ON co.id = f.contrato_id AND co.status <> 'CANCELADO'
  JOIN fechamentos fe ON fe.id = co.fechamento_id AND fe.empresa_id = $1::uuid
  JOIN contrato_fluxos cf ON cf.contrato_id = f.contrato_id
  JOIN contrato_versoes v ON v.id = cf.versao_vigente_id AND v.contrato_id = f.contrato_id
  LEFT JOIN estabelecimentos e ON e.empresa_id = $1::uuid AND e.id = fe.estabelecimento_id
  LEFT JOIN agenda_saloes s ON s.empresa_id = $1::uuid AND s.id = fe.salao_id
  WHERE f.invalidada_em IS NULL
    AND left(v.snapshot#>>'{evento,data}', 10) BETWEEN $2::text AND $3::text
    AND ${DIA_EXISTE}
  ORDER BY evento_data, horario_inicio NULLS LAST, f.id
  LIMIT $4 OFFSET $5
)
SELECT p.*, va.id AS vaga_id, va.funcao, va.ref_data::text AS ref_data, to_char(va.ref_inicio, 'HH24:MI') AS ref_inicio, to_char(va.ref_fim, 'HH24:MI') AS ref_fim,
  va.ref_estabelecimento_id, va.ref_salao_id,
  CASE WHEN va.id IS NULL THEN NULL ELSE EXISTS (
    SELECT 1 FROM festa_designacoes d WHERE d.empresa_id = $1::uuid AND d.vaga_id = va.id AND d.fim_vigencia IS NULL
  ) END AS tem_titular
FROM periodo p
LEFT JOIN festa_vagas va ON va.empresa_id = $1::uuid AND va.festa_id = p.festa_id AND va.encerrada_em IS NULL
ORDER BY p.evento_data, p.horario_inicio NULLS LAST, p.festa_id, va.inicio, va.id`;

// M02-F1c.5: festas DEPOIS do período, com os mesmos critérios de visibilidade da lista acima (o teste compara os dois textos).
// Só contagem e data, para a página não parecer vazia quando as festas são mais adiante. Não depende do filtro de pendências
// (a sugestão não é calculada para elas). $1 empresa comprovada, $2 fim efetivo do período (já com o teto de 180 dias).
export const SQL_FESTAS_DEPOIS = `SELECT count(*)::int AS festas, min(left(v.snapshot#>>'{evento,data}', 10)) AS proxima
  FROM festas f
  JOIN contratos co ON co.id = f.contrato_id AND co.status <> 'CANCELADO'
  JOIN fechamentos fe ON fe.id = co.fechamento_id AND fe.empresa_id = $1::uuid
  JOIN contrato_fluxos cf ON cf.contrato_id = f.contrato_id
  JOIN contrato_versoes v ON v.id = cf.versao_vigente_id AND v.contrato_id = f.contrato_id
  WHERE f.invalidada_em IS NULL
    AND left(v.snapshot#>>'{evento,data}', 10) > $2::text
    AND ${DIA_EXISTE}`;

async function festasDepois(tx: DbExecutor, empresaId: string, ate: string): Promise<FestasDepois | null> {
  const r = (await tx.query<{ festas: number; proxima: string | null }>(SQL_FESTAS_DEPOIS, [empresaId, ate])).rows[0];
  return r?.festas && r.proxima ? { festas: r.festas, proxima: r.proxima } : null;
}

/** Período a partir de hoje em São Paulo; data inválida vira 400 com mensagem humana. */
function lerPeriodo(filtro: FiltroLista) {
  try { return periodoDaLista(localSaoPaulo(new Date()).slice(0, 10), filtro.de, filtro.ate); }
  catch { throw new FestaError(MSG_PERIODO_INVALIDO, 400); }
}

export async function consultarFestasDaEquipe(ctx: Contexto, filtro: FiltroLista = {}) {
  return withTransacaoLeitura(async tx => {
    await validarAmbienteFesta(tx);
    const s = await consultarSessao(ctx.token, tx, false);
    const tenant = await provarTenantParaLeitura(tx, s, ctx.empresaSolicitada);
    exigir(await schemaInstalado(tx), MSG_EQUIPE_INDISPONIVEL, 503);
    const caps = (await tx.query<{ capacidade: string }>('SELECT capacidade FROM festa_membership_capacidades WHERE membership_id=$1 AND empresa_id=$2 AND revogado_em IS NULL',
      [tenant.membershipId, tenant.empresaComprovada])).rows.map(r => r.capacidade);
    exigir(caps.includes('FESTA_CONSULTAR'), 'Capacidade necessária: FESTA_CONSULTAR.', 403);
    const periodo = lerPeriodo(filtro);
    // O teto vale para as festas que passam no filtro: lê lotes de LIMITE_FESTAS + 1 festas até achar a 301ª que passa
    // ou acabar o período. Sem filtro, o primeiro lote já decide (como antes).
    const lote = LIMITE_FESTAS + 1;
    const festas: FestaDaLista[] = [];
    // M02-F1c.2: equipe sugerida calculada ANTES do filtro (festa completa com regra pedindo mais entra nas pendências).
    // Catálogo da 169 e da 170 (r2, P2-3 do Astra) conferido uma vez antes de qualquer SQL nas tabelas da regra; sem as duas,
    // a lista fica como na F1b (sem selo e fora do filtro por sugestão).
    // Regras lidas em lote por pacote (cinco consultas, sem juntar com as vagas) e guardadas entre os lotes.
    const regras: Map<string, Regra> | null = await sugestaoInstalada(tx) ? new Map() : null;
    const lidos = new Set<string>();
    for (let lidas = 0; ; lidas += lote) {
      const linhas = (await tx.query<Linha>(SQL_LISTA_FESTAS, [tenant.empresaComprovada, periodo.de, periodo.ate, lote, lidas])).rows;
      if (regras) {
        const novos = [...new Set(linhas.map(pacoteDaLinha).filter((x): x is string => !!x && !lidos.has(x)))];
        if (novos.length) for (const [id, r] of await regrasDosPacotes(tx, tenant.empresaComprovada, novos)) regras.set(id, r);
        for (const id of novos) lidos.add(id);
      }
      const doLote = agruparFestas(linhas, regras);
      festas.push(...(filtro.soIncompletas ? doLote.filter(f => f.pendente) : doLote));
      if (festas.length > LIMITE_FESTAS || doLote.length < lote) break;
    }
    const limitada = festas.length > LIMITE_FESTAS;
    const depois = await festasDepois(tx, tenant.empresaComprovada, periodo.ate);
    return { periodo, soIncompletas: !!filtro.soIncompletas, limitada, festas: festas.slice(0, LIMITE_FESTAS), depois };
  });
}
