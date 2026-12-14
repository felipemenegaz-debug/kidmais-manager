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

/**
 * Fidelidade 3b (160), comportamento no PostgreSQL DESCARTÁVEL do modelo 160 (plano r4.1 §5). Festas reais (contrato gerado
 * e assinado pelos dois lados; o contratante entra pelo link). Cobre: cada regra do INSERT direto (23514), a fronteira da
 * área, o relógio do banco; o UPDATE só aberta → encerrada com autor e causa provados; um teste por gatilho de encerramento
 * técnico (fechamento, contrato, festa, criança, versão vigente, DELETE do fluxo, elo de mescla); a mescla (desligar na
 * festa aberta do principal, pedido na ficha canônica); o servidor (autorizar, desligar, recusas, Aviso atualizado, eventos
 * sem id da autorização, rota sem a 160); o painel; a eliminação pelos dois vínculos; o rollback com dados; e corridas
 * com duas conexões. Cada teste termina em ROLLBACK, menos as corridas (fixtures confirmadas; o runner recria o banco).
 * As travas de outras migrations que impedem o "SQL direto" são desligadas só na transação do teste (ALTER TABLE ...
 * DISABLE TRIGGER USER, com o gatilho da 160 religado), para provar o gatilho da 160 sozinho.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
let a: Client;
let b: Client;
let pronto = false;
type Operar = Parameters<typeof congelarEAssinarKidmais>[1];
const MODELO = {
  titulo: "Contrato", contratada: { nome: "Buffet Teste Ltda", documento: "12.345.678/0001-90", endereco: "Rua Teste, 2", representante: "Pessoa Teste" },
  preambulo: [], observacoes: [], cidadeAssinatura: "Cidade Teste",
  clausulas: [{ titulo: "Objeto", texto: "Festa em {{festa.data}} das {{festa.inicio}} às {{festa.fim}} ({{festa.pacote}}), {{festa.convidados}} convidados, {{valor.total}}, {{pagamento.condicao}}. {{contratante.tipo_documento}} {{contratante.documento}}." }],
};
const DOWN = readFileSync("database/rollback/20261213_160_lembrete_aniversario_down.sql", "utf8");
const CONFIRMA = "SET kidmais.rollback_160 = 'remover-lembrete-vazio';";
const semTransacao = (sql: string) => sql.replace(/^BEGIN( ISOLATION LEVEL READ COMMITTED)?;\s*$/m, "").replace(/^COMMIT;\s*$/m, "");
const T = "aniversario_lembrete_autorizacoes";

const acesso = () => carregar<typeof import("./acesso.ts")>("lib/area-familia/acesso.ts");
const admin = () => carregar<typeof import("./admin.ts")>("lib/area-familia/admin.ts");
const acoes = () => carregar<typeof import("./acoes.ts")>("lib/area-familia/acoes.ts");
const painel = () => carregar<typeof import("./lembrete-painel.ts")>("lib/area-familia/lembrete-painel.ts");
const documentos = () => carregar<typeof import("../cadastro/documentos-legais.ts")>("lib/cadastro/documentos-legais.ts");
const AVISO = () => documentos().versaoVigente("PRIVACIDADE").versao;

const nativos = new Map<string, Awaited<ReturnType<typeof catalogoNativo>>>();
async function emTx(corpo: () => Promise<void>) {
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  try { await corpo(); } finally { await a.query("ROLLBACK"); nativos.clear(); restaurarAmbiente(); restaurarPool(); }
}
const pepper = () => process.env.IDENTIDADE_OTP_PEPPER as string;
const HOJE = dia(0);
const NASCIMENTO = "2019-05-10";

type Festa = {
  c: Cenario; festaId: string; contratoId: string; fechamentoId: string; versaoId: string; codigo: string; cpf: string; clienteId: string; anivId: string;
  ctx: { empresaId: string; usuarioId: string };
};
type Opcoes = { c?: Cenario; cliente?: { clienteId: string; cpf: string }; aniv?: string; nome?: string; nascimento?: string | null };

/** Festa real: empresa ATIVA com catálogo (ou a de `c`), cliente PF (ou o dado), criança nova (ou a dada), contrato assinado. */
async function festa(diasAteFesta: number, o: Opcoes = {}): Promise<Festa> {
  const c = o.c ?? await cenario(a, 0);
  let nativo = nativos.get(c.empresa);
  if (!nativo) {
    nativo = await catalogoNativo(a, c);
    nativos.set(c.empresa, nativo);
    await travarConfiguracaoAgenda(executor(a), c.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
  }
  await a.query(`INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por)
                 SELECT $1::uuid, 1, $2::jsonb, $3, $4::uuid WHERE NOT EXISTS (SELECT 1 FROM modelos_contrato_empresa WHERE empresa_id = $1::uuid)`,
    [c.empresa, JSON.stringify(MODELO), "a".repeat(64), c.usuario]);
  const cpf = o.cliente?.cpf ?? cpfValido();
  const clienteId = o.cliente?.clienteId ?? await novoCliente(c.empresa, cpf);
  const anivId = o.aniv ?? await id(a, "INSERT INTO aniversariantes (cliente_id, nome, data_nascimento) VALUES ($1::uuid, $2, $3::date) RETURNING id",
    [clienteId, o.nome ?? "Ana Maria Sintética", o.nascimento === undefined ? NASCIMENTO : o.nascimento]);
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
  const versaoId = (await a.query<{ v: string }>("SELECT versao_vigente_id::text AS v FROM contrato_fluxos WHERE contrato_id = $1::uuid", [gerado.contrato.id])).rows[0].v;
  const codigo = (await a.query<{ codigo: string }>("SELECT codigo FROM empresas WHERE id = $1::uuid", [c.empresa])).rows[0].codigo;
  return { c, festaId, contratoId: gerado.contrato.id, fechamentoId, versaoId, codigo, cpf, clienteId, anivId, ctx: { empresaId: c.empresa, usuarioId: c.usuario } };
}
const novoCliente = (empresa: string, cpf = cpfValido(), nome = "Maria Contratante Silva") => id(a,
  `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
   VALUES ($4, $1, $2::uuid, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`,
  [cpf, empresa, `${randomUUID()}@example.invalid`, nome]);

type Sessao = NonNullable<Awaited<ReturnType<ReturnType<typeof acesso>["lerSessao"]>>> & { token: string };
async function entrar(f: Festa, papel: "CONTRATANTE" | "SEGUNDO_RESPONSAVEL" = "CONTRATANTE", documento: string | null = f.cpf): Promise<Sessao> {
  const link = await admin().gerarLinkArea(executor(a), f.ctx, f.festaId, papel);
  let codigo = "";
  const deps = { pepper: pepper(), enviarOtp: async (x: { codigo: string }) => { codigo = x.codigo; } };
  const inicio = await acesso().iniciarEntrada(executor(a), deps as never, { empresaCodigo: f.codigo, token: link.caminho.split("#")[1], documento }) as { ok: boolean; validacaoId: string };
  assert.equal(inicio.ok, true, `entrada recusada: ${JSON.stringify(inicio)}`);
  const r = await acesso().confirmarEntrada(executor(a), { pepper: pepper() }, { empresaCodigo: f.codigo, validacaoId: inicio.validacaoId, codigo, lembrar: false, aparelho: null }) as { ok: boolean; token: string };
  assert.equal(r.ok, true);
  await validarAgora(a);
  const s = await acesso().lerSessao(executor(a), f.codigo, r.token);
  assert.ok(s);
  return { ...s, token: r.token };
}
const agir = (s: Sessao, acao: Parameters<ReturnType<typeof acoes>["executarAcaoFamilia"]>[2]) =>
  acoes().executarAcaoFamilia(executor(a), s, acao, { pepper: pepper(), hoje: HOJE });
const autorizar = (s: Sessao, f: Festa, aviso = AVISO()) => agir(s, { acao: "AUTORIZAR_LEMBRETE", aniversariante: f.anivId, avisoVersao: aviso });

/** INSERT direto com os vínculos da festa (cada teste troca o que quer provar). */
async function inserir(f: Festa, s: Sessao, troca: Record<string, unknown> = {}) {
  const linha: Record<string, unknown> = {
    empresa_id: f.ctx.empresaId, cliente_id: f.clienteId, aniversariante_id: f.anivId, aniversariante_cliente_id: f.clienteId,
    festa_id: f.festaId, contrato_id: f.contratoId, autorizada_por_pessoa_id: s.pessoaId, aviso_versao: AVISO(), ...troca,
  };
  const cols = Object.keys(linha);
  return (await a.query<{ id: string }>(`INSERT INTO ${T} (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id::text`,
    cols.map((c) => linha[c]))).rows[0].id;
}
/** A operação recusa (mensagem e SQLSTATE) e nada fica: volta ao ponto de salvamento. */
async function recusa(op: () => Promise<unknown>, re: RegExp, rotulo: string, codigo = "23514") {
  await a.query("SAVEPOINT trava");
  await assert.rejects(op(), (e) => {
    const err = e as { message: string; code?: string };
    assert.match(err.message, re, rotulo);
    assert.equal(err.code, codigo, `${rotulo}: SQLSTATE`);
    return true;
  }, rotulo);
  await a.query("ROLLBACK TO SAVEPOINT trava");
}
/** Roda `corpo` e volta tudo (ponto de salvamento): cada caso parte do mesmo estado. */
async function isolado(corpo: () => Promise<void>) {
  await a.query("SAVEPOINT caso");
  try { await corpo(); } finally { await a.query("ROLLBACK TO SAVEPOINT caso"); }
}
/** ALTER TABLE dentro da transação: antes, dispara os eventos diferidos pendentes (senão "pending trigger events"). */
async function alterar(sql: string) {
  await validarAgora(a);
  await a.query(sql);
}
/** "SQL direto": desliga as travas de outras migrations na tabela, deixando só os gatilhos da 160 (até o fim do caso). */
async function soGatilhos160(tabela: string) {
  await alterar(`ALTER TABLE public.${tabela} DISABLE TRIGGER USER`);
  const nossos = (await a.query<{ n: string }>("SELECT tgname AS n FROM pg_trigger WHERE tgrelid = $1::regclass AND tgname LIKE 'kidmais160\\_%'", [`public.${tabela}`])).rows;
  for (const { n } of nossos) await alterar(`ALTER TABLE public.${tabela} ENABLE TRIGGER ${n}`);
}
const estado = async (idAut: string) => (await a.query<{ aberta: boolean; motivo: string | null; pessoa: string | null; usuario: string | null; festa: string | null; em: Date | null; autorizada: Date; aviso: string }>(
  `SELECT encerrada_em IS NULL AS aberta, motivo_encerramento AS motivo, encerrada_por_pessoa_id::text AS pessoa, encerrada_por_usuario_id::text AS usuario,
          encerrada_na_festa_id::text AS festa, encerrada_em AS em, autorizada_em AS autorizada, aviso_versao AS aviso FROM ${T} WHERE id = $1::uuid`, [idAut])).rows[0];
const abertaDe = async (f: Festa) => (await a.query<{ id: string }>(`SELECT id::text FROM ${T} WHERE festa_id = $1::uuid AND encerrada_em IS NULL`, [f.festaId])).rows[0]?.id;
async function eventos(festaId: string, tipo: string) {
  return (await a.query<Record<string, unknown>>(`SELECT * FROM area_familia_eventos WHERE festa_id = $1::uuid AND tipo = $2 ORDER BY criado_em`, [festaId, tipo])).rows;
}
/** Nova versão vigente do contrato com outro snapshot (cópia da vigente), apontada pelo fluxo. */
async function novaVersao(f: Festa, snapshot: (s: Record<string, unknown>) => Record<string, unknown>) {
  await alterar("ALTER TABLE public.contrato_versoes DISABLE TRIGGER USER");
  const atual = (await a.query<{ snapshot: Record<string, unknown> }>("SELECT snapshot FROM contrato_versoes WHERE id = $1::uuid", [f.versaoId])).rows[0].snapshot;
  const nova = await id(a, `INSERT INTO contrato_versoes SELECT (jsonb_populate_record(NULL::contrato_versoes, to_jsonb(v)
      || jsonb_build_object('id', gen_random_uuid(), 'numero_versao', v.numero_versao + 50, 'snapshot', $2::jsonb, 'substituido_em', NULL))).*
      FROM contrato_versoes v WHERE v.id = $1::uuid RETURNING id`, [f.versaoId, JSON.stringify(snapshot(structuredClone(atual)))]);
  await alterar("ALTER TABLE public.contrato_versoes ENABLE TRIGGER USER");
  return nova;
}
const comCrianca = (outra: string | null) => (s: Record<string, unknown>) => {
  const aniv = { ...(s.aniversariante as Record<string, unknown>) };
  if (outra === null) delete aniv.id; else aniv.id = outra;
  return { ...s, aniversariante: aniv };
};

test.before(async () => {
  if (!opt()) return;
  a = await conectarDescartavel();
  b = await conectarDescartavel({ travar: false });
  pronto = (await a.query(`SELECT to_regclass('public.${T}') IS NOT NULL AS ok`)).rows[0].ok;
});
test.after(async () => { for (const c of [a, b]) if (c) await encerrarDescartavel(c); });

test("160: INSERT direto — cada regra recusa com 23514; relógio do banco; unicidade da aberta por criança", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 160");
  await emTx(async () => {
    const f = await festa(40);
    const s = await entrar(f);
    const outra = await festa(50, { c: f.c });
    const sOutra = await entrar(outra);
    const estranha = await festa(60);

    // Válida: autorizada_em enviado é ignorado (relógio do banco); a linha grava a versão enviada.
    await isolado(async () => {
      const idAut = await inserir(f, s, { autorizada_em: "2000-01-01T00:00:00Z" });
      const e = await estado(idAut);
      assert.equal(e.aberta, true);
      assert.ok(e.autorizada.getTime() > Date.parse("2026-01-01"), "autorizada_em vem do banco");
      assert.equal(e.aviso, AVISO());
      await recusa(() => inserir(f, s), /kidmais160_autorizacoes_aberta_idx/, "segunda aberta da mesma criança", "23505");
    });

    await recusa(() => inserir(f, s, { encerrada_em: new Date().toISOString(), motivo_encerramento: "FAMILIA", encerrada_por_pessoa_id: s.pessoaId, encerrada_na_festa_id: f.festaId }),
      /nasce aberta/, "linha já encerrada");
    await recusa(() => inserir(f, s, { motivo_encerramento: "VINCULO_ROMPIDO" }), /nasce aberta/, "só o motivo");
    await recusa(() => inserir(f, s, { festa_id: outra.festaId }), /vínculo .*\(FESTA\)/, "festa de outro contrato");
    await recusa(() => inserir(f, s, { contrato_id: outra.contratoId }), /vínculo .*\(FESTA\)/, "contrato de outra festa");
    await recusa(() => inserir(f, s, { empresa_id: estranha.ctx.empresaId }), /vínculo .*\(EMPRESA\)/, "outra empresa");
    await recusa(() => inserir(f, s, { cliente_id: outra.clienteId }), /vínculo .*\(CLIENTE\)/, "cliente que não é o do fechamento");
    await recusa(() => inserir(f, s, { aniversariante_id: outra.anivId }), /vínculo .*\(CRIANCA_FECHAMENTO\)/, "criança de outro fechamento");
    await recusa(() => inserir(f, s, { aniversariante_cliente_id: outra.clienteId }), /vínculo .*\(CADASTRO_CRIANCA\)/, "cadastro da criança copiado errado");
    await recusa(() => inserir(f, s, { autorizada_por_pessoa_id: sOutra.pessoaId }), /só o contratante ativo/, "pessoa de outra festa");
    await recusa(() => inserir(f, s, { aviso_versao: "versao-livre" }), /kidmais160_autorizacoes_aviso_check/, "versão fora do formato");

    // Nomes iguais, ids diferentes: o mesmo nome noutra criança do mesmo cliente não passa (o vínculo é pelo id).
    const gemea = await id(a, "INSERT INTO aniversariantes (cliente_id, nome, data_nascimento) VALUES ($1::uuid, 'Ana Maria Sintética', $2::date) RETURNING id", [f.clienteId, NASCIMENTO]);
    await recusa(() => inserir(f, s, { aniversariante_id: gemea }), /vínculo .*\(CRIANCA_FECHAMENTO\)/, "nome igual, id diferente");

    // Snapshot A × fechamento B: o fechamento aponta a gêmea, o contrato exibido continua com a criança original.
    await isolado(async () => {
      await soGatilhos160("fechamentos");
      await a.query("UPDATE fechamentos SET aniversariante_id = $2::uuid WHERE id = $1::uuid", [f.fechamentoId, gemea]);
      await recusa(() => inserir(f, s, { aniversariante_id: gemea }), /vínculo .*\(CRIANCA_EXIBIDA\)/, "snapshot A × fechamento B");
    });
    // Snapshot sem id: recusa mesmo com o fechamento certo.
    await isolado(async () => {
      const semId = await novaVersao(f, comCrianca(null));
      await soGatilhos160("contrato_fluxos");
      await a.query("UPDATE contrato_fluxos SET versao_vigente_id = $2::uuid WHERE contrato_id = $1::uuid", [f.contratoId, semId]);
      await recusa(() => inserir(f, s), /vínculo .*\(CRIANCA_EXIBIDA\)/, "snapshot sem id");
    });
    // Snapshot com id que não é uuid: recusa pela regra (não por erro de conversão).
    await isolado(async () => {
      const torto = await novaVersao(f, (x) => ({ ...x, aniversariante: { ...(x.aniversariante as Record<string, unknown>), id: "nao-e-uuid" } }));
      await soGatilhos160("contrato_fluxos");
      await a.query("UPDATE contrato_fluxos SET versao_vigente_id = $2::uuid WHERE contrato_id = $1::uuid", [f.contratoId, torto]);
      await recusa(() => inserir(f, s), /vínculo .*\(CRIANCA_EXIBIDA\)/, "snapshot com id fora do formato");
    });
    // Contrato cancelado e festa invalidada.
    await isolado(async () => {
      await soGatilhos160("contratos");
      await a.query("UPDATE contratos SET status = 'CANCELADO', cancelado_em = now() WHERE id = $1::uuid", [f.contratoId]);
      await recusa(() => inserir(f, s), /vínculo .*\(CONTRATO\)/, "contrato cancelado");
    });
    await isolado(async () => {
      await soGatilhos160("festas");
      await a.query("UPDATE festas SET invalidada_em = clock_timestamp(), invalidada_por = $2::uuid, motivo_invalidacao = 'teste 160' WHERE id = $1::uuid", [f.festaId, f.ctx.usuarioId]);
      await recusa(() => inserir(f, s), /vínculo .*\(FESTA\)/, "festa invalidada");
    });
    // Sem data de nascimento.
    await isolado(async () => {
      await soGatilhos160("aniversariantes");
      await a.query("UPDATE aniversariantes SET data_nascimento = NULL WHERE id = $1::uuid", [f.anivId]);
      await recusa(() => inserir(f, s), /não tem data de nascimento/, "sem data");
    });
    // PJ (H-4).
    await isolado(async () => {
      await soGatilhos160("clientes");
      await a.query(`UPDATE clientes SET tipo_pessoa = 'PJ', cpf = NULL, cnpj = '11222333000181', razao_social = nome_completo WHERE id = $1::uuid`, [f.clienteId]);
      await recusa(() => inserir(f, s), /pessoa jurídica/, "PJ");
    });
    // Segundo responsável da mesma festa: não autoriza (só o contratante).
    await isolado(async () => {
      await admin().cadastrarSegundo(executor(a), f.ctx, f.festaId, { nome: "João Segundo", whatsapp: "(21) 98888-7777", documento: cpfValido() }, pepper());
      const segundo = (await a.query<{ id: string }>("SELECT id::text FROM festa_pessoas WHERE festa_id = $1::uuid AND papel = 'SEGUNDO_RESPONSAVEL'", [f.festaId])).rows[0].id;
      await recusa(() => inserir(f, s, { autorizada_por_pessoa_id: segundo }), /só o contratante ativo/, "segundo responsável");
    });
    // Área fechada: festa passada há 40 dias.
    await isolado(async () => {
      await soGatilhos160("fechamentos");
      await a.query("UPDATE fechamentos SET data_evento = $2::date WHERE id = $1::uuid", [f.fechamentoId, dia(-40)]);
      await recusa(() => inserir(f, s), /área da festa está fechada/, "área fechada");
    });
    // Fronteira (mesmo SQL do gatilho): dia + 30 às 23:59:59 em São Paulo aberto; dia + 31 às 00:00 fechado.
    const fronteira = (await a.query<{ ate: boolean; depois: boolean; nulo: boolean }>(
      `SELECT public.kidmais160_area_aberta('2026-03-01', '2026-03-31 23:59:59.999-03') AS ate,
              public.kidmais160_area_aberta('2026-03-01', '2026-04-01 00:00:00-03') AS depois,
              public.kidmais160_area_aberta(NULL, now()) AS nulo`)).rows[0];
    assert.deepEqual(fronteira, { ate: true, depois: false, nulo: false });
  });
});

