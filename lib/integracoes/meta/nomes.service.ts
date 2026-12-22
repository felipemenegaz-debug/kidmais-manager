import { db } from '../../db/postgres.ts';
import { salvarRevisoes } from './nomes.ts';
import type { RevisaoNome } from './webhook.ts';

export function persistirRevisoesNome(nomes: RevisaoNome[]) {
  return salvarRevisoes(db(), nomes);
}
