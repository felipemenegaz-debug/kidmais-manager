'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { adminFetch } from '@/lib/http/admin-fetch';
import ImportacaoReal from './ImportacaoReal';
import { verificarImportacao } from './cliente-importacao';
import styles from './importacao.module.css';

export const MENSAGEM_NAO_LIBERADA = 'A importação de contratos ainda não está liberada para a sua empresa.';
export const MENSAGEM_FALHA_VERIFICAR = 'Não foi possível verificar a importação. Tente novamente.';

/** Chave da IA desligada no ambiente ou empresa fora da liberação: texto para quem usa, não o código interno. */
const NAO_LIBERADA = new Set(['INTELIGENCIA_DESATIVADA']);

export function mensagemIndisponivel(r: { ok: true; dados: { habilitado: boolean } } | { ok: false; mensagem: string; codigo: string | null }) {
  if (r.ok || (r.codigo && NAO_LIBERADA.has(r.codigo))) return MENSAGEM_NAO_LIBERADA;
  return r.mensagem;
}

/**
 * Importar contrato antigo. Só abre a importação real quando o servidor a libera. Desligada, a tela diz isso e para:
 * não há mais o atalho para a demonstração com dados fictícios (09/12/2026), que em production mostrava sempre o mesmo
 * exemplo com o nome do arquivo escolhido e parecia a leitura de um contrato de verdade.
 */
export default function ImportacaoContrato() {
  const [modo, setModo] = useState<'verificando' | 'real' | 'indisponivel'>('verificando');
  const [erro, setErro] = useState('');
  const [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    let ativo = true;
    void verificarImportacao(adminFetch).then((r) => {
      if (!ativo) return;
      if (r.ok && r.dados.habilitado) setModo('real');
      else {
        setErro(mensagemIndisponivel(r));
        setModo('indisponivel');
      }
    }).catch(() => { if (ativo) { setErro(MENSAGEM_FALHA_VERIFICAR); setModo('indisponivel'); } });
    return () => { ativo = false; };
  }, [tentativa]);
  if (modo === 'real') return <ImportacaoReal />;
  return <main className={styles.pagina} aria-busy={modo === 'verificando'}>
    <Link href="/admin/contratos">← Contratos</Link>
    <h1>Importar contrato antigo</h1>
    {modo === 'verificando' ? <p className={styles.texto}>Verificando disponibilidade…</p> : <>
      <p className={styles.texto} role="alert">{erro}</p>
      <p className={styles.texto}>Nenhum arquivo foi lido. Enquanto isso, cadastre o contrato pela tela de Contratos ou fale com o suporte para saber quando a importação estará disponível.</p>
      <button type="button" className={styles.fantasma} onClick={() => { setModo('verificando'); setTentativa((t) => t + 1); }}>Tentar novamente</button>
    </>}
  </main>;
}
