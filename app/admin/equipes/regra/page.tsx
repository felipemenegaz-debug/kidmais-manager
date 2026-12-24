import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import RegraEquipe from '@/components/equipes/RegraEquipe';
import { equipeLigada } from '@/lib/equipe/service';

/** Regra de equipe por pacote (M02-F1c.1). Chave EQUIPE_ENABLED desligada: "não encontrado", como a API e a página Equipes. */
export default async function Page() {
  await connection();
  if (!equipeLigada()) notFound();
  return <RegraEquipe />;
}
