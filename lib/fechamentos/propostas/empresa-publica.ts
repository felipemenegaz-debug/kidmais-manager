import type { DbExecutor } from "../../db/contracts.ts";
import { lerEstadoComercial } from "../../assinatura/estado.ts";
import { agendaPorEscopoInstalada } from "../../disponibilidade/escopo.ts";
import { CODIGO_EMPRESA_PUBLICA, confirmarEmpresaPublica } from "../../http/empresas-publicas.ts";
import { PropostaError } from "./erros.ts";

/**
 * Recusa ÚNICA do link público da proposta (Etapa 4): empresa ausente, de outro formato, inativa ou bloqueada; token
 * inexistente, de outra empresa, substituído; proposta cancelada. Mesma resposta, sem dizer qual foi o motivo.
 */
export function propostaIndisponivel(): PropostaError {
  return new PropostaError("PROPOSTA_INDISPONIVEL", "Este link de proposta não está disponível. Fale com o buffet.", 404);
}

export type DependenciasEmpresaProposta = { lerEstadoComercial: typeof lerEstadoComercial };
const PADRAO: DependenciasEmpresaProposta = { lerEstadoComercial };

/**
 * Empresa do link público da proposta, pelo código (`?empresa=`), separada da escolha automática de unidade da cotação
 * (R3-2): a proposta já traz a unidade na VERSÃO. Código ausente ou vazio é recusado ANTES de qualquer leitura (R3-1).
 * Não exige ORCAMENTO_ONLINE nem a chave da cotação por empresa: a proposta é emitida pela equipe para uma pessoa.
 * Exige agenda por escopo (062), empresa ATIVA e situação comercial que não seja BLOQUEADO (escrita: COMPLETO).
 */
export async function empresaDaPropostaPublica(
  db: DbExecutor,
  codigo: string | null | undefined,
  opcoes: { escrita?: boolean } = {},
  deps: DependenciasEmpresaProposta = PADRAO,
): Promise<string> {
  if (typeof codigo !== "string" || codigo === "" || !CODIGO_EMPRESA_PUBLICA.test(codigo)) throw propostaIndisponivel();
  if (!(await agendaPorEscopoInstalada(db))) throw propostaIndisponivel();
  const empresa = (await db.query<{ id: string }>(
    "SELECT id::text AS id FROM public.empresas WHERE codigo = $1 AND status = 'ATIVA'", [codigo])).rows;
  if (empresa.length !== 1) throw propostaIndisponivel();
  const empresaId = empresa[0].id;
  try {
    const { acesso } = await deps.lerEstadoComercial(db, empresaId);
    if (acesso.nivel === "BLOQUEADO" || (opcoes.escrita && acesso.nivel !== "COMPLETO")) throw propostaIndisponivel();
  } catch {
    throw propostaIndisponivel();
  }
  confirmarEmpresaPublica(codigo, empresaId);
  return empresaId;
}

/**
 * Escrita (conclusão), P1-4 do Astra r1: resolve o código, toma a linha da empresa em FOR KEY SHARE (o modo da entrada
 * pública; espera quem a tem em FOR UPDATE, como a operação administrativa) e RECONFERE código, situação ATIVA e acesso
 * comercial COMPLETO sob essa trava. A leitura anterior à espera não autoriza nada: se a empresa foi desativada ou
 * bloqueada enquanto a conclusão esperava, a recusa é a mesma do link indisponível, sem fechamento.
 */
export async function empresaDaPropostaParaEscrita(
  tx: DbExecutor,
  codigo: string | null | undefined,
  deps: DependenciasEmpresaProposta = PADRAO,
): Promise<string> {
  const empresaId = await empresaDaPropostaPublica(tx, codigo, { escrita: true }, deps);
  const travada = await tx.query(`SELECT 1 FROM public.empresas WHERE id = $1::uuid FOR KEY SHARE`, [empresaId]);
  if (travada.rowCount !== 1) throw propostaIndisponivel();
  if ((await empresaDaPropostaPublica(tx, codigo, { escrita: true }, deps)) !== empresaId) throw propostaIndisponivel();
  return empresaId;
}

/** `?empresa=` do pedido, sem normalizar: ausente = null (recusado depois por `empresaDaPropostaPublica`). */
export function codigoDaPropostaNoPedido(url: string | URL): string | null {
  return new URL(url).searchParams.get("empresa");
}
