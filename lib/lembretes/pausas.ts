import { z } from "zod";
import type { DbExecutor } from "../db/contracts";
import { exigirAcessoComercial } from "../assinatura/paywall.ts";
import { registrarAuditoria } from "../clientes/repositories/auditoria.repository.ts";
import { PacoteAdminError } from "../comercial/pacotes-admin.ts";
import { exigirLeituraFinanceira } from "../financeiro/leitura.ts";
import { chaveDoFato } from "../pagamentos/pix/parcela/bloqueio.ts";
import { withTenantTransaction, type SessaoParaTenant } from "../saas/provar-tenant.ts";
import { lembretesComPausas } from "./decisoes.ts";
import { ehPausa } from "./regras.ts";
import { listarLembretes, type LembreteDaTela, type ListaLembretes } from "./servico.ts";

/**
 * Lembretes, fatia 1b: o que a equipe decide sobre a lista. "Não enviar" (uma mensagem ou a família), "Voltar para a lista" e a
 * liberação de uma parcela presa por um Pix que a pessoa conferiu e não foi pago. Nada é enviado, e nenhuma ação grava dinheiro
 * nem mexe na cobrança do Asaas.
 *
 * A lista é refeita na própria transação e a ação só vale para o que está nela agora: tela velha recebe 409 e se atualiza. A
 * empresa fica travada (withTenantTransaction), então duas pessoas da mesma empresa não decidem ao mesmo tempo.
 */
// `operacao`: criada quando a janela abre e guardada como id da pausa. Repetir o mesmo pedido nunca pausa de novo, nem depois que
// alguém voltou a mensagem para a lista.
// Sem teto nas listas: o pedido repete o que a tela recebeu, qualquer que seja a quantidade.
const varios = <T extends z.ZodType>(item: T) => z.array(item).min(1);
export const pedidoLembrete = z.union([
  z.strictObject({ acao: z.literal("pausar"), operacao: z.uuid(), alcance: z.literal("MENSAGEM"), chaves: varios(z.string().min(1).max(120)) }),
  z.strictObject({ acao: z.literal("pausar"), operacao: z.uuid(), alcance: z.literal("FAMILIA"), clienteId: z.uuid() }),
  z.strictObject({ acao: z.literal("voltar"), pausas: varios(z.uuid()) }),
  z.strictObject({ acao: z.literal("liberar"), parcelaId: z.uuid(), fatos: varios(z.strictObject({ origem: z.enum(["CONFERENCIA", "COBRANCA"]), id: z.uuid() })) }),
]);
export type PedidoLembrete = z.infer<typeof pedidoLembrete>;
export type ContextoLembrete = { requestId: string; ip: string | null; userAgent: string | null };

const mudou = () => new PacoteAdminError("LEMBRETE_MUDOU", "A lista mudou. Confira e tente de novo.", 409);

/** Cada parcela ou festa da mensagem: a pausa é por parcela, para valer mesmo que o grupo mude. */
function alvos(l: LembreteDaTela) {
  return l.festa ? [{ parcelaId: null, festaId: l.festa.festaId, referencia: l.festa.data }]
    : l.parcelas.map((p) => ({ parcelaId: p.parcelaId, festaId: null, referencia: l.vencimento! }));
}

export async function decidirLembrete(sessao: SessaoParaTenant, empresaSolicitada: string | null, pedido: PedidoLembrete, ctx: ContextoLembrete, relogio = () => new Date()): Promise<ListaLembretes> {
  return withTenantTransaction(sessao, empresaSolicitada, async (tx, tenant) => {
    exigirLeituraFinanceira(tenant);
    // A empresa provada aqui é a que grava: o paywall da guarda pode ter conferido outra (sessão sem empresa escolhida).
    await exigirAcessoComercial(tx, { usuario_id: tenant.usuarioId, empresa_ativa_id: tenant.empresaComprovada }, "POST", "/api/admin/lembretes/decisoes");
    if (!await lembretesComPausas(tx)) throw new PacoteAdminError("LEMBRETES_INDISPONIVEL", "Pausar lembretes ainda não está disponível.", 503);
    const empresa = tenant.empresaComprovada, usuario = tenant.usuarioId;
    // Só agora, com a empresa travada: quem esperou a vez e passou das 18h decide pela lista de amanhã.
    const agora = relogio();
    const lista = await listarLembretes(tx, empresa, agora);
    if (pedido.acao === "liberar") await liberar(tx, empresa, usuario, lista, pedido, ctx);
    else if (pedido.acao === "pausar") await pausar(tx, empresa, usuario, lista, pedido, ctx);
    else await voltar(tx, empresa, usuario, lista, pedido.pausas, ctx);
    return listarLembretes(tx, empresa, agora);
  });
}

