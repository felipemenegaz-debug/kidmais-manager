import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import {
  ambienteAssinatura, assinarComoCliente, carregar, catalogoNativo, cenario, congelarEAssinarKidmais, cpfValido, dia, executor, id, poolNaTransacao, validarAgora,
  type Cenario,
} from "../../scripts/integracao-importados-test-support.ts";
import { travarConfiguracaoAgenda } from "../agenda/trava-configuracao.ts";
import { derivarTokenLink, gerarTokenArea, hashCodigoArea, hashTokenArea } from "./tokens.ts";

/**
 * Link do contratante por cliente (161), comportamento no PostgreSQL DESCARTÁVEL. Festas reais (contrato gerado e assinado).
 * Cobre: entrada com zero, uma e várias festas abertas (D-LC-5), criação do contratante na entrada, recusas sem rastro;
 * gerar, mostrar, copiar e gerar novo, com a trilha; links antigos de festa (D-LC-4); código pedido antes da troca do link
 * (D-LC-6); segredo trocado; mescla; outro buffet; segundo responsável; regras do banco por SQL direto; rollback com dados;
 * "Gerar link novo" × entrada em duas conexões; e o código novo sobre o banco SEM a 161 (o runner roda a suíte também no
 * modelo 160). O código antigo sobre o banco com a 161 são as suítes da 123, 125, 156 e 160 rodando no modelo 161.
 * Cada teste termina em ROLLBACK, menos a corrida (fixtures confirmadas; o runner recria o banco).
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
let a: Client;
let b: Client;
let com161 = false;
type Operar = Parameters<typeof congelarEAssinarKidmais>[1];
const MODELO = {
  titulo: "Contrato", contratada: { nome: "Buffet Teste Ltda", documento: "12.345.678/0001-90", endereco: "Rua Teste, 2", representante: "Pessoa Teste" },
  preambulo: [], observacoes: [], cidadeAssinatura: "Cidade Teste",
  clausulas: [{ titulo: "Objeto", texto: "Festa em {{festa.data}} das {{festa.inicio}} às {{festa.fim}} ({{festa.pacote}}), {{festa.convidados}} convidados, {{valor.total}}, {{pagamento.condicao}}. {{contratante.tipo_documento}} {{contratante.documento}}." }],
};
const DOWN = readFileSync("database/rollback/20261214_161_area_familia_link_cliente_down.sql", "utf8");
const semTransacao = (sql: string) => sql.replace(/^BEGIN( ISOLATION LEVEL READ COMMITTED)?;\s*$/m, "").replace(/^COMMIT;\s*$/m, "");
// Segredos sintéticos, só do teste.
const SEGREDO = Buffer.alloc(32, 61);
const OUTRO_SEGREDO = Buffer.alloc(32, 62);
const LIGADO = { ligado: true, segredo: SEGREDO };

const acesso = () => carregar<typeof import("./acesso.ts")>("lib/area-familia/acesso.ts");
const admin = () => carregar<typeof import("./admin.ts")>("lib/area-familia/admin.ts");
const doCliente = () => carregar<typeof import("./link-cliente.ts")>("lib/area-familia/link-cliente.ts");
const varias = () => carregar<typeof import("./varias-festas.ts")>("lib/area-familia/varias-festas.ts");
const entradaLigada = () => doCliente().entradaPeloLinkDoCliente({
  AREA_FAMILIA_ENABLED: "true", AREA_FAMILIA_LINK_CLIENTE_ENABLED: "true", AREA_FAMILIA_LINK_SEGREDO: SEGREDO.toString("base64"),
});
const pepper = () => process.env.IDENTIDADE_OTP_PEPPER as string;

const nativos = new Map<string, Awaited<ReturnType<typeof catalogoNativo>>>();
async function emTx(corpo: () => Promise<void>) {
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  try { await corpo(); } finally { await a.query("ROLLBACK"); nativos.clear(); restaurarAmbiente(); restaurarPool(); }
}
async function isolado(corpo: () => Promise<void>) {
  await a.query("SAVEPOINT caso");
  try { await corpo(); } finally { await a.query("ROLLBACK TO SAVEPOINT caso"); }
}

type Festa = {
  c: Cenario; festaId: string; contratoId: string; fechamentoId: string; codigo: string; cpf: string; clienteId: string;
  ctx: { empresaId: string; usuarioId: string };
};
const novoCliente = (empresa: string, cpf = cpfValido()) => id(a,
  `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
   VALUES ('Maria Contratante Silva', $1, $2::uuid, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`,
  [cpf, empresa, `${randomUUID()}@example.invalid`]);

/** Festa real, com contrato assinado pelos dois lados; `irma` reaproveita a empresa e o cliente de outra festa. */
async function festa(diasAteFesta: number, o: { irma?: Festa; c?: Cenario } = {}): Promise<Festa> {
  const c = o.irma?.c ?? o.c ?? await cenario(a, 0);
  let nativo = nativos.get(c.empresa);
  if (!nativo) {
    nativo = await catalogoNativo(a, c);
    nativos.set(c.empresa, nativo);
    await travarConfiguracaoAgenda(executor(a), c.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
  }
  await a.query(`INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por)
                 SELECT $1::uuid, 1, $2::jsonb, $3, $4::uuid WHERE NOT EXISTS (SELECT 1 FROM modelos_contrato_empresa WHERE empresa_id = $1::uuid)`,
    [c.empresa, JSON.stringify(MODELO), "a".repeat(64), c.usuario]);
  const cpf = o.irma?.cpf ?? cpfValido();
  const clienteId = o.irma?.clienteId ?? await novoCliente(c.empresa, cpf);
  const anivId = await id(a, "INSERT INTO aniversariantes (cliente_id, nome, data_nascimento) VALUES ($1::uuid, 'Ana Maria Sintética', '2019-05-10') RETURNING id", [clienteId]);
  const fechamentoId = await id(a, `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
        categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, aniversariante_id, status)
      SELECT $1::date, '10:00', '22:00', $2::uuid, $3::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 30, 30, 100, 100, 100, 'ATENDIMENTO_KIDMAIS', $5::uuid, $6::uuid, 'AGUARDANDO_CONTRATO'
        FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $4::uuid LIMIT 1 RETURNING fechamentos.id`,
    [dia(diasAteFesta), nativo.turno, c.empresa, c.pacote, clienteId, anivId]);
  const contratos = carregar<typeof import("../contratos/services/contrato.service.ts")>("lib/contratos/services/contrato.service.ts");
  const gerado = await contratos.gerarContrato({ fechamentoId } as never, { usuarioId: c.usuario, origem: "SISTEMA", executor: executor(a) } as never) as { contrato: { id: string }; versao: { id: string } };
  const adm = carregar<typeof import("../contratos/services/administrativo.service.ts")>("lib/contratos/services/administrativo.service.ts");
  await congelarEAssinarKidmais(a, adm.operarContrato as unknown as Operar, gerado.versao.id, c.empresa, c.token, nativo.tokenRepresentante);
  await assinarComoCliente(gerado.contrato.id, cpf);
  const festaId = (await a.query<{ id: string }>("SELECT id::text AS id FROM festas WHERE contrato_id = $1::uuid", [gerado.contrato.id])).rows[0]?.id;
  assert.ok(festaId, "a festa nasce na formalização");
  const codigo = (await a.query<{ codigo: string }>("SELECT codigo FROM empresas WHERE id = $1::uuid", [c.empresa])).rows[0].codigo;
  return { c, festaId, contratoId: gerado.contrato.id, fechamentoId, codigo, cpf, clienteId, ctx: { empresaId: c.empresa, usuarioId: c.usuario } };
}
/** Muda a data da festa por SQL direto (as travas da agenda ficam desligadas só neste passo). */
async function mudarData(f: Festa, dias: number) {
  await validarAgora(a);
  await a.query("ALTER TABLE public.fechamentos DISABLE TRIGGER USER");
  await a.query("UPDATE fechamentos SET data_evento = $2::date WHERE id = $1::uuid", [f.fechamentoId, dia(dias)]);
  await a.query("ALTER TABLE public.fechamentos ENABLE TRIGGER USER");
}
const tokenDe = (caminho: string | null) => { assert.ok(caminho); return caminho.split("#")[1]; };
const acao = (f: Festa, qual: Parameters<ReturnType<typeof doCliente>["executarAcaoLinkCliente"]>[3], segredo = SEGREDO, conexao = a) =>
  doCliente().executarAcaoLinkCliente(executor(conexao), f.ctx, f.clienteId, qual, segredo);
const estado = (f: Festa, config: { ligado: boolean; segredo: Buffer | null } = LIGADO) => doCliente().estadoLinkCliente(executor(a), f.ctx, f.clienteId, config);

type Pedido = { ok: boolean; motivo?: string; validacaoId: string; codigo: string };
async function pedir(f: Festa, token: string, o: { documento?: string; codigoEmpresa?: string; semChave?: boolean; conexao?: Client } = {}): Promise<Pedido> {
  let codigo = "";
  const deps = { pepper: pepper(), enviarOtp: async (x: { codigo: string }) => { codigo = x.codigo; }, linkCliente: o.semChave ? undefined : entradaLigada() };
  const r = await acesso().iniciarEntrada(executor(o.conexao ?? a), deps as never, { empresaCodigo: o.codigoEmpresa ?? f.codigo, token, documento: o.documento ?? f.cpf }) as Pedido;
  return { ...r, codigo };
}
const confirmar = (f: Festa, p: Pedido, o: { semChave?: boolean; conexao?: Client } = {}) =>
  acesso().confirmarEntrada(executor(o.conexao ?? a), { pepper: pepper(), linkCliente: o.semChave ? undefined : entradaLigada() },
    { empresaCodigo: f.codigo, validacaoId: p.validacaoId, codigo: p.codigo, lembrar: false, aparelho: null }) as Promise<{ ok: boolean; motivo?: string; token: string; sessaoId: string }>;
async function entrar(f: Festa, token: string) {
  const p = await pedir(f, token);
  assert.equal(p.ok, true, `entrada recusada: ${JSON.stringify(p.motivo)}`);
  const r = await confirmar(f, p);
  assert.equal(r.ok, true, `código recusado: ${JSON.stringify(r.motivo)}`);
  await validarAgora(a);
  const s = await acesso().lerSessao(executor(a), f.codigo, r.token);
  assert.ok(s);
  return { ...s, token: r.token };
}
const contratantes = async (festaId: string) => (await a.query<{ cliente: string; autor: string | null; pessoa: string | null }>(
  "SELECT cliente_id::text AS cliente, criado_por_usuario_id::text AS autor, criado_por_pessoa_id::text AS pessoa FROM festa_pessoas WHERE festa_id = $1::uuid AND papel = 'CONTRATANTE'", [festaId])).rows;
const trilha = async (empresaId: string) => (await a.query<{ x: string }>(
  `SELECT tipo || ':' || motivo || ':' || CASE WHEN cliente_link_id IS NULL THEN 'festa' ELSE 'cliente' END || ':' || CASE WHEN autor_usuario_id IS NULL THEN 'banco' ELSE 'equipe' END AS x
     FROM area_familia_link_eventos WHERE empresa_id = $1::uuid ORDER BY criado_em, id`, [empresaId])).rows.map((r) => r.x);
const linkDoBanco = async (linkId: string) => (await a.query<{ ativo: boolean; motivo: string | null; hash: string }>(
  "SELECT revogado_em IS NULL AS ativo, motivo_revogacao AS motivo, token_hash AS hash FROM cliente_links_area WHERE id = $1::uuid", [linkId])).rows[0];
async function recusaServico(op: () => Promise<unknown>, codigo: string, status: number) {
  await a.query("SAVEPOINT servico");
  await assert.rejects(op(), (e) => { const x = e as { code?: string; httpStatus?: number }; assert.deepEqual([x.code, x.httpStatus], [codigo, status]); return true; }, codigo);
  await a.query("ROLLBACK TO SAVEPOINT servico");
}
async function recusaBanco(sql: string, params: unknown[], re: RegExp, rotulo: string, codigo = "23514") {
  await a.query("SAVEPOINT banco");
  await assert.rejects(a.query(sql, params), (e) => {
    const x = e as { message: string; code?: string };
    assert.match(x.message, re, rotulo);
    assert.equal(x.code, codigo, rotulo);
    return true;
  }, rotulo);
  await a.query("ROLLBACK TO SAVEPOINT banco");
}
const mesclar = (conexao: Client, de: string, para: string) =>
  conexao.query("UPDATE clientes SET status = 'MESCLADO', cliente_principal_id = $2::uuid, mesclado_em = now() WHERE id = $1::uuid", [de, para]);
const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tentativas = async (validacaoId: string) => (await a.query<{ n: number }>("SELECT tentativas AS n FROM validacoes_identidade_cliente WHERE id = $1::uuid", [validacaoId])).rows[0].n;
const RECUSA = { ok: false, motivo: "RECUSADO" };
const PISO_CODIGO = "SET LOCAL kidmais.rollback_161_codigo = 'codigo-161-live-ate-vencer'";
/** O que a validação guarda do código e o que ele seria no formato sem o link de origem (o de antes da 161). */
async function formatos(p: Pedido, conexao = a) {
  const v = (await conexao.query<{ guardado: string; cliente: string; destino: string; expira: Date }>(
    `SELECT v.codigo_hash AS guardado, v.cliente_id::text AS cliente, CASE WHEN p.papel = 'CONTRATANTE' THEN cl.whatsapp ELSE p.whatsapp END AS destino, v.codigo_expira_em AS expira
       FROM validacoes_identidade_cliente v JOIN clientes cl ON cl.id = v.cliente_id JOIN festa_pessoas p ON p.id = v.festa_pessoa_id WHERE v.id = $1::uuid`, [p.validacaoId])).rows[0];
  return { guardado: v.guardado.trim(), semOrigem: hashCodigoArea(p.codigo, pepper(), { clienteId: v.cliente, destino: v.destino, codigoExpiraEm: v.expira.toISOString() }) };
}
/** Deixa o código no formato sem origem: pendente quando a 161 entrou. */
const semOrigem = async (p: Pedido, conexao = a) =>
  conexao.query("UPDATE validacoes_identidade_cliente SET codigo_hash = $2 WHERE id = $1::uuid", [p.validacaoId, (await formatos(p, conexao)).semOrigem]);
const soRecusa = (p: { ok: boolean; motivo?: string }) => ({ ok: p.ok, motivo: p.motivo });

test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
  b = await conectarDescartavel({ travar: false });
  com161 = (await a.query("SELECT to_regclass('public.cliente_links_area') IS NOT NULL AS ok")).rows[0].ok;
});
test.after(async () => { for (const c of [a, b]) if (c) await encerrarDescartavel(c); });

