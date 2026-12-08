import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { conectarDescartavel } from "../../../comercial/postgres-descartavel.ts";
import { carregarComponente } from "../../../../components/admin/teste-componente.ts";
import * as atribuicao from "../../../marketing/atribuicao.ts";
import { carregarComBanco, comercial, executor, fechamento, pedido } from "../../../marketing/harness-postgres.ts";
import { travarConfiguracaoAgenda } from "../../../agenda/trava-configuracao.ts";
import * as modeloOportunidades from "../../../oportunidades/modelo.ts";
import { carregarAtendimento, cod, observarTransacoes, withTransaction } from "../harness-postgres.ts";
import type { ConteudoSaida } from "../transporte.ts";
import type { PortaWallE } from "../worker.ts";
import { NOME_ANONIMIZADO, RESUMO_ANONIMIZADO, TELEFONE_ANONIMIZADO, anonimizarOportunidadesDaConversa, capturarOportunidade, capturarOportunidadesPendentes, reiniciarCursorOportunidades } from "./oportunidade.ts";
import * as ambienteOportunidades from "../../../oportunidades/ambiente.ts";
import type { Entendimento, ResultadoWallE, TipoIntencao } from "./tipos.ts";

/**
 * Wall-e fatia 1a (132, LOCAL 23/11/2026; D-WA-2 e D-WA-3 de Felipe): conversa com pedido de festa nova vira cartão em
 * "Novo contato" do funil; exclusão a pedido do titular anonimiza o cartão sem negociação. Worker, recepção, privacidade
 * e listagens REAIS no PostgreSQL descartável (modelo 131 + 132), só pelo check:v1:postgres com opt-in. Dados e contatos
 * sintéticos; a porta do Wall-e devolve o entendimento validado (o modelo só classifica); transporte simulado (sem rede).
 *
 *  F0 sem a 132: a resposta sai igual e nada quebra (marca no savepoint, captura vê a coluna ausente);
 *  F1 pedido de festa cria um cartão (nome do perfil higienizado, data e convidados), sem cliente;
 *  F2 reentrega do mesmo evento e nova captura não duplicam;
 *  F3 segunda mensagem atualiza o cartão aberto (convidados), sem cartão novo;
 *  F4 cartão fechado (perda) + novo pedido = cartão novo, com outra chave;
 *  F5 saudação, suporte a contrato, PARAR e nao_contatar não criam cartão;
 *  F6 duas empresas e dois ambientes isolados (o lote de staging não captura a marca de production);
 *  F7 concorrência: duas capturas simultâneas do mesmo número (com e sem 55) = um cartão;
 *  F8 falha simulada da gravação: a resposta sai, a marca fica e o lote seguinte recupera;
 *  F9 nenhuma automação de Marketing (atribuição, autorização, nenhuma outra tabela marketing_ além do contato);
 *  F10 exclusão a pedido sem negociação anonimiza (nome e telefone somem; DELETE segue proibido pela 085);
 *  F11 exclusão de já convertido (cliente vinculado) preserva cartão e cliente; decisão da empresa só solta o vínculo;
 *  F12 cliente vinculado só com correspondência ÚNICA (dois clientes com o número = sem cliente);
 *  F13 funil e tela de atendimento: canal WhatsApp e origem Wall-e no cartão, anonimizado fora, indicador na conversa;
 *      r2: colunas, conversões e perdas do mês cortadas por ambiente (cartão do Wall-e do outro ambiente fora).
 *  r2 (revisão Astra r1): F7 outra variante reusa o cartão; F8/F15 falha adiada pela espera, 10 ruins não travam a boa;
 *  F10 totais na resposta e observação das ações apagada; F11 cliente por telefone NÃO é conversão (anonimiza e solta o
 *  cliente), negociação no cartão preserva; F14 PARAR na outra variante; F16 a 132 só solta a conversa do vínculo;
 *  F17 exclusão pela outra variante alcança cartão de conversa nula; F18 "Ver conversa" fora das 100; F19 chave durável
 *  depois do down e da reaplicação da 132.
 *  r3 (revisão Astra r2): F0 down só com a tabela vazia, F19 down recusado com vínculo; F14 sem_automatico preservado
 *  bloqueia; F15 adiamento só da marca vista (marca nova fica); F20 exclusão com a conversa irmã viva solta o vínculo,
 *  descarta a marca da irmã e troca o resumo guardado; F21 Origens dos contatos por ambiente (lista e detalhe).
 *  r4 (revisão Astra r3; reuso do site/manual recortado por Felipe): F15 sincronizado pelo banco (sem espera fixa); F22
 *  histórico do cliente e F23 atribuição CLIENTE com o cartão = revisar com o id; F24 down espera a captura em curso e
 *  recusa; F25 marca ainda sem COMMIT na conversa irmã é esperada e descartada (nenhum cartão recriado).
 *  r9 (revisão Astra r8): F35 campanha como ÚNICO resíduo = revisar, com o nome da campanha no registro da Gestão; F36
 *  pendência remarcada entre a escolha e a trava = SEM_PENDENCIA (não fura o teto do ciclo); F37 a ROTA de Contatos com
 *  sessão de Marketing e ?revisarPrivacidade=true não devolve a campanha do anonimizado (a Gestão, pela rota, recebe).
 *  Astra r11 (recorte de conversão): F39 origem manual × anonimização pela mesma linha do cartão, nas duas ordens.
 */
