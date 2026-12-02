'use client';

import { useEffect, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { formatarInstanteSP } from '@/lib/pre-reserva/apresentacao-admin';
import styles from './RevisaoComercial.module.css';

type Comprovante = {
  id: string; enviadoEm: string; aceiteSequencia: number; tipo: string; tamanho: number;
  conferidoEm: string | null; conferidoPor: string | null; alertas: Array<'ARQUIVO_REPETIDO' | 'OFERTA_ANTERIOR'>;
};
type Lista = { disponivel: false } | { disponivel: true; aceiteAtual: number | null; frase: string; comprovantes: Comprovante[] };

async function lerLista(base: string): Promise<Lista | null> {
  try {
    const resposta = await adminFetch(base);
    const json = await resposta.json();
    return resposta.ok && json.ok ? json.data as Lista : null;
  } catch {
    return null;
  }
}

const ROTULO_ALERTA = { ARQUIVO_REPETIDO: 'Arquivo repetido', OFERTA_ANTERIOR: 'Oferta anterior' } as const;

function tamanhoLegivel(bytes: number) {
  return bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// Comprovantes enviados pela família (plano r3.1, 145). Busca própria: se falhar ou a 145 não estiver instalada,
// o bloco some e o formulário de confirmação do sinal segue como hoje. Nada aqui preenche o formulário.
export function ComprovantesDoSinal({ fechamentoId }: { fechamentoId: string }) {
  const [lista, setLista] = useState<Lista | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [erro, setErro] = useState('');
  const base = `/api/admin/fechamentos/${encodeURIComponent(fechamentoId)}/comprovantes`;

  useEffect(() => {
    let vivo = true;
    void lerLista(base).then(dados => { if (vivo) setLista(dados); });
    return () => { vivo = false; };
  }, [base]);

  async function baixar(c: Comprovante) {
    setErro('');
    setOcupado(c.id);
    try {
      const resposta = await adminFetch(`${base}/${encodeURIComponent(c.id)}/arquivo`);
      if (!resposta.ok) throw new Error('Não foi possível baixar o comprovante.');
      const nome = /filename="([^"]+)"/.exec(resposta.headers.get('content-disposition') ?? '')?.[1] ?? 'comprovante';
      const url = URL.createObjectURL(await resposta.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = nome;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível baixar o comprovante.');
    } finally {
      setOcupado(null);
    }
  }

  async function marcar(c: Comprovante) {
    setErro('');
    setOcupado(c.id);
    try {
      const resposta = await adminFetch(`${base}/${encodeURIComponent(c.id)}/conferido`, { method: 'POST' });
      const json = await resposta.json().catch(() => ({}));
      if (!resposta.ok && resposta.status !== 409) throw new Error(json.erro ?? 'Não foi possível marcar como conferido.');
      setLista(await lerLista(base));
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível marcar como conferido.');
    } finally {
      setOcupado(null);
    }
  }

  if (!lista || !lista.disponivel || lista.comprovantes.length === 0) return null;
  return <div data-bloco="comprovantes-do-sinal">
    <h3>Comprovantes enviados pela família</h3>
    {erro && <p role="alert">{erro}</p>}
    <ul>
      {lista.comprovantes.map(c => <li key={c.id}>
        <strong>Aceite nº {c.aceiteSequencia}</strong> · enviado em {formatarInstanteSP(c.enviadoEm)} · {tamanhoLegivel(c.tamanho)}
        {c.alertas.map(a => <p key={a} role="note"><strong>{ROTULO_ALERTA[a]}.</strong> {lista.frase}.</p>)}
        {c.conferidoEm
          ? <p>Marcado como conferido{c.conferidoPor ? ` por ${c.conferidoPor}` : ''} em {formatarInstanteSP(c.conferidoEm)}.</p>
          : null}
        <div className={styles.actions}>
          <button type="button" disabled={ocupado !== null} onClick={() => void baixar(c)}>Baixar comprovante</button>
          {!c.conferidoEm && <button type="button" disabled={ocupado !== null} onClick={() => void marcar(c)}>Marcar como conferido</button>}
        </div>
      </li>)}
    </ul>
  </div>;
}
