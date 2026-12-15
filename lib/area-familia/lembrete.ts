import type { DbExecutor } from "../db/contracts.ts";
import { isUniqueViolation } from "../db/errors.ts";
import { versaoVigente } from "../cadastro/documentos-legais.ts";
import type { SessaoArea } from "./acesso.ts";
import { primeiroNome } from "./formato.ts";

/**
 * Fidelidade 3b (160): autorização do lembrete dos próximos aniversários, dada pelo CONTRATANTE (pessoa física) na área
 * da festa. A 3b só registra, mostra e revoga (J-1): nada aqui usa a autorização para contato, e nenhuma consulta de
 * Marketing lê a tabela (teste de texto em lembrete.test.ts). O banco confere de novo cada regra (gatilhos da 160): a
 * criança é a do fechamento, a do contrato exibido e a do grupo do cliente; a área está aberta; há data de nascimento.
 */
export async function lembreteInstalado(tx: DbExecutor): Promise<boolean> {
  const r = await tx.query<{ ok: boolean }>(
    `SELECT to_regclass('public.aniversario_lembrete_autorizacoes') IS NOT NULL
        AND to_regprocedure('public.kidmais160_vinculo_falha(uuid,uuid,uuid,uuid,uuid,uuid)') IS NOT NULL
        AND to_regprocedure('public.kidmais160_principal_final(uuid,uuid)') IS NOT NULL AS ok`,
  );
  return r.rows[0]?.ok === true;
}

export type LembreteFamilia = {
  aniversarianteId: string;
  primeiroNome: string;
  /** Último dia em que a área desta festa fica aberta (AAAA-MM-DD): até lá a família desliga aqui. */
  areaAteDia: string;
  /** Versão do Aviso de privacidade mostrada no link; vai de volta no pedido de autorizar. */
  avisoVersao: string;
  autorizacao: { id: string; autorizadaEm: string } | null;
};

export type AcaoLembrete =
  | { acao: "AUTORIZAR_LEMBRETE"; aniversariante: string; avisoVersao: string }
  | { acao: "DESLIGAR_LEMBRETE"; autorizacao: string };

export type MotivoRecusaLembrete =
  | "SEM_DATA_NASCIMENTO" | "LEMBRETE_JA_AUTORIZADO" | "LEMBRETE_AUSENTE" | "CRIANCA_DIFERENTE" | "NAO_DISPONIVEL_PJ" | "AVISO_ATUALIZADO";

export type ResultadoLembrete =
  | { ok: true; acao: "AUTORIZAR_LEMBRETE" | "DESLIGAR_LEMBRETE" }
  | { ok: false; motivo: MotivoRecusaLembrete | "NAO_ENCONTRADO" };

type Contexto = {
  empresa_id: string; cliente_id: string; aniversariante_id: string | null; contrato_id: string; area_ate: string;
  nome: string | null; data_nascimento: string | null; aniversariante_cliente_id: string | null; tipo_pessoa: string | null;
};

/** Festa da sessão → contrato → fechamento → criança e cliente. Null = a sessão não alcança mais a festa. */
async function contextoDaFesta(tx: DbExecutor, s: SessaoArea): Promise<Contexto | null> {
  return (await tx.query<Contexto>(
    `SELECT fe.empresa_id::text, fe.cliente_id::text, fe.aniversariante_id::text, c.id::text AS contrato_id,
            (fe.data_evento + 30)::text AS area_ate, a.nome, a.data_nascimento::text, a.cliente_id::text AS aniversariante_cliente_id,
            cl.tipo_pessoa
       FROM festas f
       JOIN contratos c ON c.id = f.contrato_id
       JOIN fechamentos fe ON fe.id = c.fechamento_id
       LEFT JOIN aniversariantes a ON a.id = fe.aniversariante_id
       LEFT JOIN clientes cl ON cl.id = fe.cliente_id
      WHERE f.id = $1::uuid AND f.invalidada_em IS NULL AND c.status <> 'CANCELADO' AND fe.empresa_id = $2::uuid`,
    [s.festaId, s.empresaId],
  )).rows[0] ?? null;
}

