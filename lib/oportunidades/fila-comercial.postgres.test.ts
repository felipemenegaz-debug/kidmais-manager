import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { conectarDescartavel, encerrarDescartavel } from '../comercial/postgres-descartavel.ts';
import { empresa, vincular, SENHA_FALSA, carregarComBanco, pedido, executor, cliente, comercial, fechamento, type Resposta } from '../marketing/harness-postgres.ts';
import { ocultarTextoLivreParaAssistente } from '../integracoes/mcp/ocultar-texto-livre.ts';
import { travarConfiguracaoAgenda } from '../agenda/trava-configuracao.ts';
import { FRASE_RETORNO, FRASE_RETORNO_CLIENTE, FRASE_RETORNO_EQUIPE, autoriaDaPromessa, classificar, dataDoItem, dataPrometida, filaComercial, filaDoItem,
  promessaVigente, resumoFilaComercial, sinaisDoPainel, sqlAutoriaPromessa, sqlDataDoItem, sqlDataPrometida, sqlFilaDoItem, sqlMotivo, sqlPromessaVigente, SQL_CONTADORES_FILA,
  type Sinal } from './fila-comercial.ts';
import { AGORA_MENSAGENS, AGORA_SEQUENCIAS, AGORA_TABELA, HOJE_MENSAGENS, HOJE_SEQUENCIAS, HOJE_TABELA, PROMESSAS_EM_MENSAGENS, SEQUENCIAS, TABELA, ciclo,
  contadoresEsperados, esperadoDoCiclo, sinalDasMensagens, AUTORIA_X_ESTADO, GRAVACAO_DA_AUTORIA, SEQUENCIAS_DA_PASSAGEM, type EstadoConversa, type MensagemAutoria,
  type Operacao } from './fila-comercial-sequencias.test-apoio.ts';
import { SQL_SAIDA_DA_EQUIPE, saidaDaEquipe, saidaResponde, sqlSaidaResponde } from './mensagem-proposta.ts';
import type { ItemFila } from './gestao-followup.ts';

/**
 * Fila comercial no PostgreSQL DESCARTÁVEL (modelo 148): a regra em SQL é a mesma da referência em TypeScript (paridade
 * sobre uma matriz de casos), mensagem sem comprovação de envio não conta como resposta, a campanha vem da atribuição
 * efetiva da oportunidade, revisar e concluir mantêm a ação aberta validada e a página do MCP sai do banco.
 */
const opt = () => process.env.KIDMAIS_POSTGRES_DESCARTAVEL === "kidmais_pacotes_v1_descartavel";

