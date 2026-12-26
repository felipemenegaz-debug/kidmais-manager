'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import AcessoAplicativo from '@/components/equipe-app/AcessoAplicativo';
import { adminFetch } from '@/lib/http/admin-fetch';
import { centavosParaCampo, lerValorEmReais } from '@/lib/equipe/dinheiro';
import { telefoneBr } from '@/lib/equipe-app/codigo';
import { erroHumano } from '@/lib/festas/ux';
import base from '@/components/festas/festa.module.css';
import type { Notas } from '@/lib/equipe-app/historico';
import { notaEscrita } from '@/lib/equipe-app/historico-texto';
import { Placar } from '@/components/equipe-app/ItemHistorico';
import HistoricoProfissional from './HistoricoProfissional';
import PedidosDeCadastro from './PedidosDeCadastro';
import RemoverDados from './RemoverDados';
import styles from './profissionais.module.css';

/**
 * Profissionais (M02-F5b): quem trabalha nas festas. Mesmo cadastro da aba Equipe da festa (GET e POST /api/admin/equipe/prestadores).
 * Aberta uma pessoa, aparecem os dados e o acesso dela ao aplicativo. Pedidos feitos pelo aplicativo ficam no topo, só para a Gestão.
 */
type Profissional = { id: string; tipo: 'PESSOA' | 'FORNECEDOR'; nome: string; telefone: string | null; funcoes: string[]; ativo: boolean; revisao: number; valorPadraoCentavos?: number | null; dadosRemovidos?: boolean };
type Resposta = { podeOperar: boolean; veValores: boolean; prestadores: Profissional[] };
type Lido = { chave: string; dados: Resposta | null; erro: string };
const ROTA = '/api/admin/equipe/prestadores';
const SEM_CONEXAO = 'Não foi possível falar com o servidor. Confira a conexão e tente de novo.';

const reais = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function Formulario({ p, veValores, aoSalvar, aoCancelar }: { p: Profissional | null; veValores: boolean; aoSalvar: (aviso: string) => void; aoCancelar: () => void }) {
  const [enviando, setEnviando] = useState(false), [erro, setErro] = useState('');
  const chave = useRef<{ corpo: string; id: string } | null>(null);
  async function salvar(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget), valor = lerValorEmReais(f.get('valor') ?? '');
    if (!valor.ok) return setErro(valor.erro);
    const corpo = { tipo: p?.tipo ?? 'PESSOA', nome: String(f.get('nome')).trim(), telefone: String(f.get('telefone')).trim() || null,
      funcoes: String(f.get('funcoes')).split(',').map(x => x.trim()).filter(Boolean), ativo: p ? f.get('ativo') === 'on' : true, ...(veValores ? { valorPadraoCentavos: valor.centavos } : {}),
      ...(p ? { acao: 'editar', id: p.id, revisao: p.revisao } : { acao: 'criar' }) };
    // A mesma tentativa repete a mesma chave: sem conexão na volta, tentar de novo não cadastra duas vezes.
    const texto = JSON.stringify(corpo);
    if (chave.current?.corpo !== texto) chave.current = { corpo: texto, id: crypto.randomUUID() };
    setEnviando(true); setErro('');
    try {
      const r = await (await adminFetch(ROTA, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...corpo, chave: chave.current.id }) })).json();
      if (r.ok) return aoSalvar(p ? 'Dados salvos.' : 'Profissional cadastrado.');
      setErro(erroHumano(r.erro ?? 'Não foi possível salvar.'));
    } catch { setErro(SEM_CONEXAO); }
    setEnviando(false);
  }
  return <form className={styles.form} onSubmit={salvar} aria-label={p ? `Alterar dados de ${p.nome}` : 'Cadastrar profissional'}>
    <label>Nome<input name="nome" required maxLength={120} defaultValue={p?.nome} /></label>
    <label>Telefone com DDD<input name="telefone" type="tel" defaultValue={telefoneBr(p?.telefone ?? null)} /></label>
    <label>Funções (separe por vírgula)<input name="funcoes" defaultValue={p?.funcoes.join(', ')} /></label>
    {veValores && <label>Valor padrão (R$, opcional)<input name="valor" inputMode="decimal" placeholder="180,50" defaultValue={centavosParaCampo(p?.valorPadraoCentavos)} /></label>}
    {p && <label className={styles.marcar}><input name="ativo" type="checkbox" defaultChecked={p.ativo} />Ativo. Inativo não recebe convites novos.</label>}
    {erro && <p className={styles.erro} role="alert">{erro}</p>}
    <div className={styles.acoes}><button className={base.destaque} disabled={enviando}>{enviando ? 'Salvando…' : 'Salvar'}</button><button type="button" className={styles.leve} disabled={enviando} onClick={aoCancelar}>Cancelar</button></div>
  </form>;
}

