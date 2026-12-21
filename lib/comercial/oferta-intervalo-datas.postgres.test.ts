import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { DbExecutor } from "../db/contracts.ts";
import { PACOTES_CONTRATAVEIS_V1 } from "./pacotes-v1.ts";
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

/** Linhas agrupadas pela chave do ORDER BY; dentro do grupo, ordem canônica (o empate não tem ordem definida). */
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

    const tx: DbExecutor & { ultimas?: Linha[] } = {
      async query<Row extends object>(sql: string, params?: readonly unknown[]) {
        const r = await cliente.query<Row>(sql, params ? [...params] : []);
        if (sql.includes("datas_com_preco")) tx.ultimas = r.rows as unknown as Linha[];
        return { rows: r.rows, rowCount: r.rowCount };
      },
    };
    const intervalos: Array<[string, string]> = [
      [dia(0), dia(0)], [dia(6), dia(6)], [dia(42), dia(42)], [dia(0), dia(30)], [dia(0), dia(61)],
      [dia(15), dia(50)], [dia(35), dia(100)], [dia(-60), dia(1)], [dia(200), dia(230)],
    ];
    const convidadosLista = [1, 15, 20, 25, 35, 50, 70, 90, 150, 500];
    let comparacoes = 0, comDatas = 0, semDatas = 0, totalDatas = 0;
    const visto = new Set<string>();
    for (const [inicio, fim] of intervalos) {
      for (const convidados of convidadosLista) {
        for (const kidmais of [false, true]) {
          tx.ultimas = undefined;
          await ofertasDoIntervalo(tx, E, kidmais, inicio, fim, convidados);
          const nova = tx.ultimas as Linha[] | undefined; // preenchido pela chamada acima (o TS não vê a atribuição no callback)
          assert.ok(nova, "a consulta nova deve ter rodado");
          const antiga = (await cliente.query<Linha>(SQL_ANTIGO, [E, inicio, fim, kidmais ? PACOTES_CONTRATAVEIS_V1.map((p) => p.codigo) : null, convidados])).rows;
          assert.deepEqual(nova.map((l) => `${l.pacote}|${l.vigencia_inicio}`), antiga.map((l) => `${l.pacote}|${l.vigencia_inicio}`), `ordem ${inicio}..${fim} n=${convidados} dona=${kidmais}`);
          assert.deepEqual(canonico(nova), canonico(antiga), `linhas ${inicio}..${fim} n=${convidados} dona=${kidmais}`);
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
    console.log(`oferta-intervalo diferencial: ${comparacoes} comparações, ${comDatas} linhas com datas, ${semDatas} sem, ${totalDatas} datas`);
  } finally {
    await encerrarDescartavel(cliente);
  }
});