test("160: UPDATE — só aberta → encerrada, uma vez; autor e causa provados; encerrada_em do banco", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 160");
  await emTx(async () => {
    const f = await festa(40);
    const s = await entrar(f);
    const idAut = await inserir(f, s);
    const upd = (sets: string, params: unknown[] = []) => a.query(`UPDATE ${T} SET ${sets} WHERE id = $1::uuid`, [idAut, ...params]);

    await recusa(() => upd("aviso_versao = '2030-01-01-privacidade'"), /só o encerramento muda/, "outra coluna");
    await recusa(() => upd("autorizada_em = now() - interval '1 day'"), /só o encerramento muda/, "autorizada_em");
    await recusa(() => upd("encerrada_em = now()"), /exige o motivo/, "motivo nulo");
    await recusa(() => upd("motivo_encerramento = 'OUTRO'"), /desconhecido/, "motivo desconhecido");
    await recusa(() => upd("motivo_encerramento = 'FAMILIA', encerrada_por_pessoa_id = $2::uuid", [s.pessoaId]), /numa festa, pela pessoa/, "FAMILIA sem festa");
    await recusa(() => upd("motivo_encerramento = 'FAMILIA', encerrada_por_pessoa_id = $2::uuid, encerrada_na_festa_id = $3::uuid, encerrada_por_usuario_id = $4::uuid",
      [s.pessoaId, f.festaId, f.ctx.usuarioId]), /numa festa, pela pessoa/, "FAMILIA com usuário");
    await recusa(() => upd("motivo_encerramento = 'EQUIPE_A_PEDIDO', encerrada_por_usuario_id = $2::uuid, encerrada_na_festa_id = $3::uuid", [f.ctx.usuarioId, f.festaId]),
      /exige só o usuário/, "festa num motivo que não é FAMILIA");
    await recusa(() => upd("motivo_encerramento = 'EQUIPE_A_PEDIDO', encerrada_por_pessoa_id = $2::uuid", [s.pessoaId]), /exige só o usuário/, "EQUIPE sem usuário");
    await recusa(() => upd("motivo_encerramento = 'VINCULO_ROMPIDO', encerrada_na_festa_id = $2::uuid", [f.festaId]), /não tem autor/, "festa no técnico");
    await isolado(async () => {
      await alterar("ALTER TABLE public.aniversariantes DISABLE TRIGGER USER");
      await a.query("UPDATE aniversariantes SET data_nascimento = NULL WHERE id = $1::uuid", [f.anivId]);
      await recusa(() => upd("motivo_encerramento = 'DATA_APAGADA', encerrada_na_festa_id = $2::uuid", [f.festaId]), /não tem autor/, "festa no DATA_APAGADA com a data apagada");
    });
    await recusa(() => upd("motivo_encerramento = 'DATA_APAGADA'"), /não foi apagada/, "DATA_APAGADA com data");
    await recusa(() => upd("motivo_encerramento = 'VINCULO_ROMPIDO'"), /continua íntegro/, "VINCULO_ROMPIDO com tudo válido");

    // Usuário de outra empresa; membership revogada; usuário inativo.
    const estranha = await cenario(a, 0);
    await recusa(() => upd("motivo_encerramento = 'EQUIPE_A_PEDIDO', encerrada_por_usuario_id = $2::uuid", [estranha.usuario]), /sem vínculo ativo/, "usuário de outra empresa");
    await isolado(async () => {
      await alterar("ALTER TABLE public.memberships DISABLE TRIGGER USER");
      await a.query("UPDATE memberships SET status = 'REVOGADA', revogado_em = clock_timestamp() WHERE id = $1::uuid", [f.c.membership]);
      await recusa(() => upd("motivo_encerramento = 'EQUIPE_A_PEDIDO', encerrada_por_usuario_id = $2::uuid", [f.ctx.usuarioId]), /sem vínculo ativo/, "membership revogada");
    });
    await isolado(async () => {
      await alterar("ALTER TABLE public.usuarios_administrativos DISABLE TRIGGER USER");
      await a.query("UPDATE usuarios_administrativos SET ativo = false WHERE id = $1::uuid", [f.ctx.usuarioId]);
      await recusa(() => upd("motivo_encerramento = 'EQUIPE_A_PEDIDO', encerrada_por_usuario_id = $2::uuid", [f.ctx.usuarioId]), /sem vínculo ativo/, "usuário inativo");
    });

    // FAMILIA vinda de festa do titular que exibe outra criança: recusada.
    const irmao = await festa(70, { c: f.c, cliente: { clienteId: f.clienteId, cpf: f.cpf }, nome: "Bruno Sintético" });
    const sIrmao = await entrar(irmao);
    await recusa(() => upd("motivo_encerramento = 'FAMILIA', encerrada_por_pessoa_id = $2::uuid, encerrada_na_festa_id = $3::uuid", [sIrmao.pessoaId, irmao.festaId]),
      /exibe outra criança/, "festa do titular com outra criança");
    await recusa(() => upd("motivo_encerramento = 'FAMILIA', encerrada_por_pessoa_id = $2::uuid, encerrada_na_festa_id = $3::uuid", [sIrmao.pessoaId, f.festaId]),
      /só o contratante ativo da festa desliga/, "pessoa de outra festa");

    // FAMILIA: festa invalidada, de outra empresa, com a área fechada ou de outro grupo de cadastro — cada prova com a sua mensagem.
    const familia = (pessoa: string, festaId: string) =>
      upd("motivo_encerramento = 'FAMILIA', encerrada_por_pessoa_id = $2::uuid, encerrada_na_festa_id = $3::uuid", [pessoa, festaId]);
    await isolado(async () => {
      await soGatilhos160("festas");
      await a.query("UPDATE festas SET invalidada_em = clock_timestamp(), invalidada_por = $2::uuid, motivo_invalidacao = 'teste 160' WHERE id = $1::uuid", [irmao.festaId, f.ctx.usuarioId]);
      await recusa(() => familia(sIrmao.pessoaId, irmao.festaId), /festa do desligamento inválida ou de outra empresa/, "festa invalidada");
    });
    const deFora = await festa(45, { c: estranha });
    const sFora = await entrar(deFora);
    await recusa(() => familia(sFora.pessoaId, deFora.festaId), /festa do desligamento inválida ou de outra empresa/, "festa de outra empresa");
    await isolado(async () => {
      await soGatilhos160("fechamentos");
      await a.query("UPDATE fechamentos SET data_evento = $2::date WHERE id = $1::uuid", [irmao.fechamentoId, dia(-40)]);
      await recusa(() => familia(sIrmao.pessoaId, irmao.festaId), /área da festa do desligamento está fechada/, "área do desligamento fechada");
    });
    const outroGrupo = await festa(50, { c: f.c });
    const sOutro = await entrar(outroGrupo);
    await recusa(() => familia(sOutro.pessoaId, outroGrupo.festaId), /de outro grupo de cadastro/, "festa de outro grupo");

    // Válido (EQUIPE): encerrada_em enviado é substituído pelo relógio do banco; depois, nada mais muda.
    await upd("motivo_encerramento = 'EQUIPE_A_PEDIDO', encerrada_por_usuario_id = $2::uuid, encerrada_em = '2000-01-01T00:00:00Z'", [f.ctx.usuarioId]);
    const e = await estado(idAut);
    assert.equal(e.motivo, "EQUIPE_A_PEDIDO");
    assert.ok(e.em && e.em.getTime() >= e.autorizada.getTime(), "encerrada_em do banco, depois da autorização");
    await recusa(() => upd("motivo_encerramento = 'FAMILIA', encerrada_por_pessoa_id = $2::uuid, encerrada_na_festa_id = $3::uuid, encerrada_por_usuario_id = NULL", [s.pessoaId, f.festaId]),
      /encerrada não muda/, "segunda alteração");
    // Encerrada nunca volta: nova adesão é linha nova.
    const nova = await inserir(f, s);
    assert.notEqual(nova, idAut);
  });
});