test("161: entrada pelo link do cliente — uma festa, duas, nenhuma e de novo uma; o contratante nasce na entrada", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!com161) return t.skip("modelo sem a 161");
  await emTx(async () => {
    const longe = await festa(40);
    const link = await acao(longe, "GERAR");
    const token = tokenDe(link.caminho);
    assert.equal(token, derivarTokenLink(SEGREDO, "cliente", link.linkId));
    assert.deepEqual(await contratantes(longe.festaId), [], "gerar o link não cria pessoa em festa");

    // Recusas sem rastro: documento errado, token de ninguém, outro buffet, chave desligada. Nenhuma pessoa, nenhum código.
    const alheia = await festa(45);
    for (const [rotulo, p] of [
      ["documento errado", await pedir(longe, token, { documento: cpfValido() })],
      ["sem documento", await pedir(longe, token, { documento: "" })],
      ["token aleatório", await pedir(longe, gerarTokenArea())],
      ["endereço de outro buffet", await pedir(longe, token, { codigoEmpresa: alheia.codigo })],
      ["chave desligada", await pedir(longe, token, { semChave: true })],
    ] as Array<[string, Pedido]>) {
      assert.deepEqual(soRecusa(p), RECUSA, rotulo);
      assert.equal(p.codigo, "", `${rotulo}: nenhum código enviado`);
    }
    assert.deepEqual(await contratantes(longe.festaId), []);
    assert.equal((await a.query("SELECT count(*)::int AS n FROM validacoes_identidade_cliente WHERE cliente_id = $1::uuid AND finalidade = 'AREA_FAMILIA'", [longe.clienteId])).rows[0].n, 0);

    // Uma festa aberta: entra nela, a pessoa nasce com a autoria de quem gerou o link, e a sessão é raiz.
    await isolado(async () => {
      const s = await entrar(longe, token);
      assert.deepEqual([s.festaId, s.papel, s.empresaId], [longe.festaId, "CONTRATANTE", longe.ctx.empresaId]);
      assert.deepEqual(await contratantes(longe.festaId), [{ cliente: longe.clienteId, autor: longe.ctx.usuarioId, pessoa: null }]);
      assert.equal((await a.query("SELECT origem_sessao_id AS o FROM area_familia_sessoes WHERE id = $1::uuid", [s.sessaoId])).rows[0].o, null);
      await entrar(longe, token);
      assert.equal((await contratantes(longe.festaId)).length, 1, "a segunda entrada usa a mesma pessoa");
    });

    // Duas festas à frente: a mais próxima; a outra aparece para trocar (156).
    const perto = await festa(20, { irma: longe });
    await isolado(async () => {
      const s = await entrar(perto, token);
      assert.equal(s.festaId, perto.festaId, "a mais próxima de hoje");
      assert.deepEqual(await contratantes(longe.festaId), [], "só a festa da entrada ganha a pessoa");
      assert.deepEqual((await varias().listarFestasDoContratante(executor(a), s)).map((x) => [x.id, x.atual]), [[perto.festaId, true], [longe.festaId, false]]);
    });
    // Uma passada (área ainda aberta) e uma à frente: a da frente. Duas passadas: a mais recente.
    await isolado(async () => {
      await mudarData(perto, -5);
      assert.equal((await entrar(longe, token)).festaId, longe.festaId, "à frente vem antes da passada");
      await mudarData(longe, -20);
      assert.deepEqual((await estado(longe)).festasAbertas.map((x) => x.id), [perto.festaId, longe.festaId]);
      assert.equal((await entrar(perto, token)).festaId, perto.festaId, "sem festa à frente, a mais recente");
    });
    // Nenhuma aberta: a mesma recusa; o link continua ativo e volta a abrir na próxima festa, sem fazer nada.
    await isolado(async () => {
      await mudarData(perto, -40);
      await mudarData(longe, -50);
      assert.deepEqual(soRecusa(await pedir(longe, token)), RECUSA);
      const e = await estado(longe);
      assert.deepEqual([e.recuperacao, e.funcionaAgora, e.festasAbertas], ["DISPONIVEL", false, []]);
      const nova = await festa(60, { irma: longe });
      assert.equal((await entrar(nova, token)).festaId, nova.festaId, "a próxima festa reabre o mesmo link");
    });
    // Festa invalidada deixa de ser escolhida; o link fica.
    await isolado(async () => {
      await validarAgora(a);
      await a.query("ALTER TABLE public.festas DISABLE TRIGGER USER");
      await a.query("UPDATE festas SET invalidada_em = clock_timestamp(), invalidada_por = $2::uuid, motivo_invalidacao = 'teste 161' WHERE id = $1::uuid", [perto.festaId, perto.ctx.usuarioId]);
      assert.deepEqual((await estado(longe)).festasAbertas.map((x) => x.id), [longe.festaId]);
      assert.equal((await linkDoBanco(link.linkId)).ativo, true);
    });
  });
});

