import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { MensagemEmail } from "../../acessos/email.ts";
import { conectarDescartavel } from "../../comercial/postgres-descartavel.ts";
import { avisarLimitesPendentes } from "./aviso-limite.ts";
import { resumoDe } from "./aviso-equipe.ts";
import { carregarAtendimento, cod, withTransaction } from "./harness-postgres.ts";
import * as tetoReal from "./teto-mensal.ts";
import { usoDoMes } from "./uso-mes.ts";
import type { PortaWallE } from "./worker.ts";

/**
 * F2 do Wall-e no Essencial (29/12/2026): medidor, motivo do silêncio na lista e e-mails de 80% e 100% do limite do mês,
 * com serviço e worker REAIS no PostgreSQL descartável. Dados sintéticos; WhatsApp e e-mail simulados (nenhuma rede).
 *  U1 divisão Wall-e × equipe do mês, sem o eco do celular, e a mesma conta na lista; isolamento entre empresas;
 *  U2 80%: um e-mail por pessoa com acesso, uma vez, sem dado da família; U3 falha: repete só depois de 10 minutos, com
 *  o mesmo conteúdo e chave; U4 100% pela equipe: um e-mail; U5 acima de 100%: nada; U6 marca de
 *  outro mês ou fora do escopo não envia; o 80% pendente sai mesmo depois de 100%, nas duas conversas ou na mesma; prazo
 *  vencido desfaz a tentativa; U7 reserva desfeita não deixa marca; U8 motivos na lista; U9 marca que falha não desfaz a
 *  mensagem nem a contagem (Wall-e e painel); U10 sem vaga para o grupo, resposta revogada e envio recusado ou incerto;
 *  U11 o 100% espera o 80% da empresa, em conversas distintas; U12 dois workers não perdem a última tentativa nem trocam a ordem dos e-mails; U13 repetição
 *  com o mesmo conteúdo depois de mudar nome e endereço; U14 resposta vencida na fila; U15 total da recusa sob a trava.
 */
const ler = (f: string) => readFileSync(f, "utf8");
const MIGRATIONS = [
  ["database/migrations/20261001_060_whatsapp_atendimento.sql", "database/checks/20261001_060_postcheck.sql"],
  ["database/migrations/20261011_080_whatsapp_mensagens_prontas.sql", "database/checks/20261011_080_postcheck.sql"],
  ["database/migrations/20261011_081_whatsapp_prontas_midia.sql", "database/checks/20261011_081_postcheck.sql"],
  ["database/migrations/20261011_082_wall_e_atendimento.sql", "database/checks/20261011_082_postcheck.sql"],
].map(([up, post]) => [ler(up), ler(post)]);
const SENHA = `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`;
const MES = "to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM')";
const SEGREDO = "texto sintético da família Fulana";

