import type { DbExecutor } from "../db/contracts";
import { flagLigada } from "../config/ler.ts";
import { hojeBrasilia, somarDias } from "../financeiro/calculos.ts";
import { listarRecebiveis, type Recebivel } from "../financeiro/servico.ts";
import { saidasDoCliente } from "../guarda/saidas-contato.ts";
import { automacoesInstaladas, bloqueioWhatsappDoDestino, destinosDoCadastro, lerDescadastro } from "../marketing/automacoes/preferencias.ts";
import { pixAConfirmarPorParcela, pixSemDesfechoPorParcela, type PixSemDesfecho } from "../pagamentos/pix/parcela/bloqueio.ts";
import { modoPixDaEmpresa } from "../pagamentos/pix/parcela/conexao.ts";
import { DIAS_FESTA, DIAS_PARCELA_ANTES, HORIZONTE_DIAS, montarLista, type Familia, type FestaProxima, type Lembrete, type Motivo, type ParcelaAberta } from "./regras.ts";
import { textoDaMensagem } from "./textos.ts";

/**
 * Lembretes, fatia 1a: a lista dos próximos 30 dias. SÓ LEITURA: não envia, não grava e não chama a Meta nem o Asaas.
 * O saldo vem de listarRecebiveis (a mesma conta de Contas a receber), nunca de pagamento_parcelas.status, que pode estar
 * velho depois de uma renegociação. O Pix vem do que a rotina do Asaas já colocou no sistema.
 */
type Ambiente = Record<string, string | undefined>;
export function lembretesLigados(env: Ambiente = process.env) { return flagLigada("LEMBRETES_ENABLED", env); }

const HORA_LIMITE = 18;
/** Hoje em Brasília; das 18h em diante o dia não serve mais para mensagem e a lista começa amanhã. */
export function primeiroDia(agora = new Date()) {
  const hora = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", hour: "2-digit", hourCycle: "h23" }).format(agora));
  const hoje = hojeBrasilia(agora);
  return hora >= HORA_LIMITE ? somarDias(hoje, 1) : hoje;
}

type LinhaParcela = { parcela_id: string; contrato_id: string; contrato_status: string; total: number; festa_removida: boolean; avisou: boolean };

