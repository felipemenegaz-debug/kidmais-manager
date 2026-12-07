import { redirect } from 'next/navigation';

/** "Importar documentos" passou a ser a área Documentos (07/12/2026): o endereço antigo leva ao mesmo documento. */
export default async function Page({ searchParams }: { searchParams: Promise<{ documento?: string | string[] }> }) {
  const { documento } = await searchParams;
  redirect(documento === 'tabela' || documento === 'festa' ? `/admin/configuracoes/documentos?documento=${documento}` : '/admin/configuracoes/documentos');
}
