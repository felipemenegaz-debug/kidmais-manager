'use client';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { erroHumano } from '@/lib/festas/ux';
import { centavosParaCampo, lerValorEmReais } from '@/lib/equipe/dinheiro';
import { decidir, desfecho, formularioLiberado, leiturasConferidas, LIVRE, MSG_RESULTADO_INCERTO, type EnvioEfetivo, type EnvioTela, type EstadoEnvio, type Pedido, type RespostaApi } from '@/lib/equipe/comando-pendente';
import { MSG_HORARIO_NAO_INFORMADO, MSG_TURNO_VAZIO, turnoVazio } from '@/lib/equipe/domain';
import styles from './festa.module.css';

/**
 * Equipe da festa (M02-F1): vagas, titulares, troca com motivo, pendências e previsto. Valores só aparecem quando a API
 * os devolve (Gestão). O sistema avisa conflito de horário e turno fora do horário da festa e deixa decidir.
 *
 * - Envio (C2, D1, D2, D3): um estado só para todos os botões que enviam, com a regra em lib/equipe/comando-pendente.ts
 *   (decidir). Enquanto envia, com aviso aberto ou com resultado incerto, o formulário fica travado. Resultado incerto:
 *   "Tentar de novo" (e Salvar, Enter) repete o envio efetivo guardado com a mesma chave, ou "Conferir o que foi salvo"
 *   recarrega a equipe; nenhum outro caminho envia nem troca de alvo antes disso. Aviso: preso ao corpo que o originou;
 *   "Voltar e ajustar" destrava o formulário. Resposta de envio antigo é descartada (seq).
 * - Editor (C3): remontado por tipo e id; trocar de alvo pede confirmação para descartar o que foi digitado.
 * - Valor (C4): lib/equipe/dinheiro.ts, mesma regra em todos os campos.
 */

type Titular = { designacaoId: string; prestadorId: string; nome: string; tipo: string; desde: string; valorCentavos?: number | null; aConfirmar?: boolean;
  conflitos: { festaId: string; funcao: string; inicio: string; fim: string }[] };
type LadoRevisao = { data: string | null; inicio: string | null; fim: string | null; estabelecimento: string | null; salao: string | null; turnoInicio: string | null; turnoFim: string | null };
type Vaga = {
  id: string; revisao: number; funcao: string; tarefas: string; inicio: string; fim: string; encerrada: boolean; encerradaMotivo: string | null;
  valorCentavos?: number | null; foraDoHorario: boolean;
  revisar: null | { mudou: string[]; antes: LadoRevisao; depois: LadoRevisao };
  titular: Titular | null;
  historico: { designacaoId: string; nome: string; inicio: string; fim: string | null; motivoFim: string | null; valorCentavos?: number | null; aConfirmar?: boolean }[];
};
type Equipe = {
  festaId: string; versaoId: string; horarioFesta: { data: string | null; inicio: string | null; fim: string | null }; horarioInformado: boolean; cancelada: boolean; removida: boolean;
  podeOperar: boolean; veValores: boolean; vagas: Vaga[];
  pendentes: { descobertas: number; aRevisar: number; conflitos: number; aConfirmar?: number };
  previsto: { texto?: string; vagasDescobertas: number };
  eventos: { tipo: string; em: string; usuario: string | null; vagaId: string | null; dados: Record<string, unknown>; valores?: Record<string, unknown> | null }[];
};
type Prestador = { id: string; tipo: string; nome: string; telefone: string | null; funcoes: string[]; ativo: boolean; revisao: number; valorPadraoCentavos?: number | null };
type Form =
  | { tipo: 'vaga'; vaga?: Vaga }
  | { tipo: 'designar'; vaga: Vaga }
  | { tipo: 'remover'; vaga: Vaga }
  | { tipo: 'valor'; vaga: Vaga }
  | { tipo: 'revisar'; vaga: Vaga }
  | { tipo: 'encerrar'; vaga: Vaga }
  | { tipo: 'prestador'; prestador?: Prestador };

