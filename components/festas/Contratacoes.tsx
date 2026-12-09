'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { adminFetch } from '@/lib/http/admin-fetch';
import type { Contratacao as ContratacaoBase } from '@/lib/fechamentos/contratacoes';
import type { ResumoReserva } from '@/lib/contratos/reservas/situacao';
import { LinhaReserva } from '@/components/admin/LinhaReserva';

type Contratacao = ContratacaoBase & { reserva?: ResumoReserva };
import { formatarFormaPagamento, formatarMoeda } from '@/lib/contratos/documento/formatters';
import OrigemPainel from '@/components/admin/marketing/OrigemPainel';
import { MENSAGEM_CANCELADO, podeCancelarFechamento, useCancelarFechamento } from '@/components/admin/CancelarFechamento';
import { urlContratosDaCliente } from '@/components/admin/contrato-url';
import styles from './festa.module.css';

/** `mostrarOrigem`: no perfil do cliente, cada negociação mostra e permite informar a própria origem (Marketing, básico do CRM). */
export default function Contratacoes({ clienteId, onTotal, mostrarOrigem = false }: { clienteId?: string; onTotal?: (total: number) => void; mostrarOrigem?: boolean }) {
    const [itens, setItens] = useState<Contratacao[] | null>(null);
    const [erro, setErro] = useState('');
    const [tentativa, setTentativa] = useState(0);
    const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
    // Cancelar fechamento (05/12/2026): sai do cartão na hora e a lista é relida do servidor. O botão só aparece com a
    // permissão que a rota calcula (podeCancelarFechamento, a mesma condição por empresa da revisão).
    const [podeCancelar, setPodeCancelar] = useState(false);
    const [relendo, setRelendo] = useState(false);
    const avisoRef = useRef<HTMLParagraphElement>(null);
    const cancelamento = useCancelarFechamento({
        aoIniciar: () => setAviso(null),
        aoTerminar: (resultado) => {
            if (resultado.ok) {
                setItens(atual => atual?.filter(item => item.id !== resultado.fechamentoId) ?? atual);
                setAviso({ tipo: 'ok', texto: MENSAGEM_CANCELADO });
            } else setAviso({ tipo: 'erro', texto: resultado.erro });
            setRelendo(true);
            setTentativa(v => v + 1);
        },
    });
    // O cartão com o botão some; o foco vai para o aviso de confirmação.
    useEffect(() => { if (aviso?.tipo === 'ok') avisoRef.current?.focus(); }, [aviso]);
    useEffect(() => {
        let ativo = true, sequencia = 0;
        async function carregar() {
            const atual = ++sequencia;
            try {
                const response = await adminFetch('/api/admin/fechamentos/contratacoes' + (clienteId ? `?clienteId=${encodeURIComponent(clienteId)}` : ''));
                const body = await response.json();
                if (!response.ok || !body.ok) throw Error(body.erro || 'Não foi possível carregar as contratações.');
                if (ativo && atual === sequencia) { setItens(body.data.itens); setPodeCancelar(body.data.podeCancelarFechamento === true); setErro(''); onTotal?.(body.data.total); }
            } catch (error) {
                if (ativo && atual === sequencia) setErro(error instanceof Error ? error.message : 'Não foi possível carregar as contratações.');
            } finally {
                if (ativo && atual === sequencia) setRelendo(false);
            }
        }
        void carregar();
        const atualizar = () => { void carregar(); };
        window.addEventListener('focus', atualizar);
        const timer = window.setInterval(atualizar, 30000);
        return () => { ativo = false; window.clearInterval(timer); window.removeEventListener('focus', atualizar); };
    }, [clienteId, onTotal, tentativa]);
    return <section className={styles.contratacoes} aria-label="Contratações em andamento">
        {/* F5 (D-F5-2): todos os contratos da cliente, inclusive assinados e cancelados, na lista de Contratos. */}
        {clienteId && <p><Link href={urlContratosDaCliente(clienteId)}>Ver todos os contratos desta cliente</Link></p>}
        {aviso?.tipo === 'ok' && <p role="status" tabIndex={-1} ref={avisoRef}>{aviso.texto}</p>}
        {aviso?.tipo === 'erro' && <p role="alert" className={styles.warning}>{aviso.texto}</p>}
        {erro && <div role="alert" className={styles.warning}>{erro} <button type="button" onClick={() => setTentativa(v => v + 1)}>Atualizar contratações</button></div>}
        {!erro && itens === null && <p role="status">Carregando contratações…</p>}
        {!erro && itens?.length === 0 && <p>Nenhuma contratação em andamento.</p>}
        {!erro && itens && <ContratacoesLista itens={itens} mostrarOrigem={mostrarOrigem} aoCancelar={podeCancelar ? cancelamento.abrir : undefined} cancelando={cancelamento.ocupado || relendo}/>}
        {cancelamento.janela()}
    </section>;
}

/**
 * `aoCancelar`: só chega com a permissão do servidor; aí "Cancelar fechamento" aparece no item AGUARDANDO_CONTRATO, com
 * cliente e sem contrato. `cancelando`: botões desligados enquanto o cancelamento envia ou relê.
 */
export function ContratacoesLista({ itens, mostrarOrigem = false, aoCancelar, cancelando = false }: { itens: Contratacao[]; mostrarOrigem?: boolean; aoCancelar?: (fechamentoId: string, gatilho: HTMLElement) => void; cancelando?: boolean }) {
    return <div className={styles.grid}>{itens.map(item => <article className={styles.card} key={item.id}>
            <p className={styles.customer}>Cliente</p><h3>{item.cliente}</h3>
            {item.clienteStatus === 'INATIVO' && <small>Cliente arquivado/inativo</small>}
            <p>{new Date(item.data + 'T12:00:00Z').toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })} • {item.inicio.slice(0, 5)}–{item.fim.slice(0, 5)}</p>
            <p>{item.pacote} • {item.convidados} convidados</p>
            <p><strong data-tom={item.tomSituacao} className={item.tomSituacao === 'alerta' ? styles.situacaoAlerta : undefined}>{item.situacao}</strong></p>
            {item.reserva && <p><LinhaReserva r={item.reserva} /></p>}
            {item.valorContratual !== null && <p>Valor contratual: {formatarMoeda(Number(item.valorContratual))}</p>}
            {item.formaPagamento && <p>{formatarFormaPagamento(item.formaPagamento)}</p>}
            <p>Criado em {new Date(item.criadoEm).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</p>
            <p>Próximo passo: {item.proximoPasso}</p>
            <div className={styles.actions}><Link className={styles.button} href={item.acao.href}>{item.acao.titulo}</Link>
                {item.revisarProposta && <Link href={item.revisarProposta.href} data-revisar-proposta="">{item.revisarProposta.titulo}</Link>}
                {aoCancelar && podeCancelarFechamento(item, true) && <button type="button" disabled={cancelando} onClick={e => aoCancelar(item.id, e.currentTarget)}>Cancelar fechamento</button>}
                {item.acessoPublico && <Link href={item.acessoPublico}>Abrir acesso público do cliente</Link>}</div>
            {mostrarOrigem && <OrigemPainel alvoTipo="FECHAMENTO" alvoId={item.id} />}
        </article>)}</div>;
}