test("160: encerramento técnico — um gatilho por tabela; repor a data não religa; criança inativada não encerra", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 160");
  await emTx(async () => {
    const f = await festa(40);
    const s = await entrar(f);
    const irmaoId = await id(a, "INSERT INTO aniversariantes (cliente_id, nome, data_nascimento) VALUES ($1::uuid, 'Bruno Sintético', $2::date) RETURNING id", [f.clienteId, NASCIMENTO]);
    const outroCliente = await novoCliente(f.ctx.empresaId);
    const caso = async (rotulo: string, tabela: string, sql: string, params: unknown[], esperado: string | null) => isolado(async () => {
      const idAut = await inserir(f, s);
      await soGatilhos160(tabela);
      await a.query(sql, params);
      const e = await estado(idAut);
      assert.equal(e.motivo, esperado, rotulo);
      if (esperado) {
        assert.equal(e.aberta, false, rotulo);
        assert.deepEqual([e.pessoa, e.usuario, e.festa], [null, null, null], `${rotulo}: técnico sem autor`);
      }
    });
    await caso("fechamento: outra criança", "fechamentos", "UPDATE fechamentos SET aniversariante_id = $2::uuid WHERE id = $1::uuid", [f.fechamentoId, irmaoId], "VINCULO_ROMPIDO");
    await caso("fechamento: outro cliente", "fechamentos", "UPDATE fechamentos SET cliente_id = $2::uuid WHERE id = $1::uuid", [f.fechamentoId, outroCliente], "VINCULO_ROMPIDO");
    await caso("contrato cancelado", "contratos", "UPDATE contratos SET status = 'CANCELADO', cancelado_em = now() WHERE id = $1::uuid", [f.contratoId], "VINCULO_ROMPIDO");
    await caso("festa invalidada", "festas", "UPDATE festas SET invalidada_em = clock_timestamp(), invalidada_por = $2::uuid, motivo_invalidacao = 'teste 160' WHERE id = $1::uuid", [f.festaId, f.ctx.usuarioId], "VINCULO_ROMPIDO");
    await caso("criança muda de cadastro", "aniversariantes", "UPDATE aniversariantes SET cliente_id = $2::uuid WHERE id = $1::uuid", [f.anivId, outroCliente], "VINCULO_ROMPIDO");
    await caso("data apagada", "aniversariantes", "UPDATE aniversariantes SET data_nascimento = NULL WHERE id = $1::uuid", [f.anivId], "DATA_APAGADA");
    await caso("criança inativada não encerra", "aniversariantes", "UPDATE aniversariantes SET ativo = false, desativado_em = now() WHERE id = $1::uuid", [f.anivId], null);
    await caso("mudança irrelevante no fechamento não encerra", "fechamentos", "UPDATE fechamentos SET convidados = convidados + 1, convidados_faturados = convidados_faturados + 1 WHERE id = $1::uuid", [f.fechamentoId], null);

    // Repor a data não religa.
    await isolado(async () => {
      const idAut = await inserir(f, s);
      await soGatilhos160("aniversariantes");
      await a.query("UPDATE aniversariantes SET data_nascimento = NULL WHERE id = $1::uuid", [f.anivId]);
      await a.query("UPDATE aniversariantes SET data_nascimento = $2::date WHERE id = $1::uuid", [f.anivId, NASCIMENTO]);
      assert.equal((await estado(idAut)).motivo, "DATA_APAGADA");
      assert.equal(await abertaDe(f), undefined, "nenhuma aberta depois de repor a data");
    });
    // Versão vigente com outra criança; e sem id.
    for (const [rotulo, troca] of [["versão vigente com outra criança", comCrianca(irmaoId)], ["versão vigente sem id", comCrianca(null)]] as const) {
      await isolado(async () => {
        const idAut = await inserir(f, s);
        const nova = await novaVersao(f, troca);
        await soGatilhos160("contrato_fluxos");
        await a.query("UPDATE contrato_fluxos SET versao_vigente_id = $2::uuid WHERE contrato_id = $1::uuid", [f.contratoId, nova]);
        assert.equal((await estado(idAut)).motivo, "VINCULO_ROMPIDO", rotulo);
      });
    }
    // DELETE do fluxo encerra; recriar o fluxo não religa.
    await isolado(async () => {
      const idAut = await inserir(f, s);
      await soGatilhos160("contrato_fluxos");
      const fluxo = (await a.query("SELECT * FROM contrato_fluxos WHERE contrato_id = $1::uuid", [f.contratoId])).rows[0];
      await a.query("DELETE FROM contrato_fluxos WHERE contrato_id = $1::uuid", [f.contratoId]);
      assert.equal((await estado(idAut)).motivo, "VINCULO_ROMPIDO", "DELETE do fluxo");
      await a.query("INSERT INTO contrato_fluxos SELECT (jsonb_populate_record(NULL::contrato_fluxos, $1::jsonb)).*", [JSON.stringify(fluxo)]);
      assert.equal((await estado(idAut)).motivo, "VINCULO_ROMPIDO", "recriar não religa");
    });
  });
});

