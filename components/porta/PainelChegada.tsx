'use client';
import { useState, type ReactNode } from 'react';
import { contar } from '@/lib/porta/domain';
import type { DadosDaPorta, Marca, Visao } from '@/lib/porta/motor';
import type { Chegada, Motivo } from '@/lib/porta/fila';
import { contado, contaDaCasa, diaDe, gente, horaDe, idadeEscrita, MOTIVOS, motivoEscrito } from '@/lib/porta/textos';
import ui from './porta.module.css';

export type Alvo = { tipo: 'FAMILIA'; chave: string; corrigir?: string } | { tipo: 'SEM_CONVITE'; nome: string; corrigir?: string } | { tipo: 'CASA' };
export type Quantos = { adultos: number; criancas: number; criancasGratis: number; babas: number; aniversariantes: number; nome: string };
const MAXIMO = 50;

/** O painel abre com quem ainda falta da família, para marcar com um toque. */
export function quantosAoAbrir(alvo: Alvo, dados: DadosDaPorta, visao: Visao, corrigir?: Chegada): Quantos {
  const nada: Quantos = { adultos: 0, criancas: 0, criancasGratis: 0, babas: 0, aniversariantes: 0, nome: '' };
  if (corrigir && corrigir.tipo !== 'CASA') return { ...nada, adultos: corrigir.adultos, criancas: corrigir.criancas, babas: corrigir.babas, nome: corrigir.tipo === 'SEM_CONVITE' ? corrigir.nome ?? '' : '' };
  if (alvo.tipo === 'CASA') return { ...nada, aniversariantes: visao.casa.aniversariantes ? 0 : 1 };
  if (alvo.tipo === 'SEM_CONVITE') return { ...nada, adultos: 1, nome: alvo.nome };
  const item = dados.itens.find(i => i.chave === alvo.chave), ja = visao.chegaram.get(alvo.chave);
  const falta = (previsto = 0, veio = 0) => Math.min(MAXIMO, Math.max(0, previsto - veio));
  return item && item.situacao !== 'NAO_VAI' ? { ...nada, adultos: falta(item.adultos, ja?.adultos), criancas: falta(item.criancas, ja?.criancas) } : nada;
}

export function montarChegada(alvo: Alvo, q: Quantos, dados: DadosDaPorta): Chegada {
  if (alvo.tipo === 'CASA') return { acao: 'marcar', tipo: 'CASA', adultos: q.adultos, criancas: q.criancas, aniversariantes: q.aniversariantes };
  const { criancaGratisMeses, babaPaga } = dados.regra.regra;
  const pessoas = { adultos: q.adultos, criancas: q.criancas, criancasGratis: criancaGratisMeses === null ? 0 : Math.min(q.criancasGratis, q.criancas), babas: babaPaga ? 0 : Math.min(q.babas, q.adultos), criancaGratisMeses };
  if (alvo.tipo === 'SEM_CONVITE') return { acao: 'marcar', tipo: 'SEM_CONVITE', nome: q.nome.trim() || null, ...pessoas };
  const codigo = alvo.chave.slice(2);
  return alvo.chave.startsWith('g:') ? { acao: 'marcar', tipo: 'LINK_GERAL', codigo, ...pessoas } : { acao: 'marcar', tipo: 'FAMILIA', familiaId: codigo, ...pessoas };
}

/** aria-disabled em vez de disabled: ao chegar no limite, o foco do teclado continua no botão. */
export function Passo({ id, rotulo, ajuda, valor, maximo = MAXIMO, aoMudar }: { id: string; rotulo: string; ajuda?: string; valor: number; maximo?: number; aoMudar: (v: number) => void }) {
  const teto = Math.min(maximo, MAXIMO), botao = (nome: string, sinal: string, novo: number, para: boolean) =>
    <button type="button" aria-label={`${nome}: ${rotulo}`} aria-disabled={para || undefined} onClick={() => { if (!para) aoMudar(novo); }}>{sinal}</button>;
  return <div className={ui.conta}><span id={id}>{rotulo}{ajuda && <small>{ajuda}</small>}</span>
    <div className={ui.passo} role="group" aria-labelledby={id}>{botao('Diminuir', '−', valor - 1, valor <= 0)}<output aria-live="polite">{valor}</output>{botao('Aumentar', '+', valor + 1, valor >= teto)}</div></div>;
}

