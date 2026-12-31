import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import ListaLembretes from '@/components/lembretes/ListaLembretes';
import { lembretesLigados } from '@/lib/lembretes/servico';

/** Lembretes (fatia 1a): lista dos próximos 30 dias, sem envio. Chave LEMBRETES_ENABLED desligada: "não encontrado", como a API. */
export default async function Page() {
  await connection();
  if (!lembretesLigados()) notFound();
  return <ListaLembretes />;
}