function auditar(tx: DbExecutor, usuario: string, ctx: ContextoLembrete, acao: string, l: LembreteDaTela, dados: Record<string, unknown>) {
  return registrarAuditoria({ atorTipo: "USUARIO", usuarioId: usuario, clienteId: l.clienteId, acao, entidadeTipo: "CLIENTE", entidadeId: l.clienteId,
    dadosDepois: dados, origem: "LEMBRETES", ...ctx }, tx);
}

const iguais = (a: readonly string[], b: readonly string[]) => [...a].sort().join() === [...b].sort().join();

async function pausar(tx: DbExecutor, empresa: string, usuario: string, lista: ListaLembretes, pedido: Extract<PedidoLembrete, { acao: "pausar" }>, ctx: ContextoLembrete) {
  // O pedido repetido é reconhecido pelo id da operação e pelo conjunto inteiro que ela pausou (as linhas de uma pausa têm a mesma hora).
  const ja = (await tx.query<{ mesma: boolean; alvos: string[] }>(`SELECT o.empresa_id = $2::uuid AND o.alcance = $3 AS mesma, ARRAY(
      SELECT CASE WHEN g.alcance = 'FAMILIA' THEN g.cliente_id::text ELSE g.tipo || ':' || coalesce(g.parcela_id, g.festa_id)::text || ':' || to_char(g.referencia, 'YYYY-MM-DD') END
        FROM lembrete_pausas g WHERE g.empresa_id = o.empresa_id AND g.cliente_id = o.cliente_id AND g.alcance = o.alcance AND g.criada_em = o.criada_em) AS alvos
    FROM lembrete_pausas o WHERE o.id = $1::uuid`, [pedido.operacao, empresa, pedido.alcance])).rows[0];
  if (ja) { if (ja.mesma && iguais(ja.alvos, pedido.alcance === "FAMILIA" ? [pedido.clienteId] : pedido.chaves)) return; throw mudou(); }
  // A mensagem precisa juntar as mesmas parcelas que a pessoa viu: uma parcela nova no grupo pede outra decisão. Se outra pessoa já
  // pausou, também recebe 409 e a lista nova: um sucesso sem registro deixaria este pedido, repetido depois, pausar de novo.
  const l = lista.livres.find((x) => (pedido.alcance === "FAMILIA" ? x.clienteId === pedido.clienteId : iguais(x.chaves, pedido.chaves)));
  if (!l) throw mudou();
  if (pedido.alcance === "FAMILIA") {
    await tx.query("INSERT INTO lembrete_pausas (id, empresa_id, cliente_id, alcance, criada_por) VALUES ($4::uuid, $1::uuid, $2::uuid, 'FAMILIA', $3::uuid)", [empresa, l.clienteId, usuario, pedido.operacao]);
  } else {
    // Uma pausa por parcela, num comando só e com a mesma hora; a primeira leva o id da operação.
    const a = alvos(l);
    await tx.query(`INSERT INTO lembrete_pausas (id, empresa_id, cliente_id, alcance, tipo, parcela_id, festa_id, referencia, criada_por, criada_em)
      SELECT CASE WHEN a.n = 1 THEN $8::uuid ELSE gen_random_uuid() END, $1::uuid, $2::uuid, 'MENSAGEM', $3, a.parcela, a.festa, a.referencia, $7::uuid, statement_timestamp()
        FROM unnest($4::uuid[], $5::uuid[], $6::date[]) WITH ORDINALITY AS a (parcela, festa, referencia, n)`,
      [empresa, l.clienteId, l.tipo, a.map((x) => x.parcelaId), a.map((x) => x.festaId), a.map((x) => x.referencia), usuario, pedido.operacao]);
  }
  await auditar(tx, usuario, ctx, "LEMBRETE_PAUSADO", l, { alcance: pedido.alcance, ...(pedido.alcance === "MENSAGEM" ? { mensagens: l.chaves } : {}) });
}