const PRAZO_MS = 20000;
const hora = (iso: string | null | undefined) => (iso ? iso.slice(11, 16) : '');
const diaBr = (data: string | null | undefined) => (data ? data.slice(0, 10).split('-').reverse().join('/') : 'sem data');
const turnoTexto = (ini: string, fim: string) => `${diaBr(ini)} ${hora(ini)} – ${ini.slice(0, 10) === fim.slice(0, 10) ? '' : diaBr(fim) + ' '}${hora(fim)}`;
const reais = (c: number | null | undefined) => (c === null || c === undefined ? 'sem valor' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const nomesEvento: Record<string, string> = {
  VAGA_CRIADA: 'Vaga criada', VAGA_ATUALIZADA: 'Vaga alterada', VAGA_ENCERRADA: 'Vaga encerrada', TITULAR_DESIGNADO: 'Titular escalado', TITULAR_TROCADO: 'Titular trocado',
  TITULAR_REMOVIDO: 'Titular removido', VALOR_CONFIRMADO: 'Valor confirmado pela Gestão', TURNO_REVISADO: 'Turno revisado', EQUIPE_ENCERRADA_CANCELAMENTO: 'Equipe encerrada pelo cancelamento',
  EQUIPE_ENCERRADA_FESTA_REMOVIDA: 'Equipe encerrada: festa removida',
};
const quando = (iso: string) => iso.slice(0, 16).replace('T', ' ');
/** Linha do histórico (D4): a reconciliação automática não tem autor; mostra o que a provocou, quem estava na tela e a hora do fato. */
function linhaDoEvento(e: Equipe['eventos'][number]) {
  const d = e.dados;
  const partes = [quando(e.em), nomesEvento[e.tipo] ?? e.tipo];
  if (d.origem === 'RECONCILIACAO_AUTOMATICA') {
    partes.push(`reconciliação automática ${d.provocadaPor === 'EXPORTACAO' ? 'na exportação dos dados' : 'ao abrir a equipe da festa'}${e.usuario ? ` (tela de ${e.usuario})` : ''}`);
    // fatoEm é ISO em UTC (gravado pela retomada); mostrado na hora local de quem vê.
    if (typeof d.fatoEm === 'string' && !Number.isNaN(Date.parse(d.fatoEm))) partes.push(`fato em ${new Date(d.fatoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`);
  } else if (e.usuario) partes.push(e.usuario);
  if (typeof d.motivo === 'string' && d.motivo) partes.push(`motivo: ${d.motivo}`);
  return partes.join(' · ');
}
const alvoDoForm = (f: Form | null) => (!f ? '' : f.tipo === 'prestador' ? `prestador:${f.prestador?.id ?? 'novo'}` : f.tipo === 'vaga' ? `vaga:${f.vaga?.id ?? 'nova'}` : `${f.tipo}:${f.vaga.id}`);

/** O que mudou na festa desde que o turno foi definido (C7): data, início, fim, unidade e salão, cada um com antes e depois. */
function linhasDaMudanca(r: NonNullable<Vaga['revisar']>) {
  const nome = (v: string | null) => v ?? 'não informado';
  const linhas: string[] = [];
  for (const campo of r.mudou) {
    if (campo === 'data') linhas.push(`Data da festa: ${diaBr(r.antes.data)} → ${diaBr(r.depois.data)}`);
    if (campo === 'inicio') linhas.push(`Início da festa: ${nome(r.antes.inicio)} → ${nome(r.depois.inicio)}`);
    if (campo === 'fim') linhas.push(`Fim da festa: ${nome(r.antes.fim)} → ${nome(r.depois.fim)}`);
    if (campo === 'estabelecimento') linhas.push(`Mudou de unidade: ${nome(r.antes.estabelecimento)} → ${nome(r.depois.estabelecimento)}`);
    if (campo === 'salao') linhas.push(`${r.mudou.includes('estabelecimento') ? 'Salão' : 'Mudou de salão (mesma unidade)'}: ${nome(r.antes.salao)} → ${nome(r.depois.salao)}`);
  }
  return linhas;
}

export default function FestaEquipe({ festaId }: { festaId: string }) {
  const [dados, setDados] = useState<Equipe | null>(null);
  const [prestadores, setPrestadores] = useState<Prestador[]>([]);
  const [busca, setBusca] = useState('');
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [telaAntiga, setTelaAntiga] = useState(false);
  const [form, setForm] = useState<Form | null>(null);
  /** Estado do envio: o ref decide na hora (duplo clique não passa); o state só desenha. */
  const envio = useRef<EstadoEnvio>(LIVRE);
  const [estado, setEstado] = useState<EstadoEnvio>(LIVRE);
  const [nota, setNota] = useState('');
  const seq = useRef(0);
  const sujo = useRef(false);

  const buscarEquipe = useCallback(() => Promise.all([
    adminFetch(`/api/admin/festas/${festaId}/equipe`).then(r => r.json()),
    adminFetch('/api/admin/equipe/prestadores').then(r => r.json()),
  ]), [festaId]);
  const aplicar = useCallback(([e, p]: Array<{ ok: boolean; data?: unknown; erro?: string }>) => {
    if (!e.ok) { setErro(erroHumano(e.erro)); return; }
    setDados(e.data as Equipe); setTelaAntiga(false);
    if (p.ok) setPrestadores((p.data as { prestadores: Prestador[] }).prestadores);
  }, []);
  const carregar = useCallback(async () => aplicar(await buscarEquipe()), [buscarEquipe, aplicar]);
  useEffect(() => {
    let ativo = true;
    buscarEquipe().then(r => { if (ativo) aplicar(r); }).catch(() => { if (ativo) setErro('Não foi possível carregar a equipe.'); });
    return () => { ativo = false; };
  }, [buscarEquipe, aplicar]);

  /** Aplica a regra única do envio; o efeito ENVIAR dispara o POST. Devolve o efeito para quem chamou. */
  function despachar(p: Pedido) {
    const r = decidir(envio.current, p, { chave: () => crypto.randomUUID(), seq: () => ++seq.current });
    envio.current = r.estado; setEstado(r.estado);
    if (r.efeito.tipo === 'RECUSAR') setNota(r.efeito.mensagem);
    else if (r.efeito.tipo !== 'DESCARTAR' && r.efeito.tipo !== 'NENHUM') setNota('');
    if (r.efeito.tipo === 'ENVIAR') void postar(r.efeito.seq, r.efeito.efetivo);
    return r.efeito;
  }

  /** Troca o editor de alvo (C3), fecha (null) ou recarrega: recusado enquanto envia ou com resultado incerto. */
  function abrir(novo: Form | null) {
    const fase = envio.current.fase;
    if (fase === 'LIVRE' || fase === 'AVISOS') {
      if (form && sujo.current && alvoDoForm(novo) !== alvoDoForm(form) && !window.confirm('Descartar o que foi digitado neste formulário?')) return false;
    }
    if (despachar({ tipo: 'TROCAR_ALVO', alvo: alvoDoForm(novo) }).tipo === 'RECUSAR') return false;
    sujo.current = false; setErro(''); setTelaAntiga(false); setForm(novo);
    return true;
  }

  async function postar(meuSeq: number, e: EnvioEfetivo) {
    setErro(''); setAviso('');
    const ctl = new AbortController();
    const prazo = setTimeout(() => ctl.abort(), PRAZO_MS);
    let status = 0, corpo: unknown = null, falhou = false;
    try {
      const resp = await adminFetch(e.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...e.corpo, chave: e.chave }), signal: ctl.signal });
      status = resp.status;
      corpo = await resp.json().catch(() => null);
    } catch { falhou = true; } finally { clearTimeout(prazo); }
    const d = falhou ? desfecho({ falhou: true }) : desfecho({ status, corpo });
    const ef = despachar({ tipo: 'RESPOSTA', seq: meuSeq, desfecho: d, resposta: d === 'DEFINITIVO' ? corpo as RespostaApi : null });
    if (ef.tipo === 'SUCESSO') { sujo.current = false; setForm(null); setAviso(ef.mensagem); await carregar(); return; }
    if (ef.tipo === 'ERRO') { if (/Atualize a tela/.test(String(ef.resposta.erro))) setTelaAntiga(true); setErro(erroHumano(ef.resposta.erro)); }
  }

  /**
   * D3, E1 e E2 da r3: recarrega a equipe e os profissionais para a pessoa ver o que foi gravado. A regra única
   * (CONFERINDO) recusa qualquer outro pedido enquanto confere. Só libera com as DUAS leituras ok; a conclusão leva a
   * sequência e a chave da conferência e, se for de outra, é descartada antes de aplicar os dados ou fechar o editor.
   */
  async function conferir() {
    const inicio = despachar({ tipo: 'CONFERIR' });
    if (inicio.tipo !== 'CONFERIR') return;
    const { seq: meuSeq, chave } = inicio;
    let lidas: unknown = null;
    try { lidas = await buscarEquipe(); } catch { lidas = null; }
    if (!leiturasConferidas(lidas, 2)) {
      if (despachar({ tipo: 'FALHA_CONFERENCIA', seq: meuSeq, chave }).tipo === 'INCERTO') {
        setNota('Não foi possível conferir agora (a equipe ou a lista de profissionais pode estar indisponível). Tente de novo em instantes ou recarregue a página.');
      }
      return;
    }
    const fim = despachar({ tipo: 'CONFERIDO', seq: meuSeq, chave });
    if (fim.tipo !== 'CONFERIDO') return;
    aplicar(lidas as Array<{ ok: boolean; data?: unknown; erro?: string }>);
    sujo.current = false; setForm(null); setErro('');
    // A lista de profissionais mostra só os ativos e os 200 primeiros (service.ts): orientar a busca antes de cadastrar de novo.
    const prestador = fim.efetivo.url === '/api/admin/equipe/prestadores';
    setAviso(prestador
      ? 'Equipe recarregada. A lista de profissionais mostra só os ativos e os 200 primeiros: antes de concluir que o cadastro não foi salvo, busque pelo nome em Profissionais (a busca inclui inativos).'
      : 'Equipe recarregada: confira na lista se o comando foi salvo antes de fazer de novo.');
  }
  const conferindo = estado.fase === 'CONFERINDO';

  const urlEquipe = `/api/admin/festas/${festaId}/equipe`;
  function submeter(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault(); if (!dados || !form) return;
    const alvo = alvoDoForm(form);
    // Fora do LIVRE o formulário não é lido: a regra repete o envio guardado (incerto) ou recusa (enviando, aviso aberto).
    if (envio.current.fase !== 'LIVRE') { despachar({ tipo: 'SALVAR', alvo }); return; }
    const enviar = (e: EnvioTela) => { despachar({ tipo: 'SALVAR', alvo, envio: e }); };
    const f = new FormData(ev.currentTarget);
    const lido = dados.veValores && f.has('valor') ? lerValorEmReais(f.get('valor')) : null;
    if (lido && !lido.ok) { setErro(lido.erro); return; }
    const valor = lido ? lido.centavos : undefined;
    const comValor = valor === undefined ? {} : { valorCentavos: valor };
    const turno = { data: String(f.get('data')), horaInicio: String(f.get('horaInicio')), horaFim: String(f.get('horaFim')) };
    if ((form.tipo === 'vaga' || form.tipo === 'revisar') && turnoVazio(turno.horaInicio, turno.horaFim)) { setErro(MSG_TURNO_VAZIO); return; }
    const base = { versaoId: dados.versaoId };
    if (form.tipo === 'vaga') {
      const comum = { ...base, funcao: String(f.get('funcao')), tarefas: String(f.get('tarefas') ?? ''), ...turno, ...comValor };
      void enviar({ url: urlEquipe, corpo: form.vaga ? { acao: 'editar_vaga', vagaId: form.vaga.id, revisao: form.vaga.revisao, ...comum } : { acao: 'criar_vaga', ...comum }, sucesso: form.vaga ? 'Vaga alterada.' : 'Vaga criada.' });
    } else if (form.tipo === 'designar') {
      void enviar({ url: urlEquipe, corpo: { acao: 'designar', ...base, vagaId: form.vaga.id, revisao: form.vaga.revisao, prestadorId: String(f.get('prestadorId')), motivo: String(f.get('motivo') ?? ''), ...(valor === null ? {} : comValor) },
        sucesso: form.vaga.titular ? 'Titular trocado.' : 'Titular escalado.' });
    } else if (form.tipo === 'remover' || form.tipo === 'encerrar') {
      void enviar({ url: urlEquipe, corpo: { acao: form.tipo === 'remover' ? 'remover_titular' : 'encerrar_vaga', ...base, vagaId: form.vaga.id, revisao: form.vaga.revisao, motivo: String(f.get('motivo')) },
        sucesso: form.tipo === 'remover' ? 'Titular removido.' : 'Vaga encerrada.' });
    } else if (form.tipo === 'valor') {
      if (valor === null || valor === undefined) { setErro('Informe o valor.'); return; }
      void enviar({ url: urlEquipe, corpo: { acao: 'confirmar_valor', ...base, vagaId: form.vaga.id, revisao: form.vaga.revisao, valorCentavos: valor }, sucesso: 'Valor confirmado.' });
    } else if (form.tipo === 'revisar') {
      void enviar({ url: urlEquipe, corpo: { acao: 'revisar_turno', ...base, vagaId: form.vaga.id, revisao: form.vaga.revisao, ...turno }, sucesso: 'Turno revisado.' });
    } else {
      const p = form.prestador;
      const telefone = String(f.get('telefone') ?? '').trim();
      const funcoes = String(f.get('funcoes') ?? '').split(',').map(x => x.trim()).filter(Boolean);
      const padrao = dados.veValores ? lerValorEmReais(f.get('valorPadrao')) : null;
      if (padrao && !padrao.ok) { setErro(padrao.erro); return; }
      const vp = padrao ? { valorPadraoCentavos: padrao.centavos } : {};
      const corpo = { tipo: String(f.get('tipo')), nome: String(f.get('nome')), telefone: telefone || null, funcoes, ativo: f.get('ativo') === 'on', ...vp };
      void enviar({ url: '/api/admin/equipe/prestadores', corpo: p ? { acao: 'editar', id: p.id, revisao: p.revisao, ...corpo } : { acao: 'criar', ...corpo }, sucesso: p ? 'Profissional atualizado.' : 'Profissional cadastrado.' });
    }
  }

  async function buscar(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const r = await (await adminFetch('/api/admin/equipe/prestadores?inativos=1&busca=' + encodeURIComponent(busca))).json();
    if (r.ok) setPrestadores((r.data as { prestadores: Prestador[] }).prestadores); else setErro(erroHumano(r.erro));
  }

  if (!dados) return <section className={styles.card}><h2>Equipe</h2>{erro ? <p role="alert">{erro}</p> : <p>Carregando…</p>}</section>;
  const operar = dados.podeOperar;
  const ativos = prestadores.filter(p => p.ativo);
  const turnoPadrao = (v?: Vaga) => ({
    data: v ? v.inicio.slice(0, 10) : dados.horarioFesta.data ?? '', ini: v ? hora(v.inicio) : dados.horarioFesta.inicio ?? '', fim: v ? hora(v.fim) : dados.horarioFesta.fim ?? '',
  });
  const camposTurno = (d: { data: string; ini: string; fim: string }) => <div className={styles.grid}>
    <label>Data do início<input name="data" type="date" required defaultValue={d.data} /></label>
    <label>Início<input name="horaInicio" type="time" required defaultValue={d.ini} /></label>
    <label>Fim (antes do início = dia seguinte; igual ao início não vale)<input name="horaFim" type="time" required defaultValue={d.fim} /></label>
  </div>;

  return <section aria-labelledby="equipe-titulo">
    <section className={styles.card}>
      <h2 id="equipe-titulo">Equipe da festa</h2>
      <p>Horário da festa: {diaBr(dados.horarioFesta.data)} {dados.horarioFesta.inicio ? `${dados.horarioFesta.inicio} – ${dados.horarioFesta.fim ?? '?'}` : '(horário não informado)'}</p>
      {!dados.horarioInformado && <p className={styles.muted}>{MSG_HORARIO_NAO_INFORMADO}</p>}
      {dados.cancelada && <p className={styles.warning}>Contratação cancelada: a equipe fica só para consulta.</p>}
      {dados.removida && <p className={styles.warning}>Festa removida: a equipe fica só para consulta.</p>}
      <p role="status"><strong>Pendências:</strong> {dados.pendentes.descobertas} vaga(s) descoberta(s) · {dados.pendentes.aRevisar} turno(s) a revisar · {dados.pendentes.conflitos} conflito(s) de horário
        {dados.pendentes.aConfirmar !== undefined && <> · {dados.pendentes.aConfirmar} valor(es) a confirmar</>}</p>
      {dados.previsto.texto && <p><strong>Previsto da equipe:</strong> {dados.previsto.texto}</p>}
      <p className={styles.muted}>A equipe não cria contas a pagar nem muda a margem.</p>
      {operar && <div className={styles.actions}><button type="button" onClick={() => abrir({ tipo: 'vaga' })}>Nova vaga</button>
        <button type="button" onClick={() => abrir({ tipo: 'prestador' })}>Cadastrar profissional</button></div>}
    </section>
    {aviso && <p className={styles.success} role="status">{aviso}</p>}
    {erro && <div className={styles.warning} role="alert"><p>{erro}</p>
      {telaAntiga && <button type="button" onClick={() => { sujo.current = false; if (abrir(null)) void carregar(); }}>Recarregar a equipe</button>}</div>}
    {estado.fase === 'ENVIANDO' && <p role="status" className={styles.muted}>Enviando… aguarde a resposta.</p>}
    {(estado.fase === 'INCERTO' || estado.fase === 'CONFERINDO') && <div className={styles.warning} role="alert" aria-label="Envio sem confirmação"><p>{MSG_RESULTADO_INCERTO}</p>
      <p className={styles.muted}>O formulário fica travado até você escolher uma das opções abaixo.</p>
      <div className={styles.actions}><button type="button" disabled={conferindo} onClick={() => despachar({ tipo: 'TENTAR_DE_NOVO' })}>Tentar de novo</button>
        <button type="button" disabled={conferindo} onClick={() => void conferir()}>{conferindo ? 'Conferindo…' : 'Conferir o que foi salvo'}</button></div></div>}
    {estado.fase === 'AVISOS' && <div className={styles.warning} role="alertdialog" aria-label="Avisos antes de salvar"><p><strong>Confira antes de salvar:</strong></p>
      {estado.avisos.map((a, i) => <p key={i}>{a.mensagem}</p>)}
      <p className={styles.muted}>O formulário fica travado enquanto estes avisos estão abertos. Para mudar algum campo, clique em Voltar e ajustar.</p>
      <div className={styles.actions}><button type="button" onClick={() => despachar({ tipo: 'CONFIRMAR_AVISOS' })}>Salvar mesmo assim</button><button type="button" onClick={() => despachar({ tipo: 'VOLTAR_E_AJUSTAR' })}>Voltar e ajustar</button></div></div>}
    {nota && <p className={styles.warning} role="alert">{nota}</p>}

    {form && <section className={[styles.card, styles.editor].join(' ')} aria-labelledby="equipe-form-titulo"><form key={alvoDoForm(form)} onSubmit={submeter} onInput={() => { sujo.current = true; despachar({ tipo: 'EDITAR' }); }}><fieldset disabled={!formularioLiberado(estado)}>
      {form.tipo === 'vaga' && <><h3 id="equipe-form-titulo">{form.vaga ? `Alterar vaga ${form.vaga.funcao}` : 'Nova vaga'}</h3>
        <label>Função<input name="funcao" required maxLength={60} defaultValue={form.vaga?.funcao} placeholder="Ex.: Monitor, Garçom, Recepção" /></label>
        <label>Tarefas<textarea name="tarefas" maxLength={500} defaultValue={form.vaga?.tarefas} /></label>
        {camposTurno(turnoPadrao(form.vaga))}
        {dados.veValores && <label>Valor da vaga (R$, opcional; ex.: 180,50)<input name="valor" inputMode="decimal" defaultValue={centavosParaCampo(form.vaga?.valorCentavos)} /></label>}</>}
      {form.tipo === 'designar' && <><h3 id="equipe-form-titulo">{form.vaga.titular ? `Trocar titular de ${form.vaga.funcao}` : `Escalar ${form.vaga.funcao}`}</h3>
        <label>Profissional<select name="prestadorId" required defaultValue="">
          <option value="" disabled>Escolha</option>
          {ativos.filter(p => p.id !== form.vaga.titular?.prestadorId).map(p => <option key={p.id} value={p.id}>{p.nome}{p.funcoes.length ? ` (${p.funcoes.join(', ')})` : ''}</option>)}
        </select></label>
        {form.vaga.titular && <label>Motivo da troca<input name="motivo" required minLength={3} maxLength={300} /></label>}
        {dados.veValores ? <label>Valor (R$; vazio usa o valor da vaga ou o padrão do profissional)<input name="valor" inputMode="decimal" /></label>
          : <p className={styles.muted}>O valor fica a confirmar pela Gestão.</p>}</>}
      {(form.tipo === 'remover' || form.tipo === 'encerrar') && <><h3 id="equipe-form-titulo">{form.tipo === 'remover' ? `Remover titular de ${form.vaga.funcao}` : `Encerrar vaga ${form.vaga.funcao}`}</h3>
        <label>Motivo<input name="motivo" required minLength={3} maxLength={300} /></label></>}
      {form.tipo === 'valor' && <><h3 id="equipe-form-titulo">Confirmar valor de {form.vaga.titular?.nome}</h3>
        <label>Valor (R$; ex.: 220,00)<input name="valor" required inputMode="decimal" /></label></>}
      {form.tipo === 'revisar' && form.vaga.revisar && <><h3 id="equipe-form-titulo">Revisar turno: a festa mudou</h3>
        <ul>{linhasDaMudanca(form.vaga.revisar).map(l => <li key={l}>{l}</li>)}</ul>
        <p>Turno atual: {turnoTexto(form.vaga.inicio, form.vaga.fim)}{form.vaga.revisar.depois.turnoInicio && form.vaga.revisar.depois.turnoFim ? `; sugestão ${turnoTexto(form.vaga.revisar.depois.turnoInicio, form.vaga.revisar.depois.turnoFim)}` : ''}</p>
        {camposTurno({ data: (form.vaga.revisar.depois.turnoInicio ?? form.vaga.inicio).slice(0, 10), ini: hora(form.vaga.revisar.depois.turnoInicio ?? form.vaga.inicio), fim: hora(form.vaga.revisar.depois.turnoFim ?? form.vaga.fim) })}</>}
      {form.tipo === 'prestador' && <><h3 id="equipe-form-titulo">{form.prestador ? `Alterar profissional ${form.prestador.nome}` : 'Cadastrar profissional'}</h3>
        <label>Tipo<select name="tipo" defaultValue={form.prestador?.tipo ?? 'PESSOA'}><option value="PESSOA">Pessoa</option><option value="FORNECEDOR">Fornecedor</option></select></label>
        <label>Nome<input name="nome" required maxLength={120} defaultValue={form.prestador?.nome} /></label>
        <label>Telefone (opcional)<input name="telefone" inputMode="tel" defaultValue={form.prestador?.telefone ?? ''} /></label>
        <label>Funções (separadas por vírgula)<input name="funcoes" defaultValue={form.prestador?.funcoes.join(', ')} /></label>
        {dados.veValores && <label>Valor padrão (R$, opcional; ex.: 180,50)<input name="valorPadrao" inputMode="decimal" defaultValue={centavosParaCampo(form.prestador?.valorPadraoCentavos)} /></label>}
        {dados.veValores && form.prestador && <p className={styles.muted}>Mudar o valor padrão não altera escalas já feitas.</p>}
        <label><input name="ativo" type="checkbox" defaultChecked={form.prestador?.ativo ?? true} />Ativo</label></>}
      </fieldset>
      {/* Salvar fica fora do fieldset: com resultado incerto ele repete o envio guardado (mesma chave); enviando ou com aviso aberto a regra recusa e explica; conferindo, fica desabilitado e a regra também recusa (E2). */}
      <div className={styles.actions}><button className={styles.primary} type="submit" disabled={conferindo}>Salvar</button><button type="button" onClick={() => { if (envio.current.fase === 'LIVRE' || envio.current.fase === 'AVISOS') sujo.current = false; abrir(null); }}>Cancelar</button></div>
    </form></section>}

    {!dados.vagas.length && <section className={styles.card}><p>Nenhuma vaga criada para esta festa.</p></section>}
    {dados.vagas.map(v => <article className={styles.card} key={v.id} aria-label={`Vaga ${v.funcao}`}>
      <h3>{v.funcao}{v.encerrada ? ' (encerrada)' : ''}</h3>
      <p>{turnoTexto(v.inicio, v.fim)}{dados.veValores && v.valorCentavos != null ? ` · vaga ${reais(v.valorCentavos)}` : ''}</p>
      {v.tarefas && <p>{v.tarefas}</p>}
      {v.encerrada && <p className={styles.muted}>Motivo: {v.encerradaMotivo}</p>}
      {v.revisar && <div className={styles.warning}><p>A festa mudou: turno a revisar.</p><ul>{linhasDaMudanca(v.revisar).map(l => <li key={l}>{l}</li>)}</ul></div>}
      {v.foraDoHorario && <p className={styles.warning}>O turno passa do horário da festa.</p>}
      {!v.encerrada && (v.titular ? <p><strong>Titular:</strong> {v.titular.nome}
        {dados.veValores && <> · {v.titular.aConfirmar ? 'valor a confirmar pela Gestão' : reais(v.titular.valorCentavos)}</>}</p>
        : <p className={styles.warning}>Vaga descoberta.</p>)}
      {v.titular?.conflitos.map((c, i) => <p key={i} className={styles.warning}>Conflito: também escalado como {c.funcao} em {turnoTexto(c.inicio, c.fim)}.</p>)}
      {operar && !v.encerrada && <div className={styles.actions}>
        {v.revisar ? <button type="button" onClick={() => abrir({ tipo: 'revisar', vaga: v })}>Revisar turno</button>
          : <><button type="button" onClick={() => abrir({ tipo: 'designar', vaga: v })}>{v.titular ? 'Trocar titular' : 'Escalar'}</button>
            <button type="button" onClick={() => abrir({ tipo: 'vaga', vaga: v })}>Alterar vaga</button></>}
        {v.titular && <button type="button" onClick={() => abrir({ tipo: 'remover', vaga: v })}>Remover titular</button>}
        {dados.veValores && v.titular && <button type="button" onClick={() => abrir({ tipo: 'valor', vaga: v })}>{v.titular.aConfirmar ? 'Confirmar valor' : 'Alterar valor'}</button>}
        <button type="button" onClick={() => abrir({ tipo: 'encerrar', vaga: v })}>Encerrar vaga</button>
      </div>}
      {v.historico.length > 0 && <details><summary>Histórico da vaga ({v.historico.length})</summary>
        {v.historico.map(h => <p key={h.designacaoId}>{h.nome}: {h.inicio.slice(0, 16).replace('T', ' ')}{h.fim ? ` até ${h.fim.slice(0, 16).replace('T', ' ')} (${h.motivoFim})` : ' (vigente)'}
          {dados.veValores && <> · {h.aConfirmar ? 'a confirmar' : reais(h.valorCentavos)}</>}</p>)}</details>}
    </article>)}

    <details className={styles.card}><summary>Profissionais ({prestadores.length})</summary>
      <form onSubmit={buscar} className={styles.actions}><label>Buscar por nome, função ou telefone<input value={busca} onChange={e => setBusca(e.target.value)} /></label><button type="submit">Buscar</button></form>
      {prestadores.map(p => <div className={styles.row} key={p.id}><p><strong>{p.nome}</strong> · {p.tipo === 'PESSOA' ? 'Pessoa' : 'Fornecedor'}{p.ativo ? '' : ' · inativo'}</p>
        <p>{p.funcoes.join(', ') || 'Sem função'}{p.telefone ? ` · ${p.telefone}` : ''}{dados.veValores && p.valorPadraoCentavos != null ? ` · padrão ${reais(p.valorPadraoCentavos)}` : ''}</p>
        {operar && <button type="button" onClick={() => abrir({ tipo: 'prestador', prestador: p })}>Alterar</button>}</div>)}
    </details>

    <details className={styles.card}><summary>Histórico da equipe ({dados.eventos.length})</summary>
      {dados.eventos.slice().reverse().map((e, i) => <p key={i}>{linhaDoEvento(e)}</p>)}
    </details>
  </section>;
}