const DOWN = "database/rollback/20261123_132_walle_oportunidades_down.sql";
const ler = (f: string) => readFileSync(f, "utf8");
const M132 = ["database/checks/20261123_132_precheck.sql", "database/migrations/20261123_132_walle_oportunidades.sql", "database/checks/20261123_132_postcheck.sql"].map(ler);
const M136 = ["database/checks/20261124_136_precheck.sql", "database/migrations/20261124_136_campanha_destino_externo.sql", "database/checks/20261124_136_postcheck.sql"].map(ler);
const SENHA = `scrypt$v=1$N=131072$r=8$p=1$${"A".repeat(22)}==$${"B".repeat(86)}==`;
const hoje = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date());
const somarDias = (iso: string, d: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
const DATA = somarDias(hoje, 90);
const vazio = { data: null, turno: null, convidados: null, pacotes: [], unidade: null, tema: null };
/** r4 (P3): sincroniza pelo estado do banco (pg_stat_activity), não por espera fixa; devolve false se não ocorrer em 15 s. */
async function esperarAte(q: (sql: string) => Promise<{ rows: unknown[] }>, sql: string, ms = 15_000) {
  for (const fim = Date.now() + ms; Date.now() < fim;) {
    if ((await q(sql)).rows.length) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return false;
}
function cpfValido() {
  const d = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  for (const peso of [10, 11]) { const r = d.reduce((soma, x, i) => soma + x * (peso - i), 0) * 10 % 11; d.push(r === 10 ? 0 : r); }
  return d.join("");
}

test("Wall-e 1a: pedido de festa vira cartão no funil, sem duplicar, isolado, recuperável; exclusão anonimiza", { timeout: 300_000 }, async (t) => {
  if (process.env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel") {
    t.skip("opt-in ausente: harness PostgreSQL não executado");
    return;
  }
  const c = await conectarDescartavel();
  const q = <T = Record<string, unknown>>(sql: string, v: unknown[] = []) => c.query(sql, v) as unknown as Promise<{ rows: T[] }>;
  try {
    const id = async (sql: string, v: unknown[]) => (await q<{ id: string }>(sql, v)).rows[0].id;
    async function empresaComRepresentante(nome: string) {
      const e = await id(`INSERT INTO empresas (codigo, nome, status) VALUES ($1, $2, 'PROVISIONAMENTO') RETURNING id`, [cod("wf"), nome]);
      await q(`UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid`, [e]);
      const u = await id(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Harness funil', $2, 'REPRESENTANTE_AUTORIZADO', true) RETURNING id`, [`${cod("u")}@example.test`, SENHA]);
      const m = await id(`INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', clock_timestamp(), 'REPRESENTANTE_AUTORIZADO') RETURNING id`, [e, u]);
      await q(`UPDATE memberships SET status = 'ATIVA' WHERE id = $1::uuid`, [m]);
      return { empresa: e, usuario: u, sessao: { usuario_id: u, papel: "REPRESENTANTE_AUTORIZADO", autenticado_em: new Date().toISOString() } as never };
    }
    const A = await empresaComRepresentante("Buffet sintético funil A");
    const B = await empresaComRepresentante("Buffet sintético funil B");
    const aStg = carregarAtendimento(A.empresa, "staging");
    const aPrd = carregarAtendimento(A.empresa, "production");
    const bStg = carregarAtendimento(B.empresa, "staging");
    for (const [s, sessao] of [[aStg, A.sessao], [aPrd, A.sessao], [bStg, B.sessao]] as const)
      await s.servico.salvarConfiguracao(sessao, { ativo: true, nome: "Buffet sintético", perguntas: [], wallE: { ativo: true } });

    // A porta do Wall-e devolve só o entendimento validado (códigos e entidades) e a memória: o roteiro por texto é sintético.
    type Roteiro = { tipos: TipoIntencao[]; convidados?: number | null; data?: string | null; passagem?: ResultadoWallE["passagem"] };
    const roteiro = new Map<string, Roteiro>();
    const entendimento = (r: Roteiro): Entendimento => ({ intencoes: r.tipos.map((tipo) => ({ tipo, trecho: "x" })), entidades: { ...vazio, data: r.data ?? null, convidados: r.convidados ?? null }, reenviar: false, alergia: false, origem: "REGRAS" });
    const chamadas = { wallE: 0 };
    const porta: PortaWallE = { async responder(e) {
      chamadas.wallE++;
      const r = roteiro.get(e.texto) ?? { tipos: ["OUTRO"] };
      const anterior = (e.contexto ?? {}) as { data?: string | null; convidados?: number | null };
      const contexto = { data: r.data ?? anterior.data ?? null, convidados: r.convidados ?? anterior.convidados ?? null, ultimoEntendimento: entendimento(r) };
      return { saidas: [{ texto: "Resposta sintética do Wall-e", anexo: null, fontes: [] }], contexto: contexto as never, passagem: r.passagem ?? null };
    } };
    const envios: { contato: string; conteudo: ConteudoSaida }[] = [];
    const deps = { interpretar: async () => ({ intencao: "OUTRO" as const, perguntaId: null, data: null, convidados: null }),
      enviar: async (contato: string, conteudo: ConteudoSaida) => { envios.push({ contato, conteudo }); return cod("gs-"); }, wallE: porta };
    const receber = (s: typeof aStg, contato: string, texto: string, nomePerfil: string | null = null, evento = cod("evt-")) =>
      s.servico.receberEntrada({ id: evento, app: "KidmaisManager", source: contato, texto, timestamp: Date.now(), nomePerfil });
    const processar = (s: typeof aStg) => s.worker.processarLote(deps, { maxTarefas: 20 });
    const conversa = async (empresa: string, ambiente: string, contato: string) =>
      (await q<Record<string, unknown> & { id: string }>("SELECT * FROM whatsapp_atendimento_conversas WHERE empresa_id=$1 AND ambiente=$2 AND contato=$3", [empresa, ambiente, contato])).rows[0];
    const cartoes = async (empresa: string, telefones: string[]) => (await q<{ id: string; nome: string; telefone: string; data: string | null; convidados: number | null; status: string; cliente_id: string | null; vinculo_cliente: string; chave_idempotencia: string; canal_atendimento: string; ambiente: string | null; conversa_id: string | null; anonimizado_em: string | null }>(
      `SELECT k.id::text, k.nome, k.telefone, k.data_desejada::text AS data, k.convidados, k.status, k.cliente_id::text, k.vinculo_cliente, k.chave_idempotencia, k.canal_atendimento,
         o.ambiente, o.conversa_id::text, o.anonimizado_em::text
       FROM marketing_contatos k LEFT JOIN whatsapp_atendimento_oportunidades o ON o.contato_id=k.id WHERE k.empresa_id=$1 AND k.telefone = ANY($2::text[]) ORDER BY k.recebido_em, k.id`, [empresa, telefones])).rows;
    const enviados = (contato: string) => envios.filter((x) => x.contato === contato).length;
    const FESTA = "quero fazer a festa do meu filho, quanto fica para 60 crianças?";
    roteiro.set(FESTA, { tipos: ["PRECOS"], convidados: 60, data: DATA });

    // F0 — sem a 132: a resposta sai igual e nada quebra.
    const f0 = "5561900008000";
    await receber(aStg, f0, FESTA, "Antes da 132");
    await processar(aStg);
    assert.equal(enviados(f0), 1, "F0: resposta enviada sem a 132");
    assert.equal((await q("SELECT 1 FROM marketing_contatos WHERE empresa_id=$1", [A.empresa])).rows.length, 0, "F0: nenhum cartão sem a 132");

    for (const sql of M132) await q(sql);
    // r3 — com a tabela de vínculos vazia, o down com a confirmação desfaz a 132; reaplicada em seguida.
    await q("SET kidmais.rollback_132 = 'descartar-vinculos'");
    await q(ler(DOWN));
    await q("RESET kidmais.rollback_132");
    assert.equal((await q<{ ok: boolean }>("SELECT to_regclass('public.whatsapp_atendimento_oportunidades') IS NULL AS ok")).rows[0].ok, true, "F0: down com a tabela vazia");
    for (const sql of M132) await q(sql);
    // F24 (r4, P1-1) — corrida do down com a PRIMEIRA captura: a captura já gravou o vínculo (ainda sem COMMIT, segurando a
    // conversa) quando o down começa. O down espera a trava da conversa, vê o vínculo e recusa; a captura termina.
    // Empresa B, para não mexer nas contagens de A.
    await q(`CREATE OR REPLACE FUNCTION harness_vinculo_lento() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(1.5); RETURN NEW; END $$`);
    await q("CREATE TRIGGER harness_vinculo_lento AFTER INSERT ON whatsapp_atendimento_oportunidades FOR EACH ROW EXECUTE FUNCTION harness_vinculo_lento()");
    // r5 (P1-2): a mesma corrida com a sessão em REPEATABLE READ: o down fixa READ COMMITTED e recusa igual.
    for (const [modo24, fone24, rr24] of [["padrão", "5561900008900", false], ["repeatable read", "5561900008902", true]] as const) {
      const cv24 = await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, oportunidade_pendente_em) VALUES ($1, 'staging', $2, clock_timestamp()) RETURNING id::text`, [B.empresa, fone24]);
      const captura24 = withTransaction((tx) => capturarOportunidade(tx, cv24));
      assert.equal(await esperarAte(q, "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event='PgSleep'"), true, `F24 (${modo24}): a captura parou com o vínculo gravado e sem COMMIT`);
      assert.equal((await q("SELECT 1 FROM whatsapp_atendimento_oportunidades WHERE conversa_id=$1", [cv24])).rows.length, 0, `F24 (${modo24}): de fora, a tabela ainda parece vazia`);
      await q("SET kidmais.rollback_132 = 'descartar-vinculos'");
      if (rr24) await q("SET default_transaction_isolation = 'repeatable read'");
      await assert.rejects(q(ler(DOWN)), /já há vínculo do Wall-e gravado/, `F24 (${modo24}): down espera a captura em curso e recusa`);
      await q("ROLLBACK");
      await q("RESET kidmais.rollback_132");
      await q("RESET default_transaction_isolation");
      assert.equal(await captura24, "CRIADO", `F24 (${modo24}): a captura em curso termina`);
      assert.equal((await q("SELECT 1 FROM whatsapp_atendimento_oportunidades WHERE conversa_id=$1", [cv24])).rows.length, 1, `F24 (${modo24}): o vínculo ficou`);
    }
    await q("DROP TRIGGER harness_vinculo_lento ON whatsapp_atendimento_oportunidades");
    await q("DROP FUNCTION harness_vinculo_lento()");
    // F26 (r5, P1-1) — captura e exclusão a pedido do titular ao mesmo tempo, na mesma conversa. A captura para antes de
    // gravar o cartão (gatilho lento); a exclusão entra pelo Tenant Context (empresa FOR UPDATE) e espera. Sem a empresa
    // travada primeiro pela captura, a chave estrangeira do cartão pediria a empresa com a exclusão esperando a conversa:
    // impasse (40P01). Com a ordem empresa → conversa, a captura termina e a exclusão anonimiza o cartão recém-criado.
    // r6 (P3-2): sem janela de tempo. O gatilho só age no telefone EXATO da F26 e para a captura numa barreira (trava
    // consultiva 7426/26) que a suíte segura em outra conexão; as esperas são por PID (quem espera a barreira é a captura;
    // quem a captura bloqueia é a exclusão) e a barreira só é solta depois disso.
    await q(`CREATE OR REPLACE FUNCTION harness_cartao_barreira() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.telefone = '5561900008926' THEN PERFORM pg_advisory_xact_lock(7426, 26); END IF; RETURN NEW; END $$`);
    await q("CREATE TRIGGER harness_cartao_barreira BEFORE INSERT ON marketing_contatos FOR EACH ROW EXECUTE FUNCTION harness_cartao_barreira()");
    const barreira = await conectarDescartavel({ travar: false });
    try {
      await barreira.query("SELECT pg_advisory_lock(7426, 26)");
      const cv26 = await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, oportunidade_pendente_em) VALUES ($1, 'staging', '5561900008926', clock_timestamp()) RETURNING id::text`, [B.empresa]);
      const captura26 = withTransaction((tx) => capturarOportunidade(tx, cv26));
      const naBarreira = "SELECT pid FROM pg_locks WHERE locktype='advisory' AND classid=7426 AND objid=26 AND objsubid=2 AND NOT granted";
      assert.equal(await esperarAte(q, naBarreira), true, "F26: a captura parou na barreira, antes de gravar o cartão");
      const pidCaptura = Number((await q<{ pid: number }>(naBarreira)).rows[0].pid);
      // r8 (P3): o PID da exclusão é lido DENTRO das transações dela (observador do harness, ligado só durante a chamada);
      // outra conexão qualquer aberta no banco não entra na conta.
      const pidsExclusao26: number[] = [];
      observarTransacoes((pid) => pidsExclusao26.push(pid));
      let exclusao26: ReturnType<typeof bStg.privacidade.excluirConversaAPedido>;
      try {
        exclusao26 = bStg.privacidade.excluirConversaAPedido(B.sessao, { conversaId: cv26, motivo: "PEDIDO_DO_TITULAR" });
        const bloqueada26 = async () => {
          for (const pid of pidsExclusao26) {
            const b = (await q<{ b: number[] }>("SELECT pg_blocking_pids($1::int) AS b", [pid])).rows[0].b.map(Number);
            if (b.length === 1 && b[0] === pidCaptura) return pid;
          }
          return null;
        };
        let pidExclusao: number | null = null;
        for (let i = 0; i < 200 && pidExclusao === null; i++) { pidExclusao = await bloqueada26(); if (pidExclusao === null) await new Promise((r) => setTimeout(r, 50)); }
        assert.notEqual(pidExclusao, null, "F26: a exclusão chegou à espera");
        assert.deepEqual((await q<{ b: number[] }>("SELECT pg_blocking_pids($1::int) AS b", [pidExclusao])).rows[0].b.map(Number), [pidCaptura], "F26: o par exato (exclusão espera a captura, pelo PID lido na transação dela)");
      } finally {
        observarTransacoes(null);
      }
      await barreira.query("SELECT pg_advisory_unlock(7426, 26)");
      const [res26, ex26] = await Promise.all([captura26, exclusao26]);
      assert.equal(res26, "CRIADO", "F26: a captura termina (sem 40P01)");
      assert.equal((ex26 as { estado: string }).estado, "EXCLUIDA", "F26: a exclusão termina (sem 40P01)");
      assert.equal((ex26 as { funil?: { anonimizados: number } }).funil?.anonimizados, 1, "F26: o cartão recém-criado sai anonimizado");
    } finally {
      await barreira.end();
    }
    await q("DROP TRIGGER harness_cartao_barreira ON marketing_contatos");
    await q("DROP FUNCTION harness_cartao_barreira()");

    // F27 (r6, P2-1) — a releitura sob a trava confere o escopo esperado: empresa ou ambiente diferentes = SEM_PENDENCIA,
    // nada gravado, a marca fica.
    const cv27 = await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, oportunidade_pendente_em) VALUES ($1, 'staging', '5561900008927', clock_timestamp()) RETURNING id::text`, [B.empresa]);
    assert.equal(await withTransaction((tx) => capturarOportunidade(tx, cv27, { empresaId: A.empresa, ambiente: "staging" })), "SEM_PENDENCIA", "F27: outra empresa = SEM_PENDENCIA");
    assert.equal(await withTransaction((tx) => capturarOportunidade(tx, cv27, { empresaId: B.empresa, ambiente: "production" })), "SEM_PENDENCIA", "F27: outro ambiente = SEM_PENDENCIA");
    assert.equal((await cartoes(B.empresa, ["5561900008927"])).length, 0, "F27: nenhum cartão");
    assert.notEqual((await q<{ m: string | null }>("SELECT oportunidade_pendente_em::text AS m FROM whatsapp_atendimento_conversas WHERE id=$1", [cv27])).rows[0].m, null, "F27: a marca fica");
    await q("UPDATE whatsapp_atendimento_conversas SET oportunidade_pendente_em=NULL WHERE id=$1", [cv27]);

    // F28 (r6, P2-2; r7, P2-A) — as pendências mais antigas presas por outra transação não gastam o limite do lote, a
    // varredura é limitada (nunca repete candidata) e o cursor entre lotes leva o lote seguinte adiante: com as 50 mais
    // antigas presas durante DUAS chamadas com o padrão (limite 10, varredura 50), a 51ª é capturada na segunda.
    const presas = [] as string[];
    for (let i = 0; i < 50; i++)
      presas.push(await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, oportunidade_pendente_em) VALUES ($1, 'staging', $2, clock_timestamp() - make_interval(mins => 120 - $3::int)) RETURNING id::text`, [B.empresa, `5561900007${100 + i}`, i]));
    const livre28 = await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, oportunidade_pendente_em) VALUES ($1, 'staging', '5561900008940', clock_timestamp() - interval '1 minute') RETURNING id::text`, [B.empresa]);
    const c28 = await conectarDescartavel({ travar: false });
    try {
      await c28.query("BEGIN");
      await c28.query("SELECT id FROM whatsapp_atendimento_conversas WHERE id = ANY($1::uuid[]) FOR UPDATE", [presas]);
      reiniciarCursorOportunidades();
      const curta = await capturarOportunidadesPendentes(withTransaction, "staging", { limite: 10, varredura: 5 });
      assert.deepEqual([curta.capturas, curta.resultados], [0, Array(5).fill("SEM_PENDENCIA")], "F28: varredura limitada a 5 candidatas distintas");
      reiniciarCursorOportunidades();
      const lote28a = await capturarOportunidadesPendentes(withTransaction, "staging");
      assert.deepEqual([lote28a.capturas, lote28a.resultados, lote28a.falhas], [0, Array(50).fill("SEM_PENDENCIA"), []], "F28: 1ª chamada só vê as 50 presas");
      const lote28b = await capturarOportunidadesPendentes(withTransaction, "staging");
      assert.deepEqual([lote28b.capturas, lote28b.resultados[0], lote28b.falhas], [1, "CRIADO", []], "F28: 2ª chamada (presas ainda presas) segue do cursor e captura a 51ª (r7)");
      assert.equal(lote28b.resultados.filter((r) => r === "SEM_PENDENCIA").length, 49, "F28: e volta ao início da fila sem repetir candidata");
      await c28.query("COMMIT");
    } finally {
      await c28.end();
    }
    assert.equal((await q("SELECT 1 FROM whatsapp_atendimento_oportunidades WHERE conversa_id=$1", [livre28])).rows.length, 1, "F28: cartão da 51ª");
    await q("UPDATE whatsapp_atendimento_conversas SET oportunidade_pendente_em=NULL WHERE id = ANY($1::uuid[])", [presas]);

    // F34 (r8, P2) — entrada contínua: a pendência mais antiga, presa quando o ciclo começou, é pulada; liberada, ela volta
    // no ciclo seguinte (teto do ciclo), e não depois de todas as pendências novas que chegam sem parar.
    reiniciarCursorOportunidades();
    const mais34 = (fone: string, mins: number) => id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, oportunidade_pendente_em) VALUES ($1, 'staging', $2, clock_timestamp() - make_interval(mins => $3::int)) RETURNING id::text`, [B.empresa, fone, mins]);
    const antiga34 = await mais34("5561900008941", 30);
    const segunda34 = await mais34("5561900008942", 20);
    const c34 = await conectarDescartavel({ travar: false });
    try {
      await c34.query("BEGIN");
      await c34.query("SELECT id FROM whatsapp_atendimento_conversas WHERE id=$1 FOR UPDATE", [antiga34]);
      const lote34a = await capturarOportunidadesPendentes(withTransaction, "staging", { limite: 1 });
      assert.deepEqual([lote34a.capturas, lote34a.resultados], [1, ["SEM_PENDENCIA", "CRIADO"]], "F34: a antiga presa é pulada e a seguinte capturada");
      await c34.query("COMMIT");
    } finally {
      await c34.end();
    }
    // Chegam pendências novas (mais recentes que o teto do ciclo) antes do lote seguinte.
    const novas34 = [await mais34("5561900008943", 10), await mais34("5561900008944", 5)];
    const lote34b = await capturarOportunidadesPendentes(withTransaction, "staging", { limite: 1 });
    assert.deepEqual([lote34b.capturas, lote34b.resultados], [1, ["CRIADO"]], "F34: o lote seguinte captura uma");
    assert.equal((await q("SELECT 1 FROM whatsapp_atendimento_oportunidades WHERE conversa_id=$1", [antiga34])).rows.length, 1, "F34: a antiga liberada vem antes das novas (r8)");
    assert.equal((await q("SELECT 1 FROM whatsapp_atendimento_oportunidades WHERE conversa_id = ANY($1::uuid[])", [novas34])).rows.length, 0, "F34: as novas esperam o ciclo seguinte");
    assert.equal((await q("SELECT 1 FROM whatsapp_atendimento_oportunidades WHERE conversa_id=$1", [segunda34])).rows.length, 1);
    await q("UPDATE whatsapp_atendimento_conversas SET oportunidade_pendente_em=NULL WHERE id = ANY($1::uuid[])", [novas34]);

    // F36 (r9, P2) — a pendência escolhida é remarcada (mensagem nova) enquanto o lote espera a trava da empresa: a
    // releitura sob a trava exige a MESMA marca escolhida; a marca nova é do ciclo seguinte e não é capturada neste.
    reiniciarCursorOportunidades();
    const r36 = await mais34("5561900008945", 15);
    assert.equal((await q("SELECT 1 FROM whatsapp_atendimento_conversas WHERE ambiente='staging' AND oportunidade_pendente_em IS NOT NULL")).rows.length, 1, "F36: só a pendência da F36 em staging");
    const trava36 = await conectarDescartavel({ travar: false });
    let lote36: Awaited<ReturnType<typeof capturarOportunidadesPendentes>>;
    try {
      await trava36.query("BEGIN");
      await trava36.query("SELECT id FROM empresas WHERE id=$1 FOR UPDATE", [B.empresa]);
      const pid36 = Number((await trava36.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid);
      // r9 (P3 do Astra r9): espera o par EXATO — a transação do lote (PID lido dentro dela, logo após o BEGIN) bloqueada
      // por pid36 —, não qualquer sessão bloqueada por pid36.
      const pidsLote36: number[] = [];
      observarTransacoes((pid) => pidsLote36.push(pid));
      let emCurso36: ReturnType<typeof capturarOportunidadesPendentes>;
      try {
        emCurso36 = capturarOportunidadesPendentes(withTransaction, "staging", { limite: 1 });
        emCurso36.catch(() => {});
        let pidLote36: number | null = null;
        for (let i = 0; i < 300 && pidLote36 === null; i++) {
          for (const pid of pidsLote36) {
            const b = (await q<{ b: number[] }>("SELECT pg_blocking_pids($1::int) AS b", [pid])).rows[0].b.map(Number);
            if (b.length === 1 && b[0] === pid36) { pidLote36 = pid; break; }
          }
          if (pidLote36 === null) await new Promise((r) => setTimeout(r, 50));
        }
        assert.notEqual(pidLote36, null, "F36: a transação do lote escolheu a candidata e espera a trava da empresa (par exato)");
      } finally {
        observarTransacoes(null);
      }
      await trava36.query("UPDATE whatsapp_atendimento_conversas SET oportunidade_pendente_em=clock_timestamp() WHERE id=$1", [r36]);
      await trava36.query("COMMIT");
      lote36 = await emCurso36;
    } finally {
      await trava36.end();
    }
    assert.deepEqual([lote36.capturas, lote36.resultados], [0, ["SEM_PENDENCIA"]], "F36: remarcada entre a escolha e a trava = SEM_PENDENCIA (r9)");
    assert.equal((await q("SELECT 1 FROM whatsapp_atendimento_oportunidades WHERE conversa_id=$1", [r36])).rows.length, 0, "F36: nenhum cartão neste ciclo");
    assert.notEqual((await q<{ m: string | null }>("SELECT oportunidade_pendente_em::text AS m FROM whatsapp_atendimento_conversas WHERE id=$1", [r36])).rows[0].m, null, "F36: a marca nova fica");
    const lote36b = await capturarOportunidadesPendentes(withTransaction, "staging", { limite: 1 });
    assert.deepEqual([lote36b.capturas, lote36b.resultados], [1, ["CRIADO"]], "F36: o lote seguinte captura a marca nova");
    reiniciarCursorOportunidades();
    // Fotografia das tabelas de Marketing (exceto o próprio contato) para provar que nenhuma automação roda (F9).
    // marketing_saidas_contato fica de fora: a 127 (guarda, não automação) registra a saída quando a conversa passa a
    // nao_contatar (PARAR do F5); conferida à parte, só com origem ATENDIMENTO_WHATSAPP.
    const tabelasMarketing = (await q<{ t: string }>("SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'marketing\\_%' AND tablename NOT IN ('marketing_contatos', 'marketing_saidas_contato') ORDER BY 1")).rows.map((r) => r.t);
    assert.ok(tabelasMarketing.includes("marketing_atribuicoes"), "F9: a 085 está no modelo");
    const fotografia = async () => Object.fromEntries(await Promise.all(tabelasMarketing.map(async (t) => [t, Number((await q<{ n: number }>(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n)] as const)));
    const antesMarketing = await fotografia();

    // F1 — pedido de festa cria um cartão (nome do perfil higienizado), sem cliente.
    const f1 = "5561900008001";
    await receber(aStg, f1, FESTA, "  Ana\u0000  Souza​ ");
    await processar(aStg);
    assert.equal(enviados(f1), 1, "F1: resposta enviada");
    const cv1 = await conversa(A.empresa, "staging", f1);
    assert.equal(cv1.oportunidade_pendente_em, null, "F1: marca limpa pela captura");
    let k1 = await cartoes(A.empresa, [f1, f1.slice(2)]);
    assert.equal(k1.length, 1, "F1: um cartão");
    assert.deepEqual([k1[0].nome, k1[0].telefone, k1[0].data, k1[0].convidados, k1[0].status, k1[0].canal_atendimento, k1[0].vinculo_cliente, k1[0].cliente_id, k1[0].ambiente, k1[0].conversa_id],
      ["Ana Souza", f1, DATA, 60, "NOVO", "WHATSAPP", "SEM_CLIENTE", null, "staging", cv1.id], "F1: cartão em Novo contato com os dados do pedido");
    assert.match(k1[0].chave_idempotencia, /^wa[0-9a-f]{40}$/);

    // F2 — reentrega do mesmo evento não duplica; nova marca na mesma conversa também não.
    const evento = cod("evt-");
    await receber(aStg, f1, "tem data livre em março?", null, evento);
    await receber(aStg, f1, "tem data livre em março?", null, evento);
    roteiro.set("tem data livre em março?", { tipos: ["DISPONIBILIDADE"] });
    await processar(aStg);
    assert.equal(enviados(f1), 2, "F2: reentrega respondida uma vez só");
    await q("UPDATE whatsapp_atendimento_conversas SET oportunidade_pendente_em=clock_timestamp() WHERE id=$1", [cv1.id]);
    const r2 = await capturarOportunidadesPendentes(withTransaction, "staging");
    assert.deepEqual([r2.resultados, r2.falhas], [["SEM_MUDANCA"], []], "F2: captura repetida sem mudança");
    assert.equal((await cartoes(A.empresa, [f1])).length, 1, "F2: continua um cartão");

    // F3 — segunda mensagem atualiza o cartão aberto (convidados), sem cartão novo.
    roteiro.set("na verdade vão ser 80 convidados", { tipos: ["PACOTES"], convidados: 80 });
    await receber(aStg, f1, "na verdade vão ser 80 convidados");
    await processar(aStg);
    k1 = await cartoes(A.empresa, [f1]);
    assert.deepEqual([k1.length, k1[0].convidados, k1[0].data, k1[0].nome], [1, 80, DATA, "Ana Souza"], "F3: mesmo cartão atualizado");

    // F4 — cartão fechado (perda) + novo pedido = cartão novo, com outra chave.
    await q("UPDATE marketing_contatos SET status='DESCARTADO', perda_motivo='Preço', perdida_em=clock_timestamp() WHERE id=$1", [k1[0].id]);
    roteiro.set("voltei, quero orçar de novo", { tipos: ["CONTRATAR"] });
    await receber(aStg, f1, "voltei, quero orçar de novo");
    await processar(aStg);
    const k4 = await cartoes(A.empresa, [f1]);
    assert.equal(k4.length, 2, "F4: cartão novo depois do fechado");
    assert.deepEqual([k4[0].status, k4[1].status, k4[1].conversa_id], ["DESCARTADO", "NOVO", cv1.id], "F4: o fechado fica, o novo nasce em Novo contato");
    assert.notEqual(k4[0].chave_idempotencia, k4[1].chave_idempotencia, "F4: chave do 2º cartão da conversa");

    // F5 — saudação, suporte a contrato, PARAR e nao_contatar não criam cartão.
    roteiro.set("oi, boa tarde", { tipos: ["SAUDACAO"] });
    roteiro.set("preciso da segunda via do meu contrato", { tipos: ["CONTRATO_PROPRIO"], passagem: { motivo: "CONTRATO_PROPRIO", motivos: ["CONTRATO_PROPRIO"], em: new Date().toISOString(), coletado: { data: null, turno: null, convidados: null, pacote: null, unidade: null, tema: null }, enviados: [], pendentes: [], ultimaMensagem: "" } as never });
    const f5 = { saudacao: "5561900008051", suporte: "5561900008052", parar: "5561900008053", naoContatar: "5561900008054" };
    await receber(aStg, f5.saudacao, "oi, boa tarde");
    await receber(aStg, f5.suporte, "preciso da segunda via do meu contrato");
    await receber(aStg, f5.parar, "não quero receber mais nada de vocês");
    await processar(aStg);
    for (const [rotulo, n] of Object.entries(f5).slice(0, 3)) {
      const cv = await conversa(A.empresa, "staging", n);
      assert.equal(cv.oportunidade_pendente_em, null, `F5 ${rotulo}: sem marca`);
      assert.equal((await cartoes(A.empresa, [n])).length, 0, `F5 ${rotulo}: sem cartão`);
    }
    assert.equal((await conversa(A.empresa, "staging", f5.parar)).nao_contatar, true, "F5: PARAR bloqueou");
    // nao_contatar com marca (pedido de parar depois da resposta, antes da captura): descartada, sem cartão.
    await receber(aStg, f5.naoContatar, FESTA);
    await processar(aStg);
    const cvN = await conversa(A.empresa, "staging", f5.naoContatar);
    const kN = await cartoes(A.empresa, [f5.naoContatar]);
    assert.equal(kN.length, 1, "F5: festa normal criou o cartão (controle do cenário)");
    await q("UPDATE marketing_contatos SET status='DESCARTADO', perda_motivo='Parou de responder', perdida_em=clock_timestamp() WHERE id=$1", [kN[0].id]);
    await q("UPDATE whatsapp_atendimento_conversas SET nao_contatar=true, oportunidade_pendente_em=clock_timestamp() WHERE id=$1", [cvN.id]);
    assert.equal(await withTransaction((tx) => capturarOportunidade(tx, cvN.id)), "IGNORADO", "F5: nao_contatar ignorado");
    assert.equal((await cartoes(A.empresa, [f5.naoContatar])).length, 1, "F5: nao_contatar não criou cartão novo");
    assert.equal((await conversa(A.empresa, "staging", f5.naoContatar)).oportunidade_pendente_em, null, "F5: marca descartada");

    // F6 — duas empresas e dois ambientes isolados.
    const f6 = "5561900008006";
    await receber(aStg, f6, FESTA, "Cliente A staging");
    await receber(bStg, f6, FESTA, "Cliente B staging");
    await receber(aPrd, f6, FESTA, "Cliente A production");
    await processar(aStg);
    await processar(bStg);
    assert.deepEqual((await cartoes(A.empresa, [f6])).map((k) => k.ambiente), ["staging"], "F6: o lote de staging não cria cartão de production");
    await processar(aPrd);
    const cvPrd = await conversa(A.empresa, "production", f6);
    assert.equal(cvPrd.oportunidade_pendente_em, null, "F6: production capturou no seu lote");
    const kA6 = await cartoes(A.empresa, [f6]), kB6 = await cartoes(B.empresa, [f6]);
    assert.deepEqual(kA6.map((k) => [k.ambiente, k.nome]).sort(), [["production", "Cliente A production"], ["staging", "Cliente A staging"]], "F6: A tem um cartão por ambiente");
    assert.deepEqual(kB6.map((k) => [k.ambiente, k.nome]), [["staging", "Cliente B staging"]], "F6: B tem o seu");
    // Marca de production não é capturada pelo lote de staging.
    await q("UPDATE whatsapp_atendimento_conversas SET oportunidade_pendente_em=clock_timestamp() WHERE id=$1", [cvPrd.id]);
    await processar(aStg);
    assert.notEqual((await conversa(A.empresa, "production", f6)).oportunidade_pendente_em, null, "F6: staging não toca a marca de production");
    await processar(aPrd);
    assert.equal((await conversa(A.empresa, "production", f6)).oportunidade_pendente_em, null);
    assert.equal((await cartoes(A.empresa, [f6])).length, 2, "F6: sem duplicar");
    // O vínculo recusa conversa de outra empresa (gatilho da 132).
    await assert.rejects(q("INSERT INTO whatsapp_atendimento_oportunidades(contato_id,empresa_id,ambiente,conversa_id) VALUES($1,$2,'staging',$3)", [kB6[0].id, B.empresa, cv1.id]), /132/, "F6: conversa de outra empresa recusada");

    // F7 — concorrência: duas conversas do mesmo número (com e sem 55) capturadas ao mesmo tempo = um cartão.
    const f7 = "5561900008007";
    await receber(aStg, f7, "oi");
    roteiro.set("oi", { tipos: ["SAUDACAO"] });
    await processar(aStg);
    const cv7 = await conversa(A.empresa, "staging", f7);
    const cv7b = await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato) VALUES ($1, 'staging', $2) RETURNING id::text`, [A.empresa, f7.slice(2)]);
    await q("UPDATE whatsapp_atendimento_conversas SET oportunidade_pendente_em=clock_timestamp() WHERE id = ANY($1::uuid[])", [[cv7.id, cv7b]]);
    const corrida = await Promise.all([withTransaction((tx) => capturarOportunidade(tx, cv7.id)), withTransaction((tx) => capturarOportunidade(tx, cv7b))]);
    assert.deepEqual(corrida.filter((r) => r === "CRIADO").length, 1, `F7: um cartão criado (${corrida.join(",")})`);
    assert.equal((await cartoes(A.empresa, [f7, f7.slice(2)])).length, 1, "F7: um cartão para o número");
    // Dois lotes ao mesmo tempo sobre a mesma marca: SKIP LOCKED, sem duplicar.
    await q("UPDATE whatsapp_atendimento_conversas SET oportunidade_pendente_em=clock_timestamp() WHERE id=$1", [cv7.id]);
    await Promise.all([capturarOportunidadesPendentes(withTransaction, "staging"), capturarOportunidadesPendentes(withTransaction, "staging")]);
    assert.equal((await cartoes(A.empresa, [f7, f7.slice(2)])).length, 1, "F7: lotes simultâneos não duplicam");
    // r2 — a conversa da OUTRA variante (sem 55) que pede festa de novo reusa o cartão aberto do número (sem cartão novo).
    await q("UPDATE whatsapp_atendimento_conversas SET oportunidade_pendente_em=clock_timestamp() WHERE id=$1", [cv7b]);
    assert.ok(["SEM_MUDANCA", "ATUALIZADO", "JA_ABERTO"].includes(await withTransaction((tx) => capturarOportunidade(tx, cv7b))), "F7: outra variante reusa o cartão");
    assert.equal((await cartoes(A.empresa, [f7, f7.slice(2)])).length, 1, "F7: continua um cartão para o número");

    // F14 (r2) — PARAR na OUTRA variante do número bloqueia o cartão desta conversa.
    const f14 = "5561900008300";
    await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, nao_contatar) VALUES ($1, 'staging', $2, true) RETURNING id::text`, [A.empresa, f14.slice(2)]);
    const cv14 = await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, oportunidade_pendente_em) VALUES ($1, 'staging', $2, clock_timestamp()) RETURNING id::text`, [A.empresa, f14]);
    assert.equal(await withTransaction((tx) => capturarOportunidade(tx, cv14)), "IGNORADO", "F14: nao_contatar na variante sem 55 bloqueia");
    assert.equal((await cartoes(A.empresa, [f14, f14.slice(2)])).length, 0, "F14: sem cartão");
    // r3 — sem_automatico preservado da exclusão (controle por contato, 082) na outra variante também bloqueia.
    const f14b = "5561900008301";
    await q("INSERT INTO whatsapp_atendimento_controles_contato (empresa_id, ambiente, contato, sem_automatico) VALUES ($1, 'staging', $2, true)", [A.empresa, f14b.slice(2)]);
    const cv14b = await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, oportunidade_pendente_em) VALUES ($1, 'staging', $2, clock_timestamp()) RETURNING id::text`, [A.empresa, f14b]);
    assert.equal(await withTransaction((tx) => capturarOportunidade(tx, cv14b)), "IGNORADO", "F14: sem_automatico preservado bloqueia (r3)");
    assert.equal((await cartoes(A.empresa, [f14b, f14b.slice(2)])).length, 0, "F14: sem cartão com sem_automatico");

    // F15 (r2) — fila: 10 conversas que falham sempre não impedem a 11ª; a que falha é adiada (espera) e não volta no lote.
    await q(`CREATE OR REPLACE FUNCTION harness_falha_fila() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.telefone LIKE '556190000820%' THEN RAISE EXCEPTION 'falha fila' USING ERRCODE = 'XX002'; END IF; RETURN NEW; END $$`);
    await q("CREATE TRIGGER harness_falha_fila BEFORE INSERT ON marketing_contatos FOR EACH ROW EXECUTE FUNCTION harness_falha_fila()");
    const ruins = await Promise.all(Array.from({ length: 10 }, (_, i) => id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, oportunidade_pendente_em) VALUES ($1, 'staging', $2, clock_timestamp() - interval '1 hour') RETURNING id::text`, [A.empresa, `556190000820${i}`])));
    const boa = await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, oportunidade_pendente_em) VALUES ($1, 'staging', '5561900008210', clock_timestamp()) RETURNING id::text`, [A.empresa]);
    const lote1 = await capturarOportunidadesPendentes(withTransaction, "staging");
    assert.deepEqual([lote1.adiadas, lote1.falhas.length, lote1.falhas.every((f) => f === "SQLSTATE_XX002")], [10, 10, true], "F15: as 10 que falham são adiadas, com o código");
    const adiadas = (await q<{ n: number }>("SELECT count(*)::int AS n FROM whatsapp_atendimento_conversas WHERE id = ANY($1::uuid[]) AND oportunidade_pendente_em > clock_timestamp() + interval '4 minutes'", [ruins])).rows[0].n;
    assert.equal(adiadas, 10, "F15: marca adiada pela espera");
    const lote2 = await capturarOportunidadesPendentes(withTransaction, "staging");
    assert.deepEqual([lote2.capturas, lote2.falhas], [1, []], "F15: o lote seguinte captura a boa (as adiadas ainda não venceram)");
    assert.equal((await conversa(A.empresa, "staging", "5561900008210")).oportunidade_pendente_em, null);
    assert.equal(boa.length, 36);
    await q("DROP TRIGGER harness_falha_fila ON marketing_contatos");
    await q("DROP FUNCTION harness_falha_fila()");
    await q("UPDATE whatsapp_atendimento_conversas SET oportunidade_pendente_em=NULL WHERE id = ANY($1::uuid[])", [ruins]);
    // r3 — marca nova gravada enquanto a captura falhava não é empurrada pela espera; `adiadas` só conta linha real.
    const f15b = "5561900008220";
    await q(`CREATE OR REPLACE FUNCTION harness_falha_lenta() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.telefone = '${f15b}' THEN PERFORM pg_sleep(0.8); RAISE EXCEPTION 'falha lenta' USING ERRCODE = 'XX003'; END IF; RETURN NEW; END $$`);
    await q("CREATE TRIGGER harness_falha_lenta BEFORE INSERT ON marketing_contatos FOR EACH ROW EXECUTE FUNCTION harness_falha_lenta()");
    const cv15b = await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, oportunidade_pendente_em) VALUES ($1, 'staging', $2, clock_timestamp() - interval '1 minute') RETURNING id::text`, [A.empresa, f15b]);
    const loteLento = capturarOportunidadesPendentes(withTransaction, "staging");
    // r4 (P3): só segue quando a captura está DENTRO do gatilho lento (com a conversa travada), não após uma espera fixa.
    assert.equal(await esperarAte(q, "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event='PgSleep'"), true, "F15: captura com a conversa travada");
    // Mensagem nova no meio da falha: espera a trava da conversa e grava a marca nova antes do adiamento.
    await q("UPDATE whatsapp_atendimento_conversas SET oportunidade_pendente_em=clock_timestamp() WHERE id=$1", [cv15b]);
    const l15b = await loteLento;
    assert.deepEqual([l15b.adiadas, l15b.falhas], [0, ["SQLSTATE_XX003"]], "F15: marca nova não adiada (r3)");
    assert.equal((await q("SELECT 1 FROM whatsapp_atendimento_conversas WHERE id=$1 AND oportunidade_pendente_em <= clock_timestamp()", [cv15b])).rows.length, 1, "F15: a marca nova ficou como veio");
    await q("DROP TRIGGER harness_falha_lenta ON marketing_contatos");
    await q("DROP FUNCTION harness_falha_lenta()");
    await q("UPDATE whatsapp_atendimento_conversas SET oportunidade_pendente_em=NULL WHERE id=$1", [cv15b]);

    // F8 — falha simulada da gravação do cartão: a resposta sai, a marca fica e o lote seguinte recupera.
    const f8 = "5561900008008";
    await q(`CREATE OR REPLACE FUNCTION harness_falha_cartao() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.telefone = '${f8}' THEN RAISE EXCEPTION 'falha simulada' USING ERRCODE = 'XX001'; END IF; RETURN NEW; END $$`);
    await q("CREATE TRIGGER harness_falha_cartao BEFORE INSERT ON marketing_contatos FOR EACH ROW EXECUTE FUNCTION harness_falha_cartao()");
    const avisos: string[] = [];
    const avisoOriginal = console.warn;
    console.warn = (...a: unknown[]) => { avisos.push(a.map(String).join(" ")); };
    try {
      await receber(aStg, f8, FESTA, "Falha simulada");
      const lote = await processar(aStg);
      assert.ok(lote.tarefas >= 1, "F8: o lote processou a mensagem");
    } finally { console.warn = avisoOriginal; }
    assert.equal(enviados(f8), 1, "F8: a resposta saiu apesar da falha do cartão");
    const cv8 = await conversa(A.empresa, "staging", f8);
    assert.notEqual(cv8.oportunidade_pendente_em, null, "F8: a marca ficou para a recuperação");
    assert.equal((await q("SELECT 1 FROM whatsapp_atendimento_conversas WHERE id=$1 AND oportunidade_pendente_em > clock_timestamp() + interval '4 minutes'", [cv8.id])).rows.length, 1, "F8: adiada pela espera (r2)");
    assert.equal((await cartoes(A.empresa, [f8])).length, 0, "F8: nenhum cartão parcial");
    assert.ok(avisos.some((a) => a.includes("SQLSTATE_XX001")) && !avisos.some((a) => a.includes("falha simulada")), "F8: registro só com o código, sem a mensagem");
    await q("DROP TRIGGER harness_falha_cartao ON marketing_contatos");
    await q("DROP FUNCTION harness_falha_cartao()");
    await q("UPDATE whatsapp_atendimento_conversas SET oportunidade_pendente_em=clock_timestamp() WHERE id=$1", [cv8.id]); // a espera venceu
    await processar(aStg); // sem tarefa nova: a captura roda no fim do lote mesmo assim
    assert.equal((await conversa(A.empresa, "staging", f8)).oportunidade_pendente_em, null, "F8: recuperada no lote seguinte");
    assert.equal((await cartoes(A.empresa, [f8])).length, 1, "F8: cartão gravado na recuperação");
    assert.equal(enviados(f8), 1, "F8: a recuperação não reenvia nada");

    // F12 — cliente vinculado só com correspondência ÚNICA (com e sem 55); dois clientes = sem cliente.
    const f12u = "5561900008121", f12d = "5561900008122";
    const unico = await id("INSERT INTO clientes (nome_completo, empresa_id, telefone, whatsapp, cpf) VALUES ('Cliente único', $1, $2, $2, $3) RETURNING id::text", [A.empresa, f12u.slice(2), cpfValido()]);
    for (const nome of ["Cliente duplo 1", "Cliente duplo 2"]) await q("INSERT INTO clientes (nome_completo, empresa_id, telefone, whatsapp, cpf) VALUES ($1, $2, $3, $3, $4)", [nome, A.empresa, f12d, cpfValido()]);
    const clientesAntes = Number((await q<{ n: number }>("SELECT count(*)::int AS n FROM clientes WHERE empresa_id=$1", [A.empresa])).rows[0].n);
    await receber(aStg, f12u, FESTA);
    await receber(aStg, f12d, FESTA);
    await processar(aStg);
    const [ku] = await cartoes(A.empresa, [f12u]);
    const [kd] = await cartoes(A.empresa, [f12d]);
    assert.deepEqual([ku.cliente_id, ku.vinculo_cliente], [unico, "EXISTENTE_CONTATO"], "F12: correspondência única vincula");
    assert.deepEqual([kd.cliente_id, kd.vinculo_cliente], [null, "SEM_CLIENTE"], "F12: dois clientes = sem cliente");
    assert.equal(Number((await q<{ n: number }>("SELECT count(*)::int AS n FROM clientes WHERE empresa_id=$1", [A.empresa])).rows[0].n), clientesAntes, "F12: nenhum cliente criado");

    // F9 — nenhuma automação de Marketing em todo o percurso.
    assert.deepEqual(await fotografia(), antesMarketing, "F9: nenhuma tabela de Marketing além do contato mudou");
    assert.deepEqual((await q<{ origem: string }>("SELECT DISTINCT origem FROM marketing_saidas_contato")).rows.map((r) => r.origem), ["ATENDIMENTO_WHATSAPP"], "F9: saídas só da guarda do atendimento (127)");

    // F13 — funil e tela de atendimento (antes das exclusões).
    const consultas = carregarComponente("lib/oportunidades/consultas.ts", {
      "../marketing/atribuicao.ts": atribuicao, "./modelo.ts": modeloOportunidades, "./service.ts": { exigirSchema: async () => undefined }, "./ambiente.ts": ambienteOportunidades,
    }).modulo as typeof import("../../../oportunidades/consultas.ts");
    const funil = await withTransaction((tx) => consultas.listarOportunidades(tx, A.empresa, null, "staging"));
    // r2 — funil por ambiente: o cartão do Wall-e de production não aparece em staging, e vice-versa; sem ambiente, nenhum.
    const nomes = (l: { nome: string; origemWalle?: boolean }[]) => l.filter((o) => o.origemWalle).map((o) => o.nome);
    assert.ok(nomes(funil).includes("Cliente A staging") && !nomes(funil).includes("Cliente A production"), "F13: staging só com os seus cartões do Wall-e");
    const funilPrd = await withTransaction((tx) => consultas.listarOportunidades(tx, A.empresa, null, "production"));
    assert.deepEqual(nomes(funilPrd), ["Cliente A production"], "F13: production só com o seu");
    assert.deepEqual(nomes(await withTransaction((tx) => consultas.listarOportunidades(tx, A.empresa, null, null))), [], "F13: ambiente desconhecido não mostra cartão do Wall-e");
    const relStg = await withTransaction((tx) => consultas.relatorioFunil(tx, A.empresa, hoje, hoje, null, "staging"));
    const relPrd = await withTransaction((tx) => consultas.relatorioFunil(tx, A.empresa, hoje, hoje, null, "production"));
    const totalA = Number((await q<{ n: number }>("SELECT count(*)::int AS n FROM marketing_contatos WHERE empresa_id=$1", [A.empresa])).rows[0].n);
    assert.deepEqual([relPrd.conversoes[0].base, relStg.conversoes[0].base + relPrd.conversoes[0].base], [1, totalA], "F13: indicadores do funil cortados por ambiente");
    const perdidasStg = (await withTransaction((tx) => consultas.contadoresMes(tx, A.empresa, hoje, null, "staging"))).perdidas;
    const perdidasPrd = (await withTransaction((tx) => consultas.contadoresMes(tx, A.empresa, hoje, null, "production"))).perdidas;
    assert.deepEqual([perdidasStg > 0, perdidasPrd], [true, 0], "F13: perdas do mês cortadas por ambiente");
    const noFunil = funil.find((o) => o.nome === "Ana Souza");
    assert.ok(noFunil, "F13: cartão do Wall-e no funil");
    assert.deepEqual([noFunil.canal, noFunil.origemWalle, noFunil.conversaId], ["WHATSAPP", true, cv1.id], "F13: canal e origem Wall-e");
    assert.equal(noFunil.href, `/admin/atendimento?conversa=${cv1.id}`, "F13: link para a conversa");
    const lista = await aStg.servico.listarAtendimento(A.sessao) as unknown as { conversas?: { id: string; funil?: boolean }[] } | { id: string; funil?: boolean }[];
    const conversasLista = Array.isArray(lista) ? lista : lista.conversas ?? [];
    assert.equal(conversasLista.find((x) => x.id === cv1.id)?.funil, true, "F13: indicador na conversa com cartão aberto");
    const idSaudacao = (await conversa(A.empresa, "staging", f5.saudacao)).id;
    assert.equal(conversasLista.find((x) => x.id === idSaudacao)?.funil, false, "F13: saudação sem indicador");

    // F10 — exclusão a pedido do titular sem negociação: anonimiza; DELETE segue proibido.
    // r2 — a observação da ação do funil (pode trazer nome) sai com a anonimização.
    const acao = await id("INSERT INTO oportunidades_acoes(empresa_id,contato_id,responsavel_id,tipo,data,criada_por,observacao) VALUES($1,$2,$3,'Ligar',current_date,$3,'Ligar para a Ana Souza') RETURNING id::text", [A.empresa, k4[1].id, A.usuario]);
    const ex = await aStg.privacidade.excluirConversaAPedido(A.sessao, { conversaId: cv1.id, motivo: "PEDIDO_DO_TITULAR" });
    assert.equal((ex as { estado: string }).estado, "EXCLUIDA", "F10: conversa excluída");
    assert.deepEqual((ex as { funil?: unknown }).funil, { anonimizados: 2, preservados: 0, revisar: 0, revisarIds: [] }, "F10: totais do funil na resposta (r2)");
    assert.equal((await q<{ observacao: string | null }>("SELECT observacao FROM oportunidades_acoes WHERE id=$1", [acao])).rows[0].observacao, null, "F10: observação da ação apagada (r2)");
    const k10 = (await q<{ nome: string; telefone: string; email: string | null; mensagem: string | null; data_desejada: string | null; convidados: number | null; perda_observacao: string | null; status: string; anonimizado_em: string | null; conversa_id: string | null }>(
      `SELECT k.nome, k.telefone, k.email, k.mensagem, k.data_desejada, k.convidados, k.perda_observacao, k.status, o.anonimizado_em::text, o.conversa_id::text
       FROM marketing_contatos k JOIN whatsapp_atendimento_oportunidades o ON o.contato_id=k.id WHERE k.id = ANY($1::uuid[]) ORDER BY k.recebido_em`, [k4.map((k) => k.id)])).rows;
    assert.equal(k10.length, 2, "F10: os dois cartões da conversa continuam (sem DELETE)");
    for (const k of k10) {
      assert.deepEqual([k.nome, k.telefone, k.email, k.mensagem, k.data_desejada, k.convidados, k.perda_observacao, k.conversa_id], [NOME_ANONIMIZADO, TELEFONE_ANONIMIZADO, null, null, null, null, null, null], "F10: dados pessoais fora");
      assert.notEqual(k.anonimizado_em, null, "F10: vínculo marcado como anonimizado");
    }
    assert.deepEqual(k10.map((k) => k.status), ["DESCARTADO", "NOVO"], "F10: status e contagem preservados");
    assert.equal((await cartoes(A.empresa, [f1, f1.slice(2)])).length, 0, "F10: o telefone sumiu do funil");
    assert.equal((await withTransaction((tx) => consultas.listarOportunidades(tx, A.empresa))).some((o) => o.nome === NOME_ANONIMIZADO), false, "F10: anonimizado fora das colunas");
    await assert.rejects(q("DELETE FROM marketing_contatos WHERE id=$1", [k4[0].id]), /085: contato captado não é apagado/, "F10: DELETE continua proibido (085)");
    await assert.rejects(q("DELETE FROM whatsapp_atendimento_oportunidades WHERE contato_id=$1", [k4[0].id]), /132/, "F10: vínculo sem DELETE");
    await assert.rejects(q("UPDATE whatsapp_atendimento_oportunidades SET anonimizado_em=NULL WHERE contato_id=$1", [k4[0].id]), /132/, "F10: anonimização sem volta");

    // F11 (r2) — cliente vinculado por telefone NÃO é conversão: sem negociação, anonimiza e solta o cliente; o cadastro fica.
    const cvU = await conversa(A.empresa, "staging", f12u);
    const ex11 = await aStg.privacidade.excluirConversaAPedido(A.sessao, { conversaId: cvU.id, motivo: "PEDIDO_DO_TITULAR" });
    assert.deepEqual([(ex11 as { estado: string }).estado, (ex11 as { funil?: unknown }).funil], ["EXCLUIDA", { anonimizados: 1, preservados: 0, revisar: 0, revisarIds: [] }]);
    const [k11] = (await q<{ nome: string; telefone: string; cliente_id: string | null; vinculo_cliente: string }>("SELECT nome, telefone, cliente_id::text, vinculo_cliente FROM marketing_contatos WHERE id=$1", [ku.id])).rows;
    assert.deepEqual([k11.nome, k11.telefone, k11.cliente_id, k11.vinculo_cliente], [NOME_ANONIMIZADO, TELEFONE_ANONIMIZADO, null, "SEM_CLIENTE"], "F11: anonimizado e cliente desvinculado");
    assert.equal((await q("SELECT 1 FROM clientes WHERE id=$1 AND status='ATIVO'", [unico])).rows.length, 1, "F11: cadastro do cliente preservado");
    assert.equal((await conversa(A.empresa, "staging", f12u)), undefined, "F11: conversa apagada");
    // Convertido DE FATO (negociação no cartão): Guarda dos clientes, cartão intacto; só a conversa sai.
    const f11c = "5561900008131";
    const clienteC = await id("INSERT INTO clientes (nome_completo, empresa_id, telefone, whatsapp, cpf) VALUES ('Cliente convertido', $1, $2, $2, $3) RETURNING id::text", [A.empresa, f11c, cpfValido()]);
    await receber(aStg, f11c, FESTA, "Convertido");
    await processar(aStg);
    const [kc] = await cartoes(A.empresa, [f11c]);
    assert.equal(kc.cliente_id, clienteC, "F11: cartão com o cliente único");
    // Negociação sintética na ordem das entradas reais: a trava da configuração da agenda antes das datas (114).
    await q("BEGIN");
    await travarConfiguracaoAgenda(executor(c as never), A.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    const baseComercial = await comercial(c as never, A.empresa);
    const negociacao = await fechamento(c as never, A.empresa, baseComercial, clienteC, { data: DATA });
    await q("UPDATE marketing_contatos SET fechamento_id=$2 WHERE id=$1", [kc.id, negociacao]);
    await q("COMMIT");
    const ex11c = await aStg.privacidade.excluirConversaAPedido(A.sessao, { conversaId: (await conversa(A.empresa, "staging", f11c)).id, motivo: "PEDIDO_DO_TITULAR" });
    assert.deepEqual((ex11c as { funil?: unknown }).funil, { anonimizados: 0, preservados: 1, revisar: 0, revisarIds: [] }, "F11: convertido contado como preservado");
    const [kc2] = await cartoes(A.empresa, [f11c]);
    assert.deepEqual([kc2.nome, kc2.telefone, kc2.cliente_id, kc2.anonimizado_em, kc2.conversa_id], ["Convertido", f11c, clienteC, null, null], "F11: convertido intacto; só a conversa saiu");
    // Decisão da empresa: só a conversa sai; o cartão fica com o vínculo solto.
    const cvD = await conversa(A.empresa, "staging", f12d);
    await aStg.privacidade.excluirConversaAPedido(A.sessao, { conversaId: cvD.id, motivo: "DECISAO_DA_EMPRESA" });
    const [k11d] = await cartoes(A.empresa, [f12d]);
    assert.deepEqual([k11d.telefone, k11d.anonimizado_em, k11d.conversa_id], [f12d, null, null], "F11: decisão da empresa não anonimiza");
    // r2 — a 132 só deixa SOLTAR a conversa do vínculo: nem trocar por outra, nem religar a que ficou nula.
    const outra = await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato) VALUES ($1, 'staging', '5561900008400') RETURNING id::text`, [A.empresa]);
    await assert.rejects(q("UPDATE whatsapp_atendimento_oportunidades SET conversa_id=$2 WHERE contato_id=$1", [k11d.id, outra]), /132/, "F16: vínculo solto não religa");
    const kAtivo = (await cartoes(A.empresa, [f6])).find((k) => k.ambiente === "staging")!;
    await assert.rejects(q("UPDATE whatsapp_atendimento_oportunidades SET conversa_id=$2 WHERE contato_id=$1", [kAtivo.id, outra]), /132/, "F16: conversa do vínculo não é trocada");
    // r2 — o titular volta por OUTRA conversa (com 55 trocado) e pede exclusão: o cartão de vínculo solto (conversa nula)
    // do mesmo número também é anonimizado.
    const cvVolta = await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato) VALUES ($1, 'staging', $2) RETURNING id::text`, [A.empresa, f12d.slice(2)]);
    const exD = await aStg.privacidade.excluirConversaAPedido(A.sessao, { conversaId: cvVolta, motivo: "PEDIDO_DO_TITULAR" });
    assert.deepEqual((exD as { funil?: unknown }).funil, { anonimizados: 1, preservados: 0, revisar: 0, revisarIds: [] }, "F17: alcança o cartão da outra variante, de conversa nula");
    assert.equal((await q<{ telefone: string }>("SELECT telefone FROM marketing_contatos WHERE id=$1", [k11d.id])).rows[0].telefone, TELEFONE_ANONIMIZADO, "F17: anonimizado");
    // A exclusão em A não tocou B.
    assert.deepEqual((await cartoes(B.empresa, [f6])).map((k) => k.nome), ["Cliente B staging"], "F11: B intacta");
    assert.deepEqual(await fotografia(), antesMarketing, "F9: exclusões também sem automação de Marketing");

    // F20 (r3) — exclusão pela variante sem 55 com a conversa irmã (com 55) viva e marcada: o vínculo solta a conversa,
    // a marca da irmã é descartada (a captura seguinte não recria) e o resumo guardado que cita o cartão é trocado.
    const f20 = "5561900008500";
    await receber(aStg, f20, FESTA, "Bia Irmã");
    await processar(aStg);
    const cv20 = await conversa(A.empresa, "staging", f20);
    const [k20] = await cartoes(A.empresa, [f20]);
    assert.equal(k20.conversa_id, cv20.id, "F20: cartão ligado à conversa com 55");
    const acao20 = await id("INSERT INTO oportunidades_acoes(empresa_id,contato_id,responsavel_id,tipo,data,criada_por,observacao) VALUES($1,$2,$3,'Ligar',current_date,$3,'Retornar para a Bia') RETURNING id::text", [A.empresa, k20.id, A.usuario]);
    const textoResumo = "Bom dia. Ligar hoje: Bia Irmã";
    for (const [dia, estado] of [["current_date", "PENDENTE"], ["current_date - 1", "ENVIADO"]] as const)
      await q(`INSERT INTO oportunidades_resumos(empresa_id,usuario_id,dia,mensagem,estado) VALUES($1,$2,${dia},$3::jsonb,$4)`, [A.empresa, A.usuario,
        JSON.stringify({ mensagem: { para: "equipe@example.test", assunto: "Resumo", texto: textoResumo, html: "<p>" + textoResumo + "</p>", idempotencia: cod("r") }, acoes: [acao20] }), estado]);
    await q("UPDATE whatsapp_atendimento_conversas SET oportunidade_pendente_em=clock_timestamp() WHERE id=$1", [cv20.id]);
    const cv20b = await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato) VALUES ($1, 'staging', $2) RETURNING id::text`, [A.empresa, f20.slice(2)]);
    const ex20 = await aStg.privacidade.excluirConversaAPedido(A.sessao, { conversaId: cv20b, motivo: "PEDIDO_DO_TITULAR" });
    assert.deepEqual((ex20 as { funil?: unknown }).funil, { anonimizados: 1, preservados: 0, revisar: 0, revisarIds: [] }, "F20: totais");
    const [v20] = (await q<{ conversa_id: string | null; anonimizado_em: string | null }>("SELECT conversa_id::text, anonimizado_em::text FROM whatsapp_atendimento_oportunidades WHERE contato_id=$1", [k20.id])).rows;
    assert.deepEqual([v20.conversa_id, v20.anonimizado_em !== null], [null, true], "F20: vínculo solto da conversa irmã ainda viva");
    assert.equal((await conversa(A.empresa, "staging", f20)).oportunidade_pendente_em, null, "F20: marca da irmã descartada");
    await capturarOportunidadesPendentes(withTransaction, "staging");
    assert.equal((await q("SELECT 1 FROM whatsapp_atendimento_oportunidades WHERE conversa_id=$1", [cv20.id])).rows.length, 0, "F20: nenhum cartão recriado");
    assert.equal((await cartoes(A.empresa, [f20, f20.slice(2)])).length, 0, "F20: o telefone sumiu do funil");
    const resumos20 = (await q<{ estado: string; texto: string; html: string }>("SELECT estado, mensagem->'mensagem'->>'texto' AS texto, mensagem->'mensagem'->>'html' AS html FROM oportunidades_resumos WHERE empresa_id=$1 AND mensagem->'acoes' ? $2 ORDER BY dia", [A.empresa, acao20])).rows;
    assert.deepEqual(resumos20.map((r) => [r.estado, r.texto, r.html]), [["ENVIADO", RESUMO_ANONIMIZADO, RESUMO_ANONIMIZADO], ["OBSOLETO", RESUMO_ANONIMIZADO, RESUMO_ANONIMIZADO]], "F20: resumo trocado; o pendente não sai");

    // F25 (r4, P1-3) — a marca da conversa irmã ainda sem COMMIT quando a exclusão começa: a exclusão espera a trava da
    // irmã, enxerga a marca confirmada e a descarta; a captura seguinte não recria o cartão.
    const f25 = "5561900008550";
    await receber(aStg, f25, FESTA, "Lia Irmã");
    await processar(aStg);
    const cv25 = await conversa(A.empresa, "staging", f25);
    const [k25] = await cartoes(A.empresa, [f25]);
    const cv25b = await id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato) VALUES ($1, 'staging', $2) RETURNING id::text`, [A.empresa, f25.slice(2)]);
    const c2 = await conectarDescartavel({ travar: false }); // a trava da suíte já é do c
    try {
      await c2.query("BEGIN");
      await c2.query("UPDATE whatsapp_atendimento_conversas SET oportunidade_pendente_em=clock_timestamp() WHERE id=$1", [cv25.id]);
      const ex25p = aStg.privacidade.excluirConversaAPedido(A.sessao, { conversaId: cv25b, motivo: "PEDIDO_DO_TITULAR" });
      const esperou = await esperarAte(q, "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'", 5_000);
      await c2.query("COMMIT");
      const ex25 = await ex25p;
      assert.equal(esperou, true, "F25: a exclusão esperou a trava da conversa irmã");
      assert.deepEqual((ex25 as { funil?: unknown }).funil, { anonimizados: 1, preservados: 0, revisar: 0, revisarIds: [] }, "F25: totais");
    } finally {
      await c2.end();
    }
    assert.equal((await conversa(A.empresa, "staging", f25)).oportunidade_pendente_em, null, "F25: marca da irmã (confirmada durante a exclusão) descartada");
    await capturarOportunidadesPendentes(withTransaction, "staging");
    assert.equal((await q("SELECT 1 FROM whatsapp_atendimento_oportunidades WHERE conversa_id=$1", [cv25.id])).rows.length, 0, "F25: nenhum cartão recriado");
    assert.equal((await cartoes(A.empresa, [f25, f25.slice(2)])).length, 0, "F25: o telefone sumiu do funil");
    assert.equal((await q<{ telefone: string }>("SELECT telefone FROM marketing_contatos WHERE id=$1", [k25.id])).rows[0].telefone, TELEFONE_ANONIMIZADO, "F25: anonimizado");

    // F21 (r3) — Origens dos contatos com o ambiente deste deploy; F22/F23 (r4) — revisar com o id interno do cartão.
    const ambienteAntes = process.env.KIDMAIS_DEPLOY_ENV;
    process.env.KIDMAIS_DEPLOY_ENV = "staging";
    try {
      const cacheMarketing = new Map();
      const semSavepoint = { "db/postgres": { db: () => executor(c as never), withTransaction: async (w: (tx: unknown) => unknown) => w(executor(c as never)) } };
      const contatos = carregarComBanco("lib/marketing/contatos.ts", c as never, () => null, semSavepoint, cacheMarketing) as unknown as typeof import("../../../marketing/contatos.ts");
      const txc = executor(c as never);
      const kA = await cartoes(A.empresa, [f6]);
      const kStg = kA.find((k) => k.ambiente === "staging")!, kPrd = kA.find((k) => k.ambiente === "production")!;
      const listaStg = await contatos.listarContatos(txc, A.empresa, {});
      assert.deepEqual([listaStg.some((k) => k.id === kStg.id), listaStg.some((k) => k.id === kPrd.id)], [true, false], "F21: Origens em staging sem o cartão do Wall-e de production");
      await assert.rejects(contatos.detalheContato(txc, A.empresa, kPrd.id), /não encontrado/i, "F21: detalhe do cartão de production recusado em staging");
      const listaPrd = await contatos.listarContatos(txc, A.empresa, {}, "production");
      assert.deepEqual([listaPrd.some((k) => k.id === kStg.id), listaPrd.some((k) => k.id === kPrd.id)], [false, true], "F21: e o inverso em production");

      // F22 (r4, P1-2) — a equipe liga o cartão do Wall-e a um cliente ("vincular-cliente" grava o histórico do cliente com o
      // id do cartão, que não é apagado): a exclusão anonimiza o cartão, mas o devolve em revisar com o id interno.
      const f22 = "5561900008600";
      await receber(aStg, f22, FESTA, "Caio WhatsApp");
      await processar(aStg);
      const [k22] = await cartoes(A.empresa, [f22]);
      const cliente22 = await id("INSERT INTO clientes (nome_completo, empresa_id, telefone, whatsapp, cpf) VALUES ('Cliente ligado à mão', $1, '5561900008699', '5561900008699', $2) RETURNING id::text", [A.empresa, cpfValido()]);
      await contatos.executarAcaoContato(txc, A.empresa, A.usuario, contatos.esquemaAcaoContato.parse({ acao: "vincular-cliente", id: k22.id, clienteId: cliente22 }));
      assert.equal((await q("SELECT 1 FROM eventos_historico_cliente WHERE entidade_tipo='MARKETING_CONTATO' AND entidade_id=$1", [k22.id])).rows.length, 1, "F22: histórico do cliente cita o cartão");
      const ex22 = await aStg.privacidade.excluirConversaAPedido(A.sessao, { conversaId: (await conversa(A.empresa, "staging", f22)).id, motivo: "PEDIDO_DO_TITULAR" });
      assert.deepEqual((ex22 as { funil?: unknown }).funil, { anonimizados: 0, preservados: 0, revisar: 1, revisarIds: [k22.id] }, "F22: histórico com o cartão = revisar, com o id");
      const [k22b] = (await q<{ telefone: string; cliente_id: string | null }>("SELECT telefone, cliente_id::text FROM marketing_contatos WHERE id=$1", [k22.id])).rows;
      assert.deepEqual([k22b.telefone, k22b.cliente_id], [TELEFONE_ANONIMIZADO, null], "F22: anonimizado e desvinculado mesmo assim");
      const d22 = await contatos.detalheContato(txc, A.empresa, k22.id, { revisarPrivacidade: true });
      assert.equal(d22.id, k22.id, "F22: o id abre o detalhe nas Origens (link da Privacidade)");
      assert.equal(d22.anonimizado, true, "F22: detalhe sabe que é anonimizado (r5)");
      assert.ok(d22.registrosParaRevisar.some((r) => r.tipo === "HISTORICO" && r.rotulo === "Histórico do cliente: CONTATO_MARKETING_VINCULADO"), "F22: o detalhe mostra o evento do histórico que motivou o revisar (r5)");
      // r5 (P2): o cartão anonimizado não volta a ser ligado a ninguém, nem pelo servidor.
      const historico22 = (await q("SELECT 1 FROM eventos_historico_cliente WHERE entidade_tipo='MARKETING_CONTATO' AND entidade_id=$1", [k22.id])).rows.length;
      await assert.rejects(contatos.executarAcaoContato(txc, A.empresa, A.usuario, contatos.esquemaAcaoContato.parse({ acao: "vincular-cliente", id: k22.id, clienteId: cliente22 })), /anonimizado/, "F22: vincular-cliente recusado no anonimizado (r5)");
      await assert.rejects(contatos.executarAcaoContato(txc, A.empresa, A.usuario, contatos.esquemaAcaoContato.parse({ acao: "preparar-negociacao", id: k22.id })), /anonimizado/, "F22: abrir negociação recusado no anonimizado (r5)");
      assert.equal((await q<{ cliente_id: string | null }>("SELECT cliente_id::text FROM marketing_contatos WHERE id=$1", [k22.id])).rows[0].cliente_id, null, "F22: segue desvinculado (r5)");
      assert.equal((await q("SELECT 1 FROM eventos_historico_cliente WHERE entidade_tipo='MARKETING_CONTATO' AND entidade_id=$1", [k22.id])).rows.length, historico22, "F22: nenhum histórico novo (r5)");
      assert.equal((await contatos.listarContatos(txc, A.empresa, {})).find((k) => k.id === k22.id)?.anonimizado, true, "F22: a lista marca o anonimizado (r5)");
      // r6 (P1-3): quem só vê Marketing (sem o papel da Privacidade) recebe o cartão anonimizado sem os registros; padrão fechado.
      assert.deepEqual((await contatos.detalheContato(txc, A.empresa, k22.id, { revisarPrivacidade: false })).registrosParaRevisar, [], "F22: perfil Marketing não vê os registros (r6)");
      assert.deepEqual((await contatos.detalheContato(txc, A.empresa, k22.id)).registrosParaRevisar, [], "F22: sem a opção, nada (r6)");
      // A rota decide pelo papel da sessão no servidor (Gestão = REPRESENTANTE_AUTORIZADO, o mesmo da Privacidade).
      assert.match(ler("app/api/admin/marketing/contatos/route.ts"), /detalheContato\(tx, empresaId, id, \{ revisarPrivacidade: tenant\.papelAtual === "REPRESENTANTE_AUTORIZADO" \}\)/, "F22: rota passa o papel da sessão (r6)");

      // r6 (P1-1): todo comando de Oportunidades no cartão anonimizado = 409, antes de resolver cliente: nenhum cliente,
      // vínculo, ação ou histórico novo.
      const oportunidades = carregarComBanco("lib/oportunidades/service.ts", c as never, () => null, semSavepoint, cacheMarketing) as unknown as typeof import("../../../oportunidades/service.ts");
      const contagem22 = async () => (await q<{ cl: number; ac: number; hi: number }>(`SELECT (SELECT count(*)::int FROM clientes WHERE empresa_id=$1) AS cl,
          (SELECT count(*)::int FROM oportunidades_acoes WHERE empresa_id=$1 AND contato_id=$2) AS ac,
          (SELECT count(*)::int FROM eventos_historico_cliente h JOIN clientes x ON x.id=h.cliente_id WHERE x.empresa_id=$1) AS hi`, [A.empresa, k22.id])).rows[0];
      const antes22 = await contagem22();
      const alvo22 = { tipo: "CONTATO" as const, id: k22.id };
      for (const cmd of [
        { acao: "agendar", alvo: alvo22, esperada: null, proxima: { tipo: "Ligar", data: hoje, responsavelId: A.usuario } },
        { acao: "perder", alvo: alvo22, esperada: null, perda: { motivo: "Preço" } },
      ]) {
        const erro = await oportunidades.executarOportunidade(txc, A.empresa, A.usuario, cmd as never, true).then(() => null, (e: unknown) => e as { code?: string; httpStatus?: number });
        assert.equal(erro?.code, "MARKETING_CONTATO_ANONIMIZADO", `F22: Oportunidades "${cmd.acao}" recusado no anonimizado (r6)`);
        assert.equal(erro?.httpStatus, 409, `F22: 409 em "${cmd.acao}" (r6)`);
      }
      await assert.rejects(oportunidades.clienteDoAlvo(txc, A.empresa, alvo22), /anonimizado/, "F22: clienteDoAlvo (rota de Oportunidades) recusado (r6)");
      // r6 (P1-1): a implementação única do vínculo com negociação (botão, conversão automática, transferência do Funil)
      // também recusa o anonimizado, antes de qualquer outra regra (sem a guarda, o erro seria "sem cliente").
      const conversao = carregarComBanco("lib/marketing/conversao.ts", c as never, () => null, semSavepoint, cacheMarketing) as unknown as typeof import("../../../marketing/conversao.ts");
      const erroVinc = await conversao.vincularContatoNegociacao(txc, A.empresa, A.usuario, { id: k22.id, fechamentoId: "00000000-0000-4000-8000-000000000022" }).then(() => null, (e: unknown) => e as { code?: string; httpStatus?: number });
      assert.deepEqual([erroVinc?.code, erroVinc?.httpStatus], ["MARKETING_CONTATO_ANONIMIZADO", 409], "F22: vincularContatoNegociacao recusado no anonimizado (r6)");
      assert.deepEqual(await contagem22(), antes22, "F22: nenhum cliente, ação ou histórico novo (r6)");
      assert.deepEqual((await q<{ cliente_id: string | null; status: string }>("SELECT cliente_id::text, status FROM marketing_contatos WHERE id=$1", [k22.id])).rows[0], { cliente_id: null, status: "NOVO" }, "F22: cartão intacto (r6)");

      // F31 (r7, P1-B) — o cartão do Wall-e de production, escondido em staging, também não é editável pelo UUID: ações do
      // contato, Oportunidades e o vínculo direto com negociação dão "não encontrado" (404, como o detalhe) e nada muda.
      const clientePrd = await id("INSERT INTO clientes (nome_completo, empresa_id, telefone, whatsapp, cpf) VALUES ('Cliente r7', $1, '5561900008731', '5561900008731', $2) RETURNING id::text", [A.empresa, cpfValido()]);
      const linhaPrd = async () => (await q("SELECT cliente_id::text, status, fechamento_id::text, vinculo_cliente FROM marketing_contatos WHERE id=$1", [kPrd.id])).rows[0];
      const acoesPrd = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM oportunidades_acoes WHERE contato_id=$1", [kPrd.id])).rows[0].n;
      const [antesPrd, antesAcoesPrd] = [await linhaPrd(), await acoesPrd()];
      const erro404 = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => [(e as { code?: string }).code, (e as { httpStatus?: number }).httpStatus]);
      for (const acao of [{ acao: "status", id: kPrd.id, status: "EM_ATENDIMENTO" }, { acao: "vincular-cliente", id: kPrd.id, clienteId: clientePrd }, { acao: "preparar-negociacao", id: kPrd.id }])
        assert.deepEqual(await erro404(contatos.executarAcaoContato(txc, A.empresa, A.usuario, contatos.esquemaAcaoContato.parse(acao))), ["MARKETING_NAO_ENCONTRADO", 404], `F31: Marketing "${acao.acao}" no cartão de production = 404`);
      const alvoPrd = { tipo: "CONTATO" as const, id: kPrd.id };
      assert.deepEqual(await erro404(oportunidades.executarOportunidade(txc, A.empresa, A.usuario, { acao: "agendar", alvo: alvoPrd, esperada: null, proxima: { tipo: "Ligar", data: hoje, responsavelId: A.usuario } } as never, true)), ["MARKETING_NAO_ENCONTRADO", 404], "F31: Oportunidades agendar = 404");
      assert.deepEqual(await erro404(oportunidades.clienteDoAlvo(txc, A.empresa, alvoPrd)), ["MARKETING_NAO_ENCONTRADO", 404], "F31: clienteDoAlvo = 404");
      assert.deepEqual(await erro404(conversao.vincularContatoNegociacao(txc, A.empresa, A.usuario, { id: kPrd.id, fechamentoId: "00000000-0000-4000-8000-000000000031" })), ["MARKETING_NAO_ENCONTRADO", 404], "F31: vincularContatoNegociacao = 404");
      assert.deepEqual(await linhaPrd(), antesPrd, "F31: cartão de production intacto");
      assert.equal(await acoesPrd(), antesAcoesPrd, "F31: nenhuma ação nova");
      // Controles: o mesmo cartão é editável no próprio ambiente; o de staging, em staging; contato sem vínculo do Wall-e, sempre.
      await conversao.exigirContatoEditavel(txc, kPrd.id, "production");
      await conversao.exigirContatoEditavel(txc, kStg.id);
      const semWalle = await id("INSERT INTO marketing_contatos (empresa_id, canal_atendimento, nome, telefone, chave_idempotencia, vinculo_cliente) VALUES ($1, 'TELEFONE', 'Contato manual r7', '5561900008732', 'r7-sem-walle-0000001', 'SEM_CLIENTE') RETURNING id::text", [A.empresa]);
      await conversao.exigirContatoEditavel(txc, semWalle);
      await conversao.exigirContatoEditavel(txc, semWalle, null);

      // F29 (r6, P2-3) — evento do histórico de cliente de OUTRA empresa citando o id do cartão não motiva o revisar (mesmo
      // corte do detalhe): o cartão sai anonimizado, sem revisar.
      const f29 = "5561900008602";
      await receber(aStg, f29, FESTA, "Rui WhatsApp");
      await processar(aStg);
      const [k29] = await cartoes(A.empresa, [f29]);
      const clienteB29 = await id("INSERT INTO clientes (nome_completo, empresa_id, telefone, whatsapp, cpf) VALUES ('Cliente de outra empresa', $1, '5561900008697', '5561900008697', $2) RETURNING id::text", [B.empresa, cpfValido()]);
      await q("INSERT INTO eventos_historico_cliente (cliente_id, tipo_evento, origem, entidade_tipo, entidade_id, metadata, critico) VALUES ($1, 'CONTATO_MARKETING_VINCULADO', 'CRM_INTERNO', 'MARKETING_CONTATO', $2, '{}'::jsonb, false)", [clienteB29, k29.id]);
      const ex29 = await aStg.privacidade.excluirConversaAPedido(A.sessao, { conversaId: (await conversa(A.empresa, "staging", f29)).id, motivo: "PEDIDO_DO_TITULAR" });
      assert.deepEqual((ex29 as { funil?: unknown }).funil, { anonimizados: 1, preservados: 0, revisar: 0, revisarIds: [] }, "F29: histórico de outra empresa não motiva o revisar (r6)");
      assert.deepEqual((await contatos.detalheContato(txc, A.empresa, k29.id, { revisarPrivacidade: true })).registrosParaRevisar, [], "F29: e o detalhe concorda (r6)");

      // F32 (r7, P1-A) — a equipe corrigiu a origem do cartão com um motivo que identifica o titular (texto livre). Depois
      // da exclusão a pedido, o cartão vai a revisar (texto da equipe) e a resposta do detalhe é cortada por perfil.
      const f32 = "5561900008603";
      await receber(aStg, f32, FESTA, "Rui WhatsApp");
      await processar(aStg);
      const [k32] = await cartoes(A.empresa, [f32]);
      const MOTIVO32 = "Rui ligou do 61 99999-2929 e disse que veio pela vizinha Marta";
      // r8 (P1/P3): a campanha tem nome livre que cita o titular e a atribuição leva UTM com sentinela própria.
      const CAMPANHA32 = "Indicação Sentinela32 — festa do titular";
      const UTM32 = "utm-sentinela-32";
      const campanha32 = await id(`INSERT INTO marketing_campanhas (empresa_id, codigo, nome, canal, origem_codigo, inicio, utm_source, utm_medium, criada_por, atualizada_por)
        VALUES ($1, 'r8-sentinela-32', $2, 'INSTAGRAM', 'INSTAGRAM', '2026-11-01', 'instagram', 'social', $3, $3) RETURNING id::text AS id`, [A.empresa, CAMPANHA32, A.usuario]);
      const vig32 = (await q<{ id: string }>("SELECT id::text FROM marketing_atribuicoes WHERE empresa_id=$1 AND alvo_tipo='CONTATO' AND alvo_id=$2 AND vigente", [A.empresa, k32.id])).rows[0];
      if (vig32) await atribuicao.corrigirAtribuicao(txc as never, A.empresa, { alvoTipo: "CONTATO", alvoId: k32.id, origemCodigo: "INDICACAO", metodo: "INFORMADO", detalhe: "Marta, vizinha", contatoId: k32.id, registradoPor: A.usuario, motivo: MOTIVO32, idEsperado: vig32.id, campanhaId: campanha32, utm: { utm_content: UTM32 } });
      else await q("INSERT INTO marketing_atribuicoes (empresa_id, alvo_tipo, alvo_id, origem_codigo, metodo, detalhe, motivo, contato_id, campanha_id, utm) VALUES ($1, 'CONTATO', $2, 'INDICACAO', 'INFORMADO', 'Marta, vizinha', $3, $2, $4, $5::jsonb)", [A.empresa, k32.id, MOTIVO32, campanha32, JSON.stringify({ utm_content: UTM32 })]);
      // Controle: antes da anonimização, o perfil Marketing vê o motivo, a campanha e a UTM (o corte abaixo não passa por acaso).
      const antes32 = JSON.stringify(await contatos.detalheContato(txc, A.empresa, k32.id, { revisarPrivacidade: false }));
      for (const trecho of [MOTIVO32, "Sentinela32", UTM32]) assert.ok(antes32.includes(trecho), `F32: "${trecho}" visível antes da anonimização`);
      assert.ok((await contatos.listarContatos(txc, A.empresa, { campanhaId: campanha32 })).some((k) => k.id === k32.id), "F32: filtro por campanha acha o cartão antes");
      const ex32 = await aStg.privacidade.excluirConversaAPedido(A.sessao, { conversaId: (await conversa(A.empresa, "staging", f32)).id, motivo: "PEDIDO_DO_TITULAR" });
      assert.deepEqual((ex32 as { funil?: unknown }).funil, { anonimizados: 0, preservados: 0, revisar: 1, revisarIds: [k32.id] }, "F32: motivo da equipe = revisar, com o id");
      // r7 (P1-A): a resposta COMPLETA do detalhe para o perfil Marketing (e sem a opção) não traz o texto livre da equipe
      // em parte alguma; a da Gestão traz (é quem revisa). As atribuições continuam listadas (origem, sem os textos).
      for (const [perfil, opcoes] of [["Marketing", { revisarPrivacidade: false }], ["sem a opção", {}]] as const) {
        const d = await contatos.detalheContato(txc, A.empresa, k32.id, opcoes);
        const json = JSON.stringify(d);
        assert.equal(d.anonimizado, true);
        assert.ok(d.atribuicoes.some((a) => a.origemCodigo === "INDICACAO"), `F32: ${perfil} ainda vê a origem`);
        for (const trecho of ["99999-2929", "Marta", "vizinha", "Sentinela32", campanha32, UTM32]) assert.equal(json.includes(trecho), false, `F32: ${perfil} não recebe "${trecho}" na resposta (r7/r8)`);
      }
      // r8 (P1): a lista também sai sem a campanha, e o filtro por campanha não devolve o anonimizado.
      const lista32 = JSON.stringify((await contatos.listarContatos(txc, A.empresa, {})).filter((k) => k.id === k32.id));
      assert.ok(lista32.includes(k32.id), "F32: o cartão segue na lista");
      for (const trecho of ["Sentinela32", campanha32]) assert.equal(lista32.includes(trecho), false, `F32: a lista não traz "${trecho}" (r8)`);
      assert.equal((await contatos.listarContatos(txc, A.empresa, { campanhaId: campanha32 })).some((k) => k.id === k32.id), false, "F32: filtro por campanha não devolve o anonimizado (r8)");
      const dGestao32 = await contatos.detalheContato(txc, A.empresa, k32.id, { revisarPrivacidade: true });
      assert.ok(dGestao32.atribuicoes.some((a) => a.motivo === MOTIVO32 && a.detalhe === "Marta, vizinha"), "F32: a Gestão recebe o motivo e o detalhe nas próprias atribuições (r7)");
      assert.ok(dGestao32.atribuicoes.some((a) => a.utm.utm_content === UTM32 && a.campanhaNome === CAMPANHA32), "F32: a Gestão recebe a UTM e a campanha nas atribuições (r8)");
      assert.deepEqual([dGestao32.campanhaId, dGestao32.campanhaNome], [campanha32, CAMPANHA32], "F32: a Gestão recebe a campanha do cartão (r8)");
      assert.ok(dGestao32.registrosParaRevisar.some((r) => (r.texto ?? "").includes(UTM32)), "F32: a UTM aparece no registro a revisar (r8)");
      const gestao32 = JSON.stringify(dGestao32);
      assert.ok(gestao32.includes(MOTIVO32) && gestao32.includes("Marta, vizinha"), "F32: a Gestão recebe o motivo e o detalhe para revisar (r7)");

      // F33 (r8, P2) — a UTM é o ÚNICO texto da equipe no cartão (sem motivo nem detalhe): ainda assim é resíduo, o cartão
      // vai a revisar com o id e a Gestão vê a UTM no registro; o Marketing não.
      const f33 = "5561900008604";
      const UTM33 = "utm-sentinela-33";
      await receber(aStg, f33, FESTA, "Teo WhatsApp");
      await processar(aStg);
      const [k33] = await cartoes(A.empresa, [f33]);
      assert.equal((await q("SELECT 1 FROM marketing_atribuicoes WHERE empresa_id=$1 AND (contato_id=$2 OR alvo_id=$2)", [A.empresa, k33.id])).rows.length, 0, "F33: a captura não grava atribuição");
      await q("INSERT INTO marketing_atribuicoes (empresa_id, alvo_tipo, alvo_id, origem_codigo, metodo, contato_id, utm) VALUES ($1, 'CONTATO', $2, 'INSTAGRAM', 'INFORMADO', $2, $3::jsonb)", [A.empresa, k33.id, JSON.stringify({ utm_content: UTM33 })]);
      assert.equal((await q("SELECT 1 FROM marketing_atribuicoes WHERE empresa_id=$1 AND contato_id=$2 AND (detalhe IS NOT NULL OR motivo IS NOT NULL OR alvo_tipo<>'CONTATO')", [A.empresa, k33.id])).rows.length, 0, "F33: só a UTM como texto da equipe");
      const ex33 = await aStg.privacidade.excluirConversaAPedido(A.sessao, { conversaId: (await conversa(A.empresa, "staging", f33)).id, motivo: "PEDIDO_DO_TITULAR" });
      assert.deepEqual((ex33 as { funil?: unknown }).funil, { anonimizados: 0, preservados: 0, revisar: 1, revisarIds: [k33.id] }, "F33: UTM da equipe = revisar, com o id (r8)");
      assert.ok((await contatos.detalheContato(txc, A.empresa, k33.id, { revisarPrivacidade: true })).registrosParaRevisar.some((r) => (r.texto ?? "").includes(UTM33)), "F33: a Gestão vê a UTM no registro a revisar");
      assert.equal(JSON.stringify(await contatos.detalheContato(txc, A.empresa, k33.id, { revisarPrivacidade: false })).includes(UTM33), false, "F33: o Marketing não recebe a UTM");
      // Controle: cartão não anonimizado com motivo segue mostrando o motivo para o Marketing.
      assert.equal(JSON.stringify(await contatos.detalheContato(txc, A.empresa, kStg.id, { revisarPrivacidade: false })).includes("Rui ligou"), false);

      // F35 (r9, P2) — a campanha é o ÚNICO resíduo da equipe no cartão (sem detalhe, motivo, UTM nem outro alvo): o nome
      // da campanha é livre e o vínculo persiste, então o cartão vai a revisar com o id e a Gestão vê o nome no registro.
      const f35 = "5561900008605";
      await receber(aStg, f35, FESTA, "Lia WhatsApp");
      await processar(aStg);
      const [k35] = await cartoes(A.empresa, [f35]);
      const CAMPANHA35 = "Indicação Sentinela35 — prima do titular";
      const campanha35 = await id(`INSERT INTO marketing_campanhas (empresa_id, codigo, nome, canal, origem_codigo, inicio, utm_source, utm_medium, criada_por, atualizada_por)
        VALUES ($1, 'r9-sentinela-35', $2, 'INSTAGRAM', 'INSTAGRAM', '2026-11-01', 'instagram', 'social', $3, $3) RETURNING id::text AS id`, [A.empresa, CAMPANHA35, A.usuario]);
      await q("INSERT INTO marketing_atribuicoes (empresa_id, alvo_tipo, alvo_id, origem_codigo, metodo, contato_id, campanha_id) VALUES ($1, 'CONTATO', $2, 'INSTAGRAM', 'INFORMADO', $2, $3)", [A.empresa, k35.id, campanha35]);
      assert.equal((await q("SELECT 1 FROM marketing_atribuicoes WHERE empresa_id=$1 AND contato_id=$2 AND (detalhe IS NOT NULL OR motivo IS NOT NULL OR COALESCE(utm, '{}'::jsonb) <> '{}'::jsonb OR alvo_tipo<>'CONTATO')", [A.empresa, k35.id])).rows.length, 0, "F35: só a campanha como resíduo");
      const ex35 = await aStg.privacidade.excluirConversaAPedido(A.sessao, { conversaId: (await conversa(A.empresa, "staging", f35)).id, motivo: "PEDIDO_DO_TITULAR" });
      assert.deepEqual((ex35 as { funil?: unknown }).funil, { anonimizados: 0, preservados: 0, revisar: 1, revisarIds: [k35.id] }, "F35: campanha da equipe = revisar, com o id (r9)");
      assert.ok((await contatos.detalheContato(txc, A.empresa, k35.id, { revisarPrivacidade: true })).registrosParaRevisar.some((r) => (r.texto ?? "").includes("Sentinela35")), "F35: a Gestão vê o nome da campanha no registro a revisar (r9)");
      const mkt35 = JSON.stringify(await contatos.detalheContato(txc, A.empresa, k35.id, { revisarPrivacidade: false }));
      for (const trecho of ["Sentinela35", campanha35]) assert.equal(mkt35.includes(trecho), false, `F35: o Marketing não recebe "${trecho}"`);

      // F37 (r9, P3) — pela ROTA (não pelo texto do arquivo): sessão de Marketing (ADMINISTRATIVO com MARKETING_VISUALIZAR)
      // pedindo ?revisarPrivacidade=true na lista e no detalhe não recebe a campanha nem os textos do cartão anonimizado.
      const u37 = await id("INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, 'Marketing sintético', $2, 'ADMINISTRATIVO', true) RETURNING id::text", [`${cod("u")}@example.test`, SENHA]);
      const m37 = await id("INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', clock_timestamp(), 'ADMINISTRATIVO') RETURNING id::text", [A.empresa, u37]);
      await q("UPDATE memberships SET status = 'ATIVA' WHERE id = $1::uuid", [m37]);
      await q("INSERT INTO marketing_membership_capacidades(empresa_id,membership_id,capacidade,concedido_por,motivo) VALUES($1,$2,'MARKETING_VISUALIZAR',$3,'Fixture Marketing r9')", [A.empresa, m37, A.usuario]);
      let sessaoRota: unknown = { usuario_id: u37, nome: "Marketing sintético", papel: "ADMINISTRATIVO", empresa_ativa_id: A.empresa };
      type RotaGet = { GET(r: unknown): Promise<{ status: number; json(): Promise<{ data?: Record<string, unknown> }> }> };
      const rotaContatos = carregarComBanco("app/api/admin/marketing/contatos/route.ts", c as never, () => sessaoRota, semSavepoint, new Map()) as unknown as RotaGet;
      const chamar37 = async (consulta: string) => {
        const r = await rotaContatos.GET(pedido(`http://127.0.0.1:3000/api/admin/marketing/contatos?${consulta}`));
        const j = await r.json();
        assert.equal(r.status, 200, JSON.stringify(j));
        return j.data as Record<string, unknown>;
      };
      const lista37 = await chamar37("revisarPrivacidade=true");
      const item37 = (lista37.contatos as { id: string; campanhaId: string | null; campanhaNome: string | null }[]).find((k) => k.id === k32.id);
      assert.ok(item37, "F37: o cartão anonimizado segue na lista da rota");
      assert.deepEqual([item37!.campanhaId, item37!.campanhaNome], [null, null], "F37: a lista da rota (Marketing, ?revisarPrivacidade=true) sem a campanha");
      for (const trecho of ["Sentinela32", campanha32]) assert.equal(JSON.stringify(item37).includes(trecho), false, `F37: item da lista sem "${trecho}"`);
      const filtro37 = await chamar37(`revisarPrivacidade=true&campanhaId=${campanha32}`);
      assert.equal((filtro37.contatos as { id: string }[]).some((k) => k.id === k32.id), false, "F37: o filtro por campanha da rota não devolve o anonimizado");
      const det37 = (await chamar37(`id=${k32.id}&revisarPrivacidade=true`)).contato as { registrosParaRevisar: unknown[] };
      const det37json = JSON.stringify(det37);
      for (const trecho of ["Sentinela32", campanha32, UTM32, "Marta", "99999-2929"]) assert.equal(det37json.includes(trecho), false, `F37: detalhe da rota (Marketing) sem "${trecho}"`);
      assert.deepEqual(det37.registrosParaRevisar, [], "F37: o Marketing não recebe os registros a revisar pela rota");
      // Controle: a Gestão, pela mesma rota, recebe a campanha do cartão (a rota corta por papel, não por acaso).
      sessaoRota = { usuario_id: A.usuario, nome: "Harness funil", papel: "REPRESENTANTE_AUTORIZADO", empresa_ativa_id: A.empresa };
      const detGestao37 = (await chamar37(`id=${k32.id}`)).contato as { campanhaNome: string | null };
      assert.equal(detGestao37.campanhaNome, CAMPANHA32, "F37: a Gestão recebe a campanha pela rota");

      // F30 (r6, P1-2) — formulário público do site × exclusão a pedido (empresa FOR UPDATE, depois o telefone). A "exclusão"
      // aqui segura a empresa como o Tenant Context; o formulário espera a empresa ANTES de pegar o telefone, então a
      // exclusão pega o telefone sem esperar (sem 40P01) e o formulário termina depois.
      const siteServico = carregarComBanco("lib/marketing/site/servico.ts", c as never, () => null, semSavepoint, cacheMarketing) as unknown as typeof import("../../../marketing/site/servico.ts");
      const site30 = (await withTransaction((tx) => siteServico.criarSite(tx as never, B.empresa, B.usuario, null, cod("walle-r6-")))).id; // criarSite usa SAVEPOINT: precisa de transação
      const fone30 = "5561900008930";
      const exclusao30 = await conectarDescartavel({ travar: false });
      try {
        await exclusao30.query("BEGIN");
        await exclusao30.query("SET LOCAL lock_timeout = '5s'");
        await exclusao30.query("SELECT id FROM empresas WHERE id=$1 FOR UPDATE", [B.empresa]);
        const pid30 = Number((await exclusao30.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid);
        // r7 (P3-A): o PID exato do formulário, lido na própria transação dele.
        let marcarPid30!: (p: number) => void;
        const pidForm30 = new Promise<number>((r) => { marcarPid30 = r; });
        const form30 = withTransaction(async (tx) => {
          marcarPid30(Number((await tx.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid));
          return contatos.capturarContatoPublico(tx, { siteId: site30, empresaId: B.empresa, estabelecimentoId: null },
          { nome: "Pedido do site", telefone: fone30, email: null, dataDesejada: null, convidados: null, mensagem: null, chave: cod("site-r6-") }, { codigoCampanha: null, utm: {}, descartados: [] } as never);
        });
        const pidF30 = await pidForm30;
        assert.equal(await esperarAte(q, `SELECT 1 FROM pg_stat_activity WHERE pid=${pidF30} AND ${pid30} = ANY(pg_blocking_pids(pid))`), true, "F30: o formulário espera a empresa");
        assert.deepEqual((await q<{ b: number[] }>("SELECT pg_blocking_pids($1::int) AS b", [pidF30])).rows[0].b.map(Number), [pid30], "F30: o par exato (formulário espera a exclusão, pelo PID)");
        await exclusao30.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [contatos.chaveTravaTelefone(B.empresa, fone30)]);
        await exclusao30.query("COMMIT");
        assert.equal((await form30).repetido, false, "F30: o formulário termina depois (sem 40P01)");
      } finally {
        await exclusao30.end();
      }
      assert.equal((await cartoes(B.empresa, [fone30])).length, 1, "F30: o pedido do site foi gravado");

      // Site externo: cada clique é agregado; apenas a mensagem recebida cria atribuição. r2 (136): só campanha com destino
      // externo recebe clique e atribuição do site; a 136 é aplicada aqui e a campanha sem site é marcada.
      for (const sql of M136) await q(sql);
      await q("UPDATE marketing_campanhas SET destino_externo = true WHERE id = $1", [campanha35]);
      process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID = A.empresa;
      try {
        const rotaSite = carregarComBanco("app/api/publico/marketing/site-kidmais/evento/route.ts", c as never, () => null, semSavepoint, cacheMarketing) as { POST(req: ReturnType<typeof pedido>): Promise<Response> };
        const evento = (tipo: string, origem = "https://kidmaisfestas.com") => rotaSite.POST(pedido(
          `http://localhost/api/publico/marketing/site-kidmais/evento?evento=${tipo}&campanha=${campanha35}`, undefined, "POST", { origin: origem }));
        assert.equal((await evento("visita", "https://example.invalid")).status, 403);
        assert.equal((await evento("visita")).status, 204);
        assert.equal((await evento("whatsapp")).status, 204);
        const contagem = await q("SELECT tipo, count(*)::int AS n FROM marketing_eventos WHERE empresa_id=$1 AND campanha_id=$2 GROUP BY tipo ORDER BY tipo", [A.empresa, campanha35]);
        assert.deepEqual(contagem.rows, [{ tipo: "CLIQUE_LINK_CAMPANHA", n: 1 }, { tipo: "CLIQUE_WHATSAPP", n: 1 }]);
        const textoSite = `${FESTA}\n\nOrigem: instagram | Campanha: ${campanha35} | Anúncio: criativo-A\nRef. iA.Fest: ${campanha35}`;
        roteiro.set(textoSite, { tipos: ["PRECOS"], convidados: 60 });
        const telefoneSite = "5561900008991";
        const clienteSite = await id("INSERT INTO clientes (nome_completo,empresa_id,telefone,whatsapp,cpf) VALUES ('Contato site',$1,$2,$2,$3) RETURNING id", [A.empresa, telefoneSite, cpfValido()]);
        await receber(aStg, telefoneSite, textoSite);
        await processar(aStg);
        const [cartaoSite] = await cartoes(A.empresa, [telefoneSite]);
        const origem = (alvo: string) => q("SELECT campanha_id, origem_codigo, metodo FROM marketing_atribuicoes WHERE empresa_id=$1 AND alvo_id=$2 AND vigente", [A.empresa, alvo]);
        assert.deepEqual((await origem(cartaoSite.id)).rows, [{ campanha_id: campanha35, origem_codigo: "INSTAGRAM", metodo: "INFORMADO" }]);
        await receber(aStg, telefoneSite, textoSite);
        await processar(aStg);
        assert.equal((await origem(cartaoSite.id)).rows.length, 1);
        await q("BEGIN");
        try {
          await travarConfiguracaoAgenda(txc, A.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
          const negocioSite = await fechamento(c as never, A.empresa, baseComercial, clienteSite, { data: somarDias(DATA, 7) });
          await conversao.vincularContatoNegociacao(txc, A.empresa, A.usuario, { id: cartaoSite.id, fechamentoId: negocioSite });
          assert.deepEqual((await origem(negocioSite)).rows, [{ campanha_id: campanha35, origem_codigo: "INSTAGRAM", metodo: "HERDADO" }]);
        } finally { await q("ROLLBACK"); }
        await receber(bStg, telefoneSite, textoSite);
        await processar(bStg);
        assert.equal((await q("SELECT 1 FROM marketing_atribuicoes WHERE empresa_id=$1 AND campanha_id=$2", [B.empresa, campanha35])).rows.length, 0);
      } finally { delete process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID; }

      // F23 (r4, P1-2) — atribuição que liga o cartão a OUTRO alvo (CLIENTE), sem texto da equipe: também revisar, com o id.
      const f23 = "5561900008601";
      await receber(aStg, f23, FESTA, "Duda WhatsApp");
      await processar(aStg);
      const [k23] = await cartoes(A.empresa, [f23]);
      const cliente23 = await id("INSERT INTO clientes (nome_completo, empresa_id, telefone, whatsapp, cpf) VALUES ('Cliente da origem', $1, '5561900008698', '5561900008698', $2) RETURNING id::text", [A.empresa, cpfValido()]);
      await atribuicao.registrarSeAusente(txc as never, A.empresa, { alvoTipo: "CLIENTE", alvoId: cliente23, origemCodigo: "INSTAGRAM", metodo: "INFORMADO", contatoId: k23.id, registradoPor: A.usuario });
      // Recorte (r5): antes da anonimização, o mesmo cartão (já com a atribuição de outro alvo) não traz registros a conferir.
      assert.deepEqual((await contatos.detalheContato(txc, A.empresa, k23.id, { revisarPrivacidade: true })).registrosParaRevisar, [], "F23: registros a conferir só depois de anonimizado (r5)");
      const ex23 = await aStg.privacidade.excluirConversaAPedido(A.sessao, { conversaId: (await conversa(A.empresa, "staging", f23)).id, motivo: "PEDIDO_DO_TITULAR" });
      assert.deepEqual((ex23 as { funil?: unknown }).funil, { anonimizados: 0, preservados: 0, revisar: 1, revisarIds: [k23.id] }, "F23: atribuição CLIENTE com o cartão = revisar, com o id");
      assert.equal((await q<{ telefone: string }>("SELECT telefone FROM marketing_contatos WHERE id=$1", [k23.id])).rows[0].telefone, TELEFONE_ANONIMIZADO, "F23: anonimizado mesmo assim");
      const d23 = await contatos.detalheContato(txc, A.empresa, k23.id, { revisarPrivacidade: true });
      assert.ok(d23.registrosParaRevisar.some((r) => r.tipo === "ATRIBUICAO" && r.rotulo === "Origem INSTAGRAM do cliente"), "F23: o detalhe mostra a atribuição de outro alvo que motivou o revisar (r5)");
      // Recorte: o detalhe de um cartão não anonimizado não traz registros a conferir.
      assert.deepEqual((await contatos.detalheContato(txc, A.empresa, kStg.id, { revisarPrivacidade: true })).registrosParaRevisar, [], "F23: só o anonimizado traz registros (r5)");

      // F38 (r3, P2 do Astra r2) — duas conexões: a mudança comercial segura a empresa do opt-in com FOR NO KEY UPDATE
      // (como as ofertas) e bloqueia o acesso; a captura com referência espera (FOR SHARE), e depois do COMMIT cria o
      // cartão SEM atribuir. Com FOR KEY SHARE ela passaria da 1ª trava, travaria a conversa e só esperaria na trava FOR SHARE
      // da atribuição (upgrade no meio da transação), o que as asserções de modo e de tabelas abaixo pegam.
      process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID = A.empresa;
      try {
        assert.equal((await q("SELECT 1 FROM pg_class WHERE oid = to_regclass('public.empresa_assinaturas')")).rows.length, 1, "F38: modelo comercial (067) instalado");
        assert.equal((await q("SELECT 1 FROM empresa_assinaturas WHERE empresa_id=$1", [A.empresa])).rows.length, 0, "F38: A sem assinatura (acesso completo)");
        const pendente38 = (fone: string) => id(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, oportunidade_pendente_em, contexto)
          VALUES ($1, 'staging', $2, clock_timestamp(), jsonb_build_object('campanhaSitePendente', $3::text)) RETURNING id::text`, [A.empresa, fone, campanha35]);
        const atribuida38 = async (fone: string) => {
          const [k] = await cartoes(A.empresa, [fone]);
          return { k, campanhas: k ? (await q<{ campanha_id: string }>("SELECT campanha_id::text FROM marketing_atribuicoes WHERE empresa_id=$1 AND alvo_id=$2 AND vigente", [A.empresa, k.id])).rows.map((r) => r.campanha_id) : [] };
        };
        // Controle: sem a mudança comercial, a mesma montagem atribui.
        const controle38 = "5561900008381";
        const cvControle38 = await pendente38(controle38);
        assert.equal(await withTransaction((tx) => capturarOportunidade(tx, cvControle38)), "CRIADO", "F38 controle: cartão");
        assert.deepEqual((await atribuida38(controle38)).campanhas, [campanha35], "F38 controle: atribui sem disputa");
        const fone38 = "5561900008382";
        const cv38 = await pendente38(fone38);
        const comercial38 = await conectarDescartavel({ travar: false });
        let emCurso38: Promise<unknown> | null = null;
        try {
          await comercial38.query("BEGIN");
          await comercial38.query("SET LOCAL lock_timeout = '10s'");
          await comercial38.query("SELECT id FROM empresas WHERE id=$1 FOR NO KEY UPDATE", [A.empresa]);
          const pid38 = Number((await comercial38.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid);
          let marcarPid38!: (p: number) => void;
          let falharPid38!: (e: unknown) => void;
          const pidCaptura38 = new Promise<number>((r, f) => { marcarPid38 = r; falharPid38 = f; });
          const captura38 = withTransaction(async (tx) => {
            marcarPid38(Number((await tx.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid));
            return capturarOportunidade(tx, cv38);
          });
          // Falha antes de marcar o PID (conexão, pg_backend_pid) rejeita a espera em vez de deixá-la pendurada.
          captura38.catch(falharPid38);
          emCurso38 = captura38;
          const pidC38 = await pidCaptura38;
          const esperou38 = await esperarAte(q, `SELECT 1 FROM pg_stat_activity WHERE pid=${pidC38} AND ${pid38} = ANY(pg_blocking_pids(pid))`, 5_000);
          const modo38 = (await q<{ mode: string }>("SELECT l.locktype || ':' || l.mode || ':' || l.granted AS mode FROM pg_locks l WHERE l.pid=$1 AND l.locktype IN ('tuple','transactionid') ORDER BY 1", [pidC38])).rows.map((r) => r.mode);
          // Espera na 1ª trava: da conversa, só a leitura sem trava (AccessShareLock); nada mais em conversas nem em contatos.
          const tabelas38 = (await q<{ t: string }>("SELECT l.relation::regclass::text AS t FROM pg_locks l WHERE l.pid=$1 AND l.locktype='relation' AND l.mode <> 'AccessShareLock' AND l.relation::regclass::text IN ('whatsapp_atendimento_conversas','marketing_contatos') ORDER BY 1", [pidC38])).rows.map((r) => r.t);
          // Só agora o acesso é bloqueado: teste vencido há 300 dias. O gatilho da 074a toma a empresa FOR UPDATE neste INSERT;
          // por isso a espera acima é medida antes dele, com a transação comercial segurando apenas FOR NO KEY UPDATE.
          await comercial38.query(`INSERT INTO empresa_assinaturas (empresa_id, situacao, teste_inicio, teste_fim)
            VALUES ($1, 'TESTE', clock_timestamp() - interval '330 days', clock_timestamp() - interval '300 days')`, [A.empresa]);
          await comercial38.query("COMMIT");
          assert.ok(modo38.some((m) => m.startsWith("tuple:RowShareLock")) && !modo38.some((m) => m.startsWith("tuple:AccessShareLock")), "F38: a 1ª trava pedida é FOR SHARE (RowShareLock), não FOR KEY SHARE");
          assert.deepEqual(tabelas38, [], "F38: a captura esperou na 1ª trava (empresa), antes de travar a conversa");
          assert.equal(esperou38, true, "F38: a captura esperou a mudança comercial (FOR SHARE × FOR NO KEY UPDATE)");
          console.log("EVIDENCIA " + JSON.stringify({ cenario: "F38", esperou: esperou38, travaPedida: modo38, tabelasAntesDaEspera: tabelas38 }));
          assert.equal(await captura38, "CRIADO", "F38: depois do COMMIT a captura cria o cartão");
        } finally {
          await comercial38.query("ROLLBACK").catch(() => undefined);
          // Com a trava comercial liberada, a captura em curso termina antes de fechar a conexão e seguir.
          if (emCurso38) await emCurso38.catch(() => undefined);
          await comercial38.end();
        }
        const r38 = await atribuida38(fone38);
        assert.ok(r38.k, "F38: cartão criado");
        assert.deepEqual(r38.campanhas, [], "F38: sem atribuição (a decisão viu o acesso bloqueado, confirmado)");
        const contexto38 = (await q<{ contexto: Record<string, unknown> | null; pendente: string | null }>("SELECT contexto, oportunidade_pendente_em::text AS pendente FROM whatsapp_atendimento_conversas WHERE id=$1", [cv38])).rows[0];
        assert.deepEqual([Object.keys(contexto38.contexto ?? {}), contexto38.pendente], [[], null], "F38: marca e referência limpas, nada guardado");
      } finally {
        // O teste da assinatura só avança: volta o acesso completo para os cenários seguintes.
        await q("UPDATE empresa_assinaturas SET teste_fim = clock_timestamp() + interval '30 days' WHERE empresa_id=$1", [A.empresa]);
        delete process.env.MARKETING_SITE_KIDMAIS_EMPRESA_ID;
      }

      // F39 (Astra r11, P2) — origem manual × anonimização, duas transações nas duas ordens, pela mesma linha do cartão.
      // A espera é lida no banco (pg_blocking_pids pelo PID da transação que segura o cartão), sem espera fixa.
      const origem39 = async (tx: ReturnType<typeof executor>, k: string, detalhe: string) => {
        const vig = (await tx.query<{ id: string }>("SELECT id::text FROM marketing_atribuicoes WHERE empresa_id=$1 AND alvo_tipo='CONTATO' AND alvo_id=$2 AND vigente", [A.empresa, k])).rows[0];
        return atribuicao.registrarOrigemManual(tx as never, A.empresa, A.usuario, vig
          ? { alvoTipo: "CONTATO", alvoId: k, origemCodigo: "INDICACAO", detalhe, corrigeId: vig.id, motivo: "Correção sintética F39" }
          : { alvoTipo: "CONTATO", alvoId: k, origemCodigo: "INDICACAO", detalhe });
      };
      const atribuicoes39 = async (k: string) => (await q<{ n: number }>("SELECT count(*)::int AS n FROM marketing_atribuicoes WHERE empresa_id=$1 AND alvo_tipo='CONTATO' AND alvo_id=$2", [A.empresa, k])).rows[0].n;
      const pidDe = async (x: Awaited<ReturnType<typeof conectarDescartavel>>) => Number((await x.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid);
      // (a) A escrita trava o cartão primeiro e grava; a exclusão espera e, depois do COMMIT, conta a atribuição nos resíduos.
      const f39a = "5561900008391";
      await receber(aStg, f39a, FESTA, "Lia WhatsApp");
      await processar(aStg);
      const [k39a] = await cartoes(A.empresa, [f39a]);
      // A anonimização é chamada direto (a mesma função da exclusão a pedido), numa transação própria: a espera cai na
      // instrução que trava o cartão, e não numa anterior da exclusão (o que esconderia a foto antiga dos resíduos).
      const cv39a = (await conversa(A.empresa, "staging", f39a)).id;
      assert.equal((await q(`SELECT 1 FROM marketing_atribuicoes WHERE empresa_id=$1 AND (contato_id=$2 OR alvo_id=$2)
        AND (detalhe IS NOT NULL OR motivo IS NOT NULL OR COALESCE(utm,'{}'::jsonb)<>'{}'::jsonb OR campanha_id IS NOT NULL OR alvo_tipo<>'CONTATO')`, [A.empresa, k39a.id])).rows.length, 0, "F39a: sem resíduo antes da escrita");
      const escrita39a = await conectarDescartavel({ travar: false });
      const anonimiza39a = await conectarDescartavel({ travar: false });
      let anonimizacao39a: Promise<unknown> | null = null;
      try {
        await escrita39a.query("BEGIN");
        await escrita39a.query("SET LOCAL lock_timeout = '10s'");
        await origem39(executor(escrita39a), k39a.id, "Sentinela39a, indicação da vizinha");
        const pidEscrita = await pidDe(escrita39a);
        await anonimiza39a.query("BEGIN");
        await anonimiza39a.query("SET LOCAL lock_timeout = '10s'");
        const pidAnonimiza = await pidDe(anonimiza39a);
        anonimizacao39a = anonimizarOportunidadesDaConversa(executor(anonimiza39a), A.empresa, "staging", cv39a, f39a);
        anonimizacao39a.catch(() => undefined);
        const esperou = await esperarAte(q, `SELECT 1 FROM pg_stat_activity WHERE pid=${pidAnonimiza} AND ${pidEscrita} = ANY(pg_blocking_pids(pid))`);
        const travaPedida = (await q<{ t: string }>("SELECT l.relation::regclass::text AS t FROM pg_locks l WHERE l.pid=$1 AND NOT l.granted AND l.locktype IN ('transactionid','tuple') LIMIT 1", [pidAnonimiza])).rows.length;
        await escrita39a.query("COMMIT");
        assert.equal(esperou, true, "F39a: a anonimização esperou a escrita que travou o cartão");
        assert.equal(travaPedida, 1, "F39a: a espera é numa linha (o cartão), não numa trava de conversa ou telefone");
        assert.deepEqual(await anonimizacao39a, { anonimizados: 0, preservados: 0, revisar: 1, revisarIds: [k39a.id] }, "F39a: a atribuição gravada antes entra nos resíduos (revisar)");
        await anonimiza39a.query("COMMIT");
      } finally {
        await escrita39a.query("ROLLBACK").catch(() => undefined);
        await anonimiza39a.query("ROLLBACK").catch(() => undefined);
        if (anonimizacao39a) await anonimizacao39a.catch(() => undefined);
        await escrita39a.end();
        await anonimiza39a.end();
      }
      assert.equal((await cartoes(A.empresa, [f39a])).length, 0, "F39a: o cartão foi anonimizado (o telefone saiu)");
      // (b) A anonimização trava primeiro; a escrita espera e, depois do COMMIT, é recusada (cartão só leitura), nada gravado.
      const f39b = "5561900008392";
      await receber(aStg, f39b, FESTA, "Teo WhatsApp");
      await processar(aStg);
      const [k39b] = await cartoes(A.empresa, [f39b]);
      const cv39b = (await conversa(A.empresa, "staging", f39b)).id;
      const antes39b = await atribuicoes39(k39b.id);
      const anonimiza39b = await conectarDescartavel({ travar: false });
      const escrita39b = await conectarDescartavel({ travar: false });
      let gravacao39b: Promise<unknown> | null = null;
      try {
        await anonimiza39b.query("BEGIN");
        assert.deepEqual(await anonimizarOportunidadesDaConversa(executor(anonimiza39b), A.empresa, "staging", cv39b, f39b), { anonimizados: 1, preservados: 0, revisar: 0, revisarIds: [] }, "F39b: anonimizado sem resíduo");
        const pidAnonimiza = await pidDe(anonimiza39b);
        await escrita39b.query("BEGIN");
        await escrita39b.query("SET LOCAL lock_timeout = '10s'");
        const pidEscrita = await pidDe(escrita39b);
        gravacao39b = origem39(executor(escrita39b), k39b.id, "Sentinela39b, indicação da vizinha");
        gravacao39b.catch(() => undefined);
        const esperou = await esperarAte(q, `SELECT 1 FROM pg_stat_activity WHERE pid=${pidEscrita} AND ${pidAnonimiza} = ANY(pg_blocking_pids(pid))`);
        await anonimiza39b.query("COMMIT");
        assert.equal(esperou, true, "F39b: a escrita esperou a anonimização que travou o cartão");
        const erro = await gravacao39b.then(() => null, (e: unknown) => e as { code?: string; httpStatus?: number });
        assert.deepEqual([erro?.code, erro?.httpStatus], ["MARKETING_CONTATO_ANONIMIZADO", 409], "F39b: escrita recusada (cartão só leitura)");
        await escrita39b.query("ROLLBACK");
      } finally {
        await anonimiza39b.query("ROLLBACK").catch(() => undefined);
        await escrita39b.query("ROLLBACK").catch(() => undefined);
        if (gravacao39b) await gravacao39b.catch(() => undefined);
        await anonimiza39b.end();
        await escrita39b.end();
      }
      assert.equal(await atribuicoes39(k39b.id), antes39b, "F39b: nenhuma atribuição gravada");
      assert.equal((await q("SELECT 1 FROM marketing_atribuicoes WHERE empresa_id=$1 AND detalhe LIKE 'Sentinela39b%'", [A.empresa])).rows.length, 0, "F39b: o texto livre não entrou");
    } finally {
      if (ambienteAntes === undefined) delete process.env.KIDMAIS_DEPLOY_ENV; else process.env.KIDMAIS_DEPLOY_ENV = ambienteAntes;
    }

    // F18 (r2) — "Ver conversa" do funil abre a conversa mesmo fora das 100 mais recentes.
    await q(`INSERT INTO whatsapp_atendimento_conversas (empresa_id, ambiente, contato, atualizada_em)
      SELECT $1, 'staging', '55619100' || lpad(i::text, 5, '0'), clock_timestamp() + make_interval(mins => i) FROM generate_series(1, 100) i`, [A.empresa]);
    const antiga = (await conversa(A.empresa, "staging", f6)).id;
    const semPedido = (await aStg.servico.listarAtendimento(A.sessao)).conversas;
    assert.deepEqual([semPedido.length, semPedido.some((x) => x.id === antiga)], [100, false], "F18: fora das 100 mais recentes");
    const comPedido = (await aStg.servico.listarAtendimento(A.sessao, antiga)).conversas;
    assert.deepEqual([comPedido.length, comPedido.some((x) => x.id === antiga)], [100, true], "F18: a conversa pedida entra");
    const datas = comPedido.map((x) => new Date(x.atualizada_em as never).getTime());
    assert.deepEqual(datas, [...datas].sort((a, b) => b - a), "F18: a ordem da tela segue a de antes");
    // id fora do formato: a rota (app/api/admin/atendimento) já devolve 400 antes do serviço (z.uuid).

    // F19 (r3) — com vínculo gravado, o down é recusado MESMO com a confirmação (correção para frente); nada muda. A chave
    // do cartão segue durável: marca nova da mesma conversa não colide com a do cartão anterior (instante, não contagem).
    const vinculosAntes = (await q<{ n: number }>("SELECT count(*)::int AS n FROM whatsapp_atendimento_oportunidades")).rows[0].n;
    await q("SET kidmais.rollback_132 = 'descartar-vinculos'");
    await assert.rejects(q(ler(DOWN)), /já há vínculo do Wall-e gravado/, "F19: down recusado com vínculo");
    await q("ROLLBACK");
    await q("RESET kidmais.rollback_132");
    assert.equal((await q<{ n: number }>("SELECT count(*)::int AS n FROM whatsapp_atendimento_oportunidades")).rows[0].n, vinculosAntes, "F19: vínculos intactos");
    assert.equal((await q("SELECT 1 FROM pg_attribute WHERE attrelid='whatsapp_atendimento_conversas'::regclass AND attname='oportunidade_pendente_em' AND NOT attisdropped")).rows.length, 1, "F19: coluna intacta");
    const cvA6 = await conversa(A.empresa, "staging", f6);
    await q("UPDATE marketing_contatos SET status='DESCARTADO', perda_motivo='Preço', perdida_em=clock_timestamp() WHERE empresa_id=$1 AND telefone=$2 AND status IN ('NOVO','EM_ATENDIMENTO')", [A.empresa, f6]);
    await q("UPDATE whatsapp_atendimento_conversas SET oportunidade_pendente_em=clock_timestamp() WHERE id=$1", [cvA6.id]);
    assert.equal(await withTransaction((tx) => capturarOportunidade(tx, cvA6.id)), "CRIADO", "F19: cartão novo na mesma conversa, sem colisão");
    const k19 = await cartoes(A.empresa, [f6]);
    assert.equal(new Set(k19.map((k) => k.chave_idempotencia)).size, k19.length, "F19: chaves distintas");
  } finally {
    await c.end();
  }
});
