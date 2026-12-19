'use client';
import OrigemPainel from './OrigemPainel';
import PropostaPedido from './PropostaPedido';
import { AvisoTriagem, RemoverContatos, useTriagemContatos } from './TriagemContatos';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import type { ItemFila } from '@/lib/oportunidades/gestao-followup';
import { EstadoCarga, enviarMarketing, useMarketing } from './comum';
import { useRecarregarComAtribuicao } from './atribuicao-alterada';
import { dataBr } from '@/lib/marketing/apresentacao';
import styles from './marketing.module.css';

const api = '/api/admin/marketing/followup';
const ancoras = {'Follow-up':'follow-up','Propostas a retomar':'propostas-a-retomar'} as const;
const filas = ['Follow-up','Propostas a retomar'] as const;
export const AVISO_CONFLITO_FILA = 'Outra pessoa acabou de registrar a origem. A fila foi atualizada.';
type Dados = { itens:ItemFila[]; hoje:string; usuarioId:string; editar:boolean; responsaveis:{id:string;nome:string}[] };

/** Recarrega com a fila alterada e com a origem ou a campanha salva em qualquer painel da página. */
function useAtualizarFila(recarregar:()=>void) {
  useRecarregarComAtribuicao(recarregar);
  useEffect(()=>{
    window.addEventListener('iafest:followup',recarregar);
    return ()=>{
      window.removeEventListener('iafest:followup',recarregar);
    };
  },[recarregar]);
}

