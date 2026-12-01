import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../../comercial/postgres-descartavel.ts";
import {
  ambienteAssinatura, carregar, catalogoNativo, cenario, congelarEAssinarKidmais, cpfValido, dia, executor, existe, id,
  poolNaTransacao, validarAgora, type Cenario,
} from "../../../scripts/integracao-importados-test-support.ts";

/**
 * Acesso público do contrato — fase 3 (101), pelos SERVIÇOS REAIS (gerarContrato → congelar/assinar Kidmais → liberar
 * por operarContrato; acesso por CPF, desafio OTP, contexto e aceite pelo serviço público; envio pelo serviço de envio
 * com provedor dublê). No modelo 101 prova as regras novas; no 098 (sem a 101) prova que tudo segue como antes.
 */
let a: Client;
type Operar = (versaoId: string, input: Record<string, unknown>, token: string, ctx: { requestId: string; ip: null; userAgent: string }, empresa?: string) => Promise<Record<string, unknown>>;
type Publico = typeof import("../services/contrato-publico.service.ts");
type Envio = typeof import("./envio.service.ts");
type Lib = typeof import("./liberacoes.ts");
type Inventario = typeof import("./inventario-101.ts");
const ctxOp = () => ({ requestId: randomUUID(), ip: null, userAgent: "acesso-101" });
const NEGADO = /Não foi possível validar o acesso/;

const publico = () => carregar<Publico>("lib/contratos/services/contrato-publico.service.ts");
const adm = () => carregar<{ operarContrato: Operar }>("lib/contratos/services/administrativo.service.ts");
const envio = () => carregar<Envio>("lib/contratos/acesso-publico/envio.service.ts");
const lib = () => carregar<Lib>("lib/contratos/acesso-publico/liberacoes.ts");
const inventario = () => carregar<Inventario>("lib/contratos/acesso-publico/inventario-101.ts");
const MUDOU = /O link mudou desde que a tela foi aberta/;

async function modeloContrato(c: Cenario) {
  const conteudo = { titulo: "Contrato (TESTE)", contratada: { nome: "Buffet Teste Ltda", documento: "11.222.333/0001-81", endereco: "Rua Teste, 1", representante: "Pessoa Teste" },
    preambulo: [], clausulas: [{ titulo: "Objeto", texto: "Festa em {{festa.data}} para {{contratante.nome}}." }], observacoes: [], cidadeAssinatura: "Cidade Teste" };
  await a.query(`INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por) VALUES ($1::uuid, 1, $2::jsonb, $3, $4::uuid)`,
    [c.empresa, JSON.stringify(conteudo), "a".repeat(64), c.usuario]);
}

/** Contrato nativo liberado ao cliente (AGUARDANDO_CLIENTE) pelos serviços reais. */
async function liberado(c: Cenario, nativo: Awaited<ReturnType<typeof catalogoNativo>>, deslocamento = 90) {
  const cpf = cpfValido();
  const cliente = await id(a, `INSERT INTO clientes (nome_completo, empresa_id, cpf, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
      VALUES ('Ana Cliente Teste', $1::uuid, $2, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`, [c.empresa, cpf, `${randomUUID()}@example.invalid`]);
  const aniversariante = await id(a, `INSERT INTO aniversariantes (cliente_id, nome) VALUES ($1::uuid, 'Aniversariante') RETURNING id`, [cliente]);
  const proposta = await id(a, `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
        categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, aniversariante_id, status)
      SELECT $1::date, '10:00', '14:00', $2::uuid, $3::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 10, 10, 100, 100, 100, 'ATENDIMENTO_KIDMAIS', $5::uuid, $6::uuid, 'AGUARDANDO_CONTRATO'
        FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $4::uuid LIMIT 1 RETURNING fechamentos.id`, [dia(deslocamento), nativo.turno, c.empresa, c.pacote, cliente, aniversariante]);
  const contratos = carregar<typeof import("../services/contrato.service.ts")>("lib/contratos/services/contrato.service.ts");
  const gerado = await contratos.gerarContrato({ fechamentoId: proposta } as never, { usuarioId: c.usuario, origem: "SISTEMA", executor: executor(a) } as never) as { contrato: { id: string }; versao: { id: string } };
  await congelarEAssinarKidmais(a, adm().operarContrato, gerado.versao.id, c.empresa, c.token, nativo.tokenRepresentante);
  return { contratoId: gerado.contrato.id, versaoId: gerado.versao.id, cpf, fechamento: proposta };
}

/** Acesso pelo fluxo público real: CPF → desafio → código → prova. */
async function acessar(contratoId: string, cpf: string) {
  const identidade = carregar<{ criarIdentityServiceComAmbiente: (s: (x: { codigo: string }) => Promise<void>) => { confirmarCodigo: (i: { validacaoId: string; codigo: string }) => Promise<{ provaToken: string }> } }>("lib/identidade/services/index.ts");
  const acesso = await publico().consultarAcessoContrato({ contratoId, cpf }) as { canais: Array<{ canal: string }> };
  let codigo = "";
  const emissor = async (x: { codigo: string }) => { codigo = x.codigo; };
  const d = await publico().iniciarDesafioContrato({ contratoId, cpf, canal: acesso.canais[0].canal } as never, emissor as never) as { validacaoId: string; acessoToken: string };
  const prova = await identidade.criarIdentityServiceComAmbiente(emissor).confirmarCodigo({ validacaoId: d.validacaoId, codigo });
  return { contratoId, acessoToken: d.acessoToken, provaToken: prova.provaToken, validacaoId: d.validacaoId };
}
const contexto = (e: { contratoId: string; acessoToken: string; provaToken: string }) => publico().obterContextoContratoPublico(e) as Promise<{ versao: { id: string; snapshotHash: string; documentoPdfHash: string } }>;
async function aceitar(e: { contratoId: string; acessoToken: string; provaToken: string }) {
  const ctx = await contexto(e);
  return publico().assinarContratoPublico({ ...e, versaoId: ctx.versao.id, snapshotHash: ctx.versao.snapshotHash, documentoPdfHash: ctx.versao.documentoPdfHash } as never,
    (async () => { throw new Error("nenhum OTP externo"); }) as never, { requestId: randomUUID() }) as Promise<{ reutilizado: boolean }>;
}
const payload = (token: string) => JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8")) as { v: number; liberacaoId: string | null };
const revisao = async (versaoId: string) => (await a.query<{ revisao: number }>("SELECT revisao FROM contrato_edicoes WHERE contrato_versao_id = $1", [versaoId])).rows[0].revisao;
const operar = async (c: Cenario, versaoId: string, input: Record<string, unknown>) => adm().operarContrato(versaoId, { ...input, revisao: await revisao(versaoId) }, c.token, ctxOp(), c.empresa);
const liberacoes = async (versaoId: string) => (await a.query<{ geracao: number; origem: string; revogado: boolean; motivo_encerramento: string | null }>(
  "SELECT geracao, origem, revogado_em IS NOT NULL AS revogado, motivo_encerramento FROM contrato_liberacoes WHERE versao_id = $1 ORDER BY geracao", [versaoId])).rows;

