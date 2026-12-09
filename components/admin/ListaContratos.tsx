'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { adminFetch } from '@/lib/http/admin-fetch';
import type { Filtro, FinanceiroLista, ItemLista } from '@/lib/contratos/services/lista-contratos';
import type { Contratacao } from '@/lib/fechamentos/contratacoes';
import type { ResumoReserva } from '@/lib/contratos/reservas/situacao';
import { LinhaReserva } from './LinhaReserva';
import { dataPorExtenso, tituloFesta } from './contrato-tela';
import { PREFIXO_IMPORTADO, type AbaLista } from './contrato-url';
import { MENSAGEM_CANCELADO, podeCancelarFechamento, useCancelarFechamento } from './CancelarFechamento';
import styles from './contratos-ux.module.css';

/**
 * Lista de contratos com busca no servidor, filtros com contagem, páginas de 50 por cursor e abas de fechamentos
 * para gerar contrato e de importados em conferência.
 */
type Importado = { id: string; nome: string | null; data_evento: string | null; pacote: string | null; convidados: number | null };
type ParaGerar = Pick<Contratacao, 'id' | 'cliente' | 'data' | 'inicio' | 'fim' | 'pacote' | 'convidados' | 'situacao' | 'clienteId' | 'status' | 'contratoId'> & { acao: Pick<Contratacao['acao'], 'href'>; revisarProposta?: Contratacao['revisarProposta'] };
type ItemComReserva = ItemLista & { reserva?: ResumoReserva };
type Pagina = { itens: ItemComReserva[]; proximoCursor: string | null; contagens: Record<Filtro, number>; importados: Importado[]; paraGerar: ParaGerar[]; podeCancelarFechamento?: boolean; cliente?: { id: string; nome: string | null } };
type Aba = AbaLista;
const ABAS: Array<[Aba, string]> = [['proximas', 'Próximas festas'], ['para-gerar', 'Para gerar'], ['aguardando', 'Aguardando assinatura'], ['alteracao', 'Com alteração'], ['todas', 'Todas'], ['canceladas', 'Canceladas'], ['importados', 'Importados em conferência']];
const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const centavos = (v: string) => reais(Number(BigInt(v)) / 100);
const dataFechamento = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long', timeZone: 'UTC' });
function Pagamento({ f }: { f: FinanceiroLista }) {
  if (f.tipo === 'CONFERIR') return <span className={styles.chipAlerta}>Conferir pagamentos</span>;
  if (f.tipo === 'SEM_ASSINATURA') return <span className={styles.discreto}>—</span>;
  if (f.encerrada) return <span className={styles.discreto}>Cobrança encerrada · recebido {centavos(f.recebido)}</span>;
  const obrigacao = BigInt(f.obrigacao), recebido = BigInt(f.recebido);
  const largura = obrigacao > 0n ? Math.min(100, Number((recebido * 100n) / obrigacao)) : recebido > 0n ? 100 : 0;
  return <span className={styles.pagamentoLinha}><span className={styles.barraPagamento} role="img" aria-label={`Recebido ${centavos(f.recebido)} de ${centavos(f.obrigacao)}`}><span style={{ width: `${largura}%` }} /></span><span className={styles.discreto}>{centavos(f.recebido)} de {centavos(f.obrigacao)} · a cobrar {centavos(f.aCobrar)}</span></span>;
}

/**
 * `filtroInicial` vem da URL e `buscaInicial` da memória de `ContratoAdmin`; `onFiltro` avisa a troca, para voltar à lista
 * como estava. Se esses valores mudarem com a lista montada (ex.: item "Contratos" do menu), são reaplicados durante o render.
 */
/**
 * F5: o selo de cada contrato vem pronto do servidor (`situacaoDoContrato`, o mesmo da ficha da cliente e do topo da tela
 * do contrato). `clienteId` (D-F5-2) prende a lista à cliente vinda da ficha; `onLimparCliente` volta para todos.
 */
