import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { NextRequest } from "next/server.js";
import type { Client } from "pg";
import * as postgres from "../db/postgres.ts";
import { carregarModulo } from "../acessos/teste-carregador.ts";
import { travarConfiguracaoAgenda } from "../agenda/trava-configuracao.ts";
import { cabecalhoVersaoFinanceira } from "../financeiro/calculos.ts";
import { BASE_CLOUD } from "../marketing/funil-publico.ts";
import { conectarDescartavel, encerrarDescartavel } from "../comercial/postgres-descartavel.ts";
import { cliente, comercial, fechamento } from "../marketing/harness-postgres.ts";
import { cenario, cod, dia, id, representante, type Cenario } from "../../scripts/integracao-importados-test-support.ts";

/**
 * Leituras do painel sem trava (18/12/2026) no PostgreSQL DESCARTÁVEL. Os handlers GET/HEAD são os reais, com a guarda
 * administrativa real (cookie e sessão no banco) e o lib/db/postgres real; só o leitor do Umami (rede) é dublado.
 *
 * Três conexões num banco EXCLUSIVO copiado do modelo 165 e apagado no fim: `a` é o cliente das transações (connect()),
 * `fora` atende db() e `b` é a outra pessoa, que trava ou muda dados. O controle é a MESMA rota com a transação travada de
 * antes (withTenantTransaction) no lugar de withTenantLeitura.
 *
 * O que a leitura NÃO resolve: a guarda da rota, antes da transação, grava ultima_atividade_em na linha da sessão. Uma troca de
 * empresa já em curso na MESMA sessão segura essa linha, e o GET espera por ela na guarda (provado em "troca de empresa com a
 * guarda real"). Outras sessões da mesma pessoa e as outras pessoas da empresa não esperam.
 *
 * Os dados de cada empresa levam a marca dela (MARCA-A, MARCA-B): nenhuma resposta de A pode conter a marca de B.
 */
const ligado = process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";
const MODELO = "kidmais_v1_modelo_165";
const ORIGEM = "http://localhost:3000";
const INICIO_LEITURA = "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY";
const VINCULO_LIDO = /FROM memberships m\s+JOIN empresas/;
const SESSAO_RELIDA = /FROM sessoes_administrativas s JOIN usuarios_administrativos u/;
const ATIVIDADE_DA_GUARDA = /^UPDATE sessoes_administrativas SET ultima_atividade_em/;
const LISTA_DO_ATENDIMENTO = /FROM whatsapp_atendimento_conversas c\s+LEFT JOIN usuarios_administrativos/;
const LINK_PUBLICO = /^SELECT codigo FROM public\.empresas WHERE id/;
const FESTA = dia(90);
const hashToken = (valor: string) => createHash("sha256").update(valor).digest("hex");

type Handler = (pedido: NextRequest) => Promise<Response>;
type Modulo = Record<string, Handler>;
type Versao = "leitura" | "travada";
type Comando = [string, unknown[]];
type Pedido = { nome: string; rota: string; q: string; metodo?: "HEAD"; marca?: boolean };

/** Cada pedido provado: rota, método e consulta. `marca: false`: a resposta não traz dado com a marca da empresa. */
const PEDIDOS: Pedido[] = [
  { nome: "agenda", rota: "configuracoes/agenda", q: "" },
  { nome: "agenda, pendentes", rota: "configuracoes/agenda", q: "?pendentes=1" },
  { nome: "agenda, por unidade", rota: "configuracoes/agenda", q: "?unidadeId=UNIDADE&empresaId=EMPRESA" },
  { nome: "logo", rota: "configuracoes/perfil-empresa/logo", q: "" },
  { nome: "visitas", rota: "marketing/visitas", q: "?dias=7" },
  { nome: "visitas, HEAD", rota: "marketing/visitas", q: "", metodo: "HEAD", marca: false },
  { nome: "follow-up", rota: "marketing/followup", q: "" },
  { nome: "follow-up, resumo", rota: "marketing/followup", q: "?resumo=1", marca: false },
  { nome: "marketing, resumo", rota: "marketing/resumo", q: "" },
  { nome: "sinais aguardando", rota: "pre-reserva/sinais-aguardando", q: "" },
  { nome: "atendimento", rota: "atendimento", q: "" },
  { nome: "atendimento, conversa", rota: "atendimento", q: "?conversaId=CONVERSA" },
];
const ROTAS = [...new Set(PEDIDOS.map((p) => p.rota))];
/** Um pedido por rota e método: basta para as recusas e para as travas. */
const POR_ROTA = PEDIDOS.filter((p, i) => PEDIDOS.findIndex((x) => x.rota === p.rota && x.metodo === p.metodo) === i);
const ok = (p: Pedido) => (p.metodo ? 204 : 200);

const AMBIENTE: Record<string, string | undefined> = {
  KIDMAIS_DEPLOY_ENV: "staging", ADMIN_AUTH_ORIGIN: undefined, WHATSAPP_ATENDIMENTO_EMPRESA_ID: undefined,
  UMAMI_API_URL: BASE_CLOUD, UMAMI_API_KEY: "chave-sintetica", UMAMI_FUNIL_WEBSITE_ID: "11111111-1111-4111-8111-111111111111",
  UMAMI_PAINEL_MEDICAO_DESDE: "2026-01-01",
  // Cada empresa com o próprio endereço público: o link do atendimento é lido do banco.
  AGENDA_PUBLICA_EMPRESA_ID: undefined, COTACAO_PUBLICA_POR_EMPRESA: "true", SITE_URL: "https://site.exemplo.test",
};

/** Leitor do Umami sem rede: devolve a tag pedida, para o código da empresa aparecer na resposta. */
const umami = {
  leitorUmamiDoProcesso: () => ({
    lerMetrica: async (_c: unknown, _e: string, tag: string) => ({ ok: true, dados: [{ value: `/${tag}`, total: 3 }] }),
    lerSerie: async () => ({ ok: true, dados: [] }),
    lerEstatisticas: async () => ({ ok: true, dados: { pageviews: 3, visitors: 2, visits: 2, bounces: 1, totaltime: 60 } }),
  }),
};

/** Carrega as rotas reais. Na travada, só withTenantLeitura é trocada pela transação de antes. */
function carregarRotas(versao: Versao) {
  const cache = new Map<string, Record<string, unknown>>();
  const dubles: Record<string, unknown> = { "db/postgres": postgres, "marketing/funil-publico-umami": umami };
  if (versao === "travada") {
    const leitura: Record<string, unknown> = {};
    dubles["autenticacao/leitura-do-tenant"] = leitura;
    const { withTenantTransaction } = carregarModulo("lib/saas/provar-tenant.ts", dubles, cache) as typeof import("../saas/provar-tenant.ts");
    type Args = Parameters<typeof withTenantTransaction>;
    // A recusa, na travada, é classificada depois do ROLLBACK, por db().
    leitura.withTenantLeitura = async (sessao: Args[0], _token: string, empresa: Args[1], work: Args[2], recusar?: (leitor: typeof postgres.db, erro: unknown) => Promise<never>) => {
      try { return await withTenantTransaction(sessao, empresa, work); }
      catch (erro) { if (recusar) return recusar(postgres.db, erro); throw erro; }
    };
  }
  const carregar = (arquivo: string) => carregarModulo(arquivo, dubles, cache);
  return { carregar, rotas: Object.fromEntries(ROTAS.map((rota) => [rota, carregar(`app/api/admin/${rota}/route.ts`) as Modulo])) };
}

