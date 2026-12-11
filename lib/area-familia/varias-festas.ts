import type { DbExecutor } from "../db/contracts.ts";
import { SQL_ACESSO_ABERTO, SQL_FECHAMENTO_AREA, SQL_JUNCAO_FESTA, type SessaoArea } from "./acesso.ts";
import { primeiroNome } from "./formato.ts";
import { CODIGO_EMPRESA_AREA, derivarTokenTroca, FORMATO_TOKEN_AREA, hashTokenArea } from "./tokens.ts";

/**
 * Várias festas do mesmo contratante (156, D-VF-1..2 de Felipe, 08/12/2026). Só o CONTRATANTE vê, pela mesma entrada,
 * as festas abertas do MESMO cadastro (cliente_id) no MESMO buffet, com contrato assinado. Trocar de festa cria uma
 * sessão "filha" na festa escolhida (origem = a sessão que nasceu do código), com o mesmo "lembrar" e prazo até o da
 * raiz; o banco (gatilhos da 156) confere a filha e derruba tudo junto. Sem a 156 aplicada, a lista fica vazia e a troca
 * responde INDISPONIVEL: nada muda para quem só tem uma festa.
 *
 * Nada de CPF, token ou telefone em log. As funções recebem a transação da rota e a sessão já autenticada por ela.
 */
export type FestaDoContratante = {
  id: string;
  data: string;
  aniversariante: string;
  atual: boolean;
};

export type TrocaDeFesta =
  | { ok: true; token: string; sessaoId: string; expiraEm: Date; lembrar: boolean }
  | { ok: false; motivo: "RECUSADO" | "INDISPONIVEL" | "SESSAO" };

