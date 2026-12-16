'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './LinkClienteCartao.module.css';

/**
 * O link da área na tela da equipe (AF-LK-4). O endereço só existe aqui, na memória da página, e fica preso ao id do link:
 * se o link mudou, ele some. Resposta que chega depois de outra ação, ou com a tela já fechada, é descartada sem copiar nada.
 */
export type MotivoLink = 'MOSTRAR' | 'COPIAR_LINK' | 'COPIAR_MENSAGEM';
export type LinkRecebido = { linkId: string; caminho: string | null };
/** `texto` só fica guardado quando a pessoa precisa vê-lo: pediu para mostrar, ou o navegador recusou a cópia. */
export type Entrega = { linkId: string; motivo: MotivoLink; texto: string | null };

export const mensagemPronta = (url: string) =>
  `Olá! Este é o link da área da sua festa: ${url}\nAo abrir, confirme seus dados e digite o código que chegará no seu WhatsApp. Não compartilhe este link.`;

export function useEntregaDeLink() {
  const [entrega, setEntrega] = useState<Entrega | null>(null);
  const vez = useRef(0);
  useEffect(() => () => { vez.current += 1; }, []);

  const esconder = useCallback(() => { vez.current += 1; setEntrega(null); }, []);

  const entregar = useCallback(async (motivo: MotivoLink, buscar: () => Promise<LinkRecebido | null>) => {
    const minha = ++vez.current;
    setEntrega(null);
    const recebido = await buscar();
    if (minha !== vez.current || !recebido?.caminho) return;
    const url = `${window.location.origin}${recebido.caminho}`;
    const texto = motivo === 'COPIAR_MENSAGEM' ? mensagemPronta(url) : url;
    let copiou = false;
    if (motivo !== 'MOSTRAR') {
      try {
        if (!navigator.clipboard) throw new Error('sem área de transferência');
        await navigator.clipboard.writeText(texto);
        copiou = true;
      } catch { copiou = false; }
    }
    if (minha !== vez.current) return;
    setEntrega({ linkId: recebido.linkId, motivo, texto: copiou ? null : texto });
  }, []);

  return { entrega, entregar, esconder };
}

/** Mostra o que foi entregue, só enquanto `linkId` ainda for o link em vigor. */
export function LinkNaTela({ entrega, linkId, onEsconder }: { entrega: Entrega | null; linkId: string | null | undefined; onEsconder: () => void }) {
  if (!entrega || !linkId || entrega.linkId !== linkId) return null;
  const mensagem = entrega.motivo === 'COPIAR_MENSAGEM';
  if (entrega.texto === null) return <p role="status">{mensagem ? 'Mensagem copiada.' : 'Link copiado.'}</p>;
  return <div className={styles.entregue}>
    {entrega.motivo !== 'MOSTRAR' && <p role="status">Não foi possível copiar automaticamente. Selecione o texto abaixo e copie.</p>}
    {mensagem
      ? <label>Mensagem pronta<textarea readOnly rows={4} value={entrega.texto} onFocus={(e) => e.currentTarget.select()} /></label>
      : <label>Link da área<input readOnly value={entrega.texto} onFocus={(e) => e.currentTarget.select()} /></label>}
    <button type="button" className={styles.botao} onClick={onEsconder}>Esconder</button>
  </div>;
}