test("160: elo de mescla — A → B → C mantém; elo separado e troca de cadastro no mesmo grupo encerram; ciclo dá NULL", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 160");
  await emTx(async () => {
    const f = await festa(40);
    const s = await entrar(f);
    const B = await novoCliente(f.ctx.empresaId, cpfValido(), "Maria Contratante Silva");
    const C = await novoCliente(f.ctx.empresaId, cpfValido(), "Maria Contratante Silva");
    const K = await novoCliente(f.ctx.empresaId, cpfValido(), "Maria Contratante Silva");
    const mesclar = (de: string, para: string) => a.query("UPDATE clientes SET status = 'MESCLADO', cliente_principal_id = $2::uuid, mesclado_em = now() WHERE id = $1::uuid", [de, para]);
    const separar = (de: string) => a.query("UPDATE clientes SET status = 'ATIVO', cliente_principal_id = NULL, mesclado_em = NULL WHERE id = $1::uuid", [de]);
    const principal = async (cl: string) => (await a.query<{ p: string | null }>("SELECT public.kidmais160_principal_final($1::uuid, $2::uuid)::text AS p", [f.ctx.empresaId, cl])).rows[0].p;

    await isolado(async () => {
      await soGatilhos160("clientes");
      const idAut = await inserir(f, s);
      await mesclar(f.clienteId, B);
      assert.equal((await estado(idAut)).aberta, true, "A → B: os dois lados chegam a B");
      await mesclar(B, C);
      assert.equal((await estado(idAut)).aberta, true, "A → B → C mantém");
      assert.equal(await principal(f.clienteId), C);
    });
    // Criança no cadastro K (mesclado em A) na hora da adesão; separar K encerra (os lados se separam).
    await isolado(async () => {
      await soGatilhos160("clientes");
      await soGatilhos160("aniversariantes");
      await mesclar(K, f.clienteId);
      await a.query("UPDATE aniversariantes SET cliente_id = $2::uuid WHERE id = $1::uuid", [f.anivId, K]);
      const idAut = await inserir(f, s, { aniversariante_cliente_id: K });
      assert.equal((await estado(idAut)).aberta, true, "cadastros diferentes do mesmo grupo");
      await separar(K);
      assert.equal((await estado(idAut)).motivo, "VINCULO_ROMPIDO", "elo separado");
    });
    // Troca do cadastro da criança dentro do mesmo grupo (r3 P2): encerra mesmo com o principal igual.
    await isolado(async () => {
      await soGatilhos160("clientes");
      await soGatilhos160("aniversariantes");
      await mesclar(K, f.clienteId);
      const idAut = await inserir(f, s);
      await a.query("UPDATE aniversariantes SET cliente_id = $2::uuid WHERE id = $1::uuid", [f.anivId, K]);
      assert.equal((await estado(idAut)).motivo, "VINCULO_ROMPIDO", "troca de cadastro no mesmo grupo");
    });
    // Ciclo e outro tenant: a função devolve NULL; um ciclo no elo encerra.
    await isolado(async () => {
      await alterar("ALTER TABLE public.clientes DISABLE TRIGGER USER");
      await alterar("ALTER TABLE public.clientes ENABLE TRIGGER kidmais160_clientes_trg");
      await alterar("ALTER TABLE public.clientes DROP CONSTRAINT clientes_mesclagem_consistencia");
      const idAut = await inserir(f, s);
      await mesclar(B, f.clienteId);
      await mesclar(f.clienteId, B);
      assert.equal(await principal(f.clienteId), null, "ciclo");
      assert.equal((await estado(idAut)).motivo, "VINCULO_ROMPIDO", "ciclo encerra");
    });
    const estranho = await novoCliente((await cenario(a, 0)).empresa);
    assert.equal(await principal(estranho), null, "outro tenant");
  });
});

