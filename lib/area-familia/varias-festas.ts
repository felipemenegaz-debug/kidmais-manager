import type { DbExecutor } from "../db/contracts.ts";
import { SQL_ACESSO_ABERTO, SQL_FECHAMENTO_AREA, SQL_JUNCAO_FESTA, type SessaoArea } from "./acesso.ts";
import { primeiroNome } from "./formato.ts";
import { CODIGO_EMPRESA_AREA, FORMATO_TOKEN_AREA, gerarTokenArea, hashTokenArea } from "./tokens.ts";

/**
 * Várias festas do mesmo contratante (156, D-VF-1..2 de Felipe, 08/12/2026). Só o CONTRATANTE vê, pela mesma entrada,
 * as festas abertas do MESMO cadastro (cliente_id) no MESMO buffet, com contrato assinado. Trocar de festa cria uma
 * sessão "filha" na festa escolhida (origem = a sessão que nasceu do código), com o mesmo "lembrar" e prazo até o da
 * raiz; o banco (gatilhos da 156) confere a filha e derruba tudo junto. Sem a 156 aplicada, a lista fica vazia e a troca
 * responde INDISPONIVEL: nada muda para quem só tem uma festa.
 *
 * Nada de CPF, token ou telefone em log. As funções recebem a transação da rota (lerSessao com `travar`).
 */
export type FestaDoContratante = {
  id: string;
  data: string;
  aniversariante: string;
  atual: boolean;
};

export type TrocaDeFesta =
  | { ok: true; token: string; sessaoId: string; expiraEm: Date; lembrar: boolean }
  | { ok: false; motivo: "RECUSADO" | "INDISPONIVEL" };