test("ficha: o motivo de não haver área aberta, em todos os estados do link", { skip: !opt(), timeout: 600_000 }, async () => {
  await emTx(async () => {
    const f = await festa(40);
    const motivo = async (x: Festa, config?: { ligado: boolean; segredo: Buffer | null }) => {
      const e = await estado(x, config);
      // A leitura combinada da ficha dá as mesmas festas, na mesma ordem, que a leitura da entrada da família.
      assert.deepEqual(e.festasAbertas, await doCliente().festasAbertasDoCliente(executor(a), x.ctx.empresaId, x.clienteId));
      return [e.semArea, e.areaEncerradaEm, e.festasAbertas.length];
    };
    const semGatilhos = async (tabela: "contratos" | "contrato_fluxos" | "festas", sql: string, params: unknown[]) => {
      await validarAgora(a);
      await a.query(`ALTER TABLE public.${tabela} DISABLE TRIGGER USER`);
      assert.equal((await a.query(sql, params)).rowCount, 1);
      await a.query(`ALTER TABLE public.${tabela} ENABLE TRIGGER USER`);
    };
    const semAssinatura = (x: Festa) => semGatilhos("contrato_fluxos", "UPDATE contrato_fluxos SET versao_vigente_id = NULL WHERE contrato_id = $1::uuid", [x.contratoId]);
    const cancelar = (x: Festa) => semGatilhos("contratos", "UPDATE contratos SET status = 'CANCELADO', cancelado_em = now() WHERE id = $1::uuid", [x.contratoId]);
    const remover = (x: Festa) => semGatilhos("festas",
      "UPDATE festas SET invalidada_em = clock_timestamp(), invalidada_por = $2::uuid, motivo_invalidacao = 'teste ficha' WHERE id = $1::uuid", [x.festaId, x.ctx.usuarioId]);
    const fechamento = async (dias: number) => (await a.query<{ em: Date }>(
      "SELECT (($1::date + 31)::timestamp AT TIME ZONE 'America/Sao_Paulo') AS em", [dia(dias)])).rows[0].em.toISOString();
    const outroCliente = async (): Promise<Festa> => ({ ...f, clienteId: await novoCliente(f.ctx.empresaId) });

    assert.deepEqual(await motivo(f), [null, null, 1], "festa aberta: sem motivo");
    assert.deepEqual(await motivo(await outroCliente()), ["SEM_CONTRATO", null, 0], "cadastro sem contrato, com outro cliente contratado no mesmo buffet");
    await isolado(async () => { await cancelar(f); assert.deepEqual(await motivo(f), ["CONTRATO_CANCELADO", null, 0], "só contrato cancelado"); });
    await isolado(async () => { await remover(f); assert.deepEqual(await motivo(f), ["SEM_FESTA_VALIDA", null, 0], "contrato assinado, festa removida"); });
    await isolado(async () => {
      await semAssinatura(f);
      assert.deepEqual(await motivo(f), ["CONTRATO_NAO_ASSINADO", null, 0]);
      // O motivo sai igual com o link indisponível, sem o segredo e no cadastro juntado a outro.
      for (const config of [{ ligado: false, segredo: SEGREDO }, { ligado: true, segredo: null }]) assert.deepEqual(await motivo(f, config), ["CONTRATO_NAO_ASSINADO", null, 0]);
      await mesclar(a, f.clienteId, (await outroCliente()).clienteId);
      const e = await estado(f);
      assert.deepEqual([e.recuperacao, e.semArea], [com161 ? "CADASTRO_MESCLADO" : "INDISPONIVEL", "CONTRATO_NAO_ASSINADO"]);
    });
    // Duas festas encerradas: vale o fechamento da última; a festa removida não conta.
    await isolado(async () => {
      const antiga = await festa(50, { irma: f });
      await mudarData(antiga, -90);
      await mudarData(f, -40);
      assert.deepEqual(await motivo(f), ["AREA_ENCERRADA", await fechamento(-40), 0]);
      await remover(f);
      assert.deepEqual(await motivo(f), ["AREA_ENCERRADA", await fechamento(-90), 0]);
    });
    // Festa antiga encerrada e contrato novo: sem assinatura, falta assinar; cancelado, vale a encerrada; assinado, a área abre.
    await isolado(async () => {
      await mudarData(f, -40);
      const nova = await festa(60, { irma: f });
      assert.deepEqual(await motivo(f), [null, null, 1], "a festa nova abre a área");
      await semAssinatura(nova);
      assert.deepEqual(await motivo(f), ["CONTRATO_NAO_ASSINADO", null, 0], "há contrato esperando assinatura");
      await cancelar(nova);
      assert.deepEqual(await motivo(f), ["AREA_ENCERRADA", await fechamento(-40), 0], "o contrato cancelado não conta");
      await cancelar(f);
      assert.deepEqual(await motivo(f), ["CONTRATO_CANCELADO", null, 0], "todos cancelados");
    });
    // Duas janelas vencidas, a mais recente sem assinatura: assinar não abre nada, vale o fechamento da festa assinada.
    await isolado(async () => {
      const semAssinar = await festa(60, { irma: f });
      await mudarData(f, -90);
      await mudarData(semAssinar, -40);
      await semAssinatura(semAssinar);
      assert.deepEqual(await motivo(f), ["AREA_ENCERRADA", await fechamento(-90), 0]);
    });
    // Festa antiga encerrada e contrato futuro assinado com a festa removida: falta a festa, não outra contratação.
    await isolado(async () => {
      await mudarData(f, -40);
      const nova = await festa(60, { irma: f });
      await remover(nova);
      assert.deepEqual(await motivo(f), ["SEM_FESTA_VALIDA", null, 0]);
      const outra = await festa(70, { irma: f });
      await semAssinatura(outra);
      assert.deepEqual(await motivo(f), ["CONTRATO_NAO_ASSINADO", null, 0], "a assinatura pendente no prazo vem antes");
    });
    // Só contrato com a janela vencida, sem assinatura ou com a festa removida: o prazo terminou. dia() conta em UTC: -30
    // ainda está na janela e -32 já está fora a qualquer hora de São Paulo.
    for (const [preparar, noPrazo] of [[semAssinatura, "CONTRATO_NAO_ASSINADO"], [remover, "SEM_FESTA_VALIDA"]] as const) {
      await isolado(async () => {
        await preparar(f);
        await mudarData(f, -30);
        assert.deepEqual(await motivo(f), [noPrazo, null, 0], "festa passada, janela ainda aberta");
        await mudarData(f, -32);
        assert.deepEqual(await motivo(f), ["PRAZO_ENCERRADO", null, 0], noPrazo + " com a janela vencida");
      });
    }
    // Várias abertas: a ordem de D-LC-5 na leitura da ficha (à frente, a mais próxima; depois a passada mais recente).
    await isolado(async () => {
      const perto = await festa(20, { irma: f });
      const passada = await festa(50, { irma: f });
      await mudarData(passada, -5);
      assert.deepEqual(await motivo(f), [null, null, 3]);
      assert.deepEqual((await estado(f)).festasAbertas.map((x) => x.id), [perto.festaId, f.festaId, passada.festaId]);
    });
    assert.deepEqual(await motivo(f), [null, null, 1], "cada cenário se desfaz por inteiro");
    // Outro buffet não lê o cadastro nem o motivo.
    const alheia = await festa(45);
    await recusaServico(() => doCliente().estadoLinkCliente(executor(a), alheia.ctx, f.clienteId, LIGADO), "CLIENTE_NAO_ENCONTRADO", 404);
  });
});

test("161: gerar, mostrar, copiar e gerar novo — o mesmo link, a trilha, os links antigos e o código pendente", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!com161) return t.skip("modelo sem a 161");
  await emTx(async () => {
    const f = await festa(40);
    // Link de festa de antes (aleatório): continua valendo ao gerar o do cliente (D-LC-4).
    const antigo = tokenDe((await admin().gerarLinkArea(executor(a), f.ctx, f.festaId, "CONTRATANTE")).caminho);
    const vazio = await estado(f);
    assert.deepEqual([vazio.recuperacao, vazio.link, vazio.funcionaAgora, vazio.linksDeFestaAtivos], ["SEM_LINK", null, false, 1]);
    await recusaServico(() => acao(f, "MOSTRAR"), "LINK_AUSENTE", 409);

    const primeiro = await acao(f, "GERAR");
    assert.equal(primeiro.geradoAgora, true);
    for (const qual of ["GERAR", "MOSTRAR", "COPIAR_LINK", "COPIAR_MENSAGEM"] as const) {
      assert.deepEqual(await acao(f, qual), { linkId: primeiro.linkId, caminho: primeiro.caminho, geradoAgora: false }, `${qual} devolve o mesmo link`);
    }
    assert.deepEqual(await trilha(f.ctx.empresaId), ["LINK_GERADO:PRIMEIRO_LINK:cliente:equipe", "LINK_VISTO:MOSTRAR:cliente:equipe", "LINK_VISTO:MOSTRAR:cliente:equipe",
      "LINK_VISTO:COPIAR_LINK:cliente:equipe", "LINK_VISTO:COPIAR_MENSAGEM:cliente:equipe"]);
    const pronto = await estado(f);
    assert.deepEqual([pronto.recuperacao, pronto.link?.id, pronto.funcionaAgora, pronto.linksDeFestaAtivos], ["DISPONIVEL", primeiro.linkId, true, 1]);
    // Nem o estado nem o banco têm o token: só o SHA-256.
    const token = tokenDe(primeiro.caminho);
    assert.ok(!JSON.stringify(pronto).includes(token));
    assert.equal((await linkDoBanco(primeiro.linkId)).hash, hashTokenArea(token));
    for (const tabela of ["cliente_links_area", "area_familia_link_eventos"]) {
      const linhas = (await a.query<{ x: string }>(`SELECT to_jsonb(t)::text AS x FROM ${tabela} t`)).rows.map((r) => r.x).join("\n");
      assert.ok(!linhas.includes(token) && !linhas.includes("minha-festa"), `${tabela} sem token nem endereço`);
    }
    await isolado(async () => { assert.equal((await entrar(f, antigo)).festaId, f.festaId, "o link antigo da festa ainda abre"); });

    // Segredo trocado: nada é mostrado, o estado diz LINK_ANTIGO, e só "Gerar link novo" resolve. Sem segredo: SEM_SEGREDO.
    await recusaServico(() => acao(f, "MOSTRAR", OUTRO_SEGREDO), "LINK_NAO_RECUPERAVEL", 409);
    await recusaServico(() => acao(f, "GERAR", OUTRO_SEGREDO), "LINK_NAO_RECUPERAVEL", 409);
    await isolado(() => assert.rejects(doCliente().gerarLinkPelaFesta(executor(a), f.ctx, f.festaId, OUTRO_SEGREDO),
      { code: "LINK_NAO_RECUPERAVEL", message: "Este link não pode ser mostrado de novo. Gere um link novo na ficha do cliente." }, "a festa diz onde trocar"));
    assert.equal((await estado(f, { ligado: true, segredo: OUTRO_SEGREDO })).recuperacao, "LINK_ANTIGO");
    const semSegredo = await estado(f, { ligado: true, segredo: null });
    assert.deepEqual([semSegredo.recuperacao, semSegredo.funcionaAgora], ["SEM_SEGREDO", false]);
    assert.equal((await estado(f, { ligado: false, segredo: SEGREDO })).recuperacao, "INDISPONIVEL");

    // "Gerar link novo": cai o link do cliente, o antigo da festa e o código pendente; o aparelho conectado fica (D-LC-6).
    const conectado = await entrar(f, token);
    const pendente = await pedir(f, token);
    assert.equal(pendente.ok, true);
    const novo = await acao(f, "GERAR_NOVO");
    assert.notEqual(novo.linkId, primeiro.linkId);
    const revogado = await linkDoBanco(primeiro.linkId);
    assert.deepEqual([revogado.ativo, revogado.motivo], [false, "NOVO_LINK"]);
    assert.deepEqual((await trilha(f.ctx.empresaId)).slice(5).sort(), ["LINK_GERADO:NOVO_LINK:cliente:equipe", "LINK_REVOGADO:NOVO_LINK:cliente:equipe", "LINK_REVOGADO:NOVO_LINK:festa:equipe"]);
    assert.deepEqual(soRecusa(await confirmar(f, pendente)), RECUSA, "o código pedido com o link anterior não entra");
    assert.deepEqual(soRecusa(await pedir(f, token)), RECUSA, "link revogado");
    assert.deepEqual(soRecusa(await pedir(f, antigo)), RECUSA, "link antigo da festa revogado");
    assert.ok(await acesso().lerSessao(executor(a), f.codigo, conectado.token), "o aparelho conectado continua");
    await isolado(async () => { assert.equal((await pedir(f, tokenDe(novo.caminho))).ok, true, "o link novo abre"); });

    // Sem festa aberta: não mostra; "Gerar link novo" revoga o atual e só mostra o novo quando houver festa.
    await isolado(async () => {
      await mudarData(f, -40);
      await recusaServico(() => acao(f, "MOSTRAR"), "AREA_INDISPONIVEL", 409);
      const escondido = await acao(f, "GERAR_NOVO");
      assert.equal(escondido.caminho, null);
      assert.equal((await linkDoBanco(novo.linkId)).ativo, false);
      await mudarData(f, 40);
      assert.equal(tokenDe((await acao(f, "MOSTRAR")).caminho), derivarTokenLink(SEGREDO, "cliente", escondido.linkId));
    });
  });
});