test("160: servidor — autorizar, recusas, Aviso atualizado, evento sem id; desligar; painel; segundo responsável; sem a 160", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 160");
  await emTx(async () => {
    const f = await festa(40);
    const s = await entrar(f);

    // Leitura antes: oferta de autorizar.
    const antes = await acoes().lerAcoesDaFamilia(executor(a), s);
    assert.equal(antes.lembrete?.aniversarianteId, f.anivId);
    assert.equal(antes.lembrete?.primeiroNome, "Ana");
    assert.equal(antes.lembrete?.autorizacao, null);
    assert.equal(antes.lembrete?.avisoVersao, AVISO());
    assert.equal(antes.lembrete?.areaAteDia, dia(70));

    // Rota real (agirComSessao), antes de qualquer evento do lembrete: sem a 160 (down na transação, tabela vazia) o
    // lembrete é INDISPONIVEL, a leitura não traz o bloco e as ações antigas seguem; com a 160, a mesma rota funciona.
    const rota = (sx: Sessao, acao: Parameters<ReturnType<typeof acoes>["agirComSessao"]>[5]) =>
      acoes().agirComSessao(executor(a), f.codigo, sx.token, sx, f.festaId, acao, { pepper: pepper(), hoje: HOJE });
    await isolado(async () => {
      await a.query(CONFIRMA + semTransacao(DOWN));
      assert.equal(await rota(s, { acao: "AUTORIZAR_LEMBRETE", aniversariante: f.anivId, avisoVersao: AVISO() }), "INDISPONIVEL");
      assert.equal(await rota(s, { acao: "DESLIGAR_LEMBRETE", autorizacao: randomUUID() }), "INDISPONIVEL");
      const leitura = await acoes().lerAcoesDaFamilia(executor(a), s);
      assert.deepEqual([leitura.disponivel, leitura.lembrete], [true, null], "sem a 160, a festa abre sem o bloco");
      assert.equal(typeof await rota(s, { acao: "LINK_SEGUNDO" }), "object", "ações antigas seguem sem a 160");
    });
    await isolado(async () => {
      assert.deepEqual(await rota(s, { acao: "AUTORIZAR_LEMBRETE", aniversariante: f.anivId, avisoVersao: AVISO() }), { ok: true, acao: "AUTORIZAR_LEMBRETE" });
      assert.deepEqual(await rota(s, { acao: "AUTORIZAR_LEMBRETE", aniversariante: f.anivId, avisoVersao: AVISO() }), { ok: false, motivo: "LEMBRETE_JA_AUTORIZADO" });
    });

    // Aviso: versão antiga e inexistente → AVISO_ATUALIZADO, nada gravado.
    assert.deepEqual(await autorizar(s, f, "2026-12-11-privacidade"), { ok: false, motivo: "AVISO_ATUALIZADO" });
    assert.deepEqual(await autorizar(s, f, "2099-01-01-inexistente"), { ok: false, motivo: "AVISO_ATUALIZADO" });
    assert.deepEqual(await agir(s, { acao: "AUTORIZAR_LEMBRETE", aniversariante: randomUUID(), avisoVersao: AVISO() }), { ok: false, motivo: "CRIANCA_DIFERENTE" });
    assert.equal(await abertaDe(f), undefined);

    assert.deepEqual(await autorizar(s, f), { ok: true, acao: "AUTORIZAR_LEMBRETE" });
    const idAut = await abertaDe(f);
    assert.ok(idAut);
    assert.equal((await estado(idAut)).aviso, AVISO(), "grava a versão conferida");
    assert.deepEqual(await autorizar(s, f), { ok: false, motivo: "LEMBRETE_JA_AUTORIZADO" }, "a unicidade vira recusa, a transação segue");
    const ev = await eventos(f.festaId, "LEMBRETE_AUTORIZADO");
    assert.equal(ev.length, 1);
    assert.equal(ev[0].autor_pessoa_id, s.pessoaId);
    assert.equal(ev[0].motivo, null);
    assert.ok(!JSON.stringify(ev[0]).includes(idAut), "o evento não guarda o id da autorização");
    assert.ok(!JSON.stringify(ev[0]).includes(f.anivId), "nem a criança");

    const depois = await acoes().lerAcoesDaFamilia(executor(a), s);
    assert.equal(depois.lembrete?.autorizacao?.id, idAut);

    // Painel: a ficha lista; pedido para parar.
    const ficha = await painel().lerLembretesDoCliente(executor(a), f.ctx.empresaId, f.clienteId);
    assert.deepEqual(ficha?.lembretes.map((l) => [l.id, l.crianca, l.motivo]), [[idAut, "Ana", null]]);
    const estranha = await festa(60);
    assert.equal(await painel().lerLembretesDoCliente(executor(a), estranha.ctx.empresaId, f.clienteId), null, "cliente de outra empresa: 404");
    // Criança transferida para cliente de outra empresa: a 160 encerra por vínculo e a ficha não lê o nome de lá.
    await isolado(async () => {
      await soGatilhos160("aniversariantes");
      await a.query("UPDATE aniversariantes SET cliente_id = $2::uuid, nome = 'Zeca Transferido' WHERE id = $1::uuid", [f.anivId, estranha.clienteId]);
      const ficha2 = await painel().lerLembretesDoCliente(executor(a), f.ctx.empresaId, f.clienteId);
      assert.deepEqual(ficha2?.lembretes.map((l) => [l.id, l.crianca, l.motivo]), [[idAut, "Criança", "VINCULO_ROMPIDO"]]);
    });
    // Muitas: as abertas aparecem todas; o histórico de encerradas fica nas 50 mais recentes.
    await isolado(async () => {
      await alterar(`ALTER TABLE public.${T} DISABLE TRIGGER USER`);
      await a.query(`WITH criancas AS (
          INSERT INTO aniversariantes (cliente_id, nome, data_nascimento)
          SELECT $2::uuid, 'Criança ' || g, $3::date FROM generate_series(1, 115) g RETURNING id, nome)
        INSERT INTO ${T} SELECT (jsonb_populate_record(NULL::${T}, to_jsonb(l) || jsonb_build_object(
            'id', gen_random_uuid(), 'aniversariante_id', c.id,
            'encerrada_em', CASE WHEN split_part(c.nome, ' ', 2)::int > 60 THEN l.autorizada_em + split_part(c.nome, ' ', 2)::int * interval '1 millisecond' END,
            'motivo_encerramento', CASE WHEN split_part(c.nome, ' ', 2)::int > 60 THEN 'VINCULO_ROMPIDO' END))).*
          FROM ${T} l, criancas c WHERE l.id = $1::uuid`, [idAut, f.clienteId, NASCIMENTO]);
      await alterar(`ALTER TABLE public.${T} ENABLE TRIGGER USER`);
      const muitas = (await painel().lerLembretesDoCliente(executor(a), f.ctx.empresaId, f.clienteId))!.lembretes;
      assert.equal(muitas.filter((l) => l.motivo === null).length, 61, "todas as abertas (60 + a original)");
      assert.equal(muitas.filter((l) => l.motivo !== null).length, 50, "histórico limitado a 50 encerradas");
      assert.ok(muitas.findIndex((l) => l.motivo !== null) === 61, "abertas primeiro");
    });

    // Astra r3: cadeia de 65 vínculos até o principal (sem teto, como kidmais160_principal_final). A ficha da ponta vê a
    // autorização do principal (subida) e, com a autorização movida para a ponta, a ficha do principal a vê (descida).
    await isolado(async () => {
      const cadeia: string[] = [];
      for (let i = 0; i < 65; i++) cadeia.push(await novoCliente(f.ctx.empresaId));
      for (let i = 0; i < 65; i++) {
        await a.query("UPDATE clientes SET status = 'MESCLADO', cliente_principal_id = $2::uuid, mesclado_em = now() WHERE id = $1::uuid",
          [cadeia[i], i === 64 ? f.clienteId : cadeia[i + 1]]);
      }
      const daPonta = await painel().lerLembretesDoCliente(executor(a), f.ctx.empresaId, cadeia[0]);
      assert.deepEqual(daPonta?.lembretes.map((l) => [l.id, l.motivo]), [[idAut, null]], "a 65 vínculos: subida até o principal");
      assert.equal((await a.query<{ p: string }>("SELECT public.kidmais160_principal_final($1::uuid, $2::uuid)::text AS p", [f.ctx.empresaId, cadeia[0]])).rows[0].p, f.clienteId);
      await alterar(`ALTER TABLE public.${T} DISABLE TRIGGER USER`);
      await a.query(`UPDATE ${T} SET cliente_id = $2::uuid, aniversariante_cliente_id = $2::uuid WHERE id = $1::uuid`, [idAut, cadeia[0]]);
      await alterar(`ALTER TABLE public.${T} ENABLE TRIGGER USER`);
      const doPrincipal = await painel().lerLembretesDoCliente(executor(a), f.ctx.empresaId, f.clienteId);
      assert.deepEqual(doPrincipal?.lembretes.map((l) => [l.id, l.motivo]), [[idAut, null]], "descida até a ponta da cadeia");
    });

    // Desligar: autorização de outro grupo é "ausente"; a certa desliga com evento.
    assert.deepEqual(await agir(s, { acao: "DESLIGAR_LEMBRETE", autorizacao: randomUUID() }), { ok: false, motivo: "LEMBRETE_AUSENTE" });
    await isolado(async () => {
      assert.deepEqual(await agir(s, { acao: "DESLIGAR_LEMBRETE", autorizacao: idAut }), { ok: true, acao: "DESLIGAR_LEMBRETE" });
      const e = await estado(idAut);
      assert.deepEqual([e.motivo, e.pessoa, e.festa, e.usuario], ["FAMILIA", s.pessoaId, f.festaId, null]);
      assert.equal((await eventos(f.festaId, "LEMBRETE_DESLIGADO")).length, 1);
      assert.deepEqual(await agir(s, { acao: "DESLIGAR_LEMBRETE", autorizacao: idAut }), { ok: false, motivo: "LEMBRETE_AUSENTE" }, "já desligada");
      const historico = await painel().lerLembretesDoCliente(executor(a), f.ctx.empresaId, f.clienteId);
      assert.equal(historico?.lembretes[0].motivo, "FAMILIA");
      // Pode autorizar de novo: linha nova.
      assert.deepEqual(await autorizar(s, f), { ok: true, acao: "AUTORIZAR_LEMBRETE" });
      assert.notEqual(await abertaDe(f), idAut);
    });
    // Pedido registrado pela equipe (G-4 fica na rota; aqui o serviço, com auditoria na mesma transação).
    await isolado(async () => {
      const ctx = { usuarioId: f.ctx.usuarioId, origem: "CRM_INTERNO" as const };
      assert.equal(await painel().registrarPedidoParar(executor(a), f.ctx.empresaId, f.clienteId, idAut, ctx), "OK");
      assert.equal((await estado(idAut)).motivo, "EQUIPE_A_PEDIDO");
      assert.equal(await painel().registrarPedidoParar(executor(a), f.ctx.empresaId, f.clienteId, idAut, ctx), "JA_ENCERRADO");
      assert.equal(await painel().registrarPedidoParar(executor(a), f.ctx.empresaId, estranha.clienteId, idAut, ctx), "NAO_ENCONTRADO");
      const aud = (await a.query("SELECT count(*)::int AS n FROM auditoria WHERE entidade_id = $1::uuid AND acao = 'LEMBRETE_ANIVERSARIO_PEDIDO_PARAR'", [idAut])).rows[0].n;
      assert.equal(aud, 1, "auditoria na mesma transação");
    });
    // Falha do evento ou da auditoria desfaz a mutação (sobe o erro; nada fica depois do ROLLBACK da rota).
    await isolado(async () => {
      await alterar("ALTER TABLE area_familia_eventos DROP CONSTRAINT area_familia_eventos_tipo_check, ADD CONSTRAINT area_familia_eventos_tipo_check CHECK (tipo <> 'LEMBRETE_DESLIGADO')");
      await a.query("SAVEPOINT rota");
      await assert.rejects(agir(s, { acao: "DESLIGAR_LEMBRETE", autorizacao: idAut }), /area_familia_eventos_tipo_check/);
      await a.query("ROLLBACK TO SAVEPOINT rota");
      assert.equal((await estado(idAut)).aberta, true, "o desligamento não ficou sem o evento");
    });
    await isolado(async () => {
      await a.query(`CREATE FUNCTION pg_temp.falha_auditoria() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'auditoria fora'; END $f$`);
      await a.query("CREATE TRIGGER falha_auditoria BEFORE INSERT ON auditoria FOR EACH ROW EXECUTE FUNCTION pg_temp.falha_auditoria()");
      await a.query("SAVEPOINT rota");
      await assert.rejects(painel().registrarPedidoParar(executor(a), f.ctx.empresaId, f.clienteId, idAut, { usuarioId: f.ctx.usuarioId, origem: "CRM_INTERNO" }), /auditoria fora/);
      await a.query("ROLLBACK TO SAVEPOINT rota");
      assert.equal((await estado(idAut)).aberta, true, "o pedido não ficou sem a auditoria");
    });

    // Segundo responsável: sem bloco e sem ação.
    const cpf2 = cpfValido();
    await admin().cadastrarSegundo(executor(a), f.ctx, f.festaId, { nome: "João Segundo", whatsapp: "(21) 98888-7777", documento: cpf2 }, pepper());
    const segundo = await entrar(f, "SEGUNDO_RESPONSAVEL", cpf2);
    assert.equal((await acoes().lerAcoesDaFamilia(executor(a), segundo)).lembrete, null);
    assert.deepEqual(await autorizar(segundo, f), { ok: false, motivo: "SO_CONTRATANTE" });
    assert.deepEqual(await agir(segundo, { acao: "DESLIGAR_LEMBRETE", autorizacao: idAut }), { ok: false, motivo: "SO_CONTRATANTE" });

  });
});

