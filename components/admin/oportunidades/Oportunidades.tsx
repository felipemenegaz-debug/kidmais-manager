'use client';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { TIPOS_ACAO, type Oportunidade } from '@/lib/oportunidades/modelo';
import { MotivoPerda } from './MotivoPerda';
import { ROTULO_SINAL_AGUARDANDO, useSinaisAguardando } from '../SinaisAguardando';
import { EstadoCarga, enviarMarketing, useMarketing } from '../marketing/comum';
import { linhaDaVisita, passoNoFunil, visitaDoCartao } from '../../visitas/VisitaNoPainel';
import { useVisitasDoPainel } from '../../visitas/usar-visitas';
import type { OpcaoOrigem } from '@/lib/marketing/origens';
import styles from './oportunidades.module.css';

// origens/campanhas: só para quem registra (a rota omite para o leitor); ausentes, o Novo contato fica como antes.
type Dados = {triagem:boolean;gestao:boolean;podeConferirVenda?:boolean;mais?:boolean;podeEditar:boolean;hoje:string;usuarioId:string;itens:Oportunidade[];responsaveis:Array<{id:string;nome:string}>;contadores:{fechadas:number;fechadasAnteriores?:number;perdidas:number;fechadasSemData:number};origens?:OpcaoOrigem[];campanhas?:Array<{id:string;nome:string}>};
// Por onde o pedido chegou quando é registrado à mão (o formulário do site entra sozinho).
const CANAIS_REGISTRO:Array<[string,string]>=[['TELEFONE','Telefone'],['WHATSAPP','WhatsApp'],['PRESENCIAL','Presencial'],['EMAIL','E-mail'],['OUTRO','Outro']];
const moeda=(valor:string|null)=>valor===null?'Valor a definir':Number(valor).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const dia=(valor:string)=>valor.split('-').reverse().join('/');
const etapas=['Em atendimento','Proposta','Contrato','Sinal'];
type ModoTarefa='agendar'|'concluir'|'perder';
type ContatoRegistrado={id:string;nome:string};
type RefContato={id:string;versao:string;esperada:string|null;versaoAcao?:string;promessa?:string};
const refContato=(i:Oportunidade):RefContato=>({id:i.id,versao:i.versao!,esperada:i.proxima?.id??null,...(i.versaoAcao?{versaoAcao:i.versaoAcao}:{}),...(i.promessa?{promessa:i.promessa}:{})});
const mesmaReferencia=(a:RefContato,i:Oportunidade)=>a.id===i.id&&a.versao===i.versao&&a.promessa===(i.promessa??undefined)&&a.esperada===(i.proxima?.id??null)&&a.versaoAcao===(i.versaoAcao??undefined);
type Operacao='arquivar'|'restaurar'|'atender'|'spam'|'duplicado';
const visoesHistoricas={Fechadas:'confirmadas',Arquivadas:'arquivo',Perdidas:'perdas'} as const;
const abas=['Fila de hoje','Entrada','Funil','Todas','Fechadas','Arquivadas','Perdidas'] as const;
const visaoHistorica=(aba:Aba)=>aba==='Fechadas'||aba==='Arquivadas'||aba==='Perdidas'?visoesHistoricas[aba]:null;
type Venda=NonNullable<Oportunidade['verificacaoVenda']>;
const estadosVenda: Record<NonNullable<Venda['estado']>,string>={
  CONFIRMADA:'Venda confirmada',AGUARDANDO_ASSINATURAS:'Aguardando assinaturas',SEM_PLANO_ATIVO:'Sem plano financeiro ativo',
  AGUARDANDO_SINAL:'Aguardando sinal',A_CONFERIR:'Aguardando conferência',CONFLITO_AGENDA:'Conflito de agenda',NAO_ELEGIVEL:'Confirmação indisponível',REVISAO_HUMANA:'Data da festa passada',
};
const estadosFinanceiros: Record<NonNullable<Venda['financeiro']>,string>={
  SEM_PLANO:'Sem plano',PENDENTE:'Aguardando pagamento',PARCIAL:'Pagamento parcial',QUITADO:'Quitado',
  CANCELADO:'Cancelado',ESTORNADO:'Estorno ou devolução',INDISPONIVEL:'Indisponível',
};
const assinaturas: Record<Venda['assinaturas'],string>={BILATERAL:'Assinatura de ambas as partes',PENDENTES:'Assinaturas pendentes',INDISPONIVEIS:'Assinaturas indisponíveis'};
const reservas: Record<Venda['reserva'],string>={CONFIRMADA:'Reserva confirmada',CONFLITO:'Conflito de agenda',PENDENTE:'Reserva pendente',INDISPONIVEL:'Reserva indisponível'};
const sinaisVenda: Record<NonNullable<Venda['sinal']>,string>={RECEBIDO:'Sinal recebido',PENDENTE:'Sinal pendente',INDISPONIVEL:'Informação indisponível'};
const acoesVenda: Record<Exclude<NonNullable<Venda['acao']>['tipo'],'CONFERIR_VENDA'>,string>={
  ABRIR_CONTRATO:'Abrir contrato',ABRIR_PAGAMENTOS:'Ver pagamentos e saldo',REVISAR_AGENDA:'Revisar agenda',REVISAR_FECHAMENTO:'Abrir revisão da negociação',
};
const dataConfirmacao=(i:Oportunidade)=>i.confirmadaEm?new Date(i.confirmadaEm).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'}):'Sem data de confirmação';
type Aba=typeof abas[number];
const limpar=(v:string)=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const origem=(i:Oportunidade)=>i.campanha||(i.origemAnuncio==='META_ANUNCIO'?'Anúncio da Meta':i.origemAnuncio==='GOOGLE'?'Google':'')||CANAIS_REGISTRO.find(([c])=>c===i.canal)?.[1]||(i.canal==='FORMULARIO_SITE'?'Site':'Sem origem');
const prazo=(i:Oportunidade)=>i.retorno||i.proxima?.data;
function atrasada(i:Oportunidade,hoje:string){const data=prazo(i);return !!data&&data<hoje;}
const ativo=(i:Oportunidade)=>i.tipo==='CONTATO' && ['NOVO','EM_ATENDIMENTO'].includes(i.status);
const permitePerda=(i:Oportunidade,d:Dados)=>i.tipo==='CONTATO'||(d.gestao&&i.etapa!=='Sinal'&&!['CONTRATO_ASSINADO','AGUARDANDO_PAGAMENTO'].includes(i.status));

