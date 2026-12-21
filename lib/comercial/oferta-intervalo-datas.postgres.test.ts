import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { DbExecutor } from "../db/contracts.ts";
import { conectarDescartavel, encerrarDescartavel } from "./postgres-descartavel.ts";
import { ofertasDoIntervalo } from "./oferta-intervalo.ts";

/**
 * Disponibilidade lenta (20/12/2026): `datas_com_preco` de ofertasDoIntervalo (caminho com convidados) foi reescrito para
 * calcular tabela por dia, categoria por (configuração, dia) e checagem de preço por combinação distinta, em vez de por
 * linha pacote×regra×dia. Esta suíte DIFERENCIAL monta dados variados (tabela ambígua, não publicada e substituída; dias
 * sem categoria; categorias sobrepostas; pacote sem regra; vigências no meio do intervalo; PONTO/exata/GERAL; preço
 * inativo; outra empresa) e compara as linhas cruas da consulta nova (capturadas da chamada real) com as da consulta
 * ANTIGA, guardada abaixo só como referência, para vários intervalos, convidados e com/sem o filtro da dona ($4).
 * Igualdade exata: mesma sequência de (pacote, vigencia_inicio) e, dentro de cada empate dessa ordenação (que o
 * ORDER BY não desempata nem na consulta antiga), as mesmas linhas, incluindo datas_com_preco na mesma ordem.
 * Os gatilhos de consistência ficam desligados na transação (session_replication_role) para montar também estados que a
 * escrita normal recusaria (tabelas sobrepostas, categorias sobrepostas, preço em tabela publicada).
 */

const SQL_ANTIGO = `
    SELECT p.codigo AS pacote, p.convidados_minimos AS minimo, p.convidados_maximos AS maximo,
           r.dia_semana, r.estado, r.configuracao_agenda_id::text AS configuracao_id,
           c.codigo, r.vigencia_inicio::text, r.vigencia_fim::text,
           ARRAY(
  SELECT dia::date::text FROM generate_series($2::date::timestamp, $3::date::timestamp, interval '1 day') dia
  JOIN LATERAL (
    SELECT (array_agg(t.id))[1] AS id FROM tabelas_preco t
     WHERE t.empresa_id = p.empresa_id AND t.publicada_em IS NOT NULL AND t.substituida_em IS NULL
       AND t.vigencia_inicio <= dia::date AND (t.vigencia_fim IS NULL OR t.vigencia_fim >= dia::date)
     HAVING count(*) = 1
  ) tabela ON true
  JOIN LATERAL (
    SELECT cat.categoria_horario FROM regras_categoria_horario cat
     WHERE cat.ativo AND cat.dia_semana = extract(isodow FROM dia::date)
       AND cat.configuracao_agenda_id = r.configuracao_agenda_id
       AND cat.vigencia_inicio <= dia::date AND (cat.vigencia_fim IS NULL OR cat.vigencia_fim >= dia::date)
     ORDER BY cat.vigencia_inicio DESC LIMIT 1
  ) categoria ON true
  WHERE r.dia_semana = extract(isodow FROM dia) AND (
    SELECT CASE
      WHEN count(*) FILTER (WHERE ponto AND exata) > 0 THEN
        greatest($5::int, p.convidados_minimos) BETWEEN min(convidados_min) FILTER (WHERE ponto AND exata) AND max(convidados_min) FILTER (WHERE ponto AND exata)
      WHEN count(*) FILTER (WHERE exata) = 0 AND count(*) FILTER (WHERE ponto) > 0 THEN
        greatest($5::int, p.convidados_minimos) BETWEEN min(convidados_min) FILTER (WHERE ponto) AND max(convidados_min) FILTER (WHERE ponto)
      ELSE bool_or(convidados_min <= greatest($5::int, p.convidados_minimos) AND
        (convidados_max IS NULL OR convidados_max >= greatest($5::int, p.convidados_minimos))) END
    FROM (SELECT pp.*, pp.tipo_calculo = 'PONTO' AS ponto, pp.categoria_horario = categoria.categoria_horario AS exata
            FROM precos_pacote pp WHERE pp.ativo AND pp.tabela_preco_id = tabela.id AND pp.pacote_id = p.id
              AND pp.categoria_horario IN (categoria.categoria_horario, 'GERAL')) precos)
) AS datas_com_preco,
           ARRAY[]::text[] AS saloes
      FROM pacotes p
      LEFT JOIN regras_disponibilidade_pacote r ON r.pacote_id = p.id AND r.ativo
       AND r.vigencia_inicio <= $3::date AND (r.vigencia_fim IS NULL OR r.vigencia_fim >= $2::date)
      LEFT JOIN configuracao_agenda c ON c.id = r.configuracao_agenda_id
     WHERE p.empresa_id = $1::uuid AND p.ativo AND p.vigente AND p.arquivado_em IS NULL
       AND ($4::text[] IS NULL OR p.codigo = ANY($4::text[]) OR p.codigo ~ '^[A-Z][A-Z0-9_]{1,49}$')
     ORDER BY p.codigo, r.vigencia_inicio`;

