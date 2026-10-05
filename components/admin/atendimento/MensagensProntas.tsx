'use client';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { ATALHOS, ATALHOS_066, LIMITE_LEGENDA, NOME_ATALHO, NOME_TIPO, REQUISITO_MIDIA, TIPOS, categorias, ehMidia, filtrarProntas, type Atalho, type Pronta, type TipoMidia, type TipoPronta } from '@/lib/whatsapp/atendimento/prontas';
import styles from './atendimento.module.css';

type Biblioteca = { prontas: Pronta[]; favoritas: string[]; podeGerenciar: boolean; recursos066?: boolean };
/**
 * Foto/vídeo de uma mensagem pronta: a URL é só para conferência; no envio vão o id e a versão da pronta vistos na
 * prévia (o servidor lê a URL e recusa se a pronta mudou depois).
 */
export type MidiaPronta = { tipo: TipoMidia; url: string; prontaId: string; versao: number; titulo: string };
type RascunhoServidor = { titulo: string; texto: string; linkIndividual: 'PREENCHIDO' | 'NAO_PREENCHIDO' | null; aviso: string | null; midia?: { tipo: TipoMidia; url: string; prontaId: string; versao: number } };
/** O rascunho pertence à conversa de ORIGEM: o link individual e o texto só valem para ela. */
type Rascunho = RascunhoServidor & { conversaId: string; prontaId: string };
const ROTA = '/api/admin/atendimento/prontas';

async function chamar<T>(corpo?: unknown): Promise<T> {
  const r = await adminFetch(ROTA, corpo ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) } : undefined);
  const json = await r.json();
  if (!r.ok || !json.ok) throw Error(json.erro || 'Não foi possível concluir.');
  return json.data as T;
}
function useBiblioteca(ativa: boolean) {
  const [dados, setDados] = useState<Biblioteca | null>(null), [erro, setErro] = useState('');
  const carregar = useCallback(async () => {
    try { setDados(await chamar<Biblioteca>()); setErro(''); } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível carregar as mensagens prontas.'); }
  }, []);
  useEffect(() => { if (!ativa) return; const t = window.setTimeout(() => void carregar(), 0); return () => window.clearTimeout(t); }, [ativa, carregar]);
  return { dados, erro, setErro, carregar };
}

/**
 * Biblioteca junto ao campo de resposta: busca, categorias, favoritas e os atalhos em destaque. Escolher prepara um
 * rascunho com prévia editável; "Colocar na resposta" (ou "Anexar à resposta", foto/vídeo) só preenche a resposta. O envio
 * continua no botão da resposta ("Enviar resposta", "Enviar foto" ou "Enviar vídeo").
 * `cicloResposta`: a tela muda esse número quando a resposta sai (envio aceito) ou o anexo deixa de valer (removido ou
 * recusado por mudança na pronta); o aviso "colocado/anexado" de antes deixa de aparecer.
 */