/** Contrato, total de parcelas e "Já paguei" de cada parcela; a empresa vai na própria cadeia. */
async function lerParcelas(tx: DbExecutor, empresaId: string, ids: string[]) {
  if (!ids.length) return new Map<string, LinhaParcela>();
  const comAviso = (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.area_familia_avisos_pagamento') IS NOT NULL AS ok")).rows[0]?.ok === true;
  const r = await tx.query<LinhaParcela>(
    `SELECT pp.id::text AS parcela_id, c.id::text AS contrato_id, c.status AS contrato_status,
            (SELECT count(*)::int FROM pagamento_parcelas x WHERE x.plano_id = pp.plano_id) AS total,
            (EXISTS (SELECT 1 FROM festas f WHERE f.contrato_id = c.id)
              AND NOT EXISTS (SELECT 1 FROM festas f WHERE f.contrato_id = c.id AND f.invalidada_em IS NULL)) AS festa_removida,
            ${comAviso ? "EXISTS (SELECT 1 FROM area_familia_avisos_pagamento a WHERE a.empresa_id = $1::uuid AND a.parcela_id = pp.id AND a.estado = 'PENDENTE')" : "false"} AS avisou
       FROM pagamento_parcelas pp
       JOIN pagamento_planos pl ON pl.id = pp.plano_id
       JOIN pagamentos p ON p.id = pl.pagamento_id
       JOIN contrato_versoes v ON v.id = p.contrato_versao_id
       JOIN contratos c ON c.id = v.contrato_id
       JOIN fechamentos fe ON fe.id = c.fechamento_id AND fe.empresa_id = $1::uuid
      WHERE pp.id = ANY ($2::uuid[])`, [empresaId, ids]);
  return new Map(r.rows.map((l) => [l.parcela_id, l]));
}

type LinhaFesta = { festa_id: string; contrato_id: string; contrato_status: string; cliente_id: string; data: string; inicio: string | null; fim: string | null; convidados: unknown };

/** Festas do período pela versão vigente do contrato (o que a família vê), inclusive as canceladas, para mostrar o motivo. */
async function lerFestas(tx: DbExecutor, empresaId: string, de: string, ate: string): Promise<FestaProxima[]> {
  const r = await tx.query<LinhaFesta>(
    `SELECT f.id::text AS festa_id, c.id::text AS contrato_id, c.status AS contrato_status, fe.cliente_id::text AS cliente_id,
            left(v.snapshot#>>'{evento,data}', 10) AS data, v.snapshot#>>'{evento,horarioInicio}' AS inicio,
            v.snapshot#>>'{evento,horarioFim}' AS fim, v.snapshot#>'{evento,convidados}' AS convidados
       FROM festas f
       JOIN contratos c ON c.id = f.contrato_id
       JOIN fechamentos fe ON fe.id = c.fechamento_id AND fe.empresa_id = $1::uuid
       JOIN contrato_fluxos cf ON cf.contrato_id = c.id
       JOIN contrato_versoes v ON v.id = cf.versao_vigente_id AND v.contrato_id = c.id
      WHERE f.invalidada_em IS NULL AND left(v.snapshot#>>'{evento,data}', 10) BETWEEN $2::text AND $3::text`, [empresaId, de, ate]);
  const hora = (h: string | null) => (h && /^\d{2}:\d{2}/.test(h) ? h.slice(0, 5) : null);
  return r.rows.filter((l) => /^\d{4}-\d{2}-\d{2}$/.test(l.data) && somarDias(l.data, 0) === l.data).map((l) => ({
    festaId: l.festa_id, contratoId: l.contrato_id, clienteId: l.cliente_id, data: l.data, inicio: hora(l.inicio), fim: hora(l.fim),
    convidados: typeof l.convidados === "number" && Number.isInteger(l.convidados) && l.convidados > 0 ? l.convidados : null,
    bloqueio: l.contrato_status === "CANCELADO" ? "CONTRATO_CANCELADO" : l.contrato_status === "ASSINADO" ? null : "CONTRATO_SEM_ASSINATURA",
  }));
}

/** Cadastro e pedidos de parar (D-LA-3: quem saiu das campanhas também não recebe). Erro de consulta sobe: nunca vira "pode". */
async function lerFamilias(tx: DbExecutor, empresaId: string, ids: string[]): Promise<Familia[]> {
  if (!ids.length) return [];
  const comPreferencias = await automacoesInstaladas(tx);
  const clientes = (await tx.query<{ id: string; nome: string; status: string; whatsapp: string | null; telefone: string | null }>(
    `SELECT id::text, nome_completo AS nome, status, whatsapp, telefone FROM clientes WHERE empresa_id = $1::uuid AND id = ANY ($2::uuid[])`, [empresaId, ids])).rows;
  const familias: Familia[] = [];
  for (const c of clientes) {
    const destinos = destinosDoCadastro(c);
    let bloqueio: Motivo | null = c.status === "ATIVO" ? null : "CLIENTE_INATIVO";
    if (!bloqueio) {
      let parou = comPreferencias && (await lerDescadastro(tx, empresaId, c.id)).descadastradoEm !== null;
      parou ||= (await saidasDoCliente(tx, empresaId, c.id)).length > 0;
      // PARAR em qualquer número do cadastro vale para a família: não se tenta o outro número.
      for (const d of destinos) parou ||= await bloqueioWhatsappDoDestino(tx, empresaId, d);
      if (parou) bloqueio = "PEDIU_PARA_PARAR";
    }
    familias.push({ clienteId: c.id, nome: c.nome, telefone: destinos[0] ?? null, bloqueio });
  }
  return familias;
}

export type LembreteDaTela = Lembrete & { texto: string | null };
export type ListaLembretes = {
  hoje: string; inicio: string; fim: string; livres: LembreteDaTela[]; impedidas: LembreteDaTela[];
  vencidas: { quantidade: number; totalCentavos: number }; pixPercebido: boolean;
};

export async function listarLembretes(tx: DbExecutor, empresaId: string, agora = new Date()): Promise<ListaLembretes> {
  const inicio = primeiroDia(agora);
  const hoje = hojeBrasilia(agora);
  const recebiveis = (await listarRecebiveis(tx, empresaId, hoje)).filter((r) => r.origem !== "ENTRADA_MANUAL");
  // Até 5 dias a mais que a janela: 3 da regra e 2 do fim de semana antecipado.
  const ate = somarDias(inicio, HORIZONTE_DIAS + DIAS_PARCELA_ANTES + 2);
  const noPeriodo = recebiveis.filter((r) => r.clienteId && r.vencimento >= inicio && r.vencimento <= ate
    && (r.saldoCentavos > 0 || r.status === "Cancelado"));
  const detalhes = await lerParcelas(tx, empresaId, noPeriodo.map((r) => r.id));
  const aberto = await pixAConfirmarPorParcela(tx, empresaId);
  const semDesfecho = await pixSemDesfechoPorParcela(tx, empresaId);
  const parcelas: ParcelaAberta[] = [];
  for (const r of noPeriodo) {
    const d = detalhes.get(r.id);
    // Parcela cancelada de um contrato que segue valendo (plano trocado) não é impedimento: é linha antiga.
    if (!d || (r.saldoCentavos <= 0 && d.contrato_status !== "CANCELADO")) continue;
    parcelas.push({ parcelaId: r.id, contratoId: d.contrato_id, festaId: r.festaId, clienteId: r.clienteId!, numero: r.parcela, total: Number(d.total),
      saldoCentavos: r.saldoCentavos > 0 ? r.saldoCentavos : r.valorCentavos, vencimento: r.vencimento, dataFesta: r.data.slice(0, 10),
      bloqueio: bloqueioDaParcela(d, aberto.get(r.id), semDesfecho.get(r.id)) });
  }
  const festas = await lerFestas(tx, empresaId, inicio, somarDias(inicio, HORIZONTE_DIAS + DIAS_FESTA[0] + 2));
  const familias = await lerFamilias(tx, empresaId, [...new Set([...parcelas, ...festas].map((x) => x.clienteId))]);
  const buffet = (await tx.query<{ nome: string }>("SELECT nome FROM empresas WHERE id = $1::uuid", [empresaId])).rows[0]?.nome ?? "buffet";
  const lista = montarLista({ inicio, familias, parcelas, festas });
  const vencidas = recebiveis.filter((r: Recebivel) => r.status === "Vencido" && r.saldoCentavos > 0);
  return {
    hoje, inicio: lista.inicio, fim: lista.fim,
    livres: lista.livres.map((l) => ({ ...l, texto: textoDaMensagem(l, buffet) })),
    // Impedida não leva texto pronto: ninguém copia por engano a cobrança de quem já pagou.
    impedidas: lista.impedidas.map((l) => ({ ...l, texto: null })),
    vencidas: { quantidade: vencidas.length, totalCentavos: vencidas.reduce((s, r) => s + r.saldoCentavos, 0) },
    pixPercebido: await modoPixDaEmpresa(tx, empresaId) === "ASAAS",
  };
}

function bloqueioDaParcela(d: LinhaParcela, aberto: "PRONTO" | "CONFERIR" | undefined, semDesfecho: PixSemDesfecho | undefined): Motivo | null {
  if (d.contrato_status === "CANCELADO") return "CONTRATO_CANCELADO";
  if (d.festa_removida) return "FESTA_REMOVIDA";
  if (aberto) return aberto === "PRONTO" ? "PIX_PRONTO" : "PIX_CONFERIR";
  if (semDesfecho === "CONFERIDO_SEM_BAIXA") return "PIX_CONFERIDO_SEM_BAIXA";
  if (d.avisou) return "FAMILIA_AVISOU";
  if (semDesfecho) return semDesfecho === "DESCONECTADO" ? "PIX_DESCONECTADO" : "PIX_SEM_RESPOSTA";
  return d.contrato_status === "ASSINADO" ? null : "CONTRATO_SEM_ASSINATURA";
}