test("161: o código só entra com o link ativo e a chave ligada", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!com161) return t.skip("modelo sem a 161");
  await emTx(async () => {
    const f = await festa(40);
    const token = tokenDe((await acao(f, "GERAR")).caminho);
    const p = await pedir(f, token);
    assert.equal(p.ok, true);
    await isolado(async () => { assert.equal((await confirmar(f, p)).ok, true, "com o link ativo, entra"); });
    await isolado(async () => { assert.deepEqual(soRecusa(await confirmar(f, p, { semChave: true })), RECUSA, "chave desligada entre o pedido e o código"); });
    // Com um link de festa da mesma pessoa também ativo, cada código segue o link que o pediu: nenhum dos dois cobre o outro.
    await isolado(async () => {
      const daFesta = tokenDe((await admin().gerarLinkArea(executor(a), f.ctx, f.festaId, "CONTRATANTE")).caminho);
      assert.equal((await confirmar(f, p)).ok, true, "o código do link do cliente entra com os dois ativos");
      const doCliente = await pedir(f, token);
      const sessoes = async () => (await a.query("SELECT count(*)::int AS n FROM area_familia_sessoes WHERE festa_id = $1::uuid", [f.festaId])).rows[0].n;
      const antes = await sessoes();
      // Código certo de um link que caiu: a mesma recusa com ou sem outro link ativo, e nenhuma tentativa contada.
      await isolado(async () => {
        assert.deepEqual(soRecusa(await confirmar(f, doCliente, { semChave: true })), RECUSA, "chave desligada: o link de festa ativo não cobre o código");
        assert.equal(await tentativas(doCliente.validacaoId), 0);
      });
      await isolado(async () => {
        await a.query("SELECT kidmais161_revogar_link_cliente($1::uuid, $2::uuid, 'BUFFET_REVOGOU')", [f.clienteId, f.ctx.empresaId]);
        assert.deepEqual(soRecusa(await confirmar(f, doCliente)), RECUSA, "link do cliente revogado: o link de festa ativo não cobre o código");
        await acao(f, "GERAR");
        assert.deepEqual(soRecusa(await confirmar(f, doCliente)), RECUSA, "nem o link do cliente gerado depois");
        assert.equal(await tentativas(doCliente.validacaoId), 0, "código certo de link revogado não conta tentativa");
        const errado = { ...doCliente, codigo: doCliente.codigo === "000001" ? "000002" : "000001" };
        assert.deepEqual(soRecusa(await confirmar(f, errado)), { ok: false, motivo: "CODIGO_INCORRETO" }, "código errado segue contando");
        assert.equal(await tentativas(doCliente.validacaoId), 1);
      });
      // Com os dez erros do dia já somados, o código certo de link revogado segue a recusa comum, com ou sem outro link ativo; o limite
      // vale para o link ativo.
      await isolado(async () => {
        await a.query(`INSERT INTO validacoes_identidade_cliente (cliente_id, finalidade, festa_pessoa_id, canal, status, tentativas, max_tentativas, max_envios)
          SELECT cliente_id, finalidade, festa_pessoa_id, canal, 'CANCELADA', 4, 5, 1 FROM validacoes_identidade_cliente, generate_series(1, 2) WHERE id = $1::uuid`, [doCliente.validacaoId]);
        await a.query("UPDATE validacoes_identidade_cliente SET tentativas = 2 WHERE id = $1::uuid", [doCliente.validacaoId]);
        assert.deepEqual(soRecusa(await confirmar(f, doCliente)), { ok: false, motivo: "LIMITE" }, "link ativo: o limite diário vale até para o código certo");
        await a.query("SELECT kidmais161_revogar_link_cliente($1::uuid, $2::uuid, 'BUFFET_REVOGOU')", [f.clienteId, f.ctx.empresaId]);
        assert.deepEqual(soRecusa(await confirmar(f, doCliente)), RECUSA, "dez erros, link revogado, com o link de festa ativo");
        await a.query("UPDATE festa_links_area SET revogado_em = clock_timestamp(), motivo_revogacao = 'BUFFET_REVOGOU' WHERE festa_id = $1::uuid AND revogado_em IS NULL", [f.festaId]);
        assert.deepEqual(soRecusa(await confirmar(f, doCliente)), RECUSA, "dez erros, link revogado, sem outro link");
        assert.equal(await tentativas(doCliente.validacaoId), 2, "nenhuma tentativa contada");
      });
      assert.equal(await sessoes(), antes, "nenhuma sessão nasceu das recusas");
      const pedidoDaFesta = await pedir(f, daFesta);
      await isolado(async () => { assert.equal((await confirmar(f, pedidoDaFesta, { semChave: true })).ok, true, "código do link de festa, com ou sem a chave"); });
      await isolado(async () => {
        await a.query("UPDATE festa_links_area SET revogado_em = clock_timestamp(), motivo_revogacao = 'NOVO_LINK' WHERE festa_id = $1::uuid AND revogado_em IS NULL", [f.festaId]);
        assert.deepEqual(soRecusa(await confirmar(f, pedidoDaFesta)), RECUSA, "link de festa revogado: o link do cliente ativo não cobre o código");
        assert.equal(await tentativas(pedidoDaFesta.validacaoId), 0);
      });
      // Código no formato sem origem (pendente quando a 161 entrou): vale com o link de festa ativo desde então, e não com o que entrou
      // no lugar dele, mesmo com a data de criação do novo anterior ao código (o now() da transação, como aqui).
      await isolado(async () => {
        await semOrigem(pedidoDaFesta);
        await isolado(async () => { assert.equal((await confirmar(f, pedidoDaFesta)).ok, true, "formato sem origem, o mesmo link de festa ativo"); });
        await isolado(async () => {
          await a.query("UPDATE festa_links_area SET expira_em = criado_em + interval '1 microsecond' WHERE festa_id = $1::uuid AND revogado_em IS NULL", [f.festaId]);
          assert.deepEqual(soRecusa(await confirmar(f, pedidoDaFesta)), RECUSA, "link de festa vencido: o link do cliente ativo não cobre o código");
        });
        await admin().gerarLinkArea(executor(a), f.ctx, f.festaId, "CONTRATANTE");
        assert.equal((await a.query("SELECT bool_and(l.criado_em <= v.criado_em) AS ok FROM festa_links_area l, validacoes_identidade_cliente v WHERE l.festa_id = $1::uuid AND v.id = $2::uuid", [f.festaId, pedidoDaFesta.validacaoId])).rows[0].ok, true);
        assert.deepEqual(soRecusa(await confirmar(f, pedidoDaFesta)), RECUSA, "o link de festa gerado depois não cobre o código");
        assert.equal(await tentativas(pedidoDaFesta.validacaoId), 0);
      });
      assert.equal((await confirmar(f, pedidoDaFesta)).ok, true);
    });
    // Revogação direta (sem cancelar o código): a prova do link na confirmação segura sozinha.
    await isolado(async () => {
      await a.query("SELECT kidmais161_revogar_link_cliente($1::uuid, $2::uuid, 'BUFFET_REVOGOU')", [f.clienteId, f.ctx.empresaId]);
      assert.deepEqual(soRecusa(await confirmar(f, p)), RECUSA, "link revogado entre o pedido e o código");
      assert.deepEqual(soRecusa(await pedir(f, token)), RECUSA);
    });
  });
});

test("161: segundo responsável — renovar o link, pelo painel ou pela família, derruba o código pedido com o anterior", { skip: !opt(), timeout: 600_000 }, async () => {
  await emTx(async () => {
    const f = await festa(40);
    const cpf2 = cpfValido();
    const daFesta = tokenDe((await admin().gerarLinkArea(executor(a), f.ctx, f.festaId, "CONTRATANTE", SEGREDO)).caminho);
    const segundo = { nome: "João Segundo", whatsapp: "(21) 98888-7777", documento: cpf2 };
    await admin().cadastrarSegundo(executor(a), f.ctx, f.festaId, segundo, pepper());
    const sessao = await entrar(f, daFesta);
    const familia = carregar<typeof import("./acoes.ts")>("lib/area-familia/acoes.ts");
    const pelaFamilia = async () => {
      const r = await familia.executarAcaoFamilia(executor(a), sessao, { acao: "LINK_SEGUNDO" } as never, { pepper: pepper(), hoje: dia(0), segredoLink: SEGREDO }) as { ok: boolean; caminho: string };
      assert.equal(r.ok, true);
      return r.caminho;
    };
    const peloPainel = async () => (await admin().gerarLinkArea(executor(a), f.ctx, f.festaId, "SEGUNDO_RESPONSAVEL", SEGREDO)).caminho;
    for (const [rotulo, renovar] of [["painel", peloPainel], ["família", pelaFamilia]] as const) {
      await isolado(async () => {
        const anterior = await pedir(f, tokenDe(await peloPainel()), { documento: cpf2 });
        assert.equal(anterior.ok, true);
        const novo = tokenDe(await renovar());
        assert.deepEqual(soRecusa(await confirmar(f, anterior)), RECUSA, `${rotulo}: o código do link anterior não entra`);
        assert.equal(await tentativas(anterior.validacaoId), 0);
        const p = await pedir(f, novo, { documento: cpf2 });
        assert.equal((await confirmar(f, p)).ok, true, `${rotulo}: o link novo entra`);
      });
    }
  });
});

