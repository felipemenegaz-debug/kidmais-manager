import type { DbExecutor } from "../db/contracts";
import { flagLigada } from "../config/ler.ts";
import { hojeBrasilia, somarDias } from "../financeiro/calculos.ts";
import { listarRecebiveis, type Recebivel } from "../financeiro/servico.ts";
import { normalizarEmail, saidasDosContatos } from "../guarda/saidas-contato.ts";
import { automacoesInstaladas, bloqueiosWhatsappDosDestinos, destinosDoCadastro } from "../marketing/automacoes/preferencias.ts";
import { contaPixConectada, pixAConfirmarPorParcela, pixSemDesfechoPorParcela, type FatoPix, type PixSemDesfecho } from "../pagamentos/pix/parcela/bloqueio.ts";
import { DIAS_FESTA, DIAS_PARCELA_ANTES, HORIZONTE_DIAS, montarLista, type Familia, type FestaProxima, type Lembrete, type Motivo, type ParcelaAberta } from "./regras.ts";
import { lembretesComPausas, lerDecisoes } from "./decisoes.ts";
import { textoDaMensagem } from "./textos.ts";

/**
 * Lembretes: a lista dos próximos 30 dias. SÓ LEITURA: não envia, não grava e não chama a Meta nem o Asaas. O que a equipe
 * decide (pausar, voltar, liberar) é gravado em pausas.ts; aqui só se lê.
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

type LinhaParcela = { parcela_id: string; contrato_id: string; contrato_status: string; total: number; festa_removida: boolean; avisou: boolean; data_festa: string | null };

/** Contrato, total de parcelas e "Já paguei" de cada parcela; a empresa vai na própria cadeia. */
async function lerParcelas(tx: DbExecutor, empresaId: string, ids: string[]) {
  if (!ids.length) return new Map<string, LinhaParcela>();
  const comAviso = (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.area_familia_avisos_pagamento') IS NOT NULL AS ok")).rows[0]?.ok === true;
  const r = await tx.query<LinhaParcela>(
    `SELECT pp.id::text AS parcela_id, c.id::text AS contrato_id, c.status AS contrato_status,
            (SELECT count(*)::int FROM pagamento_parcelas x WHERE x.plano_id = pp.plano_id) AS total,
            (EXISTS (SELECT 1 FROM festas f WHERE f.contrato_id = c.id)
              AND NOT EXISTS (SELECT 1 FROM festas f WHERE f.contrato_id = c.id AND f.invalidada_em IS NULL)) AS festa_removida,
            (SELECT left(vv.snapshot#>>'{evento,data}', 10) FROM contrato_fluxos cf JOIN contrato_versoes vv ON vv.id = cf.versao_vigente_id AND vv.contrato_id = c.id
              WHERE cf.contrato_id = c.id) AS data_festa,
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

const dataValida = (d: string | null): d is string => d !== null && /^\d{4}-\d{2}-\d{2}$/.test(d) && somarDias(d, 0) === d;

type LinhaFesta = { festa_id: string; contrato_id: string; contrato_status: string; cliente_id: string; data: string; inicio: string | null; fim: string | null; convidados: unknown };

/** Festas até a data pela versão vigente do contrato (o que a família vê), inclusive as canceladas, para mostrar o motivo. */
async function lerFestas(tx: DbExecutor, empresaId: string, ate: string): Promise<FestaProxima[]> {
  const r = await tx.query<LinhaFesta>(
    `SELECT f.id::text AS festa_id, c.id::text AS contrato_id, c.status AS contrato_status, fe.cliente_id::text AS cliente_id,
            left(v.snapshot#>>'{evento,data}', 10) AS data, v.snapshot#>>'{evento,horarioInicio}' AS inicio,
            v.snapshot#>>'{evento,horarioFim}' AS fim, v.snapshot#>'{evento,convidados}' AS convidados
       FROM festas f
       JOIN contratos c ON c.id = f.contrato_id
       JOIN fechamentos fe ON fe.id = c.fechamento_id AND fe.empresa_id = $1::uuid
       JOIN contrato_fluxos cf ON cf.contrato_id = c.id
       JOIN contrato_versoes v ON v.id = cf.versao_vigente_id AND v.contrato_id = c.id
      WHERE f.invalidada_em IS NULL AND left(v.snapshot#>>'{evento,data}', 10) <= $2::text`, [empresaId, ate]);
  const hora = (h: string | null) => (h && /^\d{2}:\d{2}/.test(h) ? h.slice(0, 5) : null);
  return r.rows.filter((l) => dataValida(l.data)).map((l) => ({
    festaId: l.festa_id, contratoId: l.contrato_id, clienteId: l.cliente_id, data: l.data, inicio: hora(l.inicio), fim: hora(l.fim),
    convidados: typeof l.convidados === "number" && Number.isInteger(l.convidados) && l.convidados > 0 ? l.convidados : null,
    bloqueio: l.contrato_status === "CANCELADO" ? "CONTRATO_CANCELADO" : l.contrato_status === "ASSINADO" ? null : "CONTRATO_SEM_ASSINATURA",
  }));
}

/**
 * Cadastro e pedidos de parar (D-LA-3: quem saiu das campanhas também não recebe), em lote: o número de consultas não cresce
 * com as famílias. Erro de consulta sobe: nunca vira "pode".
 */
async function lerFamilias(tx: DbExecutor, empresaId: string, ids: string[]): Promise<Familia[]> {
  if (!ids.length) return [];
  const comPreferencias = await automacoesInstaladas(tx);
  const clientes = (await tx.query<{ id: string; nome: string; status: string; whatsapp: string | null; telefone: string | null; email: string | null }>(
    `SELECT id::text, nome_completo AS nome, status, whatsapp, telefone, email FROM clientes WHERE empresa_id = $1::uuid AND id = ANY ($2::uuid[])`, [empresaId, ids])).rows;
  const descadastrados = new Set(comPreferencias ? (await tx.query<{ id: string }>(
    "SELECT cliente_id::text AS id FROM marketing_contato_preferencias WHERE empresa_id = $1::uuid AND cliente_id = ANY ($2::uuid[]) AND descadastrado_em IS NOT NULL",
    [empresaId, ids])).rows.map((l) => l.id) : []);
  const saidas = new Set((await saidasDosContatos(tx, empresaId, { telefones: clientes.flatMap((c) => [c.whatsapp, c.telefone]), emails: clientes.map((c) => c.email) }))
    .map((s) => `${s.tipo}:${s.valor}`));
  const bloqueados = await bloqueiosWhatsappDosDestinos(tx, empresaId, [...new Set(clientes.flatMap(destinosDoCadastro))]);
  return clientes.map((c) => {
    const destinos = destinosDoCadastro(c);
    // PARAR em qualquer contato do cadastro vale para a família: não se tenta o outro número.
    const parou = descadastrados.has(c.id) || saidas.has(`EMAIL:${normalizarEmail(c.email)}`) || destinos.some((d) => saidas.has(`TELEFONE:${d}`) || bloqueados.has(d));
    const bloqueio: Motivo | null = c.status !== "ATIVO" ? "CLIENTE_INATIVO" : parou ? "PEDIU_PARA_PARAR" : null;
    return { clienteId: c.id, nome: c.nome, telefone: destinos[0] ?? null, bloqueio };
  });
}

/** `liberar`: a parcela presa que uma pessoa pode liberar, com os fatos exatos que ela está vendo. Nulo nas outras. */
export type LembreteDaTela = Lembrete & { texto: string | null; liberar: { parcelaId: string; fatos: FatoPix[] } | null };
/** LIGADO: percebe os Pix novos. SO_ANTIGOS: conta conectada com a emissão desligada, só acompanha os já gerados. */
export type AcompanhamentoPix = "LIGADO" | "SO_ANTIGOS" | "DESLIGADO";
export type ListaLembretes = {
  hoje: string; inicio: string; fim: string; livres: LembreteDaTela[]; impedidas: LembreteDaTela[];
  vencidas: { quantidade: number; totalCentavos: number }; pix: AcompanhamentoPix;
  /** A 188 está instalada: a tela mostra "Não enviar", "Voltar para a lista" e a liberação. */
  podePausar: boolean;
};

export async function listarLembretes(tx: DbExecutor, empresaId: string, agora = new Date()): Promise<ListaLembretes> {
  const inicio = primeiroDia(agora);
  const hoje = hojeBrasilia(agora);
  const recebiveis = (await listarRecebiveis(tx, empresaId, hoje)).filter((r) => r.origem !== "ENTRADA_MANUAL");
  // Até 5 dias a mais que a janela: 3 da regra e 2 do fim de semana antecipado.
  const ate = somarDias(inicio, HORIZONTE_DIAS + DIAS_PARCELA_ANTES + 2);
  const noPeriodo = recebiveis.filter((r) => r.clienteId && r.vencimento <= ate
    // Sem corte no passado: as antigas não aparecem, mas mantêm a distribuição igual de um dia para o outro.
    // Cancelada depois de paga não é impedimento: não havia mais nada a lembrar.
    && (r.saldoCentavos > 0 || (r.status === "Cancelado" && r.recebidoCentavos < r.valorCentavos)));
  const detalhes = await lerParcelas(tx, empresaId, noPeriodo.map((r) => r.id));
  const aberto = await pixAConfirmarPorParcela(tx, empresaId);
  const podePausar = await lembretesComPausas(tx);
  const decisoes = await lerDecisoes(tx, empresaId, podePausar);
  const semDesfecho = await pixSemDesfechoPorParcela(tx, empresaId, decisoes.liberados);
  const parcelas: ParcelaAberta[] = [];
  for (const r of noPeriodo) {
    const d = detalhes.get(r.id);
    // Parcela cancelada de um contrato que segue valendo (plano trocado) não é impedimento: é linha antiga.
    if (!d || (r.saldoCentavos <= 0 && d.contrato_status !== "CANCELADO")) continue;
    parcelas.push({ parcelaId: r.id, contratoId: d.contrato_id, festaId: r.festaId, clienteId: r.clienteId!, numero: r.parcela, total: Number(d.total),
      saldoCentavos: r.saldoCentavos, vencimento: r.vencimento,
      // A data da versão vigente do contrato, como na confirmação: os dois textos nunca divergem depois de uma remarcação.
      dataFesta: dataValida(d.data_festa) ? d.data_festa : r.data.slice(0, 10),
      bloqueio: bloqueioDaParcela(d, aberto.get(r.id), semDesfecho.get(r.id)?.situacao) });
  }
  const festas = await lerFestas(tx, empresaId, somarDias(inicio, HORIZONTE_DIAS + DIAS_FESTA[0] + 2));
  const familias = await lerFamilias(tx, empresaId, [...new Set([...parcelas, ...festas].map((x) => x.clienteId))]);
  const buffet = (await tx.query<{ nome: string }>("SELECT nome FROM empresas WHERE id = $1::uuid", [empresaId])).rows[0]?.nome ?? "buffet";
  const lista = montarLista({ inicio, familias, parcelas, festas, pausas: decisoes });
  const liberar = (l: Lembrete) => {
    const presa = l.motivo === "PIX_CONFERIDO_SEM_BAIXA" || l.motivo === "PIX_DESCONECTADO" ? l.parcelas[0] : null;
    if (!podePausar || !presa) return null;
    // "Já paguei" ou um Pix sem resposta ao mesmo tempo: o motivo mostrado é o outro, mas o dinheiro ainda pode ter entrado.
    const pix = semDesfecho.get(presa.parcelaId);
    return pix && !pix.semResposta && !detalhes.get(presa.parcelaId)?.avisou ? { parcelaId: presa.parcelaId, fatos: pix.fatos } : null;
  };
  const vencidas = recebiveis.filter((r: Recebivel) => r.status === "Vencido" && r.saldoCentavos > 0);
  return {
    hoje, inicio: lista.inicio, fim: lista.fim,
    livres: lista.livres.map((l) => ({ ...l, texto: textoDaMensagem(l, buffet), liberar: null })),
    // Impedida não leva texto pronto: ninguém copia por engano a cobrança de quem já pagou.
    impedidas: lista.impedidas.map((l) => ({ ...l, texto: null, liberar: liberar(l) })),
    podePausar,
    vencidas: { quantidade: vencidas.length, totalCentavos: vencidas.reduce((s, r) => s + r.saldoCentavos, 0) },
    pix: !await contaPixConectada(tx, empresaId) ? "DESLIGADO" : flagLigada("PIX_PARCELA_PROVEDOR_ENABLED") ? "LIGADO" : "SO_ANTIGOS",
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
