import type { DbExecutor } from './contracts.ts';

/**
 * A regra de equipe é do PACOTE e vale para todas as revisões dele (M02-F1c.4, decisão de Felipe de 22/12/2026).
 *
 * A 169 guarda a regra numa linha de pacotes (uma revisão concreta). Editar um pacote já contratado cria outra linha, ligada à
 * anterior por revisao_anterior_id; a festa contratada continua apontando para a linha antiga. Aqui, para cada pacote pedido,
 * sai a linha da MESMA família de revisões que guarda a regra em vigor. A tela da regra, a gravação, o detalhe da festa, a lista,
 * a confirmação e a exclusão de pacote usam esta resposta, para todas verem a mesma regra. Fica em lib/db, como
 * catalogo-regra-equipe.ts, porque comercial não pode depender de equipe (ciclo, regra 7 de lib/arquitetura).
 *
 * - Identidade: só o vínculo revisao_anterior_id, nos dois sentidos. Código e nome não servem: o código pode ser reaproveitado
 *   depois de arquivar e o nome se repete.
 * - Sempre na empresa comprovada: só os pacotes dela são lidos, e um vínculo para fora deles não une nada.
 * - Mais de uma revisão com regra (gravadas antes desta mudança): vale a da revisão vigente, que é a que a tela já mostrava; sem
 *   ela, a da revisão mais recente. As outras ficam guardadas, sem uso.
 * - r2 (P3-1 do Astra): uma leitura dos pacotes da empresa (o catálogo de um buffet) e cada família montada uma vez, para o lote
 *   não repetir a travessia por revisão pedida. Ciclo no vínculo não prende: unir duas vezes a mesma família não faz nada.
 *
 * Só leitura. Quem chama já conferiu o catálogo da 169 e o formato dos ids. Pacote sem regra em nenhuma revisão não aparece no mapa.
 */
type Linha = { id: string; anterior: string | null; com_regra: boolean };

/** Famílias de revisões da empresa: cada pacote aponta para a lista da família, na ordem em que a regra dela vale. */
async function familias(tx: DbExecutor, empresaId: string): Promise<Map<string, Linha[]>> {
  const linhas = (await tx.query<Linha>(`SELECT p.id::text AS id, p.revisao_anterior_id::text AS anterior, r.id IS NOT NULL AS com_regra
      FROM pacotes p
      LEFT JOIN equipe_regras r ON r.empresa_id = $1::uuid AND r.pacote_id = p.id
     WHERE p.empresa_id = $1::uuid
     ORDER BY p.vigente DESC, p.criado_em DESC, p.id DESC`, [empresaId])).rows;
  const pai = new Map(linhas.map((l) => [l.id, l.id]));
  const raiz = (id: string) => {
    let r = id;
    while (pai.get(r) !== r) r = pai.get(r)!;
    for (let x = id; x !== r;) { const p = pai.get(x)!; pai.set(x, r); x = p; }
    return r;
  };
  for (const l of linhas) if (l.anterior && pai.has(l.anterior)) pai.set(raiz(l.id), raiz(l.anterior));
  const porRaiz = new Map<string, Linha[]>(), saida = new Map<string, Linha[]>();
  for (const l of linhas) {
    const r = raiz(l.id);
    const familia = porRaiz.get(r) ?? [];
    if (!familia.length) porRaiz.set(r, familia);
    familia.push(l);
    saida.set(l.id, familia);
  }
  return saida;
}

export async function donosDaRegra(tx: DbExecutor, empresaId: string, pacoteIds: string[]): Promise<Map<string, string>> {
  const saida = new Map<string, string>();
  if (!pacoteIds.length) return saida;
  const todas = await familias(tx, empresaId);
  const donoDaFamilia = new Map<Linha[], string | null>();
  for (const id of pacoteIds) {
    const familia = todas.get(id);
    if (!familia) continue;
    if (!donoDaFamilia.has(familia)) donoDaFamilia.set(familia, familia.find((l) => l.com_regra)?.id ?? null);
    const dono = donoDaFamilia.get(familia);
    if (dono) saida.set(id, dono);
  }
  return saida;
}

/**
 * O que acontece com a regra ao apagar uma revisão que tem anterior (r2, P2-3 do Astra). Só leitura, antes de qualquer remoção:
 * - SEM_EFEITO: a regra em vigor da família não está nesta revisão; apagar não muda a sugestão de nenhuma festa.
 * - TRANSFERIR: a regra em vigor está aqui e continua em vigor na revisão anterior, com o mesmo id e a mesma revisão da regra.
 * - TROCARIA: outra revisão tem uma regra guardada que passaria a valer no lugar desta.
 */
export async function efeitoDeApagarRevisao(tx: DbExecutor, empresaId: string, pacoteId: string, anteriorId: string): Promise<'SEM_EFEITO' | 'TRANSFERIR' | 'TROCARIA'> {
  const familia = (await familias(tx, empresaId)).get(pacoteId) ?? [];
  if (familia.find((l) => l.com_regra)?.id !== pacoteId) return 'SEM_EFEITO';
  // Na ordem da família, a primeira que aparecer entre a anterior e as outras com regra é a que valeria depois de apagar.
  const proxima = familia.find((l) => l.id !== pacoteId && (l.com_regra || l.id === anteriorId));
  return proxima && proxima.id === anteriorId && !proxima.com_regra ? 'TRANSFERIR' : 'TROCARIA';
}