test("161: mescla revoga o link do cadastro secundário; desfeita, não devolve; outro buffet recebe o mesmo 404", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!com161) return t.skip("modelo sem a 161");
  await emTx(async () => {
    const f = await festa(40);
    const principal = await festa(50, { c: f.c });
    const doPrincipal = await acao(principal, "GERAR");
    const secundario = await acao(f, "GERAR");
    await mesclar(a, f.clienteId, principal.clienteId);
    const caido = await linkDoBanco(secundario.linkId);
    assert.deepEqual([caido.ativo, caido.motivo], [false, "CADASTRO_MESCLADO"]);
    assert.equal((await linkDoBanco(doPrincipal.linkId)).ativo, true, "o do principal fica");
    assert.equal((await trilha(f.ctx.empresaId)).filter((x) => x === "LINK_REVOGADO:CADASTRO_MESCLADO:cliente:banco").length, 1);
    assert.deepEqual(soRecusa(await pedir(f, tokenDe(secundario.caminho))), RECUSA);
    const mesclado = await estado(f);
    assert.deepEqual([mesclado.recuperacao, mesclado.link, mesclado.funcionaAgora], ["CADASTRO_MESCLADO", null, false], "o estado diz que o cadastro foi mesclado");
    await recusaServico(() => acao(f, "GERAR"), "CADASTRO_MESCLADO", 409);
    await recusaServico(() => acao(f, "GERAR_NOVO"), "CADASTRO_MESCLADO", 409);
    // A festa continua no cadastro secundário, que o link do principal não abre: o painel dela volta ao link da festa.
    await isolado(async () => {
      assert.equal(await doCliente().gerarLinkPelaFesta(executor(a), f.ctx, f.festaId, SEGREDO), null);
      const daFesta = await admin().gerarLinkArea(executor(a), f.ctx, f.festaId, "CONTRATANTE", SEGREDO);
      assert.equal((await entrar(f, tokenDe(daFesta.caminho))).festaId, f.festaId, "o link da festa abre a festa do cadastro mesclado");
    });
    await recusaBanco("INSERT INTO cliente_links_area (id, cliente_id, empresa_id, token_hash, criado_por_usuario_id) VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4::uuid)",
      [f.clienteId, f.ctx.empresaId, "c".repeat(64), f.ctx.usuarioId], /cadastro mesclado não recebe link/, "link em cadastro mesclado");
    // Desfazer a mescla (sem caminho no produto): as outras travas do cadastro ficam desligadas, a da 161 não.
    await validarAgora(a);
    await a.query("ALTER TABLE public.clientes DISABLE TRIGGER USER");
    await a.query("ALTER TABLE public.clientes ENABLE TRIGGER kidmais161_clientes_mesclado_trg");
    await a.query("UPDATE clientes SET status = 'ATIVO', cliente_principal_id = NULL, mesclado_em = NULL WHERE id = $1::uuid", [f.clienteId]);
    await a.query("ALTER TABLE public.clientes ENABLE TRIGGER USER");
    assert.equal((await linkDoBanco(secundario.linkId)).ativo, false, "desfazer a mescla não devolve o link");
    assert.equal((await estado(f)).recuperacao, "SEM_LINK");

    // Outro buffet: estado e toda ação respondem o mesmo 404 de um cliente que não existe, sem trilha.
    const alheia = await festa(45);
    for (const alvo of [{ ...principal, ctx: alheia.ctx }, { ...alheia, clienteId: randomUUID() }]) {
      await recusaServico(() => estado(alvo), "CLIENTE_NAO_ENCONTRADO", 404);
      for (const qual of ["GERAR", "MOSTRAR", "COPIAR_LINK", "COPIAR_MENSAGEM", "GERAR_NOVO"] as const) await recusaServico(() => acao(alvo, qual), "CLIENTE_NAO_ENCONTRADO", 404);
    }
    await recusaServico(() => doCliente().gerarLinkPelaFesta(executor(a), alheia.ctx, principal.festaId, SEGREDO), "FESTA_NAO_ENCONTRADA", 404);
    await recusaServico(() => doCliente().mostrarLinkDoSegundo(executor(a), alheia.ctx, principal.festaId, "MOSTRAR", SEGREDO), "FESTA_NAO_ENCONTRADA", 404);
    await recusaServico(() => doCliente().gerarLinkPelaFesta(executor(a), f.ctx, "nao-e-uuid", SEGREDO), "FESTA_NAO_ENCONTRADA", 404);
    await recusaServico(() => doCliente().mostrarLinkDoSegundo(executor(a), f.ctx, "nao-e-uuid", "MOSTRAR", SEGREDO), "FESTA_NAO_ENCONTRADA", 404);
    assert.deepEqual(await trilha(alheia.ctx.empresaId), []);
  });
});

test("161: tabelas temporárias com o mesmo nome não desviam a revogação da mescla nem a conferência do link", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!com161) return t.skip("modelo sem a 161");
  await emTx(async () => {
    const f = await festa(40);
    const principal = await novoCliente(f.ctx.empresaId);
    const { linkId } = await acao(f, "GERAR");
    const homonima = (tabela: string) => a.query(`CREATE TEMP TABLE ${tabela} (LIKE public.${tabela}) ON COMMIT DROP`);
    await homonima("cliente_links_area");
    await homonima("area_familia_link_eventos");
    await a.query("UPDATE public.clientes SET status = 'MESCLADO', cliente_principal_id = $2::uuid, mesclado_em = now() WHERE id = $1::uuid", [f.clienteId, principal]);
    const link = (await a.query("SELECT revogado_em IS NULL AS ativo, motivo_revogacao AS motivo FROM public.cliente_links_area WHERE id = $1::uuid", [linkId])).rows[0];
    assert.deepEqual(link, { ativo: false, motivo: "CADASTRO_MESCLADO" }, "o link persistente caiu");
    assert.equal((await a.query("SELECT count(*)::int AS n FROM public.area_familia_link_eventos WHERE cliente_link_id = $1::uuid AND tipo = 'LINK_REVOGADO'", [linkId])).rows[0].n, 1, "com o evento");
    // "clientes" só depois da mescla: os gatilhos de mescla anteriores à 161 leem a tabela sem esquema.
    await homonima("clientes");
    await recusaBanco("INSERT INTO public.cliente_links_area (id, cliente_id, empresa_id, token_hash, criado_por_usuario_id) VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4::uuid)",
      [f.clienteId, f.ctx.empresaId, "d".repeat(64), f.ctx.usuarioId], /cadastro mesclado não recebe link/, "a conferência lê o cadastro persistente");
  });
});

test("161: painel da festa — o contratante recebe o link do cliente; o segundo segue por festa e pode ser mostrado de novo", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!com161) return t.skip("modelo sem a 161");
  await emTx(async () => {
    const f = await festa(40);
    const outra = await festa(50, { irma: f });
    const pelaFesta = await doCliente().gerarLinkPelaFesta(executor(a), f.ctx, f.festaId, SEGREDO);
    assert.ok(pelaFesta);
    assert.equal((await doCliente().gerarLinkPelaFesta(executor(a), f.ctx, outra.festaId, SEGREDO))?.caminho, pelaFesta.caminho, "o mesmo link nas duas festas do cliente");
    assert.equal((await acao(f, "MOSTRAR")).caminho, pelaFesta.caminho);
    // Esta festa fechada e outra aberta: a recusa é a da festa (gerarLinkArea), não "este cliente não tem festa aberta".
    await isolado(async () => {
      await mudarData(outra, -40);
      assert.equal(await doCliente().gerarLinkPelaFesta(executor(a), f.ctx, outra.festaId, SEGREDO), null);
      await recusaServico(() => admin().gerarLinkArea(executor(a), f.ctx, outra.festaId, "CONTRATANTE", SEGREDO), "AREA_INDISPONIVEL", 409);
    });

    const mostrar = (motivo: "MOSTRAR" | "COPIAR_LINK" = "MOSTRAR", segredo = SEGREDO) => doCliente().mostrarLinkDoSegundo(executor(a), f.ctx, f.festaId, motivo, segredo);
    await recusaServico(() => mostrar(), "LINK_AUSENTE", 409);
    const cpf2 = cpfValido();
    await admin().cadastrarSegundo(executor(a), f.ctx, f.festaId, { nome: "João Segundo", whatsapp: "(21) 98888-7777", documento: cpf2 }, pepper());
    // Link aleatório (de antes): não há como mostrar. Calculado: o mesmo, com registro.
    await admin().gerarLinkArea(executor(a), f.ctx, f.festaId, "SEGUNDO_RESPONSAVEL");
    await recusaServico(() => mostrar(), "LINK_NAO_RECUPERAVEL", 409);
    const novo = await admin().gerarLinkArea(executor(a), f.ctx, f.festaId, "SEGUNDO_RESPONSAVEL", SEGREDO);
    assert.equal((await mostrar("COPIAR_LINK")).caminho, novo.caminho);
    assert.equal((await trilha(f.ctx.empresaId)).filter((x) => x === "LINK_VISTO:COPIAR_LINK:festa:equipe").length, 1);
    await recusaServico(() => mostrar("MOSTRAR", OUTRO_SEGREDO), "LINK_NAO_RECUPERAVEL", 409);
    const p = await pedir(f, tokenDe(novo.caminho), { documento: cpf2 });
    assert.equal(p.ok, true);
    // "Gerar link novo" do cliente não toca no link do segundo.
    await acao(f, "GERAR_NOVO");
    assert.equal((await mostrar()).caminho, novo.caminho);
    assert.equal((await confirmar(f, p)).ok, true, "o código do segundo continua valendo");
  });
});

test("161: regras do banco por SQL direto — link, revogação, trilha e rollback com dados", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!com161) return t.skip("modelo sem a 161");
  await emTx(async () => {
    const f = await festa(40);
    const alheia = await festa(45);
    const { linkId } = await acao(f, "GERAR");
    const INSERIR = "INSERT INTO cliente_links_area (id, cliente_id, empresa_id, token_hash, criado_por_usuario_id) VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4::uuid)";
    await recusaBanco(INSERIR, [f.clienteId, f.ctx.empresaId, "b".repeat(64), f.ctx.usuarioId], /kidmais161_links_ativo_uk/, "segundo link ativo", "23505");
    await recusaBanco(INSERIR, [f.clienteId, alheia.ctx.empresaId, "b".repeat(64), f.ctx.usuarioId], /o cliente do link não é desta empresa/, "empresa trocada");
    await recusaBanco(INSERIR, [alheia.clienteId, alheia.ctx.empresaId, "token-em-claro", f.ctx.usuarioId], /kidmais161_links_token_check/, "token em claro");
    await recusaBanco("INSERT INTO cliente_links_area (id, cliente_id, empresa_id, token_hash, criado_por_usuario_id, revogado_em, motivo_revogacao) VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4::uuid, now(), 'NOVO_LINK')",
      [alheia.clienteId, alheia.ctx.empresaId, "b".repeat(64), f.ctx.usuarioId], /o link nasce ativo/, "nasce revogado");
    for (const troca of ["token_hash = repeat('b', 64)", "criado_em = now() - interval '1 day'", "cliente_id = gen_random_uuid()"]) {
      await recusaBanco(`UPDATE cliente_links_area SET ${troca} WHERE id = $1::uuid`, [linkId], /só registra a revogação/, troca);
    }
    await recusaBanco("UPDATE cliente_links_area SET revogado_em = clock_timestamp(), motivo_revogacao = 'OUTRO' WHERE id = $1::uuid", [linkId], /kidmais161_links_revogacao_check/, "motivo fora da lista");
    await isolado(async () => {
      await a.query("SELECT kidmais161_revogar_link_cliente($1::uuid, $2::uuid, 'BUFFET_REVOGOU')", [f.clienteId, f.ctx.empresaId]);
      await recusaBanco("UPDATE cliente_links_area SET revogado_em = NULL, motivo_revogacao = NULL WHERE id = $1::uuid", [linkId], /só registra a revogação/, "reativar");
    });
    const EVENTO = "INSERT INTO area_familia_link_eventos (empresa_id, cliente_link_id, festa_link_id, autor_usuario_id, tipo, motivo) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6)";
    await recusaBanco(EVENTO, [alheia.ctx.empresaId, linkId, null, f.ctx.usuarioId, "LINK_VISTO", "MOSTRAR"], /a empresa do evento difere/, "empresa do evento");
    await recusaBanco(EVENTO, [f.ctx.empresaId, linkId, null, null, "LINK_VISTO", "MOSTRAR"], /kidmais161_eventos_autor_check/, "visto sem autor");
    await recusaBanco(EVENTO, [f.ctx.empresaId, linkId, null, f.ctx.usuarioId, "ENTRADA", "MOSTRAR"], /kidmais161_eventos_(tipo|motivo)_check/, "tipo fora da lista");
    await recusaBanco(EVENTO, [f.ctx.empresaId, linkId, null, f.ctx.usuarioId, "LINK_VISTO", "https://x/#token"], /kidmais161_eventos_motivo_check/, "endereço no motivo");
    await recusaBanco("UPDATE area_familia_link_eventos SET motivo = 'OUTRO' WHERE cliente_link_id = $1::uuid", [linkId], /somente acréscimo/, "evento alterado");
    await recusaBanco("DELETE FROM area_familia_link_eventos WHERE cliente_link_id = $1::uuid", [linkId], /somente acréscimo/, "evento apagado");
    await recusaBanco("TRUNCATE area_familia_link_eventos", [], /somente acréscimo/, "trilha truncada");
    await recusaBanco("TRUNCATE cliente_links_area CASCADE", [], /somente acréscimo/, "trilha truncada pelos links");

    // Rollback com dados: recusado com a confirmação de vazio; com a opção explícita, os links do cliente deixam de existir.
    const down = (opcao: string) => `SET LOCAL kidmais.rollback_161 = '${opcao}'; ${PISO_CODIGO}; ${semTransacao(DOWN)}`;
    await validarAgora(a);
    await a.query("SAVEPOINT down");
    await assert.rejects(a.query(down("remover-link-cliente-vazio")), /há links ou eventos gravados/);
    await a.query("ROLLBACK TO SAVEPOINT down");
    await isolado(async () => {
      await a.query(down("remover-link-cliente-com-dados"));
      assert.equal(await doCliente().linkClienteInstalado(executor(a)), false);
      assert.equal((await estado(f)).recuperacao, "INDISPONIVEL");
      assert.equal(await doCliente().gerarLinkPelaFesta(executor(a), f.ctx, f.festaId, SEGREDO), null);
    });
  });
});

