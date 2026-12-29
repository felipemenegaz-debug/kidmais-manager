import type { DbExecutor } from "../db/contracts.ts";
import { regraPublicaDaLinha, type DescontosEmpresaPublicos } from "./descontos-dia.ts";

/**
 * D4 (18/11/2026): as regras de desconto que a cotação do servidor aplica (`regras_desconto_pacote`, qualquer código,
 * inclusive as por horário), para o calendário, o aviso "Economize" e o selo mostrarem o mesmo que o preço vai cobrar.
 *
 *   - Todo pacote à venda da própria empresa (ativo, revisão vigente da 032, não arquivado) entra, com lista vazia quando
 *     não tem regra (P3-1 da F2, 10/12/2026); das regras, só linhas ativas que ainda valem hoje ou depois (fuso de São Paulo).
 *   - Sai apenas dia, percentual, título, vigência, horário, prioridade e a marca do desconto de uma data: nada de observação interna ou id da regra.
 *   - Kidmais também (desde 18/11/2026): as regras dela (a `DIA_UTIL_15` da 006 ou a que a tela gravar) saem daqui.
 *     `null` só para empresa que não existe.
 *   - `codigoJaLido`: o código da empresa que o chamador já leu na mesma transação (null = não existe); sem ele, lê aqui.
 */
export async function descontosPublicosDaEmpresa(tx: DbExecutor, empresaId: string, codigoJaLido?: string | null): Promise<DescontosEmpresaPublicos | null> {
  const codigo = codigoJaLido !== undefined ? codigoJaLido
    : (await tx.query<{ codigo: string }>("SELECT codigo FROM public.empresas WHERE id = $1::uuid", [empresaId])).rows[0]?.codigo;
  if (codigo === undefined || codigo === null) return null;
  // Selo do calendário (P3-1 da F2, 10/12/2026): todo pacote à venda entra, mesmo sem regra (lista vazia). Sem isso, um
  // pacote sem desconto (ex.: o Aluguel do Salão) sumia do mapa e o dia mostrava "-15%" em vez de "até 15%", embora o
  // cliente que o escolhe pague cheio. Mesmo filtro da oferta (ativo, vigente, não arquivado; arquivar já tira o
  // vigente). O selo ainda olha só os pacotes que cada horário vende (desconto-tela.ts).
  const linhas = (await tx.query<{ pacote: string; dia_semana: number | null; percentual: string | null; titulo: string | null; vigencia_inicio: string | null; vigencia_fim: string | null; configuracao_agenda_id: string | null; prioridade: number | null; regra_codigo: string | null }>(
    `SELECT p.codigo AS pacote, r.dia_semana, r.percentual::text AS percentual, r.titulo,
            r.vigencia_inicio::text AS vigencia_inicio, r.vigencia_fim::text AS vigencia_fim,
            r.configuracao_agenda_id::text AS configuracao_agenda_id, r.prioridade, r.codigo AS regra_codigo
       FROM public.pacotes p
       LEFT JOIN public.regras_desconto_pacote r ON r.pacote_id = p.id AND r.ativo AND r.percentual > 0
        AND (r.vigencia_fim IS NULL OR r.vigencia_fim >= (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date)
      WHERE p.empresa_id = $1::uuid AND p.ativo AND p.vigente AND p.arquivado_em IS NULL
      ORDER BY p.codigo, r.dia_semana, r.vigencia_inicio, r.prioridade`,
    [empresaId])).rows;
  const porPacote: DescontosEmpresaPublicos = {};
  for (const l of linhas) {
    const lista = (porPacote[l.pacote] ??= []);
    if (l.percentual !== null) lista.push(regraPublicaDaLinha(l as Parameters<typeof regraPublicaDaLinha>[0]));
  }
  return porPacote;
}