type Linha = Record<string, unknown> & { pacote: string; vigencia_inicio: string | null; datas_com_preco: string[] };

/** PRNG determinístico (mulberry32): mesmos dados em toda execução. */
function aleatorio(semente: number) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const D0 = "2031-03-01";
function dia(deslocamento: number) {
  const d = new Date(`${D0}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deslocamento);
  return d.toISOString().slice(0, 10);
}

const CONFIG_FANTASMA = "0d1f0000-0000-4000-8000-00000000fa17"; // não existe em configuracao_agenda

type Cliente = Awaited<ReturnType<typeof conectarDescartavel>>;
type Executor = DbExecutor & { ultimas?: Linha[] };

/** Executor que guarda as linhas da consulta das ofertas; com `antigo`, troca o texto dela pelo SQL_ANTIGO (mesmos $1..$5). */
function executorQueGuarda(cliente: Cliente, antigo: boolean): Executor {
  const ex: Executor = {
    async query<Row extends object>(sql: string, params?: readonly unknown[]) {
      const daOferta = sql.includes("datas_com_preco");
      const r = await cliente.query<Row>(daOferta && antigo ? SQL_ANTIGO : sql, params ? [...params] : []);
      if (daOferta) ex.ultimas = r.rows as unknown as Linha[];
      return { rows: r.rows, rowCount: r.rowCount };
    },
  };
  return ex;
}

/** Roda ofertasDoIntervalo com o SQL novo e com o antigo, nas mesmas entradas; devolve as linhas e as saídas TS. */
async function rodarAsDuas(tx: Executor, txAntigo: Executor, empresa: string, kidmais: boolean, inicio: string, fim: string, convidados: number) {
  tx.ultimas = undefined;
  txAntigo.ultimas = undefined;
  const saidaNova = await ofertasDoIntervalo(tx, empresa, kidmais, inicio, fim, convidados);
  const saidaAntiga = await ofertasDoIntervalo(txAntigo, empresa, kidmais, inicio, fim, convidados);
  const nova = tx.ultimas as Linha[] | undefined; // preenchidos pelas chamadas acima (o TS não vê a atribuição no callback)
  const antiga = txAntigo.ultimas as Linha[] | undefined;
  assert.ok(nova && antiga, "as duas consultas devem ter rodado");
  return { nova, antiga, saidaNova, saidaAntiga };
}

type Saida = Awaited<ReturnType<typeof ofertasDoIntervalo>>;
/** Saída TS comparável: o Set precosAplicaveis vira array ordenado (Set não tem ordem que importe). */
function normalizarSaida(saida: Saida, disponibilidadeCanonica: boolean) {
  return saida.map((o) => {
    const comPrecos = o as typeof o & { precosAplicaveis?: Set<string> };
    return {
      ...o,
      ...(comPrecos.precosAplicaveis ? { precosAplicaveis: [...comPrecos.precosAplicaveis].sort() } : {}),
      disponibilidade: disponibilidadeCanonica
        ? [...o.disponibilidade].sort((a, b) => String(a.vigenciaInicio).localeCompare(String(b.vigenciaInicio)) || JSON.stringify(a).localeCompare(JSON.stringify(b)))
        : o.disponibilidade,
    };
  });
}

/**
 * Compara as linhas e a saída TS do SQL novo e do antigo.
 *
 * Limite deliberado (rodada 1 do Astra, decisão do maestro): só a ordem garantida pelo ORDER BY p.codigo, r.vigencia_inicio
 * é exigida. Dentro de um empate (mesmo pacote e mesma vigencia_inicio, por exemplo dias ou configurações diferentes) o SQL
 * antigo não define ordem nenhuma: ela sai do plano que o PostgreSQL escolher, e pode mudar com estatísticas ou volume
 * sem nenhuma mudança de código. Por isso: (1) a sequência de chaves (pacote, vigencia_inicio) tem de ser idêntica;
 * (2) dentro de cada empate, o conjunto de linhas tem de ser idêntico; (3) quando os dois planos dão a mesma ordem, os
 * arrays de linhas e as saídas TS são comparados inteiros, sem normalização. A ordem de `disponibilidade` na saída TS
 * segue a ordem das linhas, então herda o mesmo limite: se a ordem do empate diferir, ela é comparada pela vigência e,
 * dentro do empate, canonicamente; o resto da saída continua exato.
 */
function compararLinhasESaida(nova: Linha[], antiga: Linha[], saidaNova: Saida, saidaAntiga: Saida, contexto: string) {
  const chaves = (ls: Linha[]) => ls.map((l) => `${l.pacote}|${l.vigencia_inicio}`);
  assert.deepEqual(chaves(nova), chaves(antiga), `ordem ${contexto}`);
  assert.deepEqual(canonico(nova), canonico(antiga), `linhas ${contexto}`);
  const ks = chaves(nova);
  const temEmpate = ks.some((k, i) => i > 0 && ks[i - 1] === k);
  let mesmaOrdem = true;
  try { assert.deepStrictEqual(nova, antiga); } catch { mesmaOrdem = false; }
  if (mesmaOrdem) {
    assert.deepStrictEqual(normalizarSaida(saidaNova, false), normalizarSaida(saidaAntiga, false), `saída TS ${contexto}`);
    return { temEmpate, mesmaOrdem, saidaTsIgualExata: true };
  }
  let saidaTsIgualExata = true;
  try { assert.deepStrictEqual(normalizarSaida(saidaNova, false), normalizarSaida(saidaAntiga, false)); } catch { saidaTsIgualExata = false; }
  const vigencias = (s: Saida) => s.map((o) => o.disponibilidade.map((r) => r.vigenciaInicio));
  assert.deepStrictEqual(vigencias(saidaNova), vigencias(saidaAntiga), `ordem das vigências na saída TS ${contexto}`);
  assert.deepStrictEqual(normalizarSaida(saidaNova, true), normalizarSaida(saidaAntiga, true), `saída TS (empate canônico) ${contexto}`);
  return { temEmpate, mesmaOrdem, saidaTsIgualExata };
}

/** Linhas agrupadas pela chave do ORDER BY; dentro do grupo, ordem canônica (o empate não tem ordem definida; ver compararLinhasESaida). */
function canonico(linhas: Linha[]) {
  const grupos: Array<{ chave: string; linhas: string[] }> = [];
  for (const l of linhas) {
    const chave = `${l.pacote}|${l.vigencia_inicio}`;
    const json = JSON.stringify(Object.keys(l).sort().map((k) => [k, l[k]]));
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo.chave === chave) ultimo.linhas.push(json);
    else grupos.push({ chave, linhas: [json] });
  }
  return grupos.map((g) => ({ chave: g.chave, linhas: g.linhas.sort() }));
}

test("datas_com_preco: consulta nova = consulta antiga, linha a linha, em dados com bordas", async () => {
  const cliente = await conectarDescartavel();
  try {
    await cliente.query("BEGIN");
    await cliente.query("SET LOCAL session_replication_role = replica");
    const um = async (sql: string, params: unknown[]) => String((await cliente.query(sql, params)).rows[0].id);
    const sufixo = randomBytes(3).toString("hex");
    const empresa = async (nome: string) => um("INSERT INTO empresas (codigo,nome,status) VALUES ($1,$2,'PROVISIONAMENTO') RETURNING id", [`dif${nome}${sufixo}`, `Buffet ${nome}`]);
    const E = await empresa("e");
    const F = await empresa("f");
    const config = (emp: string, codigo: string, ordem: number) => um(`INSERT INTO configuracao_agenda (codigo,nome,horario_inicio_padrao,horario_fim_padrao,ordem_exibicao,empresa_id)
      VALUES ($1,$2,'10:00','14:00',$3,$4) RETURNING id`, [codigo, codigo, ordem, emp]);
    const C1 = await config(E, "TURNO_1", 1), C2 = await config(E, "TURNO_2", 2), C3 = await config(E, "TURNO_3", 3);
    const CF = await config(F, "TURNO_1", 1);
    let ordem = 0;
    const pacote = (emp: string, codigo: string, min: number | null, max: number | null, extra = "") => um(`INSERT INTO pacotes (empresa_id,codigo,nome,ordem_exibicao,ativo,vigente,convidados_minimos,convidados_maximos)
      VALUES ($1,$2,$3,$4,true,true,$5,$6) RETURNING id`, [emp, codigo, codigo, ++ordem, min, max]).then(async (id) => { if (extra) await cliente.query(`UPDATE pacotes SET ${extra} WHERE id=$1`, [id]); return id; });
    const P = {
      POCKET: await pacote(E, "POCKET", 20, 50),
      MINI_FESTA: await pacote(E, "MINI_FESTA", null, 80),
      COMPACTA: await pacote(E, "COMPACTA", 40, null),          // sem regra
      ESSENCIAL: await pacote(E, "ESSENCIAL", 30, 120),         // só configuração sem categoria
      PREMIUM: await pacote(E, "PREMIUM", 60, 200),             // regras que começam/terminam no meio
      P_EXTRA: await pacote(E, "P_EXTRA1", 10, 300),
      livre: await pacote(E, "festa_livre", 15, 100),           // fora do padrão: some no filtro da dona
      inativo: await pacote(E, "COMPLETA", 20, 100, "ativo = false"),
      arquivado: await pacote(E, "PIZZA_PARTY", 20, 100, "arquivado_em = now()"),
      outra: await pacote(F, "POCKET", 20, 50),
    };
    const regra = (p: string, d: number, cfg: string, inicio: string, fim: string | null, estado = "DISPONIVEL", ativo = true) =>
      cliente.query(`INSERT INTO regras_disponibilidade_pacote (pacote_id,dia_semana,configuracao_agenda_id,estado,vigencia_inicio,vigencia_fim,ativo)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`, [p, d, cfg, estado, inicio, fim, ativo]);
    for (let d = 1; d <= 7; d++) {
      for (const cfg of [C1, C2]) {
        await regra(P.POCKET, d, cfg, dia(-200), null, d === 3 ? "SOB_CONSULTA" : "DISPONIVEL");
        await regra(P.MINI_FESTA, d, cfg, dia(-200), dia(20));
        await regra(P.MINI_FESTA, d, cfg, dia(21), null, d >= 6 ? "INDISPONIVEL" : "DISPONIVEL");
        await regra(P.P_EXTRA, d, cfg, dia(-10), null);
        await regra(P.livre, d, cfg, dia(-10), null);
        await regra(P.inativo, d, cfg, dia(-10), null);
        await regra(P.arquivado, d, cfg, dia(-10), null);
      }
      await regra(P.ESSENCIAL, d, C3, dia(-10), null);
      await regra(P.PREMIUM, d, C1, dia(10), dia(40));
      await regra(P.PREMIUM, d, C2, dia(25), null);
      await regra(P.PREMIUM, d, C1, dia(-50), dia(5), "DISPONIVEL", d % 2 === 0); // metade inativa
      await regra(P.outra, d, CF, dia(-200), null);
    }
    // Regra que termina antes do intervalo e regra que começa depois: fora do LEFT JOIN.
    await regra(P.P_EXTRA, 1, C3, dia(-100), dia(-50));
    await regra(P.P_EXTRA, 2, C3, dia(400), null);
    // Regras sobrepostas do mesmo pacote/dia/configuração (gatilho desligado): o JOIN traz as duas.
    await regra(P.POCKET, 6, C1, dia(15), dia(45));
    // Regra ativa apontando para configuração inexistente (a coluna é NOT NULL; FK desligada pela réplica): a linha sai com
    // dia_semana e estado, codigo NULL e datas_com_preco vazio nas duas consultas.
    await regra(P.P_EXTRA, 4, CONFIG_FANTASMA, dia(-10), null, "SOB_CONSULTA");

    const tabela = (emp: string, codigo: string, inicio: string, fim: string | null, publicada = true, substituida = false) =>
      um(`INSERT INTO tabelas_preco (empresa_id,codigo,nome,vigencia_inicio,vigencia_fim,ativa,publicada_em,substituida_em,substituida_por_id)
        VALUES ($1,$2,$3,$4,$5,true,${publicada ? "now()" : "NULL"},${substituida ? "now()" : "NULL"},${substituida ? "gen_random_uuid()" : "NULL"}) RETURNING id`, [emp, codigo, codigo, inicio, fim]);
    const T1 = await tabela(E, "T1", dia(-30), dia(20));
    const T2 = await tabela(E, "T2", dia(21), dia(70));
    const T3 = await tabela(E, "T3", dia(40), dia(45));         // ambígua com T2 de +40 a +45: dias somem
    const T4 = await tabela(E, "T4", dia(0), dia(70), false);   // não publicada: não conta
    const T5 = await tabela(E, "T5", dia(0), dia(70), true, true); // substituída: não conta
    const TF = await tabela(F, "TF", dia(-30), null);           // outra empresa: não conta
    // T1 termina em +20 e T2 começa em +21 (contínuo); T2 termina em +70 e T6 só começa em +95: lacuna sem tabela.
    const T6 = await tabela(E, "T6", dia(95), null);

    const categoria = (cfg: string, d: number, cat: string, inicio: string, fim: string | null, ativo = true) =>
      cliente.query(`INSERT INTO regras_categoria_horario (dia_semana,configuracao_agenda_id,categoria_horario,vigencia_inicio,vigencia_fim,ativo)
        VALUES ($1,$2,$3,$4,$5,$6)`, [d, cfg, cat, inicio, fim, ativo]);
    for (let d = 1; d <= 7; d++) {
      await categoria(C1, d, "PADRAO", dia(-300), null);
      if (d >= 5) await categoria(C1, d, "NOBRE", dia(10), dia(35));  // sobreposta: maior vigencia_inicio vence
      if (d === 7) await categoria(C1, d, "PADRAO", dia(20), null, false); // inativa: ignorada
      if (d <= 5) await categoria(C2, d, d === 5 ? "NOBRE" : "PADRAO", dia(-300), dia(30)); // C2 fim de semana sem categoria
      if (d <= 3) await categoria(C2, d, "NOBRE", dia(31), null);
      await categoria(CF, d, "PADRAO", dia(-300), null);
    }

    // Preços: base determinística + volume aleatório reprodutível.
    const preco = (t: string, p: string, min: number, max: number | null, tipo: string, valor: number, cat: string, ativo = true) =>
      cliente.query(`INSERT INTO precos_pacote (tabela_preco_id,pacote_id,convidados_min,convidados_max,tipo_calculo,valor,categoria_horario,ativo)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`, [t, p, min, max, tipo, valor, cat, ativo]);
    // PONTO exato x GERAL: com ponto exato, só o intervalo dos pontos exatos conta.
    await preco(T1, P.POCKET, 20, 20, "PONTO", 1000, "PADRAO");
    await preco(T1, P.POCKET, 50, 50, "PONTO", 1800, "PADRAO");
    await preco(T1, P.POCKET, 10, 200, "FIXO", 900, "GERAL");
    await preco(T1, P.POCKET, 30, 100, "FIXO", 2500, "NOBRE");
    // PONTO só em GERAL (sem exata): intervalo dos pontos.
    await preco(T2, P.POCKET, 25, 25, "PONTO", 1100, "GERAL");
    await preco(T2, P.POCKET, 90, 90, "PONTO", 3000, "GERAL");
    // Exata sem ponto, GERAL com ponto: cai no bool_or (faixas, incluindo o ponto da GERAL como faixa 1..1).
    await preco(T2, P.MINI_FESTA, 1, 60, "POR_CONVIDADO", 40, "PADRAO");
    await preco(T2, P.MINI_FESTA, 70, 70, "PONTO", 2000, "GERAL");
    await preco(T1, P.MINI_FESTA, 1, null, "FIXO", 1500, "GERAL");
    await preco(T1, P.MINI_FESTA, 1, 40, "FIXO", 1500, "NOBRE", false); // inativo
    await preco(T3, P.POCKET, 1, null, "FIXO", 1, "GERAL");
    await preco(T4, P.POCKET, 1, null, "FIXO", 1, "GERAL");
    await preco(T5, P.POCKET, 1, null, "FIXO", 1, "GERAL");
    await preco(TF, P.outra, 1, null, "FIXO", 1, "GERAL");
    await preco(T6, P.PREMIUM, 1, null, "FIXO", 1, "GERAL");
    await preco(T1, P.ESSENCIAL, 1, null, "FIXO", 1, "GERAL");
    const rnd = aleatorio(20261220);
    const pacotesDaEmpresa = [P.POCKET, P.MINI_FESTA, P.COMPACTA, P.ESSENCIAL, P.PREMIUM, P.P_EXTRA, P.livre];
    for (const t of [T1, T2, T3, T6]) {
      for (const p of pacotesDaEmpresa) {
        for (const cat of ["GERAL", "PADRAO", "NOBRE"]) {
          if (rnd() < 0.3) continue;
          const tipo = rnd() < 0.35 ? "PONTO" : rnd() < 0.5 ? "FIXO" : "POR_CONVIDADO";
          const n = 1 + Math.floor(rnd() * 3);
          for (let i = 0; i < n; i++) {
            const min = 1 + Math.floor(rnd() * 150);
            const max = tipo === "PONTO" ? min : rnd() < 0.2 ? null : min + Math.floor(rnd() * 100);
            await preco(t, p, min, max, tipo, 100 + Math.floor(rnd() * 5000), cat, rnd() > 0.1);
          }
        }
      }
    }

    const tx = executorQueGuarda(cliente, false);
    const txAntigo = executorQueGuarda(cliente, true);
    const intervalos: Array<[string, string]> = [
      [dia(0), dia(0)], [dia(6), dia(6)], [dia(42), dia(42)], [dia(0), dia(30)], [dia(0), dia(61)],
      [dia(15), dia(50)], [dia(35), dia(100)], [dia(-60), dia(1)], [dia(200), dia(230)],
    ];
    const convidadosLista = [1, 15, 20, 25, 35, 50, 70, 90, 150, 500];
    let comparacoes = 0, comDatas = 0, semDatas = 0, totalDatas = 0, fantasmas = 0;
    const visto = new Set<string>();
    const empates = { comparacoes: 0, mesmaOrdem: 0, saidaTsIgualExata: 0 };
    for (const [inicio, fim] of intervalos) {
      for (const convidados of convidadosLista) {
        for (const kidmais of [false, true]) {
          const contexto = `${inicio}..${fim} n=${convidados} dona=${kidmais}`;
          const { nova, antiga, saidaNova, saidaAntiga } = await rodarAsDuas(tx, txAntigo, E, kidmais, inicio, fim, convidados);
          const r = compararLinhasESaida(nova, antiga, saidaNova, saidaAntiga, contexto);
          if (r.temEmpate) {
            empates.comparacoes++;
            if (r.mesmaOrdem) empates.mesmaOrdem++;
            if (r.saidaTsIgualExata) empates.saidaTsIgualExata++;
          }
          for (const lista of [nova, antiga]) {
            for (const l of lista.filter((x) => x.configuracao_id === CONFIG_FANTASMA)) {
              assert.equal(l.pacote, "P_EXTRA1", contexto);
              assert.equal(Number(l.dia_semana), 4, contexto);
              assert.equal(l.estado, "SOB_CONSULTA", contexto);
              assert.equal(l.codigo, null, contexto);
              assert.deepEqual(l.datas_com_preco, [], contexto);
              fantasmas++;
            }
          }
          for (const l of nova) {
            assert.deepEqual(l.datas_com_preco, [...l.datas_com_preco].sort(), "datas ascendentes");
            if (l.datas_com_preco.length) comDatas++; else semDatas++;
            totalDatas += l.datas_com_preco.length;
            for (const d of l.datas_com_preco) visto.add(d);
          }
          comparacoes++;
        }
      }
    }
    assert.equal(comparacoes, intervalos.length * convidadosLista.length * 2);
    // A amostra precisa exercer os dois lados e as bordas.
    assert.ok(comDatas > 100 && semDatas > 100, `amostra: ${comDatas} linhas com datas, ${semDatas} sem`);
    assert.ok(totalDatas > 1000, `amostra: ${totalDatas} datas`);
    for (let k = 40; k <= 45; k++) assert.ok(!visto.has(dia(k)), `tabela ambígua em ${dia(k)} some`);
    for (let k = 71; k <= 94; k++) assert.ok(!visto.has(dia(k)), `sem tabela em ${dia(k)} some`);
    assert.ok(visto.has(dia(0)) && visto.has(dia(46)) && visto.has(dia(95)), "dias com tabela única aparecem");
    assert.equal(fantasmas, comparacoes * 2, "a regra da configuração inexistente aparece em toda comparação, nas duas consultas");
    assert.equal(empates.comparacoes, comparacoes, "toda comparação tem empate real (mesmo pacote e vigencia_inicio)");
    console.log(`oferta-intervalo diferencial: ${comparacoes} comparações, ${comDatas} linhas com datas, ${semDatas} sem, ${totalDatas} datas`);
    console.log(`oferta-intervalo empates: ${empates.comparacoes} comparações com empate, ${empates.mesmaOrdem} com a mesma ordem de linhas, ${empates.saidaTsIgualExata} com a saída TS idêntica sem normalizar disponibilidade`);
  } finally {
    await encerrarDescartavel(cliente);
  }
});

test("datas_com_preco: empate real (mesmo pacote e vigencia_inicio, configurações diferentes) e configuração inexistente", async () => {
  const cliente = await conectarDescartavel();
  try {
    await cliente.query("BEGIN");
    await cliente.query("SET LOCAL session_replication_role = replica");
    const um = async (sql: string, params: unknown[]) => String((await cliente.query(sql, params)).rows[0].id);
    const G = await um("INSERT INTO empresas (codigo,nome,status) VALUES ($1,$2,'PROVISIONAMENTO') RETURNING id", [`difg${randomBytes(3).toString("hex")}`, "Buffet g"]);
    const config = (codigo: string, ordem: number) => um(`INSERT INTO configuracao_agenda (codigo,nome,horario_inicio_padrao,horario_fim_padrao,ordem_exibicao,empresa_id)
      VALUES ($1,$2,'10:00','14:00',$3,$4) RETURNING id`, [codigo, codigo, ordem, G]);
    const G1 = await config("TURNO_1", 1), G2 = await config("TURNO_2", 2), G3 = await config("TURNO_3", 3);
    const pacote = await um(`INSERT INTO pacotes (empresa_id,codigo,nome,ordem_exibicao,ativo,vigente,convidados_minimos,convidados_maximos)
      VALUES ($1,'POCKET','POCKET',1,true,true,20,80) RETURNING id`, [G]);
    const inicioRegras = dia(-30);
    // Todas as regras com a MESMA vigencia_inicio: um único grupo de empate, em que só o plano decide a ordem.
    for (let d = 1; d <= 7; d++) {
      for (const cfg of [G1, G2, G3]) {
        await cliente.query(`INSERT INTO regras_disponibilidade_pacote (pacote_id,dia_semana,configuracao_agenda_id,estado,vigencia_inicio,vigencia_fim,ativo)
          VALUES ($1,$2,$3,$4,$5,NULL,true)`, [pacote, d, cfg, d === 6 ? "SOB_CONSULTA" : "DISPONIVEL", inicioRegras]);
      }
    }
    await cliente.query(`INSERT INTO regras_disponibilidade_pacote (pacote_id,dia_semana,configuracao_agenda_id,estado,vigencia_inicio,vigencia_fim,ativo)
      VALUES ($1,2,$2,'INDISPONIVEL',$3,NULL,true)`, [pacote, CONFIG_FANTASMA, inicioRegras]);
    for (let d = 1; d <= 7; d++) {
      await cliente.query(`INSERT INTO regras_categoria_horario (dia_semana,configuracao_agenda_id,categoria_horario,vigencia_inicio,vigencia_fim,ativo)
        VALUES ($1,$2,'PADRAO',$3,NULL,true)`, [d, G1, dia(-300)]);
      if (d <= 5) await cliente.query(`INSERT INTO regras_categoria_horario (dia_semana,configuracao_agenda_id,categoria_horario,vigencia_inicio,vigencia_fim,ativo)
        VALUES ($1,$2,'NOBRE',$3,NULL,true)`, [d, G2, dia(-300)]);
      // G3 sem categoria: as linhas dela voltam sem datas.
    }
    const tabela = await um(`INSERT INTO tabelas_preco (empresa_id,codigo,nome,vigencia_inicio,vigencia_fim,ativa,publicada_em)
      VALUES ($1,'TG','TG',$2,NULL,true,now()) RETURNING id`, [G, dia(-60)]);
    await cliente.query(`INSERT INTO precos_pacote (tabela_preco_id,pacote_id,convidados_min,convidados_max,tipo_calculo,valor,categoria_horario,ativo)
      VALUES ($1,$2,1,NULL,'FIXO',1000,'GERAL',true), ($1,$2,30,60,'FIXO',2000,'NOBRE',true)`, [tabela, pacote]);

    const tx = executorQueGuarda(cliente, false);
    const txAntigo = executorQueGuarda(cliente, true);
    let mesmaOrdem = 0, porGrupo = 0;
    for (const convidados of [20, 40]) {
      for (const kidmais of [false, true]) {
        const contexto = `empate n=${convidados} dona=${kidmais}`;
        const { nova, antiga, saidaNova, saidaAntiga } = await rodarAsDuas(tx, txAntigo, G, kidmais, dia(0), dia(13), convidados);
        assert.equal(nova.length, 22, `${contexto}: 21 regras + a da configuração inexistente, todas no mesmo grupo`);
        const r = compararLinhasESaida(nova, antiga, saidaNova, saidaAntiga, contexto);
        assert.ok(r.temEmpate, contexto);
        if (r.mesmaOrdem) mesmaOrdem++; else porGrupo++;
        for (const lista of [nova, antiga]) {
          const fantasma = lista.filter((l) => l.configuracao_id === CONFIG_FANTASMA);
          assert.equal(fantasma.length, 1, contexto);
          assert.equal(Number(fantasma[0].dia_semana), 2, contexto);
          assert.equal(fantasma[0].estado, "INDISPONIVEL", contexto);
          assert.equal(fantasma[0].codigo, null, contexto);
          assert.deepEqual(fantasma[0].datas_com_preco, [], contexto);
          for (const l of lista.filter((x) => x.configuracao_id === G3)) assert.deepEqual(l.datas_com_preco, [], `${contexto}: sem categoria`);
          for (const l of lista.filter((x) => x.configuracao_id === G1)) assert.equal(l.datas_com_preco.length, 2, `${contexto}: 2 datas por dia da semana em 14 dias`);
          for (const l of lista.filter((x) => x.configuracao_id === G2 && Number(x.dia_semana) >= 6)) assert.deepEqual(l.datas_com_preco, [], `${contexto}: G2 sem categoria no fim de semana`);
        }
        // Na saída TS a regra da configuração inexistente entra em disponibilidade (configuracao_id é texto não vazio), como antes.
        const pocket = saidaNova.find((o) => o.codigo === "POCKET");
        assert.ok(pocket, contexto);
        assert.equal(pocket.disponibilidade.filter((d) => d.configuracaoId === CONFIG_FANTASMA).length, 1, contexto);
      }
    }
    console.log(`oferta-intervalo empate dedicado: ${mesmaOrdem} execuções com a mesma ordem (arrays comparados inteiros), ${porGrupo} comparadas só por grupo`);
  } finally {
    await encerrarDescartavel(cliente);
  }
});