test('fila comercial: a regra em SQL é a mesma da referência (datas prometidas, motivo e fila)', { skip: !opt() }, async () => {
  const c = await conectarDescartavel();
  try {
    const frases = ['Te retorno amanhã.', 'TE RETORNO AMANHÃ', 'te retorno amanha', 'Me chame sexta-feira', 'Me chame SÁBADO', 'vou te ligar terça-feira!',
      '  Eu te retorno hoje.  ', 'Pode me ligar domingo', 'Vou te ligar dia 12/12/2026', 'Vamos retornar no dia 29/02/2028', 'Te retorno 29/02/2027',
      'Te retorno 31/04/2026', 'Te retorno 00/01/2026', 'Te retorno 12/13/2026', 'Te retorno 01/01/0000', 'Te retorno ١٢/١٢/٢٠٢٦', 'A festa é amanhã',
      'Não te retorno amanhã', 'Tudo certo. Te retorno segunda', 'Me ligue quarta-feira.', 'lhe retorno quinta', ''];
    const dias = ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-31', '2028-02-28'];
    const entradas = frases.flatMap((frase) => dias.map((dia) => ({ frase, dia }))).map((x, i) => ({ ...x, i }));
    const sqlDatas = (await c.query<{ d: string | null }>(`SELECT ${sqlDataPrometida('x.frase', 'x.dia::date', '$2')} AS d
      FROM jsonb_to_recordset($1::jsonb) AS x(i int, frase text, dia text) ORDER BY x.i`, [JSON.stringify(entradas), FRASE_RETORNO])).rows;
    entradas.forEach((e, i) => assert.equal(sqlDatas[i].d, dataPrometida(e.frase, e.dia), JSON.stringify(e)));

    // Autoria da promessa: a mesma regra em SQL e em TypeScript, só na frase do compromisso.
    const textos = [...frases, 'Você pode me mandar os detalhes. Eu te retorno amanhã.', 'VOCÊ PODE ME MANDAR OS DETALHES. EU TE RETORNO AMANHÃ.',
      'Pode me ligar amanhã.', 'Obrigado. Pode me ligar amanhã.', 'Pode me mandar o preço. Eu te retorno amanhã.', 'Me ligue quarta. Vou te ligar quinta',
      'Vou te ligar quinta. Me ligue quarta', 'Eu te retorno amanhã. Pode me mandar os detalhes?', 'Pode me ligar?', '  Pode me chamar hoje!  ',
      'Te retorno amanhã! Pode me ligar sábado', 'pode me ajudar. lhe retorno 12/12/2026'];
    const autorias = textos.flatMap((texto) => (['ENTRADA', 'SAIDA'] as const).map((direcao) => ({ texto, direcao }))).map((x, i) => ({ ...x, i }));
    const sqlAutorias = (await c.query<{ a: boolean }>(`SELECT ${sqlAutoriaPromessa('x.direcao', 'x.texto', '$2', '$3')} AS a
      FROM jsonb_to_recordset($1::jsonb) AS x(i int, texto text, direcao text) ORDER BY x.i`, [JSON.stringify(autorias), FRASE_RETORNO_EQUIPE, FRASE_RETORNO_CLIENTE])).rows;
    autorias.forEach((x, i) => assert.equal(sqlAutorias[i].a, autoriaDaPromessa(x.direcao, x.texto), JSON.stringify(x)));
    assert.ok(autorias.some((x) => autoriaDaPromessa(x.direcao, x.texto)) && autorias.some((x) => !autoriaDaPromessa(x.direcao, x.texto)), 'a matriz tem os dois lados');

    const agora = Date.parse('2026-12-02T15:00:00Z'), hoje = '2026-12-02';
    const h = (n: number | null) => n === null ? null : new Date(agora - n * 3_600_000).toISOString();
    const sinais: Sinal[] = [];
    for (const data of [null, '2026-12-01', hoje, '2026-12-03'])
      for (const entrada of [null, 0.5, 1, 2, 50])
        for (const saida of [null, 0.5, 3, 15, 60])
          for (const envio of [null, 0.5, 2])
            for (const feita of [null, 20, 50])
              for (const proposta of [null, 40, 48, 72])
                for (const prometidaEm of [null, 3, 70])
                  for (const acaoCriadaEm of [null, 2, 10])
                    sinais.push({ data, entrada: h(entrada), saida: h(saida), envio: h(envio), feita: h(feita), proposta: h(proposta),
                      prometidaEm: h(prometidaEm), acaoCriadaEm: h(acaoCriadaEm) });
    const col = { data: 'x.data', entrada: 'x.entrada', saida: 'x.saida', envio: 'x.envio', proposta: 'x.proposta', feita: 'x.feita', prometidaEm: 'x."prometidaEm"', acaoCriadaEm: 'x."acaoCriadaEm"' };
    const motivo = sqlMotivo(col, '$2::text', '$3::timestamptz');
    const linhas = (await c.query<{ motivo: string | null; fila: string | null }>(`SELECT ${motivo} AS motivo, ${sqlFilaDoItem(col, `(${motivo})`)} AS fila
      FROM jsonb_to_recordset($1::jsonb) AS x(i int, data text, entrada timestamptz, saida timestamptz, envio timestamptz, proposta timestamptz,
        feita timestamptz, "prometidaEm" timestamptz, "acaoCriadaEm" timestamptz) ORDER BY x.i`, [JSON.stringify(sinais.map((s, i) => ({ ...s, i }))), hoje, new Date(agora).toISOString()])).rows;
    let classificados = 0;
    sinais.forEach((s, i) => {
      const esperado = classificar(s, hoje, agora);
      assert.equal(linhas[i].motivo, esperado, JSON.stringify(s));
      if (esperado) { classificados++; assert.equal(linhas[i].fila, filaDoItem(s, esperado), JSON.stringify(s)); }
    });
    assert.ok(classificados > 1000, `a matriz cobre itens na fila (${classificados} de ${sinais.length})`);

    // Tabela de sequências (Astra r5): motivo e fila esperados por linha, iguais na referência, no SQL e nos contadores do
    // ?resumo (a mesma expressão SQL_CONTADORES_FILA do resumo, sobre as linhas classificadas pelo banco).
    const seq = SEQUENCIAS.map(([, s], i) => ({ ...s, i }));
    const sqlSeq = `WITH cl AS (SELECT x.i, ${motivo} AS motivo, ${sqlFilaDoItem(col, `(${motivo})`)} AS fila
      FROM jsonb_to_recordset($1::jsonb) AS x(i int, data text, entrada timestamptz, saida timestamptz, envio timestamptz, proposta timestamptz,
        feita timestamptz, "prometidaEm" timestamptz, "acaoCriadaEm" timestamptz))`;
    const params = [JSON.stringify(seq), HOJE_SEQUENCIAS, new Date(AGORA_SEQUENCIAS).toISOString()];
    const porLinha = (await c.query<{ motivo: string | null; fila: string | null }>(`${sqlSeq} SELECT motivo, CASE WHEN motivo IS NOT NULL THEN fila END AS fila FROM cl ORDER BY i`, params)).rows;
    const divergentes = SEQUENCIAS.flatMap(([nome, s, m, f], i) => {
      const ts = classificar(s, HOJE_SEQUENCIAS, AGORA_SEQUENCIAS), tsFila = ts ? filaDoItem(s, ts) : null;
      return ts === m && tsFila === f && porLinha[i].motivo === m && porLinha[i].fila === f ? []
        : [`${nome}: TS ${ts}/${tsFila}, SQL ${porLinha[i].motivo}/${porLinha[i].fila}, esperado ${m}/${f}`];
    });
    assert.deepEqual(divergentes, []);
    const contadores = (await c.query(`${sqlSeq}, fi AS (SELECT * FROM cl WHERE motivo IS NOT NULL) SELECT ${SQL_CONTADORES_FILA} FROM fi`, params)).rows[0];
    assert.deepEqual(contadores, contadoresEsperados(SEQUENCIAS.map(([, , motivo, fila]) => ({ motivo, fila }))), 'contadores do ?resumo');
    assert.ok(contadores.mensagens > 0 && contadores.vencidos > 0 && contadores.paraHoje > 0 && contadores.propostas > 0, JSON.stringify(contadores));

    // Astra r6: produto cartesiano (ESPEC) e os ciclos revisar/adiar/concluir relidos, com TS × SQL × contadores e a data
    // do item (dataDoItem × sqlDataDoItem) em cada linha.
    const posCiclo = TABELA.filter((l) => l.motivo !== null).flatMap((l) => (['revisar', 'adiar', 'concluir'] as Operacao[]).map((op) => ({
      nome: `${l.nome} → ${op}`, sinal: ciclo(l.fatos, l.motivo, op), motivo: esperadoDoCiclo(l.motivo, op, l.fatos.acao !== 'nenhuma') })));
    const linhasR6 = [...TABELA.map((l) => ({ nome: l.nome, sinal: l.sinal, motivo: l.motivo, fila: l.fila as string | null | undefined })),
      ...posCiclo.map((l) => ({ ...l, fila: undefined }))];
    const paramsR6 = [JSON.stringify(linhasR6.map((l, i) => ({ ...l.sinal, i }))), HOJE_TABELA, new Date(AGORA_TABELA).toISOString()];
    const sqlR6 = `WITH cl AS (SELECT x.i, x.data, ${motivo} AS motivo, ${sqlFilaDoItem(col, `(${motivo})`)} AS fila
      FROM jsonb_to_recordset($1::jsonb) AS x(i int, data text, entrada timestamptz, saida timestamptz, envio timestamptz, proposta timestamptz,
        feita timestamptz, "prometidaEm" timestamptz, "acaoCriadaEm" timestamptz))`;
    const porLinhaR6 = (await c.query<{ motivo: string | null; fila: string | null; data: string | null }>(`${sqlR6}
      SELECT motivo, CASE WHEN motivo IS NOT NULL THEN fila END AS fila, ${sqlDataDoItem('motivo', 'data')} AS data FROM cl ORDER BY i`, paramsR6)).rows;
    const divergentesR6 = linhasR6.flatMap((l, i) => {
      const ts = classificar(l.sinal, HOJE_TABELA, AGORA_TABELA), tsFila = ts ? filaDoItem(l.sinal, ts) : null, sql = porLinhaR6[i];
      const ok = ts === l.motivo && sql.motivo === ts && sql.fila === tsFila && (l.fila === undefined || tsFila === l.fila)
        && sql.data === dataDoItem(ts, l.sinal.data);
      return ok ? [] : [`${l.nome}: TS ${ts}/${tsFila}, SQL ${sql.motivo}/${sql.fila}/${sql.data}, esperado ${l.motivo}/${l.fila}`];
    });
    assert.deepEqual(divergentesR6, []);
    const paramsTabela = [JSON.stringify(TABELA.map((l, i) => ({ ...l.sinal, i }))), HOJE_TABELA, new Date(AGORA_TABELA).toISOString()];
    const contadoresR6 = (await c.query(`${sqlR6}, fi AS (SELECT * FROM cl WHERE motivo IS NOT NULL) SELECT ${SQL_CONTADORES_FILA} FROM fi`, paramsTabela)).rows[0];
    assert.deepEqual(contadoresR6, contadoresEsperados(TABELA.map(({ motivo, fila }) => ({ motivo, fila }))), 'contadores do ?resumo sobre o produto cartesiano');

    // Astra r7: a promessa vigente sai da mesma subconsulta da leitura (sqlPromessaVigente) e é a da referência
    // (promessaVigente); o sinal montado com ela dá o motivo, a fila e os contadores esperados.
    const linhasR7 = PROMESSAS_EM_MENSAGENS.map((l, i) => ({ ...l, i }));
    const mensagensR7 = linhasR7.flatMap((l) => l.mensagens.map((m) => ({ i: l.i, id: m.id, direcao: m.direcao, texto: m.texto, criada_em: m.criadaEm })));
    const vigentes = (await c.query<{ data: string | null; criada_em: Date | null }>(`SELECT v.data, v.criada_em
      FROM jsonb_to_recordset($1::jsonb) AS s(i int) LEFT JOIN LATERAL (${sqlPromessaVigente(`SELECT x.id, x.direcao, x.texto, x.criada_em
        FROM jsonb_to_recordset($2::jsonb) AS x(i int, id uuid, direcao text, texto text, criada_em timestamptz) WHERE x.i = s.i`, '$3', '$4', '$5')}) v ON true
      ORDER BY s.i`, [JSON.stringify(linhasR7.map(({ i }) => ({ i }))), JSON.stringify(mensagensR7), FRASE_RETORNO, FRASE_RETORNO_EQUIPE, FRASE_RETORNO_CLIENTE])).rows;
    const sinaisR7 = linhasR7.map((l, i) => sinalDasMensagens(l.mensagens,
      { data: vigentes[i].data, prometidaEm: vigentes[i].criada_em === null ? null : vigentes[i].criada_em!.toISOString().replace('.000Z', 'Z') }));
    const paramsR7 = [JSON.stringify(sinaisR7.map((s, i) => ({ ...s, i }))), HOJE_MENSAGENS, new Date(AGORA_MENSAGENS).toISOString()];
    const porLinhaR7 = (await c.query<{ motivo: string | null; fila: string | null }>(`${sqlR6}
      SELECT motivo, CASE WHEN motivo IS NOT NULL THEN fila END AS fila FROM cl ORDER BY i`, paramsR7)).rows;
    const divergentesR7 = linhasR7.flatMap((l, i) => {
      const ts = promessaVigente(l.mensagens), s = sinaisR7[i], m = classificar(s, HOJE_MENSAGENS, AGORA_MENSAGENS);
      const ok = s.data === ts.data && s.prometidaEm === ts.prometidaEm && ts.data === l.data && ts.prometidaEm === l.prometidaEm
        && m === l.motivo && porLinhaR7[i].motivo === l.motivo && porLinhaR7[i].fila === l.fila;
      return ok ? [] : [`${l.nome}: TS ${JSON.stringify(ts)}, SQL ${JSON.stringify([s.data, s.prometidaEm])} ${porLinhaR7[i].motivo}/${porLinhaR7[i].fila}`];
    });
    assert.deepEqual(divergentesR7, []);
    const contadoresR7 = (await c.query(`${sqlR6}, fi AS (SELECT * FROM cl WHERE motivo IS NOT NULL) SELECT ${SQL_CONTADORES_FILA} FROM fi`, paramsR7)).rows[0];
    assert.deepEqual(contadoresR7, contadoresEsperados(PROMESSAS_EM_MENSAGENS.map(({ motivo, fila }) => ({ motivo, fila }))), 'contadores do ?resumo sobre as promessas nas mensagens');
  } finally { await encerrarDescartavel(c); }
});

