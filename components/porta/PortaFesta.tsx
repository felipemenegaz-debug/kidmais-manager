'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTelaInteira } from '@/components/admin/tela-inteira';
import { dialogo } from '@/components/JanelaConfirmacao';
import { normalizarBusca } from '@/lib/convites/lista-porta';
import { loginDestaPagina } from '@/lib/http/retorno-login';
import type { Regra } from '@/lib/porta/domain';
import type { Chegada, ItemDaFila, Motivo } from '@/lib/porta/fila';
import { chaveDaChegada, criarMotor, montarVisao, perdeAoSair, type DadosDaPorta, type Estado, type Marca, type Motor, type Visao } from '@/lib/porta/motor';
import { contado, contaDaCasa, diaDe, gente, horaDe, quandoEOnde } from '@/lib/porta/textos';
import FormularioRegra, { regraCompleta } from './FormularioRegra';
import { guardaDoNavegador, pedidosDaPorta } from './pedidos';
import PainelChegada, { Marcas, Motivos, quantosAoAbrir, type Alvo } from './PainelChegada';
import ui from './porta.module.css';

const CICLO_MS = 15_000, TORRADA_MS = 9_000;
type Painel = Alvo | { tipo: 'REGRA' };
type Filtro = 'FALTAM' | 'JA' | 'TODAS';
const FILTROS: [Filtro, string][] = [['FALTAM', 'Faltam chegar'], ['JA', 'Já chegaram'], ['TODAS', 'Todas']];

/** Porta da festa (F1b): a recepção marca quem chegou. O motor (lib/porta/motor.ts) guarda, envia e soma; aqui só a tela. */
export default function PortaFesta({ festaId }: { festaId: string }) {
  useTelaInteira();
  const [motor, setMotor] = useState<Motor | null>(null);
  useEffect(() => {
    // Só no navegador: a fila mora no aparelho.
    const m = criarMotor({ festaId, pedidos: pedidosDaPorta(festaId), guarda: guardaDoNavegador, agora: () => Date.now(), uuid: () => crypto.randomUUID() });
    const atualizar = () => { void m.atualizar(); }, aVista = () => { if (document.visibilityState === 'visible') atualizar(); };
    const caiu = () => m.caiu(), outraAba = (e: StorageEvent) => m.outraAba(e.key, e.newValue);
    window.addEventListener('online', atualizar); window.addEventListener('offline', caiu); window.addEventListener('storage', outraAba);
    document.addEventListener('visibilitychange', aVista);
    const ciclo = window.setInterval(atualizar, CICLO_MS);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- o motor depende do navegador e nasce uma vez por festa
    setMotor(m); atualizar();
    return () => { clearInterval(ciclo); window.removeEventListener('online', atualizar); window.removeEventListener('offline', caiu); window.removeEventListener('storage', outraAba); document.removeEventListener('visibilitychange', aVista); };
  }, [festaId]);
  return motor ? <Porta festaId={festaId} motor={motor} /> : <main className={`${ui.base} ${ui.porta}`}><p role="status">Abrindo a porta…</p></main>;
}

export function impedimentoDe(dados: DadosDaPorta, visao: Visao): string {
  const abre = dados.porta.abre ? Date.parse(dados.porta.abre) : 0;
  if (!dados.pode.marcar) return 'Seu acesso só permite ver a porta. Peça à Gestão para liberar a marcação.';
  if (visao.situacao === 'SEM_DATA') return 'O contrato desta festa está sem data. A Gestão precisa informar a data para a porta abrir.';
  if (visao.situacao === 'ANTES') return `A porta abre em ${diaDe(abre)}, às ${horaDe(abre)}.`;
  if (visao.situacao === 'ENCERRADA') return 'A porta desta festa já fechou.';
  if (dados.regra.situacao === 'PENDENTE') return dados.pode.definirRegra ? 'Confirme quem não paga nesta festa antes da primeira chegada.' : 'A Gestão precisa confirmar quem não paga nesta festa antes da primeira chegada.';
  return '';
}

function Rede({ estado, aEnviar }: { estado: Estado; aEnviar: number }) {
  const fila = aEnviar ? `: ${aEnviar} a enviar` : '';
  const texto = estado.rede === 'sem-internet' ? `Sem internet${fila}` : estado.rede === 'fora' ? `Sistema sem resposta${fila}` : estado.rede === 'sessao' ? `Entre de novo${fila}` : aEnviar ? `Enviando ${aEnviar}` : 'Tudo enviado';
  return <span role="status" className={estado.rede === 'ok' ? ui.rede : `${ui.rede} ${ui.semRede}`}>{texto}</span>;
}

