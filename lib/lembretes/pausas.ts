import { z } from "zod";
import type { DbExecutor } from "../db/contracts";
import { exigirAcessoComercial } from "../assinatura/paywall.ts";
import { registrarAuditoria } from "../clientes/repositories/auditoria.repository.ts";
import { PacoteAdminError } from "../comercial/pacotes-admin.ts";
import { exigirLeituraFinanceira } from "../financeiro/leitura.ts";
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
const chave = z.string().min(1).max(120);
export const pedidoLembrete = z.discriminatedUnion("acao", [
  z.strictObject({ acao: z.literal("pausar"), chave, alcance: z.enum(["MENSAGEM", "FAMILIA"]) }),
  z.strictObject({ acao: z.literal("voltar"), chave }),
  z.strictObject({ acao: z.literal("liberar"), parcelaId: z.uuid(),
    fatos: z.array(z.strictObject({ origem: z.enum(["CONFERENCIA", "COBRANCA"]), id: z.uuid() })).min(1).max(50) }),
]);
export type PedidoLembrete = z.infer<typeof pedidoLembrete>;
export type ContextoLembrete = { requestId: string; ip: string | null; userAgent: string | null };

const mudou = () => new PacoteAdminError("LEMBRETE_MUDOU", "A lista mudou. Confira e tente de novo.", 409);

/** Cada parcela ou festa da mensagem: a pausa é por parcela, para valer mesmo que o grupo mude. */
function alvos(l: LembreteDaTela) {
  return l.festa ? [{ parcelaId: null, festaId: l.festa.festaId, referencia: l.festa.data }]
    : l.parcelas.map((p) => ({ parcelaId: p.parcelaId, festaId: null, referencia: l.vencimento! }));
}

export async function decidirLembrete(sessao: SessaoParaTenant, empresaSolicitada: string | null, pedido: PedidoLembrete, ctx: ContextoLembrete, agora = new Date()): Promise<ListaLembretes> {
  return withTenantTransaction(sessao, empresaSolicitada, async (tx, tenant) => {
    exigirLeituraFinanceira(tenant);
    // A empresa provada aqui é a que grava: o paywall da guarda pode ter conferido outra (sessão sem empresa escolhida).
    await exigirAcessoComercial(tx, { usuario_id: tenant.usuarioId, empresa_ativa_id: tenant.empresaComprovada }, "POST", "/api/admin/lembretes/decisoes");
    if (!await lembretesComPausas(tx)) throw new PacoteAdminError("LEMBRETES_INDISPONIVEL", "Pausar lembretes ainda não está disponível.", 503);
    const empresa = tenant.empresaComprovada, usuario = tenant.usuarioId;
    const lista = await listarLembretes(tx, empresa, agora);
    if (pedido.acao === "liberar") await liberar(tx, empresa, usuario, lista, pedido, ctx);
    else if (pedido.acao === "pausar") await pausar(tx, empresa, usuario, lista, pedido, ctx);
    else await voltar(tx, empresa, usuario, lista, pedido.chave, ctx);
    return listarLembretes(tx, empresa, agora);
  });
}

function auditar(tx: DbExecutor, usuario: string, ctx: ContextoLembrete, acao: string, l: LembreteDaTela, dados: Record<string, unknown>) {
  return registrarAuditoria({ atorTipo: "USUARIO", usuarioId: usuario, clienteId: l.clienteId, acao, entidadeTipo: "CLIENTE", entidadeId: l.clienteId,
    dadosDepois: dados, origem: "LEMBRETES", ...ctx }, tx);
}

