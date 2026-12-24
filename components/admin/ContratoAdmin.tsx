'use client';
import { dialogo } from '@/components/JanelaConfirmacao';
import { textoPercentualDaForma } from '@/lib/comercial/condicao-pagamento';
import { analisarRevisao } from '@/lib/contratos/services/alteracoes';
import { MOTIVOS_PERDA } from '@/lib/oportunidades/modelo';
import { TEXTO_ASSINADO_EM_PAPEL, dataCivilBr, versaoConferenciaImportada } from '@/lib/contratos/assinatura-papel';
import { fonteDoDocumentoContrato, MENSAGEM_SEM_MODELO_EMPRESA, type BaseDocumentoContrato } from '../../lib/contratos/documento/fonte';
import { classePrimaria } from './AdminPrimaryButton';
import { useCallback, useEffect, useLayoutEffect, useState, useRef } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { ContratoSnapshotV1 } from '@/lib/contratos/repositories/models';
import { adminFetch, reautenticarSessao } from '@/lib/http/admin-fetch';
import { hrefRevisarPropostaDoErro } from '@/lib/fechamentos/propostas/revisar-proposta';
import { enderecoFinal } from '@/lib/enderecos/cliente';
import { guardarBuscaNaAba, lerBuscaDaAba } from '@/lib/http/busca-na-aba';
import { formatarFormaPagamento, formatarMoeda, formatarCondicaoPix } from '@/lib/contratos/documento/formatters';
import styles from './contratos-ux.module.css';
import { HorarioDoContrato } from './HorarioDoContrato';
import type { SituacaoHorario } from '@/lib/contratos/reservas/situacao';
import Link from 'next/link';
import { retornoFestaSeguro } from '@/lib/festas/apresentacao';
import EdicaoFesta from './EdicaoFesta';
import CancelarContratoFesta from './CancelarContratoFesta';
import { ContextoKidmais } from './inteligencia/PerguntarKidmais';
import CriarPlanoFinanceiro from './CriarPlanoFinanceiro';
import PagamentosResumo from './PagamentosResumo';
import AvisoPixContrato from './AvisoPixContrato';
import { contextoCriacao } from './criacao-financeira';
import ListaContratos from './ListaContratos';
import { FalhaContrato, MENSAGEM_LINK_INVALIDO, criarSequenciador, listaDaUrl, mensagemFalhaContrato, pedidoDaUrl, urlDaLista, urlDaSelecao, urlSemCliente, urlSemBuscaAntiga, urlComVersao, urlSemVersao, pdfAutoDaUrl, urlSemPdfAuto } from './contrato-url';
import { AVISO_CONFIRMANDO_DESCARTE, AVISO_DESCARTE_DESFEITO, AVISO_DESCARTE_PENDENTE, AVISO_DESTINO_INDISPONIVEL, CODIGOS_ATUALIZAR_TELA, CONFIRMAR_RETOMADA, ESPERA_DESCARTE_MS, ETAPAS, FALHA_ATUALIZAR_TELA, FALHA_CONFIRMAR_DESCARTE, ORIENTACAO_BASE_MUDOU, PASSO_BASE_MUDOU, RESERVA_SEM_VERSAO, avisoDataPassada, chaveRecusaBase, contagemDescarte, DESCARTE_SEM_ATUALIZAR, festaPassada, limiteDescarte, linkSaiDaTela, segundosAteLimite, semVersaoSemFluxoNaTela, chaveConferencia, dataPorExtenso, esperadoDaEdicao, esperadoSemVersao, etapaAtual, faixaHorario, predicados, proximoPasso, referenciasDaTela, rotuloVersao, seloDaTela, saidaPagamentos, semVersaoParaAssinar, situacaoReserva, textosDescarte, tituloFesta, tituloSemVersao, deveGerarPdfAuto, revisaoParaPdf, ASSINAR_E_LIBERAR, SO_ASSINAR, confirmacaoAssinarELiberar, faltaAssinaturaDe, ENVIO_NAO_CONFIRMADO, PREPARANDO_PDF, TELA_DESATUALIZADA, ATUALIZAR_TELA, salvoSemPdfNemTela, mensagemPdfFalhou, PDF_SEM_RESPOSTA, PDF_SEM_RESPOSTA_TELA, TELA_NAO_ATUALIZADA } from './contrato-tela';
import { hojeSaoPaulo } from '@/lib/marketing/utm';
import { ORIENTACAO_SEM_FLUXO, ORIENTACAO_SEM_ORIGEM, PASSO_RETOMAR, ROTULO_SEM_VERSAO, origemDaRetomada, referenciaVigente } from '@/lib/contratos/versao-referencia';
import { SELO } from '@/lib/contratos/situacao-contrato';
import { chaveDaAssinatura, type ChaveAssinatura } from '@/lib/contratos/assinatura-repeticao';
import ContratoImportado from './ContratoImportado';
import RegistrarPapelCliente, { LinhaPapelCliente, type RegistroPapelPainel } from './RegistrarPapelCliente';
import OrigemHistoricaContrato from './OrigemHistoricaContrato';
import IntegracaoContrato from './importacao/IntegracaoContrato';
import type { OrigemHistoricaContrato as OrigemHistorica } from '@/lib/contratos/importados';
type Versao = {
    id: string;
    numero_versao: number;
    motivo_nova_versao: string | null;
    criado_em: string;
    gerado_por_usuario_id: string | null;
    status: string;
    estado_edicao: string | null;
    revisao: number;
    origem_versao_id: string | null;
    alteracoes: {campos?:Array<{campo:string;antes:unknown;depois:unknown}>}|null;
    documento_revisado_id: string | null;
    snapshot: ContratoSnapshotV1;
    dados_fonte: {
        observacoesDocumentais?: string;
    } | null;
};
type Doc = {
    id: string;
    contrato_versao_id: string;
    categoria: string;
    revisao: number;
    criado_em: string;
};
type Painel = {
    festaId?: string | null;
    /** Contrato integrado de importação histórica (061): conferência em papel, original e correções. */
    origemHistorica?: OrigemHistorica | null;
    /** Leituras da tela simplificada: salão (093/094) e estado derivado da festa. */
    tela?: { salao: string | null; salaoAlteracao: string | null; estadoFesta: string | null; salaoContrato?: string | null;
      estadoVersao?: { estado: 'atual' | 'desatualizada' | 'troca_em_andamento'; motivo?: 'salao' | 'data' } | null;
      /** F4b (21.5): horário reservado da contratação em preparação ou liberada. Null quando não se aplica. */
      horario?: SituacaoHorario | null;
      /** O que decide a fonte do PDF (plano UX achados Frente C): aplicado ao pacote do ALVO de ação. Ausente = sem aviso. */
      baseDocumento?: BaseDocumentoContrato };
    revisoesOperacionais:Array<{id:string;contrato_versao_id:string;estado:string;hold_destino_adquirido_em:string|null;status_fechamento:string;ocupa_vigente:boolean;data_evento:string;data_vigente:string;horario_inicio:string;horario_fim:string;slot_alterado:boolean}>;
    financeiro:Array<{id:string;contrato_versao_id:string;valor_total_contratado:string;status:string}>;
    pendencias:Array<{id:string;motivo:string;versao_nova_id:string}>;
    /** 124: assinatura do cliente em papel. Detalhes e `podeRegistrar` só para a Gestão; sem os bytes. */
    assinaturaPapel?: { podeRegistrar: boolean; registros: RegistroPapelPainel[] };
    contrato: {
        fechamento_id: string;
        versao_atual: number;
        id: string;
        status: string;
    };
    fluxo: {
        versao_vigente_id: string | null;
        versao_em_preparacao_id: string | null;
    } | null;
    versoes: Versao[];
    documentos: Doc[];
    assinaturas: Array<{
        id: string;
        contrato_versao_id: string;
        parte: string;
        documento_id: string;
        comprovante_documento_id: string;
        assinado_em: string;
        identidade_snapshot: {
            nome: string;
        };
    }>;
};
const EDICAO_ABERTA = ['EM_ELABORACAO', 'ASSINADA_KIDMAIS', 'AGUARDANDO_CLIENTE'];
const instante = (iso: string) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
const tituloDocumento = (categoria: string) => categoria === 'CONTRATO' ? 'Contrato' : categoria === 'CONTRATO_ASSINADO' ? 'Contrato com assinaturas' : categoria === 'COMPROVANTE_ASSINATURA' ? 'Comprovante de assinatura' : categoria.replaceAll('_', ' ').toLowerCase();
/**
 * Aviso da fonte do PDF (plano UX achados Frente C, rev. 3): a MESMA função do gerar_pdf, aplicada ao pacote congelado do
 * alvo de ação. Sem a base (servidor antigo) não afirma nada. Modelo da empresa e modelo oficial da Kidmais: sem aviso.
 */
function avisoFonteDocumento(base: BaseDocumentoContrato | undefined, pacote: { codigo: string; nome: string }) {
  if (!base) return null;
  const fonte = fonteDoDocumentoContrato({ ...base, pacoteCodigo: pacote.codigo, pacoteNome: pacote.nome });
  if (fonte === 'SEM_MODELO_EMPRESA')
    return <p className={styles.notice} data-fonte-documento={fonte}>{MENSAGEM_SEM_MODELO_EMPRESA} <Link href="/admin/configuracoes/documentos">Abrir Documentos</Link></p>;
  if (fonte === 'SEM_TEMPLATE_OFICIAL')
    return <p className={styles.notice} data-fonte-documento={fonte}>Este pacote ainda não possui modelo oficial de contrato cadastrado. A preparação pode ser salva; geração do PDF e assinatura dependem da aprovação do modelo correspondente.</p>;
  return null;
}

const TELA_BUSCA = 'contratos';

function resumoRevisao(v: Versao) {
    return [
        `Cliente: ${v.snapshot.contratante.nomeCompleto}`,
        `Data: ${dataPorExtenso(v.snapshot.evento.data)}`,
        `Pacote: ${v.snapshot.evento.pacote.nome}`,
        `Valor final: ${formatarMoeda(v.snapshot.comercial.valorFinalContrato)}`,
        `Versão ${v.numero_versao} · Revisão ${v.revisao}`,
    ].join("\n");
}

