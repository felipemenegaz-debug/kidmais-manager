'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { dialogo } from '@/components/JanelaConfirmacao';
import { deveConfirmarSaida } from '@/components/admin/modelo-contrato/protegerSaida';
import { adminFetch } from '@/lib/http/admin-fetch';
import { localSaoPaulo } from '@/lib/equipe/domain';
import { centavosParaCampo, lerValorEmReais } from '@/lib/equipe/dinheiro';
import { calcularEquipe, descreverTurno } from '@/lib/equipe/regra-calculo';
import { LIMITES_REGRA, RegraInvalida, regraParaCalculo, salvarRegraSchema, validarRegra } from '@/lib/equipe/regra-schema';
import base from '@/components/festas/festa.module.css';
import styles from './regra.module.css';

/**
 * Regra de equipe por pacote (M02-F1c.1). A Gestão diz, para cada pacote, quantas pessoas de cada função a festa pede em
 * cada faixa de convidados, com a folga antes e depois e o valor de referência. A prévia usa o MESMO cálculo que a sugestão
 * na festa vai usar (lib/equipe/regra-calculo.ts). Quem não é Gestão só consulta, sem valores. Nada aqui cria vaga.
 */
type Pacote = { id: string; nome: string; codigo: string | null; ativo: boolean; temRegra: boolean; revisao: number; faixas: number };
type Lista = { disponivel: boolean; podeEditar: boolean; veValores: boolean; pacotes: Pacote[] };
type FuncaoLida = { chave: string; rotulo: string; minutosAntes: number; minutosDepois: number; valorCentavos: number | null };
type RegraLida = { revisao: number; funcoes: FuncaoLida[]; faixas: Array<{ de: number; ate: number; quantidades: Array<{ chave: string; quantidade: number }> }> };
type Detalhe = { disponivel: boolean; podeEditar: boolean; veValores: boolean; regra: RegraLida | null };

type FuncaoForm = { id: string; rotulo: string; antes: string; depois: string; valor: string };
type FaixaForm = { id: string; de: string; ate: string; qtd: Record<string, string> };
type Form = { revisao: number; funcoes: FuncaoForm[]; faixas: FaixaForm[] };

let seq = 0;
const novoId = () => `n${++seq}`;
const MSG_INDISPONIVEL = 'A regra de equipe ainda não está disponível neste ambiente.';
const MSG_SEM_ACESSO = 'Você não tem acesso para ver a regra de equipe. Peça ajuda à Gestão.';
export const MSG_SEM_ACESSO_GRAVAR = 'Só a Gestão altera a regra de equipe. Peça ajuda à Gestão.';
export const MSG_SEM_CONEXAO = 'Não foi possível falar com o servidor. Confira a conexão e tente de novo.';
export const MSG_CONVIDADOS_INTEIRO = 'Informe o número de convidados como número inteiro.';
/**
 * O título da janela do painel é também o rótulo do botão de confirmar (dialogo.confirmar em JanelaConfirmacao.ts):
 * por isso é uma ação, sem interrogação (r3, P3 do Fable).
 */
export const TITULO_DESCARTAR = 'Descartar alterações';
export const MSG_DESCARTAR_PACOTE = 'A regra deste pacote tem alterações que não foram salvas. Trocar de pacote descarta o que foi digitado.';
export const MSG_DESCARTAR_SAIDA = 'A regra deste pacote tem alterações que não foram salvas. Sair desta página descarta o que foi digitado.';

async function pedir<T>(url: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; status: number; erro: string }> {
  try {
    const r = await adminFetch(url, { cache: 'no-store', ...init });
    const corpo = await r.json().catch(() => null);
    if (!r.ok || !corpo?.ok) {
      const leitura = !init?.method;
      // 403 e 503 em linguagem do buffet (a mensagem do servidor fala de capacidade e de migration), na leitura e na gravação.
      if (r.status === 403) return { ok: false, status: 403, erro: leitura ? MSG_SEM_ACESSO : MSG_SEM_ACESSO_GRAVAR };
      if (r.status === 503) return { ok: false, status: 503, erro: MSG_INDISPONIVEL };
      return { ok: false, status: r.status, erro: typeof corpo?.erro === 'string' ? corpo.erro : 'Não foi possível carregar a regra de equipe.' };
    }
    return { ok: true, data: corpo.data as T };
  } catch {
    // Sem rede o navegador lança "Failed to fetch" (em inglês): a tela mostra sempre a frase do buffet (r2, P3-1 do QA).
    return { ok: false, status: 0, erro: MSG_SEM_CONEXAO };
  }
}