/** Cenário numa transação com os serviços nativos apontados para ela; ROLLBACK no fim (nada fica no banco). */
async function emTransacao<T>(corpo: (c: Cenario, nativo: Awaited<ReturnType<typeof catalogoNativo>>) => Promise<T>) {
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a), restaurarAmbiente = ambienteAssinatura();
  try {
    const c = await cenario(a, 0);
    const nativo = await catalogoNativo(a, c);
    await modeloContrato(c);
    return await corpo(c, nativo);
  } finally { restaurarAmbiente(); restaurarPool(); await a.query("ROLLBACK"); }
}

test.before(async () => { process.env.FESTA_ENABLED = "true"; a = await conectarDescartavel(); });
test.after(async () => { if (a) await encerrarDescartavel(a); });

test("101: postcheck gerado e detector compartilham o contrato semântico — íntegro passa; adulterações com os MESMOS nomes (corpo, predicado, CHECK, WHEN, evento, ação da FK, atributos) falham", { timeout: 300_000 }, async (t) => {
  if (!(await existe(a, "contrato_liberacoes"))) { t.skip("sem a 101"); return; }
  const postcheck = readFileSync("database/checks/20261025_101_postcheck.sql", "utf8");
  assert.equal(postcheck, inventario().postcheck101Sql(), "arquivo do postcheck = gerado do inventário");
  await a.query("BEGIN");
  try {
    await a.query(postcheck);
    assert.equal(await lib().acessoPublicoInstalado(executor(a)), true);
    const adulterado = async (sql: string, problema: RegExp, rotulo: string) => {
      await a.query("SAVEPOINT q");
      await a.query(sql);
      await assert.rejects(a.query(postcheck), problema, `postcheck: ${rotulo}`);
      await a.query("ROLLBACK TO SAVEPOINT q"); await a.query("SAVEPOINT q"); await a.query(sql);
      await assert.rejects(lib().acessoPublicoInstalado(executor(a)), /incompleta/, `detector: ${rotulo}`);
      await a.query("ROLLBACK TO SAVEPOINT q");
    };
    await adulterado("ALTER TABLE contrato_liberacoes DISABLE TRIGGER kidmais101_liberacao_upd", /kidmais101_liberacao_upd/, "R-GATILHO-DESATIVADO");
    await adulterado("ALTER TABLE contrato_edicoes DISABLE TRIGGER kidmais101_encerrar_por_edicao", /kidmais101_encerrar_por_edicao/, "gatilho em tabela-pai desativado");
    await adulterado("ALTER TABLE contrato_acesso_envios DISABLE TRIGGER ALL", /gatilho interno desativado/, "gatilhos internos da FK desativados");
    await adulterado("ALTER TABLE contrato_liberacoes DROP CONSTRAINT contrato_liberacoes_um_fim", /contrato_liberacoes_um_fim/, "constraint removida");
    await adulterado("ALTER TABLE contrato_acesso_envios ADD COLUMN extra text", /inesperado: coluna contrato_acesso_envios.extra/, "coluna a mais");
    await adulterado("ALTER TABLE contrato_acesso_eventos ALTER COLUMN request_id TYPE varchar(120)", /request_id/, "tipo divergente");
    await adulterado("DROP INDEX contrato_liberacoes_uma_ativa", /contrato_liberacoes_uma_ativa/, "índice de unicidade removido");
    await adulterado("ALTER TABLE contrato_liberacoes ADD CONSTRAINT x_nv CHECK (geracao < 100) NOT VALID", /inesperado: constraint contrato_liberacoes.x_nv/, "constraint não validada a mais");
    // F3-R2 (2ª revisão): as sete adulterações que preservam nomes, e mais três atributos.
    await adulterado(`CREATE OR REPLACE FUNCTION kidmais101_liberacao_upd() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$ BEGIN RETURN NEW; END $f$`,
      /funcao kidmais101_liberacao_upd\(\)/, "R-SEM-1 corpo da função trocado");
    await adulterado("DROP INDEX contrato_liberacoes_uma_ativa; CREATE UNIQUE INDEX contrato_liberacoes_uma_ativa ON contrato_liberacoes (versao_id) WHERE false",
      /indice contrato_liberacoes.contrato_liberacoes_uma_ativa/, "R-SEM-2 índice WHERE false");
    await adulterado("ALTER TABLE contrato_liberacoes DROP CONSTRAINT contrato_liberacoes_um_fim, ADD CONSTRAINT contrato_liberacoes_um_fim CHECK (true)",
      /constraint contrato_liberacoes.contrato_liberacoes_um_fim/, "R-SEM-3 CHECK (true)");
    await adulterado("DROP TRIGGER kidmais101_liberacao_upd ON contrato_liberacoes; CREATE TRIGGER kidmais101_liberacao_upd BEFORE UPDATE ON contrato_liberacoes FOR EACH ROW WHEN (false) EXECUTE FUNCTION kidmais101_liberacao_upd()",
      /gatilho contrato_liberacoes.kidmais101_liberacao_upd/, "R-SEM-4 gatilho WHEN (false)");
    await adulterado("DROP TRIGGER kidmais101_liberacao_upd ON contrato_liberacoes; CREATE TRIGGER kidmais101_liberacao_upd BEFORE INSERT ON contrato_liberacoes FOR EACH ROW EXECUTE FUNCTION kidmais101_liberacao_upd()",
      /gatilho contrato_liberacoes.kidmais101_liberacao_upd/, "R-SEM-5 evento do gatilho trocado");
    await adulterado("ALTER TABLE contrato_acesso_eventos DROP CONSTRAINT contrato_acesso_eventos_liberacao_fk, ADD CONSTRAINT contrato_acesso_eventos_liberacao_fk FOREIGN KEY (liberacao_id, empresa_id) REFERENCES contrato_liberacoes(id, empresa_id) ON DELETE CASCADE",
      /constraint contrato_acesso_eventos.contrato_acesso_eventos_liberacao_fk/, "R-SEM-6 ação da FK");
    await adulterado(`CREATE OR REPLACE FUNCTION kidmais101_contrato_tem_dependente(p_contrato uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_catalog AS $f$ SELECT false $f$`,
      /funcao kidmais101_contrato_tem_dependente/, "R-SEM-7 helper sempre falso");
    await adulterado("ALTER FUNCTION kidmais101_sem_delete() SECURITY DEFINER", /funcao kidmais101_sem_delete/, "SECURITY DEFINER");
    await adulterado("ALTER TABLE contrato_acesso_envios ALTER COLUMN tipo SET DEFAULT 'OUTRO'", /coluna contrato_acesso_envios.tipo/, "DEFAULT trocado");
    await adulterado("CREATE TRIGGER x_extra BEFORE INSERT ON contrato_liberacoes FOR EACH ROW EXECUTE FUNCTION kidmais101_sem_delete()", /inesperado: gatilho contrato_liberacoes.x_extra/, "gatilho a mais");
    // F3-R2 (3ª revisão): regras, RLS, literais com "public." e atributos de tabela/coluna.
    await adulterado("CREATE RULE r_nada AS ON UPDATE TO contrato_liberacoes DO INSTEAD NOTHING", /inesperado: regra contrato_liberacoes.r_nada/, "R-RULE regra DO INSTEAD NOTHING");
    await adulterado("ALTER TABLE contrato_liberacoes ENABLE ROW LEVEL SECURITY; CREATE POLICY p_nada ON contrato_liberacoes USING (false)", /tabela contrato_liberacoes[\s\S]*|inesperado: politica/, "R-RLS política USING(false)");
    await adulterado("ALTER TABLE contrato_liberacoes FORCE ROW LEVEL SECURITY", /tabela contrato_liberacoes/, "RLS forçada");
    await adulterado("ALTER TABLE contrato_acesso_envios ALTER COLUMN tipo SET DEFAULT 'public.MANUAL'", /coluna contrato_acesso_envios.tipo/, "R-LITERAL DEFAULT 'public.MANUAL'");
    await adulterado("ALTER TABLE contrato_acesso_envios DROP CONSTRAINT contrato_acesso_envios_tipo_check, ADD CONSTRAINT contrato_acesso_envios_tipo_check CHECK (tipo = 'public.MANUAL')",
      /constraint contrato_acesso_envios.contrato_acesso_envios_tipo_check/, "R-LITERAL CHECK 'public.MANUAL'");
    await adulterado(`ALTER TABLE contrato_acesso_eventos ALTER COLUMN request_id TYPE text COLLATE "C"`, /coluna contrato_acesso_eventos.request_id/, "COLLATE");
    await adulterado("ALTER TABLE contrato_acesso_eventos REPLICA IDENTITY FULL", /tabela contrato_acesso_eventos/, "REPLICA IDENTITY");
    // Função de definições que MENTE (devolve exatamente o inventário esperado) junto de uma CHECK neutralizada: só a âncora pega.
    const mentira = JSON.stringify(inventario().DEFINICOES_101).replace(/'/g, "''");
    await adulterado(`CREATE OR REPLACE FUNCTION kidmais101_definicoes() RETURNS TABLE (tipo text, nome text, def text) LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $f$
      SELECT e->>0, e->>1, e->>2 FROM jsonb_array_elements('${mentira}'::jsonb) e $f$;
      ALTER TABLE contrato_liberacoes DROP CONSTRAINT contrato_liberacoes_um_fim, ADD CONSTRAINT contrato_liberacoes_um_fim CHECK (true)`,
      /kidmais101_definicoes\(\) ausente ou adulterada/, "R-ANCORA função de definições mentirosa");
    await adulterado("DROP FUNCTION kidmais101_definicoes()", /kidmais101_definicoes\(\) ausente ou adulterada/, "R-ANCORA função de definições removida");
  } finally { await a.query("ROLLBACK"); }
});

test("101: com a função de imutabilidade adulterada, o serviço público recusa o schema — token de L1 não volta a valer", { timeout: 300_000 }, async (t) => {
  if (!(await existe(a, "contrato_liberacoes"))) { t.skip("sem a 101"); return; }
  await emTransacao(async (c, nativo) => {
    const L = await liberado(c, nativo);
    const e1 = await acessar(L.contratoId, L.cpf);
    await operar(c, L.versaoId, { acao: "revogar_acesso", geracao: 1, motivo: "suspensão antes da adulteração" });
    await a.query(`CREATE OR REPLACE FUNCTION kidmais101_liberacao_upd() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$ BEGIN RETURN NEW; END $f$`);
    await a.query("UPDATE contrato_liberacoes SET revogado_em = NULL, revogado_por = NULL, motivo_revogacao = NULL WHERE versao_id = $1", [L.versaoId]);
    await assert.rejects(contexto(e1), /incompleta/, "R-SEM-IMPACTO: detector recusa antes de autorizar");
    await assert.rejects(publico().consultarAcessoContrato({ contratoId: L.contratoId, cpf: L.cpf }), /incompleta/);
  });
});

test("101: impacto — regra DO INSTEAD NOTHING não deixa suspender 'de mentira'; homônimo em outro schema ou em pg_temp nunca é lido", { timeout: 300_000 }, async (t) => {
  if (!(await existe(a, "contrato_liberacoes"))) { t.skip("sem a 101"); return; }
  await emTransacao(async (c, nativo) => {
    const L = await liberado(c, nativo);
    const e1 = await acessar(L.contratoId, L.cpf);
    // Regra: suspender NÃO pode responder {suspenso:true} com a liberação ainda ativa — o schema é recusado antes.
    await a.query("SAVEPOINT r");
    await a.query("CREATE RULE r_nada AS ON UPDATE TO contrato_liberacoes DO INSTEAD NOTHING");
    await assert.rejects(operar(c, L.versaoId, { acao: "revogar_acesso", geracao: 1, motivo: "com regra" }), /incompleta/, "R-RULE-IMPACTO suspender");
    await assert.rejects(contexto(e1), /incompleta/, "R-RULE-IMPACTO token");
    await a.query("ROLLBACK TO SAVEPOINT r");
    await operar(c, L.versaoId, { acao: "revogar_acesso", geracao: 1, motivo: "suspensão real" });
    assert.equal(await lib().preparacaoAberta(executor(a), L.versaoId), false);
    // Homônimo vazio num schema anterior no search_path: as consultas do serviço leem public.
    await a.query("SAVEPOINT s");
    await a.query("CREATE SCHEMA sombra_101; CREATE TABLE sombra_101.contrato_liberacoes (LIKE public.contrato_liberacoes); SET LOCAL search_path = sombra_101, public, pg_catalog");
    assert.equal(await lib().preparacaoAberta(executor(a), L.versaoId), false, "R-SOMBRA-SCHEMA");
    assert.equal((await lib().liberacoesDaVersao(executor(a), L.versaoId)).length, 1);
    await assert.rejects(contexto(e1), NEGADO, "token de L1 continua recusado");
    await a.query("ROLLBACK TO SAVEPOINT s");
    // Homônimo temporário (pg_temp vem antes quando não listado): idem, e os gatilhos (pg_temp por último) leem public.
    await a.query("SAVEPOINT p");
    await a.query("CREATE TEMP TABLE contrato_liberacoes (LIKE public.contrato_liberacoes); CREATE TEMP TABLE contrato_acesso_desafios (LIKE public.contrato_acesso_desafios)");
    assert.equal(await lib().preparacaoAberta(executor(a), L.versaoId), false, "R-SOMBRA-TEMP");
    const outro = await liberado(c, nativo, 94);
    await assert.rejects(a.query("UPDATE contratos SET fechamento_id = $2 WHERE id = $1", [L.contratoId, outro.fechamento]), /PAI_COM_DEPENDENTE/, "gatilho ignora o homônimo temporário");
    await a.query("ROLLBACK TO SAVEPOINT p");
  });
});

test("sem a 101 (modelo 098): desafio, contexto e aceite seguem como antes; suspender o link responde indisponível", { timeout: 300_000 }, async (t) => {
  if (await existe(a, "contrato_liberacoes")) { t.skip("101 instalada: o caminho legado é provado no modelo 098"); return; }
  await emTransacao(async (c, nativo) => {
    const L = await liberado(c, nativo);
    const e = await acessar(L.contratoId, L.cpf);
    assert.equal(payload(e.acessoToken).v, 2); assert.equal(payload(e.acessoToken).liberacaoId, null);
    assert.equal((await aceitar(e)).reutilizado, false);
    const L2 = await liberado(c, nativo, 95);
    await assert.rejects(operar(c, L2.versaoId, { acao: "revogar_acesso", geracao: 0, motivo: "teste legado" }), /ainda não está disponível/);
    await assert.rejects(operar(c, L2.versaoId, { acao: "reativar_acesso", geracao: 1 }), /ainda não está disponível/);
  });
});

test("101: liberar registra a liberação; desafio grava o vínculo; abertura e identidade comprovada; leitura do painel", { timeout: 300_000 }, async (t) => {
  if (!(await existe(a, "contrato_liberacoes"))) { t.skip("sem a 101"); return; }
  await emTransacao(async (c, nativo) => {
    const L = await liberado(c, nativo);
    assert.deepEqual(await liberacoes(L.versaoId), [{ geracao: 1, origem: "MANUAL", revogado: false, motivo_encerramento: null }]);
    const e = await acessar(L.contratoId, L.cpf);
    const lid = (await a.query<{ id: string }>("SELECT id FROM contrato_liberacoes WHERE versao_id = $1", [L.versaoId])).rows[0].id;
    assert.deepEqual(payload(e.acessoToken), { ...payload(e.acessoToken), v: 2, liberacaoId: lid });
    const d = (await a.query("SELECT contrato_id, versao_id, liberacao_id, finalidade FROM contrato_acesso_desafios WHERE validacao_id = $1", [e.validacaoId])).rows[0];
    assert.deepEqual(d, { contrato_id: L.contratoId, versao_id: L.versaoId, liberacao_id: lid, finalidade: "ACEITE" });
    await contexto(e);
    const estado = await lib().estadoAcessoPublico(executor(a), L.versaoId) as { liberacao: { ativa: boolean; geracao: number }; eventos: string[] };
    assert.equal(estado.liberacao.ativa, true); assert.deepEqual(estado.eventos.sort(), ["ABERTURA", "IDENTIDADE_COMPROVADA"]);
  });
});

test("101: revogar suspende (token antigo recusado, página sem preparação); reativar cria a geração 2; L1 nunca volta; aceite encerra por ASSINADA; consulta e retry depois de assinar", { timeout: 300_000 }, async (t) => {
  if (!(await existe(a, "contrato_liberacoes"))) { t.skip("sem a 101"); return; }
  await emTransacao(async (c, nativo) => {
    const L = await liberado(c, nativo);
    const e1 = await acessar(L.contratoId, L.cpf);
    const revisaoAntiga = await revisao(L.versaoId);
    assert.deepEqual(await operar(c, L.versaoId, { acao: "revogar_acesso", geracao: 1, motivo: "Cliente pediu outra data" }), { suspenso: true });
    assert.equal(await revisao(L.versaoId), revisaoAntiga, "suspender não muda a revisão documental (a geração é o controle do acesso)");
    await assert.rejects(contexto(e1), NEGADO, "R-REVOGADA-NAO-LE");
    await assert.rejects(publico().consultarAcessoContrato({ contratoId: L.contratoId, cpf: L.cpf }), /ainda não liberado/, "página sem a preparação suspensa");
    await assert.rejects(operar(c, L.versaoId, { acao: "revogar_acesso", geracao: 1, motivo: "de novo" }), MUDOU, "suspender de novo");
    assert.deepEqual(await operar(c, L.versaoId, { acao: "liberar" }), { reutilizado: true }, "liberar antigo NÃO reabre o link suspenso");
    assert.deepEqual((await liberacoes(L.versaoId)).map((l) => [l.geracao, l.revogado]), [[1, true]]);
    await assert.rejects(operar(c, L.versaoId, { acao: "reativar_acesso", geracao: 2 }), MUDOU, "reativar uma geração que a tela não mostrou");
    assert.deepEqual(await operar(c, L.versaoId, { acao: "reativar_acesso", geracao: 1 }), { reativado: true });
    assert.deepEqual((await liberacoes(L.versaoId)).map((l) => [l.geracao, l.revogado]), [[1, true], [2, false]]);
    // F3-R1: ações enviadas pela tela antiga (geração 1, mesma revisão) não alcançam a geração 2.
    await assert.rejects(adm().operarContrato(L.versaoId, { acao: "revogar_acesso", revisao: revisaoAntiga, geracao: 1, motivo: "tela antiga" }, c.token, ctxOp(), c.empresa), MUDOU, "R-ACAO-ANTIGA-SUSPENDER");
    await assert.rejects(operar(c, L.versaoId, { acao: "reativar_acesso", geracao: 1 }), MUDOU, "R-ACAO-ANTIGA-REATIVAR");
    assert.deepEqual((await liberacoes(L.versaoId)).map((l) => [l.geracao, l.revogado]), [[1, true], [2, false]], "geração 2 intacta");
    await assert.rejects(contexto(e1), NEGADO, "R-L2-NAO-REATIVA-L1");
    await assert.rejects(aceitar(e1), NEGADO);
    const e2 = await acessar(L.contratoId, L.cpf);
    assert.equal((await aceitar(e2)).reutilizado, false);
    assert.deepEqual((await liberacoes(L.versaoId)).map((l) => l.motivo_encerramento), [null, "ASSINADA"], "gatilho encerrou a geração 2 por ASSINADA");
    await contexto(e2);
    assert.equal((await aceitar(e2)).reutilizado, true, "R-RETRY-IDEMPOTENTE");
    const e3 = await acessar(L.contratoId, L.cpf);
    assert.equal((await a.query("SELECT finalidade FROM contrato_acesso_desafios WHERE validacao_id = $1", [e3.validacaoId])).rows[0].finalidade, "CONSULTA");
    await contexto(e3);
    await assert.rejects(aceitar(e3), /já foi assinado|Não foi possível validar/, "prova nova não reassina");
  });
});

test("101: versão legada (sem linha de liberação) — token v1 e v2 valem; revogação legada recusa todos", { timeout: 300_000 }, async (t) => {
  if (!(await existe(a, "contrato_liberacoes"))) { t.skip("sem a 101"); return; }
  if (!(await a.query<{ s: boolean }>("SELECT rolsuper AS s FROM pg_roles WHERE rolname = current_user")).rows[0].s) { t.skip("simular o legado exige superusuário do cluster"); return; }
  await emTransacao(async (c, nativo) => {
    const L = await liberado(c, nativo);
    await a.query("SET LOCAL session_replication_role = replica");
    await a.query("DELETE FROM contrato_liberacoes WHERE versao_id = $1", [L.versaoId]);
    await a.query("SET LOCAL session_replication_role = origin");
    const e = await acessar(L.contratoId, L.cpf);
    assert.equal(payload(e.acessoToken).liberacaoId, null);
    await contexto(e);
    // Token v1 (emitido antes da 101): mesma assinatura HMAC, sem liberação.
    const corpo = Buffer.from(JSON.stringify({ v: 1, contratoId: L.contratoId, versaoId: L.versaoId, validacaoId: e.validacaoId, exp: Date.now() + 600_000 })).toString("base64url");
    const v1 = `${corpo}.${createHmac("sha256", process.env.IDENTIDADE_OTP_PEPPER!).update("kidmais-contrato-acesso-v1|").update(corpo).digest("base64url")}`;
    await contexto({ ...e, acessoToken: v1 });
    const estadoLegado = await lib().estadoAcessoPublico(executor(a), L.versaoId) as { legado: boolean; liberacao: unknown };
    assert.deepEqual([estadoLegado.legado, estadoLegado.liberacao], [true, null], "painel vê o link legado (a tela oferece suspender com a geração 0)");
    await assert.rejects(operar(c, L.versaoId, { acao: "revogar_acesso", geracao: 1, motivo: "geração que não existe" }), MUDOU);
    assert.deepEqual(await operar(c, L.versaoId, { acao: "revogar_acesso", geracao: 0, motivo: "Revogação legada" }), { suspenso: true });
    assert.deepEqual(await liberacoes(L.versaoId), [{ geracao: 1, origem: "LEGADO_REVOGACAO", revogado: true, motivo_encerramento: null }]);
    await assert.rejects(contexto(e), NEGADO); await assert.rejects(contexto({ ...e, acessoToken: v1 }), NEGADO, "R-V1-RECUSADO-DEPOIS");
    await assert.rejects(operar(c, L.versaoId, { acao: "revogar_acesso", geracao: 0, motivo: "tela antiga do legado" }), MUDOU, "R-LEGADO-ACAO-ANTIGA");
    assert.deepEqual(await operar(c, L.versaoId, { acao: "reativar_acesso", geracao: 1 }), { reativado: true });
    assert.deepEqual((await liberacoes(L.versaoId)).map((l) => [l.geracao, l.origem, l.revogado]), [[1, "LEGADO_REVOGACAO", true], [2, "MANUAL", false]]);
    await assert.rejects(contexto(e), NEGADO, "token legado continua recusado depois de reativar");
  });
});

test("101: envio manual — flag/provedor, reserva → claim → ACEITO, mesmo clique, intervalo, teto, INCERTO, revogado e outra empresa", { timeout: 300_000 }, async (t) => {
  if (!(await existe(a, "contrato_liberacoes"))) { t.skip("sem a 101"); return; }
  const antes = process.env.CONTRATO_LINK_ENVIO;
  try {
    await emTransacao(async (c, nativo) => {
      const L = await liberado(c, nativo);
      const enviados: Array<{ destino: string; parametros: readonly string[] }> = [];
      let proximo: "ACEITO" | "RECUSADO" | "FALHA" = "ACEITO";
      const dubl = { enviar: async (x: { destino: string; parametros: readonly [string, string, string] }) => {
        enviados.push(x);
        if (proximo === "FALHA") throw new Error("tempo esgotado");
        return proximo === "ACEITO" ? { tipo: "ACEITO" as const, mensagemId: "wamid.teste" } : { tipo: "RECUSADO" as const, codigo: "131026" };
      } };
      const enviar = (chave = randomUUID(), token = c.token, empresa: string | null = c.empresa) =>
        envio().enviarLinkContrato(L.versaoId, { chaveCliente: chave }, token, { origemPublica: "https://cliente.kidmais.invalid", requestId: randomUUID() }, empresa, dubl);
      delete process.env.CONTRATO_LINK_ENVIO;
      await assert.rejects(enviar(), /ainda não está disponível/, "flag desligada");
      process.env.CONTRATO_LINK_ENVIO = "true";
      await assert.rejects(envio().enviarLinkContrato(L.versaoId, { chaveCliente: randomUUID() }, c.token, { origemPublica: "https://x.invalid", requestId: "r" }, c.empresa, null), /ainda não está disponível/, "sem provedor");
      const chave = randomUUID();
      const r1 = await enviar(chave);
      assert.equal(r1.estado, "ACEITO");
      assert.deepEqual(enviados[0], { destino: "11999998888", parametros: ["Ana", "Empresa 061", `https://cliente.kidmais.invalid/contrato/${L.contratoId}`], chave: r1.envioId });
      assert.ok(!JSON.stringify(enviados[0]).match(new RegExp(L.cpf)), "sem CPF na mensagem");
      assert.deepEqual(await enviar(chave), { envioId: r1.envioId, estado: "ACEITO", repetido: true }, "mesmo clique devolve o registro");
      await assert.rejects(enviar(), /Aguarde um minuto/, "R-INTERVALO");
      // Envio ACEITO é final: o gatilho recusa reescrever (R-ENVIO-FINAL). Teto: 4 despachos de 3 h atrás + o atual = 5 em 24 h.
      const libId = (await a.query<{ id: string }>("SELECT id FROM contrato_liberacoes WHERE versao_id = $1", [L.versaoId])).rows[0].id;
      await a.query("SAVEPOINT f");
      await assert.rejects(a.query("UPDATE contrato_acesso_envios SET despachado_em = despachado_em - interval '2 hours' WHERE id = $1", [r1.envioId]), /ENVIO_FINAL/, "R-ENVIO-FINAL");
      await a.query("ROLLBACK TO SAVEPOINT f");
      for (let i = 0; i < 4; i++) await a.query(`INSERT INTO contrato_acesso_envios (empresa_id, liberacao_id, chave_logica, estado, solicitado_por) VALUES ($1, $2, $3, 'PENDENTE', $4)`, [c.empresa, libId, `M:${libId}:x${i}`, c.usuario])
        .then(() => a.query(`UPDATE contrato_acesso_envios SET estado = 'ENVIANDO', despachado_em = clock_timestamp() - interval '3 hours' WHERE chave_logica = $1`, [`M:${libId}:x${i}`]))
        .then(() => a.query(`UPDATE contrato_acesso_envios SET estado = 'ACEITO', resultado_em = clock_timestamp(), aceito_em = clock_timestamp() WHERE chave_logica = $1`, [`M:${libId}:x${i}`]));
      await assert.rejects(enviar(), /Limite de 5 envios/, "R-TETO");
      // Exceção do provedor = INCERTO (nunca reenviado sozinho): numa versão nova da mesma empresa.
      const L2 = await liberado(c, nativo, 96);
      proximo = "FALHA";
      const r2 = await envio().enviarLinkContrato(L2.versaoId, { chaveCliente: randomUUID() }, c.token, { origemPublica: "https://cliente.kidmais.invalid", requestId: "r" }, c.empresa, dubl);
      assert.equal(r2.estado, "INCERTO");
      // Outra empresa: a sessão de B não alcança a versão de A.
      const B = await cenario(a, 0);
      await assert.rejects(enviar(randomUUID(), B.token, B.empresa), /Versão não encontrada/, "R-OUTRA-EMPRESA");
      // Revogado: nada sai.
      proximo = "ACEITO";
      const L3 = await liberado(c, nativo, 97);
      await operar(c, L3.versaoId, { acao: "revogar_acesso", geracao: 1, motivo: "suspenso antes de enviar" });
      await assert.rejects(envio().enviarLinkContrato(L3.versaoId, { chaveCliente: randomUUID() }, c.token, { origemPublica: "https://cliente.kidmais.invalid", requestId: "r" }, c.empresa, dubl), /Libere o contrato/);
    });
  } finally { if (antes === undefined) delete process.env.CONTRATO_LINK_ENVIO; else process.env.CONTRATO_LINK_ENVIO = antes; }
});

test("101: encerramento automático — descarte da versão e cancelamento do contrato encerram a liberação e cancelam o envio pendente", { timeout: 300_000 }, async (t) => {
  if (!(await existe(a, "contrato_liberacoes"))) { t.skip("sem a 101"); return; }
  await emTransacao(async (c, nativo) => {
    const L = await liberado(c, nativo);
    const libId = (await a.query<{ id: string }>("SELECT id FROM contrato_liberacoes WHERE versao_id = $1", [L.versaoId])).rows[0].id;
    await a.query(`INSERT INTO contrato_acesso_envios (empresa_id, liberacao_id, chave_logica, estado, solicitado_por) VALUES ($1, $2, 'M:p', 'PENDENTE', $3)`, [c.empresa, libId, c.usuario]);
    await a.query("UPDATE contrato_edicoes SET estado = 'CANCELADA' WHERE contrato_versao_id = $1", [L.versaoId]);
    assert.deepEqual((await liberacoes(L.versaoId)).map((l) => l.motivo_encerramento), ["DESCARTADA"]);
    assert.equal((await a.query("SELECT estado FROM contrato_acesso_envios WHERE chave_logica = 'M:p'")).rows[0].estado, "CANCELADO");
    const L2 = await liberado(c, nativo, 98);
    await a.query("UPDATE contratos SET status = 'CANCELADO', cancelado_em = clock_timestamp() WHERE id = $1", [L2.contratoId]);
    assert.deepEqual((await liberacoes(L2.versaoId)).map((l) => l.motivo_encerramento), ["CANCELADA"]);
  });
});

test("101: constraints — não desrevoga, não apaga, uma ativa por versão, pai com dependente, schema parcial visível", { timeout: 300_000 }, async (t) => {
  if (!(await existe(a, "contrato_liberacoes"))) { t.skip("sem a 101"); return; }
  await emTransacao(async (c, nativo) => {
    const L = await liberado(c, nativo);
    const libId = (await a.query<{ id: string }>("SELECT id FROM contrato_liberacoes WHERE versao_id = $1", [L.versaoId])).rows[0].id;
    const falha = async (sql: string, p: unknown[], re: RegExp, rotulo: string) => { await a.query("SAVEPOINT s"); await assert.rejects(a.query(sql, p), re, rotulo); await a.query("ROLLBACK TO SAVEPOINT s"); };
    await falha(`INSERT INTO contrato_liberacoes (empresa_id, contrato_id, versao_id, geracao, origem, liberado_por) VALUES ($1, $2, $3, 2, 'MANUAL', $4)`, [c.empresa, L.contratoId, L.versaoId, c.usuario], /contrato_liberacoes_uma_ativa/, "R-UMA-ATIVA");
    await falha("DELETE FROM contrato_liberacoes WHERE id = $1", [libId], /REGISTRO_DE_AUDITORIA/, "R-SEM-DELETE");
    const B = await cenario(a, 0);
    const outro = await liberado(c, nativo, 93);
    await falha("UPDATE contratos SET fechamento_id = $2 WHERE id = $1", [L.contratoId, outro.fechamento], /PAI_COM_DEPENDENTE/, "R-PAI");
    await falha(`INSERT INTO contrato_liberacoes (empresa_id, contrato_id, versao_id, geracao, origem, liberado_por) VALUES ($1, $2, $3, 9, 'MANUAL', $4)`, [B.empresa, L.contratoId, L.versaoId, c.usuario], /EMPRESA_DIVERGENTE/, "R-EMPRESA");
    await operar(c, L.versaoId, { acao: "revogar_acesso", geracao: 1, motivo: "teste de constraints" });
    await falha("UPDATE contrato_liberacoes SET revogado_em = NULL, revogado_por = NULL, motivo_revogacao = NULL WHERE id = $1", [libId], /LIBERACAO_FINAL/, "R-NAO-DESREVOGA");
    await falha(`INSERT INTO contrato_acesso_envios (empresa_id, liberacao_id, chave_logica, estado, solicitado_por) VALUES ($1, $2, 'M:z', 'PENDENTE', $3)`, [c.empresa, libId, c.usuario], /ENVIO_LIBERACAO_INATIVA/, "R-ENVIO-INATIVA");
    await a.query("SAVEPOINT p"); await a.query("ALTER TABLE contrato_acesso_eventos RENAME TO contrato_acesso_eventos_x");
    await assert.rejects(lib().acessoPublicoInstalado(executor(a)), /incompleta/, "R-SCHEMA-PARCIAL");
    await a.query("ROLLBACK TO SAVEPOINT p");
    await validarAgora(a);
  });
});

test("101: concorrência real — desafio × escritor que trava fechamento → contrato (sem deadlock, bloqueio observado)", { timeout: 300_000 }, async (t) => {
  if (!(await existe(a, "contrato_liberacoes"))) { t.skip("sem a 101"); return; }
  // Dados commitados para a segunda conexão; o cluster é descartável.
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a), restaurarAmbiente = ambienteAssinatura();
  let L: Awaited<ReturnType<typeof liberado>>;
  const validacoes: string[] = [];
  try {
    const c = await cenario(a, 0); const nativo = await catalogoNativo(a, c); await modeloContrato(c); L = await liberado(c, nativo, 99);
    const ident = carregar<{ criarIdentityServiceComAmbiente: (s: (x: unknown) => Promise<void>) => { iniciarDesafio: (i: Record<string, unknown>) => Promise<{ validacaoId: string }> } }>("lib/identidade/services/index.ts");
    const clienteId = (await a.query<{ c: string }>("SELECT snapshot->'contratante'->>'clienteId' c FROM contrato_versoes WHERE id = $1", [L.versaoId])).rows[0].c;
    for (let i = 0; i < 2; i++) validacoes.push((await ident.criarIdentityServiceComAmbiente(async () => {}).iniciarDesafio({ cpf: L.cpf, canal: "WHATSAPP", finalidade: "CONTRATO_ACEITE", escopo: { clienteId } })).validacaoId);
    await a.query("COMMIT");
  }
  catch (e) { await a.query("ROLLBACK"); restaurarAmbiente(); restaurarPool(); throw e; }
  restaurarPool();
  const b = await conectarDescartavel({ travar: false });
  try {
    const versaoId = L!.versaoId, contratoId = L!.contratoId;
    const empresa = (await a.query<{ e: string }>("SELECT f.empresa_id e FROM contratos k JOIN fechamentos f ON f.id = k.fechamento_id WHERE k.id = $1", [contratoId])).rows[0].e;
    const lid = (await a.query<{ id: string }>("SELECT id FROM contrato_liberacoes WHERE versao_id = $1", [versaoId])).rows[0].id;
    for (let i = 0; i < 2; i++) {
      await b.query("BEGIN");
      await b.query("SELECT id FROM fechamentos WHERE id = $1 FOR UPDATE", [L!.fechamento]);
      const validacao = validacoes[i];
      const desafio = a.query(`INSERT INTO contrato_acesso_desafios (validacao_id, empresa_id, contrato_id, versao_id, liberacao_id, finalidade) VALUES ($1, $2, $3, $4, $5, 'ACEITE')`,
        [validacao, empresa, contratoId, versaoId, lid]).then(() => "ok", (e) => e.code ?? e.message);
      let bloqueado = false;
      for (let k = 0; k < 300 && !bloqueado; k++) { bloqueado = (await b.query("SELECT wait_event_type = 'Lock' AS w FROM pg_stat_activity WHERE pid = $1", [(a as unknown as { processID: number }).processID])).rows[0]?.w === true; if (!bloqueado) await new Promise((r) => setTimeout(r, 10)); }
      assert.ok(bloqueado, "o desafio esperou o fechamento travado");
      const escritor = await b.query("SELECT id FROM contratos WHERE id = $1 FOR UPDATE", [contratoId]).then(() => "ok", (e) => e.code ?? e.message);
      await b.query(escritor === "ok" ? "COMMIT" : "ROLLBACK");
      assert.deepEqual({ escritor, desafio: await desafio }, { escritor: "ok", desafio: "ok" }, "R-SEM-DEADLOCK-DESAFIO");
    }
  } finally { restaurarAmbiente(); await encerrarDescartavel(b, false); }
});

