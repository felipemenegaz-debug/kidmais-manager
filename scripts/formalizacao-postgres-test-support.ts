import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import {
  ambienteAssinatura, assinarComoCliente, carregar, catalogoNativo, cenario, congelarEAssinarKidmais, cpfValido, decisoes, dia, executor, id, importacao, integrar, poolNaTransacao, validarAgora,
  type Servico,
} from "./integracao-importados-test-support.ts";
import { travarConfiguracaoAgenda } from "../lib/agenda/trava-configuracao.ts";

/**
 * Contratos reais para as suítes das migrations da formalização (163 e 165), só no PostgreSQL DESCARTÁVEL: assinatura digital, em papel e
 * conferência histórica pelos serviços, mais cópias e estados escritos direto. `a` é a conexão da suíte, aberta no `before` dela.
 */
const MODELO = {
  titulo: "Contrato", contratada: { nome: "Buffet Teste Ltda", documento: "12.345.678/0001-90", endereco: "Rua Teste, 2", representante: "Pessoa Teste" },
  preambulo: [], observacoes: [], cidadeAssinatura: "Cidade Teste",
  clausulas: [{ titulo: "Objeto", texto: "Festa em {{festa.data}} das {{festa.inicio}} às {{festa.fim}} ({{festa.pacote}}), {{festa.convidados}} convidados, {{valor.total}}, {{pagamento.condicao}}. {{contratante.tipo_documento}} {{contratante.documento}}." }],
};
type Operar = Parameters<typeof congelarEAssinarKidmais>[1];
export type Festa = { empresa: string; fechamento: string; contrato: string; versao: string };

export const SITUACOES = [null, "RASCUNHO", "AGUARDANDO_APROVACAO", "APROVADO", "AGUARDANDO_CONTRATO", "CONTRATO_ASSINADO", "AGUARDANDO_PAGAMENTO", "CONFIRMADO", "CANCELADO", "RECUSADO", "EXPIRADO"];
export const DO_CONTRATO = [null, "ASSINADO", "AGUARDANDO_ASSINATURA", "CANCELADO"];