export function ResumoComercial() {
  const {dados,falha,recarregar} = useMarketing<{contagens:Record<string,number>;mensagens:number;vencidos:number;paraHoje:number}>(api+'?resumo');
  useAtualizarFila(recarregar);
  if (falha && falha.status!==402 && falha.status!==403) return <p role="status">Follow-up comercial indisponível.</p>;
  if (!dados || falha) return null;
  return <section className={styles.kpis} aria-label="Pendências comerciais">{filas.map(fila =>
    <Link className={styles.cartao} key={fila} href={`/admin/marketing#${ancoras[fila]}`}><strong>{fila} · {dados.contagens[fila]}</strong>
      <small>{fila==='Follow-up'?`${dados.mensagens} aguardando resposta · ${dados.vencidos} vencidos · ${dados.paraHoje} para hoje`:'Aguardando cliente, com retomada devida'}</small></Link>)}</section>;
}
export default function FilaComercial({noCopiloto=false,recolhivel=false}:{noCopiloto?:boolean;recolhivel?:boolean} = {}) {
  const [aviso,setAviso] = useState('');
  const {dados,falha,carregando,recarregar} = useMarketing<Dados>(api);
  useAtualizarFila(recarregar);
  const controle = useTriagemContatos(recarregar);
  const [removerId, setRemoverId] = useState<string | null>(null);
  const detalhes = useRef<HTMLDetailsElement>(null);
  // Âncora vinda do Dashboard (#follow-up, #propostas-a-retomar): a seção só existe quando os dados chegam; então rola até
  // ela e foca o título, uma vez por montagem (como o RelatorioFunil faz com #funil).
  const ancorada = useRef(false);
  useEffect(()=>{
    if (noCopiloto || !dados || ancorada.current) return;
    const alvo = Object.values(ancoras).find(a=>window.location.hash===`#${a}`);
    if (!alvo) return;
    ancorada.current = true;
    if (detalhes.current) detalhes.current.open = true;
    const titulo = document.getElementById(alvo)?.querySelector('h3');
    titulo?.scrollIntoView({block:'start'});
    titulo?.focus();
  },[dados,noCopiloto]);
  // Origem salva pelo cartão: anúncio em role="status" (o aviso da fila) e, terminada a releitura, o foco volta ao botão
  // "Origem e campanha" do mesmo cartão. Ao salvar, o botão focado some com o formulário, e o cartão é remontado quando a
  // campanha muda (a versão é a chave): sem isso o foco do teclado cairia no início da página. Sem o cartão, vai ao título.
  const uid = useId();
  const focarOrigem = useRef<string | null>(null);
  // O aviso só esvazia (para ser anunciado de novo) na releitura que segue uma gravação: 'espera' ao gravar, 'lendo' quando
  // essa releitura começa, 'nao' quando termina. Releitura sem gravação (Atualizar, outro painel) deixa o aviso parado, e
  // o leitor de tela não repete um aviso antigo. Ajuste de estado no próprio render, sem efeito.
  const [anuncio,setAnuncio] = useState<'nao'|'espera'|'lendo'>('nao');
  const fase = anuncio==='espera' && carregando ? 'lendo' : anuncio==='lendo' && !carregando ? 'nao' : anuncio;
  if (fase!==anuncio) setAnuncio(fase);
  const avisar = (texto:string) => { setAviso(texto); setAnuncio('espera'); };
  const aoSalvarOrigem = (id:string) => { focarOrigem.current = id; avisar('Origem salva.'); };
  // Conflito (outra pessoa registrou antes): o aviso fica na fila, porque o cartão pode sair da lista ao recarregar.
  const aoConflitoOrigem = (id:string) => { focarOrigem.current = id; avisar(AVISO_CONFLITO_FILA); };
  useEffect(()=>{
    const id = focarOrigem.current;
    if (!id || carregando) return;
    focarOrigem.current = null;
    // Só devolve o foco perdido: quem já levou o teclado a outro campo durante a releitura continua onde está.
    const ativo = document.activeElement;
    if (ativo && ativo !== document.body) return;
    (document.querySelector<HTMLElement>(`[data-origem-de="${uid}:${id}"]`) ?? document.getElementById(`${uid}fila`))?.focus();
  },[carregando,dados,uid]);
  if (falha?.status === 403 || falha?.status === 402)
    return noCopiloto ? <p role="status">Acesso não liberado ao follow-up comercial.</p> : null;
  const conteudo = <>
    <div className={styles.cabecalhoCartao}>
      {!recolhivel && <h2 id={`${uid}fila`} tabIndex={-1}>Fila comercial</h2>}
      <div className={styles.acoes}>
        {recolhivel && <Link className={styles.fantasma} href="/admin/marketing/origens?visao=removidos">Ver removidos</Link>}
        <button type="button" className={styles.secundario} onClick={recarregar} aria-label="Atualizar fila comercial">Atualizar</button>
      </div>
    </div>
    {recolhivel && <AvisoTriagem controle={controle} noDialogo={!!removerId} />}
    {/* Região sempre montada e vazia durante a releitura que segue uma gravação: cada gravação troca o texto, e o leitor de
        tela anuncia de novo mesmo quando o aviso se repete (duas origens salvas em seguida). */}
    <p role="status" style={aviso && fase!=='lendo' ? undefined : {margin:0}}>{fase==='lendo' ? '' : aviso}</p>
    <EstadoCarga carregando={carregando} falha={falha} aoTentar={recarregar}/>
    {!falha && dados && filas.map(fila => <section key={fila} id={noCopiloto?undefined:ancoras[fila]}><h3 tabIndex={noCopiloto?undefined:-1}>{fila}</h3>
      {!dados.itens.some(i=>i.fila===fila) && <p>Nenhuma pendência.</p>}
      {dados.itens.filter(i=>i.fila===fila).map(i=><Cartao key={i.id + i.versao} item={i} dados={dados} atualizar={recarregar} confirmar={avisar}
        compacto={recolhivel} aoRemover={recolhivel && dados.editar && i.tipo === 'CONTATO' ? () => { controle.limparErro(); setRemoverId(i.id); } : undefined}
        triagemOcupada={carregando || controle.ocupado || !!removerId}
        marcaOrigem={`${uid}:${i.id}`} aoSalvarOrigem={()=>aoSalvarOrigem(i.id)} aoConflitoOrigem={()=>aoConflitoOrigem(i.id)}/>)}</section>)}
  </>;
  return <section id={noCopiloto ? undefined : 'fila-comercial'} className={styles.cartao}>
    {recolhivel ? <details className={styles.filaRecolhivel} ref={detalhes}>
      <summary id={`${uid}fila`}>Fila comercial{dados ? ' (' + dados.itens.length + ')' : ''}</summary>
      {conteudo}
    </details> : conteudo}
    {removerId && <RemoverContatos id={removerId} controle={controle} aoFechar={() => setRemoverId(null)} />}
  </section>;
}
/** Cartão da fila (exportado para o teste do estado ocupado). */
export function Cartao({item,dados,atualizar,confirmar,marcaOrigem,aoSalvarOrigem,aoConflitoOrigem,compacto=false,aoRemover,triagemOcupada}:{item:ItemFila;dados:Dados;atualizar:()=>void;confirmar:(aviso:string)=>void;
  /** Marca do botão "Origem e campanha" deste cartão e o aviso de origem salva (anúncio e volta do foco ficam na fila). */
  compacto?: boolean; aoRemover?: () => void; triagemOcupada?: boolean;
  marcaOrigem?:string;aoSalvarOrigem?:()=>void;aoConflitoOrigem?:()=>void}) {
  // Fable r9: o modelo é só sugestão (placeholder), não texto gravado. O campo começa com o rascunho salvo; enquanto o
  // texto não mudar, a gravação devolve o rascunho original (null mantém o cartão sem rascunho) e o histórico não
  // registra mudança de rascunho.
  const modelo = item.fila==='Propostas a retomar'
    ? 'Olá! Conseguiu avaliar a proposta? Posso esclarecer alguma dúvida?' : 'Olá! Estou retomando nossa conversa. Como posso ajudar?';
  const [texto,setTexto] = useState(item.rascunho ?? '');
  const rascunhoEnviado = texto.trim()===(item.rascunho ?? '').trim() ? item.rascunho : texto;
  // O seletor só começa com o responsável exibido no cartão, se o servidor o aceita (dados.responsaveis). Cartão sem
  // responsável (Astra r10) ou com quem perdeu o acesso: a opção vazia pede a escolha e a gravação espera; ninguém é
  // gravado sem escolha, nem quem está usando o painel.
  const elegivel = (id:string|null|undefined) => Boolean(id && dados.responsaveis.some(r=>r.id===id));
  const [responsavel,setResponsavel] = useState(elegivel(item.responsavelId) ? item.responsavelId! : '');
  const podeGravar = elegivel(responsavel);
  const [data,setData] = useState('');
  const [ocupado,setOcupado] = useState(false);
  const [editor, setEditor] = useState(false);
  const [origem,setOrigem] = useState(false);
  const [erro,setErro] = useState('');
  async function salvar(operacao:string) {
    setOcupado(true);
    setErro('');
    try {
      await enviarMarketing(api,{alvo:{id:item.id,tipo:item.tipo},versao:item.versao,operacao,
        ...(operacao==='adiar'?{data}:{}),rascunho:rascunhoEnviado,responsavelId:responsavel});
      confirmar(operacao==='adiar'?'Retorno adiado.':operacao==='concluir'?'Ação concluída.':'Revisão salva.');
      window.dispatchEvent(new Event('iafest:followup'));
    } catch(e) { setErro(e instanceof Error?e.message:'Falha ao salvar.'); }
    // Também no sucesso: salvar sem mudar nada devolve a mesma versão, e o cartão (mesma chave) continua montado.
    finally { setOcupado(false); }
  }
  return <article className={styles.card}><h4>{item.nome}</h4><p>{item.motivo}{item.data ? ` ${dataBr(item.data)}` : ''} · {item.responsavel ?? 'Sem responsável'}</p>
    <p>Campanha · {item.campanha ?? 'Sem atribuição'}</p>
    <Link href={item.tipo==='FECHAMENTO'?`/admin/fechamentos/${item.id}/revisao`:`/admin/oportunidades#${item.id}`}>Abrir oportunidade</Link>
    {compacto ? <div className={styles.acoes}>
      {item.conversa && <Link href={`/admin/atendimento?conversa=${item.conversa}`}>Responder</Link>}
      {!item.conversa && item.tipo === 'CONTATO' && <Link href={`/admin/marketing/origens?contato=${item.id}`}>Responder</Link>}
      {aoRemover && <button type="button" className={styles.secundario} disabled={triagemOcupada || ocupado} onClick={aoRemover}>Remover</button>}
      {dados.editar && item.tipo === 'CONTATO' && <PropostaPedido id={item.id} />}
    </div> : <>{' · '}{item.conversa?<Link href={`/admin/atendimento?conversa=${item.conversa}`}>Abrir conversa</Link>:'Sem conversa vinculada'}</>}
    {dados.editar && <><button type="button" className={styles.secundario} data-origem-de={marcaOrigem} aria-expanded={origem} onClick={()=>setOrigem(!origem)}>Origem e campanha</button>
      {origem && <OrigemPainel alvoTipo={item.tipo} alvoId={item.id} aoSalvar={aoSalvarOrigem} aoConflito={aoConflitoOrigem}/>}</>}
    {dados.editar && compacto && <button type="button" className={styles.secundario} aria-expanded={editor} disabled={ocupado}
      onClick={() => setEditor(!editor)}>Revisar retorno</button>}
    {dados.editar && (!compacto || editor) && <fieldset className={styles.acoesFollowup} disabled={ocupado}><label className={styles.campo}>Responsável<select value={responsavel} onChange={e=>setResponsavel(e.target.value)}>
      {!podeGravar && <option value='' disabled>Escolha o responsável</option>}
      {dados.responsaveis.map(r=><option key={r.id} value={r.id}>{r.nome}</option>)}</select></label>
      <label className={styles.campo}>Rascunho de resposta<textarea maxLength={1000} value={texto} placeholder={modelo} onChange={e=>setTexto(e.target.value)}/></label>
      <button type="button" className={styles.secundario} disabled={!podeGravar} onClick={()=>salvar('revisar')}>Salvar revisão</button>
      <label className={styles.campo}>Retomar em<input type="date" value={data} onChange={e=>setData(e.target.value)}/></label>
      <button type="button" className={styles.secundario} disabled={!podeGravar || data<=dados.hoje} onClick={()=>salvar('adiar')}>Adiar</button>
      <button type="button" className={styles.secundario} disabled={!podeGravar} onClick={()=>salvar('concluir')}>Concluir</button></fieldset>}
    {erro && <p role="alert">{erro} <button type="button" className={styles.secundario} onClick={atualizar}>Atualizar fila</button></p>}</article>;
}