export function Placar({ visao, children }: { visao: Visao; children?: React.ReactNode }) {
  const c = visao.contagem;
  return <section className={c.acima ? `${ui.placar} ${ui.mais}` : ui.placar} aria-label="Contagem">
    <div><p className={ui.numero}>{c.pagantes} <small>{c.contratados === null ? (c.pagantes === 1 ? 'pagante' : 'pagantes') : `de ${contado(c.contratados, 'pagante', 'pagantes')}`}</small></p>
      {c.contratados === null ? <p className={ui.ajuda}>O contrato está sem o número de convidados. Avise a Gestão.</p>
        : <div className={ui.barra} aria-hidden="true"><i style={{ width: `${c.contratados ? Math.min(100, c.pagantes / c.contratados * 100) : 100}%` }} /></div>}</div>
    <div className={ui.tres}><div><b>{c.pessoas}</b>{c.pessoas === 1 ? 'pessoa chegou' : 'pessoas chegaram'}</div><div><b>{c.naoPagam}</b>{c.naoPagam === 1 ? 'não paga' : 'não pagam'}</div><div><b>{visao.faltam}</b>{visao.faltam === 1 ? 'família falta' : 'famílias faltam'}</div></div>
    <div role="status" className={ui.inteira}>{c.acima > 0 && <p className={ui.aviso}><b>{contado(c.acima, 'pagante', 'pagantes')} a mais que o contratado.</b> Continue recebendo e avise a Gestão.</p>}</div>
    {children}
  </section>;
}

export function Lista({ dados, visao, busca, filtro, aberta, aoAbrir }: { dados: DadosDaPorta; visao: Visao; busca: string; filtro: Filtro; aberta: Painel | null; aoAbrir: (a: Alvo) => void }) {
  const alvo = normalizarBusca(busca), casa = visao.casa.total;
  const familias = dados.itens.filter(i => alvo ? normalizarBusca(i.nome).includes(alvo) : filtro === 'TODAS' || (filtro === 'JA' ? visao.chegaram.has(i.chave) : !visao.chegaram.has(i.chave) && i.situacao !== 'NAO_VAI'));
  const mostraCasa = !alvo && (filtro === 'TODAS' || (filtro === 'JA') === (casa > 0));
  if (!familias.length && !mostraCasa) return <div className={ui.vazio}><p>{alvo ? `Nenhuma família com “${busca.trim()}”.` : filtro === 'JA' ? 'Nenhuma família chegou ainda.' : dados.itens.length ? 'Todas as famílias esperadas já chegaram.' : 'Esta festa não tem famílias na lista.'}</p>
    {alvo && <button type="button" className={ui.principal} onClick={() => aoAbrir({ tipo: 'SEM_CONVITE', nome: busca.trim() })}>Marcar como sem convite</button>}</div>;
  return <ul className={ui.familias}>
    {mostraCasa && <li><button type="button" id="linha-casa" className={ui.familia} aria-expanded={aberta?.tipo === 'CASA'} onClick={() => aoAbrir({ tipo: 'CASA' })}><span><strong>Aniversariante, pais e irmãos</strong><small>{contaDaCasa(dados.regra.regra)}</small></span>{casa > 0 && <span className={ui.selo}>{contado(casa, 'chegou', 'chegaram')}</span>}</button></li>}
    {familias.map(i => {
      const veio = visao.chegaram.get(i.chave)?.total ?? 0, previsto = i.adultos + i.criancas, repetida = visao.repetidas.has(i.chave);
      return <li key={i.chave}><button type="button" id={`linha-${i.chave}`} className={ui.familia} aria-expanded={aberta?.tipo === 'FAMILIA' && aberta.chave === i.chave} onClick={() => aoAbrir({ tipo: 'FAMILIA', chave: i.chave })}>
        <span><strong>{i.nome}</strong><small>{i.situacao === 'NAO_VAI' ? 'Respondeu que não vem' : `${i.situacao === 'SEM_RESPOSTA' ? 'Não respondeu. Previsto: ' : ''}${gente(i.adultos, i.criancas)}`}</small>{repetida && <small className={ui.repetida}>Marcada em dois aparelhos. Confira.</small>}</span>
        {veio > 0 && <span className={veio >= previsto && !repetida ? ui.selo : `${ui.selo} ${ui.atencao}`}>{veio >= previsto ? contado(veio, 'chegou', 'chegaram') : `${veio} de ${previsto}`}</span>}</button></li>;
    })}
  </ul>;
}

