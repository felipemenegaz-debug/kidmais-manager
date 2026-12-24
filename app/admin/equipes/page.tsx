import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import ListaEquipes from '@/components/equipes/ListaEquipes';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { equipeLigada } from '@/lib/equipe/service';

/** Equipes (M02-F1b): próximas festas e a equipe de cada uma. Chave EQUIPE_ENABLED desligada: "não encontrado", como a API. */
export default async function Page() {
  await connection();
  if (!equipeLigada()) notFound();
  return <ListaEquipes comAplicativo={appLigado()} />;
}