test("F2: uso do mês, motivo do silêncio e e-mails de 80% e 100%, uma vez por mês e só para quem tem acesso", { timeout: 300_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel") { t.skip("opt-in ausente: harness PostgreSQL não executado"); return; }
  const tetoAntes = process.env.WHATSAPP_TETO_MENSAL_RESPOSTAS;
  delete process.env.WHATSAPP_TETO_MENSAL_RESPOSTAS;
  const c = await conectarDescartavel();
  const q = (sql: string, v: unknown[] = []) => c.query(sql, v);
  try {
    for (const [up, post] of MIGRATIONS) { await q(up); await q(post); }
    await q("SET kidmais.portao_135 = 'deploy-novo-live-sem-gravador-antigo'");
    await q(ler("database/migrations/20261123_135_whatsapp_consumo_mensal.sql"));
    const id = async (sql: string, v: unknown[]) => (await q(sql, v)).rows[0].id as string;
    const empresa = async (nome: string) => {
      const e = await id("INSERT INTO empresas (codigo, nome, status) VALUES ($1, $2, 'PROVISIONAMENTO') RETURNING id", [cod("al"), nome]);
      await q("UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid", [e]);
      return e;
    };
    const pessoa = async (e: string, papel: string) => {
      const email = `${cod("al")}@example.test`;
      const u = await id("INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Harness limite', $2, $3, true) RETURNING id", [email, SENHA, papel]);
      const m = await id("INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', clock_timestamp(), $3) RETURNING id", [e, u, papel]);
      await q("UPDATE memberships SET status = 'ATIVA' WHERE id = $1::uuid", [m]);
      return { u, email };
    };
    const A = await empresa("Buffet <Limite> sintético"), B = await empresa("Outra empresa sintética");
    const rep = await pessoa(A, "REPRESENTANTE_AUTORIZADO"), adm = await pessoa(A, "ADMINISTRATIVO"), saiu = await pessoa(A, "ADMINISTRATIVO");
    const sessao = { usuario_id: rep.u, papel: "REPRESENTANTE_AUTORIZADO" } as never;
    // A conta no limite (para ele, a piloto é B); o modo piloto do harness processa só A.
    const tetoA = { ...tetoReal, contaNoTeto: (e: string) => tetoReal.contaNoTeto(e, B) };
    const { servico, worker } = carregarAtendimento(A, "staging", {}, tetoA);
    await servico.salvarConfiguracao(sessao, { ativo: true, nome: "Buffet sintético", perguntas: [], limites: { respostasPor24h: 20 }, wallE: { ativo: true }, avisoEquipe: { emails: [rep.email, adm.email, saiu.email] } });
    await q("UPDATE usuarios_administrativos SET ativo = false WHERE id = $1", [saiu.u]);

    const emails: MensagemEmail[] = [], tentados: MensagemEmail[] = []; let falhar = false;
    const enviarEmail = async (m: MensagemEmail) => { tentados.push(m); if (falhar) throw Object.assign(new Error("fora"), { codigo: "EMAIL_INDISPONIVEL" }); emails.push(m); return { provedor: "arquivo" as const, idExterno: null }; };
    let partes = 1, envio: () => Promise<string> = async () => cod("gs-");
    const porta: PortaWallE = { responder: async () => ({ saidas: Array.from({ length: partes }, (_, i) => ({ texto: `Resposta sintética ${i}`, anexo: null, fontes: [] })), contexto: {} as never, passagem: null }) };
    const deps = { interpretar: async () => ({ intencao: "OUTRO" as const, perguntaId: null, data: null, convidados: null }), enviar: () => envio(), wallE: porta, avisoEquipe: { origem: () => "https://painel.exemplo.test", enviar: enviarEmail } };
    const processar = () => worker.processarLote(deps, { maxTarefas: 20 });
    let seq = 7000;
    const contato = () => `55619000${String(seq++).padStart(5, "0")}`;
    const receber = (x: string) => servico.receberEntrada({ id: cod("evt-"), app: "KidmaisManager", source: x, texto: SEGREDO, timestamp: Date.now(), nomePerfil: null });
    const conversa = async (x: string) => (await q("SELECT * FROM whatsapp_atendimento_conversas WHERE empresa_id = $1 AND contato = $2", [A, x])).rows[0];
    const fixar = (n: number, e = A) => q(`INSERT INTO whatsapp_atendimento_consumo_mensal (empresa_id, ambiente, mes, usadas) VALUES ($1, 'staging', ${MES}, $2) ON CONFLICT (empresa_id, ambiente, mes) DO UPDATE SET usadas = EXCLUDED.usadas`, [e, n]);
    const doLimite = () => emails.filter((m) => m.idempotencia?.startsWith("walle-limite/"));

    // U1 — medidor: total do consumo, divisão pelas mensagens do mês e a mesma conta na lista.
    const c1 = contato(); await receber(c1); await processar();
    let cv = await conversa(c1);
    await servico.controlarAtendimento(sessao, { acao: "assumir", conversaId: cv.id, versao: Number(cv.versao) });
    cv = await conversa(c1);
    await servico.controlarAtendimento(sessao, { acao: "enviar", conversaId: cv.id, versao: Number(cv.versao), texto: "Oi, equipe (sintético)." });
    await processar();
    await q(`INSERT INTO whatsapp_atendimento_mensagens (conversa_id, empresa_id, ambiente, direcao, texto, estado, versao_conversa, criada_em, fonte)
      VALUES ($1, $2, 'staging', 'SAIDA', 'eco do celular', 'ENTREGUE', $3, clock_timestamp(), '{"tipo":"APP_WHATSAPP"}'::jsonb), ($1, $2, 'staging', 'SAIDA', 'mês passado', 'ENTREGUE', $3, clock_timestamp() - interval '40 days', NULL)`, [cv.id, A, cv.versao]);
    const uso = await usoDoMes(c as never, A, "staging", true);
    assert.equal(uso?.usadas, 2, "U1: Wall-e e equipe somam");
    assert.deepEqual(uso?.divisao, { walle: 1, equipe: 1, apagadas: 0 }, "U1: sem o celular nem o mês passado");
    assert.deepEqual((await servico.listarAtendimento(sessao)).uso, uso, "U1: a lista traz o mesmo uso");
    assert.equal((await usoDoMes(c as never, B, "staging", true))?.usadas, 0, "U1: a outra empresa não soma");
    await fixar(5);
    assert.deepEqual((await usoDoMes(c as never, A, "staging", true))?.divisao, { walle: 1, equipe: 1, apagadas: 3 }, "U1: apagadas pela diferença");
    await fixar(1);
    assert.equal((await usoDoMes(c as never, A, "staging", true))?.divisao, null, "U1: soma maior que o total não vira divisão");

    // U3 e U2 — cruza 80% com o provedor fora: a marca espera 10 minutos e repete com a mesma chave e o mesmo texto.
    await fixar(799); falhar = true;
    const c2 = contato(); await receber(c2); await processar();
    const primeira = tentados.filter((m) => m.idempotencia?.startsWith("walle-limite/"));
    assert.equal(primeira.length, 2, "U3: tentou cada pessoa com acesso uma vez (a que saiu, não)");
    await processar();
    assert.equal(tentados.filter((m) => m.idempotencia?.startsWith("walle-limite/")).length, 2, "U3: não insiste antes de 10 minutos");
    falhar = false;
    const cv2 = await conversa(c2);
    assert.equal(cv2.contexto.avisoLimite.AVISO.nivel, "AVISO");
    const passar11min = (conversaId: string, nivel: string) => q(`UPDATE whatsapp_atendimento_conversas SET contexto = jsonb_set(contexto, ARRAY['avisoLimite', $2::text, 'destinos'], (SELECT jsonb_object_agg(k, v || jsonb_build_object('em', (clock_timestamp() - interval '11 minutes')::text)) FROM jsonb_each(contexto->'avisoLimite'->$2::text->'destinos') d(k, v))) WHERE id = $1`, [conversaId, nivel]);
    await passar11min(cv2.id, "AVISO");
    await processar(); await processar();
    assert.deepEqual(doLimite().map((m) => m.para).sort(), [rep.email, adm.email].sort(), "U2: um por pessoa com acesso");
    for (const m of doLimite()) {
      assert.deepEqual(m, primeira.find((p) => p.para === m.para), "U3: conteúdo e chave iguais na repetição");
      assert.doesNotMatch(JSON.stringify(m), new RegExp(`${SEGREDO}|${c2}|${c2.slice(-4)}`), "U2: nada da família");
      assert.match(m.texto, /800 das 1\.000/);
    }
    assert.equal((await conversa(c2)).contexto.avisoLimite.AVISO.estado, "FEITO");
    const c3 = contato(); await receber(c3); await processar();
    assert.equal(doLimite().length, 2, "U2: 801 não avisa de novo");

    // U4 e U5 — a equipe leva a 1.000 pelo painel: um e-mail de pausa por pessoa; 1.001 não repete.
    await fixar(999);
    let cv1 = await conversa(c1);
    await servico.controlarAtendimento(sessao, { acao: "enviar", conversaId: cv1.id, versao: Number(cv1.versao), texto: "Mais uma da equipe." });
    await processar();
    assert.equal(doLimite().length, 4, "U4: dois e-mails de pausa");
    assert.match(doLimite()[3].assunto, /pausado pelo limite do mês/);
    cv1 = await conversa(c1);
    await servico.controlarAtendimento(sessao, { acao: "enviar", conversaId: cv1.id, versao: Number(cv1.versao), texto: "Outra da equipe." });
    await processar();
    assert.equal(doLimite().length, 4, "U5: acima do limite, nada novo");

    // U6 — marcas que não podem sair, e a de 80% que ainda deve sair.
    const marcar = (extra: { nivel?: string; mes?: string; estado?: string; feitos?: string[]; destinos?: object }) => q("UPDATE whatsapp_atendimento_conversas SET contexto = contexto || jsonb_build_object('avisoLimite', jsonb_build_object($2::text, $3::jsonb)) WHERE id = $1", [cv2.id, extra.nivel ?? "LIMITE", JSON.stringify({ nivel: "LIMITE", mes: "2020-01", limite: 1000, aviso: 800, acaba: null, estado: "PENDENTE", destinos: {}, feitos: [], ...extra })]);
    const mesAtual = (await q(`SELECT ${MES} AS m`)).rows[0].m as string;
    await marcar({}); await processar();
    assert.equal((await conversa(c2)).contexto.avisoLimite.LIMITE.estado, "FEITO", "U6: mês passado encerra");
    await marcar({ mes: mesAtual, nivel: "AVISO" }); await processar();
    assert.deepEqual(doLimite().slice(4).map((m) => m.idempotencia?.split("/")[4]), ["AVISO", "AVISO"], "U6: 80% ainda pendente sai depois de 100%");
    await marcar({ mes: mesAtual });
    let passos = 0;
    const noPrazo = await avisarLimitesPendentes(withTransaction, "staging", enviarEmail, "https://x.test", { escopo: async () => ({ multi: false, piloto: A }), prazo: 1, relogio: () => passos++ });
    assert.deepEqual([noPrazo.enviados, noPrazo.falhas], [0, []], "U6: o prazo acabou na transação da tentativa: nada sai");
    assert.deepEqual((await conversa(c2)).contexto.avisoLimite.LIMITE.destinos, {}, "U6: a tentativa foi desfeita");
    const fora = await avisarLimitesPendentes(withTransaction, "staging", enviarEmail, "https://x.test", { escopo: async () => ({ multi: false, piloto: B }) });
    assert.equal(fora.enviados, 0, "U6: outra empresa não envia a marca de A");
    await marcar({ mes: mesAtual, estado: "FEITO" });

    // U7 — sem vaga: a reserva não acontece e nenhuma marca nasce; U8 — o motivo chega à lista só como código.
    const c4 = contato(); await receber(c4); await processar();
    const cv4 = await conversa(c4);
    assert.equal(cv4.contexto?.avisoLimite, undefined, "U7: sem marca");
    const lista = (await servico.listarAtendimento(sessao)).conversas;
    const da = (x: string) => lista.find((l) => l.contato === x)!;
    assert.deepEqual(da(c4).silencio?.motivos, ["LIMITE_MENSAL"], "U8: motivo do limite");
    assert.equal(da(c4).silencio?.pausaPedida, false);
    assert.doesNotMatch(JSON.stringify(da(c4).silencio), new RegExp(SEGREDO), "U8: sem texto da família");
    assert.deepEqual(da(c4).silencio?.limite, { causa: "MES_ATINGIDO", total: 1000, mes: mesAtual }, "U8: limite e mês da passagem");
    assert.deepEqual(Object.keys(da(c4)).filter((k) => k.startsWith("sil_")), [], "U8: colunas internas não vazam");

    // U6b — os dois cruzamentos na MESMA conversa, com o provedor fora: nenhum nível apaga o outro.
    const antes = doLimite().length, c5 = contato();
    falhar = true;
    await fixar(799); await receber(c5); await processar();
    await fixar(999); await receber(c5); await processar();
    const cv5 = await conversa(c5);
    assert.deepEqual([cv5.contexto.avisoLimite.AVISO.estado, cv5.contexto.avisoLimite.LIMITE.estado], ["PENDENTE", "PENDENTE"], "U6b: duas pendências");
    falhar = false; await processar();
    assert.equal(doLimite().length, antes, "U6b: na espera do 80%, o de 100% não passa na frente");
    await passar11min(cv5.id, "AVISO"); await processar(); await processar();
    assert.deepEqual(doLimite().slice(antes).map((m) => m.idempotencia?.split("/")[4]), ["AVISO", "AVISO", "LIMITE", "LIMITE"], "U6b: um de cada por pessoa, o de 80% antes");

    // U11 — o mesmo com os cruzamentos em conversas distintas.
    const antes11 = doLimite().length, c11 = contato(), c12 = contato(), niveis = (n: number) => doLimite().slice(n).map((m) => m.idempotencia?.split("/")[4]);
    falhar = true;
    await fixar(799); await receber(c11); await processar();
    await fixar(999); await receber(c12); await processar();
    falhar = false; await processar();
    assert.deepEqual(niveis(antes11), [], "U11: o de 100% espera");
    await passar11min((await conversa(c11)).id, "AVISO"); await processar();
    assert.deepEqual(niveis(antes11), ["AVISO", "AVISO", "LIMITE", "LIMITE"], "U11: ordem mantida");

    // U12 — última tentativa: enquanto um worker a reserva e perde o prazo, o outro não encerra a marca.
    const opcoes = { escopo: async () => ({ multi: false, piloto: A }) }, ha = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const pendente = (extra: object) => marcar({ mes: mesAtual, nivel: "AVISO", ...extra });
    // As duas marcas pendentes na mesma conversa; falta só rep, com a última tentativa de 80%.
    const duas = async () => {
      const base = { mes: mesAtual, limite: 1000, aviso: 800, acaba: null, estado: "PENDENTE", feitos: [resumoDe(adm.email)] };
      await q("UPDATE whatsapp_atendimento_conversas SET contexto = contexto || jsonb_build_object('avisoLimite', $2::jsonb) WHERE id = $1", [cv2.id, JSON.stringify({
        AVISO: { ...base, nivel: "AVISO", destinos: { [resumoDe(rep.email)]: { n: 2, em: ha(11), primeira: ha(60) } } }, LIMITE: { ...base, nivel: "LIMITE", destinos: {} } })]);
    };
    // O 1º worker para num ponto; o 2º roda inteiro `atraso` minutos à frente; o 1º volta com o prazo vencido ou não.
    // RESERVA: logo depois dela. DESPACHO: gravado, antes de ler o prazo. PROVEDOR: depois da última leitura do prazo.
    const corrida = async (parada: "RESERVA" | "DESPACHO" | "PROVEDOR", atraso: number, vence: boolean) => {
      await duas();
      const inicio = doLimite().length;
      let noMeio: unknown[] = [];
      const outro = async () => {
        const r = await avisarLimitesPendentes(withTransaction, "staging", enviarEmail, "https://x.test", { ...opcoes, agora: () => new Date(Date.now() + atraso * 60_000) });
        assert.deepEqual(r.falhas, []);
        noMeio = [(await conversa(c2)).contexto.avisoLimite.AVISO.estado, niveis(inicio)];
      };
      const n = async () => (await conversa(c2)).contexto.avisoLimite.AVISO.destinos[resumoDe(rep.email)].n;
      const r = await avisarLimitesPendentes(async (f) => {
        const v = await withTransaction(f as never);
        if (!noMeio.length && (parada === "RESERVA" || (parada === "DESPACHO" && await n() === 3))) await outro();
        return v as never;
      }, "staging", async (m) => { if (!noMeio.length) await outro(); return enviarEmail(m); }, "https://x.test", { ...opcoes, prazo: 1, relogio: () => (noMeio.length && vence ? 1 : 0) });
      assert.deepEqual(r.falhas, []);
      return { noMeio, aviso: (await conversa(c2)).contexto.avisoLimite.AVISO.estado, n: await n(), sairam: niveis(inicio), inicio };
    };
    const terminar = async (inicio: number) => { await avisarLimitesPendentes(withTransaction, "staging", enviarEmail, "https://x.test", opcoes); return niveis(inicio); };
    for (const parada of ["RESERVA", "DESPACHO", "PROVEDOR"] as const) for (const atraso of [0, 11]) for (const vence of [true, false]) {
      const r = await corrida(parada, atraso, vence), caso = `U12: ${parada}, ${atraso} min, prazo ${vence ? "vencido" : "em dia"}`;
      // Só a reserva abandonada passa ao outro worker, que envia os dois; com a trava, ele não encerra nem envia nada.
      const assumiu = parada === "RESERVA" && atraso === 11;
      assert.deepEqual(r.noMeio, assumiu ? ["FEITO", ["AVISO", "LIMITE"]] : ["PENDENTE", []], caso);
      if (!assumiu && vence && parada !== "PROVEDOR") assert.deepEqual([r.aviso, r.n, r.sairam], ["PENDENTE", 2, []], `${caso}: a última tentativa volta`);
      assert.deepEqual(await terminar(r.inicio), ["AVISO", "LIMITE"], `${caso}: um de cada, o de 80% antes`);
    }
    // Duas pessoas reservadas por workers diferentes: quem encontra a trava ocupada devolve a vez e termina, sem esperar.
    await pendente({});
    const antesDuas = doLimite().length;
    let liberarEnvio = () => {}, naRede = () => {}, reservou = () => {};
    const enviando = new Promise<void>((ok) => { naRede = ok; }), rede = new Promise<void>((ok) => { liberarEnvio = ok; }), reservada = new Promise<void>((ok) => { reservou = ok; });
    let primeiro: Promise<unknown> | null = null, voltas = 0;
    const segundo = avisarLimitesPendentes(async (f) => {
      const r = await withTransaction(f as never);
      if (++voltas === 1) {
        // O 2º já reservou uma pessoa; só agora o 1º reserva a outra, pega a trava e para dentro do provedor.
        reservou();
        primeiro = avisarLimitesPendentes(withTransaction, "staging", async (m) => { naRede(); await rede; return enviarEmail(m); }, "https://x.test", { ...opcoes, maximo: 1 });
        await enviando;
      }
      return r as never;
    }, "staging", enviarEmail, "https://x.test", opcoes);
    await reservada;
    let prazoTeste: NodeJS.Timeout | undefined;
    const fimSegundo = await Promise.race([segundo, new Promise<"ESPEROU">((ok) => { prazoTeste = setTimeout(() => ok("ESPEROU"), 8000); })]);
    clearTimeout(prazoTeste);
    const durante = (await conversa(c2)).contexto.avisoLimite.AVISO;
    liberarEnvio(); await primeiro; await segundo;
    assert.deepEqual(fimSegundo, { enviados: 0, falhas: [] }, "U12: com a trava ocupada, o 2º worker termina sem esperar");
    assert.deepEqual([durante.estado, Object.values(durante.destinos).map((d) => (d as { n: number }).n)], ["PENDENTE", [1]], "U12: a vez dele foi devolvida sem gastar tentativa");
    assert.equal(doLimite().length, antesDuas + 1);
    await avisarLimitesPendentes(withTransaction, "staging", enviarEmail, "https://x.test", opcoes);
    assert.deepEqual(doLimite().slice(antesDuas).map((m) => m.para).sort(), [rep.email, adm.email].sort(), "U12: o lote seguinte atende a pessoa que faltou");
    // Primeira tentativa (n=0): a reserva recente de um worker também segura o outro.
    await pendente({ feitos: [resumoDe(adm.email)], destinos: { [resumoDe(rep.email)]: { n: 0, em: ha(1) } } });
    assert.equal((await avisarLimitesPendentes(withTransaction, "staging", enviarEmail, "https://x.test", opcoes)).enviados, 0, "U12: primeira reserva recente espera");
    assert.equal((await conversa(c2)).contexto.avisoLimite.AVISO.estado, "PENDENTE");
    await pendente({ feitos: [resumoDe(adm.email)], destinos: { [resumoDe(rep.email)]: { n: 0, em: ha(11) } } });
    assert.equal((await avisarLimitesPendentes(withTransaction, "staging", enviarEmail, "https://x.test", opcoes)).enviados, 1, "U12: primeira reserva abandonada volta");

    // U13 — aceito sem confirmação e, antes da repetição, a empresa muda de nome e o painel de endereço.
    await pendente({ feitos: [resumoDe(adm.email)] });
    const aceitos: MensagemEmail[] = [], semConfirmar = async (m: MensagemEmail) => { aceitos.push(m); if (aceitos.length === 1) throw new Error("queda depois do aceite"); return { provedor: "arquivo" as const, idExterno: null }; };
    await avisarLimitesPendentes(withTransaction, "staging", semConfirmar, "https://antes.test", opcoes);
    await q("UPDATE empresas SET nome = 'Nome novo sintético' WHERE id = $1::uuid", [A]);
    await passar11min(cv2.id, "AVISO");
    await avisarLimitesPendentes(withTransaction, "staging", semConfirmar, "https://depois.test", opcoes);
    assert.equal(aceitos.length, 2); assert.deepEqual(aceitos[1], aceitos[0], "U13: conteúdo idêntico com a mesma chave");
    await marcar({ mes: mesAtual, estado: "FEITO" });

    // U15 — a última vaga disputada não muda o total que a recusa informa.
    await fixar(999);
    const x1 = await conectarDescartavel({ travar: false }), x2 = await conectarDescartavel({ travar: false });
    try {
      await x1.query("BEGIN"); await x1.query("SAVEPOINT s");
      let outra: Promise<boolean> | null = null, recusa: unknown = null;
      const tx1 = { query: async (sql: string, v: unknown[] = []) => {
        const r = await x1.query(sql, v);
        if (/INSERT INTO/.test(sql)) { outra = tetoReal.reservarConsumo(x2 as never, A, "staging", 1, 1000); await new Promise((ok) => setTimeout(ok, 300)); }
        return r;
      } };
      assert.equal(await tetoReal.reservarConsumo(tx1 as never, A, "staging", 2, 1000, undefined, (r) => { recusa = r; }), false);
      assert.deepEqual(recusa, { mes: mesAtual, usadas: 999 }, "U15: total sob a trava");
      await x1.query("ROLLBACK TO SAVEPOINT s"); await x1.query("COMMIT");
      assert.equal(await outra!, true, "U15: a outra conversa leva a última vaga depois");
    } finally { await x1.end(); await x2.end(); }

    // U15b — grupo maior que o próprio limite: vale o total da instrução que recusou, não o de depois.
    await fixar(0);
    let recusaMenor: unknown = null;
    const depois = { query: async (sql: string, v: unknown[] = []) => { const r = await q(sql, v); if (/INSERT INTO/.test(sql)) await tetoReal.reservarConsumo(c as never, A, "staging", 1, 1); return r; } };
    assert.equal(await tetoReal.reservarConsumo(depois as never, A, "staging", 2, 1, undefined, (r) => { recusaMenor = r; }), false);
    assert.deepEqual(recusaMenor, { mes: mesAtual, usadas: 0 }, "U15b");

    // U9 — a gravação da marca falha no banco: a resposta, a contagem e o envio da equipe ficam.
    const usadas = async () => (await q(`SELECT usadas FROM whatsapp_atendimento_consumo_mensal WHERE empresa_id = $1 AND ambiente = 'staging' AND mes = ${MES}`, [A])).rows[0].usadas as number;
    const saidas = async (x: string) => Number((await q("SELECT count(*) AS n FROM whatsapp_atendimento_mensagens WHERE conversa_id = $1 AND direcao = 'SAIDA'", [(await conversa(x)).id])).rows[0].n);
    await q(`CREATE FUNCTION f2_recusa_marca() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
      IF NEW.contexto->'avisoLimite' IS DISTINCT FROM OLD.contexto->'avisoLimite' THEN RAISE EXCEPTION 'marca recusada' USING ERRCODE = '57014'; END IF; RETURN NEW; END $f$`);
    await q("CREATE TRIGGER f2_recusa_marca BEFORE UPDATE ON whatsapp_atendimento_conversas FOR EACH ROW EXECUTE FUNCTION f2_recusa_marca()");
    const c6 = contato(); await fixar(799); await receber(c6); await processar();
    assert.deepEqual([await usadas(), await saidas(c6), (await conversa(c6)).contexto?.avisoLimite], [800, 1, undefined], "U9: Wall-e responde e conta sem a marca");
    await fixar(999);
    cv1 = await conversa(c1); const da1 = await saidas(c1);
    await servico.controlarAtendimento(sessao, { acao: "enviar", conversaId: cv1.id, versao: Number(cv1.versao), texto: "Equipe com a marca falhando." });
    assert.deepEqual([await usadas(), await saidas(c1)], [1000, da1 + 1], "U9: painel idem");
    await q("DROP TRIGGER f2_recusa_marca ON whatsapp_atendimento_conversas"); await q("DROP FUNCTION f2_recusa_marca()");

    // U10 — por que esta conversa parou, sem dizer que o mês acabou quando não acabou.
    const sinalDe = async (x: string) => (await servico.listarAtendimento(sessao)).conversas.find((l) => l.contato === x)!.silencio!;
    await processar(); await fixar(999); partes = 2;
    const c7 = contato(); await receber(c7); await processar(); partes = 1;
    assert.deepEqual((await sinalDe(c7)).limite, { causa: "SEM_VAGA", total: 1000, mes: mesAtual }, "U10: não cabia, e sobra uma");
    assert.equal(await usadas(), 999);
    // U14 — a resposta espera mais de 15 minutos na fila: não sai, e a conversa explica até a família escrever de novo.
    await fixar(10);
    const c14 = contato(); await receber(c14); await worker.processarLote(deps, { maxTarefas: 1 });
    await q("UPDATE whatsapp_atendimento_mensagens SET criada_em = clock_timestamp() - interval '16 minutes' WHERE conversa_id = $1 AND direcao = 'SAIDA' AND estado = 'PENDENTE'", [(await conversa(c14)).id]);
    await processar();
    assert.deepEqual([(await conversa(c14)).estado, (await sinalDe(c14)).respostaVencida], ["IA", true], "U14: vencida");
    await receber(c14); await processar();
    assert.deepEqual([(await conversa(c14)).estado, (await sinalDe(c14)).respostaVencida], ["IA", false], "U14: a entrada nova supera o sinal");
    // U14b — vence entre a reserva e o despacho, com a contagem do mês indisponível.
    const c15 = contato(); await receber(c15); await worker.processarLote(deps, { maxTarefas: 1 });
    const cv15 = await conversa(c15);
    const saida15 = async (tx: { query: (sql: string, v: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> }) => (await tx.query("SELECT estado FROM whatsapp_atendimento_mensagens WHERE conversa_id = $1 AND direcao = 'SAIDA'", [cv15.id])).rows[0]?.estado;
    let noDespacho = 0;
    const semConta = carregarAtendimento(A, "staging", {}, { ...tetoA, tem135: async (tx: never) => {
      // Só no despacho a saída já está PROCESSANDO: o relógio avança aqui, nunca antes da reserva.
      if (!noDespacho && await saida15(tx) === "PROCESSANDO") { noDespacho++; t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 16 * 60_000 }); }
      return false;
    } }).worker;
    try { await semConta.processarLote(deps, { maxTarefas: 1 }); } finally { t.mock.timers.reset(); }
    assert.equal(noDespacho, 1, "U14b: a saída chegou ao despacho dentro do prazo");
    assert.equal(await saida15(c as never), "CANCELADA");
    assert.deepEqual([(await conversa(c15)).estado, (await sinalDe(c15)).respostaVencida], ["IA", true], "U14b: vencida no despacho");
    const c8 = contato(); await receber(c8); await worker.processarLote(deps, { maxTarefas: 1 });
    await servico.salvarConfiguracao(sessao, { ativo: true, nome: "Buffet sintético novo", perguntas: [], limites: { respostasPor24h: 20 }, wallE: { ativo: true }, avisoEquipe: { emails: [] } });
    await processar();
    assert.deepEqual([(await conversa(c8)).estado, (await sinalDe(c8)).causa, (await sinalDe(c8)).motivos], ["AGUARDANDO_HUMANO", "RESPOSTA_REVOGADA", []], "U10: resposta revogada");
    for (const [erro, causa] of [["ATENDIMENTO_ENVIO_RECUSADO", "ENVIO_FALHOU"], ["tempo esgotado", "ENVIO_INCERTO"]] as const) {
      envio = async () => { throw new Error(erro); };
      const cx = contato(); await receber(cx); await processar();
      assert.deepEqual([(await conversa(cx)).estado, (await sinalDe(cx)).causa], ["AGUARDANDO_HUMANO", causa], `U10: ${causa}`);
    }
  } finally {
    if (tetoAntes === undefined) delete process.env.WHATSAPP_TETO_MENSAL_RESPOSTAS; else process.env.WHATSAPP_TETO_MENSAL_RESPOSTAS = tetoAntes;
    await c.end();
  }
});
