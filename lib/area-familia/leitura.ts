import type { DbExecutor } from "../db/contracts.ts";
import { textoClienteAssinouEmPapel, versaoConferenciaImportada } from "../contratos/assinatura-papel.ts";
import { assinaturaPapelClientePublica } from "../contratos/services/contrato-publico.service.ts";
import { rotuloSalao, salaoDoSnapshot, type ContratoSnapshot, type ContratoVersaoRecord } from "../contratos/repositories/models.ts";
import { buscarVersaoPorId } from "../contratos/repositories/contrato.repository.ts";
import { listarRecebiveisDoContrato, type Recebivel } from "../financeiro/servico.ts";
import { primeiroNome } from "./formato.ts";
import { camposBuffet, escolhasEfetivas, nomeComIdade, rotulosBuffet, type EscolhaBuffet } from "../festas/buffet.ts";
import { marcaDoContratoNaTransacao, type MarcaContrato } from "../contratos/marca-contrato.ts";
import { gerarResumoContratacaoPdfDaVersao } from "../contratos/services/documento.service.ts";
import { ContratoServiceError } from "../contratos/services/errors.ts";
import { contratoComAssinaturasDaVersao } from "../contratos/services/contrato-com-assinaturas.ts";
import { adquirirDocumentoParaLeitura, materializarDocumento, type DocumentoAdquirido } from "../contratos/services/fluxo-publico.ts";
import { lerDocumento } from "../contratos/storage/postgres.ts";
import type { SessaoArea } from "./acesso.ts";
import { lerAcoesDaFamilia, SEM_ACOES, type AcoesDaFamilia } from "./acoes.ts";
import type { AlvoPassado } from "./festas-passadas.ts";
import { modoPixDaEmpresa } from "../pagamentos/pix/parcela/conexao.ts";
import { parcelasComCobrancaAberta, parcelasEmConfirmacao } from "../pagamentos/pix/parcela/familia.ts";

/**
 * F2 da área da família (sem migration): leitura do que a família vê, sempre a partir da SESSÃO (lerSessao), nunca de
 * ids do pedido. A festa é a da sessão; o contrato e a versão vêm da festa (versão VIGENTE, a assinada); o pacote prende
 * a empresa da sessão. Devolve só o mínimo para as telas: nada de CPF, telefone, e-mail, endereço, observações da equipe
 * nem valores unitários. O segundo responsável vê o mesmo que o contratante (decisão da proposta).
 */
export type EstadoParcela = "PAGA" | "EM_ABERTO" | "VENCIDA" | "FUTURA" | "CANCELADA";

export type ParcelaFamilia = {
  id: string;
  numero: number;
  vencimento: string;
  valorCentavos: number;
  pagoCentavos: number;
  saldoCentavos: number;
  estado: EstadoParcela;
  /** Pix disponível para esta parcela (saldo em aberto). */
  pix: boolean;
  /** C2: "ASAAS" = Pix pela cobrança da conta do buffet (QR sem a chave, sem "Já paguei"); "CHAVE" = como antes. */
  pixModo: "ASAAS" | "CHAVE";
  /** C2: Pix recebido aguardando a confirmação do buffet (linha aberta na lista Pix a confirmar). */
  emConfirmacao: boolean;
  /** C2: cobrança do Asaas em aberto nesta parcela. O aviso manual "Já paguei" não aparece, seja qual for o modo de agora. */
  cobrancaAberta: boolean;
};

export type DocumentoFamilia =
  | { tipo: "contrato"; titulo: string }
  | { tipo: "contrato-com-assinaturas"; titulo: string }
  | { tipo: "resumo"; titulo: string }
  | { tipo: "comprovante"; id: string; titulo: string };

export type MinhaFesta = {
  /** A festa exibida (a da sessão ou, em consulta, a passada): vai em toda ação e em todo link de documento. */
  festaId: string;
  festa: {
    data: string;
    horarioInicio: string;
    horarioFim: string;
    diasAteFesta: number;
    salao: string | null;
    aniversariante: string;
    tema: string | null;
    pacote: string;
    convidados: number;
    adicionais: Array<{ nome: string; quantidade: number }>;
    buffet: Array<{ campo: string; texto: string }>;
  };
  documentos: DocumentoFamilia[];
  assinadoEmPapel: boolean;
  /**
   * 124 (PAPEL_CLIENTE): o buffet assinou eletronicamente e o cliente assinou o papel. Mesmo texto e mesma fonte do link
   * público (só a data civil declarada; nunca a cópia, o sha, a observação nem quem registrou). Null nos demais casos e
   * sempre que a 124 não estiver aplicada.
   */
  assinadoPeloClienteEmPapel: string | null;
  pagamentos: {
    totalCentavos: number;
    pagoCentavos: number;
    saldoCentavos: number;
    parcelas: ParcelaFamilia[];
    proxima: ParcelaFamilia | null;
  };
  /** F3 (125): papel de quem lê, aviso fixo, pendências da família, avisos de pagamento e o segundo responsável. */
  papel: SessaoArea["papel"];
  acoes: AcoesDaFamilia;
  /**
   * Festa passada aberta só para consulta (subfatia 2): presente só nesse modo. Sem Pix, sem ações, sem pendências; a
   * sessão continua sendo a da festa aberta.
   */
  consulta?: { festaId: string };
};

