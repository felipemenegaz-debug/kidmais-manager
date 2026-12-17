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

/**
 * Começa a cópia ainda dentro do clique, com o texto prometido: o Safari recusa a cópia iniciada depois da resposta do
 * servidor. Promessa recusada não copia nada. Devolve null onde o navegador não aceita texto prometido.
 */
function iniciarCopia(texto: Promise<string>): Promise<boolean> | null {
  const blob = texto.then((t) => new Blob([t], { type: 'text/plain' }));
  blob.catch(() => undefined);
  try {
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) return null;
    return navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]).then(() => true, () => false);
  } catch { return null; }
}

async function copiarPronto(texto: string): Promise<boolean> {
  try {
    if (!navigator.clipboard) return false;
    await navigator.clipboard.writeText(texto);
    return true;
  } catch { return false; }
}

export function useEntregaDeLink() {
  const [entrega, setEntrega] = useState<Entrega | null>(null);
  const vez = useRef(0);
  useEffect(() => () => { vez.current += 1; }, []);

  const esconder = useCallback(() => { vez.current += 1; setEntrega(null); }, []);

  const entregar = useCallback(async (motivo: MotivoLink, buscar: () => Promise<LinkRecebido | null>) => {
    const minha = ++vez.current;
    setEntrega(null);
    const resposta = buscar().then((recebido) => {
      if (minha !== vez.current || !recebido?.caminho) return null;
      const url = `${window.location.origin}${recebido.caminho}`;
      return { linkId: recebido.linkId, texto: motivo === 'COPIAR_MENSAGEM' ? mensagemPronta(url) : url };
    });
    const copia = motivo === 'MOSTRAR' ? null : iniciarCopia(resposta.then((r) => {
      if (!r) throw new Error('resposta descartada');
      return r.texto;
    }));
    const recebido = await resposta;
    if (!recebido) return;
    let copiou = false;
    if (motivo !== 'MOSTRAR') {
      copiou = (await copia) ?? false;
      if (!copiou && minha === vez.current) copiou = await copiarPronto(recebido.texto);
    }
    if (minha !== vez.current) return;
    setEntrega({ linkId: recebido.linkId, motivo, texto: copiou ? null : recebido.texto });
  }, []);

  return { entrega, entregar, esconder };
}

/**
 * Mostra o que foi entregue, só enquanto `linkId` ainda for o link em vigor. A região de aviso fica sempre montada, para o
 * leitor de tela anunciar a troca do texto; ao esconder, o foco fica no bloco em vez de se perder.
 */
export function LinkNaTela({ entrega, linkId, aviso = '', onEsconder }: {
  entrega: Entrega | null; linkId: string | null | undefined; aviso?: string; onEsconder: () => void;
}) {
  const vale = entrega && linkId && entrega.linkId === linkId ? entrega : null;
  const mensagem = vale?.motivo === 'COPIAR_MENSAGEM';
  const copia = !vale || vale.motivo === 'MOSTRAR' ? ''
    : vale.texto !== null ? 'Não foi possível copiar automaticamente. Selecione o texto abaixo e copie.'
    : mensagem ? 'Mensagem copiada.' : 'Link copiado.';
  return <div className={styles.entregue} data-link-entregue="" role="group" aria-label="Entrega do link" tabIndex={-1}>
    <div role="status">{[aviso, copia].filter(Boolean).join(' ')}</div>
    {vale && vale.texto !== null && <>
      {mensagem
        ? <label>Mensagem pronta<textarea readOnly rows={4} value={vale.texto} onFocus={(e) => e.currentTarget.select()} /></label>
        : <label>Link da área<input readOnly value={vale.texto} onFocus={(e) => e.currentTarget.select()} /></label>}
      <button type="button" className={styles.botao} onClick={(e) => { e.currentTarget.closest<HTMLElement>('[data-link-entregue]')?.focus(); onEsconder(); }}>Esconder</button>
    </>}
  </div>;
}