/** O que não entrou ou precisa de alguém: sempre acima da lista, também no celular. */
export function Atencao({ itens, dados, aoCorrigir, aoMotivo, aoTirar }: { itens: readonly ItemDaFila[]; dados: DadosDaPorta; aoCorrigir: (i: ItemDaFila) => void; aoMotivo: (chegadaId: string, m: Motivo) => void; aoTirar: (id: string) => void }) {
  if (!itens.length) return null;
  const familia = (chave: string | null) => dados.itens.find(i => i.chave === chave)?.nome;
  return <section className={ui.pendentes} aria-label="Precisa de você"><ul>{itens.map(i => {
    const c = i.comando, marcada = c.acao === 'desfazer' ? dados.chegadas.find(x => x.id === c.chegadaId) : null;
    const nome = c.acao === 'marcar' ? (c.tipo === 'CASA' ? 'Aniversariante, pais e irmãos' : familia(chaveDaChegada(c)) ?? (c.tipo === 'SEM_CONVITE' ? c.nome : null) ?? 'Sem convite') : familia(marcada?.chave ?? null) ?? marcada?.nome ?? 'Marcação';
    const quem = c.acao === 'marcar' ? `, ${c.tipo === 'CASA' ? contado(c.adultos + c.criancas + c.aniversariantes, 'pessoa', 'pessoas') : gente(c.adultos, c.criancas)}` : '';
    return <li key={i.id}><p><b>{nome}{quem}.</b> {i.situacao === 'IDADE' ? 'Ainda não entrou: a idade de quem não paga mudou.' : i.situacao === 'MOTIVO' ? 'Escolha o motivo para desfazer.' : `${c.acao === 'marcar' ? 'Não entrou na conta' : 'Não foi desfeita'}. ${i.erro ?? ''}`}</p>
      {i.situacao === 'IDADE' && <button type="button" className={ui.mini} onClick={() => aoCorrigir(i)}>Conferir as crianças</button>}
      {i.situacao === 'MOTIVO' && c.acao === 'desfazer' && <Motivos nome={nome} aoEscolher={m => aoMotivo(c.chegadaId, m)} />}
      <button type="button" className={ui.leve} aria-label={`${i.situacao === 'MOTIVO' ? 'Não desfazer' : 'Tirar da lista'}: ${nome}`} onClick={() => aoTirar(i.id)}>{i.situacao === 'MOTIVO' ? 'Não desfazer' : 'Tirar da lista'}</button></li>;
  })}</ul></section>;
}

function PainelRegra({ dados, travada, titulo, aoConfirmar, aoFechar }: { dados: DadosDaPorta; travada: boolean; titulo: React.ReactNode; aoConfirmar: (r: Regra, revisao: number) => Promise<string>; aoFechar: () => void }) {
  // Regra e revisão de quando o painel abriu: se outra pessoa mudar no meio, o servidor recusa (REGRA_MUDOU) em vez de gravar por cima.
  const [aberta] = useState(dados.regra), [regra, setRegra] = useState(dados.regra.regra), [erro, setErro] = useState(''), [salvando, setSalvando] = useState(false);
  return <section className={ui.card} aria-labelledby="titulo-painel"><div className={ui.cabecalho}>{titulo}<button type="button" className={ui.leve} onClick={aoFechar}>Fechar</button></div>
    <p className={ui.ajuda}>Vale só para esta festa.</p>
    <FormularioRegra regra={regra} aoMudar={setRegra} bloqueado={salvando} idadeTravada={travada} />
    {erro && <p role="alert" className={ui.aviso}>{erro}</p>}
    <button type="button" className={`${ui.principal} ${ui.marcar}`} disabled={salvando || !regraCompleta(regra)} onClick={async () => { setSalvando(true); setErro(''); const e = await aoConfirmar(regra, aberta.revisao); setSalvando(false); setErro(e); }}>{salvando ? 'Salvando…' : 'Confirmar para esta festa'}</button>
  </section>;
}

