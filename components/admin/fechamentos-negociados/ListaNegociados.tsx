'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { ROTULO_SITUACAO, enderecoDaProposta } from './PropostasDaData';
import { mensagemDoErro } from './mensagens';
import { rotuloDoPedido, type PedidoDaProposta } from './pos-conclusao';
import { brl, dataCurta, instanteCurto } from './formulario';
import styles from '../revisao-fechamento.module.css';

/**
 * Fechamento negociado (etapa 3): página "Fechamentos negociados", com todas as propostas da empresa. Filtros por
 * situação, unidade e data e busca pelo nome de referência, todos aplicados no servidor (GET /api/admin/propostas-fechamento).
 * A resposta fica presa aos filtros que a pediram: trocar o filtro rápido nunca mostra a lista anterior como nova.
 *
 * r2 (Astra r1): páginas de 50 na ordem estável do servidor (mais recente primeiro); "Ver mais" continua depois da
 * última proposta mostrada, com os mesmos filtros e busca. No regime de várias unidades, o filtro oferece Todas, a
 * principal pelo nome (filtro PRINCIPAL) e as filiais pelos ids.
 */
type Item = {
  id: string; situacao: string; nomeReferencia: string; data: string | null; inicio: string | null; fim: string | null;
  unidade: { nome: string } | null; salao: { nome: string } | null; pacote: { nome: string } | null; convidados: number | null;
  valorContratoCentavos: number | null; validaAte: string | null;
  /** 186: quantas opções o orçamento tem (0 = um pacote só); os campos do item são os da recomendada ou, na concluída, da escolhida. */
  opcoes?: number;
  /** Etapa 5: situação do pedido (só nas concluídas). */
  pedido?: PedidoDaProposta | null;
};
type Lido = { chave: string; itens: Item[] | null; mensagem: string; temMais: boolean; mensagemMais: string };

const SITUACOES = ['RASCUNHO', 'EMITIDA', 'EXPIRADA', 'CONCLUIDA', 'CANCELADA'];
export const POR_PAGINA = 50;

/** Uma página: pede uma a mais para saber se há continuação, sem mostrar a sobra. */
async function lerPagina(chave: string, apos: string | null): Promise<{ itens: Item[] | null; mensagem: string; temMais: boolean }> {
  const q = new URLSearchParams(chave);
  q.set('limite', String(POR_PAGINA + 1));
  if (apos) q.set('apos', apos);
  try {
    const r = await adminFetch(`/api/admin/propostas-fechamento?${q}`, { cache: 'no-store' });
    const corpo = await r.json().catch(() => null);
    if (!r.ok || !Array.isArray(corpo?.data)) return { itens: null, mensagem: mensagemDoErro(r.status, corpo), temMais: false };
    const itens = corpo.data as Item[];
    return { itens: itens.slice(0, POR_PAGINA), mensagem: '', temMais: itens.length > POR_PAGINA };
  } catch {
    return { itens: null, mensagem: mensagemDoErro(0, null), temMais: false };
  }
}

