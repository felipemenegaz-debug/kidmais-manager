import type { DbExecutor } from '../db/contracts';

/**
 * A regra de equipe é do PACOTE e vale para todas as revisões dele (M02-F1c.4, decisão de Felipe de 22/12/2026).
 *
 * A 169 guarda a regra numa linha de pacotes (uma revisão concreta). Editar um pacote já contratado cria outra linha, ligada à
 * anterior por revisao_anterior_id; a festa contratada continua apontando para a linha antiga. Aqui, para cada pacote pedido,
 * sai a linha da MESMA cadeia de revisões que guarda a regra em vigor. A tela da regra, a gravação, o detalhe da festa, a lista
 * e a confirmação usam esta resposta, para as cinco verem a mesma regra.
 *
 * - Identidade: só o vínculo revisao_anterior_id, nos dois sentidos. Código e nome não servem: o código pode ser reaproveitado
 *   depois de arquivar e o nome se repete.
 * - Sempre na empresa comprovada (a 041 já impede revisão entre empresas; o filtro é repetido em cada passo).
 * - Mais de uma revisão com regra (gravadas antes desta mudança): vale a da revisão vigente, que é a que a tela já mostrava; sem
 *   ela, a da revisão mais recente. As outras ficam guardadas, sem uso.
 * - UNION (sem ALL) descarta repetidos, então a busca termina mesmo com um ciclo no vínculo.
 *
 * Só leitura. Quem chama já conferiu o catálogo da 169 e o formato dos ids. Pacote sem regra em nenhuma revisão não aparece no mapa.
 */
export async function donosDaRegra(tx: DbExecutor, empresaId: string, pacoteIds: string[]): Promise<Map<string, string>> {
  if (!pacoteIds.length) return new Map();
  const r = await tx.query<{ pedido: string; dono: string }>(`WITH RECURSIVE cadeia(pedido, id) AS (
      SELECT p.id, p.id FROM pacotes p WHERE p.empresa_id = $1::uuid AND p.id = ANY($2::uuid[])
      UNION
      SELECT c.pedido, viz.id FROM cadeia c
        JOIN pacotes a ON a.empresa_id = $1::uuid AND a.id = c.id
        JOIN pacotes viz ON viz.empresa_id = $1::uuid AND (viz.id = a.revisao_anterior_id OR viz.revisao_anterior_id = a.id)
    )
    SELECT DISTINCT ON (c.pedido) c.pedido::text AS pedido, p.id::text AS dono
      FROM cadeia c
      JOIN pacotes p ON p.empresa_id = $1::uuid AND p.id = c.id
      JOIN equipe_regras r ON r.empresa_id = $1::uuid AND r.pacote_id = p.id
     ORDER BY c.pedido, p.vigente DESC, p.criado_em DESC, p.id DESC`, [empresaId, pacoteIds]);
  return new Map(r.rows.map((x) => [x.pedido, x.dono]));
}