export function MensagensProntas({ conversaId, podeUsar, motivoBloqueio, textoAtual, onUsar, cicloResposta = 0 }: { conversaId: string; podeUsar: boolean; motivoBloqueio: string; textoAtual: string; onUsar: (texto: string, conversaId: string, midia: MidiaPronta | null) => void; cicloResposta?: number }) {
  const [aberta, setAberta] = useState(false), [busca, setBusca] = useState(''), [categoria, setCategoria] = useState(''), [soFavoritas, setSoFavoritas] = useState(false);
  const [rascunho, setRascunho] = useState<Rascunho | null>(null), [ocupado, setOcupado] = useState(false), [avisoUso, setAvisoUso] = useState<{ texto: string; ciclo: number } | null>(null);
  // Derivado (sem efeito): o aviso só vale no mesmo ciclo da resposta em que foi dado.
  const aviso = avisoUso && avisoUso.ciclo === cicloResposta ? avisoUso.texto : '';
  const setAviso = (texto: string) => setAvisoUso(texto ? { texto, ciclo: cicloResposta } : null);
  // Conversa vigente e número do último pedido de prévia: retorno atrasado (de outra conversa ou de pedido anterior) é descartado.
  const conversaAtual = useRef(conversaId), pedidoRascunho = useRef(0);
  // Foco: a prévia recebe o foco quando chega (só a pedida nesta conversa); descartar devolve ao item que a originou.
  const botaoAbrir = useRef<HTMLButtonElement>(null), campoPrevia = useRef<HTMLTextAreaElement>(null), itens = useRef(new Map<string, HTMLButtonElement>()), focarPrevia = useRef(false);
  const { dados, erro, setErro, carregar } = useBiblioteca(aberta);
  const id = useId(), painel = `${id}-painel`, previa = `${id}-previa`;
  const favoritas = useMemo(() => new Set(dados?.favoritas ?? []), [dados]);
  const lista = useMemo(() => dados ? filtrarProntas(dados.prontas, { busca, categoria: categoria || null, favoritas: soFavoritas ? favoritas : null }) : [], [dados, busca, categoria, soFavoritas, favoritas]);
  const porAtalho = (a: Atalho) => dados?.prontas.find(p => p.atalho === a);
  // Trocar de conversa: invalida o pedido em andamento, descarta a prévia e o aviso (o link individual depende do contato).
  useEffect(() => {
    conversaAtual.current = conversaId; pedidoRascunho.current++; focarPrevia.current = false;
    const t = window.setTimeout(() => { setRascunho(null); setAvisoUso(null); setOcupado(false); }, 0);
    return () => window.clearTimeout(t);
  }, [conversaId]);
  // Mesmo antes do efeito acima rodar, só aparece a prévia da conversa aberta.
  const previaAtual = rascunho && rascunho.conversaId === conversaId ? rascunho : null;
  useEffect(() => { if (previaAtual && focarPrevia.current) { focarPrevia.current = false; campoPrevia.current?.focus(); } }, [previaAtual]);

  async function preparar(p: Pronta) {
    if (ocupado) return;
    const pedido = ++pedidoRascunho.current, origem = conversaId;
    setOcupado(true); setErro(''); setAviso('');
    try {
      const r = await chamar<RascunhoServidor>({ acao: 'rascunho', id: p.id, conversaId: origem });
      if (pedido !== pedidoRascunho.current || origem !== conversaAtual.current) return;
      focarPrevia.current = true;
      setRascunho({ ...r, conversaId: origem, prontaId: p.id });
    } catch (e) { if (pedido === pedidoRascunho.current) setErro(e instanceof Error ? e.message : 'Não foi possível preparar o rascunho.'); }
    finally { if (pedido === pedidoRascunho.current) setOcupado(false); }
  }
  function descartar() {
    const origem = previaAtual?.prontaId;
    setRascunho(null);
    (origem && itens.current.get(origem) || botaoAbrir.current)?.focus();
  }
  async function alternarFavorita(p: Pronta) {
    try { await chamar({ acao: 'favoritar', id: p.id, favorita: !favoritas.has(p.id) }); await carregar(); }
    catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível atualizar a favorita.'); }
  }
  // Confere o vínculo de novo no clique: só a prévia da conversa aberta vai para a resposta, levando a origem junto.
  function usar() {
    const r = previaAtual;
    if (!r || !podeUsar || r.conversaId !== conversaAtual.current) return;
    const midia = r.midia ? { ...r.midia, titulo: r.titulo } : null;
    onUsar(r.texto, r.conversaId, midia); setRascunho(null);
    setAviso(midia ? `${midia.tipo === 'IMAGEM' ? 'Foto anexada' : 'Vídeo anexado'} à resposta, com a legenda no campo. Revise e envie quando quiser.` : 'Rascunho colocado no campo de resposta. Revise e envie quando quiser.');
  }
  const recursos066 = dados?.recursos066 ?? false;
  // Atalho sem mensagem: um aviso por motivo, abaixo dos botões (seis avisos soltos entre os botões poluíam a linha).
  // Cada botão desabilitado aponta (aria-describedby) para o aviso do seu motivo.
  const motivoAtalho = (a: Atalho) => !recursos066 && ATALHOS_066.includes(a) ? 'indisponivel' : 'sem-cadastro';
  const semAtalho = (motivo: string) => ATALHOS.filter(a => !porAtalho(a) && motivoAtalho(a) === motivo).map(a => NOME_ATALHO[a]);
  const semCadastro = semAtalho('sem-cadastro'), indisponiveis = semAtalho('indisponivel');

  return <div className={styles.prontas}>
    <button ref={botaoAbrir} type="button" aria-expanded={aberta} aria-controls={painel} onClick={() => setAberta(v => !v)}>{aberta ? 'Fechar mensagens prontas' : 'Mensagens prontas'}</button>
    {aviso && <p role="status" className={styles.nota}>{aviso}</p>}
    {aberta && <section id={painel} className={styles.painelProntas} aria-label="Mensagens prontas" aria-busy={ocupado || undefined}>
      <p className={styles.nota}>Biblioteca da equipe. Não é usada pela IA e nada é enviado sem você.</p>
      {erro && <p className={styles.erro} role="alert">{erro}</p>}
      {!dados && !erro && <p aria-live="polite">Carregando mensagens prontas…</p>}
      {dados && <>
        {/* Durante o pedido os botões ficam aria-disabled (não disabled): desabilitar o botão em foco jogaria o foco para o topo da página. */}
        <div className={styles.atalhos} role="group" aria-label="Atalhos">
          {ATALHOS.map(a => { const p = porAtalho(a); return <button type="button" key={a} className={styles.atalho} disabled={!p} aria-disabled={ocupado || undefined} aria-describedby={p ? undefined : `${id}-${motivoAtalho(a)}`} onClick={() => p && void preparar(p)}>{NOME_ATALHO[a]}</button>; })}
        </div>
        {semCadastro.length > 0 && <p id={`${id}-sem-cadastro`} className={styles.nota}>Ainda sem mensagem cadastrada: {semCadastro.join(', ')}.</p>}
        {indisponiveis.length > 0 && <p id={`${id}-indisponivel`} className={styles.nota}>{indisponiveis.length === 1 ? 'Indisponível' : 'Indisponíveis'} neste ambiente: {indisponiveis.join(', ')}.</p>}
        <div className={styles.filtros}>
          <label>Buscar<input type="search" value={busca} onChange={e => setBusca(e.target.value)} placeholder="Título, categoria ou texto" /></label>
          <label>Categoria<select value={categoria} onChange={e => setCategoria(e.target.value)}><option value="">Todas</option>{categorias(dados.prontas).map(c => <option key={c}>{c}</option>)}</select></label>
          <label className={styles.opcao}><input type="checkbox" checked={soFavoritas} onChange={e => setSoFavoritas(e.target.checked)} />Só favoritas</label>
        </div>
        <p className={styles.nota} aria-live="polite">{lista.length === 1 ? '1 mensagem' : `${lista.length} mensagens`}</p>
        <ul className={styles.listaProntas}>
          {lista.map(p => <li key={p.id}>
            <button ref={el => { if (el) itens.current.set(p.id, el); else itens.current.delete(p.id); }} type="button" className={styles.itemPronta} aria-disabled={ocupado || undefined} onClick={() => void preparar(p)}><strong>{p.titulo}</strong><span>{p.categoria} · {NOME_TIPO[p.tipo]}</span></button>
            <button type="button" className={styles.favorita} aria-pressed={favoritas.has(p.id)} aria-label={`Favorita: ${p.titulo}`} onClick={() => void alternarFavorita(p)}>{favoritas.has(p.id) ? '★' : '☆'}</button>
          </li>)}
        </ul>
        {!lista.length && <p>{dados.prontas.length ? 'Nenhuma mensagem com esse filtro.' : 'Nenhuma mensagem pronta cadastrada.'}</p>}
      </>}
      {previaAtual && <div className={styles.previa}>
        {previaAtual.midia && <p className={styles.anexo}><strong>{NOME_TIPO[previaAtual.midia.tipo]}</strong> desta mensagem pronta: <a href={previaAtual.midia.url} target="_blank" rel="noopener noreferrer">conferir {previaAtual.midia.tipo === 'IMAGEM' ? 'a foto' : 'o vídeo'} em nova aba</a>. O arquivo não muda aqui; só a legenda.</p>}
        <label htmlFor={previa}>{previaAtual.midia ? `Legenda de “${previaAtual.titulo}” (opcional, até ${LIMITE_LEGENDA} caracteres)` : `Prévia de “${previaAtual.titulo}” — edite antes de usar`}</label>
        <textarea ref={campoPrevia} id={previa} maxLength={previaAtual.midia ? LIMITE_LEGENDA : 4000} value={previaAtual.texto} onChange={e => setRascunho({ ...previaAtual, texto: e.target.value })} aria-describedby={previaAtual.aviso ? `${previa}-aviso` : undefined} />
        {previaAtual.aviso && <p id={`${previa}-aviso`} role="status" className={styles.fila}>{previaAtual.aviso}</p>}
        {previaAtual.linkIndividual === 'PREENCHIDO' && <p className={styles.nota}>Link individual preenchido pelo fluxo de contratação deste cliente.</p>}
        <div className={styles.acoes}>
          <button type="button" className={styles.primario} disabled={!podeUsar || (!previaAtual.midia && !previaAtual.texto.trim())} onClick={usar}>{previaAtual.midia ? 'Anexar à resposta' : textoAtual.trim() ? 'Substituir a resposta' : 'Colocar na resposta'}</button>
          <button type="button" onClick={descartar}>Descartar prévia</button>
        </div>
        {!podeUsar && motivoBloqueio && <p>{motivoBloqueio}</p>}
        <p className={styles.nota}>{previaAtual.midia ? `O envio continua sendo pelo botão “Enviar ${previaAtual.midia.tipo === 'IMAGEM' ? 'foto' : 'vídeo'}”, na resposta.` : 'O envio continua sendo pelo botão “Enviar resposta”.'}</p>
      </div>}
    </section>}
  </div>;
}