export function dominioFormalizacao(a: () => Client) {
  async function emTx(corpo: () => Promise<void>) {
    await a().query("BEGIN");
    const restaurarPool = poolNaTransacao(a());
    const restaurarAmbiente = ambienteAssinatura();
    try { await corpo(); } finally { await a().query("ROLLBACK"); restaurarAmbiente(); restaurarPool(); }
  }

  /** Contrato nativo gerado, assinado pelo buffet e liberado ao cliente, pelos serviços; a assinatura do cliente fica para quem chama. */
  async function aguardandoCliente() {
    const c = await cenario(a(), 0);
    const nativo = await catalogoNativo(a(), c);
    await a().query(`INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por) VALUES ($1::uuid, 1, $2::jsonb, $3, $4::uuid)`,
      [c.empresa, JSON.stringify(MODELO), "a".repeat(64), c.usuario]);
    const cpf = cpfValido();
    const cliente = await id(a(), `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
       VALUES ('Cliente 163 Sintético', $1, $2::uuid, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`, [cpf, c.empresa, `${randomUUID()}@example.invalid`]);
    const aniversariante = await id(a(), `INSERT INTO aniversariantes (cliente_id, nome) VALUES ($1::uuid, 'Aniversariante') RETURNING id`, [cliente]);
    await travarConfiguracaoAgenda(executor(a()), c.empresa, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });
    const fechamento = await id(a(), `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
          categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, aniversariante_id, status)
        SELECT $1::date, '10:00', '22:00', $2::uuid, $3::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 30, 30, 100, 100, 100, 'ATENDIMENTO_KIDMAIS', $5::uuid, $6::uuid, 'AGUARDANDO_CONTRATO'
          FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $4::uuid LIMIT 1 RETURNING fechamentos.id`, [dia(130), nativo.turno, c.empresa, c.pacote, cliente, aniversariante]);
    const contratos = carregar<typeof import("../lib/contratos/services/contrato.service.ts")>("lib/contratos/services/contrato.service.ts");
    const gerado = await contratos.gerarContrato({ fechamentoId: fechamento } as never, { usuarioId: c.usuario, origem: "SISTEMA", executor: executor(a()) } as never) as { contrato: { id: string }; versao: { id: string } };
    const adm = carregar<typeof import("../lib/contratos/services/administrativo.service.ts")>("lib/contratos/services/administrativo.service.ts");
    await congelarEAssinarKidmais(a(), adm.operarContrato as unknown as Operar, gerado.versao.id, c.empresa, c.token, nativo.tokenRepresentante);
    await validarAgora(a()); // o COMMIT de cada serviço
    return { cpf, tokenGestao: nativo.tokenRepresentante, festa: { empresa: c.empresa, fechamento, contrato: gerado.contrato.id, versao: gerado.versao.id } satisfies Festa };
  }
  async function digital() {
    const x = await aguardandoCliente();
    await assinarComoCliente(x.festa.contrato, x.cpf);
    return x.festa;
  }
  async function papel() {
    const x = await aguardandoCliente();
    const servico = carregar<typeof import("../lib/contratos/services/assinatura-papel-cliente.service.ts")>("lib/contratos/services/assinatura-papel-cliente.service.ts");
    const hoje = (await a().query<{ d: string }>("SELECT (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date::text AS d")).rows[0].d;
    await servico.registrarAssinaturaPapelCliente(x.festa.versao, { chaveIdempotencia: randomUUID(), dataDeclarada: hoje }, null, x.tokenGestao, { requestId: randomUUID(), ip: null, userAgent: "pg-163" }, x.festa.empresa);
    return x.festa;
  }
  async function conferencia() {
    const antes = process.env.CONTRACT_IMPORT_INTEGRATION_ENABLED;
    process.env.CONTRACT_IMPORT_INTEGRATION_ENABLED = "true";
    try {
      const s = carregar<Servico>("lib/contratos/integracao-importados/servico.ts");
      const { coreNativo } = carregar<typeof import("../lib/contratos/integracao-importados/composicao.ts")>("lib/contratos/integracao-importados/composicao.ts");
      const c = await cenario(a());
      const ev = { data: dia(45), inicio: "14:00", fim: "18:00" };
      const r = await integrar(s, coreNativo, a(), c, (await importacao(a(), c, ev)).id, decisoes(c, ev, { situacao: "NAO_CONFERIDO" }));
      const linha = (await a().query(`SELECT c.fechamento_id::text AS fechamento, cf.versao_vigente_id::text AS versao FROM contratos c JOIN contrato_fluxos cf ON cf.contrato_id = c.id WHERE c.id = $1::uuid`, [r.contratoId])).rows[0];
      return { empresa: c.empresa, contrato: r.contratoId, ...linha } as Festa;
    } finally { if (antes === undefined) delete process.env.CONTRACT_IMPORT_INTEGRATION_ENABLED; else process.env.CONTRACT_IMPORT_INTEGRATION_ENABLED = antes; }
  }
  /** Estado escrito direto, sem gatilhos: combinações que os serviços não produzem, mas que a função tem de responder igual. */
  async function direto(corpo: () => Promise<unknown>) {
    await a().query("SET LOCAL session_replication_role = replica");
    await corpo();
    await a().query("SET LOCAL session_replication_role = origin");
  }
  /** Cópias de uma festa; com contrato, cada uma leva o dela (mesma situação) e o fluxo com a versão vigente da original. */
  async function copiar(f: Festa, n: number, comContrato: boolean) {
    const ids: string[] = [];
    await direto(async () => {
      for (let i = 0; i < n; i++) {
        const fechamento = randomUUID(), contrato = randomUUID();
        await a().query(`INSERT INTO fechamentos SELECT (jsonb_populate_record(f, jsonb_build_object('id', $2::text))).* FROM fechamentos f WHERE f.id = $1::uuid`, [f.fechamento, fechamento]);
        if (comContrato) {
          await a().query(`INSERT INTO contratos SELECT (jsonb_populate_record(c, jsonb_build_object('id', $2::text, 'fechamento_id', $3::text))).* FROM contratos c WHERE c.id = $1::uuid`, [f.contrato, contrato, fechamento]);
          await a().query(`INSERT INTO contrato_fluxos SELECT (jsonb_populate_record(cf, jsonb_build_object('contrato_id', $2::text))).* FROM contrato_fluxos cf WHERE cf.contrato_id = $1::uuid`, [f.contrato, contrato]);
        }
        ids.push(fechamento);
      }
    });
    return ids;
  }
  /** Estatística das tabelas, como o autovacuum mantém em production: é com ela que o planejador troca a pergunta de uma festa pela lista de todos os contratos (hashed SubPlan). */
  const analisar = async () => { for (const tabela of ["fechamentos", "contratos", "contrato_fluxos"]) await a().query(`ANALYZE ${tabela}`); };
  const ocupa = async (fid: string | null) => (await a().query<{ o: boolean | null }>("SELECT kidmais019_ocupa($1::uuid) AS o", [fid])).rows[0].o;
  /** Ocupação de todas as festas e kidmais133_ocupacoes_escopo por empresa, em cada situação de fechamento × contrato das festas dadas; `extra` é fotografado em cada uma delas. */
  const fotografarOcupacao = async (todas: string[], empresas: Array<string | null>, extra?: () => Promise<unknown>) => {
    const r: Record<string, unknown> = { nula: await ocupa(null), inexistente: await ocupa("00000000-0000-4000-8000-000000000163") };
    for (const s of SITUACOES) for (const k of DO_CONTRATO) {
      await a().query("SAVEPOINT caso");
      await direto(async () => {
        if (s) await a().query("UPDATE fechamentos SET status = $2, valor_negociado = 100, valor_aprovado = 100 WHERE id = ANY($1::uuid[])", [todas, s]);
        if (k) await a().query("UPDATE contratos SET status = $2::text, cancelado_em = CASE WHEN $2::text = 'CANCELADO' THEN now() END, assinado_em = CASE WHEN $2::text = 'ASSINADO' THEN now() ELSE assinado_em END WHERE fechamento_id = ANY($1::uuid[])", [todas, k]);
      });
      const chave = `${s ?? "real"}/${k ?? "real"}`;
      r[`${chave} ocupa`] = (await a().query("SELECT f.id::text, kidmais019_ocupa(f.id) AS o FROM fechamentos f ORDER BY f.id")).rows.map((x) => ({ ...x }));
      for (const e of empresas) r[`${chave} escopo ${e}`] = (await a().query("SELECT to_jsonb(o)::text AS x FROM kidmais133_ocupacoes_escopo(current_date - 400, current_date + 400, $1::uuid, NULL) o ORDER BY 1", [e])).rows.map((x) => x.x);
      if (extra) r[`${chave} extra`] = await extra();
      await a().query("ROLLBACK TO SAVEPOINT caso");
    }
    return r;
  };

  return { emTx, aguardandoCliente, digital, papel, conferencia, direto, copiar, analisar, ocupa, fotografarOcupacao };
}