test("160: recusas do servidor por estado — sem data, PJ, criança diferente; leitura sem oferta", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 160");
  await emTx(async () => {
    const semData = await festa(40, { nascimento: null });
    const s1 = await entrar(semData);
    assert.equal((await acoes().lerAcoesDaFamilia(executor(a), s1)).lembrete, null, "sem data e sem autorização: sem bloco");
    assert.deepEqual(await autorizar(s1, semData), { ok: false, motivo: "SEM_DATA_NASCIMENTO" });

    const f = await festa(50, { c: semData.c });
    const s = await entrar(f);
    await isolado(async () => {
      await soGatilhos160("clientes");
      await a.query(`UPDATE clientes SET tipo_pessoa = 'PJ', cpf = NULL, cnpj = '11222333000181', razao_social = nome_completo WHERE id = $1::uuid`, [f.clienteId]);
      assert.equal((await acoes().lerAcoesDaFamilia(executor(a), s)).lembrete, null, "PJ: sem bloco");
      assert.deepEqual(await autorizar(s, f), { ok: false, motivo: "NAO_DISPONIVEL_PJ" });
    });
    // PF que autorizou e depois virou PJ: o bloco continua (a escolha aberta), a família desliga; autorizar de novo, não.
    await isolado(async () => {
      assert.deepEqual(await autorizar(s, f), { ok: true, acao: "AUTORIZAR_LEMBRETE" });
      const idAut = (await abertaDe(f))!;
      await soGatilhos160("clientes");
      await a.query(`UPDATE clientes SET tipo_pessoa = 'PJ', cpf = NULL, cnpj = '11222333000181', razao_social = nome_completo WHERE id = $1::uuid`, [f.clienteId]);
      const lida = (await acoes().lerAcoesDaFamilia(executor(a), s)).lembrete;
      assert.equal(lida?.autorizacao?.id, idAut, "PJ com autorização aberta: o bloco mostra a escolha");
      assert.deepEqual(await agir(s, { acao: "DESLIGAR_LEMBRETE", autorizacao: idAut }), { ok: true, acao: "DESLIGAR_LEMBRETE" });
      assert.equal((await acoes().lerAcoesDaFamilia(executor(a), s)).lembrete, null, "desligada: o bloco some");
      assert.deepEqual(await autorizar(s, f), { ok: false, motivo: "NAO_DISPONIVEL_PJ" });
    });
    await isolado(async () => {
      const gemea = await id(a, "INSERT INTO aniversariantes (cliente_id, nome, data_nascimento) VALUES ($1::uuid, 'Ana Maria Sintética', $2::date) RETURNING id", [f.clienteId, NASCIMENTO]);
      await soGatilhos160("fechamentos");
      await a.query("UPDATE fechamentos SET aniversariante_id = $2::uuid WHERE id = $1::uuid", [f.fechamentoId, gemea]);
      assert.equal((await acoes().lerAcoesDaFamilia(executor(a), s)).lembrete, null, "contrato exibe outra criança: sem bloco");
      assert.deepEqual(await agir(s, { acao: "AUTORIZAR_LEMBRETE", aniversariante: gemea, avisoVersao: AVISO() }), { ok: false, motivo: "CRIANCA_DIFERENTE" });
    });
  });
});