/** A 156 está aplicada? (coluna origem_sessao_id no catálogo) */
export async function variasFestasDisponivel(tx: DbExecutor): Promise<boolean> {
  const r = await tx.query<{ ok: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'area_familia_sessoes'
        AND column_name = 'origem_sessao_id') AS ok`,
  );
  return r.rows[0]?.ok === true;
}

/**
 * Junção comum das festas do mesmo cadastro (contratante $1): mesmo cliente e mesmo buffet, festa válida, contrato não
 * cancelado e versão vigente ASSINADA. Sem prazo: quem usa acrescenta o seu (área aberta aqui; festas passadas em
 * festas-passadas.ts), para a regra das duas listas nunca divergir.
 */
export const SQL_FESTAS_DO_CADASTRO = `
  SELECT f.id::text AS id, fe.data_evento::text AS data, coalesce(v.snapshot #>> '{aniversariante,nome}', '') AS nome,
         c.id::text AS contrato_id, v.id::text AS versao_id
    FROM festa_pessoas eu
    JOIN fechamentos fe ON fe.cliente_id = eu.cliente_id
    JOIN pacotes pac ON pac.id = fe.pacote_id AND pac.empresa_id = eu.empresa_id
    JOIN contratos c ON c.fechamento_id = fe.id AND c.status <> 'CANCELADO'
    JOIN festas f ON f.contrato_id = c.id AND f.invalidada_em IS NULL
    JOIN contrato_fluxos fl ON fl.contrato_id = c.id
    JOIN contrato_versoes v ON v.id = fl.versao_vigente_id AND v.contrato_id = c.id AND v.status = 'ASSINADA'
   WHERE eu.id = $1::uuid AND eu.papel = 'CONTRATANTE' AND eu.removido_em IS NULL AND eu.cliente_id IS NOT NULL`;

/**
 * Festas abertas do cadastro (156): a junção comum com a área ainda aberta. A festa da sessão entra marcada como atual.
 * Ordem: data da festa.
 */
const SQL_FESTAS_DO_CLIENTE = `${SQL_FESTAS_DO_CADASTRO}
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
 * Troca para a festa `festaId` (outra do mesmo cadastro, ou de volta à festa de origem). A sessão vem autenticada pela rota
 * (lerSessao fora desta transação, sem travas). Aqui, sempre na mesma ordem (ver travarCadastro):
 *   1. empresa (FOR KEY SHARE) e trava do cadastro: troca, saídas e "Desconectar todos" do mesmo cliente no buffet passam
 *      um de cada vez, e as transações do painel (que travam a empresa primeiro) também. Logo depois, sem travar sessão,
 *      confere que a sessão e a raiz seguem ativas: uma sessão encerrada recebe SESSAO seja qual for a festa pedida;
 *   2. confere, pela pessoa da RAIZ (quem provou a identidade), que a festa é do mesmo cliente e do mesmo buffet e está
 *      aberta; trava em FOR KEY SHARE as festas do cadastro e a de destino (em ordem), e em FOR SHARE o cliente e os
 *      contratantes do cadastro, antes de qualquer sessão (a mesma ordem das ações da família e dos gatilhos da 123:
 *      festa → pessoa ou cliente → sessões). Uma troca de contato que chegar agora espera esta transação e derruba também
 *      a filha criada aqui;
 *   3. trava a raiz e a filha dela num SELECT só, com espera curta (travarSessoes) e confere que a sessão do pedido e a
 *      raiz seguem ativas;
 *   4. pedido com o cookie da RAIZ quando ela já tem filha ativa: RECUSADO, sem cookie novo (dois pedidos que saíram com o
 *      cookie da raiz: o primeiro vale; se a resposta do segundo chegasse por último, o navegador ficaria com um token
 *      já revogado);
 *   5. usa o contratante da festa de destino ou o cria (autoria = a pessoa da raiz; o banco aceita só o mesmo cliente);
 *   6. derruba a filha ativa da raiz (TROCA_DE_FESTA), cria a filha nova e grava ENTRADA na festa de destino. O índice
 *      único da 156 garante no máximo uma filha ativa por raiz.
 * O token da filha não é sorteado: vem de derivarTokenTroca(cookie do pedido, chave da troca), para que a mesma troca,
 * repetida depois de a resposta se perder, recupere a filha já criada (recuperarTroca, chamada pela rota antes daqui). Uma
 * chave já usada (existe sessão com aquele token) é RECUSADO: a tela sorteia outra.
 * Toda recusa é a mesma (RECUSADO): não diz se a festa existe. SESSAO: a sessão do pedido caiu antes da troca. A
 * disponibilidade vem antes do papel: sem a 156, todo mundo recebe INDISPONIVEL.
 */
export async function trocarFesta(
  tx: DbExecutor, sessao: SessaoArea, festaPedida: string, aparelho: string | null, pedido: { token: string; chave: string; pepper: string },
): Promise<TrocaDeFesta> {
  if (!(await variasFestasDisponivel(tx))) return { ok: false, motivo: "INDISPONIVEL" };
  if (sessao.papel !== "CONTRATANTE") return { ok: false, motivo: "RECUSADO" };
  const cadastro = await cadastroDaSessao(tx, sessao);
  if (!cadastro) return { ok: false, motivo: "SESSAO" };
  await travarEmpresaECadastro(tx, sessao.empresaId, cadastro.clienteId);
  // Antes de qualquer resposta que dependa da festa pedida: a sessão e a raiz seguem ativas? (Revogadas pelo painel entre a
  // autenticação e estas travas: SESSAO, seja qual for o destino.) Conferidas de novo, presas, mais abaixo.
  const ativas = (await tx.query<{ ok: boolean }>(
    `SELECT coalesce(bool_and(revogada_em IS NULL AND expira_em > clock_timestamp()), false)
            AND count(*) = CASE WHEN $1::uuid = $2::uuid THEN 1 ELSE 2 END AS ok
       FROM area_familia_sessoes WHERE id IN ($1::uuid, $2::uuid)`,
    [sessao.sessaoId, cadastro.raizId],
  )).rows[0];
  if (!ativas?.ok) return { ok: false, motivo: "SESSAO" };
  // O validador aceita UUID em maiúsculas; o banco devolve em minúsculas. Normaliza antes de comparar com a festa atual.
  const festaId = festaPedida.toLowerCase();
  if (festaId === sessao.festaId) return { ok: false, motivo: "RECUSADO" };

  // A festa de destino, conferida pela pessoa da RAIZ, nunca pelo pedido. Conferida de novo depois das travas.
  const destinoDaRaiz = async () => (await tx.query<{ cliente_id: string; empresa_id: string }>(
    `SELECT eu.cliente_id::text AS cliente_id, eu.empresa_id::text AS empresa_id FROM (${SQL_FESTAS_DO_CLIENTE} AND f.id = $2::uuid) alvo
       JOIN festa_pessoas eu ON eu.id = $1::uuid`,
    [cadastro.raizPessoaId, festaId],
  )).rows[0];
  const previa = await destinoDaRaiz();
  if (!previa || previa.empresa_id !== sessao.empresaId || previa.cliente_id !== cadastro.clienteId) return { ok: false, motivo: "RECUSADO" };
  await travarFestasDoCadastro(tx, sessao.empresaId, cadastro.clienteId, festaId);
  await tx.query("SELECT 1 FROM clientes WHERE id = $1::uuid FOR SHARE", [cadastro.clienteId]);
  await tx.query(
    `SELECT 1 FROM festa_pessoas WHERE cliente_id = $1::uuid AND empresa_id = $2::uuid AND papel = 'CONTRATANTE' AND removido_em IS NULL
      ORDER BY id FOR SHARE`,
    [cadastro.clienteId, sessao.empresaId],
  );

  const presas = (await travarSessoes<{ id: string; raiz: boolean; ativa: boolean; lembrar: boolean }>(tx,
    `SELECT id::text AS id, origem_sessao_id IS NULL AS raiz, (revogada_em IS NULL AND expira_em > clock_timestamp()) AS ativa, lembrar
       FROM area_familia_sessoes WHERE id = $1::uuid OR (origem_sessao_id = $1::uuid AND revogada_em IS NULL) ORDER BY id FOR UPDATE`,
    [cadastro.raizId])).rows;
  const raiz = presas.find((s) => s.raiz && s.id === cadastro.raizId);
  const atual = presas.find((s) => s.id === sessao.sessaoId);
  if (!raiz?.ativa || !atual?.ativa) return { ok: false, motivo: "SESSAO" };
  if (atual.raiz && presas.some((s) => !s.raiz && s.ativa)) return { ok: false, motivo: "RECUSADO" };
  // Chave já usada (esta troca já foi gravada): nada muda aqui; a rota recupera a troca gravada (recuperarTroca).
  const token = derivarTokenTroca(pedido.token, pedido.chave, pedido.pepper);
  const usada = (await tx.query("SELECT 1 FROM area_familia_sessoes WHERE token_hash = $1", [hashTokenArea(token)])).rowCount;
  if (usada) return { ok: false, motivo: "RECUSADO" };

  const destino = await destinoDaRaiz();
  if (!destino || destino.empresa_id !== sessao.empresaId || destino.cliente_id !== cadastro.clienteId) return { ok: false, motivo: "RECUSADO" };

  // Contratante da festa de destino: o que existe (ativo, do mesmo cliente) ou um novo, criado pela família.
  await tx.query(
    `INSERT INTO festa_pessoas (festa_id, empresa_id, papel, cliente_id, criado_por_pessoa_id)
     VALUES ($1::uuid, $2::uuid, 'CONTRATANTE', $3::uuid, $4::uuid)
     ON CONFLICT (festa_id, papel) WHERE removido_em IS NULL DO NOTHING`,
    [festaId, destino.empresa_id, destino.cliente_id, cadastro.raizPessoaId],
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
    [cadastro.raizId],
  );

  const nova = (await tx.query<{ id: string; expira_em: Date }>(
    `INSERT INTO area_familia_sessoes (pessoa_id, festa_id, empresa_id, origem_sessao_id, token_hash, lembrar, expira_em, aparelho)
     SELECT p.id, p.festa_id, p.empresa_id, r.id, $3, r.lembrar, LEAST(r.expira_em, ${SQL_FECHAMENTO_AREA}), $4
       FROM festa_pessoas p ${SQL_JUNCAO_FESTA}
       JOIN area_familia_sessoes r ON r.id = $2::uuid
      WHERE p.id = $1::uuid
     RETURNING id::text AS id, expira_em`,
    [pessoa.id, cadastro.raizId, hashTokenArea(token), aparelho],
  )).rows[0];
  if (!nova) return { ok: false, motivo: "RECUSADO" };
  await tx.query(
    `INSERT INTO area_familia_eventos (festa_id, empresa_id, pessoa_id, autor_pessoa_id, tipo) VALUES ($1::uuid, $2::uuid, $3::uuid, $3::uuid, 'ENTRADA')`,
    [festaId, destino.empresa_id, pessoa.id],
  );
  return { ok: true, token, sessaoId: nova.id, expiraEm: new Date(nova.expira_em), lembrar: raiz.lembrar };
}

/** Janela em que o cookie substituído por uma troca ainda pode recuperar a filha que ela criou (resposta perdida). */
export const JANELA_RECUPERAR_TROCA = "10 minutes";

/**
 * Recupera uma troca já gravada cuja resposta não chegou ao navegador (o cookie ficou com o token anterior). Uma consulta
 * só, sem travas e sem gravar nada (nem a marca de uso): a filha é a sessão do token derivarTokenTroca(cookie, chave),
 * ativa e no prazo, de contratante, na festa pedida, da empresa do endereço, com o acesso aberto, com a raiz ativa, e
 * filha da raiz do cookie, tudo visto no mesmo instante (uma troca posterior que já a derrubou faz a consulta falhar). O
 * cookie pode ser a raiz ativa (primeira troca) ou a filha que esta troca derrubou (TROCA_DE_FESTA há menos de `janela`).
 * Qualquer outra situação: null (a rota segue o caminho normal).
 */
export async function recuperarTroca(
  conexao: DbExecutor, empresaCodigo: string, pedido: { token: string; chave: string; pepper: string }, festaPedida: string,
  janela: string = JANELA_RECUPERAR_TROCA,
): Promise<{ token: string; expiraEm: Date; lembrar: boolean } | null> {
  if (!FORMATO_TOKEN_AREA.test(pedido.token) || !CODIGO_EMPRESA_AREA.test(empresaCodigo)) return null;
  if (!(await variasFestasDisponivel(conexao))) return null;
  const token = derivarTokenTroca(pedido.token, pedido.chave, pedido.pepper);
  const r = (await conexao.query<{ expira_em: Date; lembrar: boolean }>(
    `SELECT fi.expira_em, fi.lembrar
       FROM area_familia_sessoes fi
       JOIN empresas e ON e.id = fi.empresa_id AND e.codigo = $2 AND e.status = 'ATIVA'
       JOIN festa_pessoas p ON p.id = fi.pessoa_id
       ${SQL_JUNCAO_FESTA}
       JOIN area_familia_sessoes r ON r.id = fi.origem_sessao_id AND r.revogada_em IS NULL AND r.expira_em > clock_timestamp()
       JOIN area_familia_sessoes s ON s.token_hash = $3 AND s.empresa_id = fi.empresa_id AND coalesce(s.origem_sessao_id, s.id) = r.id
      WHERE fi.token_hash = $1 AND fi.revogada_em IS NULL AND fi.expira_em > clock_timestamp()
        AND p.papel = 'CONTRATANTE' AND p.festa_id = $4::uuid AND ${SQL_ACESSO_ABERTO}
        AND (s.revogada_em IS NULL
             OR (s.motivo_revogacao = 'TROCA_DE_FESTA' AND s.revogada_em > clock_timestamp() - $5::interval))`,
    [hashTokenArea(token), empresaCodigo, hashTokenArea(pedido.token), festaPedida.toLowerCase(), janela],
  )).rows[0];
  return r ? { token, expiraEm: new Date(r.expira_em), lembrar: r.lembrar } : null;
}

/** Cadastro de uma sessão de contratante com a 156: a raiz dela, a pessoa da raiz e o cliente. Sem travas. */
export type CadastroDaSessao = { raizId: string; raizPessoaId: string; clienteId: string };

export async function cadastroDaSessao(conexao: DbExecutor, sessao: SessaoArea): Promise<CadastroDaSessao | null> {
  if (sessao.papel !== "CONTRATANTE" || !(await variasFestasDisponivel(conexao))) return null;
  const r = (await conexao.query<{ raiz: string; raiz_pessoa: string; cliente: string }>(
    `SELECT r.id::text AS raiz, r.pessoa_id::text AS raiz_pessoa, p.cliente_id::text AS cliente
       FROM area_familia_sessoes s
       JOIN festa_pessoas p ON p.id = s.pessoa_id AND p.papel = 'CONTRATANTE' AND p.cliente_id IS NOT NULL
       JOIN area_familia_sessoes r ON r.id = coalesce(s.origem_sessao_id, s.id)
      WHERE s.id = $1::uuid AND s.empresa_id = $2::uuid`,
    [sessao.sessaoId, sessao.empresaId],
  )).rows[0];
  return r ? { raizId: r.raiz, raizPessoaId: r.raiz_pessoa, clienteId: r.cliente } : null;
}

/**
 * Trava do cadastro (cliente + buffet), da transação. Toda operação do app que cria ou derruba sessão de contratante com a
 * 156 (troca de festa, sair deste aparelho, sair de todos, "Desconectar todos" do buffet) a pega logo depois da empresa e
 * antes de qualquer festa, pessoa ou sessão (o "Desconectar todos" já tem a empresa pela prova de tenant): as do mesmo
 * cadastro passam uma de cada vez e nunca cruzam travas entre si.
 *
 * Ordem completa, antes de qualquer sessão: empresa → cadastro → festas do cadastro → cliente e pessoas → sessões.
 *   - Empresa: as transações do painel travam a empresa FOR UPDATE antes de tudo (withTenantTransaction). Os caminhos da
 *     família pegam a empresa em FOR KEY SHARE antes da trava do cadastro (travarEmpresaECadastro): de um lado ou de
 *     outro, quem chega depois espera sem segurar nada.
 *   - Festas: as ações da família travam a festa FOR UPDATE e depois a sessão; os eventos e sessões gravados aqui (e
 *     pela cascata da 156) pedem KEY SHARE nas festas do cadastro. Então elas são presas em FOR KEY SHARE, em ordem de
 *     id, antes das sessões (travarFestasDoCadastro).
 * Os caminhos de fora do app (gatilhos da 123: troca de contato, pessoa removida, contrato cancelado) não pegam a trava
 * do cadastro. Contra eles, a ordem é a dos gatilhos: festa, cliente e pessoa antes das sessões. As sessões em si não têm ordem
 * fixa possível (o gatilho da 156 derruba da raiz para a filha e da filha para a raiz), então as operações daqui pegam
 * TODAS as sessões que vão mexer num SELECT ... FOR UPDATE só, com espera curta (travarSessoes), antes de derrubar
 * qualquer uma. Se houver ciclo, quem desiste é sempre a operação daqui, e a rota a repete inteira (repetirSeTravaOcupada).
 */
export async function travarCadastro(tx: DbExecutor, empresaId: string, clienteId: string): Promise<void> {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('kidmais156:cadastro:' || $1::text || ':' || $2::text, 0))", [empresaId, clienteId]);
}

/** Caminhos da família (troca e saídas): empresa em FOR KEY SHARE e depois a trava do cadastro (ver travarCadastro). */
export async function travarEmpresaECadastro(tx: DbExecutor, empresaId: string, clienteId: string): Promise<void> {
  await tx.query("SELECT 1 FROM empresas WHERE id = $1::uuid FOR KEY SHARE", [empresaId]);
  await travarCadastro(tx, empresaId, clienteId);
}

/**
 * Festas do cadastro no buffet (as que têm o cliente como contratante, inclusive removido) e, se houver, a de destino de
 * uma troca, em FOR KEY SHARE e em ordem de id: todas as festas onde esta operação ou a cascata gravam sessão ou evento.
 */
export async function travarFestasDoCadastro(tx: DbExecutor, empresaId: string, clienteId: string, festaExtra: string | null = null): Promise<void> {
  await tx.query(
    `SELECT 1 FROM festas f
      WHERE f.id = $3::uuid
         OR f.id IN (SELECT p.festa_id FROM festa_pessoas p WHERE p.cliente_id = $1::uuid AND p.empresa_id = $2::uuid AND p.papel = 'CONTRATANTE')
      ORDER BY f.id FOR KEY SHARE`,
    [clienteId, empresaId, festaExtra],
  );
}

/**
 * Teto do SELECT que trava as sessões, somadas todas as esperas dele. Fica bem abaixo do deadlock_timeout do PostgreSQL
 * (1 s): quem espera por uma sessão travada aqui começou a esperar depois do início deste SELECT, então o detector dele
 * só rodaria depois que este SELECT já desistiu.
 */
export const ESPERA_TRAVA_SESSOES = "300ms";

/** Roda o SELECT ... FOR UPDATE das sessões com o teto ESPERA_TRAVA_SESSOES; estourou, lança TravaOcupada (55P03). */
export async function travarSessoes<T extends Record<string, unknown>>(tx: DbExecutor, sql: string, params: unknown[]) {
  const antes = (await tx.query<{ v: string }>("SELECT current_setting('statement_timeout') AS v")).rows[0].v;
  await tx.query("SELECT set_config('statement_timeout', $1, true)", [ESPERA_TRAVA_SESSOES]);
  try {
    return await tx.query<T>(sql, params);
  } catch (erro) {
    const codigo = (erro as { code?: unknown } | null)?.code;
    if (codigo === "57014" || codigo === "55P03") throw Object.assign(new Error("AREA_FAMILIA_TRAVA_OCUPADA"), { code: "55P03" });
    throw erro;
  } finally {
    // Depois de um erro a transação já abortou: não há o que restaurar (o set_config local some no ROLLBACK).
    await tx.query("SELECT set_config('statement_timeout', $1, true)", [antes]).catch(() => undefined);
  }
}

/** A operação desistiu de uma trava (55P03) ou o PostgreSQL a escolheu num deadlock (40P01): pode repetir do zero. */
export function travaOcupada(erro: unknown): boolean {
  const codigo = (erro as { code?: unknown } | null)?.code;
  return codigo === "55P03" || codigo === "40P01";
}

/** Repete a transação inteira (até 3 vezes, com pausa curta) quando ela desistiu de uma trava. */
export async function repetirSeTravaOcupada<T>(transacao: () => Promise<T>, tentativas = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await transacao();
    } catch (erro) {
      if (i >= tentativas || !travaOcupada(erro)) throw erro;
      await new Promise((r) => setTimeout(r, 40 * i + Math.floor(Math.random() * 40)));
    }
  }
}