/** Festa, contrato e versão vigente da sessão, presos à empresa da sessão. Null = a sessão não alcança mais a festa. */
export async function contratoDaSessao(tx: DbExecutor, sessao: SessaoArea): Promise<{ contratoId: string; versao: ContratoVersaoRecord } | null> {
  const linha = (await tx.query<{ contrato_id: string; versao_id: string | null }>(
    `SELECT c.id::text AS contrato_id, fl.versao_vigente_id::text AS versao_id
       FROM festas f
       JOIN contratos c ON c.id = f.contrato_id
       JOIN fechamentos fe ON fe.id = c.fechamento_id
       JOIN pacotes pac ON pac.id = fe.pacote_id AND pac.empresa_id = $2::uuid
       LEFT JOIN contrato_fluxos fl ON fl.contrato_id = c.id
      WHERE f.id = $1::uuid AND f.invalidada_em IS NULL AND c.status <> 'CANCELADO'`,
    [sessao.festaId, sessao.empresaId],
  )).rows[0];
  if (!linha?.versao_id) return null;
  const versao = await buscarVersaoPorId(linha.versao_id, tx);
  if (!versao || versao.contratoId !== linha.contrato_id || versao.status !== "ASSINADA") return null;
  return { contratoId: linha.contrato_id, versao };
}

export function estadoDaParcela(r: Pick<Recebivel, "status" | "saldoCentavos" | "vencimento">, hoje: string): EstadoParcela {
  if (r.status === "Cancelado" || r.status === "Reembolsado") return "CANCELADA";
  if (r.status === "Pago" || r.saldoCentavos <= 0) return "PAGA";
  if (r.status === "Vencido" || r.vencimento < hoje) return "VENCIDA";
  // "Em aberto": vence nos próximos 30 dias; depois disso, "futura".
  const limite = new Date(`${hoje}T12:00:00Z`);
  limite.setUTCDate(limite.getUTCDate() + 30);
  return r.vencimento <= limite.toISOString().slice(0, 10) ? "EM_ABERTO" : "FUTURA";
}

export function diasEntre(hoje: string, data: string) {
  return Math.round((Date.parse(`${data.slice(0, 10)}T12:00:00Z`) - Date.parse(`${hoje}T12:00:00Z`)) / 86400000);
}

export function resumoDosPagamentos(recebiveis: Recebivel[], hoje: string): MinhaFesta["pagamentos"] {
  const parcelas = recebiveis.map((r): ParcelaFamilia => {
    const estado = estadoDaParcela(r, hoje);
    return {
      id: r.id, numero: r.parcela, vencimento: r.vencimento, valorCentavos: r.valorCentavos,
      pagoCentavos: r.recebidoCentavos, saldoCentavos: Math.max(0, r.saldoCentavos), estado,
      pix: estado !== "PAGA" && estado !== "CANCELADA" && r.saldoCentavos > 0,
      pixModo: "CHAVE", emConfirmacao: false, cobrancaAberta: false,
    };
  });
  const validas = parcelas.filter((p) => p.estado !== "CANCELADA");
  const totalCentavos = validas.reduce((s, p) => s + p.valorCentavos, 0);
  const pagoCentavos = validas.reduce((s, p) => s + p.pagoCentavos, 0);
  const saldoCentavos = validas.reduce((s, p) => s + p.saldoCentavos, 0);
  const proxima = validas.find((p) => p.saldoCentavos > 0) ?? null;
  return { totalCentavos, pagoCentavos, saldoCentavos, parcelas, proxima };
}

