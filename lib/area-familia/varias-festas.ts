import type { DbExecutor } from "../db/contracts.ts";
import { SQL_ACESSO_ABERTO, SQL_FECHAMENTO_AREA, SQL_JUNCAO_FESTA, type SessaoArea } from "./acesso.ts";
import { primeiroNome } from "./formato.ts";
import { gerarTokenArea, hashTokenArea } from "./tokens.ts";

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
 *   4. derruba TODA filha ativa da raiz (TROCA_DE_FESTA; inclusive a de um pedido antigo com o cookie da raiz), cria a
 *      filha nova e grava ENTRADA na festa de destino. O índice único da 156 garante no máximo uma filha ativa por raiz.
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

  // Toda filha ativa da raiz cai (a atual e a de um pedido antigo que saiu com o cookie da raiz): uma filha por raiz.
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

/**
 * Fila das trocas da mesma raiz (156): trava consultiva da transação, pega ANTES de lerSessao(tx, { travar }). Sem ela,
 * duas trocas com o mesmo cookie seguram a sessão em FOR SHARE e cada uma espera a outra no FOR UPDATE (deadlock).
 * Sem a 156, não faz nada (a troca responde INDISPONIVEL).
 */
export async function travarTrocaDaRaiz(tx: DbExecutor, sessaoId: string): Promise<void> {
  if (!(await variasFestasDisponivel(tx))) return;
  const raiz = await raizDaSessao(tx, sessaoId);
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('kidmais156:troca:' || $1::text, 0))", [raiz]);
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
