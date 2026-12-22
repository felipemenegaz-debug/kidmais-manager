'use client';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { erroHumano } from '@/lib/festas/ux';
import { centavosParaCampo, lerValorEmReais } from '@/lib/equipe/dinheiro';
import { desfecho, MSG_RESULTADO_INCERTO } from '@/lib/equipe/comando-pendente';
import { conferirCadastro, ehTelaAntiga, lerServicos, linkTelefone, MSG_TELA_ANTIGA_FORM, MSG_TELA_ANTIGA_LISTA, proximoPasso, quando, reais, ROTULO_SITUACAO, telefoneLegivel, textoDoEvento, type EventoTela, type Situacao } from '@/lib/fornecedores/tela';
import styles from './festa.module.css';

/**
 * Fornecedores da festa (M02-F6): quem fornece o quê nesta festa, a situação de cada item e o contato. O valor combinado só
 * aparece quando a API o devolve (Gestão) e é só informativo: não cria conta a pagar. Sem exclusão: desistiu, marca Cancelado.
 *
 * - Um envio por vez. Resultado incerto (rede, 5xx, resposta que não é da API) guarda o envio com a mesma chave: "Tentar de
 *   novo" repete sem duplicar; "Conferir o que foi salvo" recarrega. Até resolver, nenhum outro envio sai.
 * - Fornecedor novo dentro do formulário: primeiro o cadastro, depois o vínculo; se o vínculo falhar, o formulário já aponta
 *   para o cadastro criado (repetir não cria outro).
 * - O formulário abre à vista e recebe o foco no primeiro campo.
 * - Recusa por tela antiga recarrega a lista (e atualiza o formulário aberto, mantendo o que foi digitado).
 * - Muitos fornecedores ativos (`disponiveisMais`): o formulário procura no cadastro em vez de só listar.
 */

type Fornecedor = { id: string; nome: string; servicos: string[]; telefone: string; email: string | null; observacoes: string; ativo: boolean; revisao: number };
type Item = { id: string; revisao: number; item: string; situacao: Situacao; observacao: string; valorCentavos?: number | null;
  fornecedor: { id: string; nome: string; telefone: string; email: string | null; ativo: boolean } };
type Dados = { cancelada: boolean; removida: boolean; podeOperar: boolean; veValores: boolean; itens: Item[]; disponiveis: Fornecedor[]; disponiveisMais?: boolean;
  combinado?: { totalCentavos: number; semValor: number }; eventos: (EventoTela & { itemId: string | null })[] };
type FormItem = { tipo: 'item'; id?: string; revisao?: number; fornecedorId: string; novo: boolean; nome: string; servicos: string; telefone: string; email: string;
  item: string; situacao: Situacao; valor: string; observacao: string };
type FormCadastro = { tipo: 'cadastro'; id?: string; revisao?: number; nome: string; servicos: string; telefone: string; email: string; observacoes: string; ativo: boolean };
type Form = FormItem | FormCadastro;
type Envio = { fase: 'LIVRE' } | { fase: 'ENVIANDO' } | { fase: 'INCERTO'; url: string; corpo: Record<string, unknown> };
type Resposta = { ok: boolean; erro?: string; data?: Record<string, unknown> };

