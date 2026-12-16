import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { conectarDescartavel } from "../comercial/postgres-descartavel.ts";
import { estadoDosCanais, testarEndereco } from "./canais.ts";
import { cod, empresa, executor, SENHA_FALSA } from "./harness-postgres.ts";

/**
 * Canais de aquisição no PostgreSQL DESCARTÁVEL (modelo 162): estado real por empresa e teste de endereço somente
 * leitura. Dados sintéticos; tudo numa transação desfeita no fim. Nenhuma rede.
 */
test("Canais: estado real, teste do endereço, isolamento A×B e nada gravado", { timeout: 120_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel") { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const c = await conectarDescartavel(), tx = executor(c);
  const BASE = "http://127.0.0.1:3000";
  const env = { NODE_ENV: "test", SITE_URL: BASE, MARKETING_SITES_PUBLICOS: "true", MARKETING_DOMINIOS_PERSONALIZADOS: "true", MARKETING_DOMINIO_SIMULADO_SERVIR: "true",
    KIDMAIS_DEPLOY_ENV: "staging" } as unknown as NodeJS.ProcessEnv;
  const id = async (sql: string, v: unknown[]) => (await c.query<{ id: string }>(sql, v)).rows[0].id;
  const contagem = async () => (await c.query(`SELECT (SELECT count(*) FROM marketing_eventos)::int AS eventos, (SELECT count(*) FROM marketing_whatsapp_protocolos)::int AS protocolos,
    (SELECT count(*) FROM marketing_atribuicoes)::int AS atribuicoes, (SELECT count(*) FROM whatsapp_atendimento_origens)::int AS origens`)).rows[0];
  try {
    await c.query("BEGIN");
    const usuario = await id(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Canais', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id::text`, [`${cod("u")}@marketing.test`, SENHA_FALSA]);
    const conteudo = (whatsapp: string, formulario = true, botaoWhatsapp = true) => JSON.stringify({ contato: { whatsapp, botaoWhatsapp }, formulario: { ativo: formulario } });
    const montar = async (nome: string, whatsapp: string, dominio: string) => {
      const e = await empresa(c, nome), slug = cod("site-");
      const u1 = await id(`INSERT INTO estabelecimentos (empresa_id, codigo, nome, status) VALUES ($1::uuid, $2, 'Unidade 1', 'SUSPENSO') RETURNING id::text`, [e, cod("un-")]);
      const u2 = await id(`INSERT INTO estabelecimentos (empresa_id, codigo, nome, status) VALUES ($1::uuid, $2, 'Unidade 2', 'SUSPENSO') RETURNING id::text`, [e, cod("un-")]);
      const site = await id(`INSERT INTO marketing_sites (empresa_id, estabelecimento_id, slug, rascunho, criado_por, atualizado_por) VALUES ($1::uuid, $4::uuid, $2, '{}', $3::uuid, $3::uuid) RETURNING id::text`, [e, slug, usuario, u1]);
      const versao = await id(`INSERT INTO marketing_site_versoes (empresa_id, site_id, numero, conteudo, publicado_por) VALUES ($1::uuid, $2::uuid, 1, $3::jsonb, $4::uuid) RETURNING id::text`,
        [e, site, conteudo(whatsapp), usuario]);
      await c.query(`UPDATE marketing_sites SET estado = 'PUBLICADO', versao_publicada_id = $2::uuid, publicado_em = now() WHERE id = $1::uuid`, [site, versao]);
      await c.query(`INSERT INTO marketing_dominios (empresa_id, site_id, host, principal, status, token_verificacao, verificado_em, ativado_em, criado_por) VALUES ($1::uuid, $2::uuid, $3, true, 'ATIVO', $4, now(), now(), $5::uuid)`,
        [e, site, dominio, randomUUID().replace(/-/g, ""), usuario]);
      const campanha = async (codigo: string, status = "ATIVA", unidade: string | null = null) => id(`INSERT INTO marketing_campanhas (empresa_id, estabelecimento_id, codigo, nome, canal, origem_codigo, inicio, utm_source, utm_medium, status, arquivada_em, criada_por, atualizada_por)
        VALUES ($1::uuid, $4::uuid, $2, 'Campanha ' || $2, 'GOOGLE', 'GOOGLE', current_date, 'google', 'cpc', $3, CASE WHEN $3 = 'ARQUIVADA' THEN now() END, $5::uuid, $5::uuid) RETURNING id::text`, [e, codigo, status, unidade, usuario]);
      return { e, slug, site, versao, u1, u2, dominio, campanha };
    };
    const A = await montar("Buffet canais A", "(61) 98000-0262", `${cod("a")}.buffet-a.com.br`), B = await montar("Buffet canais B", "(61) 98000-0263", `${cod("b")}.buffet-b.com.br`);
    const aberta = await A.campanha("camp-aberta"); await A.campanha("camp-pausada", "PAUSADA"); await A.campanha("camp-arquivada", "ARQUIVADA"); await A.campanha("camp-unidade2", "ATIVA", A.u2); await B.campanha("camp-de-b");
    const piloto = { ...env, WHATSAPP_ATENDIMENTO_RECEIVE_ENABLED: "true", WHATSAPP_ATENDIMENTO_RECEPCAO_META: "true", WHATSAPP_ATENDIMENTO_EMPRESA_ID: A.e, WHATSAPP_ATENDIMENTO_MULTIEMPRESA: "false", WHATSAPP_ATENDIMENTO_RECEPTOR: "staging" } as NodeJS.ProcessEnv;
    const testar = (endereco: string, empresaId = A.e, ambiente: NodeJS.ProcessEnv = piloto) => testarEndereco(tx, empresaId, endereco, ambiente);

    await t.test("estado: sem conexão, o número do site não é atendido; com a conexão, é; só dados da própria empresa", async () => {
      let d = await estadoDosCanais(tx, A.e, env);
      assert.deepEqual(d.whatsapp, { conectado: false, recebe: false, rastreio: true });
      assert.deepEqual(d.sites.map((s) => [s.slug, s.publicado, s.whatsapp]), [[A.slug, true, "NAO_ATENDIDO"]]);
      assert.deepEqual(d.campanhas.map((x) => x.codigo).filter((x) => x === "camp-de-b"), []);
      assert.equal(d.campanhas.find((x) => x.codigo === "camp-aberta")?.link, `${BASE}/s/${A.slug}/c/camp-aberta`);
      assert.deepEqual(d.chegadas, { anuncioMeta: null, site: null });
      await c.query(`INSERT INTO whatsapp_conexoes(ambiente,empresa_id,meta_app_id,business_id,waba_id,phone_number_id,numero_exibicao,nome_verificado,coexistencia_confirmada,status,escopos,credencial_cifrada,credencial_iv,credencial_tag,credencial_chave_versao,token_tipo,token_expira_em,meta_validada_em,criada_por_usuario_id,sessao_referencia_id,criada_em,atualizada_em)
        SELECT 'STAGING',$1::uuid,'1622943079270352','1591095999057604','2000000262','3000000262','+55 61 98000-0262','Buffet sintético',true,'CONFIGURADA',ARRAY['whatsapp_business_messaging'],decode(repeat('ab',32),'hex'),decode(repeat('cd',12),'hex'),decode(repeat('ef',16),'hex'),1,'bearer',NULL,agora,$2::uuid,$3::uuid,agora,agora FROM (SELECT clock_timestamp() AS agora) i`, [A.e, usuario, randomUUID()]);
      d = await estadoDosCanais(tx, A.e, env);
      assert.deepEqual([d.whatsapp.conectado, d.whatsapp.recebe, d.sites[0].whatsapp], [true, false, "SEM_RECEPCAO"], "conectado sem a recepção ligada não diz que recebe");
      d = await estadoDosCanais(tx, A.e, piloto);
      assert.deepEqual([d.whatsapp.recebe, d.sites[0].whatsapp], [true, "ATENDIDO"]);
      assert.equal((await testar(`${BASE}/s/${A.slug}/c/camp-aberta`, A.e, env)).whatsapp, "SEM_RECEPCAO", "o teste também não promete conversa que não chega");
      // Número do Gupshup na piloto: vale a recepção geral, sem depender da Meta.
      const gupshup = { ...piloto, WHATSAPP_ATENDIMENTO_RECEPCAO_META: "false", GUPSHUP_SOURCE: "5561980000262" } as NodeJS.ProcessEnv;
      assert.equal((await estadoDosCanais(tx, A.e, gupshup)).sites[0].whatsapp, "ATENDIDO");
      assert.equal((await estadoDosCanais(tx, A.e, { ...gupshup, WHATSAPP_ATENDIMENTO_RECEIVE_ENABLED: "false" } as NodeJS.ProcessEnv)).sites[0].whatsapp, "SEM_RECEPCAO");
      assert.equal((await estadoDosCanais(tx, A.e, { ...piloto, WHATSAPP_ATENDIMENTO_EMPRESA_ID: B.e } as NodeJS.ProcessEnv)).whatsapp.recebe, false, "fora do modo multiempresa só a piloto recebe");
      assert.equal((await estadoDosCanais(tx, B.e, env)).whatsapp.conectado, false, "a conexão de A não aparece em B");
    });

    await t.test("multiempresa: só diz que recebe quem a recepção também aceita (empresa ativa e plano)", async () => {
      const multi = { ...piloto, WHATSAPP_ATENDIMENTO_EMPRESA_ID: B.e, WHATSAPP_ATENDIMENTO_MULTIEMPRESA: "true" } as NodeJS.ProcessEnv;
      const ler = async (ambiente = multi) => { const d = await estadoDosCanais(tx, A.e, ambiente); return [d.whatsapp.recebe, d.sites[0].whatsapp]; };
      assert.deepEqual(await ler(), [false, "SEM_RECEPCAO"], "sem plano com atendimento, a recepção recusa");
      await c.query("SAVEPOINT direito");
      await c.query("INSERT INTO assinatura_isencoes (empresa_id, documento_verificado, motivo, concedida_por) VALUES ($1, '11222333000181', 'Isenção sintética canais', $2)", [A.e, usuario]);
      assert.deepEqual(await ler(), [true, "ATENDIDO"]);
      assert.equal((await ler({ ...multi, WHATSAPP_ATENDIMENTO_MULTIEMPRESA: "false" } as NodeJS.ProcessEnv))[0], false);
      await c.query("UPDATE empresas SET status = 'SUSPENSA' WHERE id = $1", [A.e]);
      assert.equal((await ler())[0], false, "empresa suspensa não recebe");
      assert.equal((await ler(piloto))[0], false, "nem a piloto");
      await c.query("ROLLBACK TO SAVEPOINT direito");
    });

    await t.test("formulário desativado: o teste não promete pedido que não tem por onde chegar", async () => {
      const link = `${BASE}/s/${A.slug}/c/camp-aberta`;
      const publicar = (formulario: boolean, botao: boolean) => c.query("UPDATE marketing_site_versoes SET conteudo = $2::jsonb WHERE id = $1::uuid", [A.versao, conteudo("(61) 98000-0262", formulario, botao)]);
      await c.query("SAVEPOINT formulario");
      await c.query("SET LOCAL session_replication_role = replica");
      assert.equal((await estadoDosCanais(tx, A.e, piloto)).sites[0].formulario, true);
      await publicar(false, true);
      assert.equal((await estadoDosCanais(tx, A.e, piloto)).sites[0].formulario, false);
      let r = await testar(link); assert.deepEqual([r.situacao, r.formulario, r.whatsapp], ["LIGADO", "DESATIVADO", "CAMPANHA"], "o WhatsApp ainda registra");
      r = await testar(link, A.e, env); assert.deepEqual([r.situacao, r.formulario, r.whatsapp], ["SEM_DESTINO", "DESATIVADO", "SEM_RECEPCAO"]);
      await publicar(false, false);
      r = await testar(link); assert.deepEqual([r.situacao, r.formulario, r.whatsapp, r.campanha?.nome], ["SEM_DESTINO", "DESATIVADO", "SEM_BOTAO", "Campanha camp-aberta"]);
      r = await testar(`${BASE}/s/${A.slug}`); assert.equal(r.situacao, "SEM_DESTINO", "sem formulário nem botão, nenhum endereço deste site traz contato");
      await publicar(true, false);
      r = await testar(link); assert.deepEqual([r.situacao, r.formulario, r.whatsapp], ["LIGADO", "CAMPANHA", "SEM_BOTAO"]);
      await c.query("ROLLBACK TO SAVEPOINT formulario");
    });

    await t.test("teste do endereço: campanha, Google, sem campanha, lixo, domínio próprio e unidade", async () => {
      const antes = await contagem();
      const link = `${BASE}/s/${A.slug}/c/camp-aberta`;
      let r = await testar(`${link}?gclid=Cj0segredo262&utm_campaign=outra&lixo=1`);
      assert.deepEqual([r.situacao, r.campanha?.nome, r.formulario, r.whatsapp], ["LIGADO", "Campanha camp-aberta", "CAMPANHA", "CAMPANHA"]);
      assert.deepEqual([r.reconhecidos, r.descartados], [["gclid"], ["utm_campaign", "lixo"]]);
      assert.doesNotMatch(JSON.stringify(r), /Cj0segredo262|outra/, "valores nunca voltam");
      r = await testar(`${BASE}/s/${A.slug}?kc=camp-aberta&constructor=1&toString=1&utm_source=x`); assert.deepEqual([r.reconhecidos, r.descartados], [["kc", "utm_source"], ["constructor", "toString"]], "nome herdado de objeto não é parâmetro reconhecido");
      r = await testar(`${link}?constructor=1`); assert.deepEqual([r.reconhecidos, r.descartados], [[], ["constructor"]]);
      r = await testar(`${BASE}/s/${A.slug}?kc=camp-aberta&gad_source=1`); assert.equal(r.situacao, "LIGADO");
      r = await testar(`${BASE}/s/${A.slug}?gad_campaignid=55501&gad_source=1`);
      assert.deepEqual([r.situacao, r.formulario, r.whatsapp, r.campanha], ["SO_GOOGLE", "SEM_ORIGEM", "GOOGLE", null]);
      r = await testar(`${BASE}/s/${A.slug}?fbclid=abc&gad_source=1`); assert.deepEqual([r.situacao, r.whatsapp], ["SEM_CAMPANHA", "SEM_ORIGEM"]);
      r = await testar(`${BASE}/s/${A.slug}/c/camp-arquivada`); assert.deepEqual([r.situacao, r.campanha], ["SEM_CAMPANHA", null]);
      r = await testar(`${BASE}/s/${A.slug}/c/camp-pausada`); assert.deepEqual([r.situacao, r.campanha?.status], ["LIGADO", "PAUSADA"]);
      r = await testar(`${BASE}/s/${A.slug}/c/camp-unidade2`); assert.deepEqual([r.formulario, r.whatsapp], ["CAMPANHA", "SEM_ORIGEM"], "campanha de outra unidade não vale no WhatsApp deste site");
      r = await testar(`https://${A.dominio}/c/camp-aberta`); assert.equal(r.situacao, "LIGADO");
      r = await testar(`${A.dominio}/c/camp-aberta`); assert.equal(r.situacao, "LIGADO", "sem https://");
      r = await testar(link, A.e, { ...piloto, MARKETING_SITES_PUBLICOS: "false" } as NodeJS.ProcessEnv); assert.equal(r.situacao, "FORA_DO_AR");
      r = await testar(`https://${A.dominio}/`, A.e, { ...piloto, MARKETING_DOMINIOS_PERSONALIZADOS: "false" } as NodeJS.ProcessEnv); assert.equal(r.situacao, "FORA_DO_AR");
      assert.deepEqual(await contagem(), antes, "testar não grava evento, protocolo, atribuição nem chegada");
    });

    await t.test("isolamento: endereço de outra empresa é igual a endereço inexistente", async () => {
      const inexistente = await testar(`${BASE}/s/nao-existe/c/camp-de-b`);
      assert.equal(inexistente.situacao, "NAO_RECONHECIDO");
      for (const e of [`${BASE}/s/${B.slug}/c/camp-de-b`, `https://${B.dominio}/c/camp-de-b`, `https://wa.me/5561980000262`, `${BASE}/admin/marketing`]) assert.deepEqual(await testar(e), inexistente, e);
      const doOutro = await testar(`${BASE}/s/${A.slug}/c/camp-de-b`);
      assert.deepEqual([doOutro.situacao, doOutro.campanha], ["SEM_CAMPANHA", null]);
      for (const e of ["javascript:alert(1)", "http://", "https://u:s@x.com.br/"]) assert.equal((await testar(e)).situacao, "NAO_RECONHECIDO", e);
    });

    await t.test("último clique e chegadas vêm do banco, só da própria empresa", async () => {
      await c.query(`INSERT INTO marketing_eventos (empresa_id, site_id, campanha_id, tipo) VALUES ($1::uuid, $2::uuid, $3::uuid, 'CLIQUE_LINK_CAMPANHA')`, [A.e, A.site, aberta]);
      const d = await estadoDosCanais(tx, A.e, env);
      assert.deepEqual(d.campanhas.filter((x) => x.ultimoClique).map((x) => x.codigo), ["camp-aberta"]);
      assert.ok((await estadoDosCanais(tx, B.e, env)).campanhas.every((x) => !x.ultimoClique));
      const chegada = async (empresaId: string, ambiente: string, contato: string, vezes: number, dias = 0) => {
        const cv = await id("INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato) VALUES ($1::uuid, $2, $3) RETURNING id::text", [empresaId, ambiente, contato]);
        for (let i = 0; i < vezes; i++) {
          const m = await id("INSERT INTO whatsapp_atendimento_mensagens (conversa_id, empresa_id, ambiente, externa_id, direcao, texto, estado, versao_conversa) VALUES ($1::uuid, $2::uuid, $3, $4, 'ENTRADA', 'Oi', 'PROCESSADA', 1) RETURNING id::text", [cv, empresaId, ambiente, cod("wamid.")]);
          await c.query("INSERT INTO whatsapp_atendimento_origens (empresa_id, ambiente, conversa_id, mensagem_id, tipo, anuncio_id, recebida_em) VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'ANUNCIO_META', '123', clock_timestamp() - make_interval(days => $5::int))", [empresaId, ambiente, cv, m, dias]);
        }
      };
      await chegada(A.e, "staging", "5561900000270", 2); await chegada(A.e, "staging", "5561900000271", 1); await chegada(A.e, "staging", "5561900000272", 1, 31);
      await chegada(A.e, "production", "5561900000273", 1); await chegada(B.e, "staging", "5561900000274", 1);
      const total = async (e: string) => { const x = (await estadoDosCanais(tx, e, env)).chegadas; return [x.anuncioMeta?.total ?? 0, x.site]; };
      assert.deepEqual(await total(A.e), [2, null], "conversas dos últimos 30 dias, não mensagens; nem outro ambiente, nem outra empresa");
      assert.deepEqual(await total(B.e), [1, null]);
    });
  } finally { await c.query("ROLLBACK").catch(() => undefined); await c.end(); }
});
