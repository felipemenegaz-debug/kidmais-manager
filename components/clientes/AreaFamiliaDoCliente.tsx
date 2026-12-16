'use client';
import Link from 'next/link';
import LinkClienteCartao, { cartaoDisponivel, useLinkCliente } from '@/components/area-familia/LinkClienteCartao';
import styles from './Clientes.module.css';

/**
 * Área da família na ficha (D-LC-8): o link do cliente e as festas com a área aberta. Aparelhos, segundo responsável e
 * avisos ficam no painel de cada festa. Sem a função ligada, ou para quem não é da gestão, a seção não aparece.
 */
export default function AreaFamiliaDoCliente({ clienteId }: { clienteId: string }) {
  const vinculo = useLinkCliente(clienteId);
  if (!vinculo.erro && !cartaoDisponivel(vinculo)) return null;
  const festas = vinculo.estado?.festasAbertas ?? [];
  return <article className={`${styles.profileCard} ${styles.fullWidth}`}>
    <div className={styles.cardLabel}>Área da família</div>
    <div style={{ fontSize: 13 }}><LinkClienteCartao vinculo={vinculo} /></div>
    {festas.length > 0 && <>
      <p style={{ marginTop: 14 }}>Festas com a área aberta:</p>
      <ul className={styles.detailBullets}>
        {festas.map((f) => <li key={f.id}>
          <Link className={styles.cardLink} style={{ display: 'inline', margin: 0 }} href={`/admin/festas/${f.id}`}>
            {f.data.slice(0, 10).split('-').reverse().join('/')}{f.aniversariante ? ` · ${f.aniversariante}` : ''}
          </Link>
        </li>)}
      </ul>
    </>}
  </article>;
}