export default function ListaContratos({ onAbrir, filtroInicial = 'proximas', buscaInicial = '', onFiltro, clienteId = null, onLimparCliente }: { onAbrir(selecao: string): void; filtroInicial?: Aba; buscaInicial?: string; onFiltro?(aba: Aba, busca: string): void; clienteId?: string | null; onLimparCliente?(aba: Aba, busca: string): void }) {
  const [aba, setAba] = useState<Aba>(filtroInicial), [texto, setTexto] = useState(buscaInicial), [busca, setBusca] = useState(buscaInicial);
  const [pagina, setPagina] = useState<Pagina | null>(null), [mais, setMais] = useState(false);
  const [estado, setEstado] = useState<'carregando' | 'ok' | 'erro'>('carregando'), [erro, setErro] = useState('');
  const [daUrl, setDaUrl] = useState({ aba: filtroInicial, busca: buscaInicial, clienteId });
  if (daUrl.aba !== filtroInicial || daUrl.busca !== buscaInicial || daUrl.clienteId !== clienteId) {
    setDaUrl({ aba: filtroInicial, busca: buscaInicial, clienteId });
    // F5 (P3 do Astra): trocar a cliente descarta a página anterior, para as abas não mostrarem contagens de outra cliente
    // enquanto carrega nem ao lado de um erro.
    if (daUrl.clienteId !== clienteId) setPagina(null);
    if (filtroInicial !== aba || buscaInicial !== busca || daUrl.clienteId !== clienteId) { setEstado('carregando'); setAba(filtroInicial); setBusca(buscaInicial); setTexto(buscaInicial); }
  }
  // Só a resposta do último pedido é aplicada (troca rápida de filtro ou busca).
  const pedido = useRef(0);
  // Cancelar fechamento (05/12/2026), na aba "Para gerar": a linha sai na hora e a lista é relida do servidor. O botão só
  // aparece com podeCancelarFechamento da rota (a mesma condição por empresa da revisão).
  const [recarga, setRecarga] = useState(0), [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  // Releitura depois do cancelamento: se falhar, a página atual continua na tela e só o erro aparece.
  const [relendo, setRelendo] = useState(false), [erroReleitura, setErroReleitura] = useState('');
  const releitura = useRef(false), avisoRef = useRef<HTMLParagraphElement>(null);
  const cancelamento = useCancelarFechamento({
    aoIniciar: () => { setAviso(null); setErroReleitura(''); },
    aoTerminar: (resultado) => {
      if (resultado.ok) {
        setPagina((atual) => atual && { ...atual, paraGerar: atual.paraGerar.filter((i) => i.id !== resultado.fechamentoId) });
        setAviso({ tipo: 'ok', texto: MENSAGEM_CANCELADO });
      } else setAviso({ tipo: 'erro', texto: resultado.erro });
      releitura.current = true;
      setRelendo(true);
      setRecarga((v) => v + 1);
    },
  });
  // A linha com o botão some; o foco vai para o aviso de confirmação.
  useEffect(() => { if (aviso?.tipo === 'ok') avisoRef.current?.focus(); }, [aviso]);
  async function ler(filtro: Filtro, termo: string, cursor: string | null, cliente: string | null) {
    const q = new URLSearchParams({ filtro }); if (termo) q.set('busca', termo); if (cursor) q.set('cursor', cursor); if (cliente) q.set('clienteId', cliente);
    const r = await adminFetch(`/api/admin/contratos/lista?${q}`), b = await r.json().catch(() => null);
    if (!r.ok || !b?.ok) throw new Error(r.status === 400 ? 'Use de 2 a 80 caracteres, ou uma data como 20/04/2027.' : b?.erro || 'Não foi possível carregar os contratos.');
    return b.data as Pagina;
  }
  const filtroDaAba = (a: Aba): Filtro => (a === 'importados' || a === 'para-gerar' ? 'todas' : a);
  useEffect(() => {
    const n = ++pedido.current;
    const reler = releitura.current;
    releitura.current = false;
    ler(filtroDaAba(aba), busca, null, clienteId).then((p) => { if (n === pedido.current) { setPagina(p); setEstado('ok'); setErroReleitura(''); setRelendo(false); } })
      .catch((e: Error) => {
        if (n !== pedido.current) return;
        if (reler) setErroReleitura(e.message); else { setErro(e.message); setEstado('erro'); }
        setRelendo(false);
      });
  }, [aba, busca, recarga, clienteId]);
  function trocarAba(a: Aba) { if (a !== aba) { setEstado('carregando'); setAviso(null); setErroReleitura(''); setAba(a); onFiltro?.(a, busca); } }
  function aplicarBusca(termo: string) { const t = termo.trim(); if (t !== busca) { setEstado('carregando'); setBusca(t); onFiltro?.(aba, t); } }
  async function carregarMais() {
    if (!pagina?.proximoCursor) return;
    const n = ++pedido.current; setMais(true);
    try { const p = await ler(filtroDaAba(aba), busca, pagina.proximoCursor, clienteId); if (n === pedido.current) setPagina({ ...pagina, proximoCursor: p.proximoCursor, itens: [...pagina.itens, ...p.itens] }); }
    catch (e) { if (n === pedido.current) { setErro((e as Error).message); setEstado('erro'); } }
    finally { setMais(false); }
  }
  const contagem = (a: Aba) => {
    if (!pagina) return null;
    if (a === 'para-gerar') return pagina.paraGerar.length;
    if (a === 'importados') return pagina.importados.length;
    return pagina.contagens[a];
  };
  return <section aria-label="Lista de contratos" className={styles.lista}>
    <div className={styles.listaTopo}>
      <form role="search" className={styles.busca} onSubmit={(e) => { e.preventDefault(); aplicarBusca(texto); }}>
        <input aria-label="Buscar contrato" placeholder="Cliente, aniversariante ou data (20/04/2027)" value={texto} maxLength={80} onChange={(e) => setTexto(e.target.value)} />
        <button type="submit">Buscar</button>
        {busca && <button type="button" onClick={() => { setTexto(''); aplicarBusca(''); }}>Limpar</button>}
      </form>
      <Link className={styles.importarContrato} href="/clientes?acao=fechamento">Novo contrato</Link>
    </div>
    <div className={styles.chips} role="group" aria-label="Filtrar contratos">{ABAS.map(([id, rotulo]) => { const n = contagem(id); return <button key={id} type="button" aria-pressed={aba === id} onClick={() => trocarAba(id)}>{rotulo}{n != null ? ` · ${n}` : ''}</button>; })}</div>
    {clienteId && <p role="status" className={styles.notice}>Contratos de {pagina?.cliente?.id === clienteId ? pagina.cliente.nome ?? 'cliente não encontrada nesta empresa' : 'uma cliente'}{onLimparCliente && <> · <button type="button" className={styles.documentButton} onClick={() => onLimparCliente(aba, busca)}>Ver todos os contratos</button></>}</p>}
    {aviso?.tipo === 'ok' && <p role="status" tabIndex={-1} ref={avisoRef}>{aviso.texto}</p>}
    {aviso?.tipo === 'erro' && <p role="alert" className={styles.notice}>{aviso.texto}</p>}
    {erroReleitura && <p role="alert" className={styles.notice}>{erroReleitura}</p>}
    {estado === 'erro' && <p role="alert" className={styles.notice}>{erro}</p>}
    {estado === 'carregando' && <p role="status">Carregando contratos…</p>}
    {estado === 'ok' && pagina && (aba === 'para-gerar'
      ? (pagina.paraGerar.length ? <ul className={styles.listaItens}>{pagina.paraGerar.map((i) => <li key={i.id} className={styles.linhaContrato}>
          <span><strong>{i.cliente}</strong><span className={styles.discreto}>{dataFechamento.format(new Date(i.data))} · {i.inicio.slice(0, 5)}–{i.fim.slice(0, 5)} · {i.pacote} · {i.convidados} convidados</span></span>
          <span className={styles.chip}>{i.situacao}</span>
          <span className={styles.actions}><Link className={styles.importarContrato} href={i.acao.href} prefetch={false}>Gerar contrato</Link>
            {i.revisarProposta && <Link className={styles.documentButton} href={i.revisarProposta.href} prefetch={false} data-revisar-proposta="">{i.revisarProposta.titulo}</Link>}
            {podeCancelarFechamento(i, pagina.podeCancelarFechamento === true) && <button type="button" className={styles.documentButton} disabled={cancelamento.ocupado || relendo} onClick={(e) => cancelamento.abrir(i.id, e.currentTarget)}>Cancelar fechamento</button>}</span>
        </li>)}</ul>
        : <p className={styles.discreto}>{busca ? 'Nenhum fechamento encontrado para esta busca.' : 'Nenhum fechamento esperando contrato.'}</p>)
      : aba === 'importados'
      ? (pagina.importados.length ? <ul className={styles.listaItens}>{pagina.importados.map((i) => <li key={i.id}><button type="button" className={styles.linhaContrato} onClick={() => onAbrir(`${PREFIXO_IMPORTADO}${i.id}`)}>
          <span><strong>{i.nome ?? 'Contratante não informado'}</strong><span className={styles.discreto}>{[i.data_evento ? dataPorExtenso(i.data_evento) : 'Data não informada', i.pacote, i.convidados != null ? `${i.convidados} convidados` : null].filter(Boolean).join(' · ')}</span></span>
          <span className={styles.chip}>Importado — em conferência</span><span className={styles.discreto}>sem valores até a integração</span></button></li>)}</ul>
        : <p className={styles.discreto}>Nenhum contrato importado em conferência.</p>)
      : (pagina.itens.length ? <>
        <ul className={styles.listaItens}>{pagina.itens.map((i) => { const t = tituloFesta({ contratante: { nomeCompleto: i.contratante ?? 'Contratante não informado' }, aniversariante: { nome: i.aniversariante, idadeNoEvento: i.idade } }), s = i.selo;
          return <li key={i.id}><button type="button" className={styles.linhaContrato} onClick={() => onAbrir(i.id)}>
            <span><strong>{t.titulo}{t.idade ? ` · ${t.idade}` : ''}</strong><span className={styles.discreto}>{[t.aniversariante ? i.contratante : null, i.dataEvento ? dataPorExtenso(i.dataEvento) : i.dataInvalida ? 'Conferir data' : 'Data não informada', i.pacote, i.convidados != null ? `${i.convidados} convidados` : null].filter(Boolean).join(' · ')}</span>{i.reserva && <LinhaReserva r={i.reserva} />}</span>
            <span className={s.tom === 'alerta' ? styles.chipAlerta : styles.chip}>{s.texto}</span>
            <Pagamento f={i.financeiro} />
            <strong className={styles.valorLinha}>{i.valor != null && i.financeiro.tipo !== 'CONFERIR' && !i.referencia.diagnostico ? reais(i.valor) : '—'}</strong>
          </button></li>; })}</ul>
        {pagina.proximoCursor && <button type="button" disabled={mais} onClick={() => void carregarMais()}>{mais ? 'Carregando…' : 'Carregar mais'}</button>}
      </> : <p className={styles.discreto}>{busca ? 'Nenhum contrato encontrado para esta busca.' : 'Nenhum contrato neste filtro.'}</p>))}
    {cancelamento.janela()}
  </section>;
}
