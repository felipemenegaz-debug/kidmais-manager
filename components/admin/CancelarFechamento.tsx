'use client';
import { useId, useRef, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { MotivoPerda } from './oportunidades/MotivoPerda';
import styles from './CancelarFechamento.module.css';

/**
 * Cancelar fechamento (05/12/2026): a mesma janela de motivo na revisão do fechamento, na ficha do cliente ("Em
 * contratação") e em Contratos → "Para gerar". Usa a rota que já existia (POST /api/admin/fechamentos/[id]/recusar,
 * recusarPedido): só Gestão e só fechamento AGUARDANDO_CONTRATO; a regra continua no servidor.
 */
export const AVISO_SEM_CONTRATO = 'Se um contrato entrar em preparação antes da confirmação, ele também poderá ser cancelado.';
export const AVISO_COM_PREPARACAO = 'O contrato em preparação será cancelado junto com o fechamento.';
export const FALHA_CANCELAMENTO = 'Falha ao cancelar o fechamento.';
export const MENSAGEM_CANCELADO = 'Fechamento cancelado.';
/** Respostas em que a tela relê o estado: sem permissão, estado mudado ou cancelamento indisponível. */
export const STATUS_RELER = [403, 409, 503];

export type ResultadoCancelamento =
  | { ok: true; fechamentoId: string }
  | { ok: false; fechamentoId: string; status: number | null; erro: string };

/**
 * Nas listas, o botão aparece só onde o servidor oferece: `permitido` vem da rota (podeCancelarFechamento, a mesma
 * condição por empresa da revisão) e o item precisa estar AGUARDANDO_CONTRATO, com cliente e sem contrato (APROVADO é
 * recusado). O item COM contrato fica sem botão de propósito: lá o caminho é "Mais → Cancelar contratação", na tela do
 * contrato, que cuida de preparação, assinaturas e financeiro.
 */
export function podeCancelarFechamento(item: { status: string; contratoId: string | null; clienteId: string | null }, permitido: boolean) {
  return permitido && item.status === 'AGUARDANDO_CONTRATO' && item.contratoId === null && Boolean(item.clienteId);
}

export function useCancelarFechamento({ aoIniciar, aoTerminar }: {
  aoIniciar?: () => void;
  aoTerminar: (resultado: ResultadoCancelamento) => void | Promise<void>;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const gatilho = useRef<HTMLElement | null>(null);
  // Proteção contra duplo envio: vale até a tela terminar de reler depois da resposta.
  const enviando = useRef(false);
  const id = useId();
  const [alvo, setAlvo] = useState<string | null>(null);
  const [motivo, setMotivo] = useState('');
  const [observacao, setObservacao] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const completo = Boolean(motivo) && (motivo !== 'Outro' || Boolean(observacao.trim()));

  function abrir(fechamentoId: string, origem?: HTMLElement | null) {
    if (enviando.current) return;
    gatilho.current = origem ?? null;
    setAlvo(fechamentoId);
    setMotivo('');
    setObservacao('');
    dialogo.current?.showModal();
  }

  function fechar() {
    dialogo.current?.close();
    const origem = gatilho.current;
    if (origem?.isConnected) origem.focus();
  }

  async function confirmar() {
    if (!alvo || enviando.current || !completo) return;
    const fechamentoId = alvo;
    enviando.current = true;
    setOcupado(true);
    aoIniciar?.();
    let resultado: ResultadoCancelamento;
    try {
      const r = await adminFetch(`/api/admin/fechamentos/${encodeURIComponent(fechamentoId)}/recusar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ motivo, observacao: observacao.trim() }),
      });
      const body = await r.json().catch(() => null);
      resultado = r.ok
        ? { ok: true, fechamentoId }
        : { ok: false, fechamentoId, status: r.status, erro: (typeof body?.erro === 'string' && body.erro) || FALHA_CANCELAMENTO };
    } catch {
      resultado = { ok: false, fechamentoId, status: null, erro: FALHA_CANCELAMENTO };
    }
    fechar();
    try {
      await aoTerminar(resultado);
    } finally {
      setOcupado(false);
      enviando.current = false;
    }
  }

  /** A janela fica montada para o showModal; `desativado` soma o "ocupado" da tela que a usa. */
  function janela({ aviso = AVISO_SEM_CONTRATO, desativado = false }: { aviso?: string; desativado?: boolean } = {}) {
    const bloqueado = ocupado || desativado;
    const titulo = `${id}-titulo`;
    return <dialog ref={dialogo} className={styles.dialogo} aria-labelledby={titulo} onCancel={e => { if (bloqueado) e.preventDefault(); }}>
      <form onSubmit={e => { e.preventDefault(); void confirmar(); }}>
        <h2 id={titulo}>Cancelar fechamento?</h2>
        <p>O cancelamento é definitivo. O fechamento sairá da fila de contratações.</p>
        <p>{aviso}</p>
        <MotivoPerda nome={`${id}-motivo`} valor={motivo} aoMudar={setMotivo} desativado={bloqueado} />
        <label>{motivo === 'Outro' ? 'Explique o motivo' : 'Observação (opcional)'}
          <textarea maxLength={1000} required={motivo === 'Outro'} value={observacao} disabled={bloqueado} onChange={e => setObservacao(e.target.value)} />
        </label>
        <div className={styles.actions}>
          <button type="button" disabled={bloqueado} onClick={fechar}>Voltar</button>
          <button disabled={bloqueado || !completo}>Confirmar cancelamento</button>
        </div>
      </form>
    </dialog>;
  }

  return { abrir, janela, ocupado };
}