/** A 156 está aplicada? (coluna origem_sessao_id no catálogo) */
export async function variasFestasDisponivel(tx: DbExecutor): Promise<boolean> {
  const r = await tx.query<{ ok: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'area_familia_sessoes'
        AND column_name = 'origem_sessao_id') AS ok`,
  );
  return r.rows[0]?.ok === true;
}

/**
 * Festas que a pessoa da sessão (contratante) alcança: mesmo cliente e mesmo buffet, festa válida, contrato não
 * cancelado, área aberta e versão vigente ASSINADA. A festa da sessão entra marcada como atual. Ordem: data da festa.
 */
const SQL_FESTAS_DO_CLIENTE = `
  SELECT f.id::text AS id, fe.data_evento::text AS data, coalesce(v.snapshot #>> '{aniversariante,nome}', '') AS nome
    FROM festa_pessoas eu
    JOIN fechamentos fe ON fe.cliente_id = eu.cliente_id
    JOIN pacotes pac ON pac.id = fe.pacote_id AND pac.empresa_id = eu.empresa_id
    JOIN contratos c ON c.fechamento_id = fe.id AND c.status <> 'CANCELADO'
    JOIN festas f ON f.contrato_id = c.id AND f.invalidada_em IS NULL
    JOIN contrato_fluxos fl ON fl.contrato_id = c.id
    JOIN contrato_versoes v ON v.id = fl.versao_vigente_id AND v.contrato_id = c.id AND v.status = 'ASSINADA'
   WHERE eu.id = $1::uuid AND eu.papel = 'CONTRATANTE' AND eu.removido_em IS NULL AND eu.cliente_id IS NOT NULL
     AND clock_timestamp() < ${SQL_FECHAMENTO_AREA}`;

export async function listarFestasDoContratante(tx: DbExecutor, sessao: SessaoArea): Promise<FestaDoContratante[]> {
  if (sessao.papel !== "CONTRATANTE" || !(await variasFestasDisponivel(tx))) return [];
  const { rows } = await tx.query<{ id: string; data: string; nome: string }>(
    `${SQL_FESTAS_DO_CLIENTE} ORDER BY fe.data_evento, f.id`,
    [sessao.pessoaId],
  );
  return rows.map((r) => ({ id: r.id, data: r.data.slice(0, 10), aniversariante: primeiroNome(r.nome), atual: r.id === sessao.festaId }));
}

/**
 * Troca para a festa `festaId` (outra do mesmo cadastro, ou de volta à festa de origem). Na transação da rota:
 *   0. a rota já chamou travarTrocaDaRaiz antes de lerSessao: trocas da mesma raiz passam uma de cada vez;
 *   1. trava a sessão atual e a raiz (a própria sessão ou a origem dela), ativas e não vencidas;
 *   2. confere de novo, pela pessoa da raiz, que a festa é do mesmo cliente e do mesmo buffet e está aberta;
 *   3. usa o contratante da festa de destino ou o cria (autoria = a pessoa da raiz; o banco aceita só o mesmo cliente);
 *   4. pedido com o cookie da RAIZ quando ela já tem filha ativa: RECUSADO, sem cookie novo (dois pedidos que saíram com o
 *      cookie da raiz: o primeiro vale; se a resposta do segundo chegasse por último, o navegador ficaria com um token
 *      já revogado);
 *   5. derruba a filha ativa da raiz (TROCA_DE_FESTA), cria a filha nova e grava ENTRADA na festa de destino. O índice
 *      único da 156 garante no máximo uma filha ativa por raiz.
 * Toda recusa é a mesma (RECUSADO): não diz se a festa existe. A disponibilidade vem antes do papel: sem a 156, todo
 * mundo recebe INDISPONIVEL.
 */
export async function trocarFesta(tx: DbExecutor, sessao: SessaoArea, festaPedida: string, aparelho: string | null): Promise<TrocaDeFesta> {
  if (!(await variasFestasDisponivel(tx))) return { ok: false, motivo: "INDISPONIVEL" };
  if (sessao.papel !== "CONTRATANTE") return { ok: false, motivo: "RECUSADO" };
  // O validador aceita UUID em maiúsculas; o banco devolve em minúsculas. Normaliza antes de comparar com a festa atual.
  const festaId = festaPedida.toLowerCase();

  const atual = (await tx.query<{ raiz_id: string; filha: boolean }>(
    `SELECT coalesce(origem_sessao_id, id)::text AS raiz_id, origem_sessao_id IS NOT NULL AS filha
       FROM area_familia_sessoes WHERE id = $1::uuid AND revogada_em IS NULL AND expira_em > clock_timestamp() FOR UPDATE`,
    [sessao.sessaoId],
  )).rows[0];
  if (!atual) return { ok: false, motivo: "RECUSADO" };
  if (festaId === sessao.festaId) return { ok: false, motivo: "RECUSADO" };

  const raiz = (await tx.query<{ pessoa_id: string; lembrar: boolean }>(
    `SELECT pessoa_id::text AS pessoa_id, lembrar FROM area_familia_sessoes
      WHERE id = $1::uuid AND origem_sessao_id IS NULL AND revogada_em IS NULL AND expira_em > clock_timestamp() FOR UPDATE`,
    [atual.raiz_id],
  )).rows[0];
  if (!raiz) return { ok: false, motivo: "RECUSADO" };
  if (!atual.filha) {
    const outra = await tx.query("SELECT 1 FROM area_familia_sessoes WHERE origem_sessao_id = $1::uuid AND revogada_em IS NULL AND expira_em > clock_timestamp()", [atual.raiz_id]);
    if (outra.rowCount) return { ok: false, motivo: "RECUSADO" };
  }

  // A festa de destino, conferida pela pessoa da RAIZ (quem provou a identidade), nunca pelo pedido.
  const destino = (await tx.query<{ cliente_id: string; empresa_id: string }>(
    `SELECT eu.cliente_id::text AS cliente_id, eu.empresa_id::text AS empresa_id FROM (${SQL_FESTAS_DO_CLIENTE} AND f.id = $2::uuid) alvo
       JOIN festa_pessoas eu ON eu.id = $1::uuid`,
    [raiz.pessoa_id, festaId],
  )).rows[0];
  if (!destino || destino.empresa_id !== sessao.empresaId) return { ok: false, motivo: "RECUSADO" };

  // Contratante da festa de destino: o que existe (ativo, do mesmo cliente) ou um novo, criado pela família.
  await tx.query(
    `INSERT INTO festa_pessoas (festa_id, empresa_id, papel, cliente_id, criado_por_pessoa_id)
     VALUES ($1::uuid, $2::uuid, 'CONTRATANTE', $3::uuid, $4::uuid)
     ON CONFLICT (festa_id, papel) WHERE removido_em IS NULL DO NOTHING`,
    [festaId, destino.empresa_id, destino.cliente_id, raiz.pessoa_id],
  );
  const pessoa = (await tx.query<{ id: string }>(
    `SELECT p.id::text AS id FROM festa_pessoas p ${SQL_JUNCAO_FESTA}
      WHERE p.festa_id = $1::uuid AND p.papel = 'CONTRATANTE' AND p.cliente_id = $2::uuid AND ${SQL_ACESSO_ABERTO}
      FOR SHARE OF p`,
    [festaId, destino.cliente_id],
  )).rows[0];
  if (!pessoa) return { ok: false, motivo: "RECUSADO" };

  // A filha ativa da raiz cai (a atual, ou uma já vencida que ainda não foi revogada): uma filha por raiz.
  await tx.query(
    "UPDATE area_familia_sessoes SET revogada_em = clock_timestamp(), motivo_revogacao = 'TROCA_DE_FESTA' WHERE origem_sessao_id = $1::uuid AND revogada_em IS NULL",
    [atual.raiz_id],
  );

  const token = gerarTokenArea();
  const nova = (await tx.query<{ id: string; expira_em: Date }>(
    `INSERT INTO area_familia_sessoes (pessoa_id, festa_id, empresa_id, origem_sessao_id, token_hash, lembrar, expira_em, aparelho)
     SELECT p.id, p.festa_id, p.empresa_id, r.id, $3, r.lembrar, LEAST(r.expira_em, ${SQL_FECHAMENTO_AREA}), $4
       FROM festa_pessoas p ${SQL_JUNCAO_FESTA}
       JOIN area_familia_sessoes r ON r.id = $2::uuid
      WHERE p.id = $1::uuid
     RETURNING id::text AS id, expira_em`,
    [pessoa.id, atual.raiz_id, hashTokenArea(token), aparelho],
  )).rows[0];
  if (!nova) return { ok: false, motivo: "RECUSADO" };
  await tx.query(
    `INSERT INTO area_familia_eventos (festa_id, empresa_id, pessoa_id, autor_pessoa_id, tipo) VALUES ($1::uuid, $2::uuid, $3::uuid, $3::uuid, 'ENTRADA')`,
    [festaId, destino.empresa_id, pessoa.id],
  );
  return { ok: true, token, sessaoId: nova.id, expiraEm: new Date(nova.expira_em), lembrar: raiz.lembrar };
}

/** Espera máxima de cada trava depois da fila da raiz, bem abaixo do deadlock_timeout do PostgreSQL (1 s). */
export const ESPERA_TRAVA_TROCA = "300ms";

/**
 * Fila das trocas da mesma raiz (156): trava consultiva da transação, pega ANTES de lerSessao(tx, { travar }). Sem ela,
 * duas trocas com o mesmo cookie seguram a sessão em FOR SHARE e cada uma espera a outra no FOR UPDATE (deadlock).
 * Depois da fila, a troca espera no máximo ESPERA_TRAVA_TROCA por qualquer trava. As revogações andam nos dois sentidos
 * (raiz → filhas pelo gatilho da 156, filha → raiz quando a filha sai ou é derrubada), então nenhuma ordem fixa evita o
 * ciclo com a troca, que prende a filha e a raiz. Com a espera curta, quem desiste é sempre a troca (55P03, antes de o
 * detector de deadlock rodar em 1 s): a desconexão pedida pela família ou pelo buffet segue, e a rota repete a troca com
 * a sessão relida (repetirTrocaSeTravada). Sem a 156, não faz nada (a troca responde INDISPONIVEL).
 */
export async function travarTrocaDaRaiz(tx: DbExecutor, sessaoId: string): Promise<void> {
  if (!(await variasFestasDisponivel(tx))) return;
  await travarRaiz(tx, await raizDaSessao(tx, sessaoId));
  await tx.query(`SET LOCAL lock_timeout = '${ESPERA_TRAVA_TROCA}'`);
}

async function travarRaiz(tx: DbExecutor, raizId: string) {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('kidmais156:troca:' || $1::text, 0))", [raizId]);
}

/** A troca desistiu de uma trava (55P03) ou o PostgreSQL a escolheu num deadlock (40P01): pode repetir do zero. */
export function trocaTravada(erro: unknown): boolean {
  const codigo = (erro as { code?: unknown } | null)?.code;
  return codigo === "55P03" || codigo === "40P01";
}

/** Repete a transação inteira da troca (até 3 vezes, com pausa curta) quando ela desistiu de uma trava. */
export async function repetirTrocaSeTravada<T>(transacao: () => Promise<T>, tentativas = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await transacao();
    } catch (erro) {
      if (i >= tentativas || !trocaTravada(erro)) throw erro;
      await new Promise((r) => setTimeout(r, 40 * i + Math.floor(Math.random() * 40)));
    }
  }
}

/**
 * "Sair de todos" do CONTRATANTE com a 156: derruba direto todas as sessões do cadastro (cliente) no buffet, sem depender
 * de a sessão do cookie ainda estar ativa. O cookie pode ter sido trocado por uma troca de festa que terminou antes
 * (sessão revogada com TROCA_DE_FESTA); com a raiz ainda ativa, ele continua valendo para sair. Entra na fila da raiz,
 * como a troca. Devolve false quando não se aplica (sem a 156, token desconhecido ou de outra empresa, segundo
 * responsável, sessão encerrada por outro motivo): a rota segue pelo caminho de antes.
 */
export async function sairDeTodosDoCadastro(tx: DbExecutor, empresaCodigo: string, token: string | null | undefined): Promise<boolean> {
  if (!token || !FORMATO_TOKEN_AREA.test(token) || !CODIGO_EMPRESA_AREA.test(empresaCodigo)) return false;
  if (!(await variasFestasDisponivel(tx))) return false;
  const hash = hashTokenArea(token);
  const achada = (await tx.query<{ raiz: string }>(
    `SELECT coalesce(s.origem_sessao_id, s.id)::text AS raiz FROM area_familia_sessoes s
       JOIN empresas e ON e.id = s.empresa_id AND e.codigo = $2 WHERE s.token_hash = $1`,
    [hash, empresaCodigo],
  )).rows[0];
  if (!achada) return false;
  await travarRaiz(tx, achada.raiz);
  const s = (await tx.query<{ sessao: string; pessoa: string; festa: string; empresa: string; cliente: string }>(
    `SELECT s.id::text AS sessao, p.id::text AS pessoa, p.festa_id::text AS festa, p.empresa_id::text AS empresa, p.cliente_id::text AS cliente
       FROM area_familia_sessoes s
       JOIN empresas e ON e.id = s.empresa_id AND e.codigo = $2 AND e.status = 'ATIVA'
       JOIN festa_pessoas p ON p.id = s.pessoa_id AND p.papel = 'CONTRATANTE' AND p.cliente_id IS NOT NULL
       JOIN area_familia_sessoes r ON r.id = coalesce(s.origem_sessao_id, s.id)
      WHERE s.token_hash = $1 AND r.revogada_em IS NULL AND r.expira_em > clock_timestamp()
        AND ((s.revogada_em IS NULL AND s.expira_em > clock_timestamp()) OR s.motivo_revogacao = 'TROCA_DE_FESTA')`,
    [hash, empresaCodigo],
  )).rows[0];
  if (!s) return false;
  await tx.query(
    `WITH u AS (
       UPDATE area_familia_sessoes x SET revogada_em = clock_timestamp(), motivo_revogacao = 'SAIR_DE_TODOS'
         FROM festa_pessoas p
        WHERE p.id = x.pessoa_id AND p.papel = 'CONTRATANTE' AND p.cliente_id = $1::uuid AND x.empresa_id = $2::uuid AND x.revogada_em IS NULL
       RETURNING x.festa_id, x.empresa_id, x.pessoa_id)
     INSERT INTO area_familia_eventos (festa_id, empresa_id, pessoa_id, tipo, motivo)
       SELECT DISTINCT festa_id, empresa_id, pessoa_id, 'SESSOES_DERRUBADAS', 'SAIR_DE_TODOS' FROM u`,
    [s.cliente, s.empresa],
  );
  await tx.query(
    "INSERT INTO area_familia_eventos (festa_id, empresa_id, pessoa_id, autor_pessoa_id, tipo) VALUES ($1::uuid, $2::uuid, $3::uuid, $3::uuid, 'SAIR_DE_TODOS')",
    [s.festa, s.empresa, s.pessoa],
  );
  return true;
}

/**
 * Sujeito dos limites da área com a 156 (troca, ações e leituras): a RAIZ (cada troca cria uma sessão nova, então contar pela sessão daria
 * cota nova a cada ida e volta).
 * Sem a 156, a própria sessão.
 */
export async function raizDaSessao(conexao: DbExecutor, sessaoId: string): Promise<string> {
  if (!(await variasFestasDisponivel(conexao))) return sessaoId;
  const r = await conexao.query<{ raiz: string }>(
    "SELECT coalesce(origem_sessao_id, id)::text AS raiz FROM area_familia_sessoes WHERE id = $1::uuid", [sessaoId]);
  return r.rows[0]?.raiz ?? sessaoId;
}