type Props = { /** Chave do aplicativo do freelancer ligada; sem ela, o texto não fala dele. */ comAplicativo?: boolean; /** Ficha a abrir na chegada (atalho da festa). */ pessoaInicial?: string | null; inativosInicial?: boolean };
export default function Profissionais({ comAplicativo = false, pessoaInicial = null, inativosInicial = false }: Props) {
  const [texto, setTexto] = useState(''), [busca, setBusca] = useState(''), [inativos, setInativos] = useState(inativosInicial), [vez, setVez] = useState(0);
  const [lido, setLido] = useState<Lido | null>(null), [aberto, setAberto] = useState<string | null>(pessoaInicial), [form, setForm] = useState<string | null>(null), [aviso, setAviso] = useState(''), [usam, setUsam] = useState<string[]>([]);
  const [notas, setNotas] = useState<Notas | null>(null), [vezNotas, setVezNotas] = useState(0);
  // As notas são complemento: sem elas (chave desligada, falha), a lista segue como está.
  useEffect(() => {
    let vale = true;
    void adminFetch('/api/admin/equipe/notas', { cache: 'no-store' }).then(async r => { const c = await r.json().catch(() => null); if (vale && r.ok && c?.ok) setNotas(c.data); }).catch(() => undefined);
    return () => { vale = false; };
  }, [vezNotas]);
  const mudouNota = useCallback(() => setVezNotas(n => n + 1), []);
  const comNotas = notas?.disponivel ? notas : null, notaDaPessoa = (id: string) => comNotas?.pessoas.find(p => p.id === id)?.nota;
  useEffect(() => { const t = setTimeout(() => setBusca(texto.trim()), 300); return () => clearTimeout(t); }, [texto]);
  const filtro = new URLSearchParams({ ...(busca ? { busca } : {}), ...(inativos ? { inativos: '1' } : {}) }).toString(), chave = `${filtro}#${vez}`;
  useEffect(() => {
    let vale = true;
    void adminFetch(`${ROTA}?${filtro}`, { cache: 'no-store' }).then(async r => {
      const c = await r.json().catch(() => null);
      return r.ok && c?.ok ? { dados: c.data as Resposta, erro: '' } : { dados: null, erro: r.status === 403 ? 'Você não tem acesso para ver os profissionais. Peça ajuda à Gestão.' : 'Não foi possível carregar os profissionais.' };
    }).catch(() => ({ dados: null, erro: SEM_CONEXAO })).then(r => { if (vale) setLido({ chave, ...r }); });
    return () => { vale = false; };
  }, [filtro, chave]);
  const semAcesso = useCallback((id: string) => setUsam(u => u.filter(x => x !== id)), []);
  const reler = useCallback(() => setVez(n => n + 1), []);
  // Enquanto relê, a lista anterior fica na tela: fechar o cartão aberto perderia o link recém-gerado.
  const dados = lido?.dados ?? null, atual = lido?.chave === chave;
  // Chegada pelo atalho da festa: leva a tela e o teclado até a ficha, uma vez só.
  const chegada = useRef(pessoaInicial), semPessoa = !!pessoaInicial && aberto === pessoaInicial && !busca && !aviso && atual && !!dados && !dados.prestadores.some(p => p.id === pessoaInicial);
  useEffect(() => {
    if (!dados || !chegada.current) return;
    const linha = document.getElementById(`profissional-${chegada.current}`);
    chegada.current = null;
    linha?.scrollIntoView({ block: 'start' }); linha?.focus({ preventScroll: true });
  }, [dados]);
  const salvo = (t: string) => { setForm(null); setAviso(t); reler(); };

  return <main className={base.page} data-pagina-profissionais="">
    <p><Link href="/admin/equipes">Voltar para Equipes</Link></p>
    <h1>Profissionais</h1>
    <p>Quem trabalha nas suas festas. {comAplicativo ? 'Abra uma pessoa para ver os dados e dar acesso ao aplicativo.' : 'Abra uma pessoa para ver os dados dela.'}</p>
    {aviso && <p className={base.success} role="status">{aviso}</p>}
    <PedidosDeCadastro aoMudar={reler} aoLer={setUsam} />
    {dados?.podeOperar && (form === 'novo' ? <section className={base.card}><h2>Cadastrar profissional</h2><Formulario p={null} veValores={dados.veValores} aoSalvar={salvo} aoCancelar={() => setForm(null)} /></section>
      : <button type="button" className={base.destaque} onClick={() => { setAviso(''); setForm('novo'); }}>Cadastrar profissional</button>)}
    {comNotas && <section className={base.card} aria-label="Nota do buffet"><Placar titulo="Nota do seu buffet" n={comNotas.buffet} lado="BUFFET" e={{ forte: styles.nome, nota: styles.detalhe, valor: styles.valor }} />
      <p className={styles.detalhe}>Quem trabalha com você e usa o aplicativo vê esta nota.</p></section>}
    <section className={`${base.card} ${styles.busca}`} aria-label="Busca">
      <label>Buscar<input type="search" value={texto} maxLength={60} placeholder="Nome, função ou telefone" onChange={ev => setTexto(ev.target.value)} /></label>
      <label className={styles.marcar}><input type="checkbox" checked={inativos} onChange={ev => setInativos(ev.target.checked)} />Mostrar inativos</label>
    </section>
    {!lido && <p role="status">Carregando os profissionais…</p>}
    {atual && !dados && <div className={base.warning} role="alert"><p>{lido?.erro}</p><button type="button" onClick={reler}>Tentar de novo</button></div>}
    {semPessoa && <p role="status">A pessoa que você abriu na festa não está nesta lista. Busque pelo nome ou marque Mostrar inativos.</p>}
    {dados && !dados.prestadores.length && !semPessoa && <p>{busca ? 'Ninguém encontrado com essa busca.' : 'Nenhum profissional cadastrado ainda.'}</p>}
    {dados && <ul className={styles.lista} aria-busy={!atual}>{dados.prestadores.map(p => {
      const abertoEste = aberto === p.id;
      return <li key={p.id} className={styles.item} data-aberto={abertoEste || undefined}>
        <button type="button" id={`profissional-${p.id}`} className={styles.linha} aria-expanded={abertoEste} onClick={() => { setAberto(abertoEste ? null : p.id); setForm(null); setAviso(''); }}>
          <span><span className={styles.nome}>{p.nome}</span><span className={styles.detalhe}>{p.dadosRemovidos ? 'Sem dados de contato' : p.funcoes.join(', ') || 'Função não informada'}</span></span>
          <span className={styles.lado}>{notaDaPessoa(p.id) !== undefined && <span className={styles.selo}>Nota {notaEscrita(notaDaPessoa(p.id)!)}</span>}{comNotas?.esperandoResposta.includes(p.id) && <span className={`${styles.selo} ${styles.ruim}`}>Contestação para responder</span>}{p.tipo === 'FORNECEDOR' && <span className={styles.selo}>Fornecedor</span>}{usam.includes(p.id) && <span className={styles.selo}>Usa o aplicativo</span>}{!p.ativo && <span className={styles.selo}>{p.dadosRemovidos ? 'Dados removidos' : 'Inativo'}</span>}<span className={styles.detalhe}>{abertoEste ? 'Fechar' : 'Abrir'}</span></span>
        </button>
        {abertoEste && <div className={styles.ficha}>
          {p.dadosRemovidos ? <p>Os dados saíram a pedido da pessoa ou pelo fim do prazo de guarda. Se ela voltar a trabalhar com você, faça um cadastro novo.</p> : form === p.id ? <Formulario key={p.revisao} p={p} veValores={dados.veValores} aoSalvar={salvo} aoCancelar={() => setForm(null)} /> : <>
            <p>Telefone: {p.telefone ? telefoneBr(p.telefone) : 'não informado'}</p>
            {dados.veValores && <p>Valor padrão: {p.valorPadraoCentavos == null ? 'não informado' : reais(p.valorPadraoCentavos)}</p>}
            {dados.podeOperar && <button type="button" className={styles.leve} onClick={() => setForm(p.id)}>Alterar dados</button>}
          </>}
          {p.tipo === 'PESSOA' && !p.dadosRemovidos && <AcessoAplicativo key={`${p.id}:${p.ativo}`} prestadorId={p.id} nome={p.nome} aoEncerrar={semAcesso} />}
          {/* Fornecedor sem festa como pessoa não tem histórico, e a seção some sozinha. */}
          <HistoricoProfissional prestadorId={p.id} aoMudar={mudouNota} />
          {dados.podeOperar && dados.veValores && !p.dadosRemovidos && form !== p.id && <RemoverDados key={p.revisao} prestadorId={p.id} nome={p.nome} aoRemover={t => { setAberto(null); salvo(t); }} />}
        </div>}
      </li>;
    })}</ul>}
    {dados && dados.prestadores.length >= 200 && <p>Mostrando os primeiros 200. Use a busca para achar os demais.</p>}
  </main>;
}
