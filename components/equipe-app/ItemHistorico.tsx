'use client';
import { useId, useState, type FormEvent } from 'react';
import type { EscalaNaTela } from '@/lib/equipe-app/historico';
import { comAviso, explicacao, fatosDaNota, linhaDaVersao, nomeDaSituacao, notaEscrita, REGRA_DA_NOTA } from '@/lib/equipe-app/historico-texto';
import type { Lado, Nota, Tipo } from '@/lib/equipe-app/nota';
import { diaPorExtenso, hora, quando } from '@/lib/equipe-app/textos';

/** Peças do histórico, iguais na ficha do buffet e no aplicativo; cada tela traz as próprias classes. */
export type Estilo = Partial<Record<'item' | 'entre' | 'forte' | 'nota' | 'selo' | 'bom' | 'alerta' | 'valor' | 'form' | 'campo' | 'acoes' | 'principal' | 'leve' | 'erro', string>>;
export type Comando = { acao: string; escalaId: string; revisao: number; turno?: string; tipo?: Tipo; avisadoEm?: string; texto?: string };
type Aberto = 'registrar' | 'contestar' | 'manter' | 'retirar' | null;

export function Placar({ titulo, n, lado, e }: { titulo: string; n: Nota; lado: Lado; e: Estilo }) {
  return <div><p className={e.forte}>{titulo}</p>
    <p className={n.nota === null ? undefined : e.valor}>{n.nota === null ? 'Ainda sem nota' : <>{notaEscrita(n.nota)}<small style={{ fontSize: '0.5em', fontWeight: 600 }}> de 5</small></>}</p>
    <p className={e.nota}>{fatosDaNota(n, lado)}</p></div>;
}
export function Regra({ e }: { e: Estilo }) { return <details><summary>Como a nota é calculada</summary>{REGRA_DA_NOTA.map(t => <p key={t} className={e.nota}>{t}</p>)}</details>; }

/** 22/12, 15h34. */
const dataCurta = (local: string) => `${local.slice(8, 10)}/${local.slice(5, 7)}, ${hora(local)}`;
const explicarRetirada = (x: EscalaNaTela) => `${x.registro?.contestacao ? 'A contestação e a resposta saem do cartão junto.' : 'A festa volta a ficar sem registro.'} Os dois lados continuam vendo o que foi escrito em “Tudo o que foi registrado”.`;