export function prioridade(i:Oportunidade,hoje:string,comprovante=false){
  const data=prazo(i);
  if(comprovante) return 0;
  if(data&&data>hoje) return 9;
  if(i.motivo==='Mensagem aguardando resposta') return 1;
  if(data&&data<hoje) return 2;
  if(i.status==='NOVO') return 3;
  if(data===hoje) return 4;
  if(i.motivo) return 5;
  return i.proxima?9:6;
}
export default function Oportunidades() {
  const [responsavel,setResponsavel]=useState(''),[janela,setJanela]=useState<{item:Oportunidade;modo:ModoTarefa}|null>(null),[novo,setNovo]=useState(false);
  const [aba,setAba]=useState<Aba>('Fila de hoje'),[pagina,setPagina]=useState(0);
  const [busca,setBusca]=useState(''),[data,setData]=useState(''),[canal,setCanal]=useState(''),[etapa,setEtapa]=useState(''),[pendencia,setPendencia]=useState('');
  const [detalhe,setDetalhe]=useState<string|null>(null),[original,setOriginal]=useState('');
  const [selecao,setSelecao]=useState<RefContato[]>([]),[desfazer,setDesfazer]=useState<RefContato[]>([]);
  const [aviso,setAviso]=useState<string|ContatoRegistrado>(''),[erro,setErro]=useState(''),[gravando,setGravando]=useState(false);
  const [confirmacao,setConfirmacao]=useState<{op:Operacao;refs:RefContato[];original?:string;daSelecao:boolean}|null>(null);
  const [conferencia,setConferencia]=useState<string|null>(null);
  const visao=visaoHistorica(aba),historico=visao!==null;
  const params=new URLSearchParams();
  if(responsavel) params.set('responsavelId',responsavel);
  if(visao){params.set('visao',visao);params.set('inicio',String(pagina*25));}
  const url='/api/admin/oportunidades'+(params.size?'?'+params.toString():'');
  const {dados,falha,carregando,recarregar,dadosDe,setDados}=useMarketing<Dados>(url);
  const sinais=new Set(useSinaisAguardando(dados).map(s=>s.fechamentoId));
  const pronta=!!dados && dadosDe===url && !falha && !gravando;
  const podeEditar=!!dados?.podeEditar;
  const triagem=podeEditar&&dados?.triagem;
  const hoje=dados?.hoje??'';
  const itens=dados?.itens??[];
  const fechadasAnteriores=dados?.contadores.fechadasAnteriores??0;
  const selo=(i:Oportunidade)=>i.tipo==='FECHAMENTO'&&sinais.has(i.id);
  // Visita (189): a que pede resposta sobe na fila de hoje; a etapa do cartão não muda.
  const visitas=useVisitasDoPainel();
  const visitaDe=(i:Oportunidade)=>historico||!visitas.length?null:visitaDoCartao(visitas,{tipo:i.tipo,id:i.id});
  const passoDaVisita=(i:Oportunidade)=>{const v=visitaDe(i);return v&&passoNoFunil(v);};
  const ordem=(i:Oportunidade)=>{const p=prioridade(i,hoje,selo(i));return p>1&&passoDaVisita(i)?1:p;};
  const nomeResponsavel=(i:Oportunidade)=>dados?.responsaveis.find(r=>r.id===i.responsavelId)?.nome??'Sem responsável';
  const atual=itens.find(i=>i.id===detalhe);
  const emConferencia=itens.find(i=>i.tipo==='FECHAMENTO'&&i.id===conferencia);
  const originais=atual?.telefone?itens.filter(i=>ativo(i)&&i.id!==atual.id&&i.estabelecimentoId===atual.estabelecimentoId&&i.telefone===atual.telefone):[];
  const ancorada=useRef(false);
  useEffect(()=>{const atualizar=()=>recarregar();window.addEventListener('focus',atualizar);return()=>window.removeEventListener('focus',atualizar);},[recarregar]);
  useEffect(()=>{
    if(!dados||ancorada.current||window.location.hash.length<2)return;
    const alvo=dados.itens.find(i=>i.id===window.location.hash.slice(1));
    if(!alvo)return;
    const timer=window.setTimeout(()=>{ancorada.current=true;setDetalhe(alvo.id);},0);
    return ()=>window.clearTimeout(timer);
  },[dados]);
  function limparSelecao(){setPagina(0);setSelecao([]);}
  function trocar(a:Aba){
    setAba(a);limparSelecao();setEtapa('');setDetalhe(null);setConferencia(null);setOriginal('');
    if(visaoHistorica(a)) limparFiltros();
  }
  function aposRegistro(contato:ContatoRegistrado){
    setNovo(false);setErro('');setDesfazer([]);setAviso(contato);recarregar();
  }
  function verRegistrado(contato:ContatoRegistrado){
    trocar('Todas');limparFiltros();setResponsavel('');setBusca(contato.nome);
    setDetalhe(contato.id);setAviso('');
  }
  function limparFiltros(){
    setBusca('');setCanal('');setData('');setPendencia('');
  }
  const consulta=limpar(busca.trim()),numero=consulta.replace(/\D/g,'');
  const comuns=itens.filter(i=>historico||(
    (!consulta||limpar(i.nome).includes(consulta)||(numero.length>=3&&i.telefone?.includes(numero)))&&
    (!data||i.dataEvento===data)&&(!canal||origem(i)===canal)&&
    (!pendencia||(pendencia==='sem'?!prazo(i):pendencia==='vencido'?atrasada(i,hoje):pendencia==='mensagem'?i.motivo==='Mensagem aguardando resposta':!i.responsavelId))
  ));
  if(!historico)comuns.sort((a,b)=>ordem(a)-ordem(b)||(prazo(a)??'').localeCompare(prazo(b)??'')||(a.criadaEm??'').localeCompare(b.criadaEm??''));
  const filtrados=etapa?comuns.filter(i=>i.etapa===etapa):comuns;
  const entrada=comuns.filter(i=>i.status==='NOVO'),fila=comuns.filter(i=>ordem(i)<9);
  const lista=aba==='Entrada'?entrada:aba==='Fila de hoje'?fila:filtrados;
  const tamanho=12,totalPaginas=Math.max(1,Math.ceil(lista.length/tamanho));
  const indice=historico?pagina:Math.min(pagina,totalPaginas-1);
  const visiveis=historico?lista:lista.slice(indice*tamanho,(indice+1)*tamanho);
  const elegiveis=visiveis.filter(ativo);
  const selecionados=elegiveis.filter(i=>selecao.some(a=>mesmaReferencia(a,i)));
  async function executar(op:Operacao,refs:RefContato[],orig?:string){
    if(!pronta||!refs.length)return;
    setGravando(true);setErro('');setAviso('');setConfirmacao(null);setDetalhe(null);
    try{
      const {alterados}=await enviarMarketing<{alterados:RefContato[]}>('/api/admin/oportunidades',{acao:'triagem',operacao:op,contatos:refs,original:orig});
      setSelecao([]);setOriginal('');
      setDesfazer(['arquivar','spam','duplicado'].includes(op)?alterados:[]);
      setAviso(op==='restaurar'?'Contato restaurado.':op==='atender'?'Atendimento iniciado.':op==='spam'?'Marcado como spam.':op==='duplicado'?'Duplicidade registrada.':refs.length===1?'Contato arquivado. Histórico preservado.':refs.length+' contatos arquivados.');
      if(op!=='atender' && (op==='restaurar')===historico){
        setDados(d=>({...d,itens:d.itens.filter(i=>!alterados.some(a=>a.id===i.id))}));
        if(historico&&pagina>0&&alterados.length===itens.length)setPagina(pagina-1);
      }
    }catch(e){setErro(e instanceof Error?e.message:'Não foi possível salvar.');}
    finally{setGravando(false);recarregar();}
  }
  function confirmar(){
    if(!confirmacao||!pronta||carregando)return;
    const {op,refs,original,daSelecao}=confirmacao;
    if(daSelecao&&(refs.length!==selecionados.length||refs.some(r=>!selecionados.some(i=>mesmaReferencia(r,i))))){
      setConfirmacao(null);setSelecao([]);
      setErro('A lista mudou. Confira os contatos desta página e selecione novamente.');
      return;
    }
    void executar(op,refs,original);
  }
  function solicitar(op:Operacao,alvos:Oportunidade[],orig?:string,daSelecao=false){
    const refs=alvos.map(refContato);
    if(op==='spam'||op==='duplicado'||(op==='arquivar'&&(daSelecao||refs.length>1||alvos.some(i=>i.proxima||i.retorno||i.promessa)))){
      setDetalhe(null);setConfirmacao({op,refs,original:orig,daSelecao});return;
    }
    void executar(op,refs);
  }
  function acao(i:Oportunidade,modo:ModoTarefa='agendar'){setDetalhe(null);setJanela({item:i,modo});}
  function abrir(i:Oportunidade){setOriginal('');setDetalhe(i.id);}
  function proximo(i:Oportunidade){
    if(aba==='Fechadas')return estadosVenda.CONFIRMADA;
    if(aba==='Perdidas')return i.motivoPerda;
    if(aba==='Arquivadas')return i.status==='SPAM'?'Spam':i.status==='DUPLICADO'?'Duplicado':'Arquivado';
    const d=prazo(i);
    const agendamento=d?(i.proxima?.tipo??'Retorno')+' · '+(d===hoje?'Hoje':dia(d))+(d<hoje?' · atrasada':''):'';
    if(i.naoContatar)return ['Não contatar',selo(i)&&ROTULO_SINAL_AGUARDANDO,agendamento].filter(Boolean).join(' · ');
    if(selo(i))return ROTULO_SINAL_AGUARDANDO;
    const visita=passoDaVisita(i);
    if(visita)return visita;
    if(i.motivo==='Mensagem aguardando resposta')return 'Responder no WhatsApp';
    if(agendamento)return agendamento;
    if(i.etapa==='Sinal')return 'Acompanhar sinal';
    if(i.etapa==='Contrato')return 'Conferir assinatura';
    if(i.motivo==='Proposta aguardando cliente')return 'Retomar proposta';
    if(i.sugerirPerda&&(!i.ultima||Date.parse(hoje)-Date.parse(i.ultima)>=14*86400000))return 'Revisar contato';
    return i.status==='NOVO'?'Primeiro atendimento':'Sem próxima ação';
  }
  function linha(i:Oportunidade,card=false){
    const marcado=selecionados.includes(i),financeiro=i.verificacaoVenda?.financeiro,visita=visitaDe(i);
    return <article key={i.tipo+i.id} id={i.id} className={card?styles.mini:styles.linha}>
      <div className={styles.pessoa}>
        {!card&&triagem&&!historico&&ativo(i)&&<input type="checkbox" aria-label={'Selecionar '+i.nome} checked={marcado} disabled={!pronta} onChange={()=>setSelecao(marcado?selecao.filter(a=>a.id!==i.id):[...selecionados.map(refContato),refContato(i)])}/>}
        <div><button className={styles.nome} onClick={()=>abrir(i)}>{i.nome}</button>
        <small>{i.dataEvento?'Festa em '+dia(i.dataEvento):'Data a combinar'}{i.origemWalle?' · nome não verificado':''}</small>{visita&&linhaDaVisita(visita)}</div>
      </div>
      {!card&&<div>{i.etapa}<small>{origem(i)}</small></div>}
      <div className={!historico&&ordem(i)<3?styles.alerta:styles.passo}>{proximo(i)}<small>{aba==='Fechadas'?dataConfirmacao(i):historico?dia(i.alteradaEm?.slice(0,10)??''):nomeResponsavel(i)}</small>{aba==='Fechadas'&&financeiro&&<small>{estadosFinanceiros[financeiro]}</small>}</div>
      {(!card||i.valor!==null)&&<div>{i.valor!==null?moeda(i.valor):'—'}</div>}
      <div className={styles.botoes}>
        {i.tipo==='FECHAMENTO'&&aba!=='Perdidas'&&<button className={styles.secundario} disabled={!pronta} onClick={()=>setConferencia(i.id)}>Conferir fechamento</button>}
        {!historico&&i.origemWalle&&i.conversaId&&<Link href={i.href} aria-label={'Ver conversa de '+i.nome}>Conversa</Link>}
        {!historico&&podeEditar&&i.proxima&&i.proxima.data<=hoje&&<button disabled={!pronta} aria-label={'Concluir tarefa de '+i.nome} onClick={()=>acao(i,'concluir')}>Feito</button>}
        {!historico&&triagem&&ativo(i)&&<button disabled={!pronta} className={styles.secundario} onClick={()=>solicitar('arquivar',[i])}>Arquivar</button>}
        {aba==='Arquivadas'&&triagem&&<button disabled={!pronta} onClick={()=>solicitar('restaurar',[i])}>Restaurar</button>}
        <button className={styles.secundario} aria-label={'Detalhes de '+i.nome} onClick={()=>abrir(i)}>{historico||!podeEditar?'Detalhes':'Ações'}</button>
      </div>
    </article>;
  }
  return <main className={styles.pagina}>
    <header className={styles.cabecalho}><div><p className={styles.marca}>iA.Fest · Comercial</p><h1>Oportunidades</h1></div>
    <div className={styles.botoes}><button className={styles.secundario} onClick={recarregar}>Atualizar</button>
    {podeEditar&&<button disabled={!pronta} onClick={()=>setNovo(true)}>Novo contato</button>}</div></header>
    <nav aria-label="Visões comerciais" className={styles.abas}>{abas.map(a=>{
      const n=historico||!dados||dadosDe!==url?null:a==='Entrada'?entrada.length:a==='Fila de hoje'?fila.length:a==='Todas'?filtrados.length:a==='Funil'?comuns.length-entrada.length:null;
      return <button key={a} aria-pressed={a===aba} disabled={gravando} onClick={()=>trocar(a)}>{a}{n!==null&&<span>{n}</span>}</button>;
    })}</nav>
    <div className={styles.filtros}>
      {!historico&&<label>Buscar<input placeholder={podeEditar?'Nome ou telefone':'Nome'} type="search" value={busca} onChange={e=>{setBusca(e.target.value);limparSelecao();}}/></label>}
      <label>Responsável<select value={responsavel} onChange={e=>{setResponsavel(e.target.value);limparSelecao();}}><option value="">Todos</option>{dados?.responsaveis.map(r=><option key={r.id} value={r.id}>{r.nome}</option>)}</select></label>
      {!historico&&<>
        <label>Festa em<input type="date" value={data} onChange={e=>{setData(e.target.value);limparSelecao();}}/></label>
        <label>Origem ou campanha<select value={canal} onChange={e=>{setCanal(e.target.value);limparSelecao();}}><option value="">Todas</option>{Array.from(new Set([...itens.map(origem),canal])).filter(Boolean).sort().map(o=><option key={o}>{o}</option>)}</select></label>
        <label>Pendência<select value={pendencia} onChange={e=>{setPendencia(e.target.value);limparSelecao();}}><option value="">Todas</option><option value="vencido">Atrasadas</option><option value="mensagem">Sem resposta</option><option value="sem">Sem ação</option><option value="livre">Sem responsável</option></select></label>
        {aba==='Todas'&&<label>Etapa<select value={etapa} onChange={e=>{setEtapa(e.target.value);limparSelecao();}}><option value="">Todas</option>{['Novo contato',...etapas].map(e=><option key={e}>{e}</option>)}</select></label>}
      </>}
      {(busca||canal||etapa||data||pendencia||responsavel)&&<button className={styles.secundario} onClick={()=>{trocar(aba);limparFiltros();setResponsavel('');}}>Limpar filtros</button>}
    </div>
    <EstadoCarga carregando={carregando&&!pronta} falha={falha} aoTentar={recarregar}/>
    {erro&&<p role="alert">{erro}</p>}
    {aviso&&<div role="status" className={styles.aviso}>
      {typeof aviso==='string'?aviso:<>
        <span>Contato registrado na etapa Em atendimento.</span>
        <button className={styles.secundario} disabled={!pronta||carregando} onClick={()=>verRegistrado(aviso)}>Ver contato</button>
      </>}
      {!!desfazer.length&&triagem&&<button className={styles.secundario} disabled={!pronta} onClick={()=>void executar('restaurar',desfazer)}>Desfazer</button>}
      <button className={styles.secundario} aria-label="Dispensar aviso" onClick={()=>setAviso('')}>×</button>
    </div>}
    {dados&&!falha&&dadosDe===url&&<>
      {aba==='Funil'?<div className={styles.funil}>{etapas.map(e=>{
        const grupo=filtrados.filter(i=>i.etapa===e),valores=grupo.filter(i=>i.valor!==null);
        return <section key={e} className={styles.coluna} aria-label={e}><header><h2>{e}<span>{grupo.length}</span></h2>
          <p>{valores.length?moeda(valores.reduce((v,i)=>v+Number(i.valor),0).toFixed(2))+(valores.length<grupo.length?' + a definir':''):grupo.length?'Valor a definir':'Sem oportunidades'}</p></header>
          {grupo.slice(0,5).map(i=>linha(i,true))}
          {grupo.length>5&&<button className={styles.secundario} onClick={()=>{setAba('Todas');limparSelecao();setEtapa(e);}}>Ver todas ({grupo.length})</button>}
        </section>;
      })}</div>:<>
      {triagem&&!historico&&elegiveis.length>0&&<div className={styles.lote}>
        <label><input type="checkbox" checked={selecionados.length===elegiveis.length} disabled={!pronta} onChange={e=>setSelecao(e.target.checked?elegiveis.map(refContato):[])}/>Selecionar contatos desta página ({elegiveis.length})</label>
        {!!selecionados.length&&<button onClick={()=>solicitar('arquivar',selecionados,undefined,true)} disabled={!pronta}>Arquivar selecionados ({selecionados.length})</button>}
      </div>}
      <section aria-label={aba} className={styles.lista}>
        {!visiveis.length?<p className={styles.vazio}>{aba==='Fila de hoje'?'Nenhuma pendência para hoje.':'Nenhum resultado nesta visão.'}</p>:<>
          <div aria-hidden className={styles.rotulos}><span>Contato e festa</span><span>Etapa e origem</span><span>{historico?'Registro':'Próximo passo'}</span><span>Valor</span><span>Ações</span></div>
          {visiveis.map(i=>linha(i))}
        </>}
      </section>
      {(historico?pagina>0||dados.mais:totalPaginas>1)&&<div className={styles.paginacao}>
        <button className={styles.secundario} disabled={!indice||!pronta} onClick={()=>{setPagina(indice-1);setSelecao([]);}}>Anterior</button>
        <span>Página {indice+1}{!historico&&' de '+totalPaginas}</span>
        <button className={styles.secundario} disabled={!pronta||(historico?!dados.mais:indice+1>=totalPaginas)} onClick={()=>{setPagina(indice+1);setSelecao([]);}}>Próxima</button>
      </div>}
      </>}
      <footer className={styles.contadores}>
        <strong>{dados.contadores.fechadas} fechadas no mês</strong>
        {fechadasAnteriores>0&&<span>{fechadasAnteriores} {fechadasAnteriores===1?'festa anterior confirmada neste mês':'festas anteriores confirmadas neste mês'}</span>}
        <Link href="/admin/marketing#funil">{dados.contadores.perdidas} perdidas no mês · Ver motivos</Link>
        {dados.contadores.fechadasSemData>0&&<small>{dados.contadores.fechadasSemData} sem data de confirmação, fora do contador mensal.</small>}
      </footer>
      {atual&&<Modal lateral titulo={atual.nome} fechar={()=>setDetalhe(null)}>
        <p>{atual.etapa} · {origem(atual)}{atual.origemWalle?' · nome não verificado':''}</p>
        <p>{atual.dataEvento?'Festa em '+dia(atual.dataEvento):'Data a combinar'}{(aba!=='Fechadas'||atual.valor!==null)&&' · '+moeda(atual.valor)}</p>
        <p>{nomeResponsavel(atual)} · {proximo(atual)}{aba==='Fechadas'?' · '+dataConfirmacao(atual):''}</p>
        {atual.ultima&&<p>Última atividade em {new Date(atual.ultima).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'})}</p>}
        {!historico&&atual.proxima&&<p>Ação agendada · {atual.proxima.tipo} em {dia(atual.proxima.data)}</p>}
        {atual.dataPromessa&&<p>Retorno combinado no WhatsApp · {dia(atual.dataPromessa)}</p>}
        {!historico&&atual.proxima?.observacao&&<p>{atual.proxima.observacao}</p>}
        {visitaDe(atual)&&<p>{linhaDaVisita(visitaDe(atual)!)}<Link href="/admin/visitas">Ver visitas ao buffet</Link></p>}
        <Link href={atual.href}>{atual.tipo!=='CONTATO'?'Abrir negociação':atual.conversaId?'Ver conversa':atual.clienteId?'Ver cliente':'Ver contatos'}</Link>
        {podeEditar&&!historico&&<div className={styles.opcoes}>
          {triagem&&atual.status==='NOVO'&&<button disabled={!pronta} onClick={()=>solicitar('atender',[atual])}>Iniciar atendimento</button>}
          {atual.proxima&&<button disabled={!pronta} onClick={()=>acao(atual,'concluir')}>Concluir tarefa</button>}
          <button disabled={!pronta} onClick={()=>acao(atual)}>{atual.proxima?'Remarcar ou adiar':'Definir próxima ação'}</button>
          {permitePerda(atual,dados)&&<button className={styles.secundario} disabled={!pronta} onClick={()=>acao(atual,'perder')}>Registrar perda</button>}
          {triagem&&ativo(atual)&&<button className={styles.secundario} disabled={!pronta} onClick={()=>solicitar('arquivar',[atual])}>Arquivar</button>}
          {triagem&&atual.status==='NOVO'&&<>
            <button className={styles.secundario} disabled={!pronta} onClick={()=>solicitar('spam',[atual])}>Marcar como spam</button>
            {originais.length>0&&<>
            <label>Possível duplicidade<select value={original} onChange={e=>setOriginal(e.target.value)}><option value="">Escolha o original</option>
              {originais.map(i=><option value={i.id} key={i.id}>{i.nome} · {i.dataEvento?dia(i.dataEvento):'Sem data'}</option>)}</select></label>
            <button className={styles.secundario} disabled={!pronta||!originais.some(i=>i.id===original)} onClick={()=>solicitar('duplicado',[atual],original)}>Marcar como duplicado</button></>}
          </>}
        </div>}
      </Modal>}
    </>}
    {emConferencia&&dadosDe===url&&!falha&&<ConferenciaFechamento key={emConferencia.id} item={emConferencia}
      podeConcluir={pronta&&!!dados?.podeConferirVenda&&!historico} fechar={()=>setConferencia(null)}
      salvo={()=>{trocar('Fechadas');setErro('');setDesfazer([]);setAviso('Venda confirmada.');recarregar();}}/>}
    {confirmacao&&<Modal titulo={confirmacao.op==='spam'?'Marcar como spam?':confirmacao.op==='duplicado'?'Registrar duplicidade?':'Arquivar '+confirmacao.refs.length+' contato(s)?'} fechar={()=>setConfirmacao(null)}>
      <p>O histórico será preservado. Os contatos sairão da fila e os lembretes comerciais ficarão suspensos até a restauração.</p>
      {confirmacao.refs.some(r=>r.esperada||r.promessa||itens.find(i=>i.id===r.id)?.retorno)&&<p>Há retorno agendado. Para manter o compromisso, volte e escolha remarcar.</p>}
      <div className={styles.botoes}><button className={styles.secundario} onClick={()=>setConfirmacao(null)}>Voltar</button><button disabled={!pronta||carregando} onClick={confirmar}>Confirmar</button></div>
    </Modal>}
    {podeEditar&&janela&&dados&&<JanelaAcao key={janela.item.id} item={janela.item} modo={janela.modo} dados={dados} fechar={()=>setJanela(null)} salvo={()=>{if(janela.modo==='concluir')setAviso('Tarefa concluída.');setJanela(null);recarregar();}}/>}
    {podeEditar&&novo&&<NovoContato origens={dados?.origens} campanhas={dados?.campanhas} fechar={()=>setNovo(false)} salvo={aposRegistro}/>}
  </main>;
}
function Modal({titulo,fechar,children,busy=false,lateral=false}:{lateral?:boolean;titulo:string;fechar:()=>void;children:ReactNode;busy?:boolean}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{ref.current?.showModal();},[]);
  return <dialog ref={ref} className={lateral?styles.modal+' '+styles.lateral:styles.modal} aria-label={titulo} onCancel={e=>{e.preventDefault();if(!busy)fechar();}}><header><h2>{titulo}</h2><button type="button" aria-label="Fechar" disabled={busy} className={styles.secundario} onClick={fechar}>×</button></header>{children}</dialog>;
}
export function ConferenciaFechamento({item,podeConcluir,fechar,salvo}:{item:Oportunidade;podeConcluir:boolean;fechar:()=>void;salvo:()=>void}) {
  const [erro,setErro]=useState(''),[busy,setBusy]=useState(false);
  const [confirmarDataPassada,setConfirmarDataPassada]=useState(false);
  const enviando=useRef(false);
  const url='/api/admin/oportunidades/'+encodeURIComponent(item.id)+'/conferir';
  const dataPassada=item.verificacaoVenda?.estado==='REVISAO_HUMANA';
  const detalhe=useMarketing<Venda>(dataPassada?url:null);
  const detalhePronto=dataPassada&&detalhe.dadosDe===url&&!detalhe.carregando&&!detalhe.falha&&!!detalhe.dados;
  const venda=detalhePronto?detalhe.dados:item.verificacaoVenda;
  const acao=venda?.acao;
  const saldoEmAberto=detalhePronto&&venda?.estado==='REVISAO_HUMANA'
    &&(venda.financeiro==='PENDENTE'||venda.financeiro==='PARCIAL'||venda.financeiro==='ESTORNADO');
  const elegivel=podeConcluir&&acao?.tipo==='CONFERIR_VENDA'
    &&(dataPassada?detalhePronto&&venda?.estado==='REVISAO_HUMANA'&&venda.financeiro==='QUITADO':venda?.estado==='A_CONFERIR');
  async function concluir(){
    if(!elegivel||(dataPassada&&!confirmarDataPassada)||enviando.current)return;
    enviando.current=true;setBusy(true);setErro('');
    try{
      await enviarMarketing(url,dataPassada?{confirmarDataPassada:true}:{});
      salvo();
    }catch(e){
      setErro(e instanceof Error?e.message:'Não foi possível conferir o fechamento.');
      if(dataPassada){setConfirmarDataPassada(false);detalhe.recarregar();}
    }
    finally{enviando.current=false;setBusy(false);}
  }
  return <Modal titulo="Conferir fechamento" lateral fechar={fechar} busy={busy}>
    <p>{item.nome}</p>
    {venda?<dl className={styles.conferencia}>
      {venda.estado&&<div><dt>Situação comercial</dt><dd>{estadosVenda[venda.estado]}</dd></div>}
      <div><dt>Contrato</dt><dd>{assinaturas[venda.assinaturas]}</dd></div>
      <div><dt>Reserva</dt><dd>{reservas[venda.reserva]}</dd></div>
      {venda.sinal&&<div><dt>Sinal para a reserva</dt><dd>{sinaisVenda[venda.sinal]}</dd></div>}
      {venda.financeiro&&<div><dt>Financeiro</dt><dd>{estadosFinanceiros[venda.financeiro]}</dd></div>}
      {item.status==='CONFIRMADO'&&<div><dt>Data da confirmação</dt><dd>{dataConfirmacao(item)}</dd></div>}
    </dl>:<p>Os dados para conferir o fechamento ainda estão indisponíveis.</p>}
    {dataPassada&&<EstadoCarga carregando={detalhe.carregando} falha={detalhe.falha} aoTentar={detalhe.recarregar}/>}
    {elegivel&&<p className={styles.sugestao}>Se houver conflito de agenda, a conferência registrará o conflito definitivo na reserva.</p>}
    {venda?.estado==='REVISAO_HUMANA'&&!elegivel&&<p>{saldoEmAberto
      ?'Quite o saldo no Financeiro para confirmar uma festa com data passada.'
      :'A confirmação de uma festa com data passada exige quitação integral e as duas assinaturas do contrato.'}</p>}
    {elegivel&&dataPassada&&<>
      <p>A data da festa já passou. A confirmação comercial será registrada hoje, sem marcar a festa como realizada. Ela será contada separadamente em Festas anteriores confirmadas neste mês.</p>
      <label className={styles.opcaoCheckbox}><input type="checkbox" checked={confirmarDataPassada} disabled={busy}
        onChange={e=>setConfirmarDataPassada(e.target.checked)}/>Confirmo o fechamento comercial desta negociação.</label>
    </>}
    <div className={styles.opcoes}>
      {acao&&acao.tipo!=='CONFERIR_VENDA'&&<Link href={acao.href}>{saldoEmAberto&&acao.tipo==='ABRIR_PAGAMENTOS'?'Abrir pagamentos para receber':acoesVenda[acao.tipo]}</Link>}
      {saldoEmAberto&&acao?.tipo!=='ABRIR_PAGAMENTOS'&&<Link href="/admin/financeiro/contas-receber">Abrir Contas a receber</Link>}
      {elegivel&&<button type="button" disabled={busy||(dataPassada&&!confirmarDataPassada)} onClick={concluir}>{busy?'Conferindo…':'Conferir e concluir'}</button>}
    </div>
    {erro&&<p role="alert" className={styles.alerta}>{erro}</p>}
  </Modal>;
}
export function JanelaAcao({item,modo,dados,fechar,salvo}:{item:Oportunidade;modo:ModoTarefa;dados:Dados;fechar:()=>void;salvo:()=>void}) {
  const concluir=modo==='concluir',perder=modo==='perder';
  const [agendar,setAgendar]=useState(false);
  const [tipo,setTipo]=useState<string>(item.proxima?.tipo??TIPOS_ACAO[0]);
  const [data,setData]=useState(concluir?dados.hoje:(item.proxima?.data??dados.hoje));
  const [observacao,setObservacao]=useState(modo==='agendar'?(item.proxima?.observacao??''):'');
  const [responsavelId,setResponsavelId]=useState(item.responsavelId??dados.usuarioId);
  const [motivo,setMotivo]=useState('');
  const [erro,setErro]=useState(''),[busy,setBusy]=useState(false);
  const enviando=useRef(false);
  const exibirRetorno=modo==='agendar'||(concluir&&agendar);
  async function salvar(e:React.FormEvent){
    e.preventDefault();
    const esperada=item.proxima?.id??null;
    if(enviando.current||(concluir&&!esperada)||(perder&&!permitePerda(item,dados)))return;
    enviando.current=true;setBusy(true);setErro('');
    try{
      await enviarMarketing('/api/admin/oportunidades',{
        acao:modo,alvo:{tipo:item.tipo,id:item.id},esperada,
        ...(perder?{perda:{motivo,observacao}}:exibirRetorno?{proxima:{tipo,data,observacao,responsavelId}}:{}),
      });
      salvo();
    }catch(e){setErro(e instanceof Error?e.message:'Não foi possível salvar.');}
    finally{enviando.current=false;setBusy(false);}
  }
  return <Modal titulo={perder?'Registrar perda':concluir?'Concluir tarefa':'Próximo passo'} fechar={fechar} busy={busy}><p>{item.nome}</p>
    <form onSubmit={salvar}>
      {concluir&&<label className={styles.opcaoCheckbox}><input type="checkbox" checked={agendar} disabled={busy} onChange={e=>setAgendar(e.target.checked)}/>Agendar retorno</label>}
      {perder&&<><MotivoPerda nome="motivo-perda-funil" valor={motivo} aoMudar={setMotivo} desativado={busy}/><p>{item.tipo==='CONTATO'?'Esta perda entrará no relatório comercial.':'Confirmar cancela a negociação, pode cancelar um contrato em preparação e liberar a reserva.'}</p></>}
      {exibirRetorno&&<>
        <label>Ação<select value={tipo} disabled={busy} onChange={e=>setTipo(e.target.value)}>{TIPOS_ACAO.map(t=><option key={t}>{t}</option>)}</select></label>
        <label>Data<input type="date" required value={data} disabled={busy} onChange={e=>setData(e.target.value)}/></label>
        <label>Responsável<select required value={responsavelId} disabled={busy} onChange={e=>setResponsavelId(e.target.value)}><option value="">Selecione</option>{dados.responsaveis.map(r=><option key={r.id} value={r.id}>{r.nome}</option>)}</select></label>
      </>}
      {(perder||exibirRetorno)&&<label>{perder&&motivo==='Outro'?'Explique o motivo':'Observação (opcional)'}<textarea required={perder&&motivo==='Outro'} maxLength={1000} value={observacao} disabled={busy} onChange={e=>setObservacao(e.target.value)}/></label>}
      {erro&&<p role="alert" className={styles.alerta}>{erro}</p>}
      <button disabled={busy||(concluir&&!item.proxima)||(perder&&motivo==='Outro'&&!observacao.trim())}>{busy?'Salvando…':perder?'Confirmar perda':concluir?agendar?'Concluir e agendar':'Concluir tarefa':'Salvar próxima ação'}</button>
    </form></Modal>;
}
export function NovoContato({fechar,salvo,origens,campanhas}:{fechar:()=>void;salvo:(contato:ContatoRegistrado)=>void;origens?:OpcaoOrigem[];campanhas?:Array<{id:string;nome:string}>}) {
  const [nome,setNome]=useState(''),[telefone,setTelefone]=useState(''),[mensagem,setMensagem]=useState(''),[busy,setBusy]=useState(false),[erro,setErro]=useState('');
  const [canal,setCanal]=useState('TELEFONE'),[origemCodigo,setOrigemCodigo]=useState(''),[campanhaId,setCampanhaId]=useState('');
  const chave=useRef<string>('');
  // Sem a lista de origens (leitor ou resposta antiga), o corpo é o de sempre: a origem fica desconhecida.
  async function salvar(e:React.FormEvent){e.preventDefault();setBusy(true);setErro('');if(!chave.current)chave.current=crypto.randomUUID();try{
    const {id}=await enviarMarketing<{id:string}>('/api/admin/oportunidades',{acao:'registrar',nome,telefone:telefone.replace(/\D/g,''),canal,mensagem,chave:chave.current,...(origens&&origemCodigo?{origemCodigo}:{}),...(origens&&campanhaId?{campanhaId}:{})});
    salvo({id,nome:nome.trim()});
  }catch(e){setErro(e instanceof Error?e.message:'Não foi possível registrar.');}finally{setBusy(false);}}
  return <Modal titulo="Novo contato" fechar={fechar} busy={busy}><form onSubmit={salvar}><label>Nome<input autoFocus required minLength={2} maxLength={120} value={nome} disabled={busy} onChange={e=>setNome(e.target.value)}/></label><label>Telefone com DDD<input required type="tel" maxLength={25} value={telefone} disabled={busy} onChange={e=>setTelefone(e.target.value)}/></label>
    <label>Chegou por<select value={canal} disabled={busy} onChange={e=>setCanal(e.target.value)}>{CANAIS_REGISTRO.map(([v,r])=><option key={v} value={v}>{r}</option>)}</select></label>
    {origens&&<label>Como conheceu<select value={origemCodigo} disabled={busy} onChange={e=>setOrigemCodigo(e.target.value)}><option value="">Não sei / não perguntado</option>{origens.filter(o=>o.ativa).map(o=><option key={o.codigo} value={o.codigo}>{o.rotulo}</option>)}</select></label>}
    {origens&&!!campanhas?.length&&<label>Campanha (opcional)<select value={campanhaId} disabled={busy} onChange={e=>setCampanhaId(e.target.value)}><option value="">Nenhuma</option>{campanhas.map(c=><option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>}
    <label>Observação (opcional)<textarea maxLength={1000} value={mensagem} disabled={busy} onChange={e=>setMensagem(e.target.value)}/></label>{erro&&<p role="alert" className={styles.alerta}>{erro}</p>}<button disabled={busy}>{busy?'Registrando…':'Registrar contato'}</button></form></Modal>;
}