async function buffetCombinado(tx: DbExecutor, festaId: string, empresaId: string, snapshot: ContratoSnapshot) {
  const ids = (snapshot.contratacao?.adicionais ?? []).filter((a) => a.quantidade > 0).map((a) => a.adicionalId);
  const codigos = ids.length
    ? (await tx.query<{ codigo: string }>("SELECT codigo FROM adicionais WHERE id = ANY($1::uuid[]) AND (empresa_id = $2::uuid OR empresa_id IS NULL)", [ids, empresaId])).rows.map((r) => r.codigo)
    : [];
  const operacional = (await tx.query<Partial<Record<EscolhaBuffet, string | null>>>(
    "SELECT salgados, doces, bolo, bebidas, lembrancinha, empratado, bombom FROM festa_buffet WHERE festa_id = $1::uuid", [festaId])).rows[0] ?? null;
  const valores = escolhasEfetivas(snapshot.contratacao?.buffet ?? {}, operacional);
  return camposBuffet(snapshot.evento.pacote.codigo, codigos)
    .map((campo) => ({ campo: rotulosBuffet[campo], texto: (valores[campo] ?? "").trim() }))
    .filter((item) => item.texto !== "");
}

/** Comprovantes de assinatura da versão vigente (só eletrônica; papel não tem). */
export async function comprovantesDaVersao(tx: DbExecutor, versaoId: string) {
  return (await tx.query<{ id: string; parte: string }>(
    `SELECT comprovante_documento_id::text AS id, parte FROM contrato_assinaturas
      WHERE contrato_versao_id = $1::uuid AND comprovante_documento_id IS NOT NULL ORDER BY assinado_em, parte`,
    [versaoId],
  )).rows;
}

/**
 * Tudo o que as quatro abas mostram, numa leitura só. Null = sessão sem festa alcançável (a página trata como saída).
 * Com `passada` (conferida por alvoDaFestaPassada na mesma transação): a festa passada, só leitura (sem ações e sem Pix).
 */
export async function lerMinhaFesta(tx: DbExecutor, sessao: SessaoArea, hoje: string, passada: AlvoPassado | null = null): Promise<MinhaFesta | null> {
  const alvo = passada ?? await contratoDaSessao(tx, sessao);
  if (!alvo) return null;
  const { versao, contratoId } = alvo;
  const festaId = passada ? passada.festaId : sessao.festaId;
  const s = versao.snapshot;
  const papel = versaoConferenciaImportada(versao);
  const salao = salaoDoSnapshot(s);
  const documentos: DocumentoFamilia[] = [];
  // 164: com o arquivo único, ele vem primeiro e o original continua logo abaixo, com nome que os distingue.
  const unico = !papel && await contratoComAssinaturasDaVersao(tx, versao.id) !== null;
  if (unico) documentos.push({ tipo: "contrato-com-assinaturas", titulo: "Contrato com assinaturas" });
  if (!papel) documentos.push({ tipo: "contrato", titulo: unico ? "Contrato original, sem as datas das assinaturas" : "Contrato assinado" });
  documentos.push({ tipo: "resumo", titulo: "Resumo da contratação" });
  if (!papel) {
    for (const c of await comprovantesDaVersao(tx, versao.id)) {
      documentos.push({ tipo: "comprovante", id: c.id, titulo: c.parte === "CLIENTE" ? "Comprovante da sua assinatura" : "Comprovante da assinatura do buffet" });
    }
  }
  // Documento e comprovante do buffet continuam (como no link público); só acrescenta a data em que o cliente assinou.
  const papelCliente = papel ? null : await assinaturaPapelClientePublica(versao, tx);
  const recebiveis = await listarRecebiveisDoContrato(tx, sessao.empresaId, contratoId, hoje);
  const pagamentos = resumoDosPagamentos(recebiveis, hoje);
  // Festa passada: só consulta. Nenhuma parcela oferece Pix (a rota do Pix também só atende a festa da sessão).
  if (passada) for (const p of pagamentos.parcelas) p.pix = false;
  else {
    // C2: modo do Pix do buffet e parcelas com Pix recebido aguardando a confirmação (só leitura, sem travas).
    const modo = await modoPixDaEmpresa(tx, sessao.empresaId);
    const abertas = pagamentos.parcelas.filter((p) => p.pix).map((p) => p.id);
    const emConfirmacao = await parcelasEmConfirmacao(tx, sessao.empresaId, abertas);
    const comCobranca = await parcelasComCobrancaAberta(tx, sessao.empresaId, abertas);
    for (const p of pagamentos.parcelas) {
      p.cobrancaAberta = comCobranca.has(p.id);
      p.pixModo = modo;
      p.emConfirmacao = emConfirmacao.has(p.id);
    }
  }
  return {
    festaId,
    festa: {
      data: s.evento.data.slice(0, 10),
      horarioInicio: (s.evento.horarioInicio ?? "").slice(0, 5),
      horarioFim: (s.evento.horarioFim ?? "").slice(0, 5),
      diasAteFesta: diasEntre(hoje, s.evento.data),
      salao: salao ? rotuloSalao(salao.nome, true) : null,
      aniversariante: nomeComIdade({ aniversariante: { nome: primeiroNome(s.aniversariante?.nome), idadeNoEvento: s.aniversariante?.idadeNoEvento, dataNascimento: s.aniversariante?.dataNascimento }, evento: { data: s.evento.data } }),
      tema: s.aniversariante?.temaFesta?.trim() || null,
      pacote: s.evento.pacote.nome,
      convidados: s.evento.convidados,
      adicionais: (s.contratacao?.adicionais ?? []).filter((a) => a.quantidade > 0).map((a) => ({ nome: a.nome, quantidade: a.quantidade })),
      buffet: await buffetCombinado(tx, festaId, sessao.empresaId, s),
    },
    documentos,
    assinadoEmPapel: papel,
    assinadoPeloClienteEmPapel: papelCliente ? textoClienteAssinouEmPapel(papelCliente.data) : null,
    pagamentos,
    papel: sessao.papel,
    acoes: passada ? SEM_ACOES : await lerAcoesDaFamilia(tx, sessao),
    ...(passada ? { consulta: { festaId: passada.festaId } } : {}),
  };
}