export function Porta({ festaId, motor }: { festaId: string; motor: Motor }) {
  const estado = useSyncExternalStore(motor.assinar, motor.estado, motor.estado);
  const { dados } = estado;
  const [agora, setAgora] = useState(() => Date.now());
  const [painel, setPainel] = useState<Painel | null>(null), [vez, setVez] = useState(0);
  const [busca, setBusca] = useState(''), [filtro, setFiltro] = useState<Filtro>('FALTAM');
  const [torrada, setTorrada] = useState<{ texto: string; id?: string } | null>(null);
  const campo = useRef<HTMLInputElement>(null), tituloRef = useRef<HTMLHeadingElement>(null), origem = useRef(''), saindo = useRef(false);
  const visao = useMemo(() => dados ? montarVisao(estado, dados, motor.aparelho, agora) : null, [estado, dados, motor, agora]);

  useEffect(() => { const t = window.setInterval(() => setAgora(Date.now()), CICLO_MS); return () => clearInterval(t); }, []);
  useEffect(() => { if (!torrada) return; const t = window.setTimeout(() => setTorrada(null), TORRADA_MS); return () => clearTimeout(t); }, [torrada]);
  const semRede = estado.rede === 'sem-internet' || estado.rede === 'fora';
  const soAqui = perdeAoSair(estado), perde = semRede || soAqui > 0;
  useEffect(() => {
    // Sem internet a página não abre de novo: o navegador pergunta antes de fechar.
    if (!perde) return;
    const segurar = (e: BeforeUnloadEvent) => { if (!saindo.current) e.preventDefault(); };
    window.addEventListener('beforeunload', segurar); return () => window.removeEventListener('beforeunload', segurar);
  }, [perde]);
  useEffect(() => { if (vez) tituloRef.current?.focus({ preventScroll: true }); }, [vez]);

  const abrir = useCallback((p: Painel) => { origem.current = document.activeElement?.id ?? ''; setPainel(p); setVez(v => v + 1); setAgora(Date.now()); }, []);
  /** Volta para a linha de onde veio; depois de marcar, para a busca, pronta para a próxima família. */
  const fechar = useCallback((paraBusca = false) => { setPainel(null); window.setTimeout(() => ((!paraBusca && document.getElementById(origem.current)) || campo.current)?.focus({ preventScroll: true }), 0); }, []);
  useEffect(() => {
    if (!painel) return;
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]')) fechar(); };
    document.addEventListener('keydown', tecla); return () => document.removeEventListener('keydown', tecla);
  }, [painel, fechar]);

  const desfazer = useCallback((id: string, motivo: Motivo | null) => { motor.desfazer(id, motivo); setTorrada({ texto: 'Marcação desfeita.' }); }, [motor]);
  const desfazerMarca = useCallback((m: Marca, motivo: Motivo | null) => { desfazer(m.id, motivo); tituloRef.current?.focus({ preventScroll: true }); }, [desfazer]);

  async function sair(e: React.MouseEvent<HTMLAnchorElement>) {
    if (!perde) return;
    e.preventDefault();
    const destino = e.currentTarget;
    const aviso = soAqui > 0 ? `${contado(soAqui, 'marcação ainda não foi concluída', 'marcações ainda não foram concluídas')} e este navegador não guardou. Se você sair agora, ${soAqui === 1 ? 'ela se perde' : 'elas se perdem'}. Anote antes de sair.`
      : 'Sem internet, a porta não abre de novo até a conexão voltar. O que você marcou continua guardado neste aparelho.';
    if (await dialogo.confirmar('Sair da porta', aviso, undefined, destino)) { saindo.current = true; window.location.assign(destino.href); }
  }
  const topo = <header className={ui.topo}><Link href={`/admin/festas/${festaId}`} onClick={e => void sair(e)}>← Sair da porta</Link>{dados && visao && <Rede estado={estado} aEnviar={visao.aEnviar} />}
    <h1>{dados?.festa.nome || 'Porta da festa'}</h1>{dados && <p className={ui.ajuda}>{quandoEOnde(dados.festa)}</p>}</header>;
  const guardadas = dados ? 0 : estado.fila.filter(i => i.situacao === 'ESPERA').length;
  const falha = estado.erro && <div role="alert" className={ui.aviso}><p>{estado.erro.texto}{soAqui > 0 ? ` ${contado(soAqui, 'marcação ainda não foi concluída', 'marcações ainda não foram concluídas')} e este navegador não guardou. Anote antes de sair desta página.` : guardadas > 0 && (` ${contado(guardadas, 'marcação ainda não foi enviada e continua guardada', 'marcações ainda não foram enviadas e continuam guardadas')} neste aparelho.`)}</p><button type="button" className={ui.mini} onClick={() => void motor.atualizar()}>Tentar de novo</button>
    {estado.rede === 'sessao' && <a className={ui.mini} href={loginDestaPagina()}>Entrar de novo</a>}
    {estado.erro.codigo === 'PORTA_DESLIGADA' && <a className={ui.mini} href={`/admin/festas/${festaId}/porta`}>Abrir a lista da porta</a>}</div>;
  if (!dados || !visao) return <main className={`${ui.base} ${ui.porta}`}>{topo}{falha || <p role="status">Abrindo a porta…</p>}</main>;

  const impedimento = impedimentoDe(dados, visao), pendente = dados.regra.situacao === 'PENDENTE';
  // Antes de abrir não há o que desfazer; depois de fechar, só a Gestão (o servidor confere de novo).
  const podeDesfazer = dados.pode.marcar && (visao.situacao === 'ABERTA' || dados.pode.definirRegra);
  const corrigir = painel && 'corrigir' in painel && painel.corrigir ? estado.fila.find(i => i.id === painel.corrigir)?.comando : undefined;
  const nomeDoAlvo = (c: Chegada) => c.tipo === 'CASA' ? 'Aniversariante, pais e irmãos' : dados.itens.find(i => i.chave === chaveDaChegada(c))?.nome ?? (c.tipo === 'SEM_CONVITE' && c.nome ? c.nome : 'Sem convite');
  function marcar(c: Chegada) {
    const id = painel && 'corrigir' in painel && painel.corrigir ? motor.corrigir(painel.corrigir, c) : motor.marcar(c);
    setAgora(Date.now()); setBusca('');
    if (!id) { setTorrada({ texto: 'Essa marcação já foi resolvida em outra aba.' }); fechar(true); return; }
    setTorrada({ texto: `${nomeDoAlvo(c)}: ${contado(c.adultos + c.criancas + (c.tipo === 'CASA' ? c.aniversariantes : 0), 'chegada marcada', 'chegadas marcadas')}`, id });
    fechar(true);
  }
  const historico = !painel || painel.tipo === 'REGRA' ? [] : visao.marcas.filter(m => painel.tipo === 'FAMILIA' ? m.chave === painel.chave : m.tipo === painel.tipo);
  const marcas = (lista: readonly Marca[], comNome = false) => <Marcas marcas={lista} comNome={comNome} podeDesfazer={podeDesfazer} precisaDeMotivo={motor.precisaDeMotivo} aoDesfazer={desfazerMarca} />;
  const titulo = (texto: string) => <h2 id="titulo-painel" ref={tituloRef} tabIndex={-1}>{texto}</h2>;
  const semConvite = () => abrir({ tipo: 'SEM_CONVITE', nome: '' });

  return <main className={`${ui.base} ${ui.porta}`} data-painel={painel ? 'aberto' : undefined}>
    {topo}{falha}
    <Placar visao={visao}>
      {(semRede || estado.espera || estado.semGuarda || estado.deOutraPessoa > 0) && <div className={ui.inteira}>
        {semRede && <p className={ui.aviso}>{impedimento ? '' : 'Pode continuar marcando. '}O total dos outros aparelhos é o das {horaDe((estado.lidoEm ?? agora) + estado.desvio)}. Não feche esta página até aparecer “Tudo enviado”.</p>}
        {estado.rede === 'ok' && estado.espera && <p className={ui.aviso}>As marcações estão guardadas e ainda não foram enviadas. {estado.espera}</p>}
        {estado.semGuarda && <p className={ui.aviso}>Este navegador não guarda as marcações. Não feche nem atualize esta página até aparecer “Tudo enviado”.</p>}
        {estado.deOutraPessoa > 0 && <p className={ui.aviso}>{contado(estado.deOutraPessoa, 'marcação feita', 'marcações feitas')} neste aparelho com outro login ainda não {estado.deOutraPessoa === 1 ? 'foi enviada' : 'foram enviadas'}. Só aquele login envia.</p>}
      </div>}
    </Placar>
    {impedimento && <div className={`${ui.aviso} ${ui.solto}`}><p>{impedimento}</p>{pendente && dados.pode.definirRegra && visao.situacao !== 'ENCERRADA' && <button type="button" id="abrir-regra" className={ui.mini} onClick={() => abrir({ tipo: 'REGRA' })}>Conferir quem não paga</button>}</div>}
    <Atencao itens={visao.atencao} dados={dados} aoTirar={motor.descartar} aoMotivo={desfazer}
      aoCorrigir={i => { const c = i.comando; if (c.acao !== 'marcar' || c.tipo === 'CASA') return; const chave = chaveDaChegada(c); abrir(chave ? { tipo: 'FAMILIA', chave, corrigir: i.id } : { tipo: 'SEM_CONVITE', nome: '', corrigir: i.id }); }} />
    <div className={ui.corpo}><div className={ui.coluna}>
      <label className={ui.busca}>Buscar família<input ref={campo} type="search" autoComplete="off" maxLength={100} placeholder="Digite parte do nome" value={busca} onChange={e => setBusca(e.target.value)} /></label>
      <div className={ui.filtros} role="group" aria-label="Mostrar">{FILTROS.map(([id, nome]) => <button type="button" key={id} aria-pressed={filtro === id && !busca.trim()} onClick={() => { setFiltro(id); setBusca(''); }}>{nome}{id === 'JA' && visao.repetidas.size > 0 && <> <span className={`${ui.selo} ${ui.atencao}`}>{visao.repetidas.size} a conferir</span></>}</button>)}
        <button type="button" id="sem-convite" className={ui.largo} onClick={semConvite}>Chegou sem convite</button></div>
      {!dados.temConvite && <p className={ui.ajuda}>Esta festa não tem convite no sistema. Use “Chegou sem convite” para contar quem entra.</p>}
      <Lista dados={dados} visao={visao} busca={busca} filtro={filtro} aberta={painel} aoAbrir={abrir} />
      <p className={ui.atalhos}>{dados.temConvite && <Link href={`/admin/festas/${festaId}/porta?visao=lista`} onClick={e => void sair(e)}>Imprimir a lista</Link>}
        {dados.pode.definirRegra && !pendente && visao.situacao !== 'SEM_DATA' && <button type="button" id="abrir-regra" className={ui.leve} onClick={() => abrir({ tipo: 'REGRA' })}>Quem não paga nesta festa</button>}</p>
    </div>
    <aside className={ui.lado} aria-label={painel ? 'Marcar chegada' : 'Últimas chegadas'}>
      {!painel ? <section className={ui.card}><h2 ref={tituloRef} tabIndex={-1}>Últimas chegadas</h2>{visao.marcas.length ? marcas(visao.marcas.slice(-6).reverse(), true) : <p className={ui.ajuda}>Ninguém chegou ainda.</p>}</section>
        : painel.tipo === 'REGRA' ? <PainelRegra key={vez} dados={dados} travada={visao.idadeTravada} titulo={titulo('Quem não paga nesta festa')} aoFechar={() => fechar()}
          aoConfirmar={async (r, revisao) => { const s = await motor.confirmarRegra(r, revisao); if (s.ok) { setTorrada({ texto: 'Regra confirmada para esta festa.' }); fechar(true); } return s.erro; }} />
          : <PainelChegada key={vez} alvo={painel} dados={dados} visao={visao} inicial={quantosAoAbrir(painel, dados, visao, corrigir?.acao === 'marcar' ? corrigir : undefined)} impedimento={impedimento} aoMarcar={marcar} aoFechar={() => fechar()}
            titulo={titulo(painel.tipo === 'FAMILIA' ? dados.itens.find(i => i.chave === painel.chave)?.nome ?? 'Família' : painel.tipo === 'CASA' ? 'Aniversariante, pais e irmãos' : 'Chegou sem convite')}>
            {historico.length > 0 && <><h3>Já marcado</h3>{marcas(historico)}</>}
          </PainelChegada>}
    </aside></div>
    <div className={ui.rodape}><button type="button" id="sem-convite-rodape" onClick={semConvite}>Chegou sem convite</button></div>
    <div role="status" className={ui.torradas}>{torrada && <div className={ui.torrada}><span>{torrada.texto}</span>{torrada.id && podeDesfazer && !motor.precisaDeMotivo(torrada.id) && <button type="button" className={ui.mini} onClick={() => { desfazer(torrada.id!, null); campo.current?.focus({ preventScroll: true }); }}>Desfazer</button>}</div>}</div>
  </main>;
}
