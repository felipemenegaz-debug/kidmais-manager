'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { adminFetch } from '@/lib/http/admin-fetch';
import type { ResumoDaPorta as Resumo } from '@/lib/porta/service';

const SITUACAO = { COBRAR: 'Contagem conferida, com cobrança criada.', NAO_COBRAR: 'Contagem conferida, sem cobrança.', SEM_EXCEDENTE: 'Contagem conferida. Ninguém a mais.' };

/** Na página da festa: com chegada marcada na porta, vale a contagem dela; sem chegada (ou sem conseguir ler), o que a equipe informou à mão. */
export default function ResumoDaPorta({ festaId, informado }: { festaId: string; informado: number | null }) {
  const [r, setR] = useState<Resumo | null>(null), [falhou, setFalhou] = useState(false);
  useEffect(() => {
    let vivo = true;
    adminFetch(`/api/admin/festas/${festaId}/porta/resumo`, { cache: 'no-store' })
      .then(async x => { const j = await x.json() as { ok?: boolean; data?: Resumo | null }; if (vivo) { setR(j.ok ? j.data ?? null : null); setFalhou(!j.ok); } })
      .catch(() => { if (vivo) setFalhou(true); });
    return () => { vivo = false; };
  }, [festaId]);
  const c = r?.contagem;
  return <>{c ? <><p>Pagantes na porta: <strong>{c.pagantes}</strong></p><p>Acima do contratado: {c.contratados === null ? 'o contrato não informa quantos foram contratados' : c.acima}</p></>
    : informado !== null && <p>Acima do contratado: {informado}</p>}
    {falhou && <p role="status">Não foi possível ler a contagem da porta agora.</p>}
    {r?.podeConferir && <>{r.conferencia && <p>{r.conferencia.mudou ? 'A contagem mudou depois da conferência.' : SITUACAO[r.conferencia.decisao]}</p>}<p><Link href={`/admin/festas/${festaId}/conferir`}>{r.conferencia ? 'Ver a conferência' : 'Conferir a contagem'}</Link></p></>}</>;
}