test("101: retry do envio — 40001 injetado em cada transação curta repete só ela; o provedor é chamado uma vez; esgotado responde 409", { timeout: 300_000 }, async (t) => {
  if (!(await existe(a, "contrato_liberacoes"))) { t.skip("sem a 101"); return; }
  const antes = process.env.CONTRATO_LINK_ENVIO;
  process.env.CONTRATO_LINK_ENVIO = "true";
  const original = a.query.bind(a);
  try {
    await emTransacao(async (c, nativo) => {
      let chamadas = 0;
      const dubl = { enviar: async () => { chamadas++; return { tipo: "ACEITO" as const, mensagemId: "wamid.retry" }; } };
      // Injeta 40001 nas N primeiras execuções do comando que casa com o padrão (como o gatilho faz quando o vínculo muda).
      const injetar = (padrao: RegExp, vezes: number) => {
        let restantes = vezes, vistos = 0;
        (a as unknown as { query: unknown }).query = (sql: unknown, ...resto: unknown[]) => {
          if (typeof sql === "string" && padrao.test(sql) && restantes > 0) { restantes--; vistos++; return Promise.reject(Object.assign(new Error("could not serialize access"), { code: "40001" })); }
          return (original as (...x: unknown[]) => unknown)(sql, ...resto);
        };
        return () => vistos;
      };
      const enviar = (versaoId: string) => envio().enviarLinkContrato(versaoId, { chaveCliente: randomUUID() }, c.token, { origemPublica: "https://cliente.kidmais.invalid", requestId: randomUUID() }, c.empresa, dubl);
      const casos: Array<[string, RegExp, number]> = [
        ["reserva", /INSERT INTO public.contrato_acesso_envios/, 80],
        ["claim", /SET estado = 'ENVIANDO'/, 81],
        ["resultado", /SET estado = \$2, resultado_em/, 82],
      ];
      for (const [nome, padrao, d] of casos) {
        const L = await liberado(c, nativo, d);
        const vistos = injetar(padrao, 2);
        const antesChamadas = chamadas;
        const r = await enviar(L.versaoId);
        (a as unknown as { query: unknown }).query = original;
        assert.equal(r.estado, "ACEITO", `${nome}: concluiu depois de repetir`);
        assert.equal(vistos(), 2, `${nome}: duas falhas injetadas, terceira tentativa passou`);
        assert.equal(chamadas - antesChamadas, 1, `${nome}: provedor chamado uma única vez`);
        assert.equal((await a.query("SELECT count(*)::int n FROM contrato_acesso_envios e JOIN contrato_liberacoes l ON l.id = e.liberacao_id WHERE l.versao_id = $1", [L.versaoId])).rows[0].n, 1, `${nome}: um registro`);
      }
      // Esgotado na reserva: 409 recuperável, nada gravado, provedor não chamado.
      const L4 = await liberado(c, nativo, 83);
      injetar(/INSERT INTO public.contrato_acesso_envios/, 3);
      const antesChamadas = chamadas;
      await assert.rejects(enviar(L4.versaoId), (e: { code?: string; httpStatus?: number }) => e.code === "ACESSO_PUBLICO_CONCORRENCIA" && e.httpStatus === 409, "R-RETRY-ESGOTADO");
      (a as unknown as { query: unknown }).query = original;
      assert.equal(chamadas, antesChamadas);
      assert.equal((await a.query("SELECT count(*)::int n FROM contrato_acesso_envios e JOIN contrato_liberacoes l ON l.id = e.liberacao_id WHERE l.versao_id = $1", [L4.versaoId])).rows[0].n, 0);
      // Esgotado depois do provedor: 409, provedor chamado uma vez, envio fica ENVIANDO (a leitura o mostra como INCERTO quando vencer).
      const L5 = await liberado(c, nativo, 84);
      injetar(/SET estado = \$2, resultado_em/, 3);
      await assert.rejects(enviar(L5.versaoId), (e: { code?: string }) => e.code === "ACESSO_PUBLICO_CONCORRENCIA");
      (a as unknown as { query: unknown }).query = original;
      assert.equal(chamadas, antesChamadas + 1, "provedor nunca repetido");
    });
  } finally { (a as unknown as { query: unknown }).query = original; if (antes === undefined) delete process.env.CONTRATO_LINK_ENVIO; else process.env.CONTRATO_LINK_ENVIO = antes; }
});

