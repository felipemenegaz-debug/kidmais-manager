'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { PedidoLembrete } from '@/lib/lembretes/pausas';
import type { LembreteDaTela } from '@/lib/lembretes/servico';
import styles from './lembretes.module.css';

export type AcaoComDialogo = { tipo: 'pausar' | 'liberar'; linha: LembreteDaTela };

/** "Não enviar" (só a mensagem ou a família) e "Liberar lembrete" (exige dizer que conferiu o Pix). Abre ao montar. */
export function DialogoLembrete({ acao, detalhe, gravando, desatualizada, aoFechar, aoConfirmar }: {
  acao: AcaoComDialogo; detalhe: string; gravando: boolean; desatualizada: boolean; aoFechar: () => void; aoConfirmar: (pedido: PedidoLembrete) => void;
}) {
  const { tipo, linha } = acao;
  const caixa = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [alcance, setAlcance] = useState<'MENSAGEM' | 'FAMILIA'>('MENSAGEM');
  /** Uma por abertura da janela: o mesmo pedido repetido pela rede é reconhecido pelo servidor. */
  const [operacao] = useState(() => crypto.randomUUID());
  const [conferi, setConferi] = useState(false);
  useEffect(() => {
    // Fechado pela tecla Esc ou por Voltar, o foco volta ao botão que abriu.
    const origem = document.activeElement as HTMLElement | null;
    const d = caixa.current;
    d?.showModal();
    return () => { d?.close(); if (origem?.isConnected) origem.focus(); };
  }, []);
  const pausar = tipo === 'pausar';
  return <dialog ref={caixa} className={styles.dialogo} aria-labelledby={`${id}-t`} onCancel={(e) => { e.preventDefault(); if (!gravando) aoFechar(); }}>
    <form onSubmit={(e) => {
      e.preventDefault();
      if (gravando || desatualizada) return;
      if (pausar) aoConfirmar(alcance === 'FAMILIA' ? { acao: 'pausar', operacao, alcance, clienteId: linha.clienteId } : { acao: 'pausar', operacao, alcance, chaves: linha.chaves });
      else if (conferi && linha.liberar) aoConfirmar({ acao: 'liberar', ...linha.liberar });
    }}>
      <h2 id={`${id}-t`}>{pausar ? 'Não enviar' : 'Liberar lembrete'}</h2>
      <p className={styles.quemDialogo}><strong>{linha.familia}</strong><br />{detalhe}</p>
      {pausar ? <fieldset disabled={gravando}>
        <legend>O que pausar?</legend>
        <label><input type="radio" name={`${id}-alcance`} checked={alcance === 'MENSAGEM'} onChange={() => setAlcance('MENSAGEM')} />Só esta mensagem</label>
        <label><input type="radio" name={`${id}-alcance`} checked={alcance === 'FAMILIA'} onChange={() => setAlcance('FAMILIA')} />Todas as mensagens desta família, até eu ligar de novo</label>
      </fieldset> : <>
        <p className={styles.explica}>Confira no Asaas se o Pix desta parcela foi pago. Se foi, volte e registre o pagamento em Contas a receber. Liberar não registra pagamento.</p>
        <label><input type="checkbox" checked={conferi} disabled={gravando} onChange={(e) => setConferi(e.target.checked)} />Conferi, e o dinheiro não entrou.</label>
      </>}
      {desatualizada && !gravando && <p className={styles.explica} role="alert">A lista pode estar desatualizada. Volte e atualize antes de decidir.</p>}
      <div className={styles.acoes}>
        <button type="submit" disabled={gravando || desatualizada || (!pausar && !conferi)}>{gravando ? 'Salvando…' : pausar ? 'Não enviar' : 'Liberar lembrete'}</button>
        <button type="button" className={styles.leve} disabled={gravando} onClick={aoFechar}>Voltar</button>
      </div>
    </form>
  </dialog>;
}
