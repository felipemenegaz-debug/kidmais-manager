import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import Profissionais from '@/components/equipes/Profissionais';
import { equipeLigada } from '@/lib/equipe/service';

/** Profissionais (M02-F5b). Chave EQUIPE_ENABLED desligada: "não encontrado", como a página Equipes. */
export default async function Page() {
  await connection();
  if (!equipeLigada()) notFound();
  return <Profissionais />;
}