/** Código da primeira prova de vínculo que falha para a criança do fechamento nesta festa (a mesma função do gatilho). */
async function vinculoFalha(tx: DbExecutor, s: SessaoArea, c: Contexto): Promise<string | null> {
  if (!c.aniversariante_id || !c.aniversariante_cliente_id) return "CRIANCA";
  return (await tx.query<{ falha: string | null }>(
    "SELECT public.kidmais160_vinculo_falha($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid) AS falha",
    [c.empresa_id, c.cliente_id, c.aniversariante_id, c.aniversariante_cliente_id, s.festaId, c.contrato_id],
  )).rows[0]?.falha ?? null;
}

/** Autorização aberta da criança na empresa, só se for do mesmo grupo (principal final) do cliente da festa. */
async function abertaDoGrupo(tx: DbExecutor, empresaId: string, clienteDaFesta: string, aniversarianteId: string, travar: boolean) {
  return (await tx.query<{ id: string; autorizada_em: Date; aniversariante_id: string }>(
    `SELECT l.id::text, l.autorizada_em, l.aniversariante_id::text
       FROM aniversario_lembrete_autorizacoes l
      WHERE l.empresa_id = $1::uuid AND l.aniversariante_id = $3::uuid AND l.encerrada_em IS NULL
        AND public.kidmais160_principal_final($1::uuid, l.cliente_id) = public.kidmais160_principal_final($1::uuid, $2::uuid)
      ${travar ? "FOR UPDATE OF l" : ""}`,
    [empresaId, clienteDaFesta, aniversarianteId],
  )).rows[0] ?? null;
}

/**
 * Bloco da tela (só o contratante e só com a 160). Null = nada a mostrar: segundo responsável, sem criança no fechamento,
 * criança do contrato exibido diferente da do fechamento, ou cliente PJ ou sem data de nascimento sem autorização aberta.
 */
export async function lerLembrete(tx: DbExecutor, s: SessaoArea): Promise<LembreteFamilia | null> {
  if (s.papel !== "CONTRATANTE" || !(await lembreteInstalado(tx))) return null;
  const c = await contextoDaFesta(tx, s);
  if (!c?.aniversariante_id || (await vinculoFalha(tx, s, c)) !== null) return null;
  const aberta = await abertaDoGrupo(tx, c.empresa_id, c.cliente_id, c.aniversariante_id, false);
  // Sem autorização aberta, PJ (H-4) ou criança sem data não veem o bloco. Com uma aberta (cadastro que virou PJ, data
  // apagada antes do encerramento técnico), o bloco continua para a família poder desligar; autorizar de novo segue recusado.
  if (!aberta && (c.tipo_pessoa === "PJ" || !c.data_nascimento)) return null;
  return {
    aniversarianteId: c.aniversariante_id,
    primeiroNome: primeiroNome(c.nome),
    areaAteDia: c.area_ate,
    avisoVersao: versaoVigente("PRIVACIDADE").versao,
    autorizacao: aberta ? { id: aberta.id, autorizadaEm: new Date(aberta.autorizada_em).toISOString() } : null,
  };
}

async function evento(tx: DbExecutor, s: SessaoArea, tipo: "LEMBRETE_AUTORIZADO" | "LEMBRETE_DESLIGADO") {
  // Colunas existentes da 123: sem o id da autorização (a própria linha guarda autor, festa e instante).
  await tx.query(
    `INSERT INTO area_familia_eventos (festa_id, empresa_id, pessoa_id, autor_pessoa_id, tipo, motivo)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $3::uuid, $4, NULL)`,
    [s.festaId, s.empresaId, s.pessoaId, tipo],
  );
}

