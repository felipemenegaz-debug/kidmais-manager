import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import ts from "typescript";
import type { Client } from "pg";
import { hashToken } from "../autenticacao/senha.ts";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { cod, empresa, porTransacao, SENHA_FALSA, vincular } from "../marketing/harness-postgres.ts";

const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const exigirCjs = createRequire(import.meta.url);
const extensoes = exigirCjs.extensions as unknown as Record<string, (m: { _compile(code: string, filename: string): void }, filename: string) => void>;
extensoes[".ts"] = (m, filename) => {
  const saida = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName: filename,
  }).outputText.replace(/require\("@\/([^"\n]+)"\)/g, (_t, caminho: string) => `require(${JSON.stringify(resolve(raiz, caminho))})`);
  m._compile(saida, filename);
};
process.env.EQUIPE_ENABLED = "true";
process.env.EQUIPE_APP_ENABLED = "true";
process.env.ADMIN_AUTH_SECRET = `segredo-sintetico-de-teste-${"x".repeat(24)}`;

type R = Record<string, unknown>;
type Ctx = { token: string; requestId: string; userAgent: null; empresaSolicitada: null };
type Pedido = { id: string; nome: string; telefone: string; funcoes: string[]; menorDeIdade: boolean; cadastros: { id: string; nome: string; ativo: boolean }[] };
type Cadastros = { disponivel: boolean; codigo: string | null; usamOAplicativo: string[]; pedidos: Pedido[]; aprovado?: { prestadorId: string; nome: string; telefone: string; segredo: string; buffet: string } };
type Pedidos = { pedirCadastro(raw: unknown): Promise<R>; consultarCadastros(ctx: Ctx): Promise<Cadastros>; comandarCadastros(raw: unknown, ctx: Ctx): Promise<Cadastros> };
type Conta = { entrarNoApp(raw: unknown, token: string | null): Promise<{ resposta: R; sessao: null | { token: string } }>; atualizarDadosDoApp(raw: unknown, token: string | null): Promise<{ alterados: number }> };
type Leitura = { consultarApp(token: string | null): Promise<{ dados: { pessoa: R & { endereco: R | null } } }> };
type Painel = { comandarAcessoAoApp(id: string, raw: unknown, ctx: Ctx): Promise<R & { destino?: { telefone: string | null; confirmar: boolean } }>; consultarAcessoAoApp(id: string, ctx: Ctx): Promise<R & { contato: null | { telefone: string; endereco: string | null } }> };
const erro = (status: number, re?: RegExp) => (e: unknown) => (e as { status?: number }).status === status && (!re || re.test((e as Error).message));

/**
 * Cadastro pelo aplicativo (M02-F5b) pelos SERVIÇOS REAIS no PostgreSQL DESCARTÁVEL: código, pedido, aprovação, entrada com endereço.
 * No modelo 171 (sem a 178) prova indisponível sem erro de SQL. Fixtures sintéticas. Nenhum telefone, nome ou link pode ir ao log.
 */
