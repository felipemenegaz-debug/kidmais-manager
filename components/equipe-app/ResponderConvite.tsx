'use client';
import { useEffect, useRef, useState } from 'react';
import { postarPublico } from '@/components/acesso/token';
import e from './AppEquipe.module.css';

/**
 * Responder ao convite pela conta do aplicativo (fatia B2b da tela B, 26/12/2026). Usa o servidor da B1b (/equipe-app/api/convite):
 * ao abrir, pede "ver" para receber os termos do convite e os avisos (chamada com vagas cheias, convite reaberto, menor em turno da
 * noite); aceitar e recusar mandam os mesmos termos, e o servidor confere tudo de novo. Quem é a pessoa sai da sessão, nunca daqui.
 * - 401: a sessão acabou; o aplicativo relê e mostra a entrada.
 * - 503: o servidor ainda não aceita resposta pela conta; volta o texto de responder pelo link.
 * - 400 e 404: o convite saiu (outra resposta, prazo, mudança do buffet).
 * O resultado fica na tela até a pessoa voltar; o aplicativo só relê a lista depois disso.
 */

type Aberta = { situacao: 'ABERTA'; termos: string; chamada?: boolean; cheia?: boolean; reaberto?: boolean; menorNoturno?: true; aviso?: string };
type Espera = { situacao: 'ESPERA'; mensagem: string; termos: string };
export type RespostaConvite = Aberta | Espera | { situacao: 'ACEITA' } | { situacao: 'RECUSADA'; saiuDaEspera?: boolean }
  | { situacao: 'INDISPONIVEL' | 'NAO_CONFIRMADO'; mensagem: string; menorNoturno?: true };

type Estado = { t: 'lendo' } | { t: 'falha'; mensagem: string } | { t: 'pelo-link' } | { t: 'resposta'; r: RespostaConvite };

export const URL_CONVITE = '/equipe-app/api/convite';
const SAIU_DO_CONVITE = 'Este convite não está mais disponível.';
const SAIU_DA_ESPERA = 'Você saiu da lista de espera. O buffet já vê sua resposta.';

/** Texto curto para quem usa leitor de tela (o resultado também aparece na tela). */
function anuncio(s: Estado) {
  if (s.t !== 'resposta') return s.t === 'falha' ? s.mensagem : '';
  const r = s.r;
  if (r.situacao === 'ABERTA') return '';
  if (r.situacao === 'ACEITA') return 'Convite aceito. Você está na equipe.';
  if (r.situacao === 'RECUSADA') return r.saiuDaEspera ? SAIU_DA_ESPERA : 'Convite recusado.';
  if (r.situacao === 'ESPERA') return 'Você ficou na lista de espera.';
  return r.mensagem;
}