/**
 * Documento pela sessão (sem o token HMAC de 30 min do link público). `adquirir` faz todas as consultas na transação
 * do pedido; `materializar` roda depois do commit, só em memória (mesmo padrão D1 das rotas do painel).
 */
export type PedidoDocumento = { tipo: "contrato" } | { tipo: "contrato-com-assinaturas" } | { tipo: "resumo" } | { tipo: "comprovante"; id: string };

export type DocumentoAdquiridoFamilia =
  | { ok: true; tipo: "contrato"; documento: DocumentoAdquirido }
  | { ok: true; tipo: "resumo"; versao: ContratoVersaoRecord; marca: MarcaContrato }
  | { ok: true; tipo: "comprovante" | "contrato-com-assinaturas"; id: string; pdf: Buffer }
  | { ok: false; motivo: "NAO_ENCONTRADO" | "INDISPONIVEL" };

/** Com `passada` (conferida por alvoDaFestaPassada na mesma transação): o documento da festa passada, pela mesma regra. */
export async function adquirirDocumentoFamilia(tx: DbExecutor, sessao: SessaoArea, pedido: PedidoDocumento, passada: AlvoPassado | null = null): Promise<DocumentoAdquiridoFamilia> {
  const alvo = passada ?? await contratoDaSessao(tx, sessao);
  if (!alvo) return { ok: false, motivo: "NAO_ENCONTRADO" };
  const { versao, contratoId } = alvo;
  if (pedido.tipo === "resumo") return { ok: true, tipo: "resumo", versao, marca: await marcaDoContratoNaTransacao(tx, contratoId) };
  // Contrato em papel: sem PDF oficial nem comprovante digital (a prova é o original importado).
  if (versaoConferenciaImportada(versao)) return { ok: false, motivo: "NAO_ENCONTRADO" };
  if (pedido.tipo === "contrato") {
    try {
      return { ok: true, tipo: "contrato", documento: await adquirirDocumentoParaLeitura(versao, tx) };
    } catch (erro) {
      if (erro instanceof ContratoServiceError) return { ok: false, motivo: "INDISPONIVEL" };
      throw erro;
    }
  }
  // Arquivo único e comprovante: só os que pertencem à versão vigente DESTE contrato.
  const id = pedido.tipo === "contrato-com-assinaturas"
    ? await contratoComAssinaturasDaVersao(tx, versao.id)
    : (await comprovantesDaVersao(tx, versao.id)).find((c) => c.id === pedido.id)?.id;
  if (!id) return { ok: false, motivo: "NAO_ENCONTRADO" };
  try {
    const d = await lerDocumento(id, tx);
    if (d.contrato_versao_id !== versao.id) return { ok: false, motivo: "NAO_ENCONTRADO" };
    return { ok: true, tipo: pedido.tipo, id: d.id, pdf: d.conteudo_pdf };
  } catch (erro) {
    if (erro instanceof ContratoServiceError) return { ok: false, motivo: "INDISPONIVEL" };
    throw erro;
  }
}

/** Só memória: PDF e nome do arquivo. */
export function materializarDocumentoFamilia(a: Extract<DocumentoAdquiridoFamilia, { ok: true }>): { pdf: Buffer; arquivo: string } {
  if (a.tipo === "contrato") return { pdf: materializarDocumento(a.documento).pdf, arquivo: "contrato.pdf" };
  if (a.tipo === "resumo") return { pdf: gerarResumoContratacaoPdfDaVersao(a.versao, a.marca).pdf, arquivo: "resumo-da-contratacao.pdf" };
  return { pdf: a.pdf, arquivo: a.tipo === "comprovante" ? "comprovante.pdf" : "contrato-com-assinaturas.pdf" };
}