test("160: mescla — autorização em A, A → B, área de A fechada: desligar na festa aberta de B; revogação na ficha canônica", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 160");
  await emTx(async () => {
    const fA = await festa(40);
    const sA = await entrar(fA);
    assert.deepEqual(await autorizar(sA, fA), { ok: true, acao: "AUTORIZAR_LEMBRETE" });
    const idAut = (await abertaDe(fA))!;
    // A mesclada em B; B tem festa aberta com a mesma criança (o cadastro da criança continua em A).
    const cpfB = cpfValido();
    const B = await novoCliente(fA.ctx.empresaId, cpfB);
    await soGatilhos160("clientes");
    await a.query("UPDATE clientes SET status = 'MESCLADO', cliente_principal_id = $2::uuid, mesclado_em = now() WHERE id = $1::uuid", [fA.clienteId, B]);
    await alterar("ALTER TABLE public.clientes ENABLE TRIGGER USER");
    assert.equal((await estado(idAut)).aberta, true, "a mescla mantém (mesmo principal)");
    const fB = await festa(60, { c: fA.c, cliente: { clienteId: B, cpf: cpfB }, aniv: fA.anivId });
    await soGatilhos160("fechamentos");
    await a.query("UPDATE fechamentos SET data_evento = $2::date WHERE id = $1::uuid", [fA.fechamentoId, dia(-40)]);
    await alterar("ALTER TABLE public.fechamentos ENABLE TRIGGER USER");
    const sB = await entrar(fB);
    const lida = await acoes().lerAcoesDaFamilia(executor(a), sB);
    assert.equal(lida.lembrete?.autorizacao?.id, idAut, "B vê a autorização dada em A");
    // A ficha canônica (B) lista a autorização de A.
    assert.deepEqual((await painel().lerLembretesDoCliente(executor(a), fA.ctx.empresaId, B))?.lembretes.map((l) => l.id), [idAut]);
    await isolado(async () => {
      assert.deepEqual(await agir(sB, { acao: "DESLIGAR_LEMBRETE", autorizacao: idAut }), { ok: true, acao: "DESLIGAR_LEMBRETE" });
      const e = await estado(idAut);
      assert.deepEqual([e.motivo, e.festa], ["FAMILIA", fB.festaId]);
    });
    assert.equal(await painel().registrarPedidoParar(executor(a), fA.ctx.empresaId, B, idAut, { usuarioId: fA.ctx.usuarioId, origem: "CRM_INTERNO" }), "OK", "revogação na ficha canônica");
  });
});

test("160: eliminação pelos dois vínculos — RESTRICT segura o cadastro; mescla desfeita apaga só a prova de B; anonimização apaga", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 160");
  await emTx(async () => {
    const f = await festa(40);
    const s = await entrar(f);
    const idAut = await inserir(f, s);
    // A FK RESTRICT impede apagar a criança (e o cliente) antes da prova.
    await isolado(async () => {
      await alterar("ALTER TABLE public.fechamentos DROP CONSTRAINT fechamentos_aniversariante_fk");
      await alterar("ALTER TABLE public.fechamento_revisoes DROP CONSTRAINT fr_aniversariante_id_fk");
      await recusa(() => a.query("DELETE FROM aniversariantes WHERE id = $1::uuid", [f.anivId]), /kidmais160_autorizacoes_aniversariante_fk/, "criança antes da prova", "23001");
    });
    // Seleção do procedimento (CALENDARIO, seção 2, item 8): empresa + cliente_id ou aniversariante_cliente_id dos cadastros
    // do grupo, ou a criança objeto da medida.
    const SELECAO = `DELETE FROM ${T} WHERE empresa_id = $1::uuid AND (cliente_id = ANY ($2::uuid[]) OR aniversariante_cliente_id = ANY ($2::uuid[]) OR aniversariante_id = ANY ($3::uuid[])) RETURNING id::text`;

    // Mescla desfeita: a criança X de B foi mesclada em A e a autorização dada numa festa de A. Eliminar B apaga essa
    // prova (pelo vínculo do cadastro da criança) e preserva as outras provas de A.
    await isolado(async () => {
      const cpfB = cpfValido();
      const B = await novoCliente(f.ctx.empresaId, cpfB);
      await soGatilhos160("clientes");
      await soGatilhos160("aniversariantes");
      await a.query("UPDATE clientes SET status = 'MESCLADO', cliente_principal_id = $2::uuid, mesclado_em = now() WHERE id = $1::uuid", [B, f.clienteId]);
      const X = await id(a, "INSERT INTO aniversariantes (cliente_id, nome, data_nascimento) VALUES ($1::uuid, 'Xis Sintético', $2::date) RETURNING id", [B, NASCIMENTO]);
      await alterar("ALTER TABLE public.clientes ENABLE TRIGGER USER");
      await alterar("ALTER TABLE public.aniversariantes ENABLE TRIGGER USER");
      const fX = await festa(70, { c: f.c, cliente: { clienteId: f.clienteId, cpf: f.cpf }, aniv: X });
      const sX = await entrar(fX);
      const provaX = await inserir(fX, sX, { aniversariante_cliente_id: B });
      // Desfaz a mescla (a prova de X encerra: os lados se separam); elimina B.
      await soGatilhos160("clientes");
      await a.query("UPDATE clientes SET status = 'ATIVO', cliente_principal_id = NULL, mesclado_em = NULL WHERE id = $1::uuid", [B]);
      assert.equal((await estado(provaX)).motivo, "VINCULO_ROMPIDO");
      const apagadas = (await a.query<{ id: string }>(SELECAO, [f.ctx.empresaId, [B], [X]])).rows.map((r) => r.id);
      assert.deepEqual(apagadas, [provaX], "só a prova ligada a B");
      assert.ok(await estado(idAut), "a prova de A fica");
    });
    // Anonimização no lugar da exclusão (a FK não dispara): a mesma seleção apaga na transação da medida.
    await isolado(async () => {
      await a.query("SAVEPOINT medida");
      const apagadas = (await a.query<{ id: string }>(SELECAO, [f.ctx.empresaId, [f.clienteId], [f.anivId]])).rows.map((r) => r.id);
      assert.deepEqual(apagadas, [idAut]);
      await soGatilhos160("aniversariantes");
      await a.query("UPDATE aniversariantes SET nome = 'Anonimizado', data_nascimento = NULL WHERE id = $1::uuid", [f.anivId]);
      assert.equal((await a.query(`SELECT count(*)::int AS n FROM ${T} WHERE empresa_id = $1::uuid`, [f.ctx.empresaId])).rows[0].n, 0);
    });
  });
});

