import type { DbExecutor } from '../../db/contracts.ts';
import type { RevisaoNome } from './webhook.ts';

function escopo(env: NodeJS.ProcessEnv) {
  const ambiente = env.KIDMAIS_DEPLOY_ENV;
  const app = env.META_APP_ID?.trim();
  return (ambiente === 'production' || ambiente === 'staging') && app && /^\d{1,32}$/.test(app)
    ? [ambiente.toUpperCase(), app] : null;
}

// Um lote = um comando atômico. Não inferir a empresa pelo nome nem só pelo final do número.
// Se não houver conexão inequívoca (ex.: número do OTP), só o painel de plataforma pode ler.
export async function salvarRevisoes(tx: DbExecutor, itens: RevisaoNome[], env = process.env) {
  const alvo = escopo(env);
  if (!alvo) throw new Error('META_ESCOPO_INDISPONIVEL');
  await tx.query(`
    WITH lote AS (
      SELECT DISTINCT ON (waba, numero) *
      FROM jsonb_to_recordset($3::jsonb) AS r(waba text, numero text, nome text, decisao text, motivo text, instante bigint)
      ORDER BY waba, numero, instante DESC, (decisao IN ('APPROVED','REJECTED')) DESC
    )
    INSERT INTO whatsapp_revisoes_nome AS anterior
      (ambiente,app_id,waba_id,numero,conexao_id,empresa_id,nome,decisao,motivo,instante)
    SELECT $1,$2,r.waba,r.numero,c.id,c.empresa_id,r.nome,r.decisao,r.motivo,to_timestamp(r.instante)
    FROM lote r LEFT JOIN LATERAL (
      SELECT id,empresa_id,count(*) OVER () AS total FROM whatsapp_conexoes
      WHERE ambiente=$1 AND meta_app_id=$2 AND waba_id=r.waba AND status='CONFIGURADA'
        AND empresa_id IS NOT NULL AND criada_em <= to_timestamp(r.instante)
        AND regexp_replace(numero_exibicao,'[^0-9]','','g')=r.numero
    ) c ON c.total=1
    ON CONFLICT (ambiente,app_id,waba_id,numero) DO UPDATE SET
      conexao_id=excluded.conexao_id,empresa_id=excluded.empresa_id,nome=excluded.nome,
      decisao=excluded.decisao,motivo=excluded.motivo,instante=excluded.instante
    WHERE anterior.instante < excluded.instante OR (anterior.instante=excluded.instante
      AND anterior.decisao IN ('DEFERRED','PENDING') AND excluded.decisao IN ('APPROVED','REJECTED'))`,
    [...alvo, JSON.stringify(itens)]);
}

export type ResultadoNome = Pick<RevisaoNome, 'nome' | 'decisao' | 'motivo'> & { final: string; data: string };
const colunas = `r.nome,r.decisao,r.motivo,right(r.numero,4) AS final,
  to_char(r.instante AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS data`;

async function disponivel(tx: DbExecutor) {
  return (await tx.query<{ pronta: boolean }>("SELECT to_regclass('whatsapp_revisoes_nome') IS NOT NULL AS pronta")).rows[0]?.pronta;
}

export async function revisaoDaConexao(tx: DbExecutor, empresa: string, conexao: string, env = process.env) {
  const alvo = escopo(env);
  if (!alvo || !await disponivel(tx)) return null;
  return (await tx.query<ResultadoNome>(`SELECT ${colunas} FROM whatsapp_revisoes_nome r
    JOIN whatsapp_conexoes c ON c.id=r.conexao_id AND c.empresa_id=r.empresa_id AND c.ambiente=r.ambiente
      AND c.meta_app_id=r.app_id AND c.waba_id=r.waba_id AND c.status='CONFIGURADA'
      AND regexp_replace(c.numero_exibicao,'[^0-9]','','g')=r.numero
    WHERE r.ambiente=$1 AND r.app_id=$2 AND r.empresa_id=$3 AND r.conexao_id=$4`,
    [...alvo, empresa, conexao])).rows[0] ?? null;
}

// Exclusivo do resumo com concessão de desenvolvedor validada na mesma transação.
export async function revisoesDaPlataforma(tx: DbExecutor, env = process.env) {
  const alvo = escopo(env);
  if (!alvo || !await disponivel(tx)) return null;
  return (await tx.query<ResultadoNome>(`SELECT ${colunas} FROM whatsapp_revisoes_nome r
    WHERE r.ambiente=$1 AND r.app_id=$2 ORDER BY r.instante DESC, r.numero LIMIT 20`, alvo)).rows;
}
