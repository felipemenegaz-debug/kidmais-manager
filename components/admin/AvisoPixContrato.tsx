'use client';
import Link from 'next/link';
import { useEffect, useId, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { reaisDe } from '@/lib/financeiro/calculos';
import type { LinhaPix } from './PixAConfirmar';
import { motivoParaConferir } from './pix-a-confirmar-texto';
import styles from './financeiro.module.css';

type Linha = Pick<LinhaPix, 'linhaId' | 'tipo' | 'numeroParcela' | 'totalParcelas' | 'valorCentavos' | 'evidencias' | 'cobrancaEstado' | 'sugestao'>;
const pronta = (l: Linha) => l.tipo === 'PRONTO' && l.sugestao !== null;
const lista = <Link href="/admin/financeiro/contas-receber">Ver em Contas a receber</Link>;

/**
 * Aviso no contrato e na festa: há Pix deste contrato esperando a equipe em Contas a receber (chegou e falta confirmar, foi
 * devolvido depois de confirmado...). Só avisa e leva à lista; nada é resolvido aqui. Sem linha aberta, não aparece.
 */
export default function AvisoPixContrato({ contratoId }: { contratoId: string }) {
  const titulo = useId();
  const [lido, setLido] = useState<{ contratoId: string; linhas: Linha[] | null } | null>(null);
  useEffect(() => {
    if (!contratoId) return;
    let ativo = true;
    adminFetch(`/api/admin/financeiro/pix-a-confirmar?limite=100&contrato=${encodeURIComponent(contratoId)}`)
      .then(async (r) => {
        const corpo: { ok?: boolean; data?: { linhas: Linha[] } } | null = await r.json().catch(() => null);
        // Recusa (sessão, assinatura, permissão): a própria tela já explica. Qualquer outra falha = não verificado.
        if ([401, 402, 403].includes(r.status)) return [];
        return corpo?.ok && corpo.data ? corpo.data.linhas : null;
      })
      .catch(() => null)
      .then((linhas) => { if (ativo) setLido({ contratoId, linhas }); });
    return () => { ativo = false; };
  }, [contratoId]);

  // A resposta de outro contrato nunca aparece neste. A região viva fica sempre na tela, para o leitor de tela anunciar a chegada.
  const linhas = lido?.contratoId === contratoId ? lido.linhas : [];
  return <div role="status">{linhas === null
    ? <p className={styles.pixAvisoFalha}>Não foi possível verificar se há Pix deste contrato para conferir. {lista}</p>
    : linhas.length > 0 && <section className={styles.pixAviso} aria-labelledby={titulo}>
      <h2 id={titulo}>{linhas.every(pronta) ? 'Há Pix deste contrato para confirmar' : 'Há Pix deste contrato para conferir'}</h2>
      <ul>{linhas.map((l) => <li key={l.linhaId}>Parcela {l.numeroParcela} de {l.totalParcelas} · {pronta(l)
        ? `${reaisDe(l.sugestao!.valorCentavos)}: O Pix chegou e falta confirmar o recebimento.`
        : `${reaisDe(l.valorCentavos)}: ${motivoParaConferir(l.evidencias, l.cobrancaEstado)}`}</li>)}</ul>
      <p>Este aviso não muda os valores do contrato. {lista}</p>
    </section>}</div>;
}