test("161: volta com a chave desligada e as tabelas vazias — o código de festa pendente só confirma no código da 161", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!com161) return t.skip("modelo sem a 161");
  await emTx(async () => {
    const f = await festa(40);
    const link = await admin().gerarLinkArea(executor(a), f.ctx, f.festaId, "CONTRATANTE");
    const pendente = await pedir(f, tokenDe(link.caminho), { semChave: true });
    assert.equal(pendente.ok, true);
    assert.deepEqual((await a.query("SELECT (SELECT count(*) FROM cliente_links_area)::int AS links, (SELECT count(*) FROM area_familia_link_eventos)::int AS eventos")).rows[0], { links: 0, eventos: 0 });
    const gravado = await formatos(pendente);
    assert.notEqual(gravado.guardado, gravado.semOrigem, "a versão anterior recusaria este código");
    await validarAgora(a);
    const down = (piso: string) => `SET LOCAL kidmais.rollback_161 = 'remover-link-cliente-vazio'; ${piso}; ${semTransacao(DOWN)}`;
    await a.query("SAVEPOINT down");
    await assert.rejects(a.query(down("SET LOCAL kidmais.rollback_161_codigo = ''")), /piso do código não declarado/);
    await a.query("ROLLBACK TO SAVEPOINT down");
    let aviso = "";
    const ouvir = (n: { message?: string }) => { if (n.message?.startsWith("161 rollback:")) aviso = n.message; };
    a.on("notice", ouvir);
    try { await a.query(down(PISO_CODIGO)); } finally { a.off("notice", ouvir); }
    const ate = aviso.match(/não volte o código antes de (.+)$/)?.[1];
    assert.ok(ate, "o aviso traz a hora");
    // A consulta de conferência do cabeçalho do rollback.
    const consulta = DOWN.split("\n").filter((l) => /^--   +\S/.test(l)).map((l) => l.slice(2)).join(" ").replace("<hora do aviso>", ate);
    const pendentes = async () => Number((await a.query<{ count: string }>(consulta)).rows[0].count);
    assert.equal(await pendentes(), 1, "o código pendente segura a volta do código");
    const vencem = (await a.query<{ ok: boolean }>("SELECT bool_and(codigo_expira_em < $1::timestamptz) AS ok FROM validacoes_identidade_cliente WHERE finalidade = 'AREA_FAMILIA' AND status = 'PENDENTE'", [ate])).rows[0].ok;
    assert.equal(vencem, true, "na hora do aviso todos já venceram");
    assert.equal((await confirmar(f, pendente, { semChave: true })).ok, true, "o código da 161 confirma depois da volta");
    assert.equal(await pendentes(), 0);
    const depois = await formatos(await pedir(f, tokenDe(link.caminho), { semChave: true }));
    assert.equal(depois.guardado, depois.semOrigem, "depois da volta, o formato de sempre");
  });
});

test("161 ausente (ou incompleta), chave ligada: tudo como antes", { skip: !opt(), timeout: 600_000 }, async () => {
  await emTx(async () => {
    const f = await festa(40);
    // No modelo com a 161, desliga o gatilho da mescla: instalação incompleta vale como ausente.
    if (com161) { await validarAgora(a); await a.query("ALTER TABLE public.clientes DISABLE TRIGGER kidmais161_clientes_mesclado_trg"); }
    assert.equal(await doCliente().linkClienteInstalado(executor(a)), false);
    const e = await estado(f);
    assert.deepEqual([e.recuperacao, e.link, e.funcionaAgora, e.festasAbertas.length], ["INDISPONIVEL", null, false, 1]);
    for (const qual of ["GERAR", "MOSTRAR", "GERAR_NOVO"] as const) await recusaServico(() => acao(f, qual), "LINK_CLIENTE_INDISPONIVEL", 503);
    await recusaServico(() => doCliente().mostrarLinkDoSegundo(executor(a), f.ctx, f.festaId, "MOSTRAR", SEGREDO), "LINK_CLIENTE_INDISPONIVEL", 503);
    assert.equal(await doCliente().gerarLinkPelaFesta(executor(a), f.ctx, f.festaId, SEGREDO), null, "a rota volta ao link da festa");
    assert.deepEqual(soRecusa(await pedir(f, derivarTokenLink(SEGREDO, "cliente", randomUUID()))), RECUSA);
    const link = await admin().gerarLinkArea(executor(a), f.ctx, f.festaId, "CONTRATANTE", SEGREDO);
    // O código sai no formato que a versão anterior confirma: um deploy em curso ou uma volta de versão antes da 161 não o recusa.
    await isolado(async () => {
      const semA161 = await formatos(await pedir(f, tokenDe(link.caminho)));
      assert.equal(semA161.guardado, semA161.semOrigem, "sem a 161, o formato de sempre");
    });
    assert.equal((await entrar(f, tokenDe(link.caminho))).festaId, f.festaId, "a entrada pelo link da festa não muda");
    // Sem a 161 o segredo não é usado, no painel nem na ação da família: o token é aleatório e não confere com o id do link.
    const derivado = async (caminho: string) => {
      const hash = hashTokenArea(tokenDe(caminho));
      const l = (await a.query<{ id: string }>("SELECT id::text AS id FROM festa_links_area WHERE token_hash = $1", [hash])).rows[0];
      return hashTokenArea(derivarTokenLink(SEGREDO, "festa", l.id)) === hash;
    };
    assert.equal(await derivado(link.caminho), false, "painel");
    const familia = carregar<typeof import("./acoes.ts")>("lib/area-familia/acoes.ts");
    const sessao = await entrar(f, tokenDe(link.caminho));
    const convite = await familia.executarAcaoFamilia(executor(a), sessao, { acao: "CONVIDAR_SEGUNDO", nome: "João Segundo", whatsapp: "(21) 98888-7777" } as never,
      { pepper: pepper(), hoje: dia(0), segredoLink: SEGREDO }) as { ok: boolean; caminho: string };
    assert.equal(convite.ok, true);
    assert.equal(await derivado(convite.caminho), false, "ação da família");
    // O link de antes da 161 continua abrindo depois dela, mas não pode ser mostrado de novo.
    if (com161) {
      await validarAgora(a);
      await a.query("ALTER TABLE public.clientes ENABLE TRIGGER kidmais161_clientes_mesclado_trg");
      await recusaServico(() => doCliente().mostrarLinkDoSegundo(executor(a), f.ctx, f.festaId, "MOSTRAR", SEGREDO), "LINK_NAO_RECUPERAVEL", 409);
      const comA161 = await formatos(await pedir(f, tokenDe(link.caminho)));
      assert.notEqual(comA161.guardado, comA161.semOrigem, "com a 161, o código leva o link que o pediu");
      const depois = await admin().gerarLinkArea(executor(a), f.ctx, f.festaId, "SEGUNDO_RESPONSAVEL", SEGREDO);
      assert.equal(await derivado(depois.caminho), true, "com a 161, o link novo é calculado");
    }
  });
});

