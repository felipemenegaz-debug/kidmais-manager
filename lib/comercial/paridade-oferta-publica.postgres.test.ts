import { AvailabilityServiceError } from "../disponibilidade/services/errors.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import type { DbExecutor } from "../db/contracts.ts";
import { conectarDescartavel, encerrarDescartavel } from "./postgres-descartavel.ts";
import { calcularResumoComercial } from "./services/pricing.service.ts";
import { PricingServiceError } from "./services/errors.ts";
import { consultarDisponibilidadePeriodo, revalidarHorarioSelecionado } from "../disponibilidade/services/availability.service.ts";
import type { HorarioCandidatoPublico } from "../disponibilidade/services/models.ts";
import { aplicarOferta, ofertasDoIntervalo, vendaDosDias } from "./oferta-intervalo.ts";

test("cada período comercial corresponde a ao menos uma cotação aceita na amostra", async () => {
  const cliente = await conectarDescartavel();
  try {
    await cliente.query("BEGIN");
    const tx: DbExecutor = { async query<Row extends object>(sql: string, params?: readonly unknown[]) {
      const r = await cliente.query<Row>(sql, params ? [...params] : []);
      return { rows: r.rows, rowCount: r.rowCount };
    } };
    const codigo = "f1" + randomUUID().slice(0, 8);
    const empresaId = (await cliente.query("INSERT INTO empresas (codigo,nome,status) VALUES ($1,'Buffet da prova','PROVISIONAMENTO') RETURNING id", [codigo])).rows[0].id;
    const escopo = { empresaId, estabelecimentoId: null };
    const p = (await cliente.query("INSERT INTO pacotes (empresa_id,codigo,nome,ordem_exibicao,ativo,vigente,convidados_minimos,convidados_maximos) VALUES ($1,'POCKET','Festa',1,true,true,20,50) RETURNING id", [empresaId])).rows[0].id;
    const inicio = "2030-03-01", fim = "2030-03-03";
    await cliente.query(`INSERT INTO regras_disponibilidade_pacote (pacote_id,dia_semana,configuracao_agenda_id,estado,vigencia_inicio)
      SELECT $1, dia, c.id, 'DISPONIVEL', $2 FROM configuracao_agenda c CROSS JOIN generate_series(1,7) dia
       WHERE c.codigo IN ('TURNO_1','TURNO_2') AND c.ativo AND c.empresa_id IS NULL`, [p,inicio]);
    const tabela = (await cliente.query(`INSERT INTO tabelas_preco (empresa_id,codigo,nome,vigencia_inicio,vigencia_fim,ativa)
      VALUES ($1,'F1','Prova comercial',$2,$2,false) RETURNING id`, [empresaId,inicio])).rows[0].id;
    await cliente.query(`INSERT INTO precos_pacote (tabela_preco_id,pacote_id,convidados_min,convidados_max,tipo_calculo,valor,categoria_horario)
      VALUES ($1,$2,20,50,'FIXO',1500,'GERAL')`,[tabela,p]);
    const cobertura = (await cliente.query("INSERT INTO tabela_preco_escopos (tabela_preco_id,pacote_id,categoria_horario,cobertura_continua) VALUES ($1,$2,'GERAL',false) RETURNING id",[tabela,p])).rows[0].id;
    await cliente.query("INSERT INTO tabela_preco_escopo_faixas (escopo_id,convidados_min,convidados_max) VALUES ($1,20,50)",[cobertura]);
    await cliente.query("UPDATE tabelas_preco SET publicada_em = clock_timestamp() WHERE id=$1", [tabela]);
    let comparacoes = 0;
    for (const porSalao of [false,true]) {
      if (porSalao) {
        const usuario = (await cliente.query("INSERT INTO usuarios_administrativos (email,nome,senha_hash,papel,ativo) VALUES ($1,'Prova',$2,'ADMINISTRATIVO',true) RETURNING id", [codigo+"@example.test","scrypt$v=1$N=131072$r=8$p=1$"+"A".repeat(22)+"==$"+"B".repeat(86)+"=="])).rows[0].id;
        await cliente.query("INSERT INTO agenda_escopo_config (empresa_id,modo,capacidade_tipo,intervalo_minimo_minutos,configurado_por) VALUES ($1,'FIXO','POR_SALAO',0,$2)",[empresaId,usuario]);
        const pequeno = (await cliente.query("INSERT INTO agenda_saloes (empresa_id,nome,ordem,capacidade_convidados) VALUES ($1,'Pequeno',1,20) RETURNING id",[empresaId])).rows[0].id;
        await cliente.query("INSERT INTO agenda_saloes (empresa_id,nome,ordem,capacidade_convidados) VALUES ($1,'Grande',2,80)",[empresaId]);
        await cliente.query("INSERT INTO pacote_saloes (pacote_id,salao_id) VALUES ($1,$2)",[p,pequeno]);
      }
      let aceitos = 0, recusados = 0;
      for (const convidados of [15,30,51]) {
        const saloesLivres = new Map<HorarioCandidatoPublico,string[]>();
        const dias = await consultarDisponibilidadePeriodo(inicio,fim,tx,undefined,escopo,{ convidados, saloesLivres });
        const ofertas = await ofertasDoIntervalo(tx,empresaId,false,inicio,fim,convidados,saloesLivres.size > 0);
        for (const dia of dias) {
          const calendario = aplicarOferta(dia,ofertas,false,convidados,saloesLivres);
          for (const periodo of calendario.periodos) {
            let aceita = false;
            for (const h of periodo.horarios) {
              try {
                await revalidarHorarioSelecionado({ data:dia.data,configuracaoId:periodo.configuracaoId,pacoteCodigo:"POCKET",convidados,...h },tx,escopo);
                const resumo = await calcularResumoComercial({data:dia.data,configuracaoAgendaId:periodo.configuracaoId,pacoteId:p,empresaEsperada:empresaId,convidados,adicionais:[]},tx);
                assert.equal(resumo.pacote.convidadosFaturados, Math.max(convidados,20));
                aceita = true;
                break;
              } catch (erro) {
                if (erro instanceof AvailabilityServiceError && ["SEM_SALAO_PARA_CONVIDADOS","HORARIO_NAO_DISPONIVEL"].includes(erro.code)) continue;
                if (!(erro instanceof PricingServiceError) || !["DADOS_INVALIDOS","TABELA_PRECO_NAO_CONFIGURADA","CATEGORIA_HORARIO_NAO_CONFIGURADA"].includes(erro.code)) throw erro;
              }
            }
            assert.equal(periodo.status === "DISPONIVEL", aceita, [dia.data,periodo.nome,convidados].join(" / "));
            comparacoes++;
            if (dia.data === inicio && convidados === 30) assert.equal(aceita, !porSalao);
            if (aceita) aceitos++; else recusados++;
          }
        }
      }
      assert.ok(aceitos && recusados, "a amostra deve exercer venda e recusa");
    }
    assert.equal(comparacoes,36);
  } finally {
    await encerrarDescartavel(cliente);
  }
});