export function ResponderConvite({ ofertaId, aoResponder, aoPerderAcesso }: { ofertaId: string; aoResponder: () => void; aoPerderAcesso: () => void }) {
  const [s, setS] = useState<Estado>({ t: 'lendo' }), [enviando, setEnviando] = useState(false), [erro, setErro] = useState(''), [confirmar, setConfirmar] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null), vez = useRef(0);
  const final = s.t === 'resposta' && s.r.situacao !== 'ABERTA' ? s.r.situacao : '';

  async function pedir(acao: 'ver' | 'aceitar' | 'recusar') {
    const termos = s.t === 'resposta' && (s.r.situacao === 'ABERTA' || s.r.situacao === 'ESPERA') ? s.r.termos : null;
    if (acao !== 'ver' && (!termos || enviando)) return;
    const n = ++vez.current;
    if (acao === 'ver') setS({ t: 'lendo' }); else setEnviando(true);
    setErro('');
    const r = await postarPublico<RespostaConvite>(URL_CONVITE, acao === 'ver' ? { acao, ofertaId } : { acao, ofertaId, termos });
    if (n !== vez.current) return;
    setEnviando(false);
    if (r.ok) { setS({ t: 'resposta', r: r.data }); setConfirmar(false); if (acao !== 'ver') aoResponder(); return; }
    if (r.status === 401) return aoPerderAcesso();
    if (r.status === 503) return setS({ t: 'pelo-link' });
    if (r.status === 400 || r.status === 404) { setS({ t: 'resposta', r: { situacao: 'INDISPONIVEL', mensagem: SAIU_DO_CONVITE } }); if (acao !== 'ver') aoResponder(); return; }
    // Sem resposta ou erro do servidor: ao abrir, mostra o erro com "Tentar de novo"; ao responder, os botões ficam para repetir.
    if (acao === 'ver') setS({ t: 'falha', mensagem: r.erro }); else setErro(r.erro);
  }

  useEffect(() => {
    const t = setTimeout(() => { void pedir('ver'); }, 0);
    const pedidos = vez; // contador de pedidos, não um elemento: o valor atual na saída é o que se quer
    return () => { clearTimeout(t); pedidos.current++; };
    // Um pedido por convite aberto: a função muda a cada render, o convite não.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ofertaId]);
  // Resposta dada: o foco vai ao título do resultado (a parte de baixo da tela troca inteira).
  useEffect(() => { if (final) titulo.current?.focus(); }, [final]);

  const vivo = <p className={e.soLeitor} role="status">{anuncio(s)}</p>;
  if (s.t === 'lendo') return <section className={e.card} aria-busy="true"><h2>Para responder</h2><p className={e.nota}>Conferindo o convite…</p>{vivo}</section>;
  if (s.t === 'falha') return <section className={e.card}><h2>Para responder</h2><p className={e.erro} role="alert">{s.mensagem}</p>
    <button type="button" className={e.botao} onClick={() => void pedir('ver')}>Tentar de novo</button></section>;
  if (s.t === 'pelo-link') return <section className={e.card}><h2>Para responder</h2><p>Abra a mensagem que o buffet mandou com o link deste convite. Lá você aceita ou diz que não pode.</p>
    <p className={e.nota}>Não achou a mensagem? Peça ao buffet para mandar de novo.</p></section>;

  const r = s.r, falhou = erro && <p className={e.erro} role="alert">{erro}</p>;
  if (r.situacao === 'ACEITA') return <section className={e.card}><h2 ref={titulo} tabIndex={-1}>Combinado! Você está na equipe</h2>
    <p>O buffet já vê sua confirmação. A festa aparece na sua agenda.</p><p className={e.nota}>Se não puder mais ir, avise o buffet o quanto antes.</p>{vivo}</section>;
  if (r.situacao === 'RECUSADA') return <section className={e.card}><h2 ref={titulo} tabIndex={-1}>{r.saiuDaEspera ? 'Você saiu da lista de espera' : 'Pronto, você recusou'}</h2>
    <p>{r.saiuDaEspera ? 'O buffet já vê sua resposta.' : 'O buffet já vê sua resposta. Recusar não prejudica seus próximos convites.'}</p>{vivo}</section>;
  if (r.situacao === 'INDISPONIVEL' || r.situacao === 'NAO_CONFIRMADO') return <section className={e.aviso}><h2 ref={titulo} tabIndex={-1}>{r.menorNoturno ? 'Não dá para aceitar este convite' : 'Não deu para responder'}</h2>
    <p>{r.mensagem}</p>{vivo}</section>;
  if (r.situacao === 'ESPERA') return <section className={e.card}><h2 ref={titulo} tabIndex={-1}>Você está na lista de espera</h2><p>{r.mensagem}</p>{falhou}
    {!confirmar ? <button type="button" className={e.secundario} disabled={enviando} onClick={() => setConfirmar(true)}>Sair da lista de espera</button>
      : <div className={e.acoes}><p className={e.forte}>Sair da lista de espera?</p>
        <button type="button" className={e.botao} disabled={enviando} onClick={() => void pedir('recusar')}>{enviando ? 'Enviando…' : 'Sim, sair'}</button>
        <button type="button" className={e.discreto} disabled={enviando} onClick={() => setConfirmar(false)}>Voltar</button></div>}
    {vivo}</section>;

  // Convite aberto (a guarda só estreita o tipo: as outras situações já voltaram acima).
  if (r.situacao !== 'ABERTA') return null;
  return <section className={e.card}><h2>Para responder</h2>
    {r.reaberto && !r.cheia && <p className={e.certo}>Abriu uma vaga e você estava em primeiro na lista de espera.</p>}
    {r.menorNoturno ? <p className={e.erro}>{r.aviso}</p>
      : r.cheia ? <p className={e.nota}>{r.reaberto ? 'A vaga que tinha aberto já foi preenchida. Se aceitar, você volta para a lista de espera; se uma vaga abrir antes, você já fica na equipe.'
        : 'As vagas já foram preenchidas. Se aceitar, você entra na lista de espera; se uma vaga abrir antes, você já fica na equipe.'}</p>
      : r.chamada && <p className={e.nota}>Nesta chamada, fica com a vaga quem aceitar primeiro.</p>}
    {falhou}
    {!confirmar ? <div className={e.acoes}>
      {!r.menorNoturno && <button type="button" className={e.botao} disabled={enviando} onClick={() => void pedir('aceitar')}>{enviando ? 'Enviando…' : r.cheia ? 'Aceitar e entrar na lista de espera' : 'Aceitar convite'}</button>}
      <button type="button" className={e.secundario} disabled={enviando} onClick={() => setConfirmar(true)}>Não posso</button>
      <p className={e.nota}>Recusar não prejudica seus próximos convites.</p></div>
      : <div className={e.acoes}><p className={e.forte}>Recusar este convite?</p>
        <button type="button" className={e.botao} disabled={enviando} onClick={() => void pedir('recusar')}>{enviando ? 'Enviando…' : 'Sim, recusar'}</button>
        <button type="button" className={e.discreto} disabled={enviando} onClick={() => setConfirmar(false)}>Voltar</button></div>}
    {vivo}</section>;
}
