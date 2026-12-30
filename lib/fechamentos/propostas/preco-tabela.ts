import type { DbExecutor } from "../../db/contracts.ts";
import { codigoDoPacoteDoPainel } from "../../comercial/pacotes-v1.ts";
import { buscarPacoteVigenteDaEmpresaPorCodigo, buscarPrecoPacoteAplicavel } from "../../comercial/repositories/index.ts";
import { PricingServiceError } from "../../comercial/services/errors.ts";
import { obterContextoComercial } from "../../comercial/services/pricing.service.ts";
import { ehDonaDaConfigLegada } from "../../disponibilidade/config-legada.ts";
import { dataIsoValida } from "../../disponibilidade/services/horario.utils.ts";
import type { TenantComprovado } from "../../saas/provar-tenant.ts";
import { LIMITE_CONVIDADOS } from "./composicao.ts";
import { PropostaError } from "./erros.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Sugestão de valor do editor: a cobrança e o valor da linha da tabela que vale para esta festa. */
export type PrecoDaTabela = { modo: "POR_CONVIDADO" | "VALOR_FECHADO"; centavos: number };

/**
 * Preço da tabela para o editor do fechamento negociado (regra 5 do orçamento com opções): o ponto de partida do valor, que a equipe
 * pode mudar. Só leitura e só sugestão: quem publica continua mandando o valor, conferido e somado em `resolverProposta`.
 *
 * Mesma tabela e categoria do horário da proposta, com a linha que o cálculo comum usaria para os convidados COBRADOS; acima do que o
 * pacote comporta (convidados REAIS) não há sugestão, porque a prévia recusa. Não passa por
 * `precificarPacote` porque o negociado aceita pacote fora da regra do dia. Sem linha aplicável, tabela ou categoria: null (a tela
 * deixa o campo vazio e explica).
 */
export async function precoDaTabelaNoTenant(
  tx: DbExecutor, tenant: Pick<TenantComprovado, "empresaComprovada">,
  filtros: { pacote: string | null; data: string | null; configuracaoId: string | null; convidados: string | null; cobrados: string | null },
): Promise<PrecoDaTabela | null> {
  const empresaId = tenant.empresaComprovada;
  const inteiro = (v: string | null) => (/^[0-9]{1,6}$/.test(v ?? "") ? Number(v) : NaN);
  const convidados = inteiro(filtros.convidados), cobrados = inteiro(filtros.cobrados);
  const codigo = codigoDoPacoteDoPainel(filtros.pacote ?? "", await ehDonaDaConfigLegada(tx, empresaId));
  if (!codigo || !filtros.data || !dataIsoValida(filtros.data) || !UUID.test(filtros.configuracaoId ?? "")
    || [convidados, cobrados].some((n) => !Number.isInteger(n) || n < 1 || n > LIMITE_CONVIDADOS) || cobrados < convidados) {
    throw new PropostaError("DADOS_INVALIDOS", "Informe pacote, data, horário e convidados válidos.", 400);
  }
  const pacote = await buscarPacoteVigenteDaEmpresaPorCodigo(empresaId, codigo, tx);
  if (!pacote) throw new PropostaError("PACOTE_INVALIDO", "Pacote não disponível nesta empresa.", 404);
  if (pacote.convidadosMaximos !== null && convidados > pacote.convidadosMaximos) return null;
  // O período é o da empresa comprovada ou um modelo da instalação (sem empresa); o de outra empresa não diz nem a categoria.
  if (!(await tx.query("SELECT 1 FROM configuracao_agenda WHERE id = $1::uuid AND (empresa_id IS NULL OR empresa_id = $2::uuid)", [filtros.configuracaoId, empresaId])).rows.length) return null;
  let contexto: Awaited<ReturnType<typeof obterContextoComercial>>;
  try {
    contexto = await obterContextoComercial({ data: filtros.data, configuracaoAgendaId: filtros.configuracaoId!, empresaId }, tx);
  } catch (erro) {
    if (erro instanceof PricingServiceError && ["CATEGORIA_HORARIO_NAO_CONFIGURADA", "TABELA_PRECO_NAO_CONFIGURADA"].includes(erro.code)) return null;
    throw erro;
  }
  const linha = await buscarPrecoPacoteAplicavel({
    tabelaPrecoId: contexto.tabelaPreco.id, pacoteId: pacote.id, convidados: cobrados, categoriaHorario: contexto.categoriaHorario,
  }, tx);
  const centavos = linha ? Math.round(Number(linha.valor) * 100) : 0;
  return linha && centavos > 0 ? { modo: linha.tipoCalculo === "POR_CONVIDADO" ? "POR_CONVIDADO" : "VALOR_FECHADO", centavos } : null;
}