async function pausar(tx: DbExecutor, empresa: string, usuario: string, lista: ListaLembretes, pedido: Extract<PedidoLembrete, { acao: "pausar" }>, ctx: ContextoLembrete) {
  const l = lista.livres.find((x) => x.chave === pedido.chave);
  if (!l) {
    // Repetir o mesmo clique (resposta perdida) não é erro: já está como a pessoa pediu.
    const feita = pedido.alcance === "FAMILIA" ? "PAUSADO_FAMILIA" : "PAUSADO_MENSAGEM";
    if (lista.impedidas.some((x) => x.chave === pedido.chave && x.motivo === feita)) return;
    throw mudou();
  }
  if (pedido.alcance === "FAMILIA") {
    await tx.query("INSERT INTO lembrete_pausas (empresa_id, cliente_id, alcance, criada_por) VALUES ($1::uuid, $2::uuid, 'FAMILIA', $3::uuid)", [empresa, l.clienteId, usuario]);
  } else {
    for (const a of alvos(l)) {
      await tx.query(`INSERT INTO lembrete_pausas (empresa_id, cliente_id, alcance, tipo, parcela_id, festa_id, referencia, criada_por)
        VALUES ($1::uuid, $2::uuid, 'MENSAGEM', $3, $4::uuid, $5::uuid, $6::date, $7::uuid)`, [empresa, l.clienteId, l.tipo, a.parcelaId, a.festaId, a.referencia, usuario]);
    }
  }
  await auditar(tx, usuario, ctx, "LEMBRETE_PAUSADO", l, { alcance: pedido.alcance, ...(pedido.alcance === "MENSAGEM" ? { mensagem: l.chave } : {}) });
}

async function voltar(tx: DbExecutor, empresa: string, usuario: string, lista: ListaLembretes, chaveDaLinha: string, ctx: ContextoLembrete) {
  const l = lista.impedidas.find((x) => x.chave === chaveDaLinha && ehPausa(x.motivo));
  if (!l) {
    if (lista.livres.some((x) => x.chave === chaveDaLinha)) return;
    throw mudou();
  }
  const familia = l.motivo === "PAUSADO_FAMILIA";
  if (familia) {
    await tx.query(`UPDATE lembrete_pausas SET desfeita_em = clock_timestamp(), desfeita_por = $3::uuid
      WHERE empresa_id = $1::uuid AND cliente_id = $2::uuid AND alcance = 'FAMILIA' AND desfeita_em IS NULL`, [empresa, l.clienteId, usuario]);
  } else {
    for (const a of alvos(l)) {
      await tx.query(`UPDATE lembrete_pausas SET desfeita_em = clock_timestamp(), desfeita_por = $6::uuid
        WHERE empresa_id = $1::uuid AND tipo = $2 AND parcela_id IS NOT DISTINCT FROM $3::uuid AND festa_id IS NOT DISTINCT FROM $4::uuid AND referencia = $5::date
          AND desfeita_em IS NULL`, [empresa, l.tipo, a.parcelaId, a.festaId, a.referencia, usuario]);
    }
  }
  await auditar(tx, usuario, ctx, "LEMBRETE_VOLTOU", l, { alcance: familia ? "FAMILIA" : "MENSAGEM", ...(familia ? {} : { mensagem: l.chave }) });
}

async function liberar(tx: DbExecutor, empresa: string, usuario: string, lista: ListaLembretes, pedido: Extract<PedidoLembrete, { acao: "liberar" }>, ctx: ContextoLembrete) {
  const l = lista.impedidas.find((x) => x.liberar?.parcelaId === pedido.parcelaId);
  // Só os fatos que a pessoa viu: se entrou outro Pix desde então, ela precisa conferir de novo.
  const ids = (fatos: ReadonlyArray<{ origem: string; id: string }>) => fatos.map((f) => `${f.origem}:${f.id}`).sort().join();
  if (!l?.liberar || ids(l.liberar.fatos) !== ids(pedido.fatos)) {
    if (!l && await todosLiberados(tx, empresa, pedido)) return;
    throw mudou();
  }
  for (const f of l.liberar.fatos) {
    await tx.query(`INSERT INTO lembrete_liberacoes (empresa_id, parcela_id, ${f.origem === "CONFERENCIA" ? "conferencia_id" : "cobranca_id"}, liberada_por)
      VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid)`, [empresa, pedido.parcelaId, f.id, usuario]);
  }
  await auditar(tx, usuario, ctx, "LEMBRETE_LIBERADO", l, { parcelaId: pedido.parcelaId, motivo: l.motivo, fatos: l.liberar.fatos });
}

async function todosLiberados(tx: DbExecutor, empresa: string, pedido: Extract<PedidoLembrete, { acao: "liberar" }>) {
  const ids = [...new Set(pedido.fatos.map((f) => f.id))];
  const r = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM lembrete_liberacoes
    WHERE empresa_id = $1::uuid AND parcela_id = $2::uuid AND coalesce(conferencia_id, cobranca_id) = ANY ($3::uuid[])`, [empresa, pedido.parcelaId, ids]);
  return Number(r.rows[0].n) === ids.length;
}