function paraForm(regra: RegraLida | null): Form {
  if (!regra) return { revisao: 0, funcoes: [], faixas: [] };
  const funcoes = regra.funcoes.map((f) => ({ id: novoId(), chave: f.chave, rotulo: f.rotulo, antes: String(f.minutosAntes), depois: String(f.minutosDepois), valor: centavosParaCampo(f.valorCentavos) }));
  const idPorChave = new Map(funcoes.map((f) => [f.chave, f.id]));
  return {
    revisao: regra.revisao,
    funcoes: funcoes.map((f) => ({ id: f.id, rotulo: f.rotulo, antes: f.antes, depois: f.depois, valor: f.valor })),
    faixas: regra.faixas.map((fx) => ({ id: novoId(), de: String(fx.de), ate: String(fx.ate),
      qtd: Object.fromEntries(fx.quantidades.map((q) => [idPorChave.get(q.chave) ?? '', String(q.quantidade)])) })),
  };
}

/** Só dígitos (r2, P3-3 do QA): "1e1", "0x10", "+5", "1.5" e vazio não são número de campo. */
const numero = (t: string) => (/^\d+$/.test(t.trim()) ? Number(t.trim()) : NaN);

/** Monta o envio e confere com as mesmas regras do servidor. Devolve o envio ou a primeira mensagem para o buffet. */
function montar(pacoteId: string, f: Form, veValores: boolean) {
  const funcoes = [];
  for (const fn of f.funcoes) {
    const antes = numero(fn.antes), depois = numero(fn.depois);
    if (!fn.rotulo.trim()) return { erro: 'Dê um nome a cada função (ex.: Monitor, Garçom).' };
    if (!Number.isInteger(antes) || !Number.isInteger(depois) || antes < 0 || depois < 0 || antes > LIMITES_REGRA.folgaMinutos || depois > LIMITES_REGRA.folgaMinutos) {
      return { erro: `${fn.rotulo}: a folga antes e depois vai de 0 a ${LIMITES_REGRA.folgaMinutos} minutos.` };
    }
    let valorCentavos: number | null = null;
    if (veValores) {
      const v = lerValorEmReais(fn.valor);
      if (!v.ok) return { erro: `${fn.rotulo}: ${v.erro}` };
      valorCentavos = v.centavos;
    }
    funcoes.push({ rotulo: fn.rotulo, minutosAntes: antes, minutosDepois: depois, valorCentavos });
  }
  const faixas = [];
  for (const fx of f.faixas) {
    const de = numero(fx.de), ate = numero(fx.ate);
    if (!Number.isInteger(de) || !Number.isInteger(ate) || de < 0 || ate < 0) return { erro: 'Preencha o início e o fim de cada faixa com números inteiros de convidados.' };
    const quantidades = [];
    for (const [i, fn] of f.funcoes.entries()) {
      const t = fx.qtd[fn.id] ?? '';
      if (t.trim() === '') continue;
      const q = numero(t);
      if (!Number.isInteger(q) || q < 0 || q > LIMITES_REGRA.quantidadePorFuncao) return { erro: `Faixa ${fx.de} a ${fx.ate}: a quantidade de ${fn.rotulo || 'cada função'} vai de 0 a ${LIMITES_REGRA.quantidadePorFuncao}.` };
      quantidades.push({ funcao: i, quantidade: q });
    }
    faixas.push({ de, ate, quantidades });
  }
  const envio = { pacoteId, revisao: f.revisao, funcoes, faixas };
  const lido = salvarRegraSchema.safeParse(envio);
  if (!lido.success) return { erro: 'Confira os campos: há algum número fora do limite.' };
  try { return { envio, regra: validarRegra(lido.data) }; }
  catch (e) { if (e instanceof RegraInvalida) return { erro: e.message }; throw e; }
}

