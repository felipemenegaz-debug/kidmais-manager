'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { postarPublico } from '@/components/acesso/token';
import type { ConviteDoApp, DadosDoApp, EscalaDoApp } from '@/lib/equipe-app/leitura';
import { MSG_LIGAR_PARCIAL } from '@/lib/equipe-app/textos';
import e from './AppEquipe.module.css';
import { Cadastro, ConfirmarEntrada, ENTRADA, Pronto, SemAcesso, type Situacao, type Versoes } from './Entrada';
import { PedirCadastro } from './Pedido';
import { prepararSemInternet, trocarCodigo, trocarSegredo, useCodigo, useSegredo } from './navegador';
import { ContaExcluida } from './ExcluirConta';
import { Historico } from './Historico';
import { Atualizar, Icone, Topo } from './pecas';
import { ResponderConvite, type FalhaFora } from './ResponderConvite';
import { Agenda, Convites, Detalhe, Perfil } from './Telas';

/**
 * Aplicativo do freelancer (M02-F5a). Com link na mão, primeiro confere o link; sem link, abre pela sessão do aparelho. Todo dado vem
 * do servidor a cada abertura; nada fica guardado no aparelho além do cookie da sessão.
 */
type Tela = { t: 'carregando' } | { t: 'fora'; mensagem?: string } | { t: 'falha'; mensagem: string; segredo: string | null; semResposta?: boolean }
  | { t: 'link'; s: Situacao; segredo: string } | { t: 'excluida' } | { t: 'pronto'; d: DadosDoApp } | { t: 'dentro'; d: DadosDoApp };
type Aba = 'convites' | 'agenda' | 'historico' | 'perfil';
const ABAS = [['convites', 'Convites', 'convite'], ['agenda', 'Agenda', 'agenda'], ['historico', 'Histórico', 'historico'], ['perfil', 'Perfil', 'perfil']] as const;

/** Com o aplicativo aberto na tela, relê sozinho a cada minuto. Uma leitura sem resposta desiste em 15 s. */
const RELER_MS = 60_000, ESPERA_MS = 15_000;
/** Status de quem não teve resposta: sem rede, ou servidor que não respondeu a tempo. */
const SEM_REDE = 0, DEMOROU = -1;
/** Sem abrir por falta de resposta, tenta de novo em 5, 10, 20, 40 e depois a cada 60 segundos. */
const esperaDaTentativa = (n: number) => Math.min(5_000 * 2 ** n, 60_000);

async function lerInicio(): Promise<{ status: number; d?: DadosDoApp; erro: string }> {
  const corte = new AbortController(), relogio = setTimeout(() => corte.abort(), ESPERA_MS);
  try {
    const r = await fetch('/equipe-app/api/inicio', { cache: 'no-store', signal: corte.signal });
    const j = await r.json().catch(() => null) as { ok?: boolean; data?: DadosDoApp; erro?: string } | null;
    if (r.ok && !j) throw new Error('resposta cortada no meio');
    return { status: r.status, d: r.ok && j?.ok ? j.data : undefined, erro: j?.erro ?? 'Não foi possível abrir agora.' };
  } catch { return corte.signal.aborted ? { status: DEMOROU, erro: 'O aplicativo demorou para responder. Tente de novo.' } : { status: SEM_REDE, erro: 'Sem conexão. Confira sua internet e tente de novo.' }; } finally { clearTimeout(relogio); }
}

const horaDe = (d: Date) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }).replace(':', 'h');
/** De quando são os dados que ficaram na tela: a hora e, se já virou o dia, a data. */
function textoSemLeitura(motivo: 'conexao' | 'servidor', lida: Date | null) {
  const agora = new Date(), dia = lida && lida.toDateString() !== agora.toDateString() ? `de ${lida.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}, ` : 'das ';
  return { motivo: motivo === 'conexao' ? 'Sem conexão.' : 'Não deu para atualizar.', hora: lida ? `Estes dados são ${dia}${horaDe(lida)}.` : '' };
}

/** Aviso de uma resposta que falhou depois de a pessoa sair do convite: o que não foi, de qual convite, o motivo e o que fazer. */
const RESPOSTA: Record<FalhaFora['acao'], string> = { aceitar: 'seu aceite', recusar: 'sua recusa', sair: 'sua saída da lista de espera' };
function textoDaFalha(c: ConviteDoApp, f: FalhaFora) {
  return `Não deu para enviar ${RESPOSTA[f.acao]} do convite ${c.funcao}, ${c.buffet}, ${c.inicio.slice(8, 10)}/${c.inicio.slice(5, 7)}. ${f.mensagem} Abra o convite e tente de novo.`;
}