/** Desfaz só as pausas que a linha mostrava, pelo id: repetir o pedido, ou clicar numa tela velha, nunca alcança outra pausa. */
async function voltar(tx: DbExecutor, empresa: string, usuario: string, lista: ListaLembretes, pedidas: string[], ctx: ContextoLembrete) {
  const l = lista.impedidas.find((x) => ehPausa(x.motivo) && iguais(x.pausas, pedidas));
  if (!l) {
    const ids = [...new Set(pedidas)];
    const r = await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM lembrete_pausas WHERE empresa_id = $1::uuid AND id = ANY ($2::uuid[]) AND desfeita_em IS NOT NULL", [empresa, ids]);
    if (Number(r.rows[0].n) === ids.length) return;
    throw mudou();
  }
  await tx.query("UPDATE lembrete_pausas SET desfeita_em = clock_timestamp(), desfeita_por = $3::uuid WHERE empresa_id = $1::uuid AND id = ANY ($2::uuid[]) AND desfeita_em IS NULL", [empresa, l.pausas, usuario]);
  await auditar(tx, usuario, ctx, "LEMBRETE_VOLTOU", l, l.motivo === "PAUSADO_FAMILIA" ? { alcance: "FAMILIA" } : { alcance: "MENSAGEM", mensagens: l.chaves });
}

async function liberar(tx: DbExecutor, empresa: string, usuario: string, lista: ListaLembretes, pedido: Extract<PedidoLembrete, { acao: "liberar" }>, ctx: ContextoLembrete) {
  const l = lista.impedidas.find((x) => x.liberar?.parcelaId === pedido.parcelaId);
  // Só os fatos que a pessoa viu: se entrou outro Pix desde então, ela precisa conferir de novo.
  if (!l?.liberar || !iguais(l.liberar.fatos.map(chaveDoFato), pedido.fatos.map(chaveDoFato))) {
    // Resposta perdida: tudo o que foi pedido já está liberado, mesmo que outro Pix tenha segurado a parcela depois.
    if (await todosLiberados(tx, empresa, pedido)) return;
    throw mudou();
  }
  for (const f of l.liberar.fatos) {
    await tx.query(`INSERT INTO lembrete_liberacoes (empresa_id, parcela_id, ${f.origem === "CONFERENCIA" ? "conferencia_id" : "cobranca_id"}, liberada_por)
      VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid)`, [empresa, pedido.parcelaId, f.id, usuario]);
  }
  await auditar(tx, usuario, ctx, "LEMBRETE_LIBERADO", l, { parcelaId: pedido.parcelaId, motivo: l.motivo, fatos: l.liberar.fatos });
}

async function todosLiberados(tx: DbExecutor, empresa: string, pedido: Extract<PedidoLembrete, { acao: "liberar" }>) {
  const r = await tx.query<{ conferencia_id: string | null; cobranca_id: string | null }>(
    "SELECT conferencia_id::text, cobranca_id::text FROM lembrete_liberacoes WHERE empresa_id = $1::uuid AND parcela_id = $2::uuid", [empresa, pedido.parcelaId]);
  const feitos = new Set(r.rows.map((x) => chaveDoFato(x.conferencia_id ? { origem: "CONFERENCIA", id: x.conferencia_id } : { origem: "COBRANCA", id: x.cobranca_id! })));
  return pedido.fatos.every((f) => feitos.has(chaveDoFato(f)));
}
