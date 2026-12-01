import ListaPorta from '@/components/convites/ListaPorta';
// Lista da porta (F0): só leitura; a permissão é conferida na API (FESTA_CONSULTAR), como no editor do convite.
export default async function Page({ params }: { params: Promise<{ festaId: string }> }) {
  const { festaId } = await params; return <ListaPorta key={festaId} festaId={festaId} />;
}
