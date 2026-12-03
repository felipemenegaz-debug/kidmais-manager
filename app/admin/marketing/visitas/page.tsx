import { connection } from 'next/server';
import MarketingVisitas from '@/components/admin/marketing/MarketingVisitas';
import styles from '@/components/admin/marketing/marketing.module.css';
import { configuracaoPainelVisitas, VISITAS_DESLIGADAS } from '@/lib/marketing/visitas-publico';

export default async function Page() {
  await connection();
  if (!configuracaoPainelVisitas(process.env)) {
    return <main className={styles.pagina}><p className={styles.muted}>{VISITAS_DESLIGADAS}</p></main>;
  }
  return <MarketingVisitas avisoDesligado={VISITAS_DESLIGADAS} />;
}