/**
 * "Sair deste aparelho" do CONTRATANTE com a 156: derruba a RAIZ do aparelho, e com ela (gatilho da 156) a filha ativa,
 * mesmo que uma troca de festa tenha substituído a sessão do cookie depois da autenticação. As outras raízes do cadastro
 * (outros aparelhos) continuam. A sessão vem autenticada pela rota, fora desta transação.
 */
export async function sairDesteAparelho(tx: DbExecutor, sessao: SessaoArea, cadastro: CadastroDaSessao): Promise<void> {
  await travarEmpresaECadastro(tx, sessao.empresaId, cadastro.clienteId);
  await travarFestasDoCadastro(tx, sessao.empresaId, cadastro.clienteId);
  await travarSessoes(tx,
    "SELECT 1 FROM area_familia_sessoes WHERE id = $1::uuid OR (origem_sessao_id = $1::uuid AND revogada_em IS NULL) ORDER BY id FOR UPDATE",
    [cadastro.raizId]);
  const r = await tx.query(
    "UPDATE area_familia_sessoes SET revogada_em = clock_timestamp(), motivo_revogacao = 'SAIR' WHERE id = $1::uuid AND revogada_em IS NULL",
    [cadastro.raizId],
  );
  if (r.rowCount === 1) {
    await tx.query(
      "INSERT INTO area_familia_eventos (festa_id, empresa_id, pessoa_id, autor_pessoa_id, tipo) VALUES ($1::uuid, $2::uuid, $3::uuid, $3::uuid, 'SAIR')",
      [sessao.festaId, sessao.empresaId, sessao.pessoaId],
    );
  }
}

