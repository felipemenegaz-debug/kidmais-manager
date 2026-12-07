import Documentos, { documentoDaUrl } from '@/components/admin/Documentos';

export default async function Page({ searchParams }: { searchParams: Promise<{ documento?: string | string[] }> }) {
  const { documento } = await searchParams;
  return <Documentos documento={documentoDaUrl(documento)} />;
}