const noDetalhe = (estado: unknown) => (estado as { detalheEquipe?: boolean } | null)?.detalheEquipe === true;

export default function AppEquipe({ hoje, versoes }: { hoje: string; versoes: Versoes }) {
  const segredo = useSegredo(), codigo = useCodigo();
  const [tela, setTela] = useState<Tela>({ t: 'carregando' }), [aba, setAba] = useState<Aba>('convites'), [abertoId, setAbertoId] = useState<string | null>(null), [aviso, setAviso] = useState<{ motivo: string; hora: string } | null>(null), [voltas, setVoltas] = useState(0);
  const [linkUsado, setLinkUsado] = useState<string | null>(null);
  const [atualizando, setAtualizando] = useState(false), [lidoAs, setLidoAs] = useState('');
  const vez = useRef(0), comLink = useRef(false), lendo = useRef(false), raiz = useRef<HTMLDivElement>(null), lida = useRef<Date | null>(null), avisado = useRef(false), tentativas = useRef(0), tentando = useRef(false);

  /**
   * Abre pela sessão. 'pronto' mostra antes a tela de instalar; 'reler' é a releitura com o aplicativo já aberto: sem conexão, fica o que
   * já estava na tela; com um link na mão ela não acontece, para não descartar a conferência dele. Só a chamada mais recente muda a tela.
   * Devolve se foi esta leitura que atualizou a tela.
   */
  const abrir = useCallback(async (modo: 'abrir' | 'pronto' | 'reler' = 'abrir') => {
    if (modo === 'reler' && comLink.current) return false;
    const n = ++vez.current, r = await lerInicio();
    if (n !== vez.current) return false;
    if (r.d) { lida.current = new Date(); prepararSemInternet(); }
    // A leitura pode terminar bem depois de a conexão cair: aí o aviso fica, com a hora nova.
    const desligado = navigator.onLine === false;
    setAviso(r.d && desligado ? textoSemLeitura('conexao', lida.current) : null);
    // Voltou depois de um aviso: o Histórico tem leitura própria e relê também.
    if (r.d && !desligado && avisado.current) { avisado.current = false; setVoltas(v => v + 1); }
    if (r.d) setTela({ t: modo === 'pronto' ? 'pronto' : 'dentro', d: r.d });
    else if (r.status === 401) { setAbertoId(null); setTela({ t: 'fora', mensagem: modo === 'reler' ? r.erro : undefined }); }
    else if (modo === 'reler') { avisado.current = true; setAviso(textoSemLeitura(r.status === SEM_REDE || desligado ? 'conexao' : 'servidor', lida.current)); }
    else setTela({ t: 'falha', mensagem: r.erro, segredo: null, semResposta: r.status <= SEM_REDE });
    return !!r.d;
  }, []);
  const conferir = useCallback(async (s: string) => {
    const n = ++vez.current, r = await postarPublico<Situacao>(ENTRADA, { acao: 'ver', segredo: s });
    if (n !== vez.current) return;
    if (!r.ok) return setTela({ t: 'falha', mensagem: r.erro, segredo: s, semResposta: r.status === SEM_REDE });
    setAbertoId(null);
    if (r.data.situacao === 'JA_ENTROU') { trocarSegredo(null); return; }
    setTela({ t: 'link', s: r.data, segredo: s });
  }, []);
  const tentar = useCallback((s: string | null) => { setTela({ t: 'carregando' }); void (s ? conferir(s) : abrir()); }, [conferir, abrir]);
  useEffect(() => { prepararSemInternet(); }, []);
  useEffect(() => { comLink.current = !!segredo; }, [segredo]);
  useEffect(() => {
    if (segredo === undefined) return;
    const t = setTimeout(() => { void (segredo ? conferir(segredo) : abrir()); }, 0);
    return () => clearTimeout(t);
  }, [segredo, conferir, abrir]);
  // Não abriu: tenta sozinho quando a conexão volta e, sem resposta, de tempos em tempos (Wi-Fi ligado sem internet não avisa a volta).
  // Sem passar por "Abrindo…", para não mexer no foco a cada tentativa. Com o pedido de cadastro na frente, não: tiraria o foco de quem está digitando.
  useEffect(() => {
    if (tela.t !== 'falha') { if (tela.t !== 'carregando') tentativas.current = 0; return; }
    if (codigo) return;
    const s = tela.segredo, voltou = () => {
      if (tentando.current) return; // uma de cada vez: a nova descartaria a que está para responder
      tentando.current = true; tentativas.current += 1;
      void (s ? conferir(s) : abrir()).finally(() => { tentando.current = false; });
    };
    window.addEventListener('online', voltou);
    const relogio = tela.semResposta ? setInterval(() => { if (document.visibilityState === 'visible') voltou(); }, esperaDaTentativa(tentativas.current)) : undefined;
    return () => { window.removeEventListener('online', voltou); clearInterval(relogio); };
  }, [tela, codigo, conferir, abrir]);
  // De volta ao aplicativo, quando a conexão volta e a cada minuto com ele na tela: relê, para o convite novo aparecer e o vencido sair.
  // Durante uma leitura pedida no botão, não: ela seria descartada.
  const dentro = tela.t === 'dentro';
  useEffect(() => {
    if (!dentro) return;
    const reler = () => { if (document.visibilityState === 'visible' && !lendo.current) void abrir('reler'); };
    const caiu = () => { avisado.current = true; setAviso(textoSemLeitura('conexao', lida.current)); };
    document.addEventListener('visibilitychange', reler); window.addEventListener('online', reler); window.addEventListener('offline', caiu);
    const relogio = setInterval(reler, RELER_MS);
    return () => { document.removeEventListener('visibilitychange', reler); window.removeEventListener('online', reler); window.removeEventListener('offline', caiu); clearInterval(relogio); };
  }, [dentro, abrir]);
  // Troca de tela leva o foco e a rolagem ao título (leitor de tela e teclado).
  // Guarda só o id: depois da releitura, o detalhe mostra o dado novo ou fecha, se o convite deixou de valer.
  // Convite respondido nesta tela (B2b): a releitura tira ele da lista, mas o resultado fica à vista até a pessoa voltar.
  // Guardados por convite: a resposta atrasada de outro convite não toma o lugar do que está aberto.
  const [respondidos, setRespondidos] = useState<ConviteDoApp[]>([]);
  // Resposta a caminho (rede lenta): uma releitura que termine antes dela também não fecha o detalhe.
  // A chegada de uma resposta antiga (de outro convite) não apaga a guarda do convite aberto agora.
  const [enviandoDe, setEnviandoDe] = useState<ConviteDoApp | null>(null);
  const daLista = tela.t === 'dentro' && abertoId ? [...tela.d.convites, ...tela.d.espera, ...tela.d.agenda].find(x => x.id === abertoId) ?? null : null;
  const guardado = [...respondidos, enviandoDe].find(x => x && x.id === abertoId) ?? null;
  const aberto = daLista ?? (tela.t === 'dentro' ? guardado : null);
  // Voltar do aparelho fecha o detalhe, e não o aplicativo.
  // O detalhe ocupa uma posição do histórico; fechado por outro caminho (menu, releitura, 401), ela sai junto.
  const detalheId = aberto?.id;
  useEffect(() => { if (!detalheId && noDetalhe(window.history.state)) window.history.back(); }, [detalheId]);
  useEffect(() => { const f = (ev: PopStateEvent) => { if (noDetalhe(ev.state)) window.history.back(); else setAbertoId(null); }; window.addEventListener('popstate', f); return () => window.removeEventListener('popstate', f); }, []);
  // Respostas que falharam depois de a pessoa sair do convite (rede, limite de pedidos): ficam avisadas em qualquer tela até ela tocar
  // "Entendi", abrir o convite de novo ou ele sair da lista. O aviso não troca a tela nem tira o foco. Sair da conta (ou entrar
  // com outra) esvazia a lista: o aviso é da conta que respondeu.
  const [falhas, setFalhas] = useState<{ id: string; texto: string }[]>([]);
  const aoFalharFora = (c: ConviteDoApp, f: FalhaFora) => setFalhas(xs => [...xs.filter(x => x.id !== c.id), { id: c.id, texto: textoDaFalha(c, f) }]);
  // "Entendi": o aviso sai e o foco vai ao "Entendi" do próximo aviso ou, sem outro, ao título da tela (não cai no começo da página).
  const focarDepoisDeDispensar = useRef(false);
  const dispensarFalha = (id: string) => { focarDepoisDeDispensar.current = true; setFalhas(xs => xs.filter(x => x.id !== id)); };
  useEffect(() => {
    if (!focarDepoisDeDispensar.current) return;
    focarDepoisDeDispensar.current = false;
    (raiz.current?.querySelector<HTMLElement>("[data-falha-fora] button") ?? raiz.current?.querySelector<HTMLElement>("h1"))?.focus({ preventScroll: true });
  }, [falhas]);
  const abrirDetalhe = (c: ConviteDoApp | EscalaDoApp) => { window.history.pushState({ ...window.history.state, detalheEquipe: true }, ''); setRespondidos([]); setEnviandoDe(null); setFalhas(xs => xs.filter(x => x.id !== c.id)); setAbertoId(c.id); };
  /** Respondeu: guarda o convite como estava na tela e relê, para a lista, a agenda e a contagem do menu mudarem. */
  const aoResponder = (c: ConviteDoApp) => { setFalhas(xs => xs.filter(x => x.id !== c.id)); setRespondidos(xs => [...xs.filter(x => x.id !== c.id), c]); void abrir('reler'); };
  const chave = tela.t + (codigo ?? '') + aba + (aberto?.id ?? ''), primeira = useRef(true);
  useEffect(() => {
    if (primeira.current) { primeira.current = false; return; }
    window.scrollTo(0, 0); raiz.current?.querySelector('h1')?.focus({ preventScroll: true });
  }, [chave]);

  /** Botão "Atualizar": a hora só aparece quando a leitura deu certo. */
  async function atualizarAgora() {
    lendo.current = true; setAtualizando(true); setLidoAs('');
    const ok = await abrir('reler');
    lendo.current = false; setAtualizando(false);
    if (ok) setLidoAs(horaDe(new Date()));
  }
  const perdeuAcesso = useCallback(() => { void abrir('reler'); }, [abrir]);
  function entrou() { setFalhas([]); setLinkUsado(segredo ?? null); vez.current++; setTela({ t: 'carregando' }); void abrir('pronto'); }
  function sairDoLink() { if (segredo) trocarSegredo(null); else void abrir(); }
  async function sairDaConta() {
    const r = await postarPublico('/equipe-app/api/sair', {});
    if (r.ok && segredo) void conferir(segredo); else if (!r.ok) setTela({ t: 'falha', mensagem: r.erro, segredo: segredo ?? null });
  }

  let conteudo;
  if (codigo && tela.t !== 'link') conteudo = <PedirCadastro key={codigo} codigo={codigo} hoje={hoje} privacidadeVersao={versoes.privacidadeVersao} aoVoltar={() => trocarCodigo(null)} />;
  else if (tela.t === 'carregando') conteudo = <><Topo titulo="Abrindo…" /><main className={e.corpo} aria-busy="true"><p className={e.sub}>Só um instante.</p></main></>;
  else if (tela.t === 'excluida') conteudo = <ContaExcluida />;
  else if (tela.t === 'fora') conteudo = <SemAcesso mensagem={tela.mensagem} aoPedir={trocarCodigo} />;
  else if (tela.t === 'falha') conteudo = <><Topo titulo="Não deu para abrir" /><main className={e.corpo}><p className={e.erro} role="alert">{tela.mensagem}</p>
    <button type="button" className={e.botao} onClick={() => tentar(tela.segredo)}>Tentar de novo</button></main></>;
  else if (tela.t === 'link') {
    const { s } = tela;
    if (s.situacao === 'CADASTRAR') conteudo = <Cadastro key={tela.segredo} s={s} segredo={tela.segredo} hoje={hoje} versoes={versoes} aoEntrar={entrou} />;
    else if (s.situacao === 'ENTRAR' || s.situacao === 'LIGAR') conteudo = <ConfirmarEntrada key={tela.segredo} s={s} segredo={tela.segredo} aoEntrar={entrou} aoDesistir={() => sairDoLink()} />;
    else if (s.situacao === 'OUTRA_CONTA') conteudo = <><Topo titulo="Este aparelho está com outra conta" /><main className={e.corpo}><section className={e.card}><p>O link de {s.buffet} é da conta de {s.nome}. Para usar, saia da conta que está aberta aqui.</p>
      <button type="button" className={e.botao} onClick={() => void sairDaConta()}>Sair e abrir o link</button><button type="button" className={e.discreto} onClick={() => sairDoLink()}>Ficar na conta atual</button></section></main></>;
    else conteudo = <><Topo titulo="Este link não abriu" /><main className={e.corpo}><section className={e.card}>
      <p>{s.situacao === 'OUTRO_CADASTRO' ? `Sua conta já está ligada a outro cadastro em ${s.buffet}. Fale com o buffet para acertar.` : s.situacao === 'CONTA_PARCIAL' ? MSG_LIGAR_PARCIAL : s.mensagem}</p>
      <button type="button" className={e.botao} onClick={() => sairDoLink()}>Continuar</button></section></main></>;
  } else if (tela.t === 'pronto') conteudo = <Pronto nome={tela.d.primeiroNome} segredo={linkUsado} aoComecar={() => { setAba('convites'); setAbertoId(null); setLinkUsado(null); setTela({ t: 'dentro', d: tela.d }); trocarSegredo(null); }} />;
  else { const acao = <Atualizar lendo={atualizando} lidoAs={lidoAs} aoTocar={() => void atualizarAgora()} />, n = tela.d.convites.length, k = tela.d.convites.filter(c => c.cheia).length, naLista = new Set([...tela.d.convites, ...tela.d.espera].map(c => c.id)); conteudo = <>
    {aberto ? <Detalhe f={aberto} voltar={() => { if (noDetalhe(window.history.state)) window.history.back(); else setAbertoId(null); }} respondido={respondidos.some(x => x.id === aberto.id)}
      naEspera={tela.d.espera.some(x => x.id === aberto.id)} resposta={'prazo' in aberto && <ResponderConvite key={aberto.id} ofertaId={aberto.id} aoResponder={() => aoResponder(aberto)} aoPerderAcesso={perdeuAcesso}
        aoEnviar={(sim: boolean) => setEnviandoDe(x => sim ? aberto : x?.id === aberto.id ? null : x)} aoFalharFora={(f: FalhaFora) => aoFalharFora(aberto, f)} />} />
      : aba === 'convites' ? <Convites d={tela.d} abrir={abrirDetalhe} acao={acao} /> : aba === 'agenda' ? <Agenda d={tela.d} abrir={abrirDetalhe} acao={acao} />
        : aba === 'historico' && tela.d.comHistorico ? <Historico aoPerderAcesso={perdeuAcesso} voltas={voltas} />
        : <Perfil d={tela.d} versoes={versoes} atualizar={() => void abrir('reler')} aoSair={() => { vez.current++; setFalhas([]); trocarSegredo(null); setAba('convites'); setTela({ t: 'fora' }); }}
          aoExcluir={() => { vez.current++; setFalhas([]); trocarSegredo(null); setAba('convites'); setTela({ t: 'excluida' }); }} />}
    <div className={e.rodape}><div role="alert" className={e.falhas}>{falhas.filter(f => naLista.has(f.id)).map(f => <div key={f.id} className={e.falhaFora} data-falha-fora=""><p>{f.texto}</p>
      <button type="button" className={e.discreto} onClick={() => dispensarFalha(f.id)}>Entendi</button></div>)}</div><div role="status">{aviso && <p className={e.semLeitura}>{aviso.motivo} {aba === 'historico' && !aberto ? 'O que aparece aqui pode ter mudado.' : aviso.hora}</p>}</div>
    <nav className={e.menu} aria-label="Menu do aplicativo">{ABAS.filter(([id]) => id !== 'historico' || tela.d.comHistorico).map(([id, nome, icone]) => <button key={id} type="button" aria-current={aba === id ? 'page' : undefined} onClick={() => { setAba(id); setAbertoId(null); setLidoAs(''); }}><Icone nome={icone} />{nome}{id === 'convites' && n > 0 && <span className={e.contagem}><span aria-hidden="true">{n}</span><span className={e.soLeitor}>, {n} para responder{k > 0 && (k === 1 ? ', 1 leva à lista de espera' : `, ${k} levam à lista de espera`)}</span></span>}{id === 'convites' && k > 0 && <span className={e.menuNota} aria-hidden="true">{k === 1 ? "1 leva à espera" : `${k} levam à espera`}</span>}</button>)}</nav></div>
    <p className={e.soLeitor} role="status">{n > 0 ? `${n === 1 ? '1 convite' : n + ' convites'} para responder.` : ''}</p>
  </>; }
  return <div className={e.app}><div className={e.coluna} ref={raiz}>{conteudo}</div></div>;
}
