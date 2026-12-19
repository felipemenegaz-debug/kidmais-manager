'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { linkNegociacao } from '@/lib/marketing/acoes-ui';
import type { ContatoLista } from '@/lib/marketing/contatos';
import { API_CONTATOS, contatoEmAberto } from './TriagemContatos';
import { EstadoCarga, enviarMarketing, useMarketing } from './comum';
import styles from './marketing.module.css';

export default function PropostaPedido({ contato, id }: { contato?: ContatoLista; id?: string }) {
  const router = useRouter();
  const [aberta, setAberta] = useState(false);
  const [erro, setErro] = useState('');
  const [abrindo, setAbrindo] = useState(false);
  const { dados, falha, carregando, recarregar } = useMarketing<{ contato: ContatoLista }>(
    aberta && id && !contato ? API_CONTATOS + '?id=' + encodeURIComponent(id) : null);
  const c = contato ?? dados?.contato;

  async function abrir(alvo: ContatoLista) {
    setAbrindo(true);
    setErro('');
    try {
      const clienteId = alvo.clienteId ?? (await enviarMarketing<{ clienteId: string }>(API_CONTATOS, { acao: 'preparar-negociacao', id: alvo.id })).clienteId;
      router.push(linkNegociacao({ ...alvo, clienteId }));
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível abrir a proposta.');
      setAbrindo(false);
    }
  }

  return <div className={styles.propostaPedido}>
    <button className={styles.fantasma} type="button" aria-expanded={aberta} disabled={abrindo} onClick={() => setAberta(!aberta)}>Iniciar proposta</button>
    {aberta && <div className={styles.propostaOpcoes}>
      <EstadoCarga carregando={carregando} falha={falha} aoTentar={recarregar} />
      {c && !carregando && !falha && (contatoEmAberto(c) ? <>
        <p>{c.clienteId ? 'A proposta será aberta para o cliente vinculado a este contato.' : 'Ao continuar, um cadastro existente poderá ser vinculado ou um cliente será criado para preparar a proposta.'}</p>
        <button className={styles.secundario} type="button" disabled={abrindo} onClick={() => void abrir(c)}>Continuar para proposta</button>
      </> : <p>O contato não está disponível para iniciar uma proposta.</p>)}
      {erro && <p role="alert">{erro}</p>}
    </div>}
  </div>;
}