test("M02-F5b: código, pedido, aprovação e endereço pelos serviços reais", { skip: !opt(), timeout: 300_000 }, async () => {
  const c1 = await conectarDescartavel(), c2 = await conectarDescartavel({ travar: false }), c3 = await conectarDescartavel({ travar: false });
  const tela = new AsyncLocalStorage<Client>(); let consultas = 0;
  (globalThis as { __kidmaisPgPool?: unknown }).__kidmaisPgPool = { query: (sql: string, v?: unknown[]) => { consultas += 1; return (tela.getStore() ?? c1).query(sql, v); },
    connect: async () => { const c = tela.getStore() ?? c1; return { query: (sql: string, v?: unknown[]) => { consultas += 1; return c.query(sql, v); }, release() {} }; } };
  const log: string[] = [], originais = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  for (const k of Object.keys(originais) as Array<keyof typeof originais>) console[k] = (...a: unknown[]) => { log.push(format(...a)); originais[k](...a); };
  try {
    const usar = <T>(f: string) => exigirCjs(resolve(raiz, f)) as T;
    const ped = usar<Pedidos>("lib/equipe-app/pedidos.ts"), conta = usar<Conta>("lib/equipe-app/conta.ts"), leitura = usar<Leitura>("lib/equipe-app/leitura.ts"), painel = usar<Painel>("lib/equipe-app/painel.ts");
    const privacidadeVersao = usar<{ versaoVigente(d: string): { versao: string } }>("lib/cadastro/documentos-legais.ts").versaoVigente("PRIVACIDADE").versao;
    const termosVersao = usar<{ TERMOS_APP_VERSAO: string }>("lib/equipe-app/textos.ts").TERMOS_APP_VERSAO;
    const um = async (sql: string, v: unknown[] = []) => (await c3.query(sql, v)).rows[0];
    const pidC3 = (await um("SELECT pg_backend_pid() AS n")).n, pidC2 = (await c2.query("SELECT pg_backend_pid() AS n")).rows[0].n;
    /** Espera c2 bater mesmo na trava de c3, até 10 s. Outra conexão presa em c3 não serve. */
    const presa = async () => {
      for (let k = 0; k < 200; k += 1) {
        if ((await c1.query("SELECT 1 WHERE $1::int=ANY(pg_blocking_pids($2::int))", [pidC3, pidC2])).rowCount) return;
        await new Promise(r => setTimeout(r, 50));
      }
      assert.fail("a segunda conexão não chegou à trava");
    };
    const emTx = porTransacao(c3);
    const A = await emTx(() => empresa(c3, "Buffet Cadastro A " + cod("a"))), B = await emTx(() => empresa(c3, "Buffet Cadastro B " + cod("b")));
    const pessoa = (e: string, papel: "REPRESENTANTE_AUTORIZADO" | "ADMINISTRATIVO") => emTx(async () => {
      const u = (await c3.query<{ id: string }>("INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Usuário sintético', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text AS id", [`${cod("u")}@cadastro.test`, SENHA_FALSA])).rows[0].id;
      const { membership } = await vincular(c3, e, u, papel, "Usuário sintético");
      for (const cap of ["FESTA_CONSULTAR", "FESTA_OPERAR"]) await c3.query("INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Fixture')", [e, membership, cap, u]);
      const token = randomBytes(32).toString("base64url");
      await c3.query("INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em) VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours')", [u, hashToken(token), hashToken(randomBytes(32).toString("base64url"))]);
      return (): Ctx => ({ token, requestId: randomUUID(), userAgent: null, empresaSolicitada: null });
    });
    const gA = await pessoa(A, "REPRESENTANTE_AUTORIZADO"), gA2 = await pessoa(A, "REPRESENTANTE_AUTORIZADO"), opA = await pessoa(A, "ADMINISTRATIVO"), gB = await pessoa(B, "REPRESENTANTE_AUTORIZADO");
    const tel = "6190" + String(Date.now()).slice(-7), outro = "6191" + String(Date.now()).slice(-7);
    const pedido = (codigo: string, x: R = {}) => ({ acao: "enviar", codigo, nome: "Marina Sintética Lopes", telefone: tel, nascimento: "1995-03-12", funcoes: [" Monitora ", "Recepção", "Monitora"], ciente: true, privacidadeVersao, ...x });

    if (!(await um("SELECT to_regclass('public.equipe_cadastro_pedidos') IS NOT NULL AS ok")).ok) {
      assert.deepEqual(await ped.consultarCadastros(gA()), { disponivel: false });
      await assert.rejects(ped.pedirCadastro({ acao: "ver", codigo: "ABCDEF" }), erro(404));
      await assert.rejects(ped.comandarCadastros({ acao: "abrir" }, gA()), erro(503));
      return;
    }

    // Código: só a Gestão liga; reabrir mantém o mesmo; pausado, não abre.
    assert.deepEqual(await ped.consultarCadastros(opA()), { disponivel: false }, "quem não é Gestão não recebe pedidos");
    await assert.rejects(ped.comandarCadastros({ acao: "abrir" }, opA()), erro(403));
    const codigo = (await ped.comandarCadastros({ acao: "abrir" }, gA())).codigo!;
    assert.match(codigo, /^[A-HJ-NP-Z2-9]{6}$/);
    assert.equal((await ped.comandarCadastros({ acao: "pausar" }, gA())).codigo, null);
    await assert.rejects(ped.pedirCadastro(pedido(codigo)), erro(404));
    assert.equal((await ped.comandarCadastros({ acao: "abrir" }, gA())).codigo, codigo);
    assert.deepEqual(Object.keys(await ped.pedirCadastro({ acao: "ver", codigo })), ["buffet"], "ver só devolve o nome do buffet");

    // Pedido: conferências, e a mesma resposta para o repetido.
    const jovem = new Date(Date.now() - 15 * 365.25 * 86_400_000).toISOString().slice(0, 10), dezessete = new Date(Date.now() - 17.5 * 365.25 * 86_400_000).toISOString().slice(0, 10);
    await assert.rejects(ped.pedirCadastro(pedido(codigo, { nascimento: jovem })), erro(400, /16 anos/));
    await assert.rejects(ped.pedirCadastro(pedido(codigo, { nome: "Marina" })), erro(400, /nome completo/));
    await assert.rejects(ped.pedirCadastro(pedido(codigo, { funcoes: [" "] })), erro(400));
    await assert.rejects(ped.pedirCadastro(pedido(codigo, { nome: "\u{20BB7} \u{20BB7}" })), erro(400, /nome completo/));
    // Pausa com a empresa presa e um envio junto: o envio espera e recebe o código pausado, sem travar os dois.
    await c3.query("BEGIN"); await c3.query("SELECT 1 FROM empresas WHERE id=$1 FOR UPDATE", [A]);
    const juntos = tela.run(c2, () => ped.pedirCadastro(pedido(codigo))).then(() => null, (e: unknown) => e);
    await presa();
    await c3.query("UPDATE equipe_cadastro_codigos SET ativo=false WHERE empresa_id=$1", [A]); await c3.query("COMMIT");
    assert.ok(erro(404)(await juntos));
    await ped.comandarCadastros({ acao: "abrir" }, gA());
    await assert.rejects(ped.pedirCadastro(pedido(codigo, { ciente: false })), erro(400, /privacidade/));
    const primeira = await ped.pedirCadastro(pedido(codigo));
    assert.deepEqual(await ped.pedirCadastro(pedido(codigo)), primeira, "repetido responde igual");
    assert.deepEqual(await ped.pedirCadastro(pedido(codigo, { telefone: "+55 " + tel })), primeira, "com 55 é o mesmo celular");
    await assert.rejects(ped.pedirCadastro(pedido(codigo, { funcoes: Array.from({ length: 12 }, (_, k) => String.fromCodePoint(0x4e00 + k).repeat(60)) })), erro(400, /comprida/));
    await ped.pedirCadastro(pedido(codigo, { telefone: outro, nascimento: dezessete, nome: "Pedro Sintético Lima" }));
    const lista = (await ped.consultarCadastros(gA())).pedidos;
    assert.deepEqual(lista.map(p => [p.nome, p.menorDeIdade, p.cadastros.length]), [["Marina Sintética Lopes", false, 0], ["Pedro Sintético Lima", true, 0]]);
    assert.deepEqual(lista[0].funcoes, ["Monitora", "Recepção"]);
    assert.ok(!JSON.stringify(lista).includes("1995-03-12"), "o buffet não recebe a data de nascimento");
    assert.equal((await ped.consultarCadastros(gB())).pedidos.length, 0, "outra empresa não vê");
    await assert.rejects(ped.comandarCadastros({ acao: "recusar", pedidoId: lista[0].id }, gB()), erro(404), "nem decide");
    await assert.rejects(ped.comandarCadastros({ acao: "aprovar", pedidoId: lista[0].id }, opA()), erro(403));

    // Duas telas aprovando juntas: um cadastro e um link só.
    const aprovar = (c: Client, raw: unknown, quem = gA) => tela.run(c, () => ped.comandarCadastros(raw, quem()));
    const rs = await Promise.allSettled([aprovar(c1, { acao: "aprovar", pedidoId: lista[0].id }), aprovar(c2, { acao: "aprovar", pedidoId: lista[0].id }, gA2)]);
    const bons = rs.filter(r => r.status === "fulfilled");
    assert.equal(bons.length, 1, JSON.stringify(rs.map(r => r.status === "rejected" ? String(r.reason) : "ok")));
    assert.ok(rs.some(r => r.status === "rejected" && erro(409, /já foi respondido/)(r.reason)), "a outra recebe o conflito, não um erro qualquer");
    const ap = bons[0].value.aprovado!;
    assert.equal((await um("SELECT count(*)::int AS n FROM equipe_app_links WHERE prestador_id=$1", [ap.prestadorId])).n, 1, "um link ao todo, contando os encerrados");
    assert.deepEqual([ap.nome, ap.telefone], ["Marina Sintética Lopes", tel]);
    assert.equal((await um("SELECT count(*)::int AS n FROM prestadores WHERE empresa_id=$1 AND telefone=$2", [A, tel])).n, 1);
    assert.deepEqual(await um("SELECT estado,nome,telefone,nascimento::text AS nascimento,funcoes,prestador_id FROM equipe_cadastro_pedidos WHERE id=$1", [lista[0].id]),
      { estado: "APROVADO", nome: null, telefone: null, nascimento: "1995-03-12", funcoes: null, prestador_id: ap.prestadorId }, "dados saem do pedido");

    // Recusa: não cria nada e apaga os dados.
    await ped.comandarCadastros({ acao: "recusar", pedidoId: lista[1].id }, gA());
    assert.equal((await um("SELECT count(*)::int AS n FROM prestadores WHERE empresa_id=$1 AND telefone=$2", [A, outro])).n, 0);
    assert.equal((await um("SELECT nome FROM equipe_cadastro_pedidos WHERE id=$1", [lista[1].id])).nome, null);

    // Entrada pelo link da aprovação: endereço obrigatório e guardado; o painel mostra só para a Gestão.
    const endereco = { cep: "70000-000", logradouro: "Quadra Sintética 1", numero: "S/N", complemento: "", bairro: "Asa Teste", cidade: "Brasília", uf: "df" };
    const visto = (await conta.entrarNoApp({ acao: "ver", segredo: ap.segredo }, null)).resposta;
    assert.equal((visto.cadastro as R).comEndereco, true);
    const d = String(100_000_000 + Number(BigInt("0x" + randomBytes(4).toString("hex")) % 800_000_000n)).split("").map(Number);
    for (const n of [9, 10]) d.push(((d.slice(0, n).reduce((a, x, i) => a + x * (n + 1 - i), 0) * 10) % 11) % 10);
    const cad = { acao: "cadastrar", segredo: ap.segredo, nome: "Marina Sintética Lopes", cpf: d.join(""), email: "marina@cadastro.test", telefone: tel, nascimento: "1995-03-12", aceite: true, termosVersao, privacidadeVersao };
    await assert.rejects(conta.entrarNoApp(cad, null), erro(400, /endereço/));
    await assert.rejects(conta.entrarNoApp({ ...cad, endereco: { ...endereco, cep: "123" } }, null), erro(400, /CEP/));
    await assert.rejects(conta.entrarNoApp({ ...cad, endereco, nascimento: "1995-03-13" }, null), erro(409, /data de nascimento é diferente/), "a conta nasce com a data aprovada");
    const s = (await conta.entrarNoApp({ ...cad, endereco }, null)).sessao!;
    assert.equal((await um("SELECT nascimento FROM equipe_cadastro_pedidos WHERE id=$1", [lista[0].id])).nascimento, null, "conferido, sai do pedido");
    assert.deepEqual((await ped.consultarCadastros(gA())).usamOAplicativo, [ap.prestadorId]);
    assert.deepEqual((await ped.consultarCadastros(gB())).usamOAplicativo, [], "outra empresa não vê quem usa");
    const meu = (await leitura.consultarApp(s.token)).dados.pessoa;
    assert.deepEqual(meu.endereco, { ...endereco, cep: "70000000", uf: "DF" });
    const naFicha = (await painel.consultarAcessoAoApp(ap.prestadorId, gA())).contato!;
    assert.equal(naFicha.telefone, tel); assert.match(naFicha.endereco!, /Quadra Sintética 1, S\/N, Asa Teste, Brasília\/DF, CEP 70000-000/);
    assert.equal((await painel.consultarAcessoAoApp(ap.prestadorId, opA())).contato, null, "operador não vê o contato informado");
    // Aceitou a minuta5, que já autorizava o contato: recebe o aceite novo e continua podendo corrigir o endereço.
    const pessoaNoApp = async () => { const p = (await leitura.consultarApp(s.token)).dados.pessoa as R; return [p.aceiteNovo === true, p.contatoAutorizado]; };
    assert.deepEqual(await pessoaNoApp(), [false, true]);
    await um("UPDATE equipe_pessoas SET termos_versao='2026-12-22-minuta5' WHERE cpf=$1", [d.join("")]);
    assert.deepEqual(await pessoaNoApp(), [true, true]);
    const eu = (await leitura.consultarApp(s.token)).dados.pessoa as R, corrigir = (numero: string) => conta.atualizarDadosDoApp({ nome: eu.nome, email: eu.email, telefone: eu.telefone, endereco: { ...endereco, numero } }, s.token);
    assert.deepEqual([(await corrigir("9")).alterados, (await corrigir(endereco.numero)).alterados], [1, 1]);
    await um("UPDATE equipe_pessoas SET termos_versao='2026-12-22-minuta4' WHERE cpf=$1", [d.join("")]);
    assert.deepEqual(await pessoaNoApp(), [true, false]);
    assert.equal((await painel.consultarAcessoAoApp(ap.prestadorId, gA())).contato, null, "quem aceitou o texto anterior não tem o contato mostrado");
    await assert.rejects(conta.atualizarDadosDoApp({ nome: "Marina Souza", email: "marina@pedidos.test", telefone: tel, endereco }, s.token), erro(409, /aceite os termos novos/));
    await assert.rejects(conta.atualizarDadosDoApp({ aceite: true, termosVersao: "2026-12-22-minuta4", privacidadeVersao }, s.token), erro(409, /atualizados/));
    assert.equal((await conta.atualizarDadosDoApp({ aceite: true, termosVersao, privacidadeVersao }, s.token)).alterados, 1);
    assert.ok((await painel.consultarAcessoAoApp(ap.prestadorId, gA())).contato, "aceitou: a Gestão volta a ver");
    const dados = { nome: "Marina Sintética Lopes", email: "marina@cadastro.test", telefone: tel };
    assert.equal((await conta.atualizarDadosDoApp({ ...dados, endereco }, s.token)).alterados, 0, "igual não gera histórico");
    assert.equal((await conta.atualizarDadosDoApp({ ...dados, endereco: { ...endereco, numero: "7" } }, s.token)).alterados, 1);
    const ev = await um("SELECT dados::text AS d FROM equipe_app_eventos WHERE tipo='DADOS_ATUALIZADOS' ORDER BY criado_em DESC LIMIT 1");
    assert.deepEqual(JSON.parse(ev.d), { campos: ["endereco"] }, "o histórico guarda só o nome do campo");

    // Telefone já cadastrado: exige escolher; usar o existente não cria outro e troca o link.
    await um("UPDATE prestadores SET telefone='55'||telefone WHERE id=$1", [ap.prestadorId]);
    await ped.pedirCadastro(pedido(codigo));
    const rep = (await ped.consultarCadastros(gA())).pedidos[0];
    assert.deepEqual(rep.cadastros.map(c => c.id), [ap.prestadorId]);
    await assert.rejects(ped.comandarCadastros({ acao: "aprovar", pedidoId: rep.id }, gA()), erro(409, /Já existe um cadastro/));
    const alheio = (await um("INSERT INTO prestadores(empresa_id,tipo,nome,telefone,criado_por) SELECT $1,'PESSOA','Alheio',$2,criado_por FROM prestadores WHERE id=$3 RETURNING id", [B, tel, ap.prestadorId])).id;
    await assert.rejects(ped.comandarCadastros({ acao: "aprovar", pedidoId: rep.id, cadastroId: alheio }, gA()), erro(409), "cadastro de outra empresa não serve");
    await um("UPDATE equipe_pessoas SET telefone=$2 WHERE cpf=$1", [d.join(""), outro]);
    await assert.rejects(ped.comandarCadastros({ acao: "aprovar", pedidoId: rep.id, cadastroId: ap.prestadorId }, gA()), erro(409, /já usa o aplicativo com outros dados/), "link não vai para o celular antigo");
    // Da recusa à ficha: o link novo vai para o celular da conta; sem o aceite, para nenhum.
    const naFichaEmitir = async () => (await painel.comandarAcessoAoApp(ap.prestadorId, { acao: "emitir" }, gA())).destino;
    assert.deepEqual(await naFichaEmitir(), { telefone: outro, confirmar: false });
    await um("UPDATE equipe_pessoas SET termos_versao='2026-12-22-minuta4' WHERE cpf=$1", [d.join("")]);
    assert.deepEqual(await naFichaEmitir(), { telefone: null, confirmar: true });
    await um("UPDATE equipe_pessoas SET termos_versao=$2,telefone=$3 WHERE cpf=$1", [d.join(""), termosVersao, tel]);
    // Correção de celular começada antes da aprovação: a aprovação espera e vê o número novo.
    await c3.query("BEGIN"); await c3.query("UPDATE equipe_pessoas SET telefone=$2 WHERE cpf=$1", [d.join(""), outro]);
    const espera = tela.run(c2, () => ped.comandarCadastros({ acao: "aprovar", pedidoId: rep.id, cadastroId: ap.prestadorId }, gA2())).then(() => null, (e: unknown) => e);
    await presa(); await c3.query("COMMIT");
    assert.ok(erro(409, /outros dados/)(await espera));
    await um("UPDATE equipe_pessoas SET telefone=$2,nascimento='1995-03-13' WHERE cpf=$1", [d.join(""), tel]);
    await assert.rejects(ped.comandarCadastros({ acao: "aprovar", pedidoId: rep.id, cadastroId: ap.prestadorId }, gA()), erro(409, /outros dados/));
    await um("UPDATE equipe_pessoas SET nascimento='1995-03-12' WHERE cpf=$1", [d.join("")]);
    const de = (await ped.comandarCadastros({ acao: "aprovar", pedidoId: rep.id, cadastroId: ap.prestadorId }, gA())).aprovado!;
    assert.equal(de.prestadorId, ap.prestadorId);
    assert.equal((await um("SELECT count(*)::int AS n FROM prestadores WHERE empresa_id=$1 AND telefone=ANY($2::text[])", [A, [tel, "55" + tel]])).n, 1);
    assert.equal((await um("SELECT count(*)::int AS n FROM equipe_app_links WHERE prestador_id=$1 AND encerrado_em IS NULL", [ap.prestadorId])).n, 1, "um link vivo");
    // Cadastro inativo: só com `reativar`, na mesma transação; recusado por outro motivo, continua inativo.
    const cadastroDele = () => um("SELECT ativo,revisao FROM prestadores WHERE id=$1", [ap.prestadorId]);
    await um("UPDATE prestadores SET ativo=false WHERE id=$1", [ap.prestadorId]);
    const antesDele = await cadastroDele();
    await ped.pedirCadastro(pedido(codigo));
    const volta = (await ped.consultarCadastros(gA())).pedidos.find(p => p.telefone === tel)!, reativar = { acao: "aprovar", pedidoId: volta.id, cadastroId: ap.prestadorId, reativar: true };
    assert.deepEqual(volta.cadastros.map(c => [c.id, c.ativo]), [[ap.prestadorId, false]]);
    await assert.rejects(ped.comandarCadastros({ ...reativar, reativar: false }, gA()), erro(409, /inativo/));
    await assert.rejects(ped.comandarCadastros(reativar, opA()), erro(403));
    await assert.rejects(ped.comandarCadastros(reativar, gB()), erro(404), "outra empresa não reativa");
    await um("UPDATE equipe_pessoas SET nascimento='1995-03-13' WHERE cpf=$1", [d.join("")]);
    await assert.rejects(ped.comandarCadastros(reativar, gA()), erro(409, /outros dados/));
    await um("UPDATE equipe_pessoas SET nascimento='1995-03-12' WHERE cpf=$1", [d.join("")]);
    assert.deepEqual(await cadastroDele(), antesDele, "recusa não reativa");
    const re = (await ped.comandarCadastros(reativar, gA())).aprovado!;
    assert.equal(re.prestadorId, ap.prestadorId);
    assert.deepEqual(await cadastroDele(), { ativo: true, revisao: antesDele.revisao + 1 });
    const evs = (await c3.query("SELECT dados FROM festa_equipe_eventos WHERE prestador_id=$1 AND tipo='PRESTADOR_ATUALIZADO'", [ap.prestadorId])).rows;
    assert.deepEqual(evs.map(x => [x.dados.antes, x.dados.depois, x.dados.origem]), [[{ ativo: false }, { ativo: true }, "PEDIDO_DO_APLICATIVO"]]);
    assert.equal((await um("SELECT count(*)::int AS n FROM prestadores WHERE empresa_id=$1 AND telefone=ANY($2::text[])", [A, [tel, "55" + tel]])).n, 1, "ninguém repetido");
    // Última vaga da fila: dois envios juntos, só um entra.
    const cheios = (await um("SELECT count(*)::int AS n FROM equipe_cadastro_pedidos WHERE empresa_id=$1 AND estado='PENDENTE'", [A])).n;
    await um("INSERT INTO equipe_cadastro_pedidos(empresa_id,nome,telefone,nascimento,funcoes,privacidade_versao) SELECT $1,'Fila Sintética','62'||lpad(g::text,9,'0'),'1990-01-01','{Monitor}','v1' FROM generate_series(1,$2::int) g", [A, 199 - cheios]);
    const fila = await Promise.allSettled([c1, c2].map((c, k) => tela.run(c, () => ped.pedirCadastro(pedido(codigo, { telefone: "6390000000" + k })))));
    assert.deepEqual(fila.map(r => r.status).sort(), ["fulfilled", "rejected"]);
    assert.equal((await um("SELECT count(*)::int AS n FROM equipe_cadastro_pedidos WHERE empresa_id=$1 AND estado='PENDENTE'", [A])).n, 200);
    // Rota inteira sem origem confiável: o buffet A gasta a cota dele (e os códigos errados, a deles) sem fechar o B.
    const codigoB = (await ped.comandarCadastros({ acao: "abrir" }, gB())).codigo!;
    process.env.ADMIN_AUTH_ORIGIN = "http://localhost:3999";
    const { POST } = usar<{ POST(r: unknown, c?: unknown): Promise<Response> }>("app/equipe-app/api/pedido/route.ts"), { NextRequest } = exigirCjs("next/server") as typeof import("next/server");
    const chamar = async (corpo: R) => (await POST(new NextRequest("http://localhost:3999/equipe-app/api/pedido", { method: "POST", headers: { origin: "http://localhost:3999", "content-type": "application/json" }, body: JSON.stringify(corpo) }), {})).status;
    const conta200 = async (c: string) => { const n: Record<number, number> = {}; for (let k = 0; k < 201; k += 1) { const st = await chamar({ acao: "ver", codigo: c }); n[st] = (n[st] ?? 0) + 1; } return n; };
    assert.deepEqual(await conta200(codigo), { 200: 200, 429: 1 });
    assert.equal(await chamar(pedido(codigoB)), 200);
    await ped.comandarCadastros({ acao: "pausar" }, gB());
    assert.equal(await chamar(pedido(codigoB, { telefone: outro })), 404, "código pausado para antes de gravar");
    await ped.comandarCadastros({ acao: "abrir" }, gB());
    let livre = ""; for (const x of ["ZZZZZZ", "YYYYYY", "XXXXXX", "WWWWWW"]) if (!livre && !(await um("SELECT 1 AS n FROM equipe_cadastro_codigos WHERE codigo=$1", [x]))) livre = x;
    assert.ok(livre);
    assert.deepEqual(await conta200(livre), { 404: 199, 429: 2 }, "os códigos que não valem dividem uma cota só, que já tinha a tentativa feita na pausa do B");
    // Relógio parado: a recarga do índice a cada 30 s é permitida e não pode cair no meio desta conta.
    const relogio = Date.now, parado = relogio();
    try {
      Date.now = () => parado; await chamar({ acao: "ver", codigo: livre });
      const antes = consultas;
      for (const x of [codigo, livre, codigo, livre]) assert.equal(await chamar({ acao: "ver", codigo: x }), 429);
      assert.equal(consultas, antes, "acima da cota, nada chega ao banco");
      // Tentativas durante a pausa não gastam a cota do buffet: ao reabrir, o primeiro pedido entra.
      const codigoC = codigoB; await ped.comandarCadastros({ acao: "pausar" }, gB());
      for (let k = 0; k < 201; k += 1) assert.equal(await chamar({ acao: "ver", codigo: codigoC }), 429, "pausado divide a cota dos que não valem, já esgotada");
      await ped.comandarCadastros({ acao: "abrir" }, gB());
      assert.equal(await chamar({ acao: "ver", codigo: codigoC }), 200);
    } finally { Date.now = relogio; }
    assert.equal(await chamar({ acao: "ver", codigo: codigoB }), 200, "o buffet B segue aberto");
    const saida = log.join("\n");
    for (const x of [tel, outro, ap.segredo, de.segredo, re.segredo, "Marina", d.join("")]) assert.ok(!saida.includes(x), "nada pessoal no log");
  } finally {
    Object.assign(console, originais);
    for (const c of [c3, c2, c1]) await encerrarDescartavel(c);
  }
});