async function autorizar(tx: DbExecutor, s: SessaoArea, aniversarianteId: string, avisoVersao: string): Promise<ResultadoLembrete> {
  // A tela mostrou outra versão do Aviso: recarrega, mostra o link novo e pede para marcar de novo.
  const aviso = versaoVigente("PRIVACIDADE").versao;
  if (avisoVersao !== aviso) return { ok: false, motivo: "AVISO_ATUALIZADO" };
  const c = await contextoDaFesta(tx, s);
  if (!c) return { ok: false, motivo: "NAO_ENCONTRADO" };
  if (!c.aniversariante_id || c.aniversariante_id !== aniversarianteId.toLowerCase() || (await vinculoFalha(tx, s, c)) !== null) {
    return { ok: false, motivo: "CRIANCA_DIFERENTE" };
  }
  if (c.tipo_pessoa === "PJ") return { ok: false, motivo: "NAO_DISPONIVEL_PJ" };
  if (!c.data_nascimento) return { ok: false, motivo: "SEM_DATA_NASCIMENTO" };
  try {
    await tx.query("SAVEPOINT lembrete_autorizar");
    await tx.query(
      `INSERT INTO aniversario_lembrete_autorizacoes
         (empresa_id, cliente_id, aniversariante_id, aniversariante_cliente_id, festa_id, contrato_id, autorizada_por_pessoa_id, aviso_versao)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7::uuid, $8)`,
      [c.empresa_id, c.cliente_id, c.aniversariante_id, c.aniversariante_cliente_id, s.festaId, c.contrato_id, s.pessoaId, aviso],
    );
    await tx.query("RELEASE SAVEPOINT lembrete_autorizar");
  } catch (error) {
    // Só a unicidade da aberta por criança vira recusa; qualquer outra falha (gatilho, corrida) sobe e desfaz tudo.
    if (isUniqueViolation(error)) {
      await tx.query("ROLLBACK TO SAVEPOINT lembrete_autorizar");
      return { ok: false, motivo: "LEMBRETE_JA_AUTORIZADO" };
    }
    throw error;
  }
  await evento(tx, s, "LEMBRETE_AUTORIZADO");
  return { ok: true, acao: "AUTORIZAR_LEMBRETE" };
}

async function desligar(tx: DbExecutor, s: SessaoArea, autorizacaoId: string): Promise<ResultadoLembrete> {
  const c = await contextoDaFesta(tx, s);
  if (!c) return { ok: false, motivo: "NAO_ENCONTRADO" };
  const alvo = (await tx.query<{ aniversariante_id: string; cliente_id: string }>(
    `SELECT aniversariante_id::text, cliente_id::text FROM aniversario_lembrete_autorizacoes
      WHERE id = $1::uuid AND empresa_id = $2::uuid AND encerrada_em IS NULL FOR UPDATE`,
    [autorizacaoId, s.empresaId],
  )).rows[0];
  // Outro grupo de cadastro (ou já encerrada) é "ausente": a família não vê autorização de outro cliente.
  if (!alvo || !(await abertaDoGrupo(tx, c.empresa_id, c.cliente_id, alvo.aniversariante_id, true))) return { ok: false, motivo: "LEMBRETE_AUSENTE" };
  if (c.aniversariante_id !== alvo.aniversariante_id || (await vinculoFalha(tx, s, c)) !== null) return { ok: false, motivo: "CRIANCA_DIFERENTE" };
  // O instante é do banco (o gatilho troca encerrada_em por clock_timestamp()) e confere de novo cada prova de FAMILIA.
  await tx.query(
    `UPDATE aniversario_lembrete_autorizacoes
        SET encerrada_em = clock_timestamp(), motivo_encerramento = 'FAMILIA', encerrada_por_pessoa_id = $2::uuid, encerrada_na_festa_id = $3::uuid
      WHERE id = $1::uuid AND encerrada_em IS NULL`,
    [autorizacaoId, s.pessoaId, s.festaId],
  );
  await evento(tx, s, "LEMBRETE_DESLIGADO");
  return { ok: true, acao: "DESLIGAR_LEMBRETE" };
}

/** Na transação de agirComSessao (festa travada, sessão relida e presa, festa da tela conferida). */
export async function executarAcaoLembrete(tx: DbExecutor, s: SessaoArea, acao: AcaoLembrete): Promise<ResultadoLembrete> {
  return acao.acao === "AUTORIZAR_LEMBRETE" ? autorizar(tx, s, acao.aniversariante, acao.avisoVersao) : desligar(tx, s, acao.autorizacao);
}
