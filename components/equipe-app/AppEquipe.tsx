'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { postarPublico } from '@/components/acesso/token';
import type { ConviteDoApp, DadosDoApp, EscalaDoApp } from '@/lib/equipe-app/leitura';
import { MSG_LIGAR_PARCIAL } from '@/lib/equipe-app/textos';
import e from './AppEquipe.module.css';
import { Cadastro, ConfirmarEntrada, ENTRADA, Pronto, SemAcesso, type Situacao, type Versoes } from './Entrada';
import { PedirCadastro } from './Pedido';
import { trocarCodigo, trocarSegredo, useCodigo, useSegredo } from './navegador';
import { Historico } from './Historico';
import { Atualizar, Icone, Topo } from './pecas';
import { Agenda, Convites, Detalhe, Perfil } from './Telas';

/**
 * Aplicativo do freelancer (M02-F5a). Com link na mão, primeiro confere o link; sem link, abre pela sessão do aparelho. Todo dado vem
 * do servidor a cada abertura; nada fica guardado no aparelho além do cookie da sessão.
 */
type Tela = { t: 'carregando' } | { t: 'fora'; mensagem?: string } | { t: 'falha'; mensagem: string; segredo: string | null }
  | { t: 'link'; s: Situacao; segredo: string } | { t: 'pronto'; d: DadosDoApp } | { t: 'dentro'; d: DadosDoApp };
type Aba = 'convites' | 'agenda' | 'historico' | 'perfil';
const ABAS = [['convites', 'Convites', 'convite'], ['agenda', 'Agenda', 'agenda'], ['historico', 'Histórico', 'historico'], ['perfil', 'Perfil', 'perfil']] as const;

/** Com o aplicativo aberto na tela, relê sozinho a cada minuto. Uma leitura sem resposta desiste em 15 s. */
const RELER_MS = 60_000, ESPERA_MS = 15_000;

async function lerInicio(): Promise<{ status: number; d?: DadosDoApp; erro: string }> {
  const corte = new AbortController(), relogio = setTimeout(() => corte.abort(), ESPERA_MS);
  try {
    const r = await fetch('/equipe-app/api/inicio', { cache: 'no-store', signal: corte.signal });
    const j = await r.json().catch(() => null) as { ok?: boolean; data?: DadosDoApp; erro?: string } | null;
    return { status: r.status, d: r.ok && j?.ok ? j.data : undefined, erro: j?.erro ?? 'Não foi possível abrir agora.' };
  } catch { return { status: 0, erro: 'Sem conexão. Confira sua internet e tente de novo.' }; } finally { clearTimeout(relogio); }
}

const noDetalhe = (estado: unknown) => (estado as { detalheEquipe?: boolean } | null)?.detalheEquipe === true;

