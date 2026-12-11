import type { DbExecutor } from "../db/contracts.ts";
import type { ContratoVersaoRecord } from "../contratos/repositories/models.ts";
import { buscarVersaoPorId } from "../contratos/repositories/contrato.repository.ts";
import { SQL_FECHAMENTO_AREA, type SessaoArea } from "./acesso.ts";
import { primeiroNome } from "./formato.ts";
import { SQL_FESTAS_DO_CADASTRO, type FestaDoContratante } from "./varias-festas.ts";

/**
 * Festas passadas do mesmo cadastro, só leitura (subfatia 2 de várias festas; D-VP-1 e D-VP-2 de Felipe, 10/12/2026).
 * Sem migration: a festa passada é lida PELA SESSÃO da festa aberta, sem sessão nova, sem cookie novo e sem gravar nada.
 * Só o CONTRATANTE (D-VF-1). Mesma junção da 156 (SQL_FESTAS_DO_CADASTRO: mesmo cliente e buffet, festa válida, contrato
 * não cancelado, versão vigente ASSINADA), trocando só o prazo: área já fechada e até o fim do dia data_evento + 5 anos
 * em São Paulo. Não depende da 156: o cadastro vem do cliente_id da pessoa da sessão (raiz ou filha).
 *
 * Toda recusa é a mesma (null ou lista vazia): não diz se a festa existe.
 */
export type FestaPassada = { id: string; data: string; aniversariante: string };

/** A festa passada que a página e a rota de documento leem: contrato e versão vigente conferidos na transação. */
export type AlvoPassado = { festaId: string; contratoId: string; versao: ContratoVersaoRecord };

/** Fim do prazo de consulta: fim do dia data_evento + 5 anos, no fuso de São Paulo (29/02 + 5 anos = 28/02). */
export const SQL_FIM_DA_CONSULTA = `((((fe.data_evento + interval '5 years')::date + 1)::timestamp) AT TIME ZONE 'America/Sao_Paulo')`;

const SQL_FESTAS_PASSADAS = `${SQL_FESTAS_DO_CADASTRO}
     AND pac.empresa_id = $2::uuid
     AND clock_timestamp() >= ${SQL_FECHAMENTO_AREA}
     AND clock_timestamp() < ${SQL_FIM_DA_CONSULTA}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Valida o id pedido no modo estrito: um único UUID; o resto (lista, vazio, outro formato) é ignorado. */
export function festaPedida(valor: unknown): string | null {
  return typeof valor === "string" && UUID.test(valor) ? valor.toLowerCase() : null;
}

/** Festas anteriores do cadastro neste buffet, da mais recente para a mais antiga. Segundo responsável: lista vazia. */
export async function listarFestasPassadas(tx: DbExecutor, sessao: SessaoArea): Promise<FestaPassada[]> {
  if (sessao.papel !== "CONTRATANTE") return [];
  const { rows } = await tx.query<{ id: string; data: string; nome: string }>(
    `${SQL_FESTAS_PASSADAS} ORDER BY fe.data_evento DESC, f.id`,
    [sessao.pessoaId, sessao.empresaId],
  );
  return rows.map((r) => ({ id: r.id, data: r.data.slice(0, 10), aniversariante: primeiroNome(r.nome) }));
}

/**
 * A festa da sessão no formato da lista (para quem não tem a 156 e passa a ver a lista por causa das passadas). Null se a
 * sessão não alcança mais a festa pela junção comum.
 */
export async function festaDaSessaoNaLista(tx: DbExecutor, sessao: SessaoArea): Promise<FestaDoContratante | null> {
  if (sessao.papel !== "CONTRATANTE") return null;
  const linha = (await tx.query<{ id: string; data: string; nome: string }>(
    `${SQL_FESTAS_DO_CADASTRO} AND pac.empresa_id = $2::uuid AND f.id = $3::uuid AND clock_timestamp() < ${SQL_FECHAMENTO_AREA}`,
    [sessao.pessoaId, sessao.empresaId, sessao.festaId],
  )).rows[0];
  return linha ? { id: linha.id, data: linha.data.slice(0, 10), aniversariante: primeiroNome(linha.nome), atual: true } : null;
}

/**
 * Contrato e versão vigente de uma festa passada do cadastro da sessão. O id do pedido só escolhe; a regra inteira é
 * conferida aqui (cadastro, buffet, passada, 5 anos, versão ASSINADA do mesmo contrato). Null = recusa.
 */
export async function alvoDaFestaPassada(tx: DbExecutor, sessao: SessaoArea, pedido: unknown): Promise<AlvoPassado | null> {
  const festaId = festaPedida(pedido);
  if (!festaId || sessao.papel !== "CONTRATANTE" || festaId === sessao.festaId) return null;
  const linha = (await tx.query<{ contrato_id: string; versao_id: string }>(
    `${SQL_FESTAS_PASSADAS} AND f.id = $3::uuid`,
    [sessao.pessoaId, sessao.empresaId, festaId],
  )).rows[0];
  if (!linha) return null;
  const versao = await buscarVersaoPorId(linha.versao_id, tx);
  if (!versao || versao.contratoId !== linha.contrato_id || versao.status !== "ASSINADA") return null;
  return { festaId, contratoId: linha.contrato_id, versao };
}