/** Marcações com o desfazer. `precisaDeMotivo` decide na hora do toque se a pessoa escolhe um motivo antes. */
export function Marcas({ marcas, comNome = false, podeDesfazer, precisaDeMotivo, aoDesfazer }: { marcas: readonly Marca[]; comNome?: boolean; podeDesfazer: boolean; precisaDeMotivo: (id: string) => boolean; aoDesfazer: (m: Marca, motivo: Motivo | null) => void }) {
  const [pedindo, setPedindo] = useState('');
  const hoje = marcas.length ? diaDe(marcas[marcas.length - 1].em) : '';
  return <ul className={ui.marcas}>{marcas.map(m => {
    const quem = m.tipo === 'CASA' ? contado(m.adultos + m.criancas + m.aniversariantes, 'pessoa', 'pessoas') : gente(m.adultos, m.criancas), nome = m.nome ?? 'Sem convite';
    return <li key={m.id}><span className={m.desfeita ? ui.foi : undefined}>{comNome || (m.tipo === 'SEM_CONVITE' && m.nome) ? nome : quem}
      <small>{comNome || (m.tipo === 'SEM_CONVITE' && m.nome) ? `${quem}, ` : ''}{diaDe(m.em) === hoje ? '' : `${diaDe(m.em)}, `}{horaDe(m.em)}, {m.aqui ? 'este aparelho' : 'outro aparelho'}{m.criancasGratis ? `, ${contado(m.criancasGratis, 'não paga', 'não pagam')}` : ''}</small></span>
      {m.aEnviar && !m.desfeita && <span className={`${ui.selo} ${ui.atencao}`}>a enviar</span>}
      {m.desfeita ? <small>Desfeito: {motivoEscrito(m.desfeita.motivo)}</small>
        : !podeDesfazer ? null
          : pedindo === m.id ? <Motivos nome={nome} aoEscolher={motivo => { setPedindo(''); aoDesfazer(m, motivo); }} aoVoltar={() => setPedindo('')} />
            : <button type="button" className={ui.leve} aria-label={`Desfazer: ${nome}, ${quem}, ${horaDe(m.em)}`} onClick={() => { if (precisaDeMotivo(m.id)) setPedindo(m.id); else aoDesfazer(m, null); }}>Desfazer</button>}</li>;
  })}</ul>;
}

export function Motivos({ nome, aoEscolher, aoVoltar }: { nome: string; aoEscolher: (m: Motivo) => void; aoVoltar?: () => void }) {
  return <span className={ui.motivos} role="group" aria-label={`Por que desfazer: ${nome}`}>{MOTIVOS.map(([id, texto], i) => <button type="button" key={id} autoFocus={Boolean(aoVoltar) && i === 0} className={ui.mini} onClick={() => aoEscolher(id)}>{texto}</button>)}
    {aoVoltar && <button type="button" className={ui.leve} onClick={aoVoltar}>Voltar</button>}</span>;
}