const vazia = (): EdicaoPronta => ({ titulo: '', categoria: '', tipo: 'TEXTO', texto: '', link: '', midiaUrl: '', atalho: '' });
type EdicaoPronta = { id?: string; versao?: number; titulo: string; categoria: string; tipo: TipoPronta; texto: string; link: string; midiaUrl: string; atalho: Atalho | '' };

/** Cadastro da biblioteca (representante). Separado das respostas publicadas para a IA e das automações. */
export function GerenciarMensagensProntas() {
  const [aberta, setAberta] = useState(false), [edicao, setEdicao] = useState<EdicaoPronta | null>(null), [ocupado, setOcupado] = useState(false), [aviso, setAviso] = useState('');
  const { dados, erro, setErro, carregar } = useBiblioteca(aberta);
  const id = useId();
  // Foco: abrir cadastro/edição vai ao Título; salvar/cancelar volta ao "Editar" do item (ou a "Nova mensagem pronta");
  // arquivar volta a "Nova mensagem pronta". O alvo é resolvido depois da renderização (o formulário e a lista mudam).
  const resumo = useRef<HTMLElement>(null), botaoNova = useRef<HTMLButtonElement>(null), campoTitulo = useRef<HTMLInputElement>(null), botoesEditar = useRef(new Map<string, HTMLButtonElement>());
  const focoPendente = useRef<{ alvo: 'titulo' } | { alvo: 'nova' } | { alvo: 'editar'; id: string } | null>(null);
  useEffect(() => {
    const f = focoPendente.current;
    if (!f) return;
    const el = f.alvo === 'titulo' ? campoTitulo.current : (f.alvo === 'editar' ? botoesEditar.current.get(f.id) : null) ?? botaoNova.current ?? resumo.current;
    if (!el) return;
    focoPendente.current = null;
    el.focus();
  });
  function abrir(e: EdicaoPronta) { setErro(''); setAviso(''); setEdicao(e); focoPendente.current = { alvo: 'titulo' }; }
  function fechar() { const origem = edicao?.id; setEdicao(null); focoPendente.current = origem ? { alvo: 'editar', id: origem } : { alvo: 'nova' }; }
  async function salvar() {
    if (!edicao || ocupado) return; setOcupado(true); setErro(''); setAviso('');
    const { link, midiaUrl, atalho, ...resto } = edicao;
    try { await chamar({ acao: 'salvar', pronta: { ...resto, link: edicao.tipo === 'LINK' ? link.trim() : null, midiaUrl: ehMidia(edicao.tipo) ? midiaUrl.trim() : null, atalho: atalho || null } }); await carregar(); fechar(); setAviso('Mensagem pronta salva.'); }
    catch (e) { setErro(e instanceof Error ? e.message : 'Confira os campos.'); } finally { setOcupado(false); }
  }
  async function arquivar(p: Pronta) {
    if (ocupado || !window.confirm(`Remover “${p.titulo}” da biblioteca? Conversas já enviadas não mudam.`)) return;
    setOcupado(true); setErro(''); setAviso('');
    try { await chamar({ acao: 'arquivar', id: p.id, versao: p.versao }); await carregar(); focoPendente.current = { alvo: 'nova' }; setAviso('Mensagem removida da biblioteca.'); }
    catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível remover.'); } finally { setOcupado(false); }
  }
  return <details className={styles.painel} onToggle={e => setAberta((e.target as HTMLDetailsElement).open)}>
    <summary ref={resumo}>Mensagens prontas da equipe (cadastro)</summary>
    <p>Textos, links, fotos e vídeos que o atendente escolhe, revisa e envia. Não são respostas da IA nem automações. Links individuais de fechamento não são digitados: vêm do fluxo de contratação do cliente.</p>
    {dados && !dados.recursos066 && <p className={styles.nota}>Fotos, vídeos e os atalhos de salgados, bolos, endereço e localização ficam disponíveis depois da atualização deste ambiente.</p>}
    {erro && <p className={styles.erro} role="alert">{erro}</p>}
    {aviso && <p role="status">{aviso}</p>}
    {dados && !dados.podeGerenciar && <p>Só o representante autorizado cadastra mensagens prontas.</p>}
    {dados?.podeGerenciar && !edicao && <button ref={botaoNova} type="button" onClick={() => abrir(vazia())}>Nova mensagem pronta</button>}
    {edicao && <form onSubmit={e => { e.preventDefault(); void salvar(); }} aria-label={edicao.id ? 'Editar mensagem pronta' : 'Nova mensagem pronta'} aria-busy={ocupado || undefined}>
      <label>Título<input ref={campoTitulo} required minLength={2} maxLength={80} value={edicao.titulo} onChange={e => setEdicao({ ...edicao, titulo: e.target.value })} /></label>
      <label>Categoria<input required minLength={2} maxLength={40} list={`${id}-categorias`} value={edicao.categoria} onChange={e => setEdicao({ ...edicao, categoria: e.target.value })} /></label>
      <datalist id={`${id}-categorias`}>{categorias(dados?.prontas ?? []).map(c => <option key={c} value={c} />)}</datalist>
      <label>Tipo<select value={edicao.tipo} onChange={e => setEdicao({ ...edicao, tipo: e.target.value as TipoPronta, link: '', midiaUrl: '' })}>{TIPOS.map(t => <option key={t} value={t} disabled={ehMidia(t) && !dados?.recursos066}>{NOME_TIPO[t]}{ehMidia(t) && !dados?.recursos066 ? ' (indisponível neste ambiente)' : ''}</option>)}</select></label>
      {ehMidia(edicao.tipo) && <label>Link {edicao.tipo === 'IMAGEM' ? 'da foto' : 'do vídeo'} (https público)<input type="url" required inputMode="url" placeholder="https://" value={edicao.midiaUrl} aria-describedby={`${id}-requisito`} onChange={e => setEdicao({ ...edicao, midiaUrl: e.target.value })} /></label>}
      {ehMidia(edicao.tipo) && <p id={`${id}-requisito`}>{REQUISITO_MIDIA[edicao.tipo as TipoMidia]} Use só imagens e vídeos da própria empresa.</p>}
      <label>{ehMidia(edicao.tipo) ? `Legenda (até ${LIMITE_LEGENDA} caracteres)` : 'Texto'}<textarea required maxLength={ehMidia(edicao.tipo) ? LIMITE_LEGENDA : 4000} value={edicao.texto} onChange={e => setEdicao({ ...edicao, texto: e.target.value })} /></label>
      {edicao.tipo === 'LINK' && <label>Link (https)<input type="url" required inputMode="url" placeholder="https://" value={edicao.link} onChange={e => setEdicao({ ...edicao, link: e.target.value })} /></label>}
      {edicao.tipo === 'LINK_FECHAMENTO_INDIVIDUAL' && <p>O link é preenchido na prévia só quando o telefone da conversa corresponde a um único cliente desta empresa, com um único contrato aguardando a assinatura dele.</p>}
      <label>Atalho<select value={edicao.atalho} onChange={e => setEdicao({ ...edicao, atalho: e.target.value as Atalho | '' })}><option value="">Nenhum</option>{ATALHOS.map(a => <option key={a} value={a} disabled={ATALHOS_066.includes(a) && !dados?.recursos066}>{NOME_ATALHO[a]}{ATALHOS_066.includes(a) && !dados?.recursos066 ? ' (indisponível neste ambiente)' : ''}</option>)}</select></label>
      {edicao.atalho === 'LOCALIZACAO' && !ehMidia(edicao.tipo) && <p>Localização: use o tipo Link com o endereço do mapa (https), ou Texto com o endereço completo.</p>}
      <div className={styles.acoes}><button type="submit" className={styles.primario} aria-disabled={ocupado || undefined}>Salvar mensagem pronta</button><button type="button" onClick={fechar}>Cancelar</button></div>
    </form>}
    {dados && <ul className={styles.listaProntas}>{dados.prontas.map(p => <li key={p.id}>
      <span className={styles.itemPronta}><strong>{p.titulo}</strong><span>{p.categoria} · {NOME_TIPO[p.tipo]}{p.atalho ? ' · atalho ' + NOME_ATALHO[p.atalho] : ''}</span></span>
      {dados.podeGerenciar && <span className={styles.acoes}><button ref={el => { if (el) botoesEditar.current.set(p.id, el); else botoesEditar.current.delete(p.id); }} type="button" onClick={() => abrir({ id: p.id, versao: p.versao, titulo: p.titulo, categoria: p.categoria, tipo: p.tipo, texto: p.texto, link: p.link ?? '', midiaUrl: p.midia_url ?? '', atalho: p.atalho ?? '' })}>Editar<span className={styles.oculto}> {p.titulo}</span></button><button type="button" onClick={() => void arquivar(p)}>Remover<span className={styles.oculto}> {p.titulo}</span></button></span>}
    </li>)}</ul>}
  </details>;
}