test("161: corrida — \"Gerar link novo\" × entrada pelo link anterior, nas duas ordens, e mescla × geração", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!com161) return t.skip("modelo sem a 161");
  // Fixtures CONFIRMADAS (as duas conexões precisam vê-las); o runner recria o banco antes de cada suíte.
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  const emConexao = async <T>(c: Client, corpo: () => Promise<T>) => {
    await c.query("BEGIN");
    try { const r = await corpo(); await c.query("COMMIT"); return r; } catch (e) { await c.query("ROLLBACK"); throw e; }
  };
  // Espelha withTenantTransaction: o painel prende a empresa antes de tudo.
  const prenderUsuario = (f: Festa) => a.query("SELECT id FROM usuarios_administrativos WHERE id = $1::uuid FOR UPDATE", [f.ctx.usuarioId]);
  const prenderEmpresa = (f: Festa) => a.query("SELECT id FROM empresas WHERE id = $1::uuid FOR UPDATE", [f.ctx.empresaId]);
  try {
    let f: Festa;
    let g: Festa;
    let token: string;
    let tokenG: string;
    let h: Festa;
    try {
      f = await festa(40);
      token = tokenDe((await acao(f, "GERAR")).caminho);
      g = await festa(45, { c: f.c });
      tokenG = tokenDe((await acao(g, "GERAR")).caminho);
      h = await festa(50, { c: f.c });
      await a.query("COMMIT");
    } finally { nativos.clear(); restaurarPool(); }

    // 0. Primeira entrada de todas (a pessoa ainda por criar) com o painel trocando o link: espera e é recusada.
    await a.query("BEGIN");
    await prenderEmpresa(f);
    const semPessoa = emConexao(b, () => pedir(f, token, { conexao: b }));
    await pausa(200);
    const segundo = await acao(f, "GERAR_NOVO");
    await a.query("COMMIT");
    assert.deepEqual(soRecusa(await semPessoa), RECUSA, "a entrada que esperou relê o link e recusa");
    assert.deepEqual(await contratantes(f.festaId), [], "a entrada recusada não deixa pessoa criada pelo link revogado");

    // 0b. A festa escolhida é invalidada durante a espera (pela empresa; depois, pela própria festa): recusa comum, sem pessoa.
    const invalidar = async (valor: boolean) => {
      await a.query("ALTER TABLE public.festas DISABLE TRIGGER USER");
      await a.query(valor
        ? "UPDATE festas SET invalidada_em = clock_timestamp(), invalidada_por = $2::uuid, motivo_invalidacao = 'teste 161' WHERE id = $1::uuid"
        : "UPDATE festas SET invalidada_em = NULL, invalidada_por = NULL, motivo_invalidacao = NULL WHERE id = $1::uuid AND $2::uuid IS NOT NULL", [g.festaId, g.ctx.usuarioId]);
      await a.query("ALTER TABLE public.festas ENABLE TRIGGER USER");
    };
    for (const espera of ["empresa", "festa"] as const) {
      await a.query("BEGIN");
      if (espera === "empresa") await prenderEmpresa(g); else await invalidar(true);
      let saiu = false;
      const invalida = emConexao(b, () => pedir(g, tokenG, { conexao: b })).then((r) => { saiu = true; return r; });
      await pausa(250);
      assert.equal(saiu, false, `a entrada espera (${espera})`);
      if (espera === "empresa") await invalidar(true);
      await a.query("COMMIT");
      assert.deepEqual(soRecusa(await invalida), RECUSA, `festa invalidada durante a espera (${espera})`);
      assert.deepEqual(await contratantes(g.festaId), []);
      await emConexao(a, () => invalidar(false));
    }
    assert.equal((await emConexao(b, () => pedir(g, tokenG, { conexao: b }))).ok, true, "válida de novo, o mesmo link abre");
    token = tokenDe(segundo.caminho);

    // 0c. Recusas depois de escolher a festa: o COMMIT não deixa contratante. Sem WhatsApp no cadastro, com o documento certo.
    const tokenH = tokenDe((await emConexao(a, () => acao(h, "GERAR"))).caminho);
    const whatsapp = (valor: string | null) => emConexao(a, () => a.query("UPDATE clientes SET whatsapp = $2 WHERE id = $1::uuid", [h.clienteId, valor]));
    await whatsapp(null);
    assert.deepEqual(soRecusa(await emConexao(b, () => pedir(h, tokenH, { conexao: b }))), RECUSA, "sem WhatsApp no cadastro");
    assert.deepEqual(await contratantes(h.festaId), [], "a recusa confirmada não deixa pessoa na festa");
    await whatsapp("11999998888");

    // 0d. Primeira entrada × pedido do próprio autor do link, na ordem de provarTenant (usuário → empresa): os dois terminam.
    await a.query("BEGIN");
    await prenderUsuario(h);
    const doAutor = emConexao(b, () => pedir(h, tokenH, { conexao: b }));
    await pausa(250);
    await prenderEmpresa(h);
    assert.equal((await acao(h, "MOSTRAR")).caminho?.split("#")[1], tokenH);
    await a.query("COMMIT");
    assert.equal((await doAutor).ok, true, "a entrada espera o autor e segue");
    assert.equal((await contratantes(h.festaId)).length, 1);

    // 1. A entrada começa antes: a troca só conclui depois do COMMIT dela, e o código já pedido não entra.
    await b.query("BEGIN");
    const p = await pedir(f, token, { conexao: b });
    assert.equal(p.ok, true);
    let trocou = false;
    const troca = varias().repetirSeTravaOcupada(() => emConexao(a, async () => { await prenderEmpresa(f); return acao(f, "GERAR_NOVO"); }))
      .then((r) => { trocou = true; return r; });
    await pausa(250);
    assert.equal(trocou, false, "a troca espera a entrada em curso");
    await b.query("COMMIT");
    const terceiro = await troca;
    assert.deepEqual(soRecusa(await emConexao(b, () => confirmar(f, p, { conexao: b }))), RECUSA, "o código pedido com o link anterior caiu");
    assert.deepEqual(soRecusa(await emConexao(b, () => pedir(f, token, { conexao: b }))), RECUSA);

    // 2. A troca começa antes: a entrada espera e, depois do COMMIT, recusa o link anterior.
    await a.query("BEGIN");
    await prenderEmpresa(f);
    const quarto = await acao(f, "GERAR_NOVO");
    let respondeu = false;
    const entrada = emConexao(b, () => pedir(f, tokenDe(terceiro.caminho), { conexao: b })).then((r) => { respondeu = true; return r; });
    await pausa(200);
    assert.equal(respondeu, false, "a entrada espera a troca em curso");
    await a.query("COMMIT");
    assert.deepEqual(soRecusa(await entrada), RECUSA);
    assert.equal((await a.query("SELECT count(*)::int AS n FROM cliente_links_area WHERE cliente_id = $1::uuid AND revogado_em IS NULL", [f.clienteId])).rows[0].n, 1, "um link ativo");
    assert.equal((await linkDoBanco(quarto.linkId)).ativo, true);

    // 2b. O mesmo com o link de FESTA de antes: a entrada espera a pessoa, relê o link já revogado e não pede código.
    const daFesta = await emConexao(a, async () => { await prenderEmpresa(g); return admin().gerarLinkArea(executor(a), g.ctx, g.festaId, "CONTRATANTE"); });
    assert.equal((await contratantes(g.festaId)).length, 1);
    await a.query("BEGIN");
    await prenderEmpresa(g);
    await acao(g, "GERAR_NOVO");
    let saiuFesta = false;
    const antigaDaFesta = emConexao(b, () => pedir(g, tokenDe(daFesta.caminho), { conexao: b })).then((r) => { saiuFesta = true; return r; });
    await pausa(200);
    assert.equal(saiuFesta, false, "a entrada pelo link da festa espera a troca");
    await a.query("COMMIT");
    const recusada = await antigaDaFesta;
    assert.deepEqual([soRecusa(recusada), recusada.codigo], [RECUSA, ""], "link de festa revogado durante a espera: nenhum código");
    assert.equal((await a.query("SELECT count(*)::int AS n FROM validacoes_identidade_cliente v JOIN festa_pessoas p ON p.id = v.festa_pessoa_id WHERE p.festa_id = $1::uuid AND v.status = 'PENDENTE'", [g.festaId])).rows[0].n, 0);

    // 3. Mescla × geração: a geração espera a mescla e recusa (o link nunca nasce num cadastro já mesclado).
    const principal = await novoCliente(f.ctx.empresaId);
    await b.query("BEGIN");
    await mesclar(b, f.clienteId, principal);
    const geracao = varias().repetirSeTravaOcupada(() => emConexao(a, () => acao(f, "GERAR_NOVO"))).then(() => "ok", (e: { code?: string }) => e.code);
    await pausa(200);
    await b.query("COMMIT");
    assert.equal(await geracao, "CADASTRO_MESCLADO");
    assert.equal((await linkDoBanco(quarto.linkId)).motivo, "CADASTRO_MESCLADO");

    // 3b. O painel prende a empresa antes (provarTenant) e a mescla prende o cadastro e pede a empresa: sem a espera curta seria
    // deadlock. O painel desiste e repete; a mescla conclui. Pela ficha do cliente e pela festa.
    const pelaFicha = (x: Festa) => acao(x, "GERAR_NOVO").then((r) => r.linkId);
    const pelaFesta = (x: Festa) => doCliente().gerarLinkPelaFesta(executor(a), x.ctx, x.festaId, SEGREDO);
    for (const [alvo, gerar, esperado] of [[g, pelaFicha, "CADASTRO_MESCLADO"], [h, pelaFesta, null]] as Array<[Festa, (x: Festa) => Promise<unknown>, string | null]>) {
      const ativo = (await a.query<{ id: string }>("SELECT id::text AS id FROM cliente_links_area WHERE cliente_id = $1::uuid AND revogado_em IS NULL", [alvo.clienteId])).rows[0].id;
      const destino = await novoCliente(alvo.ctx.empresaId);
      let mescla: Promise<string> | null = null;
      let vezes = 0;
      const painel = varias().repetirSeTravaOcupada(() => emConexao(a, async () => {
        vezes++;
        await prenderUsuario(alvo);
        await prenderEmpresa(alvo);
        if (!mescla) {
          mescla = emConexao(b, () => mesclar(b, alvo.clienteId, destino)).then(() => "ok", (e: { code?: string }) => e.code ?? "erro");
          await pausa(250);
        }
        return gerar(alvo);
      })).catch((e: { code?: string }) => e.code);
      assert.equal(await painel, esperado, "o painel repete e vê o cadastro mesclado");
      assert.equal(await mescla, "ok", "a mescla conclui sem erro de banco");
      assert.equal(vezes, 2, "uma desistência curta e uma repetição");
      assert.equal((await linkDoBanco(ativo)).motivo, "CADASTRO_MESCLADO");
    }
  } finally {
    for (const c of [a, b]) await c.query("ROLLBACK").catch(() => undefined);
    restaurarAmbiente();
  }
});