/** Sessões ativas de contratante do cadastro no buffet ($1 = cliente, $2 = empresa). */
export const SQL_SESSOES_DO_CADASTRO = `
  SELECT s.id FROM area_familia_sessoes s JOIN festa_pessoas p ON p.id = s.pessoa_id
   WHERE p.papel = 'CONTRATANTE' AND p.cliente_id = $1::uuid AND s.empresa_id = $2::uuid AND s.revogada_em IS NULL`;

/**
 * "Sair de todos" do CONTRATANTE com a 156: derruba todas as sessões do cadastro (cliente) no buffet. A sessão vem
 * autenticada (ativa e no prazo) pela rota, fora desta transação; o cadastro autenticado vale para concluir a saída mesmo
 * que uma troca de festa termine no meio. Cookie antigo, substituído ou vencido não chega aqui (lerSessao recusa).
 */
export async function sairDeTodosDoCadastro(tx: DbExecutor, sessao: SessaoArea, cadastro: CadastroDaSessao): Promise<void> {
  await travarEmpresaECadastro(tx, sessao.empresaId, cadastro.clienteId);
  await travarFestasDoCadastro(tx, sessao.empresaId, cadastro.clienteId);
  await travarSessoes(tx, `${SQL_SESSOES_DO_CADASTRO} ORDER BY s.id FOR UPDATE OF s`, [cadastro.clienteId, sessao.empresaId]);
  await tx.query(
    `WITH u AS (
       UPDATE area_familia_sessoes x SET revogada_em = clock_timestamp(), motivo_revogacao = 'SAIR_DE_TODOS'
        WHERE x.id IN (${SQL_SESSOES_DO_CADASTRO}) AND x.revogada_em IS NULL
       RETURNING x.festa_id, x.empresa_id, x.pessoa_id)
     INSERT INTO area_familia_eventos (festa_id, empresa_id, pessoa_id, tipo, motivo)
       SELECT DISTINCT festa_id, empresa_id, pessoa_id, 'SESSOES_DERRUBADAS', 'SAIR_DE_TODOS' FROM u`,
    [cadastro.clienteId, sessao.empresaId],
  );
  await tx.query(
    "INSERT INTO area_familia_eventos (festa_id, empresa_id, pessoa_id, autor_pessoa_id, tipo) VALUES ($1::uuid, $2::uuid, $3::uuid, $3::uuid, 'SAIR_DE_TODOS')",
    [sessao.festaId, sessao.empresaId, sessao.pessoaId],
  );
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