export default function ContratoAdmin() {
    const [editando,setEditando]=useState(false);
    const [retorno,setRetorno]=useState<string|null>(null),[destino,setDestino]=useState(''),[financeiroPronto,setFinanceiroPronto]=useState('');
    // Termo da busca da lista: nunca na URL nem no histórico (ver contrato-url.ts). Fica em memória e, para voltar no F5 e no
    // Voltar depois de sair da tela, também na aba, preso à sessão e à empresa e com prazo (lib/http/busca-na-aba.ts). Esta tela
    // só monta depois de o painel confirmar a sessão, então o contexto já existe na leitura. Cada retorno à lista em uso relê
    // a aba (abaixo): a memória sozinha não restaura, então o prazo e a trava da saída valem também nesta instância. O filtro vai à URL pela API nativa
    // de histórico, integrada ao roteador: muda na hora, sem pedido ao servidor, e o item "Contratos" do menu sempre encontra
    // a URL já atualizada, mesmo logo depois da primeira busca.
    const [buscaLista,setBuscaLista]=useState(()=>lerBuscaDaAba(TELA_BUSCA));
    const posicionado=useRef('');
    // P2-C do Astra r3: operação em curso por contrato (a de A não bloqueia nem libera os botões de B).
    const operacaoEmCurso=useRef(new Set<string>());
    const pedidoRevisao=useRef<{intencao:string;chave:string}|null>(null);
    const pedidoRetomada=useRef<{intencao:string;chave:string}|null>(null);
    // F1b (D6): descarte confirmado e ainda não enviado. O relógio vive na ref; o estado só alimenta o aviso e a contagem.
    // Sair da visita (troca de contrato, lista, desmontagem) ou `pagehide` cancela sem pedido; só o fim da espera envia.
    const descartePendente=useRef<{selecao:string;relogio:ReturnType<typeof setInterval>}|null>(null);
    const [descarte,setDescarte]=useState<{contrato:string;visita:number;fase:'ESPERA'|'ENVIANDO';restantes:number}|null>(null),[avisoDescarte,setAvisoDescarte]=useState('');
    // Voltar/avançar do navegador (popstate) nem sempre dispara hashchange: a aba segue o hash da entrada restaurada (O-3).
    useEffect(()=>{const atualizar=()=>{setDestino(window.location.hash);setRetorno(retornoFestaSeguro(new URLSearchParams(window.location.search).get('returnTo')));};atualizar();window.addEventListener('hashchange',atualizar);window.addEventListener('popstate',atualizar);return()=>{window.removeEventListener('hashchange',atualizar);window.removeEventListener('popstate',atualizar);};},[]);
    const [cid, setCid] = useState(''), [data, setData] = useState<Painel | null>(null);
    // F3a-2 (Astra r3/r5): por contrato, operação confirmada (ou sem resposta) cuja releitura falhou. `gerar` = a revisão
    // salva ainda não tem PDF. Sobrevive à troca de contrato; só uma releitura bem-sucedida daquele contrato a apaga.
    const [desatualizadas, setDesatualizadas] = useState<ReadonlyMap<string, { versaoId: string; revisao: number | null; gerar: boolean }>>(() => new Map());
    const marcarDesatualizada = (selecao: string, d: { versaoId: string; revisao: number | null; gerar: boolean }) => setDesatualizadas(m => new Map(m).set(selecao, d));
    // Falha do PDF pedido enquanto o operador estava em outro contrato: aparece quando o contrato é relido.
    // (declarado aqui porque `load`, abaixo, também usa o rascunho das observações)
    const rascunhoNota = useRef<{ chave: string; editado: boolean }>({ chave: '', editado: false });
    const avisosPdf = useRef(new Map<string, string>());
    /** Etapa 5: endereço de "Revisar proposta" da última recusa FECHAMENTO_NEGOCIADO (null nas demais). Vale só enquanto a
     *  mensagem na tela for a dessa recusa. */
    const [revisarPropostaErro, setRevisarPropostaErro] = useState<{ erro: string; href: string } | null>(null);
    const [note, setNote] = useState(''), [error, setError] = useState(''), [ocupados, setOcupados] = useState<ReadonlySet<string>>(() => new Set()), [senha, setSenha] = useState(''), [motivo, setMotivo] = useState(''), [tipo, setTipo] = useState('NOVA_VERSAO');
    const chaveAssinatura = useRef<ChaveAssinatura | null>(null);
    // P2 do Astra r4: geração da visita ao contrato. Sobe a cada troca de contrato (inclusive A → B → A); a geração em vigor
    // fica em `visitaAtual` e vira -1 quando a tela desmonta. Trocar só de versão no mesmo contrato não muda a visita.
    const [visitaTela, setVisitaTela] = useState(0), visitaAtual = useRef(0);
    // P3 do Astra r4: retomada recusada por base mudada nesta visita, presa a contrato + última versão (`contrato|versão`).
    const [recusaBase, setRecusaBase] = useState('');
    const [menuAberto, setMenuAberto] = useState(false), [alterarAberto, setAlterarAberto] = useState(false), [filtroHistorico, setFiltroHistorico] = useState<'TUDO'|'VERSOES'|'ASSINATURAS'>('TUDO');
    // Confirmação positiva da agenda (P3-2): presa a contrato + versão + revisão e a uma geração da interação. Qualquer
    // edição, ação ou troca de contrato invalida; resposta de revalidação de uma geração anterior é descartada.
    const [conferido, setConferido] = useState<{ chave: string; em: Date } | null>(null);
    const chaveAtual = useRef(''), geracaoAtual = useRef(0);
    const invalidarConferencia = () => { geracaoAtual.current++; setConferido(null); };
    // A URL é a fonte da seleção (link do Dashboard/Financeiro/festa/assistente, seletor, voltar/avançar). Ver contrato-url.ts.
    const params = useSearchParams(), pathname = usePathname(), router = useRouter();
    const pedidoUrl = pedidoDaUrl(params), lista = listaDaUrl(params), urlLimpa = urlSemBuscaAntiga(pathname, params);
    // Link antigo com `busca=`: o servidor já redireciona (proxy.ts); isto é a segunda camada, para uma URL que chegue aqui por
    // navegação no cliente. Efeito de layout e API nativa: a URL fica limpa antes dos pedidos que os efeitos da tela disparam.
    // O `replace` do roteador vem junto porque a API nativa copia o estado interno do Next, que também guardava o termo.
    useLayoutEffect(() => { if (urlLimpa) { window.history.replaceState(null, '', urlLimpa); router.replace(urlLimpa, { scroll: false }); } }, [urlLimpa, router]);
    // Tela devolvida pelo bfcache (ex.: Voltar depois do logout): a memória é de antes, com o termo da busca e os dados do contrato,
    // e a próxima leitura da sessão só viria no foco ou no intervalo. A nova carga refaz essa leitura. Vale só para esta tela:
    // nas demais telas do painel, o retorno pelo bfcache preserva rascunhos em memória e segue como antes.
    useEffect(() => { const restaurada = (e: PageTransitionEvent) => { if (e.persisted) window.location.reload(); }; window.addEventListener('pageshow', restaurada); return () => window.removeEventListener('pageshow', restaurada); }, []);
    const urlContrato = pedidoUrl.tipo === 'contrato' ? pedidoUrl.contratoId : '', urlVersao = pedidoUrl.tipo === 'contrato' ? pedidoUrl.versaoId ?? '' : '', urlInvalida = pedidoUrl.tipo === 'invalido';
    // Contrato importado (`?importacaoId=`): registro somente leitura de `ia_importacoes`, nunca carregado como contrato do Core.
    const urlImportacao = pedidoUrl.tipo === 'importado' ? pedidoUrl.importacaoId : '';
    // Retorno à lista em uso ("← Contratos", Voltar depois do menu ou de um contrato): a busca vem da aba, já com prazo,
    // contexto e trava conferidos; vencida, bloqueada ou sem armazenamento, a lista volta limpa. A transição causada pela
    // própria busca (primeira busca grava `filtro` na URL) não relê: o termo acabou de ser digitado.
    const listaComBusca = !urlContrato && !urlImportacao && lista.emUso;
    const [listaComBuscaAplicada, setListaComBuscaAplicada] = useState(listaComBusca), [usoProprio, setUsoProprio] = useState(false);
    if (listaComBuscaAplicada !== listaComBusca) {
        setListaComBuscaAplicada(listaComBusca); setUsoProprio(false);
        if (listaComBusca && !usoProprio) setBuscaLista(lerBuscaDaAba(TELA_BUSCA));
    }
    const sequencia = useRef(criarSequenciador());
    // Só a resposta do último pedido é aplicada: um contrato clicado antes não substitui o atual quando responde atrasado.
    const load = useCallback(async (id: string): Promise<boolean> => { const pedido = sequencia.current.iniciar(); let res: Response, b: { ok: boolean; data?: unknown; erro?: string };
        try { res = await adminFetch('/api/admin/contratos/painel?contratoId=' + id); b = await res.json(); }
        catch (e) { if (!sequencia.current.vigente(pedido)) return false; throw e; }
        if (!sequencia.current.vigente(pedido)) return false;
        if (!b.ok) throw new FalhaContrato(res.status, mensagemFalhaContrato(res.status, b.erro));
        const p = b.data as Painel; setData(p); setDesatualizadas(m => { if (!m.has(id)) return m; const n = new Map(m); n.delete(id); return n; }); const avisoPdf = avisosPdf.current.get(id); if (avisoPdf !== undefined) { avisosPdf.current.delete(id); setError(avisoPdf); } const { alvo, referencia } = referenciasDaTela(p), daNota = alvo ?? referencia?.versao, chaveNota = `${id}|${daNota?.id ?? ''}|${daNota?.revisao ?? ''}`;
        // F3a-2 (Astra r7): o rascunho das observações pertence ao contrato, à versão e à revisão em que foi digitado. Uma
        // releitura da MESMA referência o mantém; outra referência (revisão salva por alguém, outro contrato) traz o do servidor.
        if (!(rascunhoNota.current.editado && rascunhoNota.current.chave === chaveNota)) { setNote(daNota?.dados_fonte?.observacoesDocumentais ?? ''); rascunhoNota.current = { chave: chaveNota, editado: false }; }
        return true; }, []);
    // Novo contrato na URL ⇒ a seleção anterior sai na hora (ajuste de estado no render, sem efeito em cascata).
    // Mudar só `versaoId` (consultar/fechar consulta, voltar/avançar) mantém o detalhe já carregado: não há nova leitura.
    const chaveUrl = urlInvalida ? 'invalida' : `${urlContrato}|${urlImportacao}`;
    const [chaveAplicada, setChaveAplicada] = useState<string | null>(null);
    // A confirmação de agenda não sobrevive à navegação entre versões (sem recarregar o detalhe).
    const [versaoAplicada, setVersaoAplicada] = useState(urlVersao);
    if (versaoAplicada !== urlVersao) { setVersaoAplicada(urlVersao); setConferido(null); }
    if (chaveAplicada !== chaveUrl) {
        // P2-C do Astra r3: a senha digitada para um contrato não segue para o próximo.
        setChaveAplicada(chaveUrl); setVisitaTela(n => n + 1); setRecusaBase(''); setAvisoDescarte(''); setCid(urlContrato); setData(null); setEditando(false); setMenuAberto(false); setAlterarAberto(false); setConferido(null); setSenha(''); setError(urlInvalida ? MENSAGEM_LINK_INVALIDO : '');
    }
    const busy = !!cid && ocupados.has(cid);
    // P2 do Astra r2/r4: toda resposta de operação e todo retorno de componente filho só recarrega e mostra mensagem se a
    // VISITA que a iniciou ainda é a da tela. A guarda é a geração, não o id: em A → B → A a volta é outra visita, e a
    // continuação da primeira não age sobre a atual; desmontada a tela, nenhuma visita vale (o load atrasado de A também
    // invalidaria, pelo sequenciador, o carregamento pendente de B).
    useEffect(() => { visitaAtual.current = visitaTela; return () => { visitaAtual.current = -1; }; }, [visitaTela]);
    // F1b: o descarte pendente é da visita. Ao sair dela (inclusive A → B → A e desmontagem) ou da página (`pagehide`), o
    // relógio para e o contrato é liberado sem pedido. Trocar de aba do navegador (visibilitychange) não cancela.
    // Depois de enviado, a ref já está vazia: quem libera a ocupação é o próprio envio, ao receber a resposta.
    // P1 do Astra r1: a saída cancela no gesto, antes de a navegação terminar — "← Contratos" (trocarSelecao), clique em
    // link da página que troque de tela (inclusive o menu do painel; regra em linkSaiDaTela) e
    // Voltar/Avançar do navegador. A limpeza fica em efeito de layout (troca já efetivada e desmontagem) e o envio ainda
    // confere o contrato em tela.
    const largarDescarte = useCallback(() => { const p = descartePendente.current; if (!p) return; descartePendente.current = null; clearInterval(p.relogio); operacaoEmCurso.current.delete(p.selecao); setOcupados(new Set(operacaoEmCurso.current)); setDescarte(null); }, []);
    useLayoutEffect(() => {
        const aoClicarLink = (e: Event) => {
            const alvo = e.target as Element | null;
            const link = typeof alvo?.closest === 'function' ? alvo.closest('a[href]') : null, m = e as MouseEvent;
            if (link && linkSaiDaTela({ href: link.getAttribute('href'), target: link.getAttribute('target'), download: link.hasAttribute('download'), button: m.button, ctrlKey: m.ctrlKey, metaKey: m.metaKey, shiftKey: m.shiftKey, altKey: m.altKey })) largarDescarte();
        };
        const pagina = typeof document === 'undefined' ? null : document;
        window.addEventListener('pagehide', largarDescarte); window.addEventListener('popstate', largarDescarte);
        pagina?.addEventListener('click', aoClicarLink, true);
        return () => { window.removeEventListener('pagehide', largarDescarte); window.removeEventListener('popstate', largarDescarte); pagina?.removeEventListener('click', aoClicarLink, true); largarDescarte(); };
    }, [visitaTela, largarDescarte]);
    // Contrato em tela agora (ou '' desmontada): o fim da espera e a resposta do descarte conferem por aqui.
    const cidAtual = useRef('');
    useLayoutEffect(() => { cidAtual.current = cid; return () => { cidAtual.current = ''; }; }, [cid]);
    // P2-B/C do Astra r3: todo handler assíncrono captura a visita no início (`const vale = capturarSelecao()`) e consulta
    // `vale()` depois de CADA await, antes de qualquer efeito (navegação, URL, editor, diálogo, senha, próximo POST).
    // A visita capturada é a do render que produziu o handler (o mesmo dos `v`/`data` que ele usa).
    const capturarSelecao = () => { const selecao = cid, visita = visitaTela; return () => !!selecao && visitaAtual.current === visita; };
    const recarregarSeAtual = async () => { const vale = capturarSelecao(), selecao = cid; if (vale()) await load(selecao); };
    // Contrato pedido pela URL: carregado pelo detalhe do tenant mesmo se os filtros da lista o ocultarem.
    useEffect(() => {
        if (!urlContrato) { sequencia.current.iniciar(); return; }
        load(urlContrato).catch(e => { setCid(''); setData(null); setError(e instanceof FalhaContrato ? e.message : 'Não foi possível carregar o contrato. Tente novamente.'); });
    }, [urlContrato, load]);
    // Referências (rev. 3/4): topo e Resumo pela versão de referência; ações sempre sobre o alvo.
    const refs = data ? referenciasDaTela(data) : null;
    const referencia = refs?.referencia ?? null, ref = referencia?.versao ?? null;
    const v = refs?.alvo ?? null, vid = v?.id ?? '';
    const temVigente = !!referencia && referenciaVigente(referencia.origem);
    const pred = data ? predicados(data, v) : null;
    // F1a: AGUARDANDO_ASSINATURA sem versão utilizável — ações pelo contrato (não há versão alvo).
    const semVersao = !!data && semVersaoParaAssinar(data, referencia), semFluxo = !!data && semVersaoSemFluxoNaTela(data, referencia), porContrato = `/api/admin/contratos/${cid}/acoes`;
    const baseRecusada = !!data && semVersao && !!recusaBase && recusaBase === chaveRecusaBase(cid, esperadoSemVersao(data)?.ultimaVersaoId ?? '');
    const docs = data?.documentos.filter(d => d.contrato_versao_id === vid) ?? [], signatures = data?.assinaturas.filter(s => s.contrato_versao_id === vid) ?? [];
    // `?versaoId=` de outra versão (nem a de referência, nem o alvo): painel só de leitura.
    const consultada = data && urlVersao && urlVersao !== vid && urlVersao !== ref?.id ? data.versoes.find(x => x.id === urlVersao) ?? null : null;
    const versaoDesconhecida = !!data && !!urlVersao && !data.versoes.some(x => x.id === urlVersao);
    const chaveAgenda = v ? chaveConferencia(cid, v.id, v.revisao) : '';
    useEffect(() => { chaveAtual.current = chaveAgenda; }, [chaveAgenda]);
    // Troca de contrato (inclusive sair e voltar ao mesmo): revalidação pendente da visita anterior não confirma.
    // Troca de contrato ou de versão consultada (inclusive voltar/avançar): revalidação pendente não confirma mais.
    useEffect(() => { geracaoAtual.current++; }, [cid, urlVersao]);
    const financeiroKey=cid+':'+data?.fluxo?.versao_vigente_id;
    const financeiroCarregado=useCallback(()=>setFinanceiroPronto(financeiroKey),[financeiroKey]);
    const menuVisivel = menuAberto || destino === '#cancelar-contrato';
    useEffect(()=>{
        if(!data||!['#financeiro','#alteracoes','#cancelar-contrato'].includes(destino))return;
        const params=new URLSearchParams(window.location.search);
        if(params.get('contratoId')!==cid)return;
        if(destino==='#financeiro'&&data.financeiro.length===1&&financeiroPronto!==financeiroKey)return;
        const chave=cid+':'+vid+destino;
        if(posicionado.current===chave)return;
        if(destino!=='#financeiro'){
            // O contêiner (menu "Mais" ou faixa) já está aberto neste render; foca no próximo quadro.
            const frame=requestAnimationFrame(()=>{const section=document.getElementById(destino.slice(1));if(section){section.focus({preventScroll:true});section.scrollIntoView({block:'start',behavior:'auto'});posicionado.current=chave;}});
            return()=>cancelAnimationFrame(frame);
        }
        // O Router pode restaurar o scroll depois do primeiro paint. Aguardar o
        // Financeiro pronto e corrigir apenas essa janela curta, sem disputar com o usuário.
        let interrompido=false;
        const frames:number[]=[],timers:number[]=[];
        const interacoes=['pointerdown','keydown','wheel','touchstart'] as const;
        const parar=()=>{interrompido=true;frames.forEach(cancelAnimationFrame);timers.forEach(clearTimeout);interacoes.forEach(e=>window.removeEventListener(e,parar));};
        interacoes.forEach(e=>window.addEventListener(e,parar,{passive:true}));
        const posicionar=()=>{
            if(interrompido)return;
            const section=document.getElementById('financeiro');
            if(!section)return;
            const margem=parseFloat(getComputedStyle(section).scrollMarginTop)||0;
            if(document.activeElement!==section||Math.abs(section.getBoundingClientRect().top-margem)>2){
                section.focus({preventScroll:true});section.scrollIntoView({block:'start',behavior:'auto'});
            }
            posicionado.current=chave;
        };
        frames.push(requestAnimationFrame(()=>frames.push(requestAnimationFrame(()=>{
            posicionar();
            timers.push(window.setTimeout(posicionar,180));
            timers.push(window.setTimeout(()=>{posicionar();parar();},500));
        }))));
        return parar;
    },[cid,vid,data,destino,financeiroKey,financeiroPronto]);
    // P2-C do Astra r3: ocupado por operação + contrato; `ocupar` recusa a segunda operação no mesmo contrato.
    // P2 do Astra r4: a ocupação é do CONTRATO, não da visita. Em A → B → A, a operação de A ainda pendente mantém os botões
    // de A ocupados na volta (o POST pode estar no servidor; liberar antes permitiria repetir a ação) e só ela libera, no
    // `finally`, mesmo que a visita tenha mudado. Como `ocupar` recusa enquanto o contrato está ocupado, só a operação que
    // ocupou chega ao `desocupar` com o contrato ocupado: nenhuma libera a ocupação de outra.
    const ocupar = (selecao: string) => { if (!selecao || operacaoEmCurso.current.has(selecao)) return false; operacaoEmCurso.current.add(selecao); setOcupados(new Set(operacaoEmCurso.current)); return true; };
    const desocupar = (selecao: string) => { operacaoEmCurso.current.delete(selecao); setOcupados(new Set(operacaoEmCurso.current)); };
    // POST + recarga de uma operação já ocupada. Só devolve ok quando a recarga aplicou e a visita ainda é a mesma:
    // o chamador pode navegar, fechar o editor ou abrir avisos sem conferir de novo.
    // F1b: `incerta` = sem resposta JSON do servidor (rede ou corpo não-JSON); não se sabe se a operação foi gravada.
    // P2 do Astra r4: `semReleitura` = o servidor confirmou (b.ok) e só a recarga seguinte falhou; mensagem e retorno iguais aos de antes.
    // F3a-2 (Astra r3): `confirmado` = o servidor gravou (b.ok), mesmo que a tela tenha mudado ou a releitura falhado;
    // `data` vem junto para o chamador continuar o que pertence ao contrato (ex.: o PDF da revisão salva).
    const enviar = async (vale: () => boolean, selecao: string, body: Record<string, unknown>, url: string):Promise<{ok:boolean;data?:unknown;codigo?:string;incerta?:boolean;semReleitura?:boolean;confirmado?:boolean;erro?:string}> => {
        setError(''); setConferido(null); setAvisoDescarte(''); setRevisarPropostaErro(null);
        let respondeu = false;
        try {
            const r = await adminFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
            const b = await r.json(); respondeu = true;
            // P2 do Astra r2: a visita mudou durante a operação — nada de recarga nem mensagem na tela de outra visita.
            if (!vale()) return b.ok ? {ok:false,data:b.data,confirmado:true} : {ok:false};
            if (!b.ok) {
                const codigo = b.codigo as string | undefined;
                // Etapa 5: a guarda FECHAMENTO_NEGOCIADO traz o endereço de "Revisar proposta".
                const hrefRevisar = hrefRevisarPropostaDoErro(b);
                setRevisarPropostaErro(hrefRevisar ? { erro: String(b.erro), href: hrefRevisar } : null);
                // P3 do Astra r1: estado diferente do visto (ou base mudada) atualiza o painel antes de mostrar a mensagem.
                // P3 do Astra r4: se a recarga falha, a mensagem e o código do servidor ficam; a falha da recarga vem à parte.
                if (CODIGOS_ATUALIZAR_TELA.includes(codigo)) {
                    try { await load(selecao); }
                    catch { if (!vale()) return {ok:false}; setError(`${b.erro} ${FALHA_ATUALIZAR_TELA}`); return {ok:false,codigo}; }
                }
                throw Object.assign(Error(b.erro), { codigo });
            }
            // P2-B do Astra r3: troca durante a recarga (ou recarga superada) não produz efeito nenhum.
            let aplicou: boolean;
            try { aplicou = await load(selecao); }
            catch (e) { if (!vale()) return {ok:false,data:b.data,confirmado:true}; setError(e instanceof Error ? e.message : 'Falha na operação.'); return {ok:false,data:b.data,codigo:(e as {codigo?:string}).codigo,semReleitura:true,confirmado:true}; }
            if (!aplicou || !vale()) return {ok:false,data:b.data,confirmado:true};
            return {ok:true,data:b.data};
        }
        catch (e) {
            if (!vale()) return {ok:false};
            setError(e instanceof Error ? e.message : 'Falha na operação.');
            return {ok:false,codigo:(e as {codigo?:string}).codigo,incerta:!respondeu,erro:e instanceof Error ? e.message : undefined};
        }
    };
    const executar = async (body: Record<string, unknown>, url = v ? `/api/admin/contratos/versoes/${v.id}` : ''):Promise<{ok:boolean;data?:unknown;codigo?:string;erro?:string;semReleitura?:boolean;confirmado?:boolean;incerta?:boolean}> => {
        const vale = capturarSelecao(), selecao = cid;
        if (!url || !vale() || !ocupar(selecao)) return {ok:false};
        try { return await enviar(vale, selecao, body, url); } finally { desocupar(selecao); }
    };
    const action = async (body: Record<string, unknown>):Promise<boolean> => (await executar(body)).ok;
    // F3a-2: PDF em chamada própria, depois de gerar o contrato ou salvar. Falha não desfaz nada: a mensagem diz que o
    // contrato foi salvo e o botão "Gerar PDF" continua na faixa. `novo` = "Gerar PDF de novo" (menu Mais).
    // P3 do Astra r1/r2: o indicador pertence à visita (contrato) que pediu o PDF; cada contrato com pedido pendente fica
    // no conjunto até o próprio pedido terminar, e outra visita não o mostra nem o apaga.
    const [preparandoPdf, setPreparandoPdf] = useState<ReadonlySet<string>>(() => new Set());
    const tirarPreparo = (selecao: string) => setPreparandoPdf(atual => { const novoConjunto = new Set(atual); novoConjunto.delete(selecao); return novoConjunto; });
    // F3a-2 (Astra r5): um pedido de PDF por CONTRATO, não por visita. Do clique até a releitura que o reconcilia, o contrato
    // fica ocupado e "preparando": as ações do documento somem (o PDF anterior não é aberto, conferido nem regenerado).
    // No fim, se o contrato está na tela, ela é relida; se a releitura falha, a tela do contrato fica desatualizada, com o
    // botão certo (Gerar PDF quando o servidor recusou; Atualizar a tela quando gravou ou não respondeu). Se o operador
    // está em outro contrato, a falha com motivo espera a volta (a releitura da volta já mostra o estado verdadeiro).
    const pedirPdf = async (selecao: string, versaoId: string, revisao: number, automatico: boolean, novo = false) => {
        if (!selecao || !versaoId || !ocupar(selecao)) return;
        const visivel = () => cidAtual.current === selecao;
        if (visivel()) { setError(''); setConferido(null); setAvisoDescarte(''); }
        setPreparandoPdf(atual => new Set(atual).add(selecao));
        try {
            let resultado: 'ok' | 'falha' | 'incerta' = 'incerta', erro: string | undefined;
            try {
                const b = await (await adminFetch(`/api/admin/contratos/versoes/${versaoId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acao: 'gerar_pdf', revisao, ...(novo ? { novo: true } : {}) }) })).json() as { ok?: boolean; erro?: string };
                resultado = b.ok ? 'ok' : 'falha'; erro = b.erro;
            } catch { /* sem resposta: não se sabe se o PDF foi gravado */ }
            const aviso = resultado === 'falha' ? (automatico ? mensagemPdfFalhou(erro) : erro?.trim() || 'Falha na operação.') : resultado === 'incerta' ? PDF_SEM_RESPOSTA : '';
            // Astra r6: falha e resposta perdida esperam a volta ao contrato.
            if (!visivel()) { if (aviso) avisosPdf.current.set(selecao, aviso); return; }
            let leuTela = true;
            try { await load(selecao); } catch { leuTela = false; }
            if (!visivel()) { if (aviso) avisosPdf.current.set(selecao, aviso); return; }
            if (leuTela) { if (aviso) setError(aviso); return; }
            // Astra r6: só o PDF automático da revisão salva ganha o botão Gerar PDF; num pedido manual recusado (inclusive
            // "Gerar PDF de novo", que precisa do `novo`), a tela só relê e o operador repete pelo botão de sempre.
            marcarDesatualizada(selecao, { versaoId, revisao, gerar: resultado === 'falha' && automatico });
            setError(resultado === 'ok' ? TELA_DESATUALIZADA : resultado === 'incerta' ? PDF_SEM_RESPOSTA_TELA : automatico ? salvoSemPdfNemTela(erro) : `${aviso} ${TELA_NAO_ATUALIZADA}`);
        }
        finally { desocupar(selecao); tirarPreparo(selecao); }
    };
    // P2 do Astra r1: o servidor confirmou a revisão e só a releitura falhou ⇒ o PDF dessa revisão é pedido mesmo assim.
    // P2 do Astra r2/r3: o sucesso só volta ao editor se a visita ainda é a mesma; com a visita trocada, o PDF da revisão
    // salva é pedido do mesmo jeito, preso ao contrato e à versão do salvamento.
    const salvarComPdf = async (body: Record<string, unknown>):Promise<boolean> => {
        const vale = capturarSelecao(), selecao = cid, versaoId = v?.id ?? '';
        const r = await executar(body);
        if (!r.ok && !r.confirmado) return false;
        const revisao = revisaoParaPdf(r.data);
        if (revisao !== null && versaoId) { const pedido = pedirPdf(selecao, versaoId, revisao, true); if (vale()) await pedido; else void pedido; }
        else if (!r.ok && vale()) { marcarDesatualizada(selecao, { versaoId, revisao: null, gerar: false }); setError(TELA_DESATUALIZADA); }
        return vale();
    };
    // Botão da tela desatualizada: gera o PDF que falta (o pedido relê o painel) ou só relê.
    const atualizarTela = async () => {
        const vale = capturarSelecao(), selecao = cid, d = desatualizadas.get(selecao);
        if (!d) return;
        if (d.gerar && d.revisao !== null) { await pedirPdf(selecao, d.versaoId, d.revisao, false); return; }
        if (!ocupar(selecao)) return;
        setError('');
        try { await load(selecao); }
        catch (e) { if (vale()) setError(`${e instanceof Error ? e.message : 'Falha na operação.'} ${TELA_NAO_ATUALIZADA}`); }
        finally { desocupar(selecao); }
    };
    const desat = desatualizadas.get(cid) ?? null;
    // As ações do documento (Ver PDF, Confirmar revisão, Gerar PDF de novo) só aparecem com a tela reconciliada. Enquanto o
    // contrato está ocupado (pedido do PDF até a releitura, salvamento que pode criar a revisão nova) os botões de gerar ficam
    // desabilitados e o link Ver PDF, que não tem esse estado, some: o PDF mostrado pode já ter ficado velho.
    const documentoLivre = !desat;
    const pdfAuto = pdfAutoDaUrl(params), pdfAutoFeito = useRef('');
    const temPdfDaRevisao = !!v && docs.some(d => d.categoria === 'CONTRATO' && d.revisao === v.revisao);
    useEffect(() => {
        if (!pdfAuto || !cid || !data || data.contrato.id !== cid || pdfAutoFeito.current === cid) return;
        pdfAutoFeito.current = cid;
        router.replace(urlSemPdfAuto(pathname, params), { scroll: false });
        if (v && deveGerarPdfAuto({ marcador: true, podeGerarPdf: !!pred?.podeGerarPdf, temPdfDaRevisao })) {
            // Fora do corpo síncrono do efeito: pedirPdf muda o estado (preparandoPdf) logo no início.
            const selecao = cid, versaoId = v.id, revisao = v.revisao; queueMicrotask(() => { void pedirPdf(selecao, versaoId, revisao, true); });
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- uma vez por contrato aberto com o marcador; pedirPdf muda a cada render.
    }, [pdfAuto, cid, data]);
    async function revalidar(){
        if(!v)return;
        const chave=chaveConferencia(cid,v.id,v.revisao),inicio=geracaoAtual.current;
        const r=await executar({acao:'revalidar_destino',revisao:v.revisao});
        // Só a resposta explícita da revalidação confirma; resposta de outro contexto ou de antes de uma edição é descartada.
        if(r.ok&&(r.data as {revalidado?:boolean}|undefined)?.revalidado===true&&chaveAtual.current===chave&&geracaoAtual.current===inicio)setConferido({chave,em:new Date()});
    }
    async function cancelarContratacao({ currentTarget: gatilho }: React.MouseEvent<HTMLButtonElement>){
        if(!data||(!v&&!semVersao))return;
        const vale=capturarSelecao();
        const escolha=await dialogo.perguntar('Escolher motivo', 'Motivo da perda (digite o número):\n'+MOTIVOS_PERDA.map((m,i)=>`${i+1}. ${m}`).join('\n'), '', gatilho);
        const perdaMotivo=MOTIVOS_PERDA[Number(escolha)-1];
        if(!perdaMotivo||!vale())return;
        const observacao=await dialogo.perguntar('Continuar', perdaMotivo === 'Outro' ? 'Explique o motivo da perda (obrigatório).' : 'Observação (opcional). O histórico e os documentos serão preservados.', '', gatilho);
        if(observacao===null||!vale())return;
        if(perdaMotivo==='Outro' && !observacao.trim()){await dialogo.avisar('Explique o motivo Outro.', gatilho);return;}
        if(observacao.trim().length>1000){await dialogo.avisar('Use até 1.000 caracteres na observação.', gatilho);return;}
        const motivo=observacao.trim().length >= 3 && observacao.trim().length <= 500 ? observacao.trim() : perdaMotivo;
        if(!await dialogo.confirmar("Cancelar contratação", `Cancelar a contratação de ${(v ?? ref)?.snapshot.contratante.nomeCompleto}? A festa sairá das listas ativas.`, undefined, gatilho)||!vale())return;
        const pedido={acao:'cancelar_contratacao',motivo:motivo.trim(),perda:{motivo:perdaMotivo,observacao:observacao.trim()}};
        const ok=semVersao ? (await executar({...pedido,esperado:esperadoSemVersao(data)},porContrato)).ok : await action(pedido);
        // `ok` já garante recarga aplicada nesta seleção; a conferência repete a regra do auxiliar para quem lê o handler.
        if(!ok||!vale())return;
        if(enderecoFinal())return;
        setCid('');setData(null);
        router.replace(urlDaSelecao(pathname, params, ''), { scroll: false });
    }
    async function cancelarRevisao(gatilho: HTMLButtonElement){
        if(!v||!data)return;
        const vale=capturarSelecao(), selecao=cid, visita=visitaTela;
        const textos=textosDescarte(v,alteracao,ref);
        const motivo=(await dialogo.perguntar('Informar motivo', textos.motivo, '', gatilho))?.trim();
        if(!motivo||motivo.length<3||!vale())return;
        if(motivo.length>500){await dialogo.avisar('Use até 500 caracteres no motivo.', gatilho);return;}
        if(!await dialogo.confirmar(textos.botao, textos.confirmacao, undefined, gatilho)||!vale())return;
        // F1b (D6): pedido montado com o que a tela viu NO CLIQUE; nada é enviado antes do fim da espera.
        const corpo={acao:'cancelar_revisao',revisao:v.revisao,motivo,esperadoEdicao:esperadoDaEdicao(data,v)}, url=`/api/admin/contratos/versoes/${v.id}`;
        if(!ocupar(selecao))return;
        setAvisoDescarte('');
        // P2 do Astra r1: a espera é pelo relógio (instante limite), não pelo número de chamadas do intervalo; com a aba
        // suspensa, o primeiro callback depois do prazo envia uma única vez.
        const limite=limiteDescarte();
        const pendente={selecao,relogio:setInterval(()=>{
            if(descartePendente.current!==pendente)return;
            const restantes=segundosAteLimite(limite);
            if(restantes>0)setDescarte({contrato:selecao,visita,fase:'ESPERA',restantes});
            else void gravarDescarte(vale,selecao,visita,corpo,url);
        },1000)};
        descartePendente.current=pendente;
        setDescarte({contrato:selecao,visita,fase:'ESPERA',restantes:Math.ceil(ESPERA_DESCARTE_MS/1000)});
    }
    function desfazerDescarte(){
        const p=descartePendente.current;
        if(!p)return;
        descartePendente.current=null; clearInterval(p.relogio); desocupar(p.selecao);
        setDescarte(null); setAvisoDescarte(AVISO_DESCARTE_DESFEITO);
    }
    // Fim da espera: um único POST igual ao de antes da F1b. A ocupação do contrato (feita no clique) segue até a resposta.
    async function gravarDescarte(vale:()=>boolean,selecao:string,visita:number,corpo:Record<string,unknown>,url:string){
        const p=descartePendente.current;
        if(p){clearInterval(p.relogio);descartePendente.current=null;}
        try{
            if(!vale()||cidAtual.current!==selecao)return;
            setDescarte({contrato:selecao,visita,fase:'ENVIANDO',restantes:0});
            const r=await enviar(vale,selecao,corpo,url);
            // P2 do Astra r1: A → B → A com o POST em trânsito — a volta pode ter lido A antes da gravação. Se A está em tela
            // em outra visita, relê antes de liberar. P2 do Astra r3: se essa releitura falha, a tela fica sem dados e pede recarga.
            if(!vale()&&visitaAtual.current!==-1&&cidAtual.current===selecao){try{await load(selecao);}catch{if(visitaAtual.current!==-1&&cidAtual.current===selecao){setData(null);setError(DESCARTE_SEM_ATUALIZAR);}}return;}
            // P2 do Astra r4: descarte gravado e releitura falhou na mesma visita — sem dados na tela, sem ações sobre a versão antiga.
            if(r.semReleitura&&vale()){setData(null);setError(DESCARTE_SEM_ATUALIZAR);return;}
            // Sem resposta do servidor, não se sabe se gravou: a tela relê o contrato, sem reenvio automático.
            if(!r.incerta||!vale())return;
            setError(FALHA_CONFIRMAR_DESCARTE);
            try{await load(selecao);}
            catch{if(vale())setError(`${FALHA_CONFIRMAR_DESCARTE} ${FALHA_ATUALIZAR_TELA}`);}
        }finally{
            desocupar(selecao);
            setDescarte(atual=>atual?.contrato===selecao&&atual.visita===visita?null:atual);
        }
    }
    async function recusarComercial(gatilho: HTMLButtonElement){
        if(!v)return;
        const vale=capturarSelecao();
        const m=await dialogo.perguntar('Recusar condição comercial', 'Motivo da recusa comercial. A reserva e a preparação serão mantidas.', '', gatilho);
        if(!m||m.trim().length<3||!vale())return;
        await action({ acao: 'recusar_comercial', revisao: v.revisao, motivo: m, chaveDecisao: crypto.randomUUID() });
    }
    async function retomarContratacao({ currentTarget: gatilho }: React.MouseEvent<HTMLButtonElement>){
        const esperado=data&&semVersao?esperadoSemVersao(data):null;
        if(!esperado)return;
        const vale=capturarSelecao();
        const motivo=(await dialogo.perguntar('Informar motivo', 'Por que a contratação será retomada com uma nova versão?', '', gatilho))?.trim();
        if(!motivo||motivo.length<3||!vale())return;
        if(motivo.length>500){await dialogo.avisar('Use até 500 caracteres no motivo.', gatilho);return;}
        if(!await dialogo.confirmar(PASSO_RETOMAR, CONFIRMAR_RETOMADA, undefined, gatilho)||!vale())return;
        // Mesma intenção repete a chave (nova tentativa); outra versão de origem ou outro motivo recebe chave nova.
        const intencao=JSON.stringify({contrato:cid,ultima:esperado.ultimaVersaoId,motivo});
        if(pedidoRetomada.current?.intencao!==intencao)pedidoRetomada.current={intencao,chave:crypto.randomUUID()};
        const r=await executar({acao:'retomar_contratacao',motivo,chaveCriacao:pedidoRetomada.current.chave,esperado},porContrato);
        if(!vale())return;
        // P3 do Astra r4: a base só é conferida no clique; recusada, a faixa desta visita passa a indicar o cancelamento.
        if(r.codigo==='BASE_DO_FECHAMENTO_MUDOU')setRecusaBase(chaveRecusaBase(cid,esperado.ultimaVersaoId));
        if(!r.ok)return;
        pedidoRetomada.current=null;
        // P3 do Astra r2: vindo do link da fila (`?versaoId=` = versão descartada), a consulta da versão antiga sai da URL;
        // a tela mostra a versão nova e as ações dela, sem "Consultando V2" ao lado.
        if(urlVersao)router.replace(urlSemVersao(pathname, params), { scroll: false });
        if((r.data as {destinoDisponivel?:boolean}|undefined)?.destinoDisponivel===false)await dialogo.avisar(AVISO_DESTINO_INDISPONIVEL, gatilho);
    }
    async function criarRevisao(){
        if(!v||!pred)return;
        const vale=capturarSelecao();
        const intencao=JSON.stringify({versao:v.id,tipo,motivo:motivo.trim()});
        if(pedidoRevisao.current?.intencao!==intencao)pedidoRevisao.current={intencao,chave:crypto.randomUUID()};
        const ok=await action(pred.podeSubstituir?{acao:'substituir_preparacao',motivo:motivo.trim(),chaveCriacao:pedidoRevisao.current.chave}:{acao:'nova_versao',tipo,motivo:motivo.trim(),chaveCriacao:pedidoRevisao.current.chave});
        if(!ok||!vale())return;
        pedidoRevisao.current=null;setMotivo('');setAlterarAberto(false);setEditando(true);
        // Mesma família (P3 do Astra r2): a consulta de outra versão não fica ao lado da revisão recém-criada.
        if(urlVersao)router.replace(urlSemVersao(pathname, params)+'#alteracoes',{scroll:false});else window.history.replaceState(window.history.state,'','#alteracoes');setDestino('#alteracoes');
    }
    // F3b: "Assinar e liberar" faz as duas etapas num só pedido; "Só assinar" deixa a liberação como passo separado.
    async function assinar(gatilho: HTMLButtonElement | null, liberarJunto: boolean){
        if(!v?.documento_revisado_id)return;
        const vale=capturarSelecao(), selecao=cid, versao=v, documentoId=v.documento_revisado_id;
        const aviso = liberarJunto ? confirmacaoAssinarELiberar(v.snapshot.contratante.nomeCompleto) : 'O conteúdo será congelado. A liberação para o cliente fica para depois.';
        await dialogo.confirmar(liberarJunto ? ASSINAR_E_LIBERAR : SO_ASSINAR, `${resumoRevisao(v)}\n\n${aviso}`, async () => {
          // P2-C do Astra r3: a reautenticação já conta como operação deste contrato (botões de A ocupados, B livre).
          if(!vale()||!ocupar(selecao))return;
          try {
            setError('');
            // Renovação anunciada: a reautenticação troca a sessão; sem o anúncio a página seria descartada antes de assinar.
            const auth = await reautenticarSessao(senha);
            // Troca durante a reautenticação (inclusive A → B → A, P2 do Astra r4) ou tela desmontada: nem a senha da
            // visita atual é limpa, nem a assinatura da visita anterior é enviada.
            if (!vale()) return;
            setSenha('');
            if (!auth.ok)
                throw Error(auth.erro);
            // A chave vale para um documento: nova tentativa repete a chave, outra versão recebe chave nova.
            chaveAssinatura.current = chaveDaAssinatura(chaveAssinatura.current, documentoId, () => crypto.randomUUID());
            await enviar(vale, selecao, { acao: liberarJunto ? 'assinar_e_liberar' : 'assinar', revisao: versao.revisao, documentoId, chaveIdempotencia: chaveAssinatura.current.chave }, `/api/admin/contratos/versoes/${versao.id}`);
          } catch (e) {
            if(vale())setError(String(e));
          } finally {
            desocupar(selecao);
          }
        }, gatilho);
    }
    const abas = [{ id: 'geral', rotulo: 'Resumo', hash: '#visao-geral' }, { id: 'documentos', rotulo: 'Documentos', hash: '#documentacao' }, { id: 'financeiro', rotulo: 'Pagamentos', hash: '#financeiro' }, { id: 'historico', rotulo: 'Histórico', hash: '#historico' }];
    const aba = destino === '#documentacao' ? 'documentos' : destino === '#financeiro' ? 'financeiro' : destino === '#historico' ? 'historico' : 'geral';
    function abrirAba(hash: string) {
        // A troca de aba mantém o foco no controle. Links externos continuam usando o scroll de deep link.
        posicionado.current = cid + ':' + vid + hash;
        window.history.replaceState(window.history.state, '', hash);
        setDestino(hash);
    }
    function fecharMenu() {
        setMenuAberto(false);
        if (destino === '#cancelar-contrato') { window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search); setDestino(''); }
    }
    function abrirVersao(id: string) { router.push(urlComVersao(pathname, params, id), { scroll: false }); }
    // Abrir outro contrato ou voltar à lista começa no Resumo (a URL nova não tem hash; a aba anterior não passa adiante).
    function trocarSelecao(selecao: string) { largarDescarte(); setDestino(''); router.push(urlDaSelecao(pathname, params, selecao), { scroll: false }); }
    function fecharConsulta() { router.push(urlSemVersao(pathname, params), { scroll: false }); }
    const docUrl = (id: string) => `/api/admin/contratos/documentos/${id}`;
    // Faixa: preparação aberta sobre o alvo (alteração de contrato assinado ou contratação inicial).
    const faixa = !!v && EDICAO_ABERTA.includes(v.estado_edicao ?? '') && data?.contrato.status !== 'CANCELADO';
    const alteracao = faixa && temVigente && ref?.id !== v?.id;
    const origem = data?.versoes.find(x => x.id === v?.origem_versao_id);
    const analise = v && origem ? analisarRevisao(origem.snapshot,v.snapshot) : null;
    const pdfDaRevisao = v ? docs.find(d => d.categoria === 'CONTRATO' && d.revisao === v.revisao) ?? null : null;
    const reserva = situacaoReserva(pred?.revisaoOperacional ?? null);
    // Com o editor aberto o rascunho pode ter mudado sem aviso ao pai: nenhuma confirmação vale.
    const conferenciaValida = conferido && !editando && conferido.chave === chaveAgenda ? conferido : null;
    const snap = ref?.snapshot;
    // F5: o selo do topo é o mesmo da lista e da ficha da cliente (situacaoDoContrato).
    const selo = data ? seloDaTela(data, referencia) : { texto: '', tom: 'neutro' as const };
    const titulo = snap ? tituloFesta(snap) : null;
    // F1b: na faixa "Sem versão para assinar", festa com data anterior a hoje (dia de São Paulo) sugere cancelar.
    const dataPassada = semVersao && !!snap && festaPassada(snap.evento.data, hojeSaoPaulo());
    const descarteNaTela = descarte && descarte.contrato === cid && descarte.visita === visitaTela ? descarte : null;
    const etapa = etapaAtual(v, temVigente, data?.tela?.estadoFesta ?? null);
    const proximoHistorico = data?.contrato.status === 'CANCELADO' ? 'Contratação cancelada. Consulte os registros preservados.' : data?.origemHistorica && ref?.estado_edicao === 'CONCLUIDA' ? (data.origemHistorica.caminhoFinanceiro === 'CONFERIR_HISTORICO' ? 'Conferir os pagamentos do contrato histórico.' : data.origemHistorica.caminhoFinanceiro === 'PLANO_NA_VERSAO_VIGENTE' ? 'Registrar os pagamentos no Financeiro: criar o plano na versão vigente e lançar os recebimentos com a data real.' : data.origemHistorica.caminhoFinanceiro === 'AGUARDAR_REVISAO' ? 'Concluir ou cancelar a revisão aberta antes de registrar os pagamentos.' : 'Contrato histórico conferido. Mudanças seguem uma nova revisão do contrato.') : null;
    const deltaValor = alteracao && v && ref ? v.snapshot.comercial.valorFinalContrato - ref.snapshot.comercial.valorFinalContrato : 0;
    const saida = data ? saidaPagamentos(data.financeiro.length, data.origemHistorica?.caminhoFinanceiro) : null;
    // Contrato aberto (carregado pela API do tenant) informa o drawer. É só dica: o servidor revalida no tenant comprovado.
    return <main className={styles.page}>{cid&&data&&<ContextoKidmais tela="contrato" entidadeId={cid}/>}{retorno&&<Link href={retorno}>Voltar à festa</Link>}<div className={styles.tituloContratos}><h1>Contratos</h1><Link className={styles.importarContrato} href="/admin/contratos/importar">Importar contrato antigo</Link></div>{error && <p role="alert" className={styles.erroFixo}>{error}{revisarPropostaErro?.erro === error && <> <a href={revisarPropostaErro.href} data-revisar-proposta="">Revisar proposta</a></>}</p>}{desat && <div className={styles.actions} data-testid="tela-desatualizada"><button type="button" data-km-primario disabled={busy} onClick={() => void atualizarTela()}>{desat.gerar ? "Gerar PDF" : ATUALIZAR_TELA}</button></div>}{cid && !data && !error && <p role="status">Carregando contrato…</p>}
 {!urlContrato && !urlImportacao ? <ListaContratos filtroInicial={lista.aba} buscaInicial={lista.emUso ? buscaLista : ''} clienteId={lista.clienteId} onLimparCliente={(aba, busca) => { setBuscaLista(busca); setUsoProprio(true); guardarBuscaNaAba(TELA_BUSCA, busca); window.history.replaceState(null, '', urlSemCliente(pathname, params, aba, Boolean(busca))); }} onFiltro={(aba, busca) => { setBuscaLista(busca); setUsoProprio(true); guardarBuscaNaAba(TELA_BUSCA, busca); window.history.replaceState(null, '', urlDaLista(pathname, params, aba, Boolean(busca))); }} onAbrir={selecao => trocarSelecao(selecao)} /> : <button type="button" className={styles.voltarLista} onClick={() => trocarSelecao('')}>← Contratos</button>}
 {urlImportacao && <ContratoImportado key={urlImportacao} importacaoId={urlImportacao} />}
 {data && selo.texto && !(ref && snap && titulo && pred) && <div className={styles.chips} data-testid="selo-contrato"><span className={selo.tom === 'alerta' ? styles.chipAlerta : styles.badge} data-tom={selo.tom}>{selo.texto}</span></div>}
 {data && ref && snap && titulo && pred && <><header className={styles.overview}><div className={styles.hero}><div>
 <div className={styles.chips}><span className={selo.tom === 'alerta' ? styles.chipAlerta : styles.badge} data-tom={selo.tom}>{selo.texto}</span>{faixa && data.tela?.horario?.selo && <a className={styles.chipAlerta} href="#alteracoes" data-testid="selo-horario">Horário: {data.tela.horario.selo.toLowerCase()}</a>}{data.origemHistorica && <a className={styles.chip} href="#historico" onClick={e=>{e.preventDefault();abrirAba('#historico');}}>Assinado em papel</a>}{!data.origemHistorica && data.assinaturaPapel?.registros.some(r => r.versaoId === ref.id) && <a className={styles.chip} href="#historico" onClick={e=>{e.preventDefault();abrirAba('#historico');}}>Assinado em papel</a>}{referencia?.diagnostico && !semVersao && selo.texto !== SELO.CONFERIR && selo.texto !== SELO.CANCELADO && <span className={styles.chipAlerta}>Conferir</span>}</div>
 <h2>{titulo.titulo}{titulo.idade ? ` · ${titulo.idade}` : ''}</h2>
 <p>{[titulo.aniversariante ? snap.contratante.nomeCompleto : null, dataPorExtenso(snap.evento.data), faixaHorario(snap.evento.horarioInicio, snap.evento.horarioFim), titulo.tema ? `Tema ${titulo.tema}` : null].filter(Boolean).join(' · ')}</p></div>
 <div className={styles.total}><span>{temVigente ? 'Valor do contrato' : 'Valor proposto'}</span><strong>{formatarMoeda(snap.comercial.valorFinalContrato)}</strong>
 <div className={styles.actions}>{pred.podeRevisar && <button type="button" disabled={busy} aria-expanded={alterarAberto} onClick={()=>setAlterarAberto(!alterarAberto)}>Alterar contrato</button>}<button type="button" aria-expanded={menuVisivel} aria-controls="menu-mais" onClick={()=>menuVisivel?fecharMenu():setMenuAberto(true)}>Mais</button></div></div></div>
 {referencia?.diagnostico && !semVersao && <p className={styles.notice}>{semFluxo ? ORIENTACAO_SEM_FLUXO : 'Contrato sem versão ativa ou assinada — conferir.'}</p>}
 {menuVisivel && <div id="menu-mais" className={styles.menuMais} role="group" aria-label="Mais ações">
 {data.origemHistorica?.documento && !data.origemHistorica.documento.eliminadoEm && data.origemHistorica.podeVerOriginal && <><a href={`/api/admin/contratos/importados/${data.origemHistorica.importacaoId}/original`} target="_blank" rel="noreferrer">Ver documento original</a><a href={`/api/admin/contratos/importados/${data.origemHistorica.importacaoId}/original?baixar=1`}>Baixar original</a></>}
 {ref.documento_revisado_id && <a target="_blank" rel="noreferrer" href={`/admin/contratos/imprimir?contratoId=${cid}&versaoId=${ref.id}`}>Imprimir contrato completo — V{ref.numero_versao}</a>}
 {documentoLivre && pred.podeGerarPdf && temPdfDaRevisao && v && !v.documento_revisado_id && <button type="button" disabled={busy} onClick={() => { fecharMenu(); void pedirPdf(cid, v.id, v.revisao, false, true); }}>Gerar PDF de novo</button>}
 <p className={styles.discreto}>Referência interna: {cid.slice(0, 8)}</p>
 <div id="cancelar-contrato" tabIndex={-1} className={`${styles.actions} ${styles.anchor}`}>{pred.cancelamento==='FESTA'&&data.festaId ? <CancelarContratoFesta key={data.festaId} festaId={data.festaId} nome={snap.contratante.nomeCompleto} bloqueado={busy} onCancelado={()=>recarregarSeAtual()}/> : pred.cancelamento==='CONTRATACAO_INICIAL' && (v || semVersao) ? <button type="button" className={styles.perigo} disabled={busy} onClick={cancelarContratacao}>Cancelar contratação</button> : <p className={styles.discreto}>{data.contrato.status==='CANCELADO'?'Contratação cancelada.':'Cancelamento indisponível para este contrato.'}</p>}</div>
 </div>}
 <ol className={styles.etapas} aria-label="Etapas do contrato">{ETAPAS.map((nome, i) => (i < 5 || etapa.mostrarFesta) && <li key={nome} data-situacao={i === etapa.atual ? 'atual' : i < etapa.concluidas ? 'feita' : 'pendente'} aria-current={i === etapa.atual ? 'step' : undefined}>{nome}</li>)}</ol>
 </header>
 {pred.podeRevisar && (alterarAberto || (destino === '#alteracoes' && !faixa)) && <section id={faixa ? undefined : 'alteracoes'} tabIndex={-1} aria-label="Alterar contrato" className={`${styles.card} ${styles.anchor}`}><h3>Criar revisão / retificação</h3><p>Prepare alterações de convidados, pacote, adicionais, buffet, data e condição comercial em uma nova versão. O contrato assinado continua valendo até as novas assinaturas.</p><select aria-label="Tipo da revisão" value={tipo} onChange={e => setTipo(e.target.value)}><option value="NOVA_VERSAO">Nova versão</option><option value="RETIFICACAO">Retificação documental</option><option value="ADITIVO" disabled>Aditivo — template específico pendente</option></select><label>Motivo <input value={motivo} maxLength={500} onChange={e => setMotivo(e.target.value)}/></label><button type="button" disabled={busy || motivo.trim().length < 3} onClick={criarRevisao}>Criar revisão / retificação</button></section>}
 {faixa && v && <section id="alteracoes" tabIndex={-1} aria-label={alteracao ? 'Alteração em andamento' : 'Contrato em preparação'} className={`${styles.faixa} ${styles.anchor} ${destino === '#alteracoes' ? styles.deepLinkAnchor : ''}`}>
 <h2>{alteracao ? 'Alteração em andamento' : 'Contrato em preparação'} · {rotuloVersao(v)}</h2>
 {alteracao && <p>{(analise?.campos ?? v.alteracoes?.campos ?? []).filter(d => campoNoResumo(d.campo)).slice(0, 4).map(d => `${rotuloCampo(d.campo, v.snapshot)}: ${valorDiferenca(d.antes, d.campo)} → ${valorDiferenca(d.depois, d.campo)}`).join(' · ') || 'Nenhuma diferença registrada ainda.'}{deltaValor !== 0 && <strong> · Novo valor {formatarMoeda(v.snapshot.comercial.valorFinalContrato)} ({deltaValor > 0 ? '+' : '−'}{formatarMoeda(Math.abs(deltaValor))})</strong>}</p>}
 <p className={styles.discreto} data-testid="aviso-preparacao">{alteracao ? `O contrato assinado (V${ref.numero_versao}) continua valendo. As mudanças só entram em vigor depois das assinaturas da nova versão.` : 'A contratação passa a valer depois das assinaturas.'}</p>
 {avisoFonteDocumento(data.tela?.baseDocumento, v.snapshot.evento.pacote)}
 {reserva && pred.revisaoOperacional && <p className={reserva.alerta ? styles.alertaAgenda : styles.discreto} data-reserva={reserva.tipo}>{reserva.texto}{pred.revisaoOperacional.slot_alterado ? ` · nova data: ${dataPorExtenso(pred.revisaoOperacional.data_evento)}, ${faixaHorario(pred.revisaoOperacional.horario_inicio, pred.revisaoOperacional.horario_fim)}` : ''}{data.tela?.salaoAlteracao ? ` · salão na alteração: ${data.tela.salaoAlteracao}` : ''}</p>}
 {data.tela?.horario && <HorarioDoContrato horario={data.tela.horario} busy={busy} enviar={executar}/>}
 {conferenciaValida && <p role="status" className={styles.discreto}>Destino conferido às {conferenciaValida.em.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.</p>}
 <p className={styles.discreto}>Próximo passo: {proximoPasso(v, docs)}</p>
 <div className={styles.actions}>
 {documentoLivre && pred.podeGerarPdf && !pdfDaRevisao && <button type="button" data-km-primario className={classePrimaria} disabled={busy} onClick={() => void pedirPdf(cid, v.id, v.revisao, false)}>Gerar PDF</button>}
 {preparandoPdf.has(cid) && <p role="status" className={styles.discreto} data-testid="preparando-pdf">{PREPARANDO_PDF}</p>}
 {documentoLivre && !busy && pred.podeRevisarPdf && !v.documento_revisado_id && pdfDaRevisao && <><a className={styles.documentButton} href={docUrl(pdfDaRevisao.id)} target="_blank" rel="noreferrer">Ver PDF</a><button type="button" data-km-primario className={classePrimaria} disabled={busy} onClick={evento => { const vale = capturarSelecao(); void dialogo.confirmar('Confirmar revisão do PDF', `${resumoRevisao(v)}\n\nConfirmo que revisei o PDF da versão ${v.numero_versao}, revisão ${v.revisao}, e que seus dados refletem as condições oficiais aprovadas.`, async () => { if (vale()) await action({ acao: 'revisar', revisao: v.revisao, documentoId: pdfDaRevisao.id }); }, evento.currentTarget); }}>Confirmar revisão do PDF</button></>}
 {pred.podeAssinar && <><label>Confirme sua senha <input type="password" value={senha} autoComplete="current-password" onChange={e => setSenha(e.target.value)}/></label><button type="button" data-km-primario className={classePrimaria} disabled={busy || !senha} onClick={evento => void assinar(evento.currentTarget, true)}>{ASSINAR_E_LIBERAR}</button><button type="button" disabled={busy || !senha} onClick={evento => void assinar(evento.currentTarget, false)}>{SO_ASSINAR}</button></>}
 {pred.podeLiberar && <button type="button" data-km-primario className={classePrimaria} disabled={busy} onClick={() => action({ acao: 'liberar', revisao: v.revisao })}>Liberar para o cliente</button>}
 {pred.podeAbrirPublico && <p className={styles.discreto} data-testid="situacao-cliente">{faltaAssinaturaDe(v.snapshot.contratante.nomeCompleto)} {ENVIO_NAO_CONFIRMADO}</p>}
 {pred.podeAbrirPublico && <a className={styles.documentButton} href={`/contrato/${cid}`} target="_blank" rel="noreferrer">Abrir página do cliente ↗</a>}
 {!alteracao && data.assinaturaPapel?.podeRegistrar && v.numero_versao === 1 && v.estado_edicao === 'AGUARDANDO_CLIENTE' && data.contrato.status !== 'CANCELADO' && <RegistrarPapelCliente key={v.id} versaoId={v.id} onRegistrado={() => recarregarSeAtual()} />}
 {pred.podeEditar && <button type="button" disabled={busy} onClick={() => { invalidarConferencia(); setEditando(!editando); }}>{editando ? 'Fechar edição' : 'Editar dados desta revisão'}</button>}
 {pred.podeRevalidar && <button type="button" disabled={busy} onClick={() => void revalidar()}>Revalidar destino</button>}
 {pred.podeRecusarComercial && <button type="button" disabled={busy} onClick={evento => void recusarComercial(evento.currentTarget)}>Recusar condição comercial</button>}
 {pred.podeCancelarRevisao && <button type="button" disabled={busy} onClick={evento => void cancelarRevisao(evento.currentTarget)}>{textosDescarte(v, alteracao, ref).botao}</button>}
 </div>
 {/* F1b: a contagem fica fora da região anunciada (o leitor de tela não repete a cada segundo); "Desfazer" não depende de `busy`. */}
 {descarteNaTela?.fase === 'ESPERA' && <div className={styles.notice} data-testid="descarte-pendente"><p role="status">{AVISO_DESCARTE_PENDENTE}</p><p data-testid="descarte-contagem">{contagemDescarte(descarteNaTela.restantes)}</p><div className={styles.actions}><button type="button" onClick={desfazerDescarte}>Desfazer</button></div></div>}
 {descarteNaTela?.fase === 'ENVIANDO' && <p className={styles.notice} role="status" data-testid="descarte-enviando">{AVISO_CONFIRMANDO_DESCARTE}</p>}
 {avisoDescarte && <p className={styles.notice} role="status" data-testid="descarte-desfeito">{avisoDescarte}</p>}
 {pred.podeSubstituir && <details><summary>Criar nova revisão</summary><p>Esta versão e a assinatura do buffet serão preservadas. O acesso anterior será encerrado. A nova revisão exigirá novo PDF e nova assinatura do buffet antes da liberação ao cliente.</p><label>Motivo <input value={motivo} maxLength={500} onChange={e => setMotivo(e.target.value)}/></label><button type="button" disabled={busy || motivo.trim().length < 3} onClick={criarRevisao}>Criar nova revisão</button></details>}
 {editando && <EdicaoFesta key={vid} versaoId={vid} revisao={v.revisao} serverError={error} onSave={salvarComPdf} onClose={()=>{invalidarConferencia();setEditando(false);}}/>}
 <details><summary>Ver diferenças</summary>{origem&&<p>Versão anterior preservada: V{origem.numero_versao} → nova versão: V{v.numero_versao} · {rotuloVersao(v)} · motivo: {v.motivo_nova_versao} · criada em {instante(v.criado_em)}</p>}{analise&&<><p>{analise.natureza==='MATERIAL'?'Alteração material':analise.natureza==='DOCUMENTAL'?'Alteração documental / não material':'Nenhuma alteração de conteúdo'}. Esta revisão exige nova assinatura do buffet e do cliente para entrar em vigor, inclusive em correções documentais.</p>{analise.alteraAgenda&&<p>A data e o horário vigentes continuam ocupados até a formalização desta revisão. O destino será revalidado; conflitos impedem a troca.</p>}{analise.reclassificacaoHistorica&&<p data-reclassificacao>Reclassificação do contrato histórico: R$ {analise.reclassificacaoHistorica.valor.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})} de adicionais sem itens passam a compor o pacote. O valor do contrato não muda.</p>}{analise.impactoFinanceiro&&<p>Há impacto financeiro. Recebimentos anteriores são preservados. Após formalização, confira as pendências e ajuste as obrigações futuras pelo fluxo financeiro existente; não há quitação ou estorno automático.</p>}</>}{(analise?.campos ?? v.alteracoes?.campos)?.length ? <div className={styles.tableWrap}><table><thead><tr><th>Campo</th><th>Antes</th><th>Depois</th></tr></thead><tbody>{(analise?.campos ?? v.alteracoes?.campos ?? []).map(d=><tr key={d.campo}><td>{rotuloCampo(d.campo, v.snapshot)}</td><td>{valorDiferenca(d.antes,d.campo)}</td><td>{valorDiferenca(d.depois,d.campo)}</td></tr>)}</tbody></table></div>:<p>Nenhuma diferença registrada nesta elaboração.</p>}</details>
 </section>}
 {semVersao && <section aria-label={ROTULO_SEM_VERSAO} className={styles.faixa} data-testid="sem-versao">
 <h2>{tituloSemVersao(ref, origemDaRetomada(data.versoes))}</h2>
 <p className={styles.discreto}>{RESERVA_SEM_VERSAO}</p>
 <p className={styles.discreto}>Próximo passo: {baseRecusada || (dataPassada && origemDaRetomada(data.versoes)) ? PASSO_BASE_MUDOU : proximoPasso(null, [], true, !!origemDaRetomada(data.versoes))}</p>
 {/* P2 do Astra r2: retomar só quando há versão descartada para copiar (mesmo critério do servidor); senão, orientação e cancelar pelo Mais.
     P3 do Astra r4: depois da recusa por base mudada nesta visita, o botão que falhou sai e fica a orientação de cancelar.
     F1b: festa com data passada sugere cancelar; "Criar nova versão" continua, como botão secundário (festa adiada). */}
 {baseRecusada ? <p className={styles.notice} role="status" data-testid="base-mudou">{ORIENTACAO_BASE_MUDOU}</p>
   : origemDaRetomada(data.versoes) ? (dataPassada
     ? <><p className={styles.notice} role="status" data-testid="data-passada">{avisoDataPassada(snap.evento.data)}</p><div className={styles.actions}><button type="button" disabled={busy} onClick={retomarContratacao}>{PASSO_RETOMAR}</button></div></>
     : <div className={styles.actions}><button type="button" data-km-primario className={classePrimaria} disabled={busy} onClick={retomarContratacao}>{PASSO_RETOMAR}</button></div>)
   : <p className={styles.notice} role="status" data-testid="sem-origem">{ORIENTACAO_SEM_ORIGEM}</p>}
 </section>}
 {!faixa && proximoHistorico && <div className={styles.next}><div><strong>Próximo passo</strong><p>{proximoHistorico}</p></div><a href="#financeiro" onClick={e=>{e.preventDefault();abrirAba('#financeiro');}}>Ver pagamentos</a></div>}
 {versaoDesconhecida && <p className={styles.notice} role="status">Versão não encontrada neste contrato. Mostrando o contrato atual.</p>}
 {consultada && <section className={styles.leitura} aria-label={`Consulta da versão V${consultada.numero_versao}`} data-testid="consulta-versao">
 <div className={styles.hero}><h2>Consultando V{consultada.numero_versao} · {rotuloVersao(consultada)}</h2><button type="button" onClick={fecharConsulta}>Fechar consulta</button></div>
 <p>{dataPorExtenso(consultada.snapshot.evento.data)} · {faixaHorario(consultada.snapshot.evento.horarioInicio, consultada.snapshot.evento.horarioFim)} · {consultada.snapshot.evento.pacote.nome} · {consultada.snapshot.evento.convidados} convidados · {formatarMoeda(consultada.snapshot.comercial.valorFinalContrato)}</p>
 {consultada.motivo_nova_versao && <p className={styles.discreto}>Motivo: {consultada.motivo_nova_versao}</p>}
 <ListaDocumentos docs={data.documentos.filter(d => d.contrato_versao_id === consultada.id)} vazio="Nenhum documento gerado nesta versão." docUrl={docUrl} />
 <Comprovantes v={consultada} assinaturas={data.assinaturas.filter(s => s.contrato_versao_id === consultada.id)} docUrl={docUrl} papel={data.assinaturaPapel?.registros.find(r => r.versaoId === consultada.id)} />
 <DiferencasDaVersao versao={consultada} origem={data.versoes.find(x => x.id === consultada.origem_versao_id) ?? null} />
 </section>}
 <AvisoPixContrato contratoId={cid} />
 <nav className={styles.tabs} role="tablist" aria-label="Conteúdo do contrato">{abas.map((item, indice) => <button key={item.id} type="button" role="tab" id={`aba-${item.id}`} aria-controls={`painel-${item.id}`} aria-selected={aba === item.id} tabIndex={aba === item.id ? 0 : -1} onClick={() => abrirAba(item.hash)} onKeyDown={e => { const alvo = e.key === 'ArrowRight' ? (indice + 1) % abas.length : e.key === 'ArrowLeft' ? (indice + abas.length - 1) % abas.length : e.key === 'Home' ? 0 : e.key === 'End' ? abas.length - 1 : null; if (alvo !== null) { e.preventDefault(); abrirAba(abas[alvo].hash); document.getElementById(`aba-${abas[alvo].id}`)?.focus(); } }}>{item.rotulo}</button>)}</nav>
 <section id="painel-geral" role="tabpanel" aria-labelledby="aba-geral" className={styles.panel} hidden={aba !== 'geral'}>
 <h2>A festa</h2><dl className={styles.dados}>
 {titulo.aniversariante && <div><dt>Aniversariante</dt><dd>{titulo.aniversariante}{titulo.idade ? ` · faz ${titulo.idade} na festa` : ''}</dd></div>}
 {titulo.tema && <div><dt>Tema</dt><dd>{titulo.tema}</dd></div>}
 <div><dt>Data e horário</dt><dd>{dataPorExtenso(snap.evento.data)} · {faixaHorario(snap.evento.horarioInicio, snap.evento.horarioFim)}</dd></div>
 {data.tela?.salao && <div><dt>Salão</dt><dd>{data.tela.salao}</dd></div>}
 {data.tela?.salaoContrato && data.tela.salaoContrato !== data.tela.salao && <div><dt>Salão no contrato</dt><dd>{data.tela.salaoContrato}</dd></div>}
 {data.tela?.estadoVersao?.estado === 'desatualizada' && <div><dt>Atenção</dt><dd className={styles.alertaAgenda} data-estado-versao="desatualizada">{data.tela.estadoVersao.motivo === 'salao' ? `O contrato enviado diz ${data.tela.salaoContrato}; a festa está em ${data.tela.salao ?? 'outro salão'}. Gere uma nova versão.` : 'A data ou o horário da festa mudaram depois deste contrato. Gere uma nova versão.'}</dd></div>}
 <div><dt>Pacote</dt><dd>{snap.evento.pacote.nome} · {snap.evento.convidados} convidados</dd></div></dl>
 <h2>Contratante e pagamento</h2><dl className={styles.dados}>
 <div><dt>Contratante</dt><dd>{snap.contratante.nomeCompleto}{snap.contratante.email ? ` · ${snap.contratante.email}` : ''}</dd></div>
 <div><dt>{temVigente ? 'Valor do contrato' : 'Valor proposto'}</dt><dd><strong>{formatarMoeda(snap.comercial.valorFinalContrato)}</strong> · {formatarFormaPagamento(snap.comercial.formaPagamentoPretendida)}</dd></div>
 {snap.comercial.valorBaseComercial != null && <div><dt>Base</dt><dd>{formatarMoeda(snap.comercial.valorBaseComercial)} · desconto: {textoPercentualDaForma({ descontoFormaPagamentoPercentual: snap.comercial.descontoFormaPagamentoPercentual ?? 0, valorDescontoFormaPagamento: snap.comercial.valorDescontoFormaPagamento ?? 0, baseDescontoFormaPagamento: snap.comercial.baseDescontoFormaPagamento }, formatarMoeda)}</dd></div>}
 {snap.comercial.condicaoPagamento && <><div><dt>Condição proposta</dt><dd>{formatarCondicaoPix(snap.comercial.condicaoPagamento.pretendida)}</dd></div><div><dt>Condição aprovada</dt><dd>{formatarCondicaoPix(snap.comercial.condicaoPagamento.aprovada)} · revisão {snap.comercial.condicaoPagamento.revisaoStatus}</dd></div></>}
 </dl>
 </section>
 <section id="painel-documentos" role="tabpanel" aria-labelledby="aba-documentos" className={styles.panel} hidden={aba !== 'documentos'}>
 <h2 id="documentacao">Documentos</h2>
 {v && avisoFonteDocumento(data.tela?.baseDocumento, v.snapshot.evento.pacote)}
 {v?.estado_edicao === 'EM_ELABORACAO' && <details className={styles.documentDetails} open><summary>Observações do documento</summary><label>Observações exclusivamente documentais<textarea value={note} maxLength={2000} readOnly={busy} aria-busy={busy} onChange={e => { setNote(e.target.value); rascunhoNota.current.editado = true; invalidarConferencia(); }} style={{ width: '100%', minHeight: 90 }}/></label><p>Não use observações para mudar valores, datas, partes ou obrigações operacionais.</p><button type="button" disabled={busy} onClick={() => void salvarComPdf({ acao: 'salvar', revisao: v.revisao, observacoesDocumentais: note })}>Salvar revisão</button></details>}
 {faixa && v && v.id !== ref.id && <><h3>Da alteração · {rotuloVersao(v)}</h3><ListaDocumentos docs={docs} vazio="Nenhum documento gerado nesta alteração." docUrl={docUrl} /><Comprovantes v={v} assinaturas={signatures} docUrl={docUrl} papel={data.assinaturaPapel?.registros.find(r => r.versaoId === v.id)} /></>}
 <h3>{temVigente ? `Contrato que vale hoje · V${ref.numero_versao}` : `Contrato em preparação · V${ref.numero_versao}`}</h3>
 <ListaDocumentos docs={data.documentos.filter(d => d.contrato_versao_id === ref.id)} vazio={ref.estado_edicao ? 'Nenhum documento gerado.' : 'Documento anterior disponível no arquivo preservado. Ainda não importado para impressão nesta tela.'} docUrl={docUrl} />
 <Comprovantes v={ref} assinaturas={data.assinaturas.filter(s => s.contrato_versao_id === ref.id)} docUrl={docUrl} papel={data.assinaturaPapel?.registros.find(r => r.versaoId === ref.id)} />
 <div className={styles.documentList}><article className={styles.documentRow} aria-label="Resumo da contratação"><div><h3>Resumo da contratação</h3><p>Informações comerciais e operacionais</p></div><div className={styles.documentActions}><a className={styles.documentButton} target="_blank" rel="noreferrer" href={`/admin/contratos/resumo?contratoId=${cid}&versaoId=${ref.id}`}>Visualizar resumo</a><a className={styles.documentButton} target="_blank" rel="noreferrer" href={`/admin/contratos/resumo?contratoId=${cid}&versaoId=${ref.id}&baixar=1`}>Baixar PDF do resumo</a><a className={styles.documentButton} target="_blank" rel="noreferrer" href={`/admin/contratos/resumo?contratoId=${cid}&versaoId=${ref.id}&imprimir=1`}>Imprimir resumo</a></div></article></div>
 {ref.documento_revisado_id && <a className={styles.documentButton} target="_blank" rel="noreferrer" href={`/admin/contratos/imprimir?contratoId=${cid}&versaoId=${ref.id}`}>Imprimir contrato completo — V{ref.numero_versao}</a>}
 </section>
 <section id="painel-financeiro" role="tabpanel" aria-labelledby="aba-financeiro" className={styles.panel} hidden={aba !== 'financeiro'}><section id="financeiro" tabIndex={-1} aria-label="Pagamentos" className={`${styles.anchor} ${destino==='#financeiro'?styles.financialAnchor:''}`}>{saida==='CARREGAR'?<PagamentosResumo key={financeiroKey} contratoId={cid} temVigente={temVigente} onReady={financeiroCarregado}/>:saida==='MULTIPLOS'?<p className={styles.notice} role="status">Pagamentos precisam de conferência: há mais de uma obrigação registrada.</p>:saida==='AGUARDAR_REVISAO'?<p role="status">Há uma revisão do contrato em andamento. Conclua ou cancele a revisão para registrar os pagamentos.</p>:saida==='CONFERIR_HISTORICO'&&data.origemHistorica?<IntegracaoContrato key={`fin:${data.origemHistorica.importacaoId}`} importacaoId={data.origemHistorica.importacaoId} modoInicial="financeiro"/>:<CriarPlanoFinanceiro key={financeiroKey} contexto={contextoCriacao(data)} onCreated={async()=>{const vale=capturarSelecao();if(!vale())return;if(!await load(cid)||!vale())return;window.location.hash='financeiro';}}/>}</section></section>
 <section id="painel-historico" role="tabpanel" aria-labelledby="aba-historico" className={styles.panel} hidden={aba !== 'historico'}><h2 id="historico">Histórico</h2>
 <div className={styles.chips} role="group" aria-label="Filtrar histórico">{([['TUDO','Tudo'],['VERSOES','Versões do contrato'],['ASSINATURAS','Assinaturas']] as const).map(([id, rotulo]) => <button key={id} type="button" aria-pressed={filtroHistorico === id} onClick={() => setFiltroHistorico(id)}>{rotulo}</button>)}</div>
 {data.origemHistorica && filtroHistorico !== 'ASSINATURAS' && <OrigemHistoricaContrato origem={data.origemHistorica} />}
 <ol className={styles.linhaTempo}>{[...(filtroHistorico === 'ASSINATURAS' ? [] : data.versoes.map(x => ({ em: x.criado_em, id: 'v' + x.id, conteudo: <><strong>V{x.numero_versao} · {rotuloVersao(x)}</strong>{x.id === ref.id ? ' · vale hoje' : x.id === vid && faixa ? ' · em andamento' : ''}<span className={styles.discreto}> {instante(x.criado_em)}{x.motivo_nova_versao ? ` · motivo: ${x.motivo_nova_versao}` : ''}</span>{x.id !== ref.id && x.id !== vid && <button type="button" onClick={() => abrirVersao(x.id)}>Ver esta versão</button>}</> }))),
 ...(filtroHistorico === 'VERSOES' ? [] : data.assinaturas.map(s => ({ em: s.assinado_em, id: 's' + s.id, conteudo: <><strong>{s.parte === 'CLIENTE' ? 'Cliente' : s.parte === 'KIDMAIS' ? 'Buffet' : s.parte} assinou V{data.versoes.find(x => x.id === s.contrato_versao_id)?.numero_versao}</strong><span className={styles.discreto}> {s.identidade_snapshot.nome} · {instante(s.assinado_em)}</span> <a className={styles.documentButton} target="_blank" rel="noreferrer" href={docUrl(s.comprovante_documento_id)}>Ver comprovante</a></> }))),
 ...(filtroHistorico === 'VERSOES' ? [] : (data.assinaturaPapel?.registros ?? []).map(p => ({ em: p.registradoEm ?? `${p.dataDeclarada}T15:00:00Z`, id: 'p' + p.versaoId, conteudo: <><strong>Cliente assinou V{data.versoes.find(x => x.id === p.versaoId)?.numero_versao} em papel</strong><span className={styles.discreto}> em {dataCivilBr(p.dataDeclarada)}</span></> })))]
 .sort((a, b) => b.em.localeCompare(a.em)).map(item => <li key={item.id}>{item.conteudo}</li>)}</ol></section>
 </>}
 </main>;
}
function ListaDocumentos({ docs, vazio, docUrl }: { docs: Doc[]; vazio: string; docUrl: (id: string) => string }) {
    if (!docs.length) return <p className={styles.discreto}>{vazio}</p>;
    // 164: o arquivo único (contrato aceito + datas das assinaturas) vem primeiro e é a ação principal; o original continua.
    const unico = docs.find(d => d.categoria === 'CONTRATO_ASSINADO');
    const demais = docs.filter(d => d !== unico);
    return <div className={styles.documentList}>{unico && <article className={styles.documentRow} data-testid="contrato-com-assinaturas"><div><h3>{tituloDocumento(unico.categoria)}</h3><p>Contrato aceito com as datas das assinaturas, no mesmo arquivo.</p></div><div className={styles.documentActions}><a className={classePrimaria} href={`${docUrl(unico.id)}?baixar=1`}>Baixar contrato com assinaturas</a><a className={styles.documentButton} href={docUrl(unico.id)} target="_blank" rel="noreferrer">Visualizar</a></div></article>}{demais.map(d => <article key={d.id} className={styles.documentRow}><div><h3>{tituloDocumento(d.categoria)}{unico && d.categoria === 'CONTRATO' && d.revisao === unico.revisao ? ' original' : ''}</h3><p>Revisão {d.revisao} · criado em {instante(d.criado_em)}</p></div><div className={styles.documentActions}><a className={styles.documentButton} href={docUrl(d.id)} target="_blank" rel="noreferrer">Visualizar</a><a className={styles.documentButton} href={`${docUrl(d.id)}?baixar=1`}>Baixar PDF</a></div></article>)}</div>;
}
function Comprovantes({ v, assinaturas, docUrl, papel }: { v: Versao; assinaturas: Painel['assinaturas']; docUrl: (id: string) => string; papel?: RegistroPapelPainel }) {
    const buffet = !papel && (v.estado_edicao === 'ASSINADA_KIDMAIS' || v.estado_edicao === 'AGUARDANDO_CLIENTE') && !assinaturas.some(s => s.parte === 'CLIENTE') ? assinaturas.find(s => s.parte === 'KIDMAIS') : undefined;
    return <>{buffet && <p className={styles.discreto} data-testid="aguardando-cliente">Buffet assinou em {instante(buffet.assinado_em)} · aguardando assinatura do cliente</p>}<details className={styles.documentDetails}><summary>Assinaturas e comprovantes ({assinaturas.length + (papel ? 1 : 0)})</summary>{assinaturas.length === 0 && <p>{versaoConferenciaImportada(v) ? TEXTO_ASSINADO_EM_PAPEL : 'Nenhuma assinatura registrada nesta versão.'}</p>}{assinaturas.map(s => <p key={s.id}>{s.parte === 'KIDMAIS' ? 'Buffet' : 'Cliente'}: {s.identidade_snapshot.nome} · {instante(s.assinado_em)} · <a className={styles.documentButton} target="_blank" rel="noreferrer" href={docUrl(s.comprovante_documento_id)}>Ver comprovante</a></p>)}{papel && <LinhaPapelCliente registro={papel} instante={instante} />}</details></>;
}
/** Diferenças de uma versão consultada em relação à própria origem — só leitura, sem nenhum controle. */
function DiferencasDaVersao({ versao, origem }: { versao: Versao; origem: Versao | null }) {
    const campos = (origem ? analisarRevisao(origem.snapshot, versao.snapshot)?.campos : null) ?? versao.alteracoes?.campos ?? [];
    if (!origem && !campos.length) return <p className={styles.discreto}>Versão original: sem versão anterior para comparar.</p>;
    return <details className={styles.documentDetails}><summary>Diferenças em relação à V{origem?.numero_versao ?? 'anterior'}</summary>{campos.length ? <div className={styles.tableWrap}><table><thead><tr><th>Campo</th><th>Antes</th><th>Depois</th></tr></thead><tbody>{campos.map(d => <tr key={d.campo}><td>{rotuloCampo(d.campo, versao.snapshot)}</td><td>{valorDiferenca(d.antes, d.campo)}</td><td>{valorDiferenca(d.depois, d.campo)}</td></tr>)}</tbody></table></div> : <p>Nenhuma diferença registrada.</p>}</details>;
}
function valorDiferenca(value:unknown,campo=''):string {if(typeof value==='number' && /\.valor[A-Z]/.test(campo))return formatarMoeda(value);if(typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value))return value.split('-').reverse().join('/');if(value==null || value==='')return 'Não informado';if(Array.isArray(value))return value.length?value.map(x=>typeof x==='object'&&x?'nome' in x?`${x.nome} (${x.quantidade})`:JSON.stringify(x):String(x)).join(', '):'Nenhum';if(typeof value==='object')return Object.values(value).map(x=>valorDiferenca(x)).join(' · ');return String(value);}
/** Resumo da faixa: só o que a pessoa reconhece; códigos e ids ficam em "Ver diferenças"; o valor aparece à parte. */
function campoNoResumo(campo:string){return campo!=='documental.observacoes'&&campo!=='comercial.valorFinalContrato'&&!/(^|\.)(codigo|id|[a-zA-Z]+Id)$/.test(campo);}
/** Mesma regra de basePrecoDoSnapshot (lib/contratos/services/negociada-snapshot): a marca vale; sem ela, importado antes de tabela. */
function rotuloValorReferencia(snapshot:unknown):string {const s=(snapshot ?? {}) as {comercial?:{basePreco?:unknown}|null;origem?:{tipo?:unknown}|null;fechamento?:{origem?:unknown}|null};if(s.comercial?.basePreco==='NEGOCIADA')return 'Valor negociado';if(s.comercial?.basePreco!=='TABELA'&&(s.origem?.tipo==='IMPORTACAO_HISTORICA'||s.fechamento?.origem==='IMPORTACAO_HISTORICA'))return 'Valor do contrato importado';return 'Valor de tabela';}
function rotuloCampo(campo:string, snapshot?:unknown):string {
    // 151 (R2-12/R3-7): o valor de referência é "de tabela" só nos nativos sem base negociada; importado mantém o rótulo próprio.
    const labels:Record<string,string>={'evento.pacote.nome':'Pacote','evento.convidados':'Convidados','evento.convidadosFaturados':'Convidados faturados','comercial.valorPacoteBase':'Valor base do pacote','comercial.valorPacoteAplicado':'Valor aplicado ao pacote','comercial.valorBaseComercial':'Base comercial','comercial.baseDescontoFormaPagamento':'Valor cheio do desconto do Pix','evento.data':'Data','evento.horarioInicio':'Início','evento.horarioFim':'Fim','comercial.valorFinalContrato':'Valor contratual','comercial.valorTabela':rotuloValorReferencia(snapshot),'comercial.formaPagamentoPretendida':'Forma de pagamento','contratacao.adicionais':'Adicionais','documental.observacoes':'Observações documentais'};return labels[campo] ?? campo.replaceAll('.', ' / ').replace(/([a-z])([A-Z])/g,'$1 $2');}
