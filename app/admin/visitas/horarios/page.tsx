import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import HorariosVisita from '@/components/visitas/HorariosVisita';
import { visitasLigadas } from '@/lib/visitas/ligada';

/** Horários de visita e de degustação (189, fatia 2). Chave VISITAS_ENABLED desligada: "não encontrado", como a API. */
export default async function Page() {
  await connection();
  if (!visitasLigadas()) notFound();
  return <HorariosVisita />;
}