const SITUACOES: Situacao[] = ['COMBINADO', 'CONFIRMADO', 'ENTREGUE', 'CANCELADO'];
const PRAZO_MS = 20_000;
const semAnimacao = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export default function FestaFornecedores({ festaId }: { festaId: string }) {
  const [dados, setDados] = useState<Dados | null>(null), [erroCarga, setErroCarga] = useState(''), [carregando, setCarregando] = useState(true);
  const [form, setForm] = useState<Form | null>(null), [envio, setEnvio] = useState<Envio>({ fase: 'LIVRE' });
  const [erro, setErro] = useState(''), [nota, setNota] = useState(''), [tentativa, setTentativa] = useState(0);
  const [cadastros, setCadastros] = useState<Fornecedor[] | null>(null), [busca, setBusca] = useState(''), [inativos, setInativos] = useState(false), [erroCadastros, setErroCadastros] = useState('');
  const [procura, setProcura] = useState(''), [achados, setAchados] = useState<Fornecedor[] | null>(null), [procurando, setProcurando] = useState(false);
  const editorRef = useRef<HTMLFormElement>(null), alertaRef = useRef<HTMLDivElement>(null), inicialRef = useRef('');
  const url = `/api/admin/festas/${festaId}/equipe/fornecedores`;
  const livre = envio.fase === 'LIVRE';

  const carregar = useCallback(async (): Promise<Dados | null> => {
    try {
      const r = await adminFetch(url).then(x => x.json()) as Resposta;
      if (!r.ok) throw new Error(r.erro);
      const d = r.data as unknown as Dados;
      setDados(d); setErroCarga('');
      return d;
    } catch (e) { setErroCarga(erroHumano(e instanceof Error && e.message ? e.message : 'Não foi possível carregar os fornecedores.')); return null; }
    finally { setCarregando(false); }
  }, [url]);
  useEffect(() => {
    let ativo = true;
    adminFetch(url).then(x => x.json() as Promise<Resposta>).then(r => {
      if (!ativo) return;
      if (r.ok) { setDados(r.data as unknown as Dados); setErroCarga(''); } else setErroCarga(erroHumano(r.erro));
    }).catch(() => { if (ativo) setErroCarga('Não foi possível carregar os fornecedores.'); }).finally(() => { if (ativo) setCarregando(false); });
    return () => { ativo = false; };
  }, [url]);

  const carregarCadastros = useCallback(async (): Promise<Fornecedor[] | null> => {
    try {
      const q = new URLSearchParams({ busca: busca.trim(), ...(inativos ? { inativos: '1' } : {}) });
      const r = await adminFetch(`/api/admin/equipe/fornecedores?${q}`).then(x => x.json()) as Resposta;
      if (!r.ok) throw new Error(r.erro);
      const lista = (r.data as { fornecedores: Fornecedor[] }).fornecedores;
      setCadastros(lista); setErroCadastros('');
      return lista;
    } catch (e) { setErroCadastros(erroHumano(e instanceof Error && e.message ? e.message : 'Não foi possível carregar o cadastro.')); return null; }
  }, [busca, inativos]);

  /** Procura entre os ativos do cadastro (quando a lista do formulário não traz todos). */
  async function procurarFornecedor() {
    if (!procura.trim() || procurando) return;
    setProcurando(true);
    try {
      const r = await adminFetch(`/api/admin/equipe/fornecedores?${new URLSearchParams({ busca: procura.trim() })}`).then(x => x.json()) as Resposta;
      if (!r.ok) throw new Error(r.erro);
      setAchados((r.data as { fornecedores: Fornecedor[] }).fornecedores.filter(f => f.ativo));
    } catch (e) { setErro(erroHumano(e instanceof Error && e.message ? e.message : 'Não foi possível procurar no cadastro.')); }
    finally { setProcurando(false); }
  }

  // Formulário à vista e com foco no primeiro campo ao abrir ou trocar de alvo.
  const alvo = form ? `${form.tipo}:${form.id ?? 'novo'}` : '';
  useEffect(() => {
    if (!alvo) return;
    const el = editorRef.current;
    el?.scrollIntoView({ block: 'start', behavior: semAnimacao() ? 'auto' : 'smooth' });
    el?.querySelector<HTMLElement>('input:not([type=hidden]),select,textarea')?.focus({ preventScroll: true });
  }, [alvo]);
  useEffect(() => { if (erro || envio.fase === 'INCERTO') alertaRef.current?.scrollIntoView({ block: 'nearest', behavior: semAnimacao() ? 'auto' : 'smooth' }); }, [erro, envio.fase, tentativa]);

  /** Recusa da conferência local: o aviso volta à vista a cada tentativa, mesmo com o mesmo texto. */
  function recusar(mensagem: string) { setErro(mensagem); setTentativa(n => n + 1); }

  /** Envia um comando. Devolve os dados em sucesso; null em recusa (mensagem já mostrada) ou resultado incerto. */
  async function postar(destino: string, corpo: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    setErro(''); setNota(''); setEnvio({ fase: 'ENVIANDO' });
    const ctl = new AbortController(), prazo = setTimeout(() => ctl.abort(), PRAZO_MS);
    let status = 0, resposta: unknown = null, falhou = false;
    try {
      const r = await adminFetch(destino, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo), signal: ctl.signal });
      status = r.status; resposta = await r.json().catch(() => null);
    } catch { falhou = true; } finally { clearTimeout(prazo); }
    if ((falhou ? desfecho({ falhou: true }) : desfecho({ status, corpo: resposta })) === 'INCERTO') { setEnvio({ fase: 'INCERTO', url: destino, corpo }); return null; }
    setEnvio({ fase: 'LIVRE' });
    const r = resposta as Resposta;
    if (!r.ok && ehTelaAntiga(r.erro)) { await atualizarDepoisDeConflito(); return null; }
    if (!r.ok) { setErro(erroHumano(r.erro)); return null; }
    return r.data ?? {};
  }

  /** Outra pessoa mexeu antes: recarrega e, se houver formulário aberto, segue com a revisão nova e o que foi digitado. */
  async function atualizarDepoisDeConflito() {
    const novos = await carregar();
    const lista = cadastros ? await carregarCadastros() : null;
    const aberto = form;
    if (!aberto?.id) { setErro(aberto ? MSG_TELA_ANTIGA_FORM : MSG_TELA_ANTIGA_LISTA); return; }
    let revisao = aberto.tipo === 'item' ? novos?.itens.find(x => x.id === aberto.id)?.revisao : lista?.find(x => x.id === aberto.id)?.revisao;
    if (revisao === undefined && aberto.tipo === 'cadastro') revisao = await revisaoDoCadastro(aberto.id, aberto.nome);
    if (revisao === undefined) { setErro('Não foi possível atualizar este formulário. Feche e abra de novo.'); return; }
    setForm(f => (f && f.id === aberto.id ? { ...f, revisao } : f));
    setErro(MSG_TELA_ANTIGA_FORM);
  }

  /** Revisão atual de um cadastro fora da lista filtrada (inativado por outra pessoa, ou fora da busca digitada). */
  async function revisaoDoCadastro(id: string, nome: string): Promise<number | undefined> {
    try {
      const r = await adminFetch(`/api/admin/equipe/fornecedores?${new URLSearchParams({ inativos: '1', busca: nome.trim() })}`).then(x => x.json()) as Resposta;
      return r.ok ? (r.data as { fornecedores: Fornecedor[] }).fornecedores.find(x => x.id === id)?.revisao : undefined;
    } catch { return undefined; }
  }

  /** Fornecedor criado dentro do formulário entra na lista para o Salvar seguinte (sem cadastrar de novo). */
  function incluirDisponivel(id: string, revisao: number, f: FormItem) {
    const novo: Fornecedor = { id, nome: f.nome.trim(), servicos: lerServicos(f.servicos), telefone: f.telefone, email: null, observacoes: '', ativo: true, revisao };
    setDados(d => (d && !d.disponiveis.some(x => x.id === id) ? { ...d, disponiveis: [novo, ...d.disponiveis] } : d));
    setAchados(a => (a && !a.some(x => x.id === id) ? [novo, ...a] : a));
    setForm(atual => (atual && atual.tipo === 'item' ? { ...atual, novo: false, fornecedorId: id } : atual));
  }

  function abrir(f: Form) {
    if (!livre) return;
    if (form && JSON.stringify(form) !== inicialRef.current && !window.confirm('Descartar o que você digitou?')) return;
    inicialRef.current = JSON.stringify(f);
    setErro(''); setNota(''); setProcura(''); setAchados(null); setForm(f);
  }
  const abrirNovoItem = () => abrir({ tipo: 'item', fornecedorId: '', novo: (dados?.disponiveis.length ?? 0) === 0, nome: '', servicos: '', telefone: '', email: '',
    item: '', situacao: 'COMBINADO', valor: '', observacao: '' });
  const abrirItem = (i: Item) => abrir({ tipo: 'item', id: i.id, revisao: i.revisao, fornecedorId: i.fornecedor.id, novo: false, nome: '', servicos: '', telefone: '', email: '',
    item: i.item, situacao: i.situacao, valor: centavosParaCampo(i.valorCentavos ?? null), observacao: i.observacao });
  const abrirCadastro = (f?: Fornecedor) => abrir(f ? { tipo: 'cadastro', id: f.id, revisao: f.revisao, nome: f.nome, servicos: f.servicos.join(', '), telefone: telefoneLegivel(f.telefone),
    email: f.email ?? '', observacoes: f.observacoes, ativo: f.ativo } : { tipo: 'cadastro', nome: '', servicos: '', telefone: '', email: '', observacoes: '', ativo: true });

  async function concluir(mensagem: string) {
    setForm(null); setNota(mensagem);
    await carregar();
    if (cadastros) await carregarCadastros();
  }

  async function salvar(ev: FormEvent) {
    ev.preventDefault();
    if (!form || !livre || !dados) return;
    const falta = conferirCadastro(form);
    if (falta) { recusar(falta); return; }
    if (form.tipo === 'cadastro') {
      const corpo = { acao: form.id ? 'editar' : 'criar', chave: crypto.randomUUID(), ...(form.id ? { id: form.id, revisao: form.revisao } : {}),
        nome: form.nome, servicos: lerServicos(form.servicos), telefone: form.telefone, email: form.email, observacoes: form.observacoes, ativo: form.ativo };
      if (await postar('/api/admin/equipe/fornecedores', corpo)) await concluir(form.id ? 'Cadastro do fornecedor atualizado.' : 'Fornecedor cadastrado.');
      return;
    }
    let valorCentavos: number | null | undefined;
    if (dados.veValores) {
      const v = lerValorEmReais(form.valor);
      if (!v.ok) { recusar(v.erro); return; }
      valorCentavos = v.centavos;
    }
    let fornecedorId = form.fornecedorId;
    if (!form.id && form.novo) {
      const criado = await postar('/api/admin/equipe/fornecedores', { acao: 'criar', chave: crypto.randomUUID(), nome: form.nome, servicos: lerServicos(form.servicos),
        telefone: form.telefone, email: form.email, ativo: true });
      if (!criado || typeof criado.fornecedorId !== 'string') return;
      fornecedorId = criado.fornecedorId;
      incluirDisponivel(fornecedorId, typeof criado.revisao === 'number' ? criado.revisao : 1, form);
    }
    if (!form.id && !fornecedorId) { recusar('Escolha o fornecedor.'); return; }
    const corpo = form.id
      ? { acao: 'editar', chave: crypto.randomUUID(), id: form.id, revisao: form.revisao, item: form.item, situacao: form.situacao, observacao: form.observacao, ...(dados.veValores ? { valorCentavos } : {}) }
      : { acao: 'vincular', chave: crypto.randomUUID(), fornecedorId, item: form.item, situacao: form.situacao, observacao: form.observacao, ...(dados.veValores ? { valorCentavos } : {}) };
    if (await postar(url, corpo)) await concluir(form.id ? 'Item atualizado.' : 'Fornecedor adicionado à festa.');
  }

  async function avancar(i: Item, s: Situacao) {
    if (!livre || form) return;
    const corpo = { acao: 'editar', chave: crypto.randomUUID(), id: i.id, revisao: i.revisao, item: i.item, situacao: s, observacao: i.observacao };
    if (await postar(url, corpo)) await concluir(`${i.fornecedor.nome}: ${ROTULO_SITUACAO[s].toLowerCase()}.`);
  }

  async function tentarDeNovo() {
    if (envio.fase !== 'INCERTO') return;
    const { url: destino, corpo } = envio;
    const r = await postar(destino, corpo);
    if (!r) return;
    if (destino === url || corpo.acao === 'editar' || form?.tipo === 'cadastro') await concluir('Salvo.');
    else if (form?.tipo === 'item' && typeof r.fornecedorId === 'string') { incluirDisponivel(r.fornecedorId, typeof r.revisao === 'number' ? r.revisao : 1, form); setNota('Fornecedor cadastrado. Clique em Salvar para adicioná-lo à festa.'); }
  }
  async function conferir() {
    if (envio.fase !== 'INCERTO') return;
    if (await carregar()) { setEnvio({ fase: 'LIVRE' }); setForm(null); setNota('Confira abaixo o que foi salvo.'); if (cadastros) await carregarCadastros(); }
  }

  if (carregando && !dados) return <section className={styles.card} aria-busy="true"><h2>Fornecedores</h2><p className={styles.muted}>Carregando os fornecedores da festa…</p></section>;
  if (!dados) return <section className={`${styles.card} ${styles.fornecedores}`}><h2>Fornecedores</h2><div className={styles.warning} role="alert"><p>{erroCarga}</p>
    <div className={styles.actions}><button className={styles.primary} onClick={() => void carregar()}>Tentar de novo</button></div></div></section>;

  const leitura = !dados.podeOperar;
  const vigentes = dados.itens.filter(i => i.situacao !== 'CANCELADO');
  const set = <K extends keyof FormItem>(k: K, v: FormItem[K]) => setForm(f => (f && f.tipo === 'item' ? { ...f, [k]: v } : f));
  const setC = <K extends keyof FormCadastro>(k: K, v: FormCadastro[K]) => setForm(f => (f && f.tipo === 'cadastro' ? { ...f, [k]: v } : f));

  return <section className={styles.fornecedores} aria-labelledby="fornecedores-titulo">
    <div className={styles.card}>
      <h2 id="fornecedores-titulo">Fornecedores da festa</h2>
      <p className={styles.muted}>{vigentes.length === 0 ? 'Nenhum fornecedor combinado ainda.' : `${vigentes.length} ${vigentes.length === 1 ? 'item combinado' : 'itens combinados'} com fornecedores.`}</p>
      {dados.combinado && vigentes.length > 0 && <p><strong>{reais(dados.combinado.totalCentavos)}</strong> combinados{dados.combinado.semValor ? ` · ${dados.combinado.semValor} sem valor informado` : ''}.
        <br /><small className={styles.muted}>Só para consulta: não cria conta a pagar.</small></p>}
      {dados.cancelada && <p className={styles.warning}>Contratação cancelada: os fornecedores ficam só para consulta.</p>}
      {dados.removida && <p className={styles.warning}>Esta festa foi removida: os fornecedores ficam só para consulta.</p>}
      {!dados.cancelada && !dados.removida && leitura && <p className={styles.muted}>Você pode consultar. Para alterar, peça acesso à Gestão.</p>}
      {!leitura && !form && <div className={styles.actions}><button className={styles.primary} onClick={abrirNovoItem} disabled={!livre}>Adicionar fornecedor à festa</button></div>}
    </div>

    <div ref={alertaRef} aria-live="polite">
      {nota && <p className={styles.success}>{nota}</p>}
      {erro && <div className={styles.warning} role="alert"><p>{erro}</p></div>}
      {erroCarga && <div className={styles.warning} role="alert"><p>A lista pode estar desatualizada. {erroCarga}</p>
        <div className={styles.actions}><button onClick={() => void carregar()}>Tentar de novo</button></div></div>}
      {envio.fase === 'INCERTO' && <div className={styles.warning} role="alert"><p>{MSG_RESULTADO_INCERTO}</p>
        <div className={styles.actions}><button className={styles.primary} onClick={() => void tentarDeNovo()}>Tentar de novo</button><button onClick={() => void conferir()}>Conferir o que foi salvo</button></div></div>}
    </div>

    {form && <form ref={editorRef} className={`${styles.card} ${styles.editor} ${styles.aVista}`} onSubmit={e => void salvar(e)} aria-labelledby="fornecedores-editor">
      <h3 id="fornecedores-editor">{form.tipo === 'cadastro' ? (form.id ? 'Editar cadastro do fornecedor' : 'Cadastrar fornecedor') : form.id ? 'Editar item' : 'Adicionar fornecedor à festa'}</h3>
      <fieldset disabled={!livre}>
        {form.tipo === 'item' && !form.id && <>
          {dados.disponiveisMais && <div className={`${styles.actions} ${styles.fornecedoresBusca}`}>
            <label>Procurar fornecedor <small className={styles.muted}>(são muitos: procure pelo nome, o que fornece ou telefone)</small>
              <input value={procura} onChange={e => setProcura(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void procurarFornecedor(); } }} autoComplete="off" /></label>
            <button type="button" onClick={() => void procurarFornecedor()} disabled={procurando || !procura.trim()}>{procurando ? 'Procurando…' : 'Procurar'}</button>
          </div>}
          {achados?.length === 0 && <p className={styles.muted}>Nenhum fornecedor ativo encontrado com esse termo.</p>}
          {dados.disponiveis.length > 0 && <label>Fornecedor
            <select value={form.novo ? '__novo' : form.fornecedorId} onChange={e => { const v = e.target.value; setForm(f => (f && f.tipo === 'item' ? { ...f, novo: v === '__novo', fornecedorId: v === '__novo' ? '' : v } : f)); }} required>
              <option value="">Escolha…</option>
              {(achados ?? dados.disponiveis).map(d => <option key={d.id} value={d.id}>{d.nome}{d.servicos.length ? ` — ${d.servicos.join(', ')}` : ''}</option>)}
              <option value="__novo">+ Cadastrar fornecedor novo</option>
            </select></label>}
          {form.novo && <>
            {dados.disponiveis.length === 0 && <p className={styles.muted}>Ainda não há fornecedores cadastrados. Cadastre o primeiro aqui mesmo.</p>}
            <label>Nome do fornecedor<input value={form.nome} onChange={e => set('nome', e.target.value)} maxLength={120} required autoComplete="off" /></label>
            <label>O que fornece <small className={styles.muted}>(separe por vírgula: bolo, doces)</small><input value={form.servicos} onChange={e => set('servicos', e.target.value)} autoComplete="off" /></label>
            <label>Telefone com DDD<input value={form.telefone} onChange={e => set('telefone', e.target.value)} inputMode="tel" required autoComplete="off" /></label>
            <label>E-mail <small className={styles.muted}>(opcional)</small><input type="email" value={form.email} onChange={e => set('email', e.target.value)} autoComplete="off" /></label>
          </>}
        </>}
        {form.tipo === 'item' && form.id && <p><strong>{dados.itens.find(i => i.id === form.id)?.fornecedor.nome}</strong></p>}
        {form.tipo === 'item' && <>
          <label>O que vai fornecer nesta festa<input value={form.item} onChange={e => set('item', e.target.value)} maxLength={120} required placeholder="Ex.: bolo de 3 andares" autoComplete="off" /></label>
          <label>Situação<select value={form.situacao} onChange={e => set('situacao', e.target.value as Situacao)}>{SITUACOES.map(s => <option key={s} value={s}>{ROTULO_SITUACAO[s]}</option>)}</select></label>
          {dados.veValores && <label>Valor combinado <small className={styles.muted}>(opcional, só a Gestão vê; não cria conta a pagar)</small>
            <input value={form.valor} onChange={e => set('valor', e.target.value)} inputMode="decimal" placeholder="Ex.: 350,00" autoComplete="off" /></label>}
          <label>Observação <small className={styles.muted}>(opcional)</small><textarea value={form.observacao} onChange={e => set('observacao', e.target.value)} maxLength={500} /></label>
        </>}
        {form.tipo === 'cadastro' && <>
          <label>Nome do fornecedor<input value={form.nome} onChange={e => setC('nome', e.target.value)} maxLength={120} required autoComplete="off" /></label>
          <label>O que fornece <small className={styles.muted}>(separe por vírgula)</small><input value={form.servicos} onChange={e => setC('servicos', e.target.value)} autoComplete="off" /></label>
          <label>Telefone com DDD<input value={form.telefone} onChange={e => setC('telefone', e.target.value)} inputMode="tel" required autoComplete="off" /></label>
          <label>E-mail <small className={styles.muted}>(opcional)</small><input type="email" value={form.email} onChange={e => setC('email', e.target.value)} autoComplete="off" /></label>
          <label>Observações <small className={styles.muted}>(opcional)</small><textarea value={form.observacoes} onChange={e => setC('observacoes', e.target.value)} maxLength={500} /></label>
          {form.id && <label><input type="checkbox" checked={form.ativo} onChange={e => setC('ativo', e.target.checked)} />Ativo (inativo não aparece para novas festas)</label>}
        </>}
      </fieldset>
      <div className={styles.actions}>
        <button type="submit" className={styles.primary} disabled={!livre}>{envio.fase === 'ENVIANDO' ? 'Salvando…' : 'Salvar'}</button>
        <button type="button" onClick={() => { setForm(null); setErro(''); }} disabled={!livre}>Cancelar</button>
      </div>
    </form>}

    {dados.itens.length === 0 && !form && <div className={styles.card}><p>Nenhum fornecedor nesta festa ainda.</p>
      <p className={styles.muted}>Registre aqui quem vai trazer o bolo, os doces, a decoração ou o som, com o contato e a situação de cada um.</p></div>}

    {dados.itens.map(i => {
      const passo = !leitura ? proximoPasso(i.situacao) : null;
      return <article key={i.id} className={styles.card} aria-label={`${i.fornecedor.nome}: ${i.item}`}>
        <span className={styles.badge}>{ROTULO_SITUACAO[i.situacao]}</span>
        <h3>{i.item}</h3>
        <p><strong>{i.fornecedor.nome}</strong>{!i.fornecedor.ativo && <span className={styles.muted}> (cadastro inativo)</span>}</p>
        <p><a href={linkTelefone(i.fornecedor.telefone)}>{telefoneLegivel(i.fornecedor.telefone)}</a>{i.fornecedor.email && <> · <a href={`mailto:${i.fornecedor.email}`}>{i.fornecedor.email}</a></>}</p>
        {'valorCentavos' in i && <p>{i.valorCentavos == null ? <span className={styles.muted}>Sem valor informado</span> : <>Valor combinado: <strong>{reais(i.valorCentavos)}</strong></>}</p>}
        {i.observacao && <p className={styles.muted}>{i.observacao}</p>}
        {!leitura && <div className={styles.actions}>
          {passo && <button className={styles.primary} onClick={() => void avancar(i, passo.situacao)} disabled={!livre || !!form}>{passo.rotulo}</button>}
          <button onClick={() => abrirItem(i)} disabled={!livre}>Editar</button>
        </div>}
      </article>;
    })}

    <details className={styles.card} onToggle={e => { if ((e.target as HTMLDetailsElement).open && !cadastros) void carregarCadastros(); }}>
      <summary><strong>Fornecedores cadastrados</strong></summary>
      <p className={styles.muted}>O cadastro vale para todas as festas. Mudar o contato aqui não altera o que já foi combinado.</p>
      <form className={`${styles.actions} ${styles.fornecedoresBusca}`} onSubmit={e => { e.preventDefault(); void carregarCadastros(); }} role="search">
        <label>Buscar por nome, o que fornece ou telefone<input value={busca} onChange={e => setBusca(e.target.value)} autoComplete="off" /></label>
        <label className={styles.fornecedoresBuscaFim}><input type="checkbox" checked={inativos} onChange={e => setInativos(e.target.checked)} />Mostrar inativos</label>
        <button type="submit" className={styles.fornecedoresBuscaFim}>Buscar</button>
      </form>
      {erroCadastros && <div className={styles.warning} role="alert"><p>{erroCadastros}</p></div>}
      {cadastros === null && !erroCadastros && <p className={styles.muted}>Carregando…</p>}
      {cadastros?.length === 0 && <p className={styles.muted}>Nenhum fornecedor encontrado.</p>}
      {cadastros?.map(f => <div key={f.id} className={styles.row}>
        <p><strong>{f.nome}</strong>{!f.ativo && <span className={styles.muted}> (inativo)</span>}{f.servicos.length > 0 && <span className={styles.muted}> — {f.servicos.join(', ')}</span>}</p>
        <p>{telefoneLegivel(f.telefone)}{f.email && ` · ${f.email}`}</p>
        {!leitura && <button onClick={() => abrirCadastro(f)} disabled={!livre}>Editar cadastro</button>}
      </div>)}
      {!leitura && <div className={styles.actions}><button onClick={() => abrirCadastro()} disabled={!livre}>Cadastrar fornecedor</button></div>}
    </details>

    {dados.eventos.length > 0 && <details className={styles.card}>
      <summary><strong>Histórico</strong> <span className={styles.muted}>({dados.eventos.length})</span></summary>
      {[...dados.eventos].reverse().map((e, n) => <div key={n} className={styles.row}><p>{textoDoEvento(e)}</p>
        <p className={styles.muted}><small>{quando(e.em)}{e.usuario ? ` · ${e.usuario}` : ''}</small></p></div>)}
    </details>}
  </section>;
}
