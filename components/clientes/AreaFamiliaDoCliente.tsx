'use client';
import Link from 'next/link';
import LinkClienteCartao, { cartaoDisponivel, useLinkCliente } from '@/components/area-familia/LinkClienteCartao';
import type { EstadoLinkCliente } from '@/lib/area-familia/link-cliente';
import styles from './Clientes.module.css';
import area from './AreaFamiliaDoCliente.module.css';

const dia = (iso: string, ano?: 'numeric') => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: ano });
// Data AAAA-MM-DD sem fuso (new Date('AAAA-MM-DD') é meia-noite UTC, o dia anterior em São Paulo).
const diaDaFesta = (d: string) => d.slice(0, 10).split('-').reverse().join('/');

function motivo({ semArea, areaEncerradaEm }: EstadoLinkCliente): string | null {
  switch (semArea) {
    case 'SEM_CONTRATO': return 'Este cliente ainda não tem contrato. A área da família fica disponível depois que o contrato for assinado.';
    case 'CONTRATO_CANCELADO': return 'O contrato deste cliente foi cancelado. A área da família fica disponível quando houver um novo contrato assinado.';
    case 'CONTRATO_NAO_ASSINADO': return 'Há um contrato deste cliente ainda sem assinatura. A área da família abre depois da assinatura.';
    case 'AREA_ENCERRADA': return `A área da família deste cliente foi encerrada depois da última festa${areaEncerradaEm ? `, em ${dia(areaEncerradaEm, 'numeric')}` : ''}. Ela volta a abrir quando houver uma nova festa contratada.`;
    case 'SEM_FESTA_VALIDA': return 'O contrato deste cliente está assinado, mas não há uma festa ativa ligada a ele. A área da família abre quando houver uma festa ativa.';
    case 'PRAZO_ENCERRADO': return 'O prazo da área da família terminou para o contrato deste cliente. Ela fica disponível quando houver uma nova festa com contrato assinado.';
    default: return null;
  }
}

/** Por que não há link do cliente aqui; null quando o cartão do link vale para este cadastro. */
function semLinkUnico({ recuperacao }: EstadoLinkCliente): string | null {
  if (recuperacao === 'CADASTRO_MESCLADO') return 'Este cadastro foi juntado a outro: o link da família é gerado no painel de cada festa.';
  if (recuperacao === 'INDISPONIVEL' || recuperacao === 'SEM_SEGREDO') return 'O link único do cliente não está disponível neste ambiente: o link é gerado no painel de cada festa.';
  return null;
}

/**
 * Área da família na ficha (D-LC-8): se a área está ativa, em quais festas, e o motivo quando não está; mais o link do
 * cliente. Aparelhos, segundo responsável e avisos ficam no painel de cada festa. Para quem não é da gestão, ou com a área
 * da família desligada, não há estado e a seção não aparece.
 */
export default function AreaFamiliaDoCliente({ clienteId }: { clienteId: string }) {
  const vinculo = useLinkCliente(clienteId);
  const { estado, erro } = vinculo;
  if (!erro && !estado) return null;
  const festas = estado?.festasAbertas ?? [];
  const ativa = festas.length > 0;
  const aviso = estado && !ativa ? motivo(estado) : null;
  const semLink = estado && semLinkUnico(estado);
  // Sem festa aberta e sem link gerado, o aviso já diz tudo. O cartão do link fica sempre no mesmo lugar da árvore: a
  // releitura não pode apagar o que ele está mostrando.
  const comCartao = erro !== '' || (cartaoDisponivel(vinculo) && (ativa || estado?.link != null));
  return <article className={`${styles.profileCard} ${styles.fullWidth}`}>
    <div className={styles.cardLabel}>Área da família</div>
    {estado && <span className={ativa ? styles.completeBadge : styles.neutralBadge}>{ativa ? 'Área da família ativa' : 'Sem área da família ativa'}</span>}
    {aviso && <p className={area.aviso}>{aviso}</p>}
    {ativa && <ul className={area.festas}>
      {festas.map((f) => {
        const nome = `${diaDaFesta(f.data)}${f.aniversariante ? ` · ${f.aniversariante}` : ''}`;
        return <li key={f.id}>
          <div><strong>{nome}</strong><span>aberta até {dia(f.fechaEm)}</span></div>
          <Link className={styles.secondaryButton} href={`/admin/festas/${f.id}`} aria-label={`Abrir a área nesta festa: ${nome}`}>Abrir a área nesta festa</Link>
        </li>;
      })}
    </ul>}
    {semLink && <p className={area.nota}>{semLink}</p>}
    {comCartao && <div className={area.link}><LinkClienteCartao vinculo={vinculo} /></div>}
  </article>;
}