export default function PainelChegada({ alvo, dados, visao, inicial, impedimento, titulo, aoMarcar, aoFechar, children }: {
  alvo: Alvo; dados: DadosDaPorta; visao: Visao; inicial: Quantos; impedimento: string; titulo: ReactNode; aoMarcar: (c: Chegada) => void; aoFechar: () => void; children?: ReactNode;
}) {
  const [q, setQ] = useState(inicial);
  const regra = dados.regra.regra, casa = alvo.tipo === 'CASA', corrigindo = alvo.tipo !== 'CASA' && Boolean(alvo.corrigir);
  const item = alvo.tipo === 'FAMILIA' ? dados.itens.find(i => i.chave === alvo.chave) : undefined, ja = alvo.tipo === 'FAMILIA' ? visao.chegaram.get(alvo.chave)?.total ?? 0 : 0;
  // Uma mudança em adultos ou crianças leva junto a parte que não paga, para nunca passar do total.
  const mudar = (parte: Partial<Quantos>) => setQ(antes => { const n = { ...antes, ...parte }; return { ...n, criancasGratis: Math.min(n.criancasGratis, n.criancas), babas: Math.min(n.babas, n.adultos) }; });
  const total = q.adultos + q.criancas + (casa ? q.aniversariantes : 0);
  const separa = !casa && ((q.criancas > 0 && regra.criancaGratisMeses !== null) || (q.adultos > 0 && !regra.babaPaga)), montada = montarChegada(alvo, q, dados);
  // A mesma conta do placar, com o limite de crianças que não pagam: o botão nunca promete o que a contagem não confirma.
  const pagam = montada.tipo === 'CASA' ? 0 : contar([...visao.validas, { ...montada, aniversariantes: 0 }], regra, dados.contagem.contratados).pagantes - visao.contagem.pagantes;
  const nomeCurto = alvo.tipo === 'SEM_CONVITE' && [...q.nome.trim()].length === 1;
  const sub = casa ? `Marque para saber quantos estão na festa. ${contaDaCasa(regra)}.`
    : alvo.tipo === 'SEM_CONVITE' ? 'Quem não está na lista entra na conta do mesmo jeito.'
      : !item ? 'Marque quem chegou.' : item.situacao === 'NAO_VAI' ? 'Respondeu que não vem. Marque quem chegou.'
        : `${item.situacao === 'SEM_RESPOSTA' ? 'Não respondeu ao convite. Previsto' : 'Confirmou'}: ${gente(item.adultos, item.criancas)}.`;
  return <section className={ui.card} aria-labelledby="titulo-painel">
    <div className={ui.cabecalho}>{titulo}<button type="button" className={ui.leve} onClick={aoFechar}>Fechar</button></div>
    <p className={ui.ajuda}>{sub}</p>
    {corrigindo && <p className={ui.aviso}>A idade de quem não paga mudou{regra.criancaGratisMeses === null ? ': agora toda criança paga' : ` para ${idadeEscrita(regra.criancaGratisMeses)}`}. Confira as crianças e marque de novo.</p>}
    {!corrigindo && item && item.situacao !== 'NAO_VAI' && ja > 0 && ja >= item.adultos + item.criancas && <p className={ui.aviso}>Esta família já chegou completa. Marque só se veio mais gente.</p>}
    {alvo.tipo === 'FAMILIA' && dados.repetidas.includes(alvo.chave) && <p className={ui.aviso}>A chegada foi marcada em dois aparelhos. Se foi repetida, desfaça uma delas.</p>}
    {impedimento ? <p className={ui.aviso}>{impedimento}</p> : <form onSubmit={e => { e.preventDefault(); if (total && !nomeCurto) aoMarcar(montada); }}>
      <h3>Quem chegou agora</h3>
      {casa && <Passo id="q-aniversariante" rotulo="Aniversariante" valor={q.aniversariantes} maximo={10} aoMudar={v => mudar({ aniversariantes: v })} />}
      <Passo id="q-adultos" rotulo={casa ? 'Pais e outros adultos' : 'Adultos'} valor={q.adultos} aoMudar={v => mudar({ adultos: v })} />
      {!casa && !regra.babaPaga && q.adultos > 0 && <Passo id="q-babas" rotulo="Desses, quantos são babás?" ajuda="Não pagam" valor={q.babas} maximo={q.adultos} aoMudar={v => mudar({ babas: v })} />}
      <Passo id="q-criancas" rotulo={casa ? 'Irmãos' : 'Crianças'} valor={q.criancas} aoMudar={v => mudar({ criancas: v })} />
      {!casa && regra.criancaGratisMeses !== null && q.criancas > 0 && <Passo id="q-gratis" rotulo="Dessas, quantas não pagam?" ajuda={`Até ${idadeEscrita(regra.criancaGratisMeses)}`} valor={q.criancasGratis} maximo={q.criancas} aoMudar={v => mudar({ criancasGratis: v })} />}
      {alvo.tipo === 'SEM_CONVITE' && <><label className={ui.nome}>Nome de um adulto (se quiser)<input maxLength={100} autoComplete="off" value={q.nome} aria-describedby="nome-ajuda" aria-invalid={nomeCurto || undefined} onChange={e => setQ({ ...q, nome: e.target.value })} /></label>
        <p id="nome-ajuda" className={ui.ajuda}>{nomeCurto ? 'Escreva pelo menos 2 letras ou deixe em branco.' : 'Não escreva nome de criança.'}</p></>}
      <button type="submit" className={`${ui.principal} ${ui.marcar}`} disabled={!total || nomeCurto}>{total ? `Marcar ${contado(total, 'chegada', 'chegadas')}${separa ? ` (${contado(pagam, 'paga', 'pagam')})` : ''}` : 'Marcar chegada'}</button>
    </form>}
    {children}
  </section>;
}
