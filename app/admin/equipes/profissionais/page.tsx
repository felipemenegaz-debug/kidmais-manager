import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import Profissionais from '@/components/equipes/Profissionais';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { equipeLigada } from '@/lib/equipe/service';

const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Profissionais (M02-F5b). Chave EQUIPE_ENABLED desligada: "não encontrado", como a página Equipes.
 * ?pessoa=<id> (atalho da lista dentro da festa) já abre a ficha; &inativos=1 inclui quem está inativo na lista.
 */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  if (!equipeLigada()) notFound();
  const { pessoa, inativos } = await searchParams, id = typeof pessoa === 'string' && ID.test(pessoa) ? pessoa.toLowerCase() : null;
  return <Profissionais key={id ?? ''} comAplicativo={appLigado()} pessoaInicial={id} inativosInicial={inativos === '1'} />;
}