export default function AppEquipe({ hoje, versoes }: { hoje: string; versoes: Versoes }) {
  const segredo = useSegredo(), codigo = useCodigo();
  const [tela, setTela] = useState<Tela>({ t: 'carregando' }), [aba, setAba] = useState<Aba>('convites'), [abertoId, setAbertoId] = useState<string | null>(null), [aviso, setAviso] = useState('');
  const [linkUsado, setLinkUsado] = useState<string | null>(null);
  const [atualizando, setAtualizando] = useState(false), [lidoAs, setLidoAs] = useState('');
  const vez = useRef(0), comLink = useRef(false), lendo = useRef(false), raiz = useRef<HTMLDivElement>(null);

  /**
   * Abre pela sessão. 'pronto' mostra antes a tela de instalar; 'reler' é a releitura com o aplicativo já aberto: sem conexão, fica o que
   * já estava na tela; com um link na mão ela não acontece, para não descartar a conferência dele. Só a chamada mais recente muda a tela.
   * Devolve se foi esta leitura que atualizou a tela.
   */
  const abrir = useCallback(async (modo: 'abrir' | 'pronto' | 'reler' = 'abrir') => {
    if (modo === 'reler' && comLink.current) return false;
    const n = ++vez.current, r = await lerInicio();
    if (n !== vez.current) return false;
    setAviso('');
    if (r.d) setTela({ t: modo === 'pronto' ? 'pronto' : 'dentro', d: r.d });
    else if (r.status === 401) { setAbertoId(null); setTela({ t: 'fora', mensagem: modo === 'reler' ? r.erro : undefined }); }
    else if (modo === 'reler') setAviso('Não deu para atualizar agora. O que aparece aqui pode ter mudado.');
    else setTela({ t: 'falha', mensagem: r.erro, segredo: null });
    return !!r.d;
  }, []);
  const conferir = useCallback(async (s: string) => {
    const n = ++vez.current, r = await postarPublico<Situacao>(ENTRADA, { acao: 'ver', segredo: s });
    if (n !== vez.current) return;
    if (!r.ok) return setTela({ t: 'falha', mensagem: r.erro, segredo: s });
    setAbertoId(null);
    if (r.data.situacao === 'JA_ENTROU') { trocarSegredo(null); return; }
    setTela({ t: 'link', s: r.data, segredo: s });
  }, []);
  useEffect(() => { comLink.current = !!segredo; }, [segredo]);
  useEffect(() => {
    if (segredo === undefined) return;
    const t = setTimeout(() => { void (segredo ? conferir(segredo) : abrir()); }, 0);
    return () => clearTimeout(t);
  }, [segredo, conferir, abrir]);
  // De volta ao aplicativo, e a cada minuto com ele na tela: relê, para o convite novo aparecer e o vencido sair.
  // Durante uma leitura pedida no botão, não: ela seria descartada.
  const dentro = tela.t === 'dentro';
  useEffect(() => {
    if (!dentro) return;
    const reler = () => { if (document.visibilityState === 'visible' && !lendo.current) void abrir('reler'); };
    document.addEventListener('visibilitychange', reler);
    const relogio = setInterval(reler, RELER_MS);
    return () => { document.removeEventListener('visibilitychange', reler); clearInterval(relogio); };
  }, [dentro, abrir]);
  // Troca de tela leva o foco e a rolagem ao título (leitor de tela e teclado).
  // Guarda só o id: depois da releitura, o detalhe mostra o dado novo ou fecha, se o convite deixou de valer.
  const aberto = tela.t === 'dentro' && abertoId ? [...tela.d.convites, ...tela.d.agenda].find(x => x.id === abertoId) ?? null : null;
  // Voltar do aparelho fecha o detalhe, e não o aplicativo.
  // O detalhe ocupa uma posição do histórico; fechado por outro caminho (menu, releitura, 401), ela sai junto.
  const detalheId = aberto?.id;
  useEffect(() => { if (!detalheId && noDetalhe(window.history.state)) window.history.back(); }, [detalheId]);
  useEffect(() => { const f = (ev: PopStateEvent) => { if (noDetalhe(ev.state)) window.history.back(); else setAbertoId(null); }; window.addEventListener('popstate', f); return () => window.removeEventListener('popstate', f); }, []);
  const abrirDetalhe = (c: ConviteDoApp | EscalaDoApp) => { window.history.pushState({ ...window.history.state, detalheEquipe: true }, ''); setAbertoId(c.id); };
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
    if (ok) setLidoAs(new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }).replace(':', 'h'));
  }
  const perdeuAcesso = useCallback(() => { void abrir('reler'); }, [abrir]);
  function entrou() { setLinkUsado(segredo ?? null); vez.current++; setTela({ t: 'carregando' }); void abrir('pronto'); }
  function sairDoLink() { if (segredo) trocarSegredo(null); else void abrir(); }
  async function sairDaConta() {
    const r = await postarPublico('/equipe-app/api/sair', {});
    if (r.ok && segredo) void conferir(segredo); else if (!r.ok) setTela({ t: 'falha', mensagem: r.erro, segredo: segredo ?? null });
  }

  let conteudo;
  if (codigo && tela.t !== 'link') conteudo = <PedirCadastro key={codigo} codigo={codigo} hoje={hoje} privacidadeVersao={versoes.privacidadeVersao} aoVoltar={() => trocarCodigo(null)} />;
  else if (tela.t === 'carregando') conteudo = <><Topo titulo="Abrindo…" /><main className={e.corpo} aria-busy="true"><p className={e.sub}>Só um instante.</p></main></>;
  else if (tela.t === 'fora') conteudo = <SemAcesso mensagem={tela.mensagem} aoPedir={trocarCodigo} />;
  else if (tela.t === 'falha') conteudo = <><Topo titulo="Não deu para abrir" /><main className={e.corpo}><p className={e.erro} role="alert">{tela.mensagem}</p>
    <button type="button" className={e.botao} onClick={() => { const s = tela.segredo; setTela({ t: 'carregando' }); void (s ? conferir(s) : abrir()); }}>Tentar de novo</button></main></>;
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
  else { const acao = <Atualizar lendo={atualizando} lidoAs={lidoAs} aoTocar={() => void atualizarAgora()} />, n = tela.d.convites.length; conteudo = <>
    {aviso && <p className={`${e.erro} ${e.avisoTopo}`} role="status">{aviso}</p>}
    {aberto ? <Detalhe f={aberto} voltar={() => { if (noDetalhe(window.history.state)) window.history.back(); else setAbertoId(null); }} />
      : aba === 'convites' ? <Convites d={tela.d} abrir={abrirDetalhe} acao={acao} /> : aba === 'agenda' ? <Agenda d={tela.d} abrir={abrirDetalhe} acao={acao} />
        : aba === 'historico' && tela.d.comHistorico ? <Historico aoPerderAcesso={perdeuAcesso} />
        : <Perfil d={tela.d} versoes={versoes} atualizar={() => void abrir('reler')} aoSair={() => { vez.current++; trocarSegredo(null); setAba('convites'); setTela({ t: 'fora' }); }} />}
    <nav className={e.menu} aria-label="Menu do aplicativo">{ABAS.filter(([id]) => id !== 'historico' || tela.d.comHistorico).map(([id, nome, icone]) => <button key={id} type="button" aria-current={aba === id ? 'page' : undefined} onClick={() => { setAba(id); setAbertoId(null); setLidoAs(''); }}><Icone nome={icone} />{nome}{id === 'convites' && n > 0 && <span className={e.contagem}><span aria-hidden="true">{n}</span><span className={e.soLeitor}>, {n} para responder</span></span>}</button>)}</nav>
    <p className={e.soLeitor} role="status">{n > 0 ? `${n === 1 ? '1 convite' : n + ' convites'} para responder.` : ''}</p>
  </>; }
  return <div className={e.app}><div className={e.coluna} ref={raiz}>{conteudo}</div></div>;
}
