import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import VisitasBuffet from '@/components/visitas/VisitasBuffet';
import { visitasLigadas } from '@/lib/visitas/ligada';

/** Visitas ao buffet (189, fatia 2). Chave VISITAS_ENABLED desligada: "não encontrado", como a API. */
export default async function Page() {
  await connection();
  if (!visitasLigadas()) notFound();
  return <VisitasBuffet />;
}