/**
 * 28/12/2026: a venda usada no selo da Agenda do painel é a união do que o cliente vê com QUALQUER número de convidados.
 * Confere contra a leitura do cliente repetida de 1 a 120: salão com mínimo, salão combinado escondido do cliente, preço
 * que começa acima do mínimo do pacote e faixa com buraco.
 */
test("painel: a venda de cada dia é a união do que o cliente vê de 1 a 120 convidados", async () => {
  const cliente = await conectarDescartavel();
  try {
    await cliente.query("BEGIN");
    const tx: DbExecutor = { async query<Row extends object>(sql: string, params?: readonly unknown[]) {
      const r = await cliente.query<Row>(sql, params ? [...params] : []);
      return { rows: r.rows, rowCount: r.rowCount };
    } };
    const codigo = "vd" + randomUUID().slice(0, 8);
    const empresaId = (await cliente.query("INSERT INTO empresas (codigo,nome,status) VALUES ($1,'Buffet da venda','PROVISIONAMENTO') RETURNING id", [codigo])).rows[0].id;
    const escopo = { empresaId, estabelecimentoId: null };
    const inicio = "2030-03-01", fim = "2030-03-02";
    const tabela = (await cliente.query("INSERT INTO tabelas_preco (empresa_id,codigo,nome,vigencia_inicio,vigencia_fim,ativa) VALUES ($1,'VD','Venda',$2,$3,false) RETURNING id", [empresaId,inicio,fim])).rows[0].id;
    // [código, mínimo, máximo, faixas de preço]
    const pacotes: [string, number, number, [number, number][]][] = [["POCKET", 20, 100, [[20, 100]]], ["ALTO", 20, 100, [[30, 100]]], ["BURACO", 20, 100, [[20, 25], [40, 100]]]];
    const ids: Record<string, string> = {};
    for (const [n, [cod, minimo, maximo, faixas]] of pacotes.entries()) {
      const id = ids[cod] = (await cliente.query("INSERT INTO pacotes (empresa_id,codigo,nome,ordem_exibicao,ativo,vigente,convidados_minimos,convidados_maximos) VALUES ($1,$2::text,$2::text,$3,true,true,$4,$5) RETURNING id", [empresaId,cod,n + 1,minimo,maximo])).rows[0].id;
      await cliente.query(`INSERT INTO regras_disponibilidade_pacote (pacote_id,dia_semana,configuracao_agenda_id,estado,vigencia_inicio)
        SELECT $1, dia, c.id, 'DISPONIVEL', $2 FROM configuracao_agenda c CROSS JOIN generate_series(1,7) dia
         WHERE c.codigo IN ('TURNO_1','TURNO_2') AND c.ativo AND c.empresa_id IS NULL`, [id,inicio]);
      const cobertura = (await cliente.query("INSERT INTO tabela_preco_escopos (tabela_preco_id,pacote_id,categoria_horario,cobertura_continua) VALUES ($1,$2,'GERAL',false) RETURNING id",[tabela,id])).rows[0].id;
      for (const [de, ate] of faixas) {
        await cliente.query("INSERT INTO precos_pacote (tabela_preco_id,pacote_id,convidados_min,convidados_max,tipo_calculo,valor,categoria_horario) VALUES ($1,$2,$3,$4,'FIXO',1500,'GERAL')",[tabela,id,de,ate]);
        await cliente.query("INSERT INTO tabela_preco_escopo_faixas (escopo_id,convidados_min,convidados_max) VALUES ($1,$2,$3)",[cobertura,de,ate]);
      }
    }
    await cliente.query("UPDATE tabelas_preco SET publicada_em = clock_timestamp() WHERE id=$1", [tabela]);
    const conferir = async (caso: string, esperados: string[]) => {
      const saloes = { combinados: false, livres: new Map(), minimos: new Set<number>() };
      const dias = await consultarDisponibilidadePeriodo(inicio,fim,tx,undefined,escopo,{ incluirCombinados: true, saloesPorConvidados: saloes });
      const painel = await vendaDosDias(tx,empresaId,false,dias,saloes);
      const vistos = new Map<string, Set<string>>();
      for (let n = 1; n <= 120; n++) {
        const saloesLivres = new Map<HorarioCandidatoPublico,string[]>();
        const lidos = await consultarDisponibilidadePeriodo(inicio,fim,tx,undefined,escopo,{ convidados: n, saloesLivres });
        const ofertas = await ofertasDoIntervalo(tx,empresaId,false,inicio,fim,n,saloesLivres.size > 0);
        for (const dia of lidos) for (const p of aplicarOferta(dia,ofertas,false,n,saloesLivres).periodos) for (const h of p.horarios) {
          const chave = [dia.data,p.configuracaoId,h.ajusteMinutos].join("/");
          const conjunto = vistos.get(chave) ?? new Set<string>();
          if (h.status === "DISPONIVEL") for (const c of h.pacotesVendaveis ?? []) conjunto.add(c);
          vistos.set(chave, conjunto);
        }
      }
      let conferidos = 0;
      for (const [d, dia] of dias.entries()) for (const [i, p] of dia.periodos.entries()) for (const [k, h] of p.horarios.entries()) {
        const venda = painel[d]!.periodos[i]!.horarios[k]!;
        const doCliente = [...vistos.get([dia.data,p.configuracaoId,h.ajusteMinutos].join("/"))!].sort();
        assert.deepEqual([...venda.pacotesVendaveis!].sort(), doCliente, caso);
        assert.deepEqual(doCliente, esperados, caso + ": amostra");
        assert.equal(venda.status === "DISPONIVEL", doCliente.length > 0, caso);
        conferidos++;
      }
      assert.ok(conferidos > 0);
    };
    await conferir("sem salão", ["ALTO", "BURACO", "POCKET"]);
    const usuario = (await cliente.query("INSERT INTO usuarios_administrativos (email,nome,senha_hash,papel,ativo) VALUES ($1,'Prova',$2,'ADMINISTRATIVO',true) RETURNING id", [codigo+"@example.test","scrypt$v=1$N=131072$r=8$p=1$"+"A".repeat(22)+"==$"+"B".repeat(86)+"=="])).rows[0].id;
    await cliente.query("INSERT INTO agenda_escopo_config (empresa_id,modo,capacidade_tipo,intervalo_minimo_minutos,configurado_por) VALUES ($1,'FIXO','POR_SALAO',0,$2)",[empresaId,usuario]);
    const colunas = (await cliente.query("SELECT column_name AS c FROM information_schema.columns WHERE table_schema='public' AND table_name='agenda_saloes'")).rows.map((r) => r.c as string);
    const salao = async (nome: string, ordem: number, capacidade: number) => (await cliente.query("INSERT INTO agenda_saloes (empresa_id,nome,ordem,capacidade_convidados) VALUES ($1,$2,$3,$4) RETURNING id",[empresaId,nome,ordem,capacidade])).rows[0].id as string;
    const a = await salao("Pequeno", 1, 28), b = await salao("Grande", 2, 100);
    await cliente.query("INSERT INTO pacote_saloes (pacote_id,salao_id) VALUES ($1,$2),($3,$2)",[ids.ALTO,a,ids.BURACO]);
    // ALTO só tem preço a partir de 30 e só pode no salão de até 28: nunca vende.
    await conferir("preço e salão sem número em comum", ["BURACO", "POCKET"]);
    if (colunas.includes("convidados_minimo")) {
      await cliente.query("UPDATE agenda_saloes SET convidados_minimo = 30 WHERE id = $1", [b]);
      await cliente.query("UPDATE agenda_saloes SET ativo = false WHERE id = $1", [a]);
      await cliente.query("DELETE FROM pacote_saloes WHERE salao_id = $1", [a]);
      await conferir("único salão com mínimo de 30", ["ALTO", "BURACO", "POCKET"]);
    }
    if (colunas.includes("combinado")) {
      await cliente.query("UPDATE agenda_saloes SET ativo = true WHERE id = $1", [a]);
      const ab = (await cliente.query("INSERT INTO agenda_saloes (empresa_id,nome,ordem,capacidade_convidados,combinado,membros) VALUES ($1,'Os dois',3,120,true,$2::uuid[]) RETURNING id",[empresaId,[a,b].sort()])).rows[0].id;
      await cliente.query("INSERT INTO pacote_saloes (pacote_id,salao_id) VALUES ($1,$2)",[ids.POCKET,ab]);
      await conferir("pacote só do combinado, escondido do cliente", ["ALTO", "BURACO"]);
    }
    console.log("colunas de salão cobertas:", colunas.filter((c) => ["convidados_minimo","combinado"].includes(c)).join(", ") || "nenhuma");
  } finally {
    await encerrarDescartavel(cliente);
  }
});