/** `doPool`: depois de cada consulta de db() (a guarda da rota). `trocar`: comando a enviar no lugar da consulta, em db() ou na transação. */
type Ganchos = { trocar?: (sql: string) => string | null; antes?: (sql: string) => Promise<void>; depois?: (sql: string) => Promise<void>; doPool?: (sql: string) => Promise<void> };
type Lado = Cenario & { marca: string; conversa: string; codigo: string };

async function comBancoExclusivo(corpo: (a: Client, b: Client, fora: Client) => Promise<void>) {
  const admin = await conectarDescartavel();
  const nome = `kidmais_019_${process.pid}${Date.now() % 100_000}`;
  const abertas: Client[] = [];
  let criado = false;
  try {
    assert.equal((await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [MODELO])).rowCount, 1, "modelo 165 ausente no cluster");
    await admin.query("SET statement_timeout = 0");
    await admin.query(`CREATE DATABASE ${nome} TEMPLATE ${MODELO}`);
    criado = true;
    for (let i = 0; i < 3; i++) abertas.push(await conectarDescartavel({ database: nome, travar: false }));
    await corpo(abertas[0], abertas[1], abertas[2]);
  } finally {
    try {
      for (const conexao of abertas) await encerrarDescartavel(conexao, false).catch(() => undefined);
      // Só apaga o que esta execução criou: um CREATE recusado pode ser de um banco de mesmo nome que já existia.
      if (criado) await admin.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`);
    } finally { await encerrarDescartavel(admin); }
  }
}

/** Preparação ou mudança de estado confirmada, sem gatilhos (só neste banco exclusivo). */
async function semGatilhos(c: Client, comandos: Comando[]) {
  await c.query("BEGIN");
  try {
    await c.query("SET LOCAL session_replication_role = replica");
    for (const [sql, valores] of comandos) assert.ok(((await c.query(sql, valores)).rowCount ?? 0) > 0, `nada mudou: ${sql}`);
    await c.query("COMMIT");
  } catch (erro) { await c.query("ROLLBACK"); throw erro; }
}

/** Uma empresa com dado marcado em cada coisa que as rotas leem. `gestorPronto`: a mesma pessoa é Gestão nas duas. */
async function montarLado(c: Client, marca: string, gestorPronto?: string): Promise<{ lado: Lado; gestor: string }> {
  await c.query("BEGIN");
  const base = await cenario(c, 1);
  const { empresa } = base;
  await c.query("UPDATE empresas SET nome = $2 WHERE id = $1::uuid", [empresa, `Empresa ${marca}`]);
  await c.query("UPDATE estabelecimentos SET nome = $2 WHERE id = $1::uuid", [base.unidade, `Unidade ${marca}`]);
  await c.query("UPDATE pacotes SET nome = $2 WHERE id = $1::uuid", [base.pacote, `Pacote ${marca}`]);
  let gestor = gestorPronto;
  if (!gestor) gestor = (await representante(c, base)).usuarioId;
  else {
    const vinculo = await id(c, `INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', clock_timestamp(), 'REPRESENTANTE_AUTORIZADO') RETURNING id`, [empresa, gestor]);
    await c.query("UPDATE memberships SET status = 'ATIVA' WHERE id = $1::uuid", [vinculo]);
  }
  // Logo aplicada do perfil ligado à empresa, com a concessão de consulta.
  const { codigo } = (await c.query<{ codigo: string }>("SELECT codigo FROM empresas WHERE id = $1::uuid", [empresa])).rows[0];
  await c.query("INSERT INTO perfil_empresas (id, codigo) VALUES ($1::uuid, $2)", [empresa, codigo]);
  const sede = await id(c, "INSERT INTO perfil_unidades (empresa_id, codigo, nome, mesmo_endereco_sede) VALUES ($1::uuid, $2, 'Sede', true) RETURNING id", [empresa, cod()]);
  await c.query(`INSERT INTO perfil_empresa_revisoes (empresa_id, unidade_id, numero, estado, versao_base, edicao, conteudo, motivo, autor_id, aplicado_em, aplicado_por)
    VALUES ($1::uuid, $2::uuid, 1, 'APLICADA', 0, 1, $3::jsonb, 'Logo sintética', $4::uuid, now(), $4::uuid)`, [empresa, sede, JSON.stringify({ logoDataUrl: `data:image/png;base64,${marca}` }), gestor]);
  await c.query(`INSERT INTO perfil_empresa_concessoes (empresa_id, usuario_id, capacidade, concedido_por, motivo, referencia_autorizacao)
    VALUES ($1::uuid, $2::uuid, 'PERFIL_CONSULTAR', $2::uuid, 'Cenário sintético', 'TESTE')`, [empresa, gestor]);
  // Um pedido com comprovante pendente e outro com a garantia da pré-reserva viva, em clientes com a marca.
  const agenda = await comercial(c, empresa);
  await travarConfiguracaoAgenda(c as never, empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
  const pedido = async (nome: string, data: string) => {
    const titular = await cliente(c, empresa, `${nome} ${marca}`, null);
    return { titular, data, fechamento: await fechamento(c, empresa, agenda, titular, { data, status: "AGUARDANDO_CONTRATO" }) };
  };
  const pendente = await pedido("Cliente do sinal", dia(89));
  const garantido = await pedido("Cliente da garantia", FESTA);
  await c.query(`INSERT INTO marketing_campanhas (empresa_id, codigo, nome, canal, origem_codigo, inicio, utm_source, utm_medium, criada_por, atualizada_por)
    VALUES ($1::uuid, 'camp-teste', $2, 'INSTAGRAM', 'INSTAGRAM', current_date, 'instagram', 'social', $3::uuid, $3::uuid)`, [empresa, `Campanha ${marca}`, gestor]);
  const contato = await id(c, `INSERT INTO marketing_contatos (empresa_id, canal_atendimento, nome, telefone, chave_idempotencia, vinculo_cliente)
    VALUES ($1::uuid, 'TELEFONE', $2, '11999990001', $3, 'SEM_CLIENTE') RETURNING id`, [empresa, `Contato ${marca}`, randomUUID()]);
  // O dia de São Paulo, como na rota: com o banco em UTC (CI), current_date já é amanhã das 21h à meia-noite.
  await c.query(`INSERT INTO oportunidades_acoes (empresa_id, contato_id, responsavel_id, tipo, data, criada_por) VALUES ($1::uuid, $2::uuid, $3::uuid, 'WhatsApp', (now() AT TIME ZONE 'America/Sao_Paulo')::date, $3::uuid)`, [empresa, contato, gestor]);
  const conversa = await id(c, `INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, nome_perfil, nome_perfil_em) VALUES ($1::uuid, 'staging', '5511999990001', $2, clock_timestamp()) RETURNING id`, [empresa, `Perfil ${marca}`]);
  await c.query(`INSERT INTO whatsapp_atendimento_mensagens (empresa_id, ambiente, conversa_id, direcao, externa_id, texto, estado, versao_conversa)
    VALUES ($1::uuid, 'staging', $2::uuid, 'ENTRADA', $3, $4, 'PROCESSADA', 0)`, [empresa, conversa, randomUUID(), `Mensagem ${marca}`]);
  await c.query("COMMIT");

  const pdf = Buffer.from(`%PDF-1.4 ${marca}`);
  const aceites = [pendente, garantido].map(({ titular, data, fechamento: f }): Comando => [`INSERT INTO pre_reserva_aceites
    (empresa_id, fechamento_id, sequencia, cliente_id, inicio_evento, fim_evento, preco_aceito_centavos, sinal_centavos, recebedor, chave_pix, termos_versao, termos_aceitos)
    VALUES ($1::uuid, $2::uuid, 1, $3::uuid, ($4::date + time '14:00') AT TIME ZONE 'America/Sao_Paulo', ($4::date + time '18:00') AT TIME ZONE 'America/Sao_Paulo',
      450000, 10000, 'Recebedor', 'chave', 'v1', 'termos')`, [empresa, f, titular, data]]);
  await semGatilhos(c, [...aceites,
    [`INSERT INTO pre_reserva_recebimentos (empresa_id, fechamento_id, end_to_end_id, valor_centavos, confirmado_por, aceite_sequencia, garantia_ate, sinal_garantido_centavos)
      VALUES ($1::uuid, $2::uuid, $3, 10000, $4::uuid, 1, clock_timestamp() + interval '5 days', 10000)`,
    [empresa, garantido.fechamento, `E${String(Date.now()).padStart(20, "0")}${randomUUID().replaceAll("-", "").slice(0, 11)}`, gestor]],
    [`INSERT INTO pre_reserva_comprovantes (empresa_id, fechamento_id, cliente_id, aceite_sequencia, chave_idempotencia, enviado_em, arquivo, arquivo_tipo, arquivo_tamanho, arquivo_sha256)
      VALUES ($1::uuid, $2::uuid, $3::uuid, 1, $4, clock_timestamp(), $5, 'application/pdf', $6, $7)`,
    [empresa, pendente.fechamento, pendente.titular, randomBytes(32).toString("hex"), pdf, pdf.length, createHash("sha256").update(pdf).digest("hex")]]]);
  return { lado: { ...base, marca, conversa, codigo }, gestor };
}

async function abrirSessao(c: Client, usuario: string, empresa: string | null) {
  const token = randomBytes(32).toString("base64url");
  await c.query(`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em, empresa_ativa_id)
    VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '8 hours', $4::uuid)`, [usuario, hashToken(token), hashToken(randomUUID()), empresa]);
  return token;
}

test("leituras do painel sem trava, pelas rotas reais", { skip: !ligado, timeout: 900_000 }, async (t) => {
  const g = globalThis as { __kidmaisPgPool?: unknown };
  const poolAnterior = g.__kidmaisPgPool;
  const ambienteAnterior = Object.fromEntries(Object.keys(AMBIENTE).map((nome) => [nome, process.env[nome]]));
  const aplicarAmbiente = (valores: Record<string, string | undefined>) => {
    for (const [nome, valor] of Object.entries(valores)) { if (valor === undefined) delete process.env[nome]; else process.env[nome] = valor; }
  };
  try {
    await comBancoExclusivo(async (a, b, fora) => {
      const { lado: ladoA, gestor } = await montarLado(fora, "MARCA-A");
      const { lado: ladoB } = await montarLado(fora, "MARCA-B", gestor);
      for (const lado of [ladoA, ladoB]) lado.token = await abrirSessao(fora, gestor, lado.empresa);
      aplicarAmbiente({ ...AMBIENTE, WHATSAPP_ATENDIMENTO_EMPRESA_ID: ladoA.empresa });

      let ganchos: Ganchos = {};
      let enviados: string[] = [];
      let errosPg: string[] = [];
      /** Consultas de db() depois de aberta a primeira transação: na leitura não pode haver nenhuma. */
      let foraDaTransacao: string[] = [];
      g.__kidmaisPgPool = {
        async query(sql: string, valores?: unknown[]) {
          if (enviados.length) foraDaTransacao.push(sql);
          await ganchos.antes?.(sql);
          const trocada = ganchos.trocar?.(sql);
          const r = trocada ? await fora.query(trocada) : await fora.query(sql, valores);
          await ganchos.doPool?.(sql);
          return r;
        },
        connect: async () => ({
          async query(sql: string, valores?: unknown[]) {
            await ganchos.antes?.(sql);
            enviados.push(sql);
            try {
              const trocada = ganchos.trocar?.(sql);
              const r = trocada ? await a.query(trocada) : await a.query(sql, valores);
              await ganchos.depois?.(sql);
              return r;
            } catch (erro) { errosPg.push(String((erro as { code?: string }).code)); throw erro; }
          },
          release() {},
        }),
      };
      const modulos = { leitura: carregarRotas("leitura"), travada: carregarRotas("travada") };
      const chamar = async (versao: Versao, p: Pedido, lado: Lado = ladoA, opcoes: Ganchos & { token?: string; q?: string } = {}) => {
        ganchos = opcoes;
        enviados = [];
        errosPg = [];
        foraDaTransacao = [];
        const q = (opcoes.q ?? p.q).replace("UNIDADE", String(lado.unidade)).replace("EMPRESA", lado.empresa).replace("CONVERSA", lado.conversa);
        const metodo = p.metodo ?? "GET";
        const pedido = new NextRequest(`${ORIGEM}/api/admin/${p.rota}${q}`, { method: metodo, headers: { host: "localhost:3000", cookie: `kidmais_admin_dev=${opcoes.token ?? lado.token}` } });
        try {
          const resposta = await modulos[versao].rotas[p.rota][metodo](pedido);
          return { status: resposta.status, cache: resposta.headers.get("cache-control"), texto: await resposta.text() };
        } finally { ganchos = {}; }
      };
      const marcasDe = (lado: Lado) => [lado.marca, lado.codigo, lado.empresa];
      const semDadosDe = (lado: Lado, texto: string, nome: string) => {
        for (const marca of marcasDe(lado)) assert.ok(!texto.includes(marca), `${nome}: dado de ${lado.marca} (${marca}) na resposta`);
      };

      await t.test("(a) mesma resposta da versão travada, com os dados da empresa da sessão e nada da outra", async () => {
        for (const p of PEDIDOS) for (const [lado, outro] of [[ladoA, ladoB], [ladoB, ladoA]]) {
          const antes = await chamar("travada", p, lado);
          assert.match(enviados.join("\n"), /FOR UPDATE/, `${p.nome}: o controle deixou de travar`);
          const agora = await chamar("leitura", p, lado);
          assert.deepEqual(errosPg, [], p.nome);
          assert.deepEqual(foraDaTransacao, [], `${p.nome}: consulta fora do instantâneo`);
          assert.equal(enviados.filter((sql) => sql.startsWith("BEGIN")).length, 1, `${p.nome}: uma transação só`);
          assert.deepEqual(agora, antes, p.nome);
          assert.equal(agora.status, ok(p), `${p.nome}: ${agora.texto.slice(0, 300)}`);
          if (p.marca !== false) assert.ok(marcasDe(lado).some((m) => agora.texto.includes(m)), `${p.nome}: sem dado de ${lado.marca}: ${agora.texto.slice(0, 300)}`);
          semDadosDe(outro, agora.texto, p.nome);
          assert.equal(enviados[0], INICIO_LEITURA, p.nome);
          assert.match(enviados[1], SESSAO_RELIDA, `${p.nome}: a sessão não é a primeira leitura`);
          assert.doesNotMatch(enviados.join("\n"), /FOR (UPDATE|SHARE|NO KEY|KEY SHARE)|pg_advisory|\b(INSERT INTO|DELETE FROM)\b|\bUPDATE \w+ SET\b/, p.nome);
        }
        // Os casos que só valem com dado de verdade.
        const dados = async (nome: string) => {
          const corpo = JSON.parse((await chamar("leitura", PEDIDOS.find((p) => p.nome === nome)!)).texto);
          return corpo.data ?? corpo;
        };
        assert.equal((await dados("sinais aguardando")).length, 1);
        assert.ok((await dados("follow-up")).itens.length >= 1);
        assert.ok((await dados("agenda, pendentes")).pendentes.length >= 1);
        assert.deepEqual((await dados("atendimento")).wallE.linkPublico, { ok: true, link: `https://site.exemplo.test/b/${ladoA.codigo}/disponibilidade` });
      });

      const TRAVAR = ["SELECT 1 FROM usuarios_administrativos WHERE id = $1::uuid", "SELECT 1 FROM empresas WHERE id IN (SELECT empresa_id FROM memberships WHERE usuario_id = $1::uuid)",
        "SELECT 1 FROM memberships WHERE usuario_id = $1::uuid"];
      await t.test("(b) outra conexão segura usuário, empresas e vínculos: a leitura não espera; a travada estoura o prazo", async () => {
        await a.query("SET lock_timeout = '400ms'");
        await b.query("BEGIN");
        try {
          for (const sql of TRAVAR) assert.ok((await b.query(`${sql} FOR UPDATE`, [gestor])).rowCount);
          for (const p of PEDIDOS) {
            const inicio = Date.now();
            const r = await chamar("leitura", p);
            assert.equal(r.status, ok(p), p.nome);
            assert.deepEqual(errosPg, [], p.nome);
            assert.ok(Date.now() - inicio < 10_000, `${p.nome}: ${Date.now() - inicio} ms`);
          }
          for (const p of POR_ROTA) {
            const r = await chamar("travada", p);
            assert.ok(r.status >= 500, `${p.nome}: controle ${r.status}`);
            assert.ok(errosPg.includes("55P03"), `${p.nome}: controle sem espera pela trava (${errosPg})`);
          }
        } finally { await b.query("ROLLBACK"); await a.query("RESET lock_timeout"); }
      });

      await t.test("(b) com a leitura aberta, outra conexão trava usuário, empresas e vínculos sem esperar", async () => {
        const tentar = async (versao: Versao, p: Pedido) => {
          const resultado = new Set<string>();
          const r = await chamar(versao, p, ladoA, { depois: async (sql) => {
            if (!VINCULO_LIDO.test(sql)) return;
            await b.query("BEGIN");
            try { for (const trava of TRAVAR) await b.query(`${trava} FOR UPDATE NOWAIT`, [gestor]); resultado.add("travou"); }
            catch (erro) { resultado.add(String((erro as { code?: string }).code)); }
            finally { await b.query("ROLLBACK"); }
          } });
          assert.equal(r.status, ok(p), `${p.nome}: ${versao}`);
          return [...resultado];
        };
        for (const p of POR_ROTA) {
          assert.deepEqual(await tentar("leitura", p), ["travou"], p.nome);
          assert.deepEqual(await tentar("travada", p), ["55P03"], `${p.nome}: controle`);
        }
      });

      await t.test("(c) recusas: mesmo status e corpo da versão travada", async (t2) => {
        const sessaoA = hashToken(ladoA.token);
        const vinculoA = [gestor, ladoA.empresa];
        const semTenant = (p: Pedido): [number, string] => [403, p.rota === "atendimento" ? "ATENDIMENTO_SEM_ACESSO" : "TENANT_NAO_COMPROVADO"];
        const sessaoCaiu = (p: Pedido, momento: string): [number, string] => (momento === "antes" ? [401, "AUTENTICACAO_ADMINISTRATIVA"] : semTenant(p));
        const semPapel = (p: Pedido): [number, string?] => {
          if (p.rota.startsWith("marketing/")) return [403, "MARKETING_SEM_PERMISSAO"];
          if (p.rota.startsWith("pre-reserva/")) return [403, "PAPEL_NAO_AUTORIZADO"];
          return p.rota.endsWith("/logo") ? [403, "PERFIL_SEM_CONCESSAO"] : [200];
        };
        const mudancas: Array<{ nome: string; mudar: Comando[]; voltar: Comando[]; momentos?: string[]; recusa: (p: Pedido, momento: string) => [number, string?] }> = [
          { nome: "sessão revogada", recusa: sessaoCaiu,
            mudar: [["UPDATE sessoes_administrativas SET revogado_em = clock_timestamp() WHERE token_hash = $1", [sessaoA]]],
            voltar: [["UPDATE sessoes_administrativas SET revogado_em = NULL WHERE token_hash = $1", [sessaoA]]] },
          { nome: "usuário inativo", recusa: sessaoCaiu,
            mudar: [["UPDATE usuarios_administrativos SET ativo = false WHERE id = $1::uuid", [gestor]]],
            voltar: [["UPDATE usuarios_administrativos SET ativo = true WHERE id = $1::uuid", [gestor]]] },
          { nome: "empresa trocada na sessão", recusa: semTenant, momentos: ["entre"],
            mudar: [["UPDATE sessoes_administrativas SET empresa_ativa_id = $2::uuid WHERE token_hash = $1", [sessaoA, ladoB.empresa]]],
            voltar: [["UPDATE sessoes_administrativas SET empresa_ativa_id = $2::uuid WHERE token_hash = $1", [sessaoA, ladoA.empresa]]] },
          { nome: "vínculo encerrado", recusa: semTenant,
            mudar: [["UPDATE memberships SET status = 'REVOGADA', revogado_em = clock_timestamp() WHERE usuario_id = $1::uuid AND empresa_id = $2::uuid", vinculoA]],
            voltar: [["UPDATE memberships SET status = 'ATIVA', revogado_em = NULL WHERE usuario_id = $1::uuid AND empresa_id = $2::uuid", vinculoA]] },
          { nome: "empresa inativa", recusa: semTenant,
            mudar: [["UPDATE empresas SET status = 'SUSPENSA' WHERE id = $1::uuid", [ladoA.empresa]]],
            voltar: [["UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid", [ladoA.empresa]]] },
          { nome: "papel sem permissão", recusa: semPapel,
            mudar: [["UPDATE memberships SET papel = 'ADMINISTRATIVO' WHERE usuario_id = $1::uuid AND empresa_id = $2::uuid", vinculoA],
              ["UPDATE perfil_empresa_concessoes SET revogado_em = now(), revogado_por = $1::uuid, motivo_revogacao = 'Cenário' WHERE usuario_id = $1::uuid AND empresa_id = $2::uuid", vinculoA]],
            voltar: [["UPDATE memberships SET papel = 'REPRESENTANTE_AUTORIZADO' WHERE usuario_id = $1::uuid AND empresa_id = $2::uuid", vinculoA],
              ["UPDATE perfil_empresa_concessoes SET revogado_em = NULL, revogado_por = NULL, motivo_revogacao = NULL WHERE usuario_id = $1::uuid AND empresa_id = $2::uuid", vinculoA]] },
        ];
        for (const m of mudancas) for (const momento of m.momentos ?? ["antes", "entre"]) await t2.test(`${m.nome}, ${momento === "antes" ? "antes da guarda" : "entre a guarda e a transação"}`, async () => {
          for (const p of POR_ROTA) {
            const respostas: Awaited<ReturnType<typeof chamar>>[] = [];
            for (const versao of ["travada", "leitura"] as const) {
              let mudou = momento === "antes";
              if (mudou) await semGatilhos(b, m.mudar);
              try {
                respostas.push(await chamar(versao, p, ladoA, { antes: async (sql) => {
                  if (mudou || !sql.startsWith("BEGIN")) return;
                  mudou = true;
                  await semGatilhos(b, m.mudar);
                } }));
                assert.ok(mudou, `${p.nome}: a mudança não aconteceu`);
              } finally { if (mudou) await semGatilhos(b, m.voltar); }
            }
            const [travada, leitura] = respostas;
            assert.deepEqual(leitura, travada, `${p.nome}: ${leitura.texto.slice(0, 300)} × ${travada.texto.slice(0, 300)}`);
            const [status, codigo] = m.recusa(p, momento);
            assert.equal(leitura.status, status === 200 ? ok(p) : status, `${p.nome}: ${leitura.texto.slice(0, 300)}`);
            if (codigo && !p.metodo) assert.equal(JSON.parse(leitura.texto).codigo, codigo, p.nome);
            semDadosDe(ladoB, leitura.texto, p.nome);
          }
        });

        await t2.test("empresa pedida diferente da empresa da sessão", async () => {
          for (const p of PEDIDOS.filter((x) => x.nome === "agenda")) {
            const q = `?empresaId=${ladoB.empresa}`;
            const travada = await chamar("travada", p, ladoA, { q });
            const leitura = await chamar("leitura", p, ladoA, { q });
            assert.deepEqual(leitura, travada, p.nome);
            assert.equal(leitura.status, 403);
            assert.equal(JSON.parse(leitura.texto).codigo, "TENANT_NAO_COMPROVADO");
          }
        });

        await t2.test("duas empresas sem escolha: o atendimento pede a escolha, as outras recusam", async () => {
          const token = await abrirSessao(fora, gestor, null);
          for (const p of POR_ROTA) {
            const travada = await chamar("travada", p, ladoA, { token });
            const leitura = await chamar("leitura", p, ladoA, { token });
            assert.deepEqual(foraDaTransacao, [], `${p.nome}: a recusa foi classificada fora do instantâneo`);
            assert.deepEqual(leitura, travada, p.nome);
            if (p.rota !== "atendimento") assert.equal(leitura.status, 403, p.nome);
            if (!p.metodo) assert.equal(JSON.parse(leitura.texto).codigo, p.rota === "atendimento" ? "ATENDIMENTO_EMPRESA_NAO_SELECIONADA" : "TENANT_NAO_COMPROVADO", p.nome);
          }
        });

        await t2.test("plano sem Marketing", async () => {
          const contratacao = randomUUID();
          await semGatilhos(b, [
            [`INSERT INTO assinatura_contratacoes (id, empresa_id, chave_idempotencia, plano, ciclo, catalogo_versao, valor_regular_centavos, valor_final_centavos, criada_por, estado, confirmada_em, pagamento_confirmacao_id, provedor_assinatura_id)
              VALUES ($1::uuid, $2::uuid, $3, 'ESSENCIAL', 'MENSAL', 'sintetico', 9900, 9900, $4::uuid, 'CONFIRMADA', clock_timestamp(), 'pay_sint', 'sub_sint')`, [contratacao, ladoA.empresa, randomUUID(), gestor]],
            [`INSERT INTO empresa_assinaturas (empresa_id, situacao, teste_inicio, teste_fim, plano, ciclo, provedor, contratacao_atual_id, provedor_assinatura_id, periodo_atual_fim)
              VALUES ($1::uuid, 'ATIVA', clock_timestamp() - interval '2 days', clock_timestamp() + interval '20 days', 'ESSENCIAL', 'MENSAL', 'ASAAS', $2::uuid, 'sub_sint', clock_timestamp() + interval '29 days')`, [ladoA.empresa, contratacao]],
          ]);
          try {
            for (const p of POR_ROTA) {
              const travada = await chamar("travada", p);
              const leitura = await chamar("leitura", p);
              assert.deepEqual(leitura, travada, p.nome);
              if (!p.rota.startsWith("marketing/")) continue;
              assert.equal(leitura.status, 403, p.nome);
              if (!p.metodo) assert.equal(JSON.parse(leitura.texto).codigo, "RECURSO_FORA_DO_PLANO", p.nome);
            }
          } finally {
            await semGatilhos(b, [["DELETE FROM empresa_assinaturas WHERE empresa_id = $1::uuid", [ladoA.empresa]], ["DELETE FROM assinatura_contratacoes WHERE id = $1::uuid", [contratacao]]]);
          }
        });
      });

      await t.test("(d) troca de empresa confirmada no meio da leitura: nada da outra empresa", async () => {
        for (const p of PEDIDOS) {
          const esperado = await chamar("leitura", p);
          let trocou = false;
          try {
            const r = await chamar("leitura", p, ladoA, { depois: async (sql) => {
              if (trocou || !SESSAO_RELIDA.test(sql)) return;
              trocou = true;
              await semGatilhos(b, [["UPDATE sessoes_administrativas SET empresa_ativa_id = $2::uuid WHERE token_hash = $1", [hashToken(ladoA.token), ladoB.empresa]],
                ["UPDATE estabelecimentos SET nome = 'Trocado no meio' WHERE id = $1::uuid", [ladoA.unidade]]]);
            } });
            assert.ok(trocou, p.nome);
            semDadosDe(ladoB, r.texto, p.nome);
            assert.deepEqual(r, esperado, `${p.nome}: leu o que foi confirmado depois do instantâneo`);
          } finally {
            await semGatilhos(b, [["UPDATE sessoes_administrativas SET empresa_ativa_id = $2::uuid WHERE token_hash = $1", [hashToken(ladoA.token), ladoA.empresa]],
              ["UPDATE estabelecimentos SET nome = $2 WHERE id = $1::uuid", [ladoA.unidade, "Unidade MARCA-A"]]]);
          }
        }
      });

      const REVOGAR = "UPDATE memberships SET status = 'REVOGADA', revogado_em = clock_timestamp() WHERE usuario_id = $1::uuid AND empresa_id = $2::uuid";
      const DEVOLVER = "UPDATE memberships SET status = 'ATIVA', revogado_em = NULL WHERE usuario_id = $1::uuid AND empresa_id = $2::uuid";
      const ASSINATURA = `INSERT INTO empresa_assinaturas (empresa_id, situacao, teste_inicio, teste_fim)
        VALUES ($1::uuid, 'TESTE', clock_timestamp() + $2::interval - interval '10 days', clock_timestamp() + $2::interval)`;

      await t.test("sessão sem escolha e vínculos mudados entre a guarda e a transação: a empresa que sobrou passa pelo paywall", async () => {
        const token = await abrirSessao(fora, gestor, null);
        const situacoes: Array<[string, string | null, number]> = [["sem cobrança", null, 200], ["em teste", "5 days", 200], ["somente leitura", "-1 day", 200], ["bloqueada", "-300 days", 402]];
        for (const [nome, prazo, status] of situacoes) {
          if (prazo) await semGatilhos(b, [[ASSINATURA, [ladoA.empresa, prazo]]]);
          try {
            for (const p of POR_ROTA) {
              // Referência: só a empresa A desde o começo, conferida pela própria guarda.
              await semGatilhos(b, [[REVOGAR, [gestor, ladoB.empresa]]]);
              let referencia: Awaited<ReturnType<typeof chamar>>;
              try { referencia = await chamar("leitura", p, ladoA, { token }); }
              finally { await semGatilhos(b, [[DEVOLVER, [gestor, ladoB.empresa]]]); }
              let mudou = false;
              try {
                const r = await chamar("leitura", p, ladoA, { token, antes: async (sql) => {
                  if (mudou || !sql.startsWith("BEGIN")) return;
                  mudou = true;
                  await semGatilhos(b, [[REVOGAR, [gestor, ladoB.empresa]]]);
                } });
                assert.ok(mudou, `${p.nome}: a guarda recusou antes da transação`);
                assert.deepEqual(r, referencia, `${nome}, ${p.nome}`);
                assert.equal(r.status, status === 200 ? ok(p) : status, `${nome}, ${p.nome}: ${r.texto.slice(0, 300)}`);
                if (status === 402 && !p.metodo) assert.equal(JSON.parse(r.texto).codigo, "ASSINATURA_NECESSARIA", p.nome);
                if (status === 402) semDadosDe(ladoA, r.texto, p.nome);
                semDadosDe(ladoB, r.texto, p.nome);
                assert.deepEqual(foraDaTransacao, [], p.nome);
              } finally { if (mudou) await semGatilhos(b, [[DEVOLVER, [gestor, ladoB.empresa]]]); }
            }
          } finally { if (prazo) await semGatilhos(b, [["DELETE FROM empresa_assinaturas WHERE empresa_id = $1::uuid", [ladoA.empresa]]]); }
        }
      });

      await t.test("com empresa escolhida, a leitura não repete a consulta do paywall", async () => {
        const conferencias = () => enviados.filter((sql) => /FROM empresa_assinaturas WHERE empresa_id/.test(sql)).length;
        const agenda = PEDIDOS[0];
        await chamar("leitura", agenda);
        assert.equal(conferencias(), 0);
        const token = await abrirSessao(fora, gestor, null);
        await semGatilhos(b, [[REVOGAR, [gestor, ladoB.empresa]]]);
        try { await chamar("leitura", agenda, ladoA, { token }); } finally { await semGatilhos(b, [[DEVOLVER, [gestor, ladoB.empresa]]]); }
        assert.equal(conferencias(), 1, "controle: sem escolha, uma conferência");
      });

      await t.test("atendimento: a empresa da pessoa muda entre a lista e o Wall-e, e a resposta continua inteira da primeira", async () => {
        const token = await abrirSessao(fora, gestor, null);
        const p = PEDIDOS.find((x) => x.nome === "atendimento, conversa")!;
        await semGatilhos(b, [[REVOGAR, [gestor, ladoB.empresa]], [ASSINATURA, [ladoB.empresa, "-300 days"]]]);
        let mudou = false;
        try {
          const esperado = await chamar("leitura", p, ladoA, { token });
          const r = await chamar("leitura", p, ladoA, { token, depois: async (sql) => {
            if (mudou || !LISTA_DO_ATENDIMENTO.test(sql)) return;
            mudou = true;
            await semGatilhos(b, [[REVOGAR, [gestor, ladoA.empresa]], [DEVOLVER, [gestor, ladoB.empresa]]]);
          } });
          assert.ok(mudou);
          assert.equal(esperado.status, 200);
          assert.deepEqual(r, esperado);
          semDadosDe(ladoB, r.texto, p.nome);
          const { conversas, wallE } = JSON.parse(r.texto).data;
          assert.equal(conversas[0].empresa_id, ladoA.empresa);
          assert.ok(wallE.linkPublico.link.includes(ladoA.codigo), "lista e link da mesma empresa");
        } finally {
          await semGatilhos(b, [[DEVOLVER, [gestor, mudou ? ladoA.empresa : ladoB.empresa]], ["DELETE FROM empresa_assinaturas WHERE empresa_id = $1::uuid", [ladoB.empresa]]]);
        }
      });

      await t.test("atendimento: vínculo encerrado entre a prova e a classificação da recusa, o pedido de escolha continua", async () => {
        const token = await abrirSessao(fora, gestor, null);
        const p = PEDIDOS.find((x) => x.nome === "atendimento")!;
        const esperado = await chamar("leitura", p, ladoA, { token });
        let mudou = false;
        try {
          const r = await chamar("leitura", p, ladoA, { token, depois: async (sql) => {
            if (mudou || !VINCULO_LIDO.test(sql)) return;
            mudou = true;
            await semGatilhos(b, [[REVOGAR, [gestor, ladoB.empresa]]]);
          } });
          assert.ok(mudou);
          assert.equal(JSON.parse(r.texto).codigo, "ATENDIMENTO_EMPRESA_NAO_SELECIONADA");
          assert.deepEqual(r, esperado);
          assert.deepEqual(foraDaTransacao, [], "prova e classificação no mesmo instantâneo");
          assert.deepEqual(errosPg, []);
          assert.ok(!enviados.some((sql) => LISTA_DO_ATENDIMENTO.test(sql)), "a recusa não executa a leitura");
        } finally { if (mudou) await semGatilhos(b, [[DEVOLVER, [gestor, ladoB.empresa]]]); }
      });

      /** Troca a k-ésima consulta de texto `alvo`, contada depois da leitura do vínculo, por um erro de verdade do banco. */
      const falharEm = (codigo: string, alvo: (sql: string) => boolean, k = 1) => {
        const falha = { aconteceu: false, trocar: (sql: string): string | null => {
          if (sql.startsWith("BEGIN")) { dentro = true; return null; }
          if (!provado) { provado = dentro && VINCULO_LIDO.test(sql); return null; }
          if (!alvo(sql) || ++vistas !== k) return null;
          falha.aconteceu = true;
          return `DO $$ BEGIN RAISE EXCEPTION 'falha sintética' USING ERRCODE = '${codigo}'; END $$`;
        } };
        let [dentro, provado, vistas] = [false, false, 0];
        return falha;
      };
      /** O código de referência do erro interno é sorteado a cada resposta. */
      const semReferencia = (r: Awaited<ReturnType<typeof chamar>>) => {
        const referencia = /"referencia":"([0-9A-F]{8})"/.exec(r.texto)?.[1];
        return { ...r, texto: referencia ? r.texto.replaceAll(referencia, "REFERENCIA") : r.texto };
      };
      const comFalha = async (versao: Versao, p: Pedido, codigo: string, alvo: (sql: string) => boolean, k = 1) => {
        const falha = falharEm(codigo, alvo, k);
        const r = semReferencia(await chamar(versao, p, ladoA, falha));
        assert.ok(falha.aconteceu, `${p.nome}, ${versao}: a falha não aconteceu`);
        return r;
      };
      const RESUMO_DA_UNIDADE: Pedido = { nome: "marketing, resumo da unidade", rota: "marketing/resumo", q: "?unidadeId=UNIDADE" };
      const CONTROLE_DA_TRANSACAO = /^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|SELECT 1 AS transacao_valida)/;

      await t.test("erro de SQL em cada consulta do trabalho: mesma resposta da versão travada", async () => {
        const engolidas = new Set<string>();
        for (const p of [...PEDIDOS, RESUMO_DA_UNIDADE]) {
          assert.equal((await chamar("leitura", p)).status, ok(p), p.nome);
          const depois = enviados.slice(enviados.findIndex((sql) => VINCULO_LIDO.test(sql)) + 1);
          const trabalho = depois.filter((sql) => !CONTROLE_DA_TRANSACAO.test(sql));
          const ponto = depois.indexOf("SAVEPOINT link_publico");
          const doLink = ponto < 0 ? trabalho.length : ponto;
          assert.equal(ponto >= 0, p.rota === "atendimento", p.nome);
          assert.ok(trabalho.length, p.nome);
          for (const [i, sql] of trabalho.entries()) for (const codigo of ["42501", "42P01"]) {
            const k = trabalho.slice(0, i + 1).filter((x) => x === sql).length;
            const antes = await comFalha("travada", p, codigo, (x) => x === sql, k);
            const agora = await comFalha("leitura", p, codigo, (x) => x === sql, k);
            const nome = `${p.nome}, ${codigo} em ${sql.slice(0, 160)}`;
            assert.deepEqual(agora, antes, nome);
            assert.equal(errosPg[0], codigo, nome);
            if (errosPg.length > 1) engolidas.add(p.rota);
            // Só o link público pode falhar sem derrubar a resposta.
            if (i >= doLink) assert.deepEqual([agora.status, errosPg], [200, [codigo]], nome);
            else assert.ok(agora.status >= 500, `${nome}: ${agora.status} ${agora.texto.slice(0, 200)}`);
          }
        }
        assert.ok(engolidas.has("marketing/resumo"), "controle: a sugestão de datas captura o erro e a transação fica abortada");
      });

      await t.test("marketing, resumo: erro de SQL na sugestão de datas dá 500; agenda sem configuração continua 200 parcial", async () => {
        const p = PEDIDOS.find((x) => x.nome === "marketing, resumo")!;
        const combinados = (sql: string) => /FROM bloqueios_agenda/.test(sql);
        for (const versao of ["travada", "leitura"] as const) {
          const r = await comFalha(versao, p, "42501", combinados);
          assert.equal(r.status, 500, versao);
          assert.equal(JSON.parse(r.texto).codigo, "ERRO_INTERNO", versao);
          assert.deepEqual(errosPg, ["42501", "25P02"], `${versao}: o erro foi engolido, e a consulta seguinte achou a transação abortada`);
        }
        const ativas = (await fora.query<{ id: string }>("SELECT id::text FROM configuracao_agenda WHERE ativo")).rows.map((l) => l.id);
        await semGatilhos(b, [["UPDATE configuracao_agenda SET ativo = false WHERE id = ANY($1::uuid[])", [ativas]]]);
        try {
          const antes = await chamar("travada", p);
          const agora = await chamar("leitura", p);
          assert.deepEqual(agora, antes);
          assert.equal(agora.status, 200);
          const corpo = JSON.parse(agora.texto);
          assert.equal((corpo.data ?? corpo).sugestoes.disponivel, false);
          assert.deepEqual(errosPg, []);
        } finally { await semGatilhos(b, [["UPDATE configuracao_agenda SET ativo = true WHERE id = ANY($1::uuid[])", [ativas]]]); }
      });

      await t.test("atendimento: erro de SQL ao montar o link público só deixa o link indisponível", async () => {
        const p = PEDIDOS.find((x) => x.nome === "atendimento, conversa")!;
        const esperado = JSON.parse((await chamar("leitura", p)).texto);
        const controle = await comFalha("travada", p, "42501", (sql) => LINK_PUBLICO.test(sql));
        const r = await comFalha("leitura", p, "42501", (sql) => LINK_PUBLICO.test(sql));
        assert.deepEqual(r, controle, "mesma resposta da versão travada");
        assert.deepEqual(errosPg, ["42501"], "a falha do link não aborta a transação");
        const doLink = enviados.findIndex((sql) => LINK_PUBLICO.test(sql));
        assert.deepEqual(enviados.slice(doLink + 1), ["ROLLBACK TO SAVEPOINT link_publico", "SELECT 1 AS transacao_valida", "COMMIT"]);
        assert.equal(r.status, 200);
        esperado.data.wallE.linkPublico = { ok: false, motivo: "PAGINA_INDISPONIVEL" };
        assert.deepEqual(JSON.parse(r.texto), esperado);
        assert.equal((await chamar("leitura", p)).status, 200, "a conexão volta limpa");
      });

      await t.test("troca de empresa com a guarda real: a guarda espera a troca já em curso; a leitura não espera a que começa depois dela", async () => {
        const { carregar } = modulos.leitura;
        const { consultarSessao } = carregar("lib/autenticacao/service.ts") as typeof import("./service.ts");
        const { provarTenant } = carregar("lib/saas/provar-tenant.ts") as typeof import("../saas/provar-tenant.ts");
        const pid = async (c: Client) => Number((await c.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid);
        const [pidDaGuarda, pidDaTroca] = [await pid(fora), await pid(b)];
        const sessaoA = hashToken(ladoA.token);
        const voltar = () => semGatilhos(b, [["UPDATE sessoes_administrativas SET revogado_em = NULL WHERE token_hash = $1", [sessaoA]]]);
        /** As três primeiras idas de selecionarEmpresaAtiva, com as funções reais: trava usuário e sessão, prova B e revoga a sessão. */
        const comecarTroca = async () => {
          await b.query("BEGIN");
          const tx = { query: async (sql: string, valores: readonly unknown[] = []) => { const r = await b.query(sql, [...valores]); return { rows: r.rows, rowCount: r.rowCount }; } } as Parameters<typeof consultarSessao>[1] & object;
          const atual = await consultarSessao(ladoA.token, tx, true);
          await provarTenant(tx, { usuario_id: atual.usuario_id, papel: atual.papel }, ladoB.empresa);
          await b.query("UPDATE sessoes_administrativas SET revogado_em = clock_timestamp() WHERE id = $1", [atual.id]);
        };
        for (const p of POR_ROTA) {
          // Momento 1: a troca já segurava a sessão quando o GET chegou. A espera é da guarda; a transação de leitura nem abriu.
          for (const fim of ["COMMIT", "ROLLBACK"]) {
            await comecarTroca();
            let confirmada = false;
            try {
              const lendo = chamar("leitura", p);
              let esperando = false;
              for (let i = 0; i < 300 && !esperando; i++) {
                esperando = (await a.query<{ ok: boolean }>("SELECT $2::int = ANY(pg_blocking_pids($1::int)) AS ok", [pidDaGuarda, pidDaTroca])).rows[0].ok;
                if (!esperando) await new Promise((pronto) => setTimeout(pronto, 10));
              }
              const aberta = enviados.length;
              await b.query(fim);
              confirmada = fim === "COMMIT";
              const r = await lendo;
              assert.ok(esperando, `${p.nome}: a guarda não esperou`);
              assert.equal(aberta, 0, `${p.nome}: a espera não é na transação de leitura`);
              assert.equal(r.status, confirmada ? 403 : ok(p), `${p.nome}, ${fim}: ${r.texto.slice(0, 300)}`);
              if (confirmada && !p.metodo) assert.equal(JSON.parse(r.texto).codigo, p.rota === "atendimento" ? "ATENDIMENTO_SEM_ACESSO" : "TENANT_NAO_COMPROVADO", p.nome);
              semDadosDe(ladoB, r.texto, p.nome);
            } finally { if (confirmada) await voltar(); else await b.query("ROLLBACK"); }
          }
          // Momento 2: a troca começa logo depois do UPDATE da guarda e fica em curso até a resposta.
          const esperado = await chamar("leitura", p);
          for (const versao of ["leitura", "travada"] as const) {
            let comecou = false;
            let confirmada = false;
            await a.query("SET lock_timeout = '400ms'");
            try {
              const r = await chamar(versao, p, ladoA, { doPool: async (sql) => {
                if (comecou || !ATIVIDADE_DA_GUARDA.test(sql)) return;
                comecou = true;
                await comecarTroca();
              } });
              assert.ok(comecou, p.nome);
              if (versao === "travada") {
                assert.ok(errosPg.includes("55P03"), `${p.nome}: controle sem espera (${errosPg})`);
                continue;
              }
              assert.deepEqual(r, esperado, `${p.nome}: responde pela empresa da sessão, sem esperar`);
              assert.deepEqual(errosPg, [], p.nome);
              await b.query("COMMIT");
              confirmada = true;
              assert.equal((await chamar("leitura", p)).status, 401, `${p.nome}: confirmada a troca, a sessão não vale mais`);
            } finally {
              if (confirmada) await voltar(); else await b.query("ROLLBACK");
              await a.query("RESET lock_timeout");
            }
          }
        }
      });

      await t.test("(e) na transação de leitura o banco recusa escrita e FOR UPDATE (25006)", async () => {
        const recusas: string[] = [];
        for (const p of POR_ROTA) {
          let tentou = false;
          const r = await chamar("leitura", p, ladoA, { depois: async (sql) => {
            if (tentou || !VINCULO_LIDO.test(sql)) return;
            tentou = true;
            for (const comando of [`UPDATE empresas SET nome = nome WHERE id = '${ladoA.empresa}'`, `DELETE FROM marketing_campanhas WHERE empresa_id = '${ladoA.empresa}'`,
              `SELECT 1 FROM empresas WHERE id = '${ladoA.empresa}' FOR UPDATE`, `SELECT 1 FROM empresas WHERE id = '${ladoA.empresa}' FOR SHARE`]) {
              await a.query("SAVEPOINT tentativa");
              try { await a.query(comando); recusas.push(`aceitou: ${comando}`); }
              catch (erro) { recusas.push(String((erro as { code?: string }).code)); }
              await a.query("ROLLBACK TO SAVEPOINT tentativa");
            }
          } });
          assert.equal(r.status, ok(p), p.nome);
        }
        assert.deepEqual([...new Set(recusas)], ["25006"]);
        assert.equal(recusas.length, POR_ROTA.length * 4);
      });

      await t.test("painel geral e disponibilidade ficam travados: gravam ou travam, e na leitura dariam 25006", async () => {
        const { carregar } = modulos.leitura;
        const { withTenantLeitura } = carregar("lib/autenticacao/leitura-do-tenant.ts") as typeof import("./leitura-do-tenant.ts");
        const { consultarSessao } = carregar("lib/autenticacao/service.ts") as typeof import("./service.ts");
        const { painelGeral } = carregar("lib/financeiro/servico.ts") as typeof import("../financeiro/servico.ts");
        const { podeResolverBloqueioLegado } = carregar("lib/disponibilidade/bloqueios-legados.ts") as typeof import("../disponibilidade/bloqueios-legados.ts");
        const categorias = async () => Number((await fora.query<{ n: string }>("SELECT count(*) AS n FROM financeiro_categorias WHERE empresa_id = $1::uuid", [ladoA.empresa])).rows[0].n);
        const recusado = (erro: { code?: string }) => erro.code === "25006";
        assert.equal(await categorias(), 0);
        const sessao = await consultarSessao(ladoA.token);
        await assert.rejects(withTenantLeitura(sessao, ladoA.token, null, (tx, tenant) => painelGeral(tx, tenant.empresaComprovada, dia(0), true)), recusado);
        await assert.rejects(withTenantLeitura(sessao, ladoA.token, null, (tx) => podeResolverBloqueioLegado(tx, gestor)), recusado);
        // As duas rotas reais, como estão: respondem com os dados da empresa, e o painel grava as categorias.
        const abrir = async (rota: string, q = "") => {
          const modulo = carregar(`app/api/admin/${rota}/route.ts`) as Modulo;
          const r = await modulo.GET(new NextRequest(`${ORIGEM}/api/admin/${rota}${q}`, { headers: { host: "localhost:3000", cookie: `kidmais_admin_dev=${ladoA.token}`, ...cabecalhoVersaoFinanceira() } }));
          const texto = await r.text();
          assert.equal(r.status, 200, `${rota}${q}: ${texto.slice(0, 300)}`);
          semDadosDe(ladoB, texto, rota);
          return texto;
        };
        await abrir("dashboard");
        assert.ok(await categorias() > 0, "a rota do painel deixou de gravar as categorias: reavaliar a exclusão dela");
        enviados = [];
        assert.equal(JSON.parse(await abrir("disponibilidade", `?data=${FESTA}&preReservas=1&pacote=completa`)).preReservas.length, 1);
        assert.match(enviados.join("\n"), /FOR SHARE OF d/, "a disponibilidade deixou de travar a concessão: reavaliar a exclusão dela");
      });
    });
  } finally {
    g.__kidmaisPgPool = poolAnterior;
    aplicarAmbiente(ambienteAnterior);
  }
});