export default function ListaNegociados() {
  const [situacao, setSituacao] = useState('');
  const [unidadeId, setUnidadeId] = useState('');
  const [data, setData] = useState('');
  const [busca, setBusca] = useState('');
  const [buscaAplicada, setBuscaAplicada] = useState('');
  const [unidades, setUnidades] = useState<Array<{ id: string; nome: string }>>([]);
  const [regime, setRegime] = useState<{ principalNome: string } | null>(null);
  const [lido, setLido] = useState<Lido | null>(null);
  const [carregandoMais, setCarregandoMais] = useState(false);

  useEffect(() => {
    let ativo = true;
    adminFetch('/api/admin/disponibilidade', { cache: 'no-store' })
      .then(async (r) => (r.ok ? await r.json() : null))
      .catch(() => null)
      .then((corpo) => {
        if (!ativo) return;
        setUnidades(Array.isArray(corpo?.unidades) ? corpo.unidades : []);
        setRegime(corpo?.regime && typeof corpo.regime.principalNome === 'string' ? corpo.regime : null);
      });
    return () => { ativo = false; };
  }, []);

  const parametros = new URLSearchParams();
  if (situacao) parametros.set('situacao', situacao);
  if (unidadeId) parametros.set('unidadeId', unidadeId);
  if (data) parametros.set('data', data);
  if (buscaAplicada.trim()) parametros.set('busca', buscaAplicada.trim());
  const chave = parametros.toString();

  useEffect(() => {
    let ativo = true;
    void lerPagina(chave, null).then((r) => { if (ativo) setLido({ chave, ...r, mensagemMais: '' }); });
    return () => { ativo = false; };
  }, [chave]);

  const atual = lido?.chave === chave ? lido : null;

  async function verMais() {
    const ultimo = atual?.itens?.at(-1);
    if (!atual || !ultimo) return;
    setCarregandoMais(true);
    const r = await lerPagina(atual.chave, ultimo.id);
    setCarregandoMais(false);
    // Só acrescenta se os filtros ainda forem os que pediram a continuação.
    setLido((anterior) => {
      if (!anterior || anterior.chave !== atual.chave || !anterior.itens) return anterior;
      if (!r.itens) return { ...anterior, mensagemMais: r.mensagem };
      const vistos = new Set(anterior.itens.map((p) => p.id));
      return { ...anterior, itens: [...anterior.itens, ...r.itens.filter((p) => !vistos.has(p.id))], temMais: r.temMais, mensagemMais: '' };
    });
  }

  // Filtro de unidade: no regime, a principal pelo nome (PRINCIPAL) e as filiais; fora dele, as unidades da empresa.
  const opcoesUnidade = regime ? [{ id: 'PRINCIPAL', nome: regime.principalNome }, ...unidades] : unidades;

  return <main className={styles.page}>
    <h1>Fechamentos negociados</h1>
    <p className={styles.intro}>Propostas com condições negociadas, enviadas à cliente por link.</p>
    <div className={styles.actions}>
      <Link href="/admin/fechamentos/negociados/novo" data-criar-negociado="">Criar fechamento negociado</Link>
    </div>
    <section className={styles.card} aria-label="Filtros">
      <label>Situação
        <select value={situacao} onChange={(e) => setSituacao(e.target.value)}>
          <option value="">Todas</option>
          {SITUACOES.map((s) => <option key={s} value={s}>{ROTULO_SITUACAO[s]}</option>)}
        </select>
      </label>
      {opcoesUnidade.length > 1 && <label>Unidade
        <select value={unidadeId} onChange={(e) => setUnidadeId(e.target.value)}>
          <option value="">Todas</option>
          {opcoesUnidade.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
        </select>
      </label>}
      <label>Data da festa
        <input type="date" value={data} onChange={(e) => setData(e.target.value)} />
      </label>
      <form onSubmit={(e) => { e.preventDefault(); setBuscaAplicada(busca); }}>
        <label>Nome de referência
          <input type="search" value={busca} maxLength={200} onChange={(e) => setBusca(e.target.value)} />
        </label>
        <button type="submit">Buscar</button>
      </form>
    </section>
    {!atual && <p className={styles.intro}>Carregando…</p>}
    {atual?.mensagem && <p className={styles.error} role="alert">{atual.mensagem}</p>}
    {atual?.itens && atual.itens.length === 0 && <p className={styles.intro}>Nenhuma proposta encontrada.</p>}
    {atual?.itens && atual.itens.length > 0 && <div className={styles.review} data-lista-negociados="">
      {atual.itens.map((p) => <section key={p.id} className={styles.card}>
        <h2>{p.nomeReferencia}</h2>
        <dl>
          <div><dt>Data e horário</dt><dd>{p.data ? `${dataCurta(p.data)}${p.inicio && p.fim ? ` · ${p.inicio}–${p.fim}` : ''}` : '-'}{p.unidade ? ` · ${p.unidade.nome}` : ''}</dd></div>
          <div><dt>Pacote</dt><dd>{p.pacote?.nome ?? '-'}{p.opcoes ? (p.situacao === 'CONCLUIDA' ? ` (escolhido entre ${p.opcoes} opções)` : ` (recomendado entre ${p.opcoes} opções)`) : ''}</dd></div>
          <div><dt>Convidados</dt><dd>{p.convidados ?? '-'}</dd></div>
          <div><dt>Valor do contrato</dt><dd>{p.valorContratoCentavos == null ? '-' : brl(p.valorContratoCentavos)}</dd></div>
          <div><dt>Situação</dt><dd>{ROTULO_SITUACAO[p.situacao] ?? p.situacao}</dd></div>
          {/* Etapa 5: para as concluídas, a situação do pedido (aguardando contrato, contrato, assinado, cancelado). */}
          {p.situacao === 'CONCLUIDA' && p.pedido && <div data-situacao-pedido={p.pedido.situacao}><dt>Pedido</dt><dd>{rotuloDoPedido(p.pedido)}</dd></div>}
          <div><dt>Validade</dt><dd>{p.validaAte ? instanteCurto(p.validaAte) : '-'}</dd></div>
        </dl>
        <div className={styles.actions}><a href={enderecoDaProposta(p.id)}>Revisar proposta</a></div>
      </section>)}
    </div>}
    {atual?.mensagemMais && <p className={styles.error} role="alert">{atual.mensagemMais}</p>}
    {atual?.itens && atual.temMais && <div className={styles.actions}>
      <button type="button" disabled={carregandoMais} onClick={() => void verMais()} data-ver-mais="">
        {carregandoMais ? 'Carregando…' : 'Ver mais'}
      </button>
    </div>}
  </main>;
}