type Rota = { GET: (r: unknown) => Promise<Resposta>; POST: (r: unknown) => Promise<Resposta> };
test('fila comercial: envio sem comprovação, campanha da oportunidade, ação validada e página do MCP', { skip: !opt(), timeout: 300_000 }, async (t) => {
  const anterior = process.env.KIDMAIS_DEPLOY_ENV;
  t.after(() => { if (anterior === undefined) delete process.env.KIDMAIS_DEPLOY_ENV; else process.env.KIDMAIS_DEPLOY_ENV = anterior; });
  process.env.KIDMAIS_DEPLOY_ENV = 'staging'; // Só o discriminador dos cartões em dados sintéticos.
  const c: Client = await conectarDescartavel();
  try {
    await c.query('BEGIN');
    const e = await empresa(c, 'Buffet fila sintético');
    const usuario = async (nome: string) => (await c.query(`INSERT INTO usuarios_administrativos(email,nome,senha_hash,papel,ativo)
      VALUES($1,$2,$3,'REPRESENTANTE_AUTORIZADO',true) RETURNING id`, [randomUUID() + '@teste.invalid', nome, SENHA_FALSA])).rows[0].id as string;
    const u = await usuario('Equipe fila'), u2 = await usuario('Outra pessoa');
    const { sessao, membership } = await vincular(c, e, u, 'REPRESENTANTE_AUTORIZADO');
    await vincular(c, e, u2, 'REPRESENTANTE_AUTORIZADO');
    const op = carregarComBanco('app/api/admin/oportunidades/route.ts', c, () => sessao) as Rota;
    const fila = carregarComBanco('app/api/admin/marketing/followup/route.ts', c, () => sessao) as Rota;
    const { followupNoTenant } = carregarComBanco('lib/integracoes/mcp/followup-tenant.ts', c, () => sessao) as typeof import('../integracoes/mcp/followup-tenant.ts');
    const tenant = { empresaComprovada: e, usuarioId: u, membershipId: membership, papelAtual: sessao.papel };
    const post = async (rota: Rota, body: unknown, status = 200) => {
      const r = await rota.POST(pedido('http://127.0.0.1:3000/api/admin/teste', body)), j = await r.json();
      assert.equal(r.status, status, JSON.stringify(j)); return j.data as { id: string };
    };
    const ler = async () => {
      const r = await fila.GET(pedido('http://127.0.0.1:3000/api/admin/marketing/followup')), j = await r.json();
      assert.equal(r.status, 200, JSON.stringify(j)); return j.data as unknown as { itens: ItemFila[]; hoje: string };
    };
    const mcp = async (pagina: { inicio?: number; limite?: number }) =>
      await followupNoTenant(executor(c), tenant, false, pagina) as { total: number; itens: { id: string; nome: string; campanha: string | null; rascunho: string | null; motivo: string; fila: string; versao: string }[] };
    const doAlvo = async (id: string) => (await ler()).itens.find((i) => i.id === id);
    const hoje = (await ler()).hoje;

    // PENDENTE, ENVIANDO e INCERTO não respondem ao cliente; só seguram a janela de 1 hora.
    const k = await post(op, { acao: 'registrar', nome: 'Envio sem comprovação', telefone: '11999991001', canal: 'WHATSAPP', chave: randomUUID() });
    const cv = (await c.query("INSERT INTO whatsapp_atendimento_conversas(empresa_id,ambiente,contato) VALUES ($1,'staging','5511999991001') RETURNING id", [e])).rows[0].id;
    await c.query("INSERT INTO whatsapp_atendimento_oportunidades(empresa_id,ambiente,contato_id,conversa_id) VALUES ($1,'staging',$2,$3)", [e, k.id, cv]);
    await c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,externa_id,estado,versao_conversa,criada_em)
      VALUES($1,'staging',$2,'ENTRADA','sintetica-fila','PROCESSADA',0,now()-interval '4 hours')`, [e, cv]);
    const saida = (estado: string, intervalo: string) => c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,estado,versao_conversa,criada_em,autor_usuario_id)
      VALUES($1,'staging',$2,'SAIDA','Olá! Já te respondo.',$3,0,now()-$4::interval,$5) RETURNING id`, [e, cv, estado, intervalo, u]);
    assert.equal((await doAlvo(k.id))?.motivo, 'Mensagem aguardando resposta');
    for (const estado of ['PENDENTE', 'ENVIANDO', 'INCERTO']) {
      await c.query('SAVEPOINT envio');
      await saida(estado, '2 hours');
      assert.equal((await doAlvo(k.id))?.motivo, 'Mensagem aguardando resposta', `${estado} de 2 horas atrás não é resposta`);
      await c.query('ROLLBACK TO SAVEPOINT envio');
      await saida(estado, '20 minutes');
      assert.equal(await doAlvo(k.id), undefined, `${estado} recente segura a janela de 1 hora`);
      await c.query('ROLLBACK TO SAVEPOINT envio');
    }
    for (const estado of ['SUBMETIDA', 'ENTREGUE']) {
      await c.query('SAVEPOINT envio');
      await saida(estado, '2 hours');
      assert.equal(await doAlvo(k.id), undefined, `${estado} é resposta comprovada`);
      await c.query('ROLLBACK TO SAVEPOINT envio');
    }
    // Promessa em maiúsculas com acento vale como em minúsculas (o ~* do PostgreSQL não iguala Ã a ã em toda base).
    await c.query('SAVEPOINT envio');
    await c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,estado,versao_conversa,criada_em,autor_usuario_id)
      VALUES($1,'staging',$2,'SAIDA','TE RETORNO AMANHÃ.','ENTREGUE',0,now()-interval '2 days',$3)`, [e, cv, u]);
    assert.equal((await doAlvo(k.id))?.motivo, 'Retorno vencido', 'a promessa em maiúsculas é reconhecida');
    await c.query('ROLLBACK TO SAVEPOINT envio');
    // Espaços antes da promessa: a seleção apara o texto como a extração; sem isso a promessa nem chegava ao extrator.
    await c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,estado,versao_conversa,criada_em,autor_usuario_id)
      VALUES($1,'staging',$2,'SAIDA','  Eu te retorno hoje.','ENTREGUE',0,now()-interval '2 days',$3)`, [e, cv, u]);
    assert.equal((await doAlvo(k.id))?.motivo, 'Retorno vencido', 'promessa com espaços iniciais entra na fila');
    await c.query('ROLLBACK TO SAVEPOINT envio');

    // Autoria pela frase do compromisso: cada caso numa conversa própria, mensagem de ontem (a promessa "amanhã" vence hoje).
    let tel = 1010;
    const promessa = async (direcao: 'ENTRADA' | 'SAIDA', texto: string) => {
      tel++;
      const kk = await post(op, { acao: 'registrar', nome: 'Promessa ' + tel, telefone: '1199999' + tel, canal: 'WHATSAPP', chave: randomUUID() });
      const cc = (await c.query("INSERT INTO whatsapp_atendimento_conversas(empresa_id,ambiente,contato) VALUES ($1,'staging',$2) RETURNING id", [e, '551199999' + tel])).rows[0].id;
      await c.query("INSERT INTO whatsapp_atendimento_oportunidades(empresa_id,ambiente,contato_id,conversa_id) VALUES ($1,'staging',$2,$3)", [e, kk.id, cc]);
      await c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,externa_id,estado,versao_conversa,criada_em,autor_usuario_id)
        VALUES($1,'staging',$2,$3,$4,$5,$6,0,now()-interval '1 day',$7)`,
        [e, cc, direcao, texto, direcao === 'ENTRADA' ? 'sintetica-' + tel : null, direcao === 'ENTRADA' ? 'PROCESSADA' : 'ENTREGUE', direcao === 'SAIDA' ? u : null]);
      const item = await doAlvo(kk.id);
      return item && [item.motivo, item.data];
    };
    assert.deepEqual(await promessa('SAIDA', 'Você pode me mandar os detalhes. Eu te retorno amanhã.'), ['Retorno para hoje', hoje],
      'saída da equipe: "pode me" em outra frase não descarta a promessa');
    assert.equal(await promessa('SAIDA', 'Pode me ligar amanhã.'), undefined, 'saída com o pedido na frase do compromisso continua barrada');
    assert.deepEqual(await promessa('ENTRADA', 'Obrigado. Pode me ligar amanhã.'), ['Retorno para hoje', hoje], 'pedido do cliente continua valendo');
    assert.deepEqual(await promessa('ENTRADA', 'Pode me mandar o preço. Eu te retorno amanhã.'), ['Mensagem aguardando resposta', null],
      'a promessa do próprio cliente não vira retorno da equipe');

    // O retorno agendado só é cumprido por resposta posterior ao agendamento.
    const kr = await post(op, { acao: 'registrar', nome: 'Resposta antes do agendamento', telefone: '11999991004', canal: 'WHATSAPP', chave: randomUUID() });
    const cvr = (await c.query("INSERT INTO whatsapp_atendimento_conversas(empresa_id,ambiente,contato) VALUES ($1,'staging','5511999991004') RETURNING id", [e])).rows[0].id;
    await c.query("INSERT INTO whatsapp_atendimento_oportunidades(empresa_id,ambiente,contato_id,conversa_id) VALUES ($1,'staging',$2,$3)", [e, kr.id, cvr]);
    const respostaR = (intervalo: string) => c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,estado,versao_conversa,criada_em,autor_usuario_id)
      VALUES($1,'staging',$2,'SAIDA','Olá! Tudo certo por aqui.','ENTREGUE',0,now()-$3::interval,$4)`, [e, cvr, intervalo, u]);
    await respostaR('5 hours');
    await c.query(`INSERT INTO oportunidades_acoes(empresa_id,contato_id,responsavel_id,tipo,data,criada_por,criada_em)
      VALUES($1,$2,$3,'Ligar',$4::date-1,$3,now()-interval '4 hours')`, [e, kr.id, u, hoje]);
    assert.equal((await doAlvo(kr.id))?.motivo, 'Retorno vencido', 'resposta anterior ao agendamento não cumpre o retorno');
    await respostaR('3 hours');
    assert.equal(await doAlvo(kr.id), undefined, 'resposta posterior ao agendamento cumpre o retorno');

    // Astra r5: promessa de ontem cumprida ontem; o cliente escreve de novo hoje (há mais de 1 h). A promessa não reabre:
    // o cartão é mensagem aguardando resposta, e o ?resumo do fim deste teste a conta como tal.
    const ka = await post(op, { acao: 'registrar', nome: 'Promessa cumprida e cliente de volta', telefone: '11999991009', canal: 'WHATSAPP', chave: randomUUID() });
    const cva = (await c.query("INSERT INTO whatsapp_atendimento_conversas(empresa_id,ambiente,contato) VALUES ($1,'staging','5511999991009') RETURNING id", [e])).rows[0].id;
    await c.query("INSERT INTO whatsapp_atendimento_oportunidades(empresa_id,ambiente,contato_id,conversa_id) VALUES ($1,'staging',$2,$3)", [e, ka.id, cva]);
    const mensagemA = (direcao: 'ENTRADA' | 'SAIDA', texto: string, intervalo: string) => c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,externa_id,estado,versao_conversa,criada_em,autor_usuario_id)
      VALUES($1,'staging',$2,$3,$4,$5,$6,0,now()-$7::interval,$8)`, [e, cva, direcao, texto, direcao === 'ENTRADA' ? 'sintetica-a-' + randomUUID() : null,
      direcao === 'ENTRADA' ? 'PROCESSADA' : 'ENTREGUE', intervalo, direcao === 'SAIDA' ? u : null]);
    await mensagemA('SAIDA', 'Te retorno hoje.', '26 hours');
    assert.equal((await doAlvo(ka.id))?.motivo, 'Retorno vencido', 'promessa de ontem sem resposta posterior');
    await mensagemA('SAIDA', 'Liguei e conversamos, obrigado!', '25 hours');
    assert.equal(await doAlvo(ka.id), undefined, 'resposta depois da promessa cumpre o retorno');
    await mensagemA('ENTRADA', 'Oi, mais uma dúvida sobre o cardápio', '2 hours');
    assert.deepEqual([(await doAlvo(ka.id))?.motivo, (await doAlvo(ka.id))?.fila], ['Mensagem aguardando resposta', 'Follow-up'],
      'a entrada nova não reabre a promessa cumprida');
    // Astra r6: listar → revisar (salvar rascunho) → reler. A ação criada leva o dia da revisão, não a data da promessa
    // cumprida: o cartão vira retorno para hoje (nunca "Retorno vencido"); adiar para amanhã o tira da fila.
    const amanhaA = new Date(Date.parse(hoje + 'T12:00:00Z') + 86_400_000).toISOString().slice(0, 10);
    await post(fila, { operacao: 'revisar', alvo: { tipo: 'CONTATO', id: ka.id }, versao: (await doAlvo(ka.id))!.versao, rascunho: 'Respondo a dúvida do cardápio', responsavelId: u });
    const revisadoA = (await doAlvo(ka.id))!;
    assert.deepEqual([revisadoA.motivo, revisadoA.data, revisadoA.fila], ['Retorno para hoje', hoje, 'Follow-up'], 'revisar mensagem nova não vira retorno vencido');
    await post(fila, { operacao: 'adiar', alvo: { tipo: 'CONTATO', id: ka.id }, data: amanhaA, versao: revisadoA.versao, rascunho: 'Respondo a dúvida do cardápio', responsavelId: u });
    assert.equal(await doAlvo(ka.id), undefined, 'adiada para amanhã, sai da fila');
    // Concluir a mensagem nova depois da promessa cumprida: sai da fila.
    const kb = await post(op, { acao: 'registrar', nome: 'Promessa cumprida e concluir', telefone: '11999992010', canal: 'WHATSAPP', chave: randomUUID() });
    const cvb = (await c.query("INSERT INTO whatsapp_atendimento_conversas(empresa_id,ambiente,contato) VALUES ($1,'staging','5511999992010') RETURNING id", [e])).rows[0].id;
    await c.query("INSERT INTO whatsapp_atendimento_oportunidades(empresa_id,ambiente,contato_id,conversa_id) VALUES ($1,'staging',$2,$3)", [e, kb.id, cvb]);
    const mensagemB = (direcao: 'ENTRADA' | 'SAIDA', texto: string, intervalo: string) => c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,externa_id,estado,versao_conversa,criada_em,autor_usuario_id)
      VALUES($1,'staging',$2,$3,$4,$5,$6,0,now()-$7::interval,$8)`, [e, cvb, direcao, texto, direcao === 'ENTRADA' ? 'sintetica-b-' + randomUUID() : null,
      direcao === 'ENTRADA' ? 'PROCESSADA' : 'ENTREGUE', intervalo, direcao === 'SAIDA' ? u : null]);
    await mensagemB('SAIDA', 'Te retorno hoje.', '26 hours');
    await mensagemB('SAIDA', 'Liguei e conversamos, obrigado!', '25 hours');
    await mensagemB('ENTRADA', 'Oi, mais uma dúvida', '2 hours');
    const lidoB = (await doAlvo(kb.id))!;
    assert.deepEqual([lidoB.motivo, lidoB.data], ['Mensagem aguardando resposta', null], 'a data do item vem da situação escolhida');
    await post(fila, { operacao: 'concluir', alvo: { tipo: 'CONTATO', id: kb.id }, versao: lidoB.versao, rascunho: 'Respondido', responsavelId: u });
    assert.equal(await doAlvo(kb.id), undefined, 'concluída, sai da fila');
    // Astra r6: promessa cumprida pela própria mensagem da proposta, sem entrada depois: proposta aguardando cliente.
    const kq = await post(op, { acao: 'registrar', nome: 'Promessa cumprida e proposta', telefone: '11999992011', canal: 'WHATSAPP', chave: randomUUID() });
    const cvq = (await c.query("INSERT INTO whatsapp_atendimento_conversas(empresa_id,ambiente,contato) VALUES ($1,'staging','5511999992011') RETURNING id", [e])).rows[0].id;
    await c.query("INSERT INTO whatsapp_atendimento_oportunidades(empresa_id,ambiente,contato_id,conversa_id) VALUES ($1,'staging',$2,$3)", [e, kq.id, cvq]);
    for (const [texto, intervalo] of [['Te retorno hoje.', '4 days'], ['Segue a proposta do buffet.', '3 days']])
      await c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,estado,versao_conversa,criada_em,autor_usuario_id)
        VALUES($1,'staging',$2,'SAIDA',$3,'ENTREGUE',0,now()-$4::interval,$5)`, [e, cvq, texto, intervalo, u]);
    const lidoQ = (await doAlvo(kq.id))!;
    assert.deepEqual([lidoQ?.motivo, lidoQ?.fila, lidoQ?.data], ['Proposta aguardando cliente', 'Propostas a retomar', null], 'a promessa cumprida não encerra a avaliação');
    // Astra r7: a equipe promete retorno para amanhã; depois o cliente pede "me ligue" numa data impossível. A mensagem
    // com data inválida não ocupa o lugar da promessa: o cartão fica fora da listagem e o ?resumo não muda.
    const ki = await post(op, { acao: 'registrar', nome: 'Promessa válida e pedido com data inválida', telefone: '11999992012', canal: 'WHATSAPP', chave: randomUUID() });
    const cvi = (await c.query("INSERT INTO whatsapp_atendimento_conversas(empresa_id,ambiente,contato) VALUES ($1,'staging','5511999992012') RETURNING id", [e])).rows[0].id;
    await c.query("INSERT INTO whatsapp_atendimento_oportunidades(empresa_id,ambiente,contato_id,conversa_id) VALUES ($1,'staging',$2,$3)", [e, ki.id, cvi]);
    const [aa, mm, dd] = new Date(Date.parse(hoje + 'T12:00:00Z') + 86_400_000).toISOString().slice(0, 10).split('-');
    await c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,estado,versao_conversa,criada_em,autor_usuario_id)
      VALUES($1,'staging',$2,'SAIDA',$3,'ENTREGUE',0,now()-interval '26 hours',$4)`, [e, cvi, `Te retorno dia ${dd}/${mm}/${aa}`, u]);
    assert.equal(await doAlvo(ki.id), undefined, 'retorno marcado para amanhã: fora da fila');
    const resumoAntes = await resumoFilaComercial(executor(c), e, hoje);
    for (const invalida of ['31/11/2026', '30/02/2027', '00/13/2026']) {
      await c.query('SAVEPOINT invalida');
      await c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,externa_id,estado,versao_conversa,criada_em)
        VALUES($1,'staging',$2,'ENTRADA',$3,$4,'PROCESSADA',0,now()-interval '20 hours')`, [e, cvi, `Me ligue dia ${invalida}`, 'sintetica-i-' + randomUUID()]);
      assert.equal(await doAlvo(ki.id), undefined, `"me ligue dia ${invalida}" não tira a promessa válida: fora da listagem`);
      assert.equal((await filaComercial(executor(c), e, hoje, Date.now(), { tipo: 'CONTATO', id: ki.id })).total, 0, `alvo único, ${invalida}`);
      assert.deepEqual(await resumoFilaComercial(executor(c), e, hoje), resumoAntes, `?resumo igual com ${invalida}`);
      await c.query('ROLLBACK TO SAVEPOINT invalida');
    }

    // Campanha registrada só no contato vinculado à negociação aparece na fila do painel e no MCP.
    const campanha = (await c.query(`INSERT INTO marketing_campanhas (empresa_id,codigo,nome,canal,origem_codigo,inicio,utm_source,utm_medium,criada_por,atualizada_por)
      VALUES ($1,'camp-fila','Campanha do contato','INSTAGRAM','INSTAGRAM',current_date,'instagram','social',$2,$2) RETURNING id`, [e, u])).rows[0].id;
    await travarConfiguracaoAgenda(executor(c), e, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
    const cl = await cliente(c, e, 'Cliente da negociação', '11999991002');
    const f = await fechamento(c, e, await comercial(c, e), cl, { data: '2027-06-01' });
    const kf = (await c.query(`INSERT INTO marketing_contatos (empresa_id,cliente_id,fechamento_id,canal_atendimento,nome,telefone,chave_idempotencia,vinculo_cliente,status,recebido_em)
      VALUES ($1,$2,$3,'TELEFONE','Contato da negociação','11999991002',$4,'MANUAL','CONVERTIDO',now()-interval '3 days') RETURNING id`, [e, cl, f, randomUUID().replace(/-/g, '')])).rows[0].id;
    await c.query(`INSERT INTO marketing_atribuicoes (empresa_id,alvo_tipo,alvo_id,origem_codigo,canal_atendimento,campanha_id,metodo,contato_id,registrado_em)
      VALUES ($1,'CONTATO',$2,'INSTAGRAM','TELEFONE',$3,'CAPTURADO',$2,now()-interval '3 days')`, [e, kf, campanha]);
    await c.query(`INSERT INTO oportunidades_acoes(empresa_id,fechamento_id,responsavel_id,tipo,data,criada_por) VALUES($1,$2,$3,'WhatsApp',$4::date-1,$3)`, [e, f, u, hoje]);
    const daNegociacao = await doAlvo(f);
    assert.equal(daNegociacao?.motivo, 'Retorno vencido');
    assert.equal(daNegociacao?.campanha, 'Campanha do contato', 'painel: campanha do contato vinculado');
    assert.equal((await mcp({ limite: 100 })).itens.find((i) => i.id === f)?.campanha, 'Campanha do contato', 'MCP: campanha do contato vinculado');

    await c.query('SAVEPOINT painel_contrato');
    for(const status of ['AGUARDANDO_CONTRATO','AGUARDANDO_PAGAMENTO']){
      await c.query('UPDATE fechamentos SET status=$2 WHERE id=$1',[f,status]);
      const item=(await sinaisDoPainel(executor(c),e,hoje)).find(i=>i.id===f);
      assert.equal(item?.campanha,'Campanha do contato');
      assert.equal(item?.motivo,null);
      assert.equal(await doAlvo(f),undefined);
    }
    await c.query('ROLLBACK TO SAVEPOINT painel_contrato');

    // Revisar e concluir: a ação aberta validada pela versão é a que recebe rascunho e vira FEITA.
    const kc = await post(op, { acao: 'registrar', nome: 'Concluir na mesma ação', telefone: '11999991003', canal: 'TELEFONE', chave: randomUUID() });
    const alvo = { tipo: 'CONTATO', id: kc.id };
    await post(op, { acao: 'agendar', alvo, esperada: null, proxima: { tipo: 'Ligar', data: hoje, responsavelId: u } });
    const aberta = (await c.query('SELECT id FROM oportunidades_acoes WHERE empresa_id=$1 AND contato_id=$2 AND encerrada_em IS NULL', [e, kc.id])).rows[0].id;
    const acoes = async () => (await c.query<{ id: string; resultado: string | null; rascunho: string | null; responsavel: string }>(`SELECT id, resultado,
      rascunho_followup AS rascunho, responsavel_id AS responsavel FROM oportunidades_acoes WHERE empresa_id=$1 AND contato_id=$2 ORDER BY criada_em, id`, [e, kc.id])).rows;
    let item = (await doAlvo(kc.id))!;
    assert.equal(item.acao, aberta);
    await post(fila, { operacao: 'revisar', alvo, versao: item.versao, rascunho: 'Rascunho revisado', responsavelId: u });
    assert.deepEqual(await acoes(), [{ id: aberta, resultado: null, rascunho: 'Rascunho revisado', responsavel: u }], 'revisar: mesma ação, sem substituta');
    item = (await doAlvo(kc.id))!;
    await post(fila, { operacao: 'concluir', alvo, versao: item.versao, rascunho: 'Texto final', responsavelId: '00000000-0000-4000-8000-000000000000' }, 404);
    await post(fila, { operacao: 'concluir', alvo, versao: item.versao, rascunho: 'Texto final', responsavelId: u2 });
    assert.deepEqual(await acoes(), [{ id: aberta, resultado: 'FEITA', rascunho: 'Texto final', responsavel: u2 }], 'concluir: o ID validado vira FEITA');
    assert.equal((await c.query('SELECT responsavel_id FROM marketing_contatos WHERE id=$1', [kc.id])).rows[0].responsavel_id, u2);
    assert.equal(await doAlvo(kc.id), undefined);
    await post(fila, { operacao: 'concluir', alvo, versao: item.versao, rascunho: 'De novo', responsavelId: u }, 409);

    // MCP: telefone, e-mail e RG digitados no nome, na campanha e no rascunho saem ocultos; devolver o rascunho como foi
    // lido mantém o original (revisar e adiar), e um texto novo com a marca de dado oculto é recusado.
    const campanhaD = (await c.query(`INSERT INTO marketing_campanhas (empresa_id,codigo,nome,canal,origem_codigo,inicio,utm_source,utm_medium,criada_por,atualizada_por)
      VALUES ($1,'camp-dados','Indicação da Bia 3456 7890','INSTAGRAM','INSTAGRAM',current_date,'instagram','social',$2,$2) RETURNING id`, [e, u])).rows[0].id;
    const kd = await post(op, { acao: 'registrar', nome: 'Bia RG 12.345.678-9', telefone: '11999991005', canal: 'TELEFONE', origemCodigo: 'INSTAGRAM', campanhaId: campanhaD, chave: randomUUID() });
    const alvoD = { tipo: 'CONTATO', id: kd.id };
    await post(op, { acao: 'agendar', alvo: alvoD, esperada: null, proxima: { tipo: 'WhatsApp', data: hoje, responsavelId: u } });
    const original = 'Ligar para (11) 98765-4321, fixo 34567890, ou escrever para ana.sintetica@exemplo.test. RG: 12.345.678-9.';
    await post(fila, { operacao: 'revisar', alvo: alvoD, versao: (await doAlvo(kd.id))!.versao, rascunho: original, responsavelId: u });
    const doMcp = async (id: string) => (await mcp({ limite: 100 })).itens.find((i) => i.id === id)!;
    const visto = await doMcp(kd.id);
    assert.deepEqual({ nome: visto.nome, campanha: visto.campanha, rascunho: visto.rascunho }, {
      nome: 'Bia RG [número omitido]',
      campanha: 'Indicação da Bia [número omitido]',
      rascunho: 'Ligar para ([número omitido], fixo [número omitido], ou escrever para [e-mail omitido] RG: [número omitido].',
    }, 'os três campos livres do cartão saem ocultos');
    // Todos os cartões: cada campo livre é o do painel passado pelo ocultador do assistente (ids e versões fora da conta).
    const painel = new Map((await ler()).itens.map((i) => [i.id, i]));
    for (const i of (await mcp({ limite: 100 })).itens) {
      const p = painel.get(i.id)!;
      assert.deepEqual([i.nome, i.campanha, i.rascunho], [p.nome, p.campanha, p.rascunho].map((t) => t === null ? null : ocultarTextoLivreParaAssistente(t)), i.id);
    }
    const rascunhos = async () => (await c.query<{ r: string | null; aberta: boolean }>(`SELECT rascunho_followup AS r, encerrada_em IS NULL AS aberta
      FROM oportunidades_acoes WHERE empresa_id=$1 AND contato_id=$2 ORDER BY criada_em, id`, [e, kd.id])).rows;
    const escreverMcp = (corpo: Record<string, unknown>) => followupNoTenant(executor(c), tenant, true, { alvo: alvoD, responsavelId: u, ...corpo });
    await escreverMcp({ operacao: 'revisar', versao: visto.versao, rascunho: visto.rascunho });
    assert.deepEqual(await rascunhos(), [{ r: original, aberta: true }], 'revisar com o rascunho lido mantém o original');
    await c.query('SAVEPOINT marca');
    await assert.rejects(escreverMcp({ operacao: 'revisar', versao: (await doMcp(kd.id)).versao, rascunho: 'Ligar para [número omitido] hoje.' }),
      /dados ocultos/, 'texto novo com marca de dado oculto é recusado');
    await c.query('ROLLBACK TO SAVEPOINT marca');
    assert.deepEqual(await rascunhos(), [{ r: original, aberta: true }]);
    await escreverMcp({ operacao: 'revisar', versao: (await doMcp(kd.id)).versao, rascunho: null });
    assert.deepEqual(await rascunhos(), [{ r: original, aberta: true }], 'null no MCP mantém o rascunho como está');
    const amanha = new Date(Date.parse(hoje + 'T12:00:00Z') + 86_400_000).toISOString().slice(0, 10);
    await escreverMcp({ operacao: 'adiar', data: amanha, versao: (await doMcp(kd.id)).versao, rascunho: visto.rascunho });
    assert.deepEqual((await rascunhos()).map((x) => x.r), [original, original], 'adiar com o rascunho lido leva o original à nova ação');

    // Ação agendada antes da 148 (sem rascunho): a listagem do MCP traz null, e devolver null em revisar, adiar e concluir
    // passa no schema e mantém a coluna NULL. O painel também manda null enquanto o campo não foi editado (Fable r9: o
    // modelo é só placeholder); esse caso está logo abaixo.
    const kn = await post(op, { acao: 'registrar', nome: 'Ação anterior à 148', telefone: '11999991008', canal: 'TELEFONE', chave: randomUUID() });
    const alvoN = { tipo: 'CONTATO', id: kn.id };
    await c.query(`INSERT INTO oportunidades_acoes(empresa_id,contato_id,responsavel_id,tipo,data,criada_por,criada_em)
      VALUES($1,$2,$3,'Ligar',$4::date,$3,now()-interval '3 days')`, [e, kn.id, u, hoje]);
    const nulos = async () => (await c.query<{ r: string | null; resultado: string | null }>(`SELECT rascunho_followup AS r, resultado
      FROM oportunidades_acoes WHERE empresa_id=$1 AND contato_id=$2 ORDER BY criada_em, id`, [e, kn.id])).rows;
    const escreverN = async (corpo: Record<string, unknown>) => {
      const lido = await doMcp(kn.id);
      assert.equal(lido.rascunho, null, 'a listagem traz null');
      return followupNoTenant(executor(c), tenant, true, { alvo: alvoN, responsavelId: u, versao: lido.versao, rascunho: lido.rascunho, ...corpo });
    };
    const { atualizarMcpSchema } = await import('./modelo.ts');
    assert.equal(atualizarMcpSchema.safeParse({ alvo: alvoN, responsavelId: u, versao: (await doMcp(kn.id)).versao, operacao: 'concluir', rascunho: null }).success, true);
    await escreverN({ operacao: 'revisar' });
    assert.deepEqual(await nulos(), [{ r: null, resultado: null }], 'revisar com null: coluna continua NULL');
    await escreverN({ operacao: 'adiar', data: amanha });
    assert.deepEqual((await nulos()).map((x) => x.r), [null, null], 'adiar com null: a nova ação também sem rascunho');
    await c.query(`UPDATE oportunidades_acoes SET data=$3::date WHERE empresa_id=$1 AND contato_id=$2 AND encerrada_em IS NULL`, [e, kn.id, hoje]);
    await escreverN({ operacao: 'concluir' });
    assert.deepEqual((await nulos()).map((x) => x.r), [null, null], 'concluir com null: nenhum rascunho gravado');
    assert.equal((await nulos())[1].resultado, 'FEITA');

    // Fable r9: o painel com o campo de rascunho não editado manda null. Cartão sem rascunho: a coluna continua NULL e
    // nada entra no histórico como mudança; só a edição real grava e registra.
    const kpn = await post(op, { acao: 'registrar', nome: 'Painel sem edição', telefone: '11999991011', canal: 'TELEFONE', chave: randomUUID() });
    const alvoPn = { tipo: 'CONTATO', id: kpn.id };
    await post(op, { acao: 'agendar', alvo: alvoPn, esperada: null, proxima: { tipo: 'WhatsApp', data: hoje, responsavelId: u } });
    const doPainelPn = async () => (await c.query<{ r: string | null }>(`SELECT rascunho_followup AS r FROM oportunidades_acoes
      WHERE empresa_id=$1 AND contato_id=$2 AND encerrada_em IS NULL`, [e, kpn.id])).rows[0].r;
    const revisoesPn = async () => (await c.query<{ metadata: Record<string, unknown> }>(`SELECT metadata FROM eventos_historico_cliente
      WHERE entidade_id=$1 AND tipo_evento='OPORTUNIDADE_ACAO_REVISADA' ORDER BY criado_em,id`, [kpn.id])).rows;
    await post(fila, { operacao: 'revisar', alvo: alvoPn, versao: (await doAlvo(kpn.id))!.versao, rascunho: null, responsavelId: u });
    assert.deepEqual([await doPainelPn(), await revisoesPn()], [null, []], 'painel sem edição: continua sem rascunho e sem registro de mudança');
    await post(fila, { operacao: 'revisar', alvo: alvoPn, versao: (await doAlvo(kpn.id))!.versao, rascunho: 'Texto editado', responsavelId: u });
    assert.deepEqual([await doPainelPn(), (await revisoesPn()).map((x) => x.metadata.rascunhoAlterado)], ['Texto editado', [true]], 'edição real: grava e registra');
    await post(fila, { operacao: 'revisar', alvo: alvoPn, versao: (await doAlvo(kpn.id))!.versao, rascunho: 'Texto editado', responsavelId: u });
    assert.equal((await revisoesPn()).length, 1, 'o mesmo texto de novo não registra mudança');

    // MCP: a fila classificada pelo banco separa cartões de mesmo motivo (proposta enviada e retorno agendado para hoje).
    const kp = await post(op, { acao: 'registrar', nome: 'Proposta com retorno hoje', telefone: '11999991006', canal: 'TELEFONE', chave: randomUUID() });
    await c.query(`INSERT INTO oportunidades_acoes(empresa_id,contato_id,responsavel_id,tipo,data,criada_por,criada_em,encerrada_em,resultado)
      VALUES($1,$2,$3,'Enviar proposta',$4::date-3,$3,now()-interval '3 days',now()-interval '3 days','FEITA')`, [e, kp.id, u, hoje]);
    const kf2 = await post(op, { acao: 'registrar', nome: 'Follow-up com retorno hoje', telefone: '11999991007', canal: 'TELEFONE', chave: randomUUID() });
    for (const id of [kp.id, kf2.id]) await post(op, { acao: 'agendar', alvo: { tipo: 'CONTATO', id }, esperada: null, proxima: { tipo: 'WhatsApp', data: hoje, responsavelId: u } });
    const [p1, p2] = [await doMcp(kp.id), await doMcp(kf2.id)];
    assert.deepEqual([[p1.motivo, p1.fila], [p2.motivo, p2.fila]],
      [['Retorno para hoje', 'Propostas a retomar'], ['Retorno para hoje', 'Follow-up']], 'mesmo motivo, filas diferentes');
    assert.deepEqual([p1.fila, p2.fila], [(await doAlvo(kp.id))!.fila, (await doAlvo(kf2.id))!.fila], 'a fila do MCP é a do painel');

    // A página do MCP sai do banco com o total de todos; versão igual à do painel para o mesmo item.
    const todos = (await ler()).itens;
    assert.ok(todos.length >= 2, JSON.stringify(todos.map((i) => i.id)));
    const pagina = await mcp({ inicio: 1, limite: 1 });
    assert.equal(pagina.total, todos.length);
    assert.deepEqual(pagina.itens.map((i) => [i.id, i.versao]), [[todos[1].id, todos[1].versao]]);
    const depoisDoFim = await mcp({ inicio: todos.length + 5, limite: 10 });
    assert.deepEqual([depoisDoFim.total, depoisDoFim.itens], [todos.length, []], 'página além do fim: total de todos, nenhum item');
    // Astra r11 (P3): o schema aceita inteiros até 2^53-1; o deslocamento vai ao SQL como bigint, não int de 32 bits.
    for (const inicio of [2147483648, Number.MAX_SAFE_INTEGER]) {
      const longe = await mcp({ inicio, limite: 100 });
      assert.deepEqual([longe.total, longe.itens], [todos.length, []], `inicio=${inicio}: total preservado, nenhum item`);
    }
    const direta = await filaComercial(executor(c), e, hoje, Date.now(), undefined, { inicio: 0, limite: 1 });
    assert.deepEqual([direta.total, direta.itens.length, direta.itens[0]?.id], [todos.length, 1, todos[0].id]);

    // ?resumo: os cinco contadores saem do banco e batem com a fila completa.
    const contar = (f: (i: ItemFila) => boolean) => todos.filter(f).length;
    const esperado = { mensagens: contar((i) => i.motivo === 'Mensagem aguardando resposta'),
      vencidos: contar((i) => i.fila === 'Follow-up' && i.motivo === 'Retorno vencido'),
      paraHoje: contar((i) => i.fila === 'Follow-up' && i.motivo === 'Retorno para hoje'),
      contagens: { 'Follow-up': contar((i) => i.fila === 'Follow-up'), 'Propostas a retomar': contar((i) => i.fila === 'Propostas a retomar') } };
    assert.ok(esperado.mensagens > 0 && esperado.paraHoje > 0 && esperado.contagens['Propostas a retomar'] > 0, JSON.stringify(esperado));
    const r = await fila.GET(pedido('http://127.0.0.1:3000/api/admin/marketing/followup?resumo=1')), j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    assert.deepEqual(j.data, esperado, 'resumo pela rota = contagem da fila completa');
    assert.deepEqual(await resumoFilaComercial(executor(c), e, hoje), esperado);
  } finally { await c.query('ROLLBACK'); await encerrarDescartavel(c); }
});

test('fila comercial (Astra r9): ações concluídas no contato continuam valendo depois da conversão', { skip: !opt(), timeout: 300_000 }, async (t) => {
  const anterior = process.env.KIDMAIS_DEPLOY_ENV;
  t.after(() => { if (anterior === undefined) delete process.env.KIDMAIS_DEPLOY_ENV; else process.env.KIDMAIS_DEPLOY_ENV = anterior; });
  process.env.KIDMAIS_DEPLOY_ENV = 'staging'; // Só o discriminador das conversas sintéticas.
  const c: Client = await conectarDescartavel();
  try {
    await c.query('BEGIN');
    const e = await empresa(c, 'Buffet conversão da fila sintético');
    const u = (await c.query(`INSERT INTO usuarios_administrativos(email,nome,senha_hash,papel,ativo)
      VALUES($1,'Equipe conversão',$2,'REPRESENTANTE_AUTORIZADO',true) RETURNING id`, [randomUUID() + '@teste.invalid', SENHA_FALSA])).rows[0].id as string;
    const { sessao } = await vincular(c, e, u, 'REPRESENTANTE_AUTORIZADO');
    const fila = carregarComBanco('app/api/admin/marketing/followup/route.ts', c, () => sessao) as Rota;
    const ler = async () => {
      const r = await fila.GET(pedido('http://127.0.0.1:3000/api/admin/marketing/followup')), j = await r.json();
      assert.equal(r.status, 200, JSON.stringify(j)); return j.data as unknown as { itens: ItemFila[]; hoje: string };
    };
    const resumoRota = async () => {
      const r = await fila.GET(pedido('http://127.0.0.1:3000/api/admin/marketing/followup?resumo=1')), j = await r.json();
      assert.equal(r.status, 200, JSON.stringify(j)); return j.data;
    };
    const doAlvo = async (id: string) => (await ler()).itens.find((i) => i.id === id);
    const hoje = (await ler()).hoje;
    await travarConfiguracaoAgenda(executor(c), e, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
    const base = await comercial(c, e);
    /** Contato aberto com cliente e uma negociação em etapa de proposta (RASCUNHO) do mesmo cliente, ainda sem vínculo. */
    const par = async (nome: string, telefone: string, data: string) => {
      const cl = await cliente(c, e, nome, telefone);
      const f = await fechamento(c, e, base, cl, { data });
      const k = (await c.query(`INSERT INTO marketing_contatos (empresa_id,cliente_id,canal_atendimento,nome,telefone,chave_idempotencia,vinculo_cliente,status,recebido_em)
        VALUES ($1,$2,'WHATSAPP',$3,$4,$5,'MANUAL','EM_ATENDIMENTO',now()-interval '5 days') RETURNING id`, [e, cl, nome, telefone, randomUUID().replace(/-/g, '')])).rows[0].id as string;
      return { f, k };
    };
    const vincularPar = (p: { f: string; k: string }) =>
      c.query(`UPDATE marketing_contatos SET fechamento_id=$3, status='CONVERTIDO' WHERE empresa_id=$1 AND id=$2`, [e, p.k, p.f]);
    const feita = (k: string, tipo: string, intervalo: string) => c.query(`INSERT INTO oportunidades_acoes(empresa_id,contato_id,responsavel_id,tipo,data,criada_por,criada_em,encerrada_em,resultado)
      VALUES($1,$2,$3,$4,current_date-5,$3,now()-$5::interval,now()-$5::interval,'FEITA')`, [e, k, u, tipo, intervalo]);

    // 1. "Enviar proposta" concluída no contato há 3 dias; depois o contato é vinculado à negociação em etapa de proposta.
    const p = await par('Proposta no contato', '11977771001', '2027-07-01');
    await feita(p.k, 'Enviar proposta', '3 days');
    const noContato = await doAlvo(p.k);
    assert.deepEqual([noContato?.motivo, noContato?.fila], ['Proposta aguardando cliente', 'Propostas a retomar'], 'antes: o contato está em Propostas a retomar');
    assert.equal(await doAlvo(p.f), undefined, 'antes: a negociação sem vínculo não tem sinal');
    // 2. Mensagem do cliente já tratada no contato: ação concluída depois da entrada.
    const m = await par('Mensagem tratada no contato', '11977771002', '2027-07-02');
    const cv = (await c.query("INSERT INTO whatsapp_atendimento_conversas(empresa_id,ambiente,contato) VALUES ($1,'staging','5511977771002') RETURNING id", [e])).rows[0].id;
    await c.query("INSERT INTO whatsapp_atendimento_oportunidades(empresa_id,ambiente,contato_id,conversa_id) VALUES ($1,'staging',$2,$3)", [e, m.k, cv]);
    await c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,externa_id,estado,versao_conversa,criada_em)
      VALUES($1,'staging',$2,'ENTRADA','Oi, quero saber do pacote',$3,'PROCESSADA',0,now()-interval '4 hours')`, [e, cv, 'sintetica-r9-' + randomUUID()]);
    assert.equal((await doAlvo(m.k))?.motivo, 'Mensagem aguardando resposta', 'controle: a entrada sem tratamento aparece');
    await feita(m.k, 'WhatsApp', '2 hours');
    assert.equal(await doAlvo(m.k), undefined, 'antes: a mensagem tratada no contato não está na fila');

    const resumoAntes = await resumoFilaComercial(executor(c), e, hoje);
    await vincularPar(p);
    await vincularPar(m);
    const naNegociacao = await doAlvo(p.f);
    assert.deepEqual([naNegociacao?.motivo, naNegociacao?.fila], ['Proposta aguardando cliente', 'Propostas a retomar'],
      'depois: a proposta concluída no contato leva a negociação a Propostas a retomar');
    assert.equal(await doAlvo(p.k), undefined, 'o contato convertido sai da fila');
    assert.equal(await doAlvo(m.f), undefined, 'depois: a mensagem tratada no contato não reaparece na negociação');
    assert.equal((await filaComercial(executor(c), e, hoje, Date.now(), { tipo: 'FECHAMENTO', id: m.f })).total, 0, 'alvo único: idem');
    // Listagem e contadores consistentes: o resumo não muda com a conversão e bate com a listagem completa.
    const resumoDepois = await resumoFilaComercial(executor(c), e, hoje);
    assert.deepEqual(resumoDepois, resumoAntes, 'a conversão não muda os contadores');
    const itens = (await ler()).itens;
    assert.deepEqual(resumoDepois.contagens, { 'Follow-up': itens.filter((i) => i.fila === 'Follow-up').length,
      'Propostas a retomar': itens.filter((i) => i.fila === 'Propostas a retomar').length }, 'contadores = listagem');
    assert.deepEqual(await resumoRota(), resumoDepois, 'rota ?resumo = contagem no banco');

    // Antes de 48 horas a proposta concluída no contato ainda não é devida, nem depois da conversão.
    await c.query('SAVEPOINT recente');
    await c.query(`UPDATE oportunidades_acoes SET criada_em=now()-interval '20 hours', encerrada_em=now()-interval '20 hours'
      WHERE empresa_id=$1 AND contato_id=$2 AND tipo='Enviar proposta'`, [e, p.k]);
    assert.equal(await doAlvo(p.f), undefined, 'proposta concluída há 20 horas: ainda fora da fila');
    await c.query('ROLLBACK TO SAVEPOINT recente');
  } finally { await c.query('ROLLBACK'); await encerrarDescartavel(c); }
});