/** Hoje em São Paulo, não no fuso do navegador (r2, P3-4 do Fable): o cálculo é sempre em America/Sao_Paulo. */
const hojeLocal = () => localSaoPaulo(new Date()).slice(0, 10);
const nomeDaFaixa = (fx: FaixaForm) => `Faixa de ${fx.de.trim() || '?'} a ${fx.ate.trim() || '?'} convidados`;
const reais = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function RegraEquipe() {
  const [tentativa, setTentativa] = useState(0);
  const [lista, setLista] = useState<{ chave: number; dados: Lista | null; erro: string } | null>(null);
  const [pacoteId, setPacoteId] = useState('');
  const [detalhe, setDetalhe] = useState<{ chave: string; pacoteId: string; dados: Detalhe | null; erro: string } | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  /** Formulário como veio do servidor (serializado): diferente do atual = alteração não salva (r2, P2 do Fable). */
  const [formLido, setFormLido] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string; recarregar?: boolean } | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [exemplo, setExemplo] = useState({ convidados: '40', data: hojeLocal(), inicio: '14:00', fim: '18:00' });
  const router = useRouter();

  useEffect(() => {
    let ativo = true;
    void pedir<Lista>('/api/admin/equipe/regras').then((r) => {
      if (!ativo) return;
      setLista({ chave: tentativa, dados: r.ok ? r.data : null, erro: r.ok ? '' : r.erro });
      if (r.ok && r.data.pacotes.length) setPacoteId((atual) => atual && r.data.pacotes.some((p) => p.id === atual) ? atual : r.data.pacotes[0].id);
    });
    return () => { ativo = false; };
  }, [tentativa]);

  const chaveDetalhe = `${pacoteId}#${tentativa}`;
  useEffect(() => {
    if (!pacoteId) return;
    let ativo = true;
    void pedir<Detalhe>(`/api/admin/equipe/regras?pacoteId=${encodeURIComponent(pacoteId)}`).then((r) => {
      if (!ativo) return;
      const lido = r.ok ? paraForm(r.data.regra) : null;
      setDetalhe({ chave: chaveDetalhe, pacoteId, dados: r.ok ? r.data : null, erro: r.ok ? '' : r.erro });
      setForm(lido);
      setFormLido(lido ? JSON.stringify(lido) : null);
    });
    return () => { ativo = false; };
  }, [pacoteId, chaveDetalhe]);

  // Recarregar depois de salvar (r2, P3-2 do Fable): os dados anteriores ficam na tela até a resposta chegar; "Carregando"
  // só na primeira leitura, depois de um erro ou ao trocar de pacote.
  const dadosLista = lista ? lista.dados : null;
  const carregandoLista = !lista || (lista.chave !== tentativa && !lista.dados);
  const atualDetalhe = detalhe && detalhe.pacoteId === pacoteId && (detalhe.chave === chaveDetalhe || detalhe.dados) ? detalhe : null;
  const atualizando = !!atualDetalhe && atualDetalhe.chave !== chaveDetalhe;
  const podeEditar = !!atualDetalhe?.dados?.podeEditar;
  const veValores = !!atualDetalhe?.dados?.veValores;
  // Enquanto salva e enquanto a regra é relida depois de salvar, os campos da regra ficam travados: o que fosse digitado
  // nesse intervalo seria trocado pela releitura (r3, P3 do Fable).
  const editavel = podeEditar && !salvando && !atualizando;
  const pacote = dadosLista?.pacotes.find((p) => p.id === pacoteId) ?? null;
  const alterado = !!atualDetalhe?.dados && !!form && formLido !== null && JSON.stringify(form) !== formLido;

  const montado = useMemo(() => (form && pacoteId ? montar(pacoteId, form, veValores) : null), [form, pacoteId, veValores]);
  const previa = useMemo(() => {
    if (!montado || !('regra' in montado) || !montado.regra) return null;
    const t = exemplo.convidados.trim();
    // Convidados com vírgula, ponto ou sinal (r2, P3-3 do Fable): pede número inteiro, em vez de "não informado".
    if (t !== '' && !/^\d+$/.test(t)) return { ok: false as const, mensagem: MSG_CONVIDADOS_INTEIRO };
    return calcularEquipe({ pacoteId, convidados: t === '' ? null : Number(t), data: exemplo.data || null,
      horaInicio: exemplo.inicio || null, horaFim: exemplo.fim || null, regra: form!.faixas.length || form!.funcoes.length ? regraParaCalculo(pacoteId, montado.regra) : null });
  }, [montado, exemplo, pacoteId, form]);

  // Alteração não salva (r2, P2 do Fable): qualquer link interno da página (inclusive "Voltar às equipes" e o menu)
  // pergunta antes de sair, como no Modelo de contrato; fechar ou recarregar a aba usa o aviso do navegador.
  useEffect(() => {
    if (!alterado) return;
    const aoClicar = (ev: MouseEvent) => {
      const a = (ev.target as Element | null)?.closest?.('a');
      const destino = deveConfirmarSaida({
        defaultPrevented: ev.defaultPrevented, button: ev.button, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, shiftKey: ev.shiftKey, altKey: ev.altKey,
        ancora: a ? { href: a.getAttribute('href') ?? '', target: a.getAttribute('target') ?? '', download: a.hasAttribute('download'), semProtecao: a.closest('[data-sem-protecao]') != null } : null,
      }, true, window.location);
      if (!destino) return;
      ev.preventDefault();
      ev.stopPropagation();
      void dialogo.confirmar(TITULO_DESCARTAR, MSG_DESCARTAR_SAIDA, undefined, a as HTMLElement | null).then((sair) => { if (sair) router.push(destino); });
    };
    const aoSair = (ev: BeforeUnloadEvent) => { ev.preventDefault(); ev.returnValue = ''; };
    document.addEventListener('click', aoClicar, true);
    window.addEventListener('beforeunload', aoSair);
    return () => { document.removeEventListener('click', aoClicar, true); window.removeEventListener('beforeunload', aoSair); };
  }, [alterado, router]);

  async function trocarPacote(novo: string, gatilho: HTMLElement | null) {
    if (novo === pacoteId) return;
    if (alterado && !(await dialogo.confirmar(TITULO_DESCARTAR, MSG_DESCARTAR_PACOTE, undefined, gatilho))) return;
    setAviso(null);
    setPacoteId(novo);
  }

  const mudar = (f: (atual: Form) => Form) => { setAviso(null); setForm((atual) => (atual ? f(atual) : atual)); };
  const mudarFuncao = (id: string, campo: keyof FuncaoForm, valor: string) => mudar((a) => ({ ...a, funcoes: a.funcoes.map((fn) => (fn.id === id ? { ...fn, [campo]: valor } : fn)) }));
  const mudarFaixa = (id: string, campo: 'de' | 'ate', valor: string) => mudar((a) => ({ ...a, faixas: a.faixas.map((fx) => (fx.id === id ? { ...fx, [campo]: valor } : fx)) }));
  const mudarQtd = (faixa: string, funcao: string, valor: string) => mudar((a) => ({ ...a, faixas: a.faixas.map((fx) => (fx.id === faixa ? { ...fx, qtd: { ...fx.qtd, [funcao]: valor } } : fx)) }));

  async function salvar() {
    if (!montado || !('envio' in montado) || !montado.envio) { setAviso({ tipo: 'erro', texto: montado && 'erro' in montado && montado.erro ? montado.erro : 'Confira os campos.' }); return; }
    const enviado = form;
    setSalvando(true); setAviso(null);
    const r = await pedir<{ revisao: number }>('/api/admin/equipe/regras', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(montado.envio) });
    setSalvando(false);
    if (!r.ok) { setAviso({ tipo: 'erro', texto: r.status === 503 ? MSG_INDISPONIVEL : r.erro, recarregar: r.status === 409 }); return; }
    setAviso({ tipo: 'ok', texto: 'Regra salva.' });
    // O que foi salvo passa a ser o lido (r3, P3 do Fable): até a releitura chegar, sair ou trocar de pacote não pergunta.
    if (enviado) setFormLido(JSON.stringify(enviado));
    setTentativa((n) => n + 1);
  }

  return <main className={[base.page, styles.pagina].join(' ')} data-pagina-regra-equipe="">
    <Link href="/admin/equipes">Voltar às equipes</Link>
    <h1>Regra de equipe</h1>
    <p>Para cada pacote, quantas pessoas de cada função a festa precisa, conforme o número de convidados. A regra só sugere: nada é criado sozinho na festa.</p>

    {carregandoLista ? <p role="status">Carregando os pacotes…</p>
      : !dadosLista ? <div className={base.warning} role="alert"><p>{lista!.erro}</p><button type="button" onClick={() => setTentativa((n) => n + 1)}>Tentar de novo</button></div>
      : !dadosLista.disponivel ? <div className={base.warning} role="status"><p>{MSG_INDISPONIVEL}</p></div>
      : dadosLista.pacotes.length === 0 ? <p>Nenhum pacote vigente. Cadastre os pacotes em Configurações para definir a equipe de cada um.</p>
      : <>
        <section className={base.card} aria-label="Pacote">
          <label>Pacote
            <select value={pacoteId} onChange={(e) => void trocarPacote(e.target.value, e.currentTarget)}>
              {dadosLista.pacotes.map((p) => <option key={p.id} value={p.id}>{p.nome}{p.ativo ? '' : ' (inativo)'}{p.temRegra ? '' : ' — sem regra'}</option>)}
            </select>
          </label>
          {pacote && !pacote.temRegra && <p className={styles.alerta} role="status">Este pacote ainda não tem regra de equipe.{podeEditar ? ' Adicione as funções e as faixas abaixo.' : ''}</p>}
          {!podeEditar && atualDetalhe?.dados && <p className={styles.nota}>Só a Gestão altera a regra. Você pode consultar.</p>}
        </section>

        {!atualDetalhe ? <p role="status">Carregando a regra…</p>
          : !atualDetalhe.dados ? <div className={base.warning} role="alert"><p>{atualDetalhe.erro}</p><button type="button" onClick={() => setTentativa((n) => n + 1)}>Tentar de novo</button></div>
          : form && <>
            <section className={base.card} aria-label="Funções">
              <h2>Funções</h2>
              <p className={styles.nota}>Folga: quanto tempo antes do início e depois do fim da festa a pessoa trabalha.</p>
              {form.funcoes.length === 0 && <p>Nenhuma função ainda.</p>}
              <ul className={styles.funcoes}>
                {form.funcoes.map((fn, i) => <li key={fn.id} className={styles.funcao} data-funcao="">
                  <label className={styles.nome}>Função
                    <input value={fn.rotulo} maxLength={60} disabled={!editavel} placeholder="Ex.: Monitor" onChange={(e) => mudarFuncao(fn.id, 'rotulo', e.target.value)} />
                  </label>
                  <label>Antes (min)
                    <input inputMode="numeric" value={fn.antes} disabled={!editavel} onChange={(e) => mudarFuncao(fn.id, 'antes', e.target.value)} />
                  </label>
                  <label>Depois (min)
                    <input inputMode="numeric" value={fn.depois} disabled={!editavel} onChange={(e) => mudarFuncao(fn.id, 'depois', e.target.value)} />
                  </label>
                  {veValores && <label>Valor (R$)
                    <input inputMode="decimal" value={fn.valor} disabled={!editavel} placeholder="Opcional" onChange={(e) => mudarFuncao(fn.id, 'valor', e.target.value)} />
                  </label>}
                  {podeEditar && <button type="button" className={styles.remover} disabled={!editavel} aria-label={`Remover a função ${fn.rotulo || i + 1}`}
                    onClick={() => mudar((a) => ({ ...a, funcoes: a.funcoes.filter((x) => x.id !== fn.id) }))}>Remover</button>}
                </li>)}
              </ul>
              {podeEditar && form.funcoes.length < LIMITES_REGRA.funcoes && <button type="button" disabled={!editavel}
                onClick={() => mudar((a) => ({ ...a, funcoes: [...a.funcoes, { id: novoId(), rotulo: '', antes: '60', depois: '60', valor: '' }] }))}>Adicionar função</button>}
            </section>

            <section className={base.card} aria-label="Faixas de convidados">
              <h2>Faixas de convidados</h2>
              <p className={styles.nota}>Cada faixa inclui o início e o fim (1 a 50 vale para 1 e para 50). Faixas não podem se sobrepor; um número fora de todas as faixas fica sem sugestão.</p>
              {form.faixas.length === 0 && <p>Nenhuma faixa ainda.</p>}
              <ul className={styles.faixas}>
                {form.faixas.map((fx) => <li key={fx.id} className={styles.faixa} data-faixa=""><fieldset className={styles.grupoFaixa}>
                  {/* Grupo com nome por faixa (r2, P3-1 do Fable): o leitor de tela anuncia "Faixa de X a Y convidados". */}
                  <legend className={styles.legenda}>{nomeDaFaixa(fx)}</legend>
                  <div className={styles.limites}>
                    <label>De
                      <input inputMode="numeric" value={fx.de} disabled={!editavel} onChange={(e) => mudarFaixa(fx.id, 'de', e.target.value)} />
                    </label>
                    <label>Até
                      <input inputMode="numeric" value={fx.ate} disabled={!editavel} onChange={(e) => mudarFaixa(fx.id, 'ate', e.target.value)} />
                    </label>
                    <span className={styles.convidados}>convidados</span>
                  </div>
                  {form.funcoes.length === 0 ? <p className={styles.nota}>Adicione funções para dizer quantas pessoas esta faixa pede.</p>
                    : <div className={styles.quantidades}>
                      {form.funcoes.map((fn) => <label key={fn.id}>{fn.rotulo || 'Função sem nome'}
                        <input inputMode="numeric" value={fx.qtd[fn.id] ?? ''} disabled={!editavel} placeholder="0" onChange={(e) => mudarQtd(fx.id, fn.id, e.target.value)} />
                      </label>)}
                    </div>}
                  {podeEditar && <button type="button" className={styles.remover} disabled={!editavel} aria-label={`Remover a ${nomeDaFaixa(fx).toLowerCase()}`}
                    onClick={() => mudar((a) => ({ ...a, faixas: a.faixas.filter((x) => x.id !== fx.id) }))}>Remover faixa</button>}
                </fieldset></li>)}
              </ul>
              {podeEditar && form.faixas.length < LIMITES_REGRA.faixas && <button type="button" disabled={!editavel} onClick={() => mudar((a) => {
                const ultimo = a.faixas.reduce((m, x) => Math.max(m, Number.isFinite(numero(x.ate)) ? numero(x.ate) : 0), 0);
                return { ...a, faixas: [...a.faixas, { id: novoId(), de: String(a.faixas.length ? ultimo + 1 : 1), ate: '', qtd: {} }] };
              })}>Adicionar faixa</button>}
            </section>

            <section className={base.card} aria-label="Prévia">
              <h2>Prévia</h2>
              <p className={styles.nota}>Um exemplo de festa deste pacote, calculado do mesmo jeito que a sugestão na festa.</p>
              <div className={styles.exemplo}>
                <label>Convidados
                  <input inputMode="numeric" value={exemplo.convidados} placeholder="Não informado" onChange={(e) => setExemplo({ ...exemplo, convidados: e.target.value })} />
                </label>
                <label>Data
                  <input type="date" value={exemplo.data} onChange={(e) => setExemplo({ ...exemplo, data: e.target.value })} />
                </label>
                <label>Início
                  <input type="time" value={exemplo.inicio} onChange={(e) => setExemplo({ ...exemplo, inicio: e.target.value })} />
                </label>
                <label>Fim
                  <input type="time" value={exemplo.fim} onChange={(e) => setExemplo({ ...exemplo, fim: e.target.value })} />
                </label>
              </div>
              <div role="status" data-previa="">
                {montado && 'erro' in montado && montado.erro ? <p className={styles.alerta}>{montado.erro}</p>
                  : !previa ? null
                  : !previa.ok ? <p className={styles.alerta}>{previa.mensagem}</p>
                  : previa.vagas.length === 0 && previa.ajustes.length === 0 ? <p>Faixa de {previa.faixa.de} a {previa.faixa.ate} convidados: nenhuma vaga nesta faixa.</p>
                  : <>
                    <p>Faixa de {previa.faixa.de} a {previa.faixa.ate} convidados:</p>
                    {previa.vagas.length > 0 && <ul className={styles.vagas}>
                      {previa.vagas.map((v) => <li key={v.chave}>
                        <strong>{v.quantidade} × {v.rotulo}</strong>
                        <span>{descreverTurno(v.inicioLocal, v.fimLocal, exemplo.data)}</span>
                        {veValores && v.valorCentavos !== null && <span>{reais(v.valorCentavos)} por pessoa</span>}
                      </li>)}
                    </ul>}
                    {/* Turnos que a equipe da festa não registra (r2, P2-1 do Astra): não viram vaga; a função pede ajuste de folga. */}
                    {previa.ajustes.length > 0 && <ul className={styles.ajustes} data-ajustes="">
                      {previa.ajustes.map((a) => <li key={a.chave}>
                        <strong>{a.quantidade} × {a.rotulo}: ajuste a folga</strong>
                        <span>{a.mensagem}</span>
                      </li>)}
                    </ul>}
                  </>}
              </div>
            </section>

            {aviso && <div className={aviso.tipo === 'ok' ? base.success : base.warning} role={aviso.tipo === 'ok' ? 'status' : 'alert'}>
              <p>{aviso.texto}</p>
              {aviso.recarregar && <button type="button" onClick={() => { setAviso(null); setTentativa((n) => n + 1); }}>Recarregar a regra</button>}
            </div>}
            {podeEditar && <div className={base.actions}>
              <button type="button" className={base.primary} disabled={salvando || atualizando} onClick={() => void salvar()}>{salvando ? 'Salvando…' : atualizando ? 'Atualizando…' : 'Salvar regra'}</button>
            </div>}
          </>}
      </>}
  </main>;
}
