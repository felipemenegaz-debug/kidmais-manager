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
 * `aoEnviar`: avisa o aplicativo de que uma resposta está a caminho, para uma releitura que termine antes dela não fechar o detalhe.
 * `aoFalharFora`: a resposta falhou (limite de pedidos, rede, servidor) depois de a pessoa sair desta tela; o aplicativo avisa na
 * tela que estiver aberta, sem trocar de tela (teste de staging de 28/12/2026: a recusa com 429 se perdia sem aviso).
 */
export type FalhaFora = { acao: 'aceitar' | 'recusar' | 'sair'; mensagem: string };

type Aberta = { situacao: 'ABERTA'; termos: string; chamada?: boolean; cheia?: boolean; reaberto?: boolean; menorNoturno?: true; aviso?: string };
type Espera = { situacao: 'ESPERA'; mensagem: string; termos: string };
export type RespostaConvite = Aberta | Espera | { situacao: 'ACEITA' } | { situacao: 'RECUSADA'; saiuDaEspera?: boolean }
  | { situacao: 'INDISPONIVEL' | 'NAO_CONFIRMADO'; mensagem: string; menorNoturno?: true };

type Estado = { t: 'lendo' } | { t: 'falha'; mensagem: string } | { t: 'pelo-link' } | { t: 'resposta'; r: RespostaConvite };

export const URL_CONVITE = '/equipe-app/api/convite';
const SAIU_DO_CONVITE = 'Este convite não está mais disponível.';
const VE_RESPOSTA = 'O buffet já vê sua resposta.';

/**
 * Leitor de tela: o resultado é lido pelo foco no título; aqui vai só o que o título não diz. Repetir o resultado nesta área fazia
 * o leitor falar duas vezes (Narrador, 02/01/2027: "Você ficou na lista de espera", "Você está na lista de espera").
 * A falha ao abrir já é lida pelo alerta.
 */
function anuncio(s: Estado) {
  if (s.t !== 'resposta') return '';
  const r = s.r;
  if (r.situacao === 'RECUSADA' && r.saiuDaEspera) return VE_RESPOSTA;
  return r.situacao === 'INDISPONIVEL' || r.situacao === 'NAO_CONFIRMADO' ? r.mensagem : '';
}

/** Tempo em que "Sim, …" ignora o toque logo depois de abrir a confirmação: um toque duplo em "Não posso" não confirma sozinho. */
export const PAUSA_CONFIRMAR_MS = 400;

