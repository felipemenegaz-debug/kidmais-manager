'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import admin from '@/components/admin/admin.module.css';
import { postarPublico, useTokenDoFragmento } from '@/components/acesso/token';
import { textoCompensacao, textoValor } from '@/lib/equipe/convites-mensagem';

/**
 * Convite de trabalho da equipe (M02-F2), para quem recebeu o link. A página é sempre a mesma entrada genérica: os
 * detalhes (buffet, função, tarefas, turno, local, valor, prazo e compensação) só aparecem depois de tocar em "Ver
 * convite", e aceitar e recusar são botões próprios. Link errado ou antigo mostra a mensagem genérica; convite que já não
 * vale mostra a mensagem simples do servidor (vaga preenchida ou convite encerrado), sem dado de terceiros.
 * O rodapé diz quem usa os dados da pessoa e leva ao aviso de privacidade (D-EF-8), em qualquer estado do convite.
 * Acessibilidade: o foco nunca se perde e cada coisa é lida uma vez. Vai ao título dos detalhes, à pergunta da recusa, ao
 * resultado final ou ao título da espera; "Voltar" e falha no envio devolvem ao botão. A região aria-live fixa só fala na
 * espera, em que o foco fica no título e não na frase.
 */

type Aberta = {
  situacao: 'ABERTA'; buffet: string; nome: string; funcao: string; tarefas: string; inicio: string; fim: string;
  local: { estabelecimento: string | null; salao: string | null }; valorCentavos: number | null; compensacaoCentavos: number | null; prazo: string; termos: string;
  /** Tela B (chamada em lote): vagas já preenchidas (quem aceita entra na espera) e convite reaberto da lista de espera. */
  chamada?: boolean; cheia?: boolean; reaberto?: boolean;
};
/** Lista de espera da chamada: aceitou depois de as vagas serem preenchidas; pode sair da lista (recusar). */
type Espera = { situacao: 'ESPERA'; mensagem: string; termos: string };
type Resposta = Aberta | Espera | { situacao: 'INDISPONIVEL' | 'NAO_CONFIRMADO'; mensagem: string } | { situacao: 'ACEITA' } | { situacao: 'RECUSADA'; saiuDaEspera?: boolean };

const INDISPONIVEL = 'Este convite não está disponível. Se precisar, fale com o buffet que enviou o link.';
const URL_API = '/api/acesso/equipe';
/** Rótulo discreto e valor em destaque (P3 da Fable, r3). */
const DT = { fontSize: '0.85em', opacity: 0.75, marginTop: 10 } as const;
const DD = { fontWeight: 600, margin: '2px 0 0' } as const;
const dataHora = (l: string) => `${l.slice(8, 10)}/${l.slice(5, 7)}/${l.slice(0, 4)} às ${l.slice(11, 16)}`;

/** Frase do resultado. Com os detalhes abertos fica vazia (o título em foco já é lido). */
function resultado(r: Resposta | null) {
  if (!r || r.situacao === 'ABERTA') return '';
  if (r.situacao === 'ACEITA') return 'Pronto! Você aceitou o convite. O buffet já vê sua confirmação.';
  if (r.situacao === 'RECUSADA') return r.saiuDaEspera ? 'Você saiu da lista de espera. Obrigado por avisar.' : 'Convite recusado. Obrigado por responder.';
  return r.mensagem;
}