test('fila comercial (Astra r10, opção A): autoria da saída × passagem para humano, sequências (i) a (iv) e responsável exibido', { skip: !opt(), timeout: 300_000 }, async (t) => {
  const anterior = process.env.KIDMAIS_DEPLOY_ENV;
  t.after(() => { if (anterior === undefined) delete process.env.KIDMAIS_DEPLOY_ENV; else process.env.KIDMAIS_DEPLOY_ENV = anterior; });
  process.env.KIDMAIS_DEPLOY_ENV = 'staging'; // Só o discriminador das conversas sintéticas.
  const c: Client = await conectarDescartavel();
  try {
    await c.query('BEGIN');
    // Paridade da regra de autoria: SQL_SAIDA_DA_EQUIPE (sem alias, nunca NULL) = saidaDaEquipe.
    const casos = [{ a: true, f: null }, { a: false, f: { tipo: 'APP_WHATSAPP', id: 'x' } }, { a: false, f: { tipo: 'WALLE', fontes: [] } }, { a: false, f: null },
      { a: false, f: { avisoTranscricao: true } }, { a: true, f: { tipo: 'WALLE', fontes: [] } }, { a: false, f: { tipo: null } }].map((x, i) => ({ ...x, i }));
    const autor = randomUUID();
    const sqlEquipe = (await c.query<{ e: boolean | null }>(`SELECT ${SQL_SAIDA_DA_EQUIPE} AS e FROM jsonb_to_recordset($1::jsonb) AS x(i int, a boolean, f jsonb)
      CROSS JOIN LATERAL (SELECT CASE WHEN x.a THEN $2::uuid END AS autor_usuario_id, x.f AS fonte) m ORDER BY x.i`, [JSON.stringify(casos), autor])).rows;
    casos.forEach((x, i) => assert.equal(sqlEquipe[i].e, saidaDaEquipe({ autorUsuarioId: x.a ? autor : null, fonte: x.f }), JSON.stringify(x)));
    // Paridade da regra de resposta (opção A): sqlSaidaResponde(estado) = saidaResponde, nos mesmos casos × todos os estados.
    const estados = ['IA', 'AGUARDANDO_HUMANO', 'HUMANO', 'ENCERRADA', null];
    const pares = casos.flatMap((x) => estados.map((s) => ({ ...x, s }))).map((x, j) => ({ ...x, j }));
    const sqlResponde = (await c.query<{ r: boolean | null }>(`SELECT ${sqlSaidaResponde('x.s')} AS r FROM jsonb_to_recordset($1::jsonb) AS x(j int, a boolean, f jsonb, s text)
      CROSS JOIN LATERAL (SELECT CASE WHEN x.a THEN $2::uuid END AS autor_usuario_id, x.f AS fonte) m ORDER BY x.j`, [JSON.stringify(pares), autor])).rows;
    pares.forEach((x, j) => assert.equal(sqlResponde[j].r, saidaResponde({ autorUsuarioId: x.a ? autor : null, fonte: x.f }, x.s), JSON.stringify(x)));

    const e = await empresa(c, 'Buffet autoria da fila sintético');
    const usuario = async (nome: string) => (await c.query(`INSERT INTO usuarios_administrativos(email,nome,senha_hash,papel,ativo)
      VALUES($1,$2,$3,'REPRESENTANTE_AUTORIZADO',true) RETURNING id`, [randomUUID() + '@teste.invalid', nome, SENHA_FALSA])).rows[0].id as string;
    const u = await usuario('Equipe r10'), atendente = await usuario('Atendente r10');
    const { sessao, membership } = await vincular(c, e, u, 'REPRESENTANTE_AUTORIZADO');
    await vincular(c, e, atendente, 'REPRESENTANTE_AUTORIZADO');
    const op = carregarComBanco('app/api/admin/oportunidades/route.ts', c, () => sessao) as Rota;
    const fila = carregarComBanco('app/api/admin/marketing/followup/route.ts', c, () => sessao) as Rota;
    const { followupNoTenant } = carregarComBanco('lib/integracoes/mcp/followup-tenant.ts', c, () => sessao) as typeof import('../integracoes/mcp/followup-tenant.ts');
    const tenant = { empresaComprovada: e, usuarioId: u, membershipId: membership, papelAtual: sessao.papel };
    const post = async (rota: Rota, body: unknown, status = 200) => {
      const r = await rota.POST(pedido('http://127.0.0.1:3000/api/admin/teste', body)), j = await r.json();
      assert.equal(r.status, status, JSON.stringify(j)); return j.data as { id: string };
    };
    const ler = async () => {
      const r = await fila.GET(pedido('http://127.0.0.1:3000/api/admin/marketing/followup')), j = await r.json();
      assert.equal(r.status, 200, JSON.stringify(j)); return j.data as unknown as { itens: ItemFila[]; hoje: string };
    };
    const resumoRota = async () => {
      const r = await fila.GET(pedido('http://127.0.0.1:3000/api/admin/marketing/followup?resumo=1')), j = await r.json();
      assert.equal(r.status, 200, JSON.stringify(j)); return j.data as { mensagens: number; contagens: Record<string, number> };
    };
    const doAlvo = async (id: string) => (await ler()).itens.find((i) => i.id === id);
    const doMcp = async (id: string) => ((await followupNoTenant(executor(c), tenant, false, { limite: 100 })) as { itens: { id: string; responsavelId: string | null; versao: string; motivo: string }[] }).itens.find((i) => i.id === id);
    const hoje = (await ler()).hoje;
    let tel = 3000;
    /** Contato com conversa vinculada no estado pedido (HUMANO exige responsável da conversa: o atendente). */
    const cartao = async (estado: EstadoConversa) => {
      tel++;
      const k = await post(op, { acao: 'registrar', nome: 'Autoria ' + tel, telefone: '1197777' + tel, canal: 'WHATSAPP', chave: randomUUID() });
      const cv = (await c.query(`INSERT INTO whatsapp_atendimento_conversas(empresa_id,ambiente,contato,estado,responsavel_id) VALUES ($1,'staging',$2,$3,$4) RETURNING id`,
        [e, '551197777' + tel, estado, estado === 'HUMANO' ? atendente : null])).rows[0].id as string;
      await c.query("INSERT INTO whatsapp_atendimento_oportunidades(empresa_id,ambiente,contato_id,conversa_id) VALUES ($1,'staging',$2,$3)", [e, k.id, cv]);
      return { k: k.id, cv };
    };
    const mensagem = (cv: string, m: MensagemAutoria) => {
      const g = m.autoria === null ? { autor: false, fonte: null } : GRAVACAO_DA_AUTORIA[m.autoria];
      return c.query(`INSERT INTO whatsapp_atendimento_mensagens(empresa_id,ambiente,conversa_id,direcao,texto,externa_id,estado,versao_conversa,criada_em,autor_usuario_id,fonte)
        VALUES($1,'staging',$2,$3,$4,$5,$6,0,now()-make_interval(mins=>$7::int),$8,$9::jsonb)`, [e, cv, m.direcao, m.direcao === 'ENTRADA' ? 'Oi, tenho uma dúvida' : 'Olá! Já te respondo.',
        m.direcao === 'ENTRADA' ? 'sintetica-r10-' + randomUUID() : null, m.estado, m.minutos, g.autor ? u : null, g.fonte === null ? null : JSON.stringify(g.fonte)]);
    };

    // 1. Produto cartesiano autoria × passagem (estado atual) × comprovação: listagem (motivo e fila) e contadores do ?resumo = ESPEC.
    const linhas: { k: string; motivo: string | null; fila: string | null; nome: string }[] = [];
    for (const l of AUTORIA_X_ESTADO) {
      const { k, cv } = await cartao(l.estado);
      for (const m of l.mensagens) await mensagem(cv, m);
      linhas.push({ k, motivo: l.motivo, fila: l.fila, nome: l.nome });
    }
    const lidos = new Map((await ler()).itens.map((i) => [i.id, i]));
    const divergentes = linhas.flatMap((l) => {
      const i = lidos.get(l.k);
      return (i?.motivo ?? null) === l.motivo && (i?.fila ?? null) === l.fila ? [] : [`${l.nome}: ${i?.motivo ?? null}/${i?.fila ?? null}, esperado ${l.motivo}/${l.fila}`];
    });
    assert.deepEqual(divergentes, []);
    const esperadoCartesiano = contadoresEsperados(linhas);
    const resumoCartesiano = await resumoFilaComercial(executor(c), e, hoje);
    assert.deepEqual(resumoCartesiano, { mensagens: esperadoCartesiano.mensagens, vencidos: esperadoCartesiano.vencidos, paraHoje: esperadoCartesiano.paraHoje,
      contagens: { 'Follow-up': esperadoCartesiano.followup, 'Propostas a retomar': esperadoCartesiano.propostas } }, 'contadores = ESPEC');
    assert.ok(esperadoCartesiano.mensagens > 0 && linhas.some((l) => l.motivo === null), JSON.stringify(esperadoCartesiano));

    // 2. Sequências (i) a (iv) da passagem, cada uma numa conversa própria, passo a passo com o estado gravado como o
    // atendimento grava (assumir: HUMANO com responsável; devolver: IA sem responsável): listagem, alvo único, ?resumo do
    // banco e da rota. Uma sequência termina fora da fila, então o contador de base não muda entre elas.
    for (const [nome, passos] of Object.entries(SEQUENCIAS_DA_PASSAGEM)) {
      const { k, cv } = await cartao('IA');
      for (const passo of passos) {
        await c.query(`UPDATE whatsapp_atendimento_conversas SET estado=$2, responsavel_id=$3 WHERE id=$1`, [cv, passo.estado, passo.estado === 'HUMANO' ? atendente : null]);
        if (passo.nova) await mensagem(cv, passo.nova);
        const rotulo = `${nome}: ${passo.passo}`;
        assert.equal((await doAlvo(k))?.motivo ?? null, passo.motivo, `listagem: ${rotulo}`);
        assert.equal((await filaComercial(executor(c), e, hoje, Date.now(), { tipo: 'CONTATO', id: k })).total, passo.motivo === null ? 0 : 1, `alvo único: ${rotulo}`);
        const resumo = await resumoFilaComercial(executor(c), e, hoje);
        assert.equal(resumo.mensagens, resumoCartesiano.mensagens + (passo.motivo === 'Mensagem aguardando resposta' ? 1 : 0), `contador: ${rotulo}`);
        assert.deepEqual(await resumoRota(), resumo, `rota ?resumo: ${rotulo}`);
      }
      assert.equal(passos.at(-1)!.motivo, null, `${nome} termina fora da fila`);
    }

    // 3. Responsável exibido: contato sem responsável cuja conversa foi assumida por outro usuário. Painel e MCP mostram
    // sem responsável; a versão não muda quando só a conversa troca de atendente; gravar sem escolha é recusado.
    const sem = await cartao('IA');
    await c.query('UPDATE marketing_contatos SET responsavel_id=NULL WHERE empresa_id=$1 AND id=$2', [e, sem.k]);
    await mensagem(sem.cv, { direcao: 'ENTRADA', autoria: null, estado: 'PROCESSADA', minutos: 240 });
    await c.query(`UPDATE whatsapp_atendimento_conversas SET estado='HUMANO', responsavel_id=$2 WHERE id=$1`, [sem.cv, atendente]);
    const painelSem = (await doAlvo(sem.k))!;
    assert.deepEqual([painelSem.motivo, painelSem.responsavel, painelSem.responsavelId], ['Mensagem aguardando resposta', null, null], 'painel: sem responsável');
    const mcpSem = (await doMcp(sem.k))!;
    assert.deepEqual([mcpSem.responsavelId, mcpSem.versao], [null, painelSem.versao], 'MCP: sem responsável e a mesma versão do painel');
    await c.query(`UPDATE whatsapp_atendimento_conversas SET responsavel_id=$2 WHERE id=$1`, [sem.cv, u]);
    assert.equal((await doAlvo(sem.k))!.versao, painelSem.versao, 'outro atendente na conversa não muda o que o cartão mostra nem a versão');
    const acoesSem = async () => (await c.query('SELECT count(*)::int AS n FROM oportunidades_acoes WHERE empresa_id=$1 AND contato_id=$2', [e, sem.k])).rows[0].n;
    const responsavelSem = async () => (await c.query('SELECT responsavel_id FROM marketing_contatos WHERE id=$1', [sem.k])).rows[0].responsavel_id;
    await post(fila, { operacao: 'revisar', alvo: { tipo: 'CONTATO', id: sem.k }, versao: painelSem.versao, rascunho: null, responsavelId: '' }, 400);
    assert.deepEqual([await acoesSem(), await responsavelSem()], [0, null], 'sem escolha, nada gravado');
    await post(fila, { operacao: 'revisar', alvo: { tipo: 'CONTATO', id: sem.k }, versao: painelSem.versao, rascunho: null, responsavelId: u });
    const escolhido = (await doAlvo(sem.k))!;
    assert.deepEqual([await responsavelSem(), escolhido.responsavelId, escolhido.responsavel], [u, u, 'Equipe r10'], 'com a escolha, grava e mostra quem foi escolhido');
    assert.notEqual(escolhido.versao, painelSem.versao, 'a versão acompanha o responsável exibido');
  } finally { await c.query('ROLLBACK'); await encerrarDescartavel(c); }
});