export function ResponderConvite({ ofertaId, aoResponder, aoPerderAcesso, aoEnviar, aoFalharFora }: { ofertaId: string; aoResponder: () => void; aoPerderAcesso: () => void; aoEnviar?: (enviando: boolean) => void; aoFalharFora?: (falha: FalhaFora) => void }) {
  const [s, setS] = useState<Estado>({ t: 'lendo' }), [enviando, setEnviando] = useState(false), [erro, setErro] = useState(''), [confirmar, setConfirmar] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null), cabeca = useRef<HTMLHeadingElement>(null), pergunta = useRef<HTMLParagraphElement>(null), vez = useRef(0), abriuEm = useRef(0);
  const abriu = useRef<HTMLButtonElement>(null), voltou = useRef(false);
  const final = s.t === 'resposta' && s.r.situacao !== 'ABERTA' ? s.r.situacao : '';

  async function pedir(acao: 'ver' | 'aceitar' | 'recusar') {
    const termos = s.t === 'resposta' && (s.r.situacao === 'ABERTA' || s.r.situacao === 'ESPERA') ? s.r.termos : null;
    if (acao !== 'ver' && (!termos || enviando)) return;
    const n = ++vez.current, tipo = acao === 'recusar' && s.t === 'resposta' && s.r.situacao === 'ESPERA' ? 'sair' : acao;
    if (acao === 'ver') setS({ t: 'lendo' }); else { setEnviando(true); aoEnviar?.(true); }
    setErro('');
    const r = await postarPublico<RespostaConvite>(URL_CONVITE, acao === 'ver' ? { acao, ofertaId } : { acao, ofertaId, termos });
    // O servidor já decidiu: o aplicativo relê mesmo se a pessoa voltou no meio do envio (só a tela deste convite deixa de mudar).
    // No "ver", também relê quando o convite já não está aberto (respondido em outro aparelho, prazo, vaga preenchida).
    const decidido = r.ok ? acao !== 'ver' || (r.data.situacao !== 'ABERTA' && r.data.situacao !== 'ESPERA') : r.status === 400 || r.status === 404;
    if (decidido) aoResponder();
    if (acao !== 'ver') aoEnviar?.(false);
    if (n !== vez.current) {
      // A pessoa saiu desta tela antes da resposta: a falha de um envio não pode sumir. O aplicativo avisa onde ela estiver.
      if (tipo !== 'ver' && !r.ok && !decidido) {
        if (r.status === 401) aoPerderAcesso();
        aoFalharFora?.({ acao: tipo, mensagem: r.erro });
      }
      return;
    }
    setEnviando(false);
    if (r.ok) { setS({ t: 'resposta', r: r.data }); setConfirmar(false); return; }
    if (r.status === 503) return setS({ t: 'pelo-link' });
    if (decidido) return setS({ t: 'resposta', r: { situacao: 'INDISPONIVEL', mensagem: SAIU_DO_CONVITE } });
    // 401: o aplicativo relê (sessão acabou: vai para a entrada). Se a sessão ainda vale, a mensagem fica à vista.
    if (r.status === 401) aoPerderAcesso();
    // Sem resposta ou erro do servidor: ao abrir, mostra o erro com "Tentar de novo"; ao responder, os botões ficam para repetir.
    if (acao === 'ver') setS({ t: 'falha', mensagem: r.erro }); else setErro(r.erro);
  }

  /** O botão some durante a nova tentativa: o foco vai antes para o título do cartão, que continua na tela até o resultado. */
  function tentarDeNovo() { cabeca.current?.focus(); void pedir('ver'); }
  function abrirConfirmacao() { abriuEm.current = Date.now(); setConfirmar(true); }
  function voltarDaConfirmacao() { voltou.current = true; setConfirmar(false); }
  function confirmarRecusa() { if (Date.now() - abriuEm.current >= PAUSA_CONFIRMAR_MS) void pedir('recusar'); }

  useEffect(() => {
    const t = setTimeout(() => { void pedir('ver'); }, 0);
    const pedidos = vez; // contador de pedidos, não um elemento: o valor atual na saída é o que se quer
    return () => { clearTimeout(t); pedidos.current++; };
    // Um pedido por convite aberto: a função muda a cada render, o convite não.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ofertaId]);
  // Resposta dada: o foco vai ao título do resultado (a parte de baixo da tela troca inteira).
  useEffect(() => { if (final) titulo.current?.focus(); }, [final]);
  // Confirmação aberta: o foco vai à pergunta, não ao botão que confirma (Enter repetido não recusa sem ler).
  // "Voltar" na confirmação: o foco volta ao botão que a abriu ("Não posso" ou "Sair da lista de espera"), e não ao começo da página.
  useEffect(() => { if (confirmar) pergunta.current?.focus(); else if (voltou.current) { voltou.current = false; abriu.current?.focus(); } }, [confirmar]);

  // Região viva única, sempre montada no mesmo lugar: o leitor de tela lê quando o texto muda.
  return <>{corpo()}<p className={e.soLeitor} role="status">{anuncio(s)}</p></>;

  function corpo() {
    // Mesmo título, na mesma posição, em "lendo", "falha", "pelo link" e convite aberto: o React mantém o elemento e o foco fica nele.
    // O resultado tem chave própria: título novo, para o foco ser lido mesmo se já estava no anterior.
    const cabecalho = <h2 ref={cabeca} tabIndex={-1}>Para responder</h2>;
    if (s.t === 'lendo') return <section className={e.card} aria-busy="true">{cabecalho}<p className={e.nota}>Conferindo o convite…</p></section>;
    if (s.t === 'falha') return <section className={e.card}>{cabecalho}<p key="erro" className={e.erro} role="alert">{s.mensagem}</p>
      <button type="button" className={e.botao} onClick={tentarDeNovo}>Tentar de novo</button></section>;
    if (s.t === 'pelo-link') return <section className={e.card}>{cabecalho}<p>Abra a mensagem que o buffet mandou com o link deste convite. Lá você aceita ou diz que não pode.</p>
      <p className={e.nota}>Não achou a mensagem? Peça ao buffet para mandar de novo.</p></section>;

    const r = s.r, falhou = erro && <p className={e.erro} role="alert">{erro}</p>;
    // Confirmação com botões de chave própria (o React não reaproveita o botão anterior) e "Sim, …" protegido do toque duplo.
    const confirmacao = (texto: string, sim: string) => <div key="confirmar" className={e.acoes}><p ref={pergunta} tabIndex={-1} className={e.forte}>{texto}</p>
      <button key="sim" type="button" className={e.botao} disabled={enviando} onClick={confirmarRecusa}>{enviando ? 'Enviando…' : sim}</button>
      <button key="voltar" type="button" className={e.discreto} disabled={enviando} onClick={voltarDaConfirmacao}>Voltar</button></div>;
    if (r.situacao === 'ACEITA') return <section key={`resultado-${r.situacao}`} className={e.card}><h2 ref={titulo} tabIndex={-1}>Combinado! Você está na equipe</h2>
      <p>O buffet já vê sua confirmação. A festa aparece na sua agenda.</p><p className={e.nota}>Se não puder mais ir, avise o buffet o quanto antes.</p></section>;
    if (r.situacao === 'RECUSADA') return <section key={`resultado-${r.situacao}`} className={e.card}><h2 ref={titulo} tabIndex={-1}>{r.saiuDaEspera ? 'Você saiu da lista de espera' : 'Pronto, você recusou'}</h2>
      <p>{r.saiuDaEspera ? VE_RESPOSTA : 'O buffet já vê sua resposta. Recusar não prejudica seus próximos convites.'}</p></section>;
    if (r.situacao === 'INDISPONIVEL' || r.situacao === 'NAO_CONFIRMADO') return <section key={`resultado-${r.situacao}`} className={e.aviso}><h2 ref={titulo} tabIndex={-1}>{r.menorNoturno ? 'Não dá para aceitar este convite' : 'Não deu para responder'}</h2>
      <p>{r.mensagem}</p></section>;
    if (r.situacao === 'ESPERA') return <section key={`resultado-${r.situacao}`} className={e.card}><h2 ref={titulo} tabIndex={-1}>Você está na lista de espera</h2><p>{r.mensagem}</p>{falhou}
      {!confirmar ? <button key="sair" ref={abriu} type="button" className={e.secundario} disabled={enviando} onClick={abrirConfirmacao}>Sair da lista de espera</button>
        : confirmacao('Sair da lista de espera?', 'Sim, sair')}</section>;

    // Convite aberto (a guarda só estreita o tipo: as outras situações já voltaram acima).
    if (r.situacao !== 'ABERTA') return null;
    return <section className={e.card}>{cabecalho}
      {r.reaberto && !r.cheia && <p className={e.certo}>Abriu uma vaga e você estava em primeiro na lista de espera.</p>}
      {r.menorNoturno ? <p className={e.erro}>{r.aviso}</p>
        : r.cheia ? <p className={e.nota}>{r.reaberto ? 'A vaga que tinha aberto já foi preenchida. Se aceitar, você volta para a lista de espera; se uma vaga abrir antes, você já fica na equipe.'
          : 'As vagas já foram preenchidas. Se aceitar, você entra na lista de espera; se uma vaga abrir antes, você já fica na equipe.'}</p>
        : r.chamada && <p className={e.nota}>Nesta chamada, fica com a vaga quem aceitar primeiro.</p>}
      {falhou}
      {!confirmar ? <div key="responder" className={e.acoes}>
        {!r.menorNoturno && <button key="aceitar" type="button" className={e.botao} disabled={enviando} onClick={() => void pedir('aceitar')}>{enviando ? 'Enviando…' : r.cheia ? 'Aceitar e entrar na lista de espera' : 'Aceitar convite'}</button>}
        <button key="nao" ref={abriu} type="button" className={e.secundario} disabled={enviando} onClick={abrirConfirmacao}>Não posso</button>
        <p className={e.nota}>Recusar não prejudica seus próximos convites.</p></div>
        : confirmacao('Recusar este convite?', 'Sim, recusar')}
    </section>;
  }
}