test("101: leitura do painel deriva o envio vencido — PENDENTE antigo aparece ABANDONADO e ENVIANDO sem resultado aparece INCERTO, sem gravar", { timeout: 300_000 }, async (t) => {
  if (!(await existe(a, "contrato_liberacoes"))) { t.skip("sem a 101"); return; }
  await emTransacao(async (c, nativo) => {
    type Estado = { envio: { estado: string; vencido: boolean } };
    const L = await liberado(c, nativo);
    const libId = (await a.query<{ id: string }>("SELECT id FROM contrato_liberacoes WHERE versao_id = $1", [L.versaoId])).rows[0].id;
    await a.query(`INSERT INTO contrato_acesso_envios (empresa_id, liberacao_id, chave_logica, estado, solicitado_por, reservado_em) VALUES ($1, $2, 'M:v', 'PENDENTE', $3, clock_timestamp() - interval '10 minutes')`, [c.empresa, libId, c.usuario]);
    const e1 = await lib().estadoAcessoPublico(executor(a), L.versaoId) as Estado;
    assert.deepEqual([e1.envio.estado, e1.envio.vencido], ["ABANDONADO", true], "R-LEITURA-PENDENTE-VENCIDO");
    assert.equal((await a.query("SELECT estado FROM contrato_acesso_envios WHERE chave_logica = 'M:v'")).rows[0].estado, "PENDENTE", "leitura não grava");
    await a.query("UPDATE contrato_acesso_envios SET estado = 'ENVIANDO', despachado_em = clock_timestamp() - interval '10 minutes' WHERE chave_logica = 'M:v'");
    const e2 = await lib().estadoAcessoPublico(executor(a), L.versaoId) as Estado;
    assert.deepEqual([e2.envio.estado, e2.envio.vencido], ["INCERTO", true], "R-LEITURA-ENVIANDO-VENCIDO");
    await a.query("UPDATE contrato_acesso_envios SET estado = 'INCERTO', resultado_em = clock_timestamp() WHERE chave_logica = 'M:v'");
    const e3 = await lib().estadoAcessoPublico(executor(a), L.versaoId) as Estado;
    assert.deepEqual([e3.envio.estado, e3.envio.vencido], ["INCERTO", false]);
  });
});