test("160: rollback recusado com autorização, com evento novo ou com o CHECK trocado", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 160");
  await emTx(async () => {
    const f = await festa(40);
    const s = await entrar(f);
    const down = CONFIRMA + semTransacao(DOWN);
    await isolado(async () => {
      await inserir(f, s);
      await recusa(() => a.query(down), /há autorizações de lembrete gravadas/, "tabela preenchida", "P0001");
    });
    await isolado(async () => {
      await a.query(`INSERT INTO area_familia_eventos (festa_id, empresa_id, pessoa_id, autor_pessoa_id, tipo) VALUES ($1::uuid, $2::uuid, $3::uuid, $3::uuid, 'LEMBRETE_AUTORIZADO')`,
        [f.festaId, f.ctx.empresaId, s.pessoaId]);
      await recusa(() => a.query(down), /há eventos do lembrete gravados/, "evento novo", "P0001");
    });
    await isolado(async () => {
      await alterar("ALTER TABLE area_familia_eventos DROP CONSTRAINT area_familia_eventos_tipo_check, ADD CONSTRAINT area_familia_eventos_tipo_check CHECK (tipo IS NOT NULL)");
      await recusa(() => a.query(down), /CHECK/i, "CHECK trocado", "P0001");
    });
  });
});

test("160: corridas com duas conexões — duas festas da mesma criança; família × painel; adesão × troca da criança", { skip: !opt(), timeout: 600_000 }, async (t) => {
  if (!pronto) return t.skip("modelo sem a 160");
  // Fixtures CONFIRMADAS (as duas conexões precisam vê-las); o runner recria o banco antes de cada suíte.
  await a.query("BEGIN");
  const restaurarPool = poolNaTransacao(a);
  const restaurarAmbiente = ambienteAssinatura();
  let f1: Festa, f2: Festa, s1: Sessao, s2: Sessao;
  try {
    f1 = await festa(40);
    f2 = await festa(60, { c: f1.c, cliente: { clienteId: f1.clienteId, cpf: f1.cpf }, aniv: f1.anivId });
    s1 = await entrar(f1);
    s2 = await entrar(f2);
    await a.query("COMMIT");
  } catch (e) { await a.query("ROLLBACK"); throw e; } finally { nativos.clear(); restaurarAmbiente(); restaurarPool(); }
  const sql = (s: Sessao, f: Festa) => [`INSERT INTO ${T} (empresa_id, cliente_id, aniversariante_id, aniversariante_cliente_id, festa_id, contrato_id, autorizada_por_pessoa_id, aviso_versao)
      VALUES ($1::uuid, $2::uuid, $3::uuid, $2::uuid, $4::uuid, $5::uuid, $6::uuid, $7)`, [f.ctx.empresaId, f.clienteId, f.anivId, f.festaId, f.contratoId, s.pessoaId, AVISO()]] as [string, string[]];

  // Duas festas da mesma criança ao mesmo tempo: a segunda espera e sai com 23505.
  await a.query("BEGIN");
  await b.query("BEGIN");
  try {
    await a.query(...sql(s1, f1));
    const segunda = b.query(...sql(s2, f2)).then(() => "ok", (e: { code?: string }) => e.code);
    await new Promise((r) => setTimeout(r, 300));
    await a.query("COMMIT");
    assert.equal(await segunda, "23505", "a segunda adesão concorrente recusa pela unicidade");
  } finally { await b.query("ROLLBACK").catch(() => undefined); await a.query("ROLLBACK").catch(() => undefined); }
  const idAut = (await a.query<{ id: string }>(`SELECT id::text FROM ${T} WHERE aniversariante_id = $1::uuid AND encerrada_em IS NULL`, [f1.anivId])).rows[0].id;

  // Família × painel: os dois encerram a mesma linha; o segundo espera o primeiro e recusa (encerrada não muda).
  await a.query("BEGIN");
  await b.query("BEGIN");
  try {
    await a.query(`UPDATE ${T} SET motivo_encerramento = 'FAMILIA', encerrada_por_pessoa_id = $2::uuid, encerrada_na_festa_id = $3::uuid, encerrada_em = now() WHERE id = $1::uuid`, [idAut, s1.pessoaId, f1.festaId]);
    const painelPede = b.query(`UPDATE ${T} SET motivo_encerramento = 'EQUIPE_A_PEDIDO', encerrada_por_usuario_id = $2::uuid, encerrada_em = now() WHERE id = $1::uuid AND encerrada_em IS NULL`, [idAut, f1.ctx.usuarioId])
      .then((r) => r.rowCount, (e: { code?: string }) => e.code);
    await new Promise((r) => setTimeout(r, 300));
    await a.query("COMMIT");
    assert.equal(await painelPede, 0, "o painel relê a linha já encerrada e não a muda (EvalPlanQual)");
    await b.query("COMMIT");
  } finally { await b.query("ROLLBACK").catch(() => undefined); await a.query("ROLLBACK").catch(() => undefined); }
  assert.equal((await a.query(`SELECT motivo_encerramento AS m FROM ${T} WHERE id = $1::uuid`, [idAut])).rows[0].m, "FAMILIA");

  // Astra r3: leitura da ficha pelo caminho do GET (transação de leitura, sessão conferida, tenant sem trava) não espera
  // quem segura empresa, usuário e membership (outra edição do buffet); escrita e FOR UPDATE ali dentro são recusados.
  const leitura = carregar<typeof import("../db/postgres.ts")>("lib/db/postgres.ts");
  const tenant = carregar<typeof import("../saas/provar-tenant.ts")>("lib/saas/provar-tenant.ts");
  const autenticacao = carregar<typeof import("../autenticacao/service.ts")>("lib/autenticacao/service.ts");
  await a.query("BEGIN");
  try {
    await a.query("SELECT id FROM empresas WHERE id = $1::uuid FOR UPDATE", [f1.c.empresa]);
    await a.query("SELECT id FROM usuarios_administrativos WHERE id = $1::uuid FOR UPDATE", [f1.c.usuario]);
    await a.query("SELECT id FROM memberships WHERE id = $1::uuid FOR UPDATE", [f1.c.membership]);
    await b.query("SET statement_timeout = '3s'");
    await b.query(leitura.INICIO_TRANSACAO_LEITURA);
    try {
      const sessao = await autenticacao.consultarSessao(f1.c.token, executor(b));
      const ficha = await tenant.executarNoTenantLeitura(executor(b), sessao, f1.c.empresa, (t, tn) => painel().lerLembretesDoCliente(t, tn.empresaComprovada, f1.clienteId));
      assert.deepEqual(ficha?.lembretes.map((l) => [l.id, l.motivo]), [[idAut, "FAMILIA"]], "a ficha lê sem esperar as travas do tenant");
      await assert.rejects(b.query("SELECT id FROM empresas WHERE id = $1::uuid FOR UPDATE", [f1.c.empresa]), (e: { code?: string }) => e.code === "25006");
    } finally { await b.query("ROLLBACK").catch(() => undefined); await b.query("RESET statement_timeout").catch(() => undefined); }
  } finally { await a.query("ROLLBACK").catch(() => undefined); }

  // Adesão × troca da criança no fechamento: a troca espera a adesão (FOR SHARE) e, depois do COMMIT, a encerra.
  await a.query("BEGIN");
  await b.query("BEGIN");
  try {
    await a.query(...sql(s1, f1));
    const irmao = (await b.query<{ id: string }>("INSERT INTO aniversariantes (cliente_id, nome, data_nascimento) VALUES ($1::uuid, 'Bruno Sintético', $2::date) RETURNING id::text", [f1.clienteId, NASCIMENTO])).rows[0].id;
        await travarConfiguracaoAgenda(executor(b), f1.ctx.empresaId, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    let trocou = false;
    const troca = b.query("UPDATE fechamentos SET aniversariante_id = $2::uuid WHERE id = $1::uuid", [f1.fechamentoId, irmao])
      .then(() => { trocou = true; return "ok"; }, (e: { code?: string; message: string }) => e.message);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(trocou, false, "a troca da criança espera a adesão em curso");
    await a.query("COMMIT");
    assert.equal(await troca, "ok");
    await b.query("COMMIT");
  } finally { await b.query("ROLLBACK").catch(() => undefined); await a.query("ROLLBACK").catch(() => undefined); }
  const aderida = (await a.query<{ m: string | null; em: Date | null }>(
    `SELECT motivo_encerramento AS m, encerrada_em AS em FROM ${T} WHERE festa_id = $1::uuid ORDER BY autorizada_em DESC LIMIT 1`, [f1.festaId])).rows[0];
  assert.equal(aderida.m, "VINCULO_ROMPIDO", "a adesão confirmada é encerrada pela troca da criança");
  assert.ok(aderida.em, "com o instante do encerramento");
});