export function ItemHistorico({ x, lado, podeAgir, enviar, e }: { x: EscalaNaTela; lado: Lado; podeAgir: boolean; enviar: (c: Comando) => Promise<string | null>; e: Estilo }) {
  const [aberto, setAberto] = useState<Aberto>(null), [tipo, setTipo] = useState<Tipo>(x.podeRegistrar[0] ?? 'CUMPRIU'), [enviando, setEnviando] = useState(false), [erro, setErro] = useState(''), id = useId();
  const r = x.registro, meu = lado === 'PESSOA' ? x.pontos : x.pontosDoBuffet, dele = lado === 'PESSOA' ? x.pontosDoBuffet : x.pontos;
  const quem = r && (r.seu ? (lado === 'PESSOA' ? 'Registrado por você' : 'Registrado pelo buffet') : lado === 'PESSOA' ? 'Registrado pelo buffet' : 'Registrado pela pessoa, no aplicativo');
  // Registro que não pesa para ninguém (motivo aceito, aviso com mais de 7 dias): dito em palavras e sem cor de alerta.
  const semPeso = !!r && !r.contestado && !x.foraDaNota && meu === null && dele === null;
  const ruim = !semPeso && (x.situacao === 'FALTA_SEM_AVISO' || x.situacao === 'DESISTIU' || x.situacao === 'DISPENSADO_PELO_BUFFET');
  async function mandar(c: Omit<Comando, 'escalaId' | 'revisao'>) {
    setEnviando(true); setErro('');
    const falha = await enviar({ ...c, escalaId: x.id, revisao: x.revisao });
    setEnviando(false);
    if (falha) setErro(falha); else setAberto(null);
  }
  function salvar(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget), texto = String(f.get('texto') ?? '').trim();
    if (aberto === 'registrar') void mandar({ acao: 'registrar', turno: `${x.inicio}|${x.fim}`, tipo, ...(comAviso(tipo) ? { avisadoEm: String(f.get('avisadoEm')) } : {}), ...(texto ? { texto } : {}) });
    else if (aberto) void mandar({ acao: aberto, texto });
  }
  // Corrigir começa pelo que está registrado: salvar só a observação não pode trocar o que aconteceu.
  const abrir = (a: Aberto) => { setErro(''); setTipo(x.podeRegistrar.find(t => r && t === x.situacao) ?? x.podeRegistrar[0] ?? 'CUMPRIU'); setAberto(a); };
  return <li className={e.item}>
    <div className={e.entre}><div><p className={e.forte}>{x.funcao}</p><p className={e.nota}>{quando(x.inicio, x.fim)}</p></div>
      <span className={`${e.selo} ${x.situacao === 'CUMPRIU' ? e.bom : ruim ? e.alerta : ''}`}>{nomeDaSituacao(x.situacao, lado)}</span></div>
    {!r && explicacao(x.situacao) && <p className={e.nota}>{explicacao(x.situacao)}</p>}
    {r && <p className={e.nota}>{quem}{r.avisadoEm ? `. Aviso: ${diaPorExtenso(r.avisadoEm)}, ${hora(r.avisadoEm)}` : ''}.{r.observacao ? ` Observação: ${r.observacao}` : ''}</p>}
    {r?.contestacao && <p className={e.nota}>{r.seu ? (lado === 'PESSOA' ? 'O buffet contestou' : 'A pessoa contestou') : lado === 'PESSOA' ? 'Você contestou' : 'O buffet contestou'}: {r.contestacao}</p>}
    {r?.resposta && <p className={e.nota}>Resposta: {r.resposta}</p>}
    {r?.contestado ? <p>Contestado. Não entra na nota até {r.seu ? (lado === 'PESSOA' ? 'você responder' : 'o buffet responder') : lado === 'PESSOA' ? 'o buffet responder' : 'a pessoa responder'}.</p>
      : (meu !== null || dele !== null) && <p className={e.nota}>{[meu !== null && `Conta ${meu} na ${lado === 'PESSOA' ? 'sua nota' : 'nota do buffet'}`, dele !== null && `${meu === null ? 'Conta' : 'e'} ${dele} na ${lado === 'PESSOA' ? 'nota do buffet' : 'nota desta pessoa'}`].filter(Boolean).join(' ')}.</p>}
    {semPeso && <p className={e.nota}>Não entra na nota.</p>}
    {r && !r.contestado && x.foraDaNota && <p className={e.nota}>{x.foraDaNota === 'FUTURA' ? 'Só pode entrar na nota a partir do dia da festa.' : 'Tem mais de 12 meses. Não entra mais na nota.'}</p>}
    {x.versoes.length > (r ? 1 : 0) && <details><summary>Tudo o que foi registrado</summary>{x.versoes.map((v, i) => <p key={i} className={e.nota} style={{ margin: '0 0 10px' }}>{dataCurta(v.em)}: {linhaDaVersao(v.acao, v.lado, v.tipo, lado)}.{v.avisadoEm && (v.acao === 'REGISTRADO' || v.acao === 'CORRIGIDO') ? ` Aviso: ${dataCurta(v.avisadoEm)}.` : ''}{v.texto ? ` “${v.texto}”` : ''}</p>)}
      <p className={e.nota}>{r ? 'Vale o que está no topo deste cartão.' : 'Nenhum registro vale agora.'}</p></details>}
    {erro && <p className={e.erro} role="alert">{erro}</p>}
    {aberto === 'retirar' ? <div className={e.form}><p>Retirar este registro? {explicarRetirada(x)}</p>
      <div className={e.acoes}><button type="button" className={e.principal} disabled={enviando} onClick={() => void mandar({ acao: 'retirar' })}>{enviando ? 'Retirando…' : 'Retirar'}</button>
        <button type="button" className={e.leve} disabled={enviando} onClick={() => abrir(null)}>Cancelar</button></div></div>
    : aberto ? <form className={e.form} onSubmit={salvar}>
      {aberto === 'registrar' && x.podeRegistrar.length > 1 && <div className={e.campo}><label htmlFor={id + 't'}>O que aconteceu</label>
        <select id={id + 't'} value={tipo} onChange={ev => setTipo(ev.target.value as Tipo)}>{x.podeRegistrar.map(t => <option key={t} value={t}>{nomeDaSituacao(t, lado)}</option>)}</select></div>}
      {aberto === 'registrar' && x.podeRegistrar.length === 1 && <p>Você vai registrar: {nomeDaSituacao(tipo, lado)}.</p>}
      {aberto === 'registrar' && comAviso(tipo) && <div className={e.campo}><label htmlFor={id + 'a'}>{tipo === 'DESISTIU' ? 'Quando a pessoa avisou' : lado === 'PESSOA' ? 'Quando o buffet avisou você' : 'Quando o buffet avisou a pessoa'}</label>
        <input id={id + 'a'} name="avisadoEm" type="datetime-local" required defaultValue={r?.avisadoEm ?? x.saiuEm ?? ''} /></div>}
      <div className={e.campo}><label htmlFor={id + 'x'}>{aberto === 'registrar' ? 'Observação (opcional)' : aberto === 'contestar' ? 'O que aconteceu, na sua visão' : 'Por que o registro fica'}</label>
        <textarea id={id + 'x'} name="texto" rows={3} maxLength={300} required={aberto !== 'registrar'} minLength={aberto === 'registrar' ? undefined : 3} defaultValue={aberto === 'registrar' ? r?.observacao ?? '' : ''} /></div>
      <p className={e.nota}>{lado === 'PESSOA' ? 'O buffet vê o que você escrever.' : 'A pessoa vê o que você escrever.'} Não escreva dados de saúde nem documentos.</p>
      <div className={e.acoes}><button className={e.principal} disabled={enviando}>{enviando ? 'Salvando…' : aberto === 'contestar' ? 'Enviar contestação' : 'Salvar'}</button>
        <button type="button" className={e.leve} disabled={enviando} onClick={() => abrir(null)}>Cancelar</button></div>
    </form> : podeAgir && (x.podeRegistrar.length > 0 || x.podeContestar || r?.seu) && <div className={e.acoes}>
      {r?.seu && r.contestado && <button type="button" className={e.principal} disabled={enviando} onClick={() => abrir('manter')}>Manter e responder</button>}
      {x.podeRegistrar.length > 0 && <button type="button" className={e.leve} disabled={enviando} onClick={() => abrir('registrar')}>{r ? 'Corrigir' : lado === 'PESSOA' ? 'O buffet me dispensou' : 'Registrar o que aconteceu'}</button>}
      {x.podeContestar && <button type="button" className={e.leve} disabled={enviando} onClick={() => abrir('contestar')}>Não foi assim</button>}
      {r?.seu && <button type="button" className={e.leve} disabled={enviando} onClick={() => abrir('retirar')}>Retirar registro</button>}
    </div>}
  </li>;
}