export default function ConviteEquipe() {
  const segredo = useTokenDoFragmento();
  const [r, setR] = useState<Resposta | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [confirmarRecusa, setConfirmarRecusa] = useState(false);
  const tituloRef = useRef<HTMLHeadingElement | null>(null);
  const esperaRef = useRef<HTMLHeadingElement | null>(null);
  const resultadoRef = useRef<HTMLParagraphElement | null>(null);
  const perguntaRef = useRef<HTMLParagraphElement | null>(null);
  /** Botão que abre a pergunta da recusa, e botão que envia: só um de cada na tela por vez. */
  const recusarRef = useRef<HTMLButtonElement | null>(null);
  const enviarRef = useRef<HTMLButtonElement | null>(null);
  const voltou = useRef(false);
  const aberta = r?.situacao === 'ABERTA';
  const naEspera = r?.situacao === 'ESPERA';
  useEffect(() => { if (aberta) tituloRef.current?.focus(); }, [aberta]);
  // Ao entrar na lista de espera, o foco vai para o título da seção (a tela troca inteira).
  useEffect(() => { if (naEspera) esperaRef.current?.focus(); }, [naEspera]);
  const frase = resultado(r);
  const final = frase !== '' && !naEspera;
  // No resultado final os botões somem: o foco vai para a frase.
  useEffect(() => { if (final) resultadoRef.current?.focus(); }, [final]);
  // A pergunta troca de lugar com os botões; "Voltar" devolve ao botão que a abriu.
  useEffect(() => {
    if (confirmarRecusa) perguntaRef.current?.focus();
    else if (voltou.current) recusarRef.current?.focus();
    voltou.current = false;
  }, [confirmarRecusa]);
  // O botão fica desativado durante o envio e pode perder o foco: na falha, volta para ele.
  useEffect(() => { if (erro && !ocupado) enviarRef.current?.focus(); }, [erro, ocupado]);

  async function pedir(acao: 'ver' | 'aceitar' | 'recusar') {
    if (!segredo || ocupado) return;
    setOcupado(true); setErro('');
    const termos = r && (r.situacao === 'ABERTA' || r.situacao === 'ESPERA') ? r.termos : undefined;
    const res = await postarPublico<Resposta>(URL_API, acao === 'ver' ? { acao, segredo } : { acao, segredo, termos });
    setOcupado(false);
    if (res.ok) { setR(res.data); setConfirmarRecusa(false); }
    else if (res.status === 404 || res.status === 400) setR({ situacao: 'INDISPONIVEL', mensagem: INDISPONIVEL });
    else setErro(res.erro);
  }

  function voltar() { voltou.current = true; setConfirmarRecusa(false); }

  const semLink = segredo === null;
  return <main className={`${admin.page} ${admin.login}`}>
    <h1>iA.Fest</h1>
    <h2>Convite de trabalho</h2>
    <p aria-live="polite" role="status" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>{naEspera ? frase : ''}</p>
    {erro && <p role="alert">{erro}</p>}
    {!r && <>
      <p>{semLink ? INDISPONIVEL : 'Você recebeu um convite para trabalhar em uma festa. Toque abaixo para ver os detalhes e responder.'}</p>
      {!semLink && <button ref={enviarRef} type="button" disabled={ocupado || segredo === undefined} onClick={() => pedir('ver')}>{ocupado ? 'Abrindo…' : 'Ver convite'}</button>}
    </>}
    {r?.situacao === 'ABERTA' && <section aria-labelledby="convite-detalhes">
      <h3 id="convite-detalhes" ref={tituloRef} tabIndex={-1}>Detalhes do convite</h3>
      {r.reaberto && !r.cheia && <p role="note"><strong>Convite reaberto:</strong> abriu uma vaga e você estava em primeiro na lista de espera.</p>}
      <p>Olá, {r.nome}! <b>{r.buffet}</b> convida você:</p>
      <dl>
        <dt style={DT}>Função</dt><dd style={DD}>{r.funcao}</dd>
        {r.tarefas && <><dt style={DT}>Tarefas</dt><dd style={{ ...DD, whiteSpace: 'pre-wrap' }}>{r.tarefas}</dd></>}
        <dt style={DT}>Turno</dt><dd style={DD}>{dataHora(r.inicio)} até {r.fim.slice(11, 16)}</dd>
        {(r.local.estabelecimento || r.local.salao) && <><dt style={DT}>Local</dt><dd style={DD}>{[r.local.estabelecimento, r.local.salao].filter(Boolean).join(' · ')}</dd></>}
        <dt style={DT}>Valor</dt><dd style={DD}>{textoValor(r.valorCentavos)}</dd>
        <dt style={DT}>Se o buffet dispensar você depois do aceite</dt><dd style={DD}>{textoCompensacao(r.compensacaoCentavos)}</dd>
        <dt style={DT}>Responda até</dt><dd style={DD}>{dataHora(r.prazo)}</dd>
      </dl>
      {r.cheia && <p role="note">{r.reaberto
        ? 'A vaga que tinha aberto já foi preenchida. Se aceitar, você volta para a lista de espera; se uma vaga abrir antes, você já fica confirmado(a).'
        : 'As vagas já foram preenchidas. Se aceitar, você entra na lista de espera; se uma vaga abrir antes, você já fica confirmado(a).'}</p>}
      {!confirmarRecusa ? <p style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <button ref={enviarRef} type="button" disabled={ocupado} onClick={() => pedir('aceitar')}>{ocupado ? 'Enviando…' : r.cheia ? 'Aceitar e entrar na lista de espera' : 'Aceitar'}</button>
        <button ref={recusarRef} type="button" disabled={ocupado} onClick={() => setConfirmarRecusa(true)}>Recusar</button>
      </p> : <>
        {/* A pergunta fica na própria linha, acima dos botões, também em 360 px. */}
        <p ref={perguntaRef} tabIndex={-1}><strong>Recusar este convite?</strong></p>
        <p style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <button ref={enviarRef} type="button" disabled={ocupado} onClick={() => pedir('recusar')}>Sim, recusar</button>
          <button type="button" disabled={ocupado} onClick={voltar}>Voltar</button>
        </p>
      </>}
    </section>}
    {r?.situacao === 'ESPERA' && <section aria-labelledby="convite-espera">
      <h3 id="convite-espera" ref={esperaRef} tabIndex={-1}>Lista de espera</h3>
      <p>{frase}</p>
      {!confirmarRecusa ? <p><button ref={recusarRef} type="button" disabled={ocupado} onClick={() => setConfirmarRecusa(true)}>Sair da lista de espera</button></p> : <>
        <p ref={perguntaRef} tabIndex={-1}><strong>Sair da lista de espera?</strong></p>
        <p style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <button ref={enviarRef} type="button" disabled={ocupado} onClick={() => pedir('recusar')}>Sim, sair</button>
          <button type="button" disabled={ocupado} onClick={voltar}>Voltar</button>
        </p>
      </>}
    </section>}
    {final && <p ref={resultadoRef} tabIndex={-1}>{frase}</p>}
    <p style={{ marginTop: 24, fontSize: '0.9em' }}>O buffet usa seu nome e telefone para convidar, montar a escala e pagar. <Link href="/privacidade#profissionais" target="_blank" rel="noopener noreferrer">Veja como cuidamos dos seus dados</Link>.</p>
  </main>;
}