test("161: corrida da confirmação do código — link de festa renovado, pedido novo, painel e família, com ou sem a 161", { skip: !opt(), timeout: 600_000 }, async () => {
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  const emConexao = async <T>(c: Client, corpo: () => Promise<T>) => {
    await c.query("BEGIN");
    try { const r = await corpo(); await c.query("COMMIT"); return r; } catch (e) { await c.query("ROLLBACK"); throw e; }
  };
  const gerar = (f: Festa) => admin().gerarLinkArea(executor(a), f.ctx, f.festaId, "CONTRATANTE", SEGREDO).then((l) => tokenDe(l.caminho));
  const pedirEm = (f: Festa, token: string) => emConexao(b, () => pedir(f, token, { conexao: b }));
  const confirmarEm = (f: Festa, p: Pedido) => emConexao(b, () => confirmar(f, p, { conexao: b }));
  const pessoaDe = async (f: Festa) => (await a.query<{ id: string }>("SELECT id::text AS id FROM festa_pessoas WHERE festa_id = $1::uuid AND papel = 'CONTRATANTE'", [f.festaId])).rows[0].id;
  try {
    const festas: Array<{ f: Festa; token: string }> = [];
    try {
      const primeira = await festa(40);
      festas.push({ f: primeira, token: await gerar(primeira) });
      for (const dias of [45, 50, 55, 60, 65]) { const f = await festa(dias, { c: primeira.c }); festas.push({ f, token: await gerar(f) }); }
      await a.query("COMMIT");
    } finally { nativos.clear(); restaurarPool(); }
    const [renovada, repetida, presaPelaEmpresa, presaPelaFesta, versoes, emissorAntigo] = festas;

    // 1. A renovação começa antes do pedido do código e termina depois: o link novo nasce com data anterior à do código.
    await a.query("BEGIN");
    await a.query("SELECT now()");
    const p = await pedirEm(renovada.f, renovada.token);
    assert.equal(p.ok, true);
    if (com161) await semOrigem(p, b);
    const novo = await gerar(renovada.f);
    await a.query("COMMIT");
    const ordem = (await a.query<{ antes: boolean }>(
      "SELECT l.criado_em < v.criado_em AS antes FROM festa_links_area l, validacoes_identidade_cliente v WHERE l.token_hash = $1 AND v.id = $2::uuid", [hashTokenArea(novo), p.validacaoId])).rows[0];
    assert.equal(ordem.antes, true, "a data de criação do link novo é anterior à do código");
    assert.deepEqual(soRecusa(await confirmarEm(renovada.f, p)), RECUSA, "o código do link que caiu não entra pelo link novo");
    assert.equal(await tentativas(p.validacaoId), 0);
    assert.equal((await confirmarEm(renovada.f, await pedirEm(renovada.f, novo))).ok, true, "o link novo entra");

    // 1b. A renovação começa com o link já preso por um pedido que ainda não gravou o código: ela espera, e a hora da revogação fica
    // depois da do código.
    await b.query("BEGIN");
    await b.query("SELECT 1 FROM festa_links_area WHERE token_hash = $1 FOR SHARE", [hashTokenArea(novo)]);
    const pessoaRenovada = await pessoaDe(renovada.f);
    const queda = emConexao(a, () => acesso().revogarLinksDaPessoa(executor(a), renovada.f.festaId, pessoaRenovada));
    await pausa(250);
    const emCurso = await pedir(renovada.f, novo, { conexao: b });
    assert.equal(emCurso.ok, true);
    await b.query("COMMIT");
    await queda;
    await emConexao(a, () => gerar(renovada.f));
    if (com161) await semOrigem(emCurso, b);
    assert.deepEqual(soRecusa(await confirmarEm(renovada.f, emCurso)), RECUSA);

    // 1c. Troca de versão: a renovação da versão anterior (festa, revogação direta e link novo) chega quando o pedido já prendeu o link e
    // ainda vai gravar o código. Ela para na festa, antes de marcar a hora da revogação.
    const renovarComoAntes = () => emConexao(a, async () => {
      await a.query("SELECT 1 FROM festas WHERE id = $1::uuid FOR UPDATE", [versoes.f.festaId]);
      const pessoa = await pessoaDe(versoes.f);
      await a.query("SELECT kidmais_123_revogar_links($1::uuid, $2::uuid, 'NOVO_LINK')", [versoes.f.festaId, pessoa]);
      await a.query(`INSERT INTO festa_links_area (pessoa_id, festa_id, empresa_id, token_hash, expira_em, criado_por_usuario_id)
        VALUES ($1::uuid, $2::uuid, $3::uuid, $4, now() + interval '30 days', $5::uuid)`,
        [pessoa, versoes.f.festaId, versoes.f.ctx.empresaId, "c".repeat(64), versoes.f.ctx.usuarioId]);
    });
    let trocaAntiga: Promise<void> | undefined;
    const consultar = b.query.bind(b) as (...x: unknown[]) => Promise<unknown>;
    const comTroca = { query: async (...x: unknown[]) => {
      if (String(x[0]).includes("INSERT INTO validacoes_identidade_cliente")) { trocaAntiga = renovarComoAntes(); await pausa(250); }
      return consultar(...x);
    } } as unknown as Client;
    const naTroca = await emConexao(b, () => pedir(versoes.f, versoes.token, { conexao: comTroca }));
    assert.equal(naTroca.ok, true);
    assert.ok(trocaAntiga, "a renovação começou durante o pedido");
    await trocaAntiga;
    if (com161) await semOrigem(naTroca, b);
    assert.deepEqual(soRecusa(await confirmarEm(versoes.f, naTroca)), RECUSA, "renovação da versão anterior");
    assert.equal(await tentativas(naTroca.validacaoId), 0);

    // 1d. Código emitido pela versão anterior (o mesmo SQL dela: sem prender a festa, criado_em e ultimo_envio_em no now() da transação).
    const emitirComoAntes = async (f: Festa, hashLink: string): Promise<Pedido | null> => {
      const linha = (await b.query<{ pessoa: string; cliente: string; destino: string }>(
        `SELECT p.id::text AS pessoa, fe.cliente_id::text AS cliente, cl.whatsapp AS destino
           FROM festa_links_area l JOIN festa_pessoas p ON p.id = l.pessoa_id JOIN festas f ON f.id = p.festa_id
           JOIN contratos c ON c.id = f.contrato_id JOIN fechamentos fe ON fe.id = c.fechamento_id JOIN clientes cl ON cl.id = fe.cliente_id
          WHERE l.token_hash = $1 AND l.empresa_id = $2::uuid AND l.revogado_em IS NULL AND l.expira_em > clock_timestamp()
          FOR UPDATE OF p FOR SHARE OF cl`, [hashLink, f.ctx.empresaId])).rows[0];
      if (!linha) return null;
      await b.query("UPDATE validacoes_identidade_cliente SET status = 'CANCELADA' WHERE festa_pessoa_id = $1::uuid AND status = 'PENDENTE'", [linha.pessoa]);
      const expira = new Date(Date.now() + acesso().CODIGO_TTL_MS).toISOString();
      const validacaoId = (await b.query<{ id: string }>(
        `INSERT INTO validacoes_identidade_cliente (cliente_id, finalidade, festa_pessoa_id, canal, status, codigo_hash, codigo_expira_em, max_tentativas, max_envios, ultimo_envio_em)
         VALUES ($1::uuid, 'AREA_FAMILIA', $2::uuid, 'WHATSAPP', 'PENDENTE', $3, $4::timestamptz, 5, 1, now()) RETURNING id::text AS id`,
        [linha.cliente, linha.pessoa, hashCodigoArea("123456", pepper(), { clienteId: linha.cliente, destino: linha.destino, codigoExpiraEm: expira }), expira])).rows[0].id;
      return { ok: true, validacaoId, codigo: "123456" };
    };
    const daAntiga = emissorAntigo.f;
    const semTroca = await emConexao(b, () => emitirComoAntes(daAntiga, hashTokenArea(emissorAntigo.token)));
    assert.ok(semTroca);
    assert.equal((await confirmarEm(daAntiga, semTroca)).ok, true, "versão anterior, sem troca de link");

    // Atravessa a renovação: o pedido começa depois da hora da revogação, ainda sem COMMIT, e enxerga o link que está caindo.
    const pessoaAntiga = await pessoaDe(daAntiga);
    const hashNovo = "d".repeat(64);
    await a.query("BEGIN");
    await a.query("SELECT 1 FROM festas WHERE id = $1::uuid FOR UPDATE", [daAntiga.festaId]);
    await a.query("SELECT kidmais_123_revogar_links($1::uuid, $2::uuid, 'NOVO_LINK')", [daAntiga.festaId, pessoaAntiga]);
    await b.query("BEGIN");
    const atravessou = await emitirComoAntes(daAntiga, hashTokenArea(emissorAntigo.token));
    assert.ok(atravessou, "a versão anterior ainda vê o link como ativo");
    const gravacao = a.query(`INSERT INTO festa_links_area (pessoa_id, festa_id, empresa_id, token_hash, expira_em, criado_por_usuario_id)
      VALUES ($1::uuid, $2::uuid, $3::uuid, $4, now() + interval '30 days', $5::uuid)`,
      [pessoaAntiga, daAntiga.festaId, daAntiga.ctx.empresaId, hashNovo, daAntiga.ctx.usuarioId]);
    await b.query("COMMIT");
    await gravacao;
    await a.query("COMMIT");
    const horas = (await a.query<{ depois: boolean }>(
      "SELECT v.criado_em > l.revogado_em AS depois FROM validacoes_identidade_cliente v, festa_links_area l WHERE v.id = $1::uuid AND l.token_hash = $2",
      [atravessou.validacaoId, hashTokenArea(emissorAntigo.token)])).rows[0];
    assert.equal(horas.depois, true, "a hora do código é posterior à da revogação");
    assert.deepEqual(soRecusa(await confirmarEm(daAntiga, atravessou)), RECUSA, "pedido que atravessou a renovação");
    assert.equal(await tentativas(atravessou.validacaoId), 0);

    // Pelo link novo, depois de a renovação terminar: confirma, sem esperar a validade de um código.
    await pausa(5_250);
    const peloNovo = await emConexao(b, () => emitirComoAntes(daAntiga, hashNovo));
    assert.ok(peloNovo);
    assert.equal((await confirmarEm(daAntiga, peloNovo)).ok, true, "versão anterior, pelo link novo, depois da renovação");

    // 2. Pedido novo × confirmação do código anterior: quem pede prende a pessoa e cancela o código; a confirmação espera a pessoa
    // sem segurar o código, e recusa. Na ordem inversa seria deadlock.
    const anterior = await pedirEm(repetida.f, repetida.token);
    assert.equal(anterior.ok, true);
    await a.query("BEGIN");
    await a.query("SELECT 1 FROM festa_pessoas WHERE id = $1::uuid FOR UPDATE", [await pessoaDe(repetida.f)]);
    const confirmacao = confirmarEm(repetida.f, anterior);
    await pausa(250);
    const seguinte = await pedir(repetida.f, repetida.token);
    await a.query("COMMIT");
    assert.equal(seguinte.ok, true, "o pedido novo conclui");
    assert.deepEqual(soRecusa(await confirmacao), RECUSA, "o código cancelado durante a espera não entra");
    assert.equal((await confirmarEm(repetida.f, seguinte)).ok, true);

    // 3. Painel (empresa) ou ação da família (festa) em curso que ainda vai pedir a pessoa: a confirmação espera sem segurá-la.
    for (const [alvo, sql, id] of [
      [presaPelaEmpresa, "SELECT 1 FROM empresas WHERE id = $1::uuid FOR UPDATE", presaPelaEmpresa.f.ctx.empresaId],
      [presaPelaFesta, "SELECT 1 FROM festas WHERE id = $1::uuid FOR UPDATE", presaPelaFesta.f.festaId],
    ] as const) {
      const codigo = await pedirEm(alvo.f, alvo.token);
      assert.equal(codigo.ok, true);
      await a.query("BEGIN");
      await a.query(sql, [id]);
      const espera = confirmarEm(alvo.f, codigo);
      await pausa(250);
      await a.query("SELECT 1 FROM festa_pessoas WHERE id = $1::uuid FOR UPDATE", [await pessoaDe(alvo.f)]);
      await a.query("COMMIT");
      assert.equal((await espera).ok, true, "as duas terminam");
    }
  } finally {
    for (const c of [a, b]) await c.query("ROLLBACK").catch(() => undefined);
    restaurarAmbiente();
  }
});
