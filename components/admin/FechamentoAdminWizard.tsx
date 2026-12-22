'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { adminFetch, AVISO_ENDERECO_MUDOU } from '@/lib/http/admin-fetch';
import { enderecoFinal } from '@/lib/enderecos/cliente';
import type { obterContextoFechamentoAdministrativo, PreviaFechamentoAdministrativo } from '@/lib/fechamentos/services/fechamento-administrativo.service';
import type { FechamentoAdministrativoInput } from '@/lib/fechamentos/administrativo-schema';
import { fechamentoAdministrativoSchema } from '@/lib/fechamentos/administrativo-schema';
import { erroConvidadosEmpresa, erroConvidadosFechamento } from '@/lib/fechamentos/convidados';
import { AvisoGlobal, ResumoErros } from '@/components/ui/ErrosFormulario';
import { focarPrimeiroErro, type ErroCampo } from '@/lib/ui/erros-formulario';
import { formatarCnpj } from '@/lib/contratos/documento/contratante-pj';
import { MENSAGEM_MODELO_INCOMPATIVEL_PJ } from '@/lib/contratos/modelo-empresa/compatibilidade-pj';

/** ID estável de cada controle (N1/N2) e ordem visual do formulário, para o resumo e o foco no primeiro erro. */
const idFechamento = (campo: string) => `fechamento-${campo}`;
const ORDEM_CAMPOS = ['dataFesta', 'configuracaoId', 'horarioInicio', 'horarioFim', 'convidadosPagantes', 'aniversarianteId', 'responsavelAdicionalId', 'idadeAniversariante', 'temaFesta', 'buffetDefinicao', 'valorCombinado', 'formaPagamento', 'condicaoPixPretendida'];
import { textoPercentualDaForma } from '@/lib/comercial/condicao-pagamento';
import type { RegraPacoteEmpresa } from '@/lib/agenda/disponibilidade';
import { PACOTES_CONTRATAVEIS_V1 } from '@/lib/comercial/pacotes-v1';
import type { DisponibilidadeDataPublica, PeriodoDisponibilidadePublica } from '@/lib/disponibilidade/services/models';
import CalendarioDisponibilidade, { type ConsultaAgendaMes } from '@/components/fechamento/CalendarioDisponibilidade';
import { candidatosDisponiveis, horarioLegadoDoCodigo, periodoDoTurno, rotuloPeriodo } from '@/components/fechamento/periodos';
import { PACOTES_FECHAMENTO_V1 } from '@/components/fechamento/data';
import { aceitaQuantidade, mensagemFalhaAdicionais, pendenciaEscolhas, rotuloUnidade, totalDoAdicional, type AdicionalDaEtapa } from '@/components/fechamento/adicionais-etapa';
import { ENDPOINT_PREPARACOES, MENSAGEM_INCERTO, enviarPreparado, formularioPreparado, preparacaoValida, reconciliar, type Buscador, type DesfechoEnvio, type PreparacaoAplicada, type ResultadoFechamento } from './fechamento-preparacao';
import { concluirFechamento, continuarDepoisDeCriar, criarChaveiro, MENSAGEM_NAO_CONFIRMADO, resultadoValido, rotuloConfirmar, textoFalhaContrato, textoMotivos, type Conclusao } from './fechamento-conclusao';
import { LISTA_CONTRATOS } from './contrato-url';
import styles from './revisao-fechamento.module.css';

type Contexto = Awaited<ReturnType<typeof obterContextoFechamentoAdministrativo>>;
type Horario = DisponibilidadeDataPublica['periodos'][number]['horarios'][number];
type AdicionalDisponivel = AdicionalDaEtapa;
/**
 * Prévia da revisão (servidor, só leitura): sem ela pronta e com horário livre, não há como confirmar. `pedido` é o corpo exato
 * que foi calculado (JSON do formulário validado): se o formulário mudar, a prévia deixa de valer e é recalculada.
 */
/** F2b: desconto da forma e valor do contrato completos (inteiros não negativos, percentual 0–100). */
function pagamentoCompleto(p: unknown): boolean {
    const v = p as Record<string, unknown> | null | undefined;
    const inteiro = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
    return Boolean(v) && inteiro(v!.descontoPercentual) && (v!.descontoPercentual as number) <= 100 && inteiro(v!.descontoCentavos) && inteiro(v!.valorContratoCentavos);
}
type EstadoPrevia = { estado: 'carregando' } | { estado: 'erro'; mensagem: string } | { estado: 'pronta'; data: PreviaFechamentoAdministrativo; pedido: string };
const brl = (centavos: number) => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** Pacote da empresa ativa (id = código do pacote, POCKET ou P_…), como /api/admin/disponibilidade devolve. */
type PacoteDaEmpresa = { id: string; nome: string; convidadosMinimos: number | null; convidadosMaximos: number | null };
/**
 * Pacote do formulário na lista da empresa ativa: mantém se existir; id V1 (preparação do Kidmais) vira o código dela;
 * sem correspondência, `padrao` escolhe o primeiro (valor inicial do formulário) e, senão, deixa vazio para a escolha.
 */
function pacoteNaEmpresa(form: FechamentoAdministrativoInput, lista: PacoteDaEmpresa[] | null | undefined, padrao: boolean) {
    if (!lista || lista.some(p => p.id === form.pacote)) return { form, encontrado: true };
    const doV1 = PACOTES_CONTRATAVEIS_V1.find(p => p.id === form.pacote)?.codigo;
    const correspondente = lista.find(p => p.id === doV1)?.id;
    const pacote = correspondente ?? (padrao ? lista[0]?.id ?? '' : '');
    return { form: pacote === form.pacote ? form : { ...form, pacote }, encontrado: Boolean(correspondente) };
}
const inicial: FechamentoAdministrativoInput = {
    pacote: 'pocket', dataFesta: '', ajusteHorario: '0', horarioInicio: '', horarioFim: '',
    statusDisponibilidade: 'disponivel', convidadosPagantes: 20, buffetDefinicao: 'depois',
    adicionaisSelecionados: [], valorCombinado: '', aniversarianteId: '', idadeAniversariante: '',
    formaPagamento: 'pix_avista',
};
const buffet = [
    ['buffetSalgados', 'Salgados'], ['buffetBebidas', 'Bebidas'], ['buffetDoces', 'Doces'], ['buffetBolo', 'Bolo'],
    ['buffetOutros', 'Outras preferências'], ['buffetLembrancinha', 'Lembrancinha'], ['buffetEmpratado', 'Empratado'], ['buffetBombom', 'Bombom'],
] as const;

export default function FechamentoAdminWizard({ clienteId, rascunho, pedido }: { clienteId: string; rascunho?: string; pedido?: {data:string;convidados?:number} }) {
    const router = useRouter();
    const [contexto, setContexto] = useState<Contexto | null>(null);
    const [form, setForm] = useState({...inicial, dataFesta: pedido?.data ?? inicial.dataFesta, convidadosPagantes: pedido?.convidados ?? inicial.convidadosPagantes});
    const [adicionaisDisponiveis,setAdicionaisDisponiveis]=useState<AdicionalDisponivel[]|null>(null);
    const [falhaAdicionais,setFalhaAdicionais]=useState<string|undefined>(undefined);
    const [horarios, setHorarios] = useState<Horario[]>([]);
    // Horários configurados da data escolhida (qualquer quantidade, por configuracaoId).
    const [periodos, setPeriodos] = useState<PeriodoDisponibilidadePublica[]>([]);
    // Agenda da empresa comprovada pela sessão (062): unidades vêm do servidor; a escolhida é o recurso consultado.
    const [unidades, setUnidades] = useState<Array<{ id: string; nome: string }>>([]);
    const unidadeId = form.estabelecimentoId ?? '';
    const [erro, setErro] = useState('');
    const [enviando, setEnviando] = useState(false);
    const [revisando, setRevisando] = useState(false);
    const [tentouRevisar, setTentouRevisar] = useState(false);
    const revisaoRef = useRef<HTMLDivElement>(null);
    const edicaoRef = useRef<HTMLFieldSetElement>(null);
    /**
     * F3a-1: depois de criado. GERANDO/ABRINDO: contrato em geração ou abrindo; FALHOU: fechamento criado e contrato não
     * gerado (motivo do servidor, "Tentar gerar de novo"); APROVACAO: aguardando aprovação; CRIADO: estado inesperado.
     */
    const [conclusao, setConclusao] = useState<{ etapa: 'GERANDO' | 'ABRINDO' | 'FALHOU' | 'APROVACAO' | 'CRIADO'; fechamento: ResultadoFechamento; erro?: string; motivos?: readonly string[] } | null>(null);
    /** Criação sem resposta confirmada: formulário travado; "Tentar de novo" reenvia o MESMO pedido com a MESMA chave. */
    const [criacaoIncerta, setCriacaoIncerta] = useState(false);
    const criacaoPendente = useRef<{ corpo: object; visto: number; motivos: readonly string[] } | null>(null);
    const motivosEnviados = useRef<readonly string[]>([]);
    /** Chave da intenção por pedido (só memória): a mesma enquanto o pedido não muda. */
    const chaveiro = useRef(criarChaveiro(() => globalThis.crypto.randomUUID()));
    /** Saiu da tela: nenhum estado, navegação ou pedido novo depois disso. */
    const montado = useRef(false);
    // Pacotes da empresa ativa: undefined = carregando; null = dona da agenda pública (catálogo V1, regras da Kidmais);
    // lista = pacotes dela (inclusive os de "Novo pacote"), com as regras de disponibilidade de cada um.
    const [pacotesEmpresa, setPacotesEmpresa] = useState<PacoteDaEmpresa[] | null | undefined>(undefined);
    const [regrasEmpresa, setRegrasEmpresa] = useState<Record<string, RegraPacoteEmpresa[]> | null>(null);
    const pacotesEmpresaRef = useRef<PacoteDaEmpresa[] | null | undefined>(undefined);
    // F1 (09/12/2026): na dona, os pacotes extras dela (P_…) depois dos sete V1, com as regras de cada um.
    const [extrasDona, setExtrasDona] = useState<{ pacotes: PacoteDaEmpresa[]; regras: Record<string, RegraPacoteEmpresa[]> }>({ pacotes: [], regras: {} });
    const formAlterado = useRef(false);
    const consultando = useRef(0);
    const envioEmCurso = useRef(false);
    const endpoint = `/api/admin/clientes/${encodeURIComponent(clienteId)}/fechamentos`;

    // Preparação do Kidmais (opcional): só a referência opaca; o envio oficial a confere e consome no servidor.
    const [preparacao, setPreparacao] = useState<PreparacaoAplicada | null>(null);
    const [semPreparacao, setSemPreparacao] = useState(false);
    const [erroPreparacao, setErroPreparacao] = useState(false);
    const [avisoPreparacao, setAvisoPreparacao] = useState('');
    /** Resultado incerto ainda não reconciliado: nenhuma nova criação até o servidor confirmar o que aconteceu. */
    const [incerto, setIncerto] = useState(false);
    const [previa, setPrevia] = useState<EstadoPrevia | null>(null);
    /** Total de tabela (centavos) visto antes de o servidor recusar com TOTAL_TABELA_MUDOU: mostra "antes × agora". */
    const [valorMudou, setValorMudou] = useState<number | null>(null);
    /** PREPARACAO_PRECO_ALTERADO: o preço da preparação não chega à tela, então não há "antes" a mostrar; só a conta atual. */
    const [precoDaPreparacaoMudou, setPrecoDaPreparacaoMudou] = useState(false);
    /** F2b: 409 REGRAS_PAGAMENTO_MUDARAM — o desconto da forma de pagamento mudou desde a revisão; nada foi criado. */
    const [descontoMudou, setDescontoMudou] = useState(false);
    const consultaPrevia = useRef(0);

    useEffect(() => { montado.current = true; return () => { montado.current = false; }; }, []);
    useEffect(() => {
        let ativo = true;
        void adminFetch(endpoint).then(async response => {
            const body = await response.json();
            if (!response.ok || !body.ok) throw Error(body.erro ?? 'Não foi possível carregar o cliente.');
            if (ativo) setContexto(body.data);
        }).catch(error => { if (ativo) setErro(error instanceof Error ? error.message : 'Falha ao carregar cliente.'); });
        return () => { ativo = false; };
    }, [endpoint]);

    // Preparação do Kidmais: lida pela rota da IA (somente leitura). Indisponível ⇒ formulário vazio, como sempre.
    useEffect(() => {
        if (!rascunho) return;
        let ativo = true;
        void adminFetch(ENDPOINT_PREPARACOES, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acao: 'abrir', clienteId, operacaoId: rascunho }) })
            .then(async response => {
                const body = await response.json();
                const p = preparacaoValida(body?.data);
                if (!ativo) return;
                if (!response.ok || !body.ok || !p) return setAvisoPreparacao(typeof body?.erro === 'string' ? body.erro : 'A preparação do Kidmais não está disponível. Preencha o formulário normalmente.');
                if (!p.disponivel) return setAvisoPreparacao(p.motivo);
                const aplicada = formularioPreparado(inicial, p);
                const naEmpresa = pacoteNaEmpresa(aplicada.form, pacotesEmpresaRef.current, false);
                formAlterado.current = true;
                setForm(naEmpresa.form);
                if (!naEmpresa.encontrado) setAvisoPreparacao('O pacote da preparação não existe nesta empresa. Escolha um pacote antes de continuar.');
                setPreparacao(aplicada);
                void selecionarData(aplicada.form.dataFesta, { horarioBase: aplicada.form.horarioBase }, aplicada.horarioDesejado, aplicada.form.pacote);
            }).catch(() => { if (ativo) setAvisoPreparacao('A preparação do Kidmais não está disponível. Preencha o formulário normalmente.'); });
        return () => { ativo = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- uma vez por preparação; selecionarData usa só os argumentos
    }, [clienteId, rascunho]);

    useEffect(()=>{
        if(!form.dataFesta || !form.pacote || !form.convidadosPagantes)return;
        const controller=new AbortController();
        // Rota com Tenant Context: pacote, preços e adicionais da empresa comprovada pela sessão.
        const url=`/api/admin/fechamentos/adicionais?pacote=${encodeURIComponent(form.pacote)}&data=${encodeURIComponent(form.dataFesta)}&convidados=${form.convidadosPagantes}`;
        void adminFetch(url,{signal:controller.signal})
          .then(async r=>{if(!r.ok){const corpo=await r.json().catch(()=>null) as {codigo?:string}|null;throw Object.assign(Error(),{codigo:corpo?.codigo});}return r.json();})
          .then(body=>{
            const disponiveis=body.adicionais as AdicionalDisponivel[];
            setAdicionaisDisponiveis(disponiveis);
            setFalhaAdicionais(undefined);
            setForm(atual=>({...atual,adicionaisSelecionados:atual.adicionaisSelecionados.filter(id=>disponiveis.some(a=>a.id===id))}));
          }).catch((falha:{codigo?:string})=>{if(controller.signal.aborted)return;setAdicionaisDisponiveis(null);setFalhaAdicionais(mensagemFalhaAdicionais(falha?.codigo,true));});
        return ()=>controller.abort();
    },[form.pacote,form.dataFesta,form.convidadosPagantes]);

    /** Pacote escolhido para validação e resumo: V1 da dona = catálogo (regras da Kidmais); extras da dona e demais = dados da empresa. */
    function pacoteEscolhido(id: string) {
        if (!pacotesEmpresa) {
            const v1 = PACOTES_FECHAMENTO_V1.find(p => p.id === id);
            if (v1) return { nome: v1.nome, minPagantes: v1.minPagantes, maxPagantes: v1.maxPagantes, erro: (n: number) => erroConvidadosFechamento(n, v1) };
        }
        const p = (pacotesEmpresa ?? extrasDona.pacotes).find(x => x.id === id);
        if (!p) return undefined;
        const limites = { nome: p.nome, minPagantes: p.convidadosMinimos ?? 1, maxPagantes: p.convidadosMaximos ?? 150, limiteCadastrado: p.convidadosMaximos !== null };
        return { ...limites, erro: (n: number) => erroConvidadosEmpresa(n, limites) };
    }
    function campo<K extends keyof FechamentoAdministrativoInput>(key: K, value: FechamentoAdministrativoInput[K]) {
        setForm(atual => ({ ...atual, [key]: value }));
    }
    function limparAgenda() {
        consultando.current++;
        setHorarios([]);
        setPeriodos([]);
        setForm(atual => ({ ...atual, dataFesta: '', horarioInicio: '', horarioFim: '' }));
    }
    /** Horário configurado escolhido; horarioBase (legado almoco/noite) só acompanha TURNO_1/TURNO_2. */
    function horarioDoPeriodo(periodo: Pick<PeriodoDisponibilidadePublica, 'configuracaoId' | 'codigo'> | undefined) {
        return { configuracaoId: periodo?.configuracaoId, horarioBase: horarioLegadoDoCodigo(periodo?.codigo) || undefined };
    }
    const agendaAdmin = useCallback(async (parametros: Record<string, string>) => {
        const query = new URLSearchParams(unidadeId ? { ...parametros, unidadeId } : parametros);
        const response = await adminFetch(`/api/admin/disponibilidade?${query}`, { cache: 'no-store' });
        const body = await response.json();
        if (!response.ok) throw Error(body.erro ?? 'Falha ao consultar disponibilidade.');
        setUnidades(body.unidades ?? []);
        if ('pacotes' in body) {
            const lista: PacoteDaEmpresa[] | null = body.pacotes ?? null;
            pacotesEmpresaRef.current = lista;
            setPacotesEmpresa(lista);
            setRegrasEmpresa(body.regrasPacotes ?? null);
            setExtrasDona(lista === null ? { pacotes: body.pacotesExtras ?? [], regras: body.regrasExtras ?? {} } : { pacotes: [], regras: {} });
            // Valor inicial ('pocket') vira o primeiro pacote da empresa; o que a pessoa ou a preparação escolheu, só se existir.
            setForm(atual => {
                const naEmpresa = pacoteNaEmpresa(atual, lista, !formAlterado.current);
                // Preparação aplicada antes da lista: o pacote dela pode não existir nesta empresa (mesmo aviso da preparação).
                if (formAlterado.current && !naEmpresa.encontrado && naEmpresa.form.pacote === '' && atual.pacote !== '') {
                    setAvisoPreparacao('O pacote da preparação não existe nesta empresa. Escolha um pacote antes de continuar.');
                }
                return naEmpresa.form;
            });
        }
        return body as { dias: DisponibilidadeDataPublica[] | null; pacoteOverrides?: []; descontos?: [] };
    }, [unidadeId]);
    // Parecer do Astra (P2): horário livre com a duração do pacote (lida no servidor); trocar o pacote limpa a agenda.
    const consultarMes = useCallback<ConsultaAgendaMes>(async (inicio, fim) => {
        const body = await agendaAdmin({ inicio, fim, pacote: form.pacote });
        return { dias: body.dias ?? [], comercial: { pacoteOverrides: body.pacoteOverrides ?? [], descontos: body.descontos ?? [] } };
    }, [agendaAdmin, form.pacote]);
    /**
     * Consulta a data e escolhe o horário configurado: pelo configuracaoId; senão pelo legado almoco/noite (preparação
     * do Kidmais); senão o primeiro com início livre. Os candidatos vêm da agenda (tolerância/passo de cada horário).
     */
    async function selecionarData(data: string, alvo: Pick<FechamentoAdministrativoInput, 'configuracaoId' | 'horarioBase'> = { configuracaoId: form.configuracaoId, horarioBase: form.horarioBase }, preferido: string | null = null, pacote: string = form.pacote) {
        if (!data) return limparAgenda();
        const sequencia = ++consultando.current;
        setHorarios([]);
        setErro('');
        setForm(atual => ({ ...atual, dataFesta: data, horarioInicio: '', horarioFim: '' }));
        try {
            const dia = (await agendaAdmin({ data, pacote })).dias?.[0];
            if (!dia) throw Error('Falha ao consultar disponibilidade.');
            // 2c-2: almoço/noite (preparação da IA, links antigos) resolvidos nos horários da empresa.
            const doTurno = alvo.horarioBase ? periodoDoTurno(dia.periodos, alvo.horarioBase) : undefined;
            const periodo = alvo.configuracaoId ? dia.periodos.find(p => p.configuracaoId === alvo.configuracaoId)
                : doTurno ? doTurno
                : dia.periodos.find(p => candidatosDisponiveis(p).length > 0) ?? dia.periodos[0];
            const opcoes = candidatosDisponiveis(periodo);
            if (sequencia !== consultando.current) return;
            setPeriodos(dia.periodos);
            setHorarios(opcoes);
            if (periodo) setForm(atual => ({ ...atual, ...horarioDoPeriodo(periodo) }));
            // Horário citado na conversa: só pré-seleciona se estiver entre os disponíveis agora (nunca força).
            const desejado = preferido ? opcoes.find(h => h.inicio === preferido) : undefined;
            if (desejado) setForm(atual => ({ ...atual, horarioInicio: desejado.inicio, horarioFim: desejado.fim, ajusteHorario: String(desejado.ajusteMinutos) }));
            if (!opcoes.length) throw Error('Horário não disponível. Escolha outra data.');
        } catch (error) { if (sequencia === consultando.current) setErro(error instanceof Error ? error.message : 'Falha de disponibilidade.'); }
    }
    async function concluir(event: FormEvent) {
        event.preventDefault();
        // Incerto: só "Verificar de novo" (reconciliação) libera outra tentativa.
        if (envioEmCurso.current || conclusao || incerto || criacaoIncerta) return;
        setTentouRevisar(true);
        if (pendencias.length) {
            // N1/N2: sem mensagem no topo; o resumo fica junto do botão e o primeiro campo pendente recebe rolagem e foco
            // (a edição é reaberta antes, se o operador estava na revisão).
            setErro('');
            if (revisando) setRevisando(false);
            focarPrimeiroErro(errosLista, { resumoId: 'fechamento-erros' });
            return;
        }
        if (!revisando) {
            setErro('');
            setRevisando(true);
            setValorMudou(null); setPrecoDaPreparacaoMudou(false);
            void carregarPrevia();
            requestAnimationFrame(() => { revisaoRef.current?.focus(); revisaoRef.current?.scrollIntoView({ block: 'start' }); });
            return;
        }
        // Sem a conta conferida pelo servidor (carregando, erro ou horário ocupado), não confirma às cegas. A prévia vale só
        // para o pedido exato que foi calculado: formulário diferente ⇒ recalcula e não envia.
        const atual = fechamentoAdministrativoSchema.safeParse(form);
        if (previa?.estado === 'pronta' && (!atual.success || previa.pedido !== JSON.stringify(atual.data))) { void carregarPrevia(); return; }
        const visto = previa?.estado === 'pronta' && previa.data.horario.situacao === 'LIVRE' ? previa.data.conta?.totalTabelaCentavos : undefined;
        if (visto === undefined || !atual.success) return;
        envioEmCurso.current = true;
        setEnviando(true);
        setErro('');
        try {
            if(adicionaisDisponiveis===null)throw Error(falhaAdicionais ?? 'Não foi possível consultar os adicionais deste pacote.');
            const pacote = pacoteEscolhido(form.pacote);
            if (!pacote) throw Error('Escolha um pacote desta empresa.');
            const mensagem = pacote.erro(form.convidadosPagantes);
            if (mensagem) throw Error(mensagem);
            // Com a preparação (com ou sem as conferências dela): o MESMO envio oficial pela rota da IA, sempre com a
            // operação como âncora; resultado incerto é reconciliado antes de qualquer nova tentativa.
            // O total de tabela visto vai junto: o servidor recalcula e, se mudou, recusa sem gravar (409 TOTAL_TABELA_MUDOU).
            // F2b: o percentual do desconto da forma que a revisão mostrou também vai; se a regra mudou, 409 sem gravar.
            const descontoVisto = previa?.estado === 'pronta' ? previa.data.pagamento?.descontoPercentual : undefined;
            const somaVista = previa?.estado === 'pronta' && previa.data.pagamento ? previa.data.pagamento.somaDescontoDia === true : undefined;
            const finalVisto = previa?.estado === 'pronta' ? previa.data.pagamento?.valorContratoCentavos : undefined;
            const pedido = { ...atual.data, totalTabelaVistoCentavos: visto, descontoFormaPagamentoExibido: descontoVisto, somaDescontoDiaExibida: somaVista, valorFinalExibidoCentavos: finalVisto };
            const motivos = previa?.estado === 'pronta' ? previa.data.motivosRevisao : [];
            if (preparacao) {
                // Motivos do pedido ENVIADO: "Verificar de novo" usa estes, não os da prévia aberta depois (pode ter mudado).
                motivosEnviados.current = motivos;
                const desfecho = await enviarPreparado(adminFetch as unknown as Buscador, { clienteId, referencia: preparacao.referencia, formulario: pedido, semPreparacao });
                if (!montado.current) return;
                if (desfecho.tipo === 'RECUSADO' && desfecho.codigo === 'TOTAL_TABELA_MUDOU') return valorDaTabelaMudou(visto);
                if (desfecho.tipo === 'RECUSADO' && desfecho.codigo === 'REGRAS_PAGAMENTO_MUDARAM') return descontoDaFormaMudou();
                await aplicarDesfecho(desfecho, motivos);
                // Preço da preparação desatualizado: nada foi criado. Recalcula e mostra só a conta atual (o preço da preparação
                // não chega à tela: sem "antes") e mantém a escolha do operador: continuar com a preparação ou, explicitamente,
                // "Enviar sem a preparação".
                if (desfecho.tipo === 'RECUSADO' && desfecho.codigo === 'PREPARACAO_PRECO_ALTERADO') precoDaPreparacaoAlterado();
                return;
            }
            // F3a-1: a chave da intenção vale para este pedido (sem o total visto); repetir o mesmo pedido nunca cria outro.
            await enviarAoPainel({ ...pedido, chaveIntencao: chaveiro.current.para(JSON.stringify(atual.data)) }, visto, motivos);
        } catch (error) { if (montado.current) setErro(error instanceof Error ? error.message : 'Não foi possível concluir.'); }
        finally { envioEmCurso.current = false; if (montado.current) setEnviando(false); }
    }

    /** Envio direto pelo endpoint do painel e, se o fechamento sai pronto para contrato, a geração na sequência. */
    async function enviarAoPainel(corpo: object, visto: number, motivos: readonly string[]) {
        const fim = await concluirFechamento(adminFetch as unknown as Buscador, { endpoint, corpo, ativo: () => montado.current,
            aoGerar: fechamento => setConclusao({ etapa: 'GERANDO', fechamento }) });
        if (!montado.current) return;
        // Com criação incerta pendente, só destrava o que prova o destino da primeira tentativa: o fechamento devolvido
        // (qualquer conclusão), VALOR_MUDOU ou DESCONTO_MUDOU (o serviço só recusa o total e o desconto vistos depois de buscar a chave). RECUSADO nunca
        // destrava: a recusa pode vir antes da busca da chave (CSRF, papel, cliente) e só esclarece a repetição. Sem
        // pendente (primeira tentativa) não há trava, e a recusa só mostra o motivo. NAO_ENVIADO, NAO_CONFIRMADO e SESSAO
        // também mantêm o pendente (corpo e chave) e a trava.
        const destravar = () => { criacaoPendente.current = null; setCriacaoIncerta(false); };
        switch (fim.tipo) {
            case 'VALOR_MUDOU': destravar(); return valorDaTabelaMudou(visto);
            case 'DESCONTO_MUDOU': destravar(); return descontoDaFormaMudou();
            case 'SESSAO': router.replace('/admin/login'); return setErro('Sessão expirada. Faça login novamente.');
            case 'RECUSADO': return setErro(fim.erro);
            case 'NAO_ENVIADO': return setErro(fim.erro);
            case 'NAO_CONFIRMADO': criacaoPendente.current ??= { corpo, visto, motivos }; setErro(''); return setCriacaoIncerta(true);
            default: destravar(); return aplicarConclusao(fim, motivos);
        }
    }
    async function tentarCriarDeNovo() {
        const pendente = criacaoPendente.current;
        if (!pendente || envioEmCurso.current) return;
        envioEmCurso.current = true; setEnviando(true);
        try { await enviarAoPainel(pendente.corpo, pendente.visto, pendente.motivos); }
        finally { envioEmCurso.current = false; if (montado.current) setEnviando(false); }
    }
    /** Fechamento já existe (painel ou preparação do Kidmais): gera o contrato quando ele está pronto para isso. */
    async function seguirDepoisDeCriar(fechamento: ResultadoFechamento, motivos: readonly string[]) {
        const fim = await continuarDepoisDeCriar(adminFetch as unknown as Buscador, fechamento, { ativo: () => montado.current,
            aoGerar: f => setConclusao({ etapa: 'GERANDO', fechamento: f }) });
        if (montado.current) aplicarConclusao(fim, motivos);
    }
    function aplicarConclusao(fim: Conclusao, motivos: readonly string[]) {
        switch (fim.tipo) {
            case 'CONTRATO': setConclusao({ etapa: 'ABRINDO', fechamento: fim.fechamento }); return router.replace(fim.url);
            case 'CONTRATO_FALHOU': return setConclusao({ etapa: 'FALHOU', fechamento: fim.fechamento, erro: fim.erro });
            case 'SESSAO_NO_CONTRATO':
                setConclusao({ etapa: 'FALHOU', fechamento: fim.fechamento, erro: 'Sessão expirada. Faça login novamente.' });
                return router.replace('/admin/login');
            case 'APROVACAO': return setConclusao({ etapa: 'APROVACAO', fechamento: fim.fechamento, motivos });
            case 'CRIADO': return setConclusao({ etapa: 'CRIADO', fechamento: fim.fechamento });
            case 'INTERROMPIDO': return;
        }
    }
    /** Contrato recusado ou sem resposta: tenta de novo sem recriar o fechamento (a geração devolve o contrato existente). */
    async function tentarGerarDeNovo() {
        if (conclusao?.etapa !== 'FALHOU' || envioEmCurso.current) return;
        envioEmCurso.current = true; setEnviando(true);
        try { await seguirDepoisDeCriar(conclusao.fechamento, []); }
        finally { envioEmCurso.current = false; if (montado.current) setEnviando(false); }
    }

    /** Conta de tabela, revisão e horário pelo servidor (rota só leitura), com o mesmo formulário que será enviado. */
    async function carregarPrevia() {
        const sequencia = ++consultaPrevia.current;
        setPrevia({ estado: 'carregando' });
        try {
            const parsed = fechamentoAdministrativoSchema.safeParse(form);
            if (!parsed.success) throw Error('Confira os campos obrigatórios, horário e condição de pagamento.');
            const pedido = JSON.stringify(parsed.data);
            const response = await adminFetch(`${endpoint}/previa`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: pedido });
            const body = await response.json().catch(() => null);
            if (response.status === 401) {
                router.replace('/admin/login');
                throw Error('Sessão expirada. Faça login novamente.');
            }
            if (!response.ok || !body?.ok) throw Error(typeof body?.erro === 'string' ? body.erro : 'Tente de novo em instantes.');
            // F2b (Astra r1): horário livre sem o valor do contrato completo não vale como prévia: sem ele não se confirma às cegas.
            if (body.data?.horario?.situacao === 'LIVRE' && !pagamentoCompleto(body.data.pagamento)) throw Error('O valor do contrato não veio completo.');
            if (sequencia === consultaPrevia.current) setPrevia({ estado: 'pronta', data: body.data, pedido });
        } catch (error) {
            if (sequencia === consultaPrevia.current) setPrevia({ estado: 'erro', mensagem: error instanceof Error ? error.message : 'Tente de novo em instantes.' });
        }
    }
    /** O total de tabela mudou entre a conferência e a criação: nada foi gravado; mostra antes × agora e pede nova confirmação. */
    function valorDaTabelaMudou(antes: number) {
        setValorMudou(antes); setPrecoDaPreparacaoMudou(false); setDescontoMudou(false);
        void carregarPrevia();
    }
    /** F2b: o desconto da forma de pagamento mudou entre a revisão e a criação: nada foi gravado; recalcula e pede nova confirmação. */
    function descontoDaFormaMudou() {
        setValorMudou(null); setPrecoDaPreparacaoMudou(false); setDescontoMudou(true);
        void carregarPrevia();
    }
    function precoDaPreparacaoAlterado() {
        setValorMudou(null); setPrecoDaPreparacaoMudou(true); setDescontoMudou(false);
        void carregarPrevia();
    }
    async function aplicarDesfecho(d: DesfechoEnvio, motivos: readonly string[]) {
        // F3a-1: o criado da preparação/reconciliação passa pela mesma validação do envio direto (id UUID e status);
        // inválido é incerto: nada de contrato, e "Verificar de novo" reconcilia pela operação.
        if (d.tipo === 'CRIADO') {
            const criado = resultadoValido(d.data);
            if (!criado) return aplicarDesfecho({ tipo: 'INCERTO', erro: MENSAGEM_INCERTO }, motivos);
            setIncerto(false);
            return seguirDepoisDeCriar(criado, motivos);
        }
        setIncerto(d.tipo === 'INCERTO');
        if (d.tipo === 'SESSAO') {
            // A resposta 401 foi lida antes, e a aba chegou ao estado final da troca de host depois: a tela fica.
            if (enderecoFinal()) return setErro(AVISO_ENDERECO_MUDOU);
            router.replace('/admin/login');
            return setErro('Sessão expirada. Faça login novamente.');
        }
        if (d.tipo === 'RECUSADO' && d.daPreparacao) setErroPreparacao(true);
        setErro(d.erro);
    }
    async function verificarDeNovo() {
        if (!preparacao || envioEmCurso.current) return;
        envioEmCurso.current = true; setEnviando(true);
        try {
            const desfecho = await reconciliar(adminFetch as unknown as Buscador, clienteId, preparacao.referencia.operacaoId);
            if (montado.current) await aplicarDesfecho(desfecho, motivosEnviados.current);
        }
        finally { envioEmCurso.current = false; if (montado.current) setEnviando(false); }
    }

    const validacao = fechamentoAdministrativoSchema.safeParse(form);
    const errosCampos: Record<string, string> = {};
    if (!validacao.success) for (const falha of validacao.error.issues) {
        const nome = String(falha.path[0]);
        errosCampos[nome] = nome === 'aniversarianteId' ? 'Selecione um aniversariante cadastrado.' : nome === 'horarioInicio' || nome === 'horarioFim' ? 'Selecione um horário disponível.' : nome === 'configuracaoId' ? 'Selecione o horário da festa.' : nome === 'dataFesta' ? 'Selecione a data completa no calendário.' : nome === 'valorCombinado' ? 'Informe o valor comercial proposto.' : 'Confira este campo.';
    }
    const pacoteAtual = pacoteEscolhido(form.pacote);
    const convidadosErro = pacoteAtual ? pacoteAtual.erro(form.convidadosPagantes) : 'Escolha um pacote desta empresa.';
    if (convidadosErro) errosCampos.convidadosPagantes = convidadosErro;
    const pendenciasAdicionais = adicionaisDisponiveis === null ? [falhaAdicionais ?? 'Aguardando consulta dos adicionais.'] : form.adicionaisSelecionados.map(id => { const a = adicionaisDisponiveis.find(x => x.id === id); return a ? pendenciaEscolhas(a, form.adicionaisEscolhas?.[id] ?? []) : null; }).filter((p): p is string => Boolean(p));
    const pendencias = [...new Set(Object.values(errosCampos)), ...pendenciasAdicionais];
    const errosLista: ErroCampo[] = [
        ...Object.entries(errosCampos).sort(([a], [b]) => (ORDEM_CAMPOS.indexOf(a) + 1 || 99) - (ORDEM_CAMPOS.indexOf(b) + 1 || 99)).map(([campo, mensagem]) => ({ campo: idFechamento(campo), mensagem })),
        ...pendenciasAdicionais.map(mensagem => ({ campo: '', mensagem })),
    ];
    const nomeAniversariante = contexto?.aniversariantes.find(a => a.id === form.aniversarianteId)?.nome;
    const modeloBloqueiaPj = Boolean(contexto?.modeloIncompativelPj?.length);
    const pagamentoNome = form.formaPagamento === 'pix_avista' ? 'PIX à vista' : form.formaPagamento === 'pix_parcelado' ? 'PIX parcelado' : 'Cartão Cielo';
    function erroCampo(campo: string) { return tentouRevisar && errosCampos[campo] ? <small id={`pendencia-${campo}`} className={styles.error}>{errosCampos[campo]}</small> : null; }
    function acessibilidade(campo: string) {
        const rotulos: Record<string, string> = { configuracaoId: 'Horário da festa', horarioInicio: 'Horário disponível', convidadosPagantes: 'Convidados pagantes', aniversarianteId: 'Aniversariante', responsavelAdicionalId: 'Responsável adicional (opcional)', idadeAniversariante: 'Idade no evento (opcional)', temaFesta: 'Tema', buffetDefinicao: 'Buffet', valorCombinado: 'Valor comercial proposto (R$)', formaPagamento: 'Forma de pagamento pretendida' };
        return { id: idFechamento(campo), 'aria-label': rotulos[campo], 'aria-invalid': tentouRevisar && Boolean(errosCampos[campo]), 'aria-describedby': tentouRevisar && errosCampos[campo] ? `pendencia-${campo}` : undefined };
    }
    const resumo = <dl>
        <div><dt>Cliente</dt><dd>{contexto?.cliente.nomeCompleto}</dd></div>
        <div><dt>Festa</dt><dd>{nomeAniversariante || 'Aniversariante pendente'}{form.idadeAniversariante !== '' ? ` · ${form.idadeAniversariante} ano(s)` : ''}</dd></div>
        <div><dt>Data e horário</dt><dd>{form.dataFesta ? form.dataFesta.split('-').reverse().join('/') : 'Data pendente'} · {form.horarioInicio ? `${form.horarioInicio}–${form.horarioFim}` : 'Horário pendente'}</dd></div>
        <div><dt>Pacote e convidados</dt><dd>{pacoteAtual?.nome} · {form.convidadosPagantes} convidados pagantes</dd></div>
        <div><dt>Tema</dt><dd>{form.temaFesta?.trim() || 'Não informado'}</dd></div>
        <div><dt>Pagamento pretendido</dt><dd>{pagamentoNome}</dd></div>
    </dl>;
    // Quadro único da revisão: conta aberta da tabela (servidor), valor combinado, aprovação e horário.
    const pedidoAtual = validacao.success ? JSON.stringify(validacao.data) : null;
    /** Prévia calculada para outro pedido (o formulário mudou depois): não vale; o efeito abaixo recalcula. */
    const previaVencida = previa?.estado === 'pronta' && previa.pedido !== pedidoAtual;
    const pronta = previa?.estado === 'pronta' && !previaVencida ? previa.data : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recalcula só quando o pedido muda na revisão; carregarPrevia lê o formulário atual.
    useEffect(() => { if (revisando && previaVencida) void carregarPrevia(); }, [revisando, previaVencida, pedidoAtual]);
    const conta = pronta?.conta ?? null;
    /** Só enquanto a requisição da prévia está em curso (ou vai começar); resposta definitiva sem conta = valor indisponível. */
    const calculando = !previa || previa.estado === 'carregando' || previaVencida;
    const podeConfirmar = Boolean(pronta && pronta.horario.situacao === 'LIVRE' && conta);
    const diferenca = pronta?.diferencaCentavos ?? 0;
    const pagamento = pronta?.pagamento ?? null;
    const quadroValores = <section className={styles.card} aria-label="Valores e pagamento"><h2>Valores e pagamento</h2>
        {valorMudou !== null && <div role="alert"><p><strong>O valor mudou</strong></p><p>Antes: {brl(valorMudou)} · Agora: {conta ? brl(conta.totalTabelaCentavos) : calculando ? 'calculando…' : 'valor indisponível'}</p><p>Nada foi criado. Confira a conta abaixo e confirme de novo.</p></div>}
        {descontoMudou && <div role="alert"><p><strong>O desconto mudou</strong></p><p>O desconto desta forma de pagamento mudou. Confira o novo valor e confirme de novo.</p></div>}
        {precoDaPreparacaoMudou && <div role="alert"><p><strong>O valor mudou</strong></p><p>O valor mudou desde que este atendimento foi preparado. Confira a conta abaixo antes de decidir.</p></div>}
        {calculando ? <p role="status">Calculando o valor…</p>
            : previa.estado === 'erro' ? <div role="alert"><p>Não foi possível calcular o valor. {previa.mensagem}</p><p>Sem o valor calculado, o fechamento não pode ser criado.</p><button type="button" onClick={() => void carregarPrevia()}>Tentar de novo</button></div>
            : !conta ? <p role="alert">Horário ocupado: {previa.data.horario.mensagem ?? 'este horário não está mais livre.'} Volte e escolha outro horário.</p>
            : <><dl>
                <div><dt>Valor do pacote</dt><dd>{brl(conta.valorBaseCentavos)}</dd></div>
                {conta.minimoFaturavelAplicado && <div><dt>Convidados cobrados</dt><dd>{conta.convidadosFaturados} (mínimo do pacote)</dd></div>}
                {conta.descontoCentavos > 0 && <div><dt>Desconto de {conta.descontoPercentual.toLocaleString('pt-BR')}%{conta.descontoTitulo ? ` (${conta.descontoTitulo})` : ''}</dt><dd>− {brl(conta.descontoCentavos)}</dd></div>}
                {conta.adicionais.map(a => <div key={a.nome}><dt>{a.nome}{a.quantidade > 1 ? ` × ${a.quantidade}` : ''}</dt><dd>{brl(a.totalCentavos)}</dd></div>)}
                <div><dt><strong>Total de tabela</strong></dt><dd><strong>{brl(conta.totalTabelaCentavos)}</strong></dd></div>
                {diferenca !== 0 && pronta?.valorPropostoCentavos != null && <div><dt>Valor combinado</dt><dd>{brl(pronta.valorPropostoCentavos)} ({diferenca > 0 ? '+' : '−'} {brl(Math.abs(diferenca))} em relação à tabela)</dd></div>}
                {/* F2b: o desconto da forma de pagamento (regra da empresa) sai do valor combinado ou da tabela; é o valor do contrato. */}
                {pagamento && pagamento.descontoPercentual > 0 && <div><dt>Desconto {pagamentoNome} {textoPercentualDaForma({ descontoFormaPagamentoPercentual: pagamento.descontoPercentual, valorDescontoFormaPagamento: pagamento.descontoCentavos / 100, baseDescontoFormaPagamento: pagamento.baseDescontoCentavos === undefined ? undefined : pagamento.baseDescontoCentavos / 100 }, v => brl(Math.round(v * 100)))}</dt><dd>− {brl(pagamento.descontoCentavos)}</dd></div>}
                {pagamento && <div><dt><strong>{pronta?.revisaoComercial === 'EXIGIDA' ? 'Valor do contrato (se aprovado como está)' : 'Valor do contrato'}</strong></dt><dd><strong>{brl(pagamento.valorContratoCentavos)}</strong></dd></div>}
            </dl>
            {pronta?.motivosRevisao.includes('NEGOCIACAO') && <p>O valor combinado é diferente da tabela: o fechamento vai para aprovação.</p>}
            {pronta?.motivosRevisao.includes('PIX_PARCELADO') && <p>A condição de pagamento precisa de aprovação.</p>}
            <p>Horário: livre.</p></>}
        <p>Pagamento pretendido: {pagamentoNome}</p>{form.formaPagamento === 'pix_parcelado' && <p>Entrada pretendida: {form.condicaoPixPretendida?.entrada ?? 'Não informada'} · Parcela pretendida: {form.condicaoPixPretendida?.valorParcela ?? 'Não informada'} · Quantidade: {form.condicaoPixPretendida?.quantidadeParcelas ?? 'Não informada'}</p>}
    </section>;
    if (!contexto) return <main className={styles.page}><p role={erro ? 'alert' : 'status'}>{erro || 'Carregando cliente autorizado…'}</p></main>;
    if (contexto.redirecionadoDe) return <main><h1>Cadastro mesclado</h1><p>Confira o cadastro principal antes de iniciar: {contexto.cliente.nomeCompleto}.</p><Link href={`/admin/clientes/${contexto.cliente.id}/fechamento`}>Abrir cliente principal</Link></main>;
    if (conclusao) {
        const { etapa, fechamento } = conclusao;
        const urlRevisao = `/admin/fechamentos/${encodeURIComponent(fechamento.fechamentoId)}/revisao`;
        const crm = <Link href={`/clientes/${clienteId}?tab=eventos`}>Ver contratação no CRM</Link>;
        if (etapa === 'GERANDO' || etapa === 'ABRINDO') return <main className={styles.page}><h1>Fechamento criado</h1><p role="status">{etapa === 'GERANDO' ? 'Gerando o contrato…' : 'Abrindo o contrato…'}</p></main>;
        if (etapa === 'FALHOU') return <main className={styles.page}><h1>Fechamento criado</h1><p role="alert">{textoFalhaContrato(conclusao.erro ?? '')}</p><p>Protocolo: {fechamento.fechamentoId}</p><div className={styles.actions}><button type="button" disabled={enviando} onClick={() => void tentarGerarDeNovo()}>{enviando ? 'Gerando o contrato…' : 'Tentar gerar de novo'}</button><Link href={urlRevisao}>Abrir a revisão do fechamento</Link>{crm}</div></main>;
        if (etapa === 'APROVACAO') return <main className={styles.page}><h1>Fechamento criado</h1><p role="status">Fechamento criado. Aguardando aprovação.</p>{textoMotivos(conclusao.motivos) && <p>{textoMotivos(conclusao.motivos)}</p>}<p>Protocolo: {fechamento.fechamentoId}</p><p>Depois da aprovação, o contrato é gerado pela revisão do fechamento.</p><div className={styles.actions}><Link href={urlRevisao}>Abrir a revisão do fechamento</Link>{crm}</div></main>;
        return <main className={styles.page}><h1>Fechamento criado</h1><p>Protocolo: {fechamento.fechamentoId}</p><p>Estado: {fechamento.status}</p><p>A revisão comercial, o contrato e as assinaturas continuam pelas etapas administrativas próprias.</p><div className={styles.actions}><Link href={urlRevisao}>Revisar condição e gerar contrato</Link>{crm}</div></main>;
    }
    return <main className={styles.page}>
        <h1>{revisando ? 'Revise antes de criar' : 'Preparar contratação'}</h1><p className={styles.intro}>Confira cliente, festa e pagamento. O contrato segue pelo fluxo comercial existente.</p>
        <section className={styles.card}><h2>Cliente</h2><p>Cliente: <strong>{contexto.cliente.nomeCompleto}</strong> — cadastro completo.</p>
        {contexto.cliente.tipoPessoa === 'PJ'
            ? <p>Pessoa jurídica · CNPJ: {formatarCnpj(contexto.cliente.cnpj)}</p>
            : <p>CPF: {contexto.cliente.cpf?.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '***.$2.$3-**')}</p>}
        <Link href={`/clientes/${clienteId}`}>Conferir cadastro no CRM</Link></section>
        {/* R2-2: PJ com modelo da empresa que qualifica o contratante como PF. O servidor recusa o envio; a tela avisa antes. */}
        {modeloBloqueiaPj && <section className={styles.card} role="alert" aria-label="Modelo de contrato incompatível">
            <p>{MENSAGEM_MODELO_INCOMPATIVEL_PJ}</p>
            <ul>{contexto.modeloIncompativelPj.map(t => <li key={`${t.local}-${t.trecho}`}>{t.local}: {t.motivo}</li>)}</ul>
            <Link href="/admin/configuracoes/modelo-contrato">Abrir o modelo de contrato</Link>
        </section>}
        {/* Erro que não é de campo (servidor, agenda): aviso fixo, visível de qualquer ponto do formulário. */}
        <AvisoGlobal mensagem={erro} onFechar={() => setErro('')} />
        {avisoPreparacao && <p role="status">{avisoPreparacao}</p>}
        {/* Com operação vinculada e resultado incerto, a reconciliação aparece nos dois modos (com ou sem a preparação). */}
        {preparacao && (!semPreparacao || incerto) && <section className={styles.card} aria-label="Preparado pelo Copiloto">
            {semPreparacao ? <p>Envio sem a preparação do Kidmais.</p> : <p>Preparado pelo Copiloto. Confira, complete e conclua: nada foi gravado até você concluir.</p>}
            {!semPreparacao && preparacao.pendencias.length > 0 && <ul>{preparacao.pendencias.map(p => <li key={p}>{p}</li>)}</ul>}
            {erroPreparacao && !incerto && !semPreparacao && <button type="button" onClick={() => { setSemPreparacao(true); setErroPreparacao(false); setErro(''); }}>Enviar sem a preparação do Kidmais</button>}
            {incerto && <button type="button" onClick={() => void verificarDeNovo()}>Verificar de novo</button>}
        </section>}
        <div className={styles.layout}><form noValidate onSubmit={concluir}>
            <fieldset ref={edicaoRef} hidden={revisando} disabled={enviando} className={styles.card}>
                <legend>Festa</legend>
                <label>Pacote<select aria-label="Pacote" value={pacotesEmpresa === undefined ? '' : form.pacote} disabled={!pacotesEmpresa?.length && pacotesEmpresa !== null}
                    onChange={e => { formAlterado.current = true; limparAgenda(); campo('pacote', e.target.value); }}>
                    {pacotesEmpresa === undefined && <option value="">Carregando pacotes…</option>}
                    {pacotesEmpresa === null && PACOTES_FECHAMENTO_V1.map(p => <option key={p.id} value={p.id} disabled={p.sobConsulta}>{p.nome}{p.sobConsulta ? ' — sob consulta' : ''}</option>)}
                    {pacotesEmpresa === null && extrasDona.pacotes.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
                    {pacotesEmpresa && (pacotesEmpresa.length
                        ? [...(form.pacote === '' ? [<option key="" value="" disabled>Escolha um pacote</option>] : []),
                            ...pacotesEmpresa.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)]
                        : <option value="">Nenhum pacote criado</option>)}
                </select></label>
                {pacotesEmpresa && !pacotesEmpresa.length && <p>Nenhum pacote criado ainda. Cadastre em <a href="/admin/configuracoes/pacotes">Configurações → Pacotes</a>.</p>}
                {unidades.length > 1 && <label>Unidade<select required value={unidadeId} onChange={e => { limparAgenda(); campo('estabelecimentoId', e.target.value || null); }}>
                    <option value="">Selecione</option>{unidades.map(u => <option key={u.id} value={u.id}>{u.nome}</option>)}</select></label>}
                {/* A data vem do calendário (sem input próprio): o bloco é o alvo do foco e descreve a pendência. */}
                <div id={idFechamento('dataFesta')} tabIndex={-1} aria-describedby={tentouRevisar && errosCampos.dataFesta ? 'pendencia-dataFesta' : undefined} data-invalido={tentouRevisar && errosCampos.dataFesta ? true : undefined}>
                {erroCampo('dataFesta')}<CalendarioDisponibilidade pacote={form.pacote} regrasPacote={pacotesEmpresa ? (regrasEmpresa?.[form.pacote] ?? []) : extrasDona.pacotes.some(p => p.id === form.pacote) ? (extrasDona.regras[form.pacote] ?? []) : null} configuracaoId={form.configuracaoId ?? ''} dataSelecionada={form.dataFesta} consultar={consultarMes}
                    onSelecionar={(data, _status, _candidatos, periodo) => void selecionarData(data, periodo ? { configuracaoId: periodo.configuracaoId } : undefined)}
                    onTrocarHorario={id => { const periodo = periodos.find(p => p.configuracaoId === id); limparAgenda(); setForm(atual => ({ ...atual, ...horarioDoPeriodo(periodo), configuracaoId: id })); }} />
                </div>
                {periodos.length > 0 && <label >Horário da festa<select {...acessibilidade('configuracaoId')} required value={form.configuracaoId ?? ''} onChange={e => void selecionarData(form.dataFesta, { configuracaoId: e.target.value })}>
                    <option value="">Selecione</option>{periodos.map(p => <option key={p.configuracaoId} value={p.configuracaoId} disabled={!candidatosDisponiveis(p).length}>{rotuloPeriodo(p)}{candidatosDisponiveis(p).length ? '' : ' — indisponível'}</option>)}</select>{erroCampo('configuracaoId')}</label>}
                <label >Horário disponível<select {...acessibilidade('horarioInicio')} required value={form.horarioInicio} onChange={e => {
                    const h = horarios.find(h => h.inicio === e.target.value);
                    if (h) setForm(atual => ({ ...atual, horarioInicio: h.inicio, horarioFim: h.fim, ajusteHorario: String(h.ajusteMinutos) }));
                }}><option value="">Selecione</option>{horarios.map(h => <option key={h.inicio} value={h.inicio}>{h.inicio}–{h.fim}</option>)}</select>{erroCampo('horarioInicio')}</label>
                <label >Convidados pagantes<input {...acessibilidade('convidadosPagantes')} required type="number" min={pacoteAtual?.minPagantes ?? 1} max={pacoteAtual?.maxPagantes ?? 150} value={form.convidadosPagantes} onChange={e => campo('convidadosPagantes', Number(e.target.value))} />{erroCampo('convidadosPagantes')}</label>
                <label >Aniversariante<select {...acessibilidade('aniversarianteId')} required value={form.aniversarianteId} onChange={e => campo('aniversarianteId', e.target.value)}><option value="">Selecione o cadastro existente</option>{contexto.aniversariantes.map(a => <option key={a.id} value={a.id}>{a.nome}</option>)}</select>{erroCampo('aniversarianteId')}</label>
                {!contexto.aniversariantes.length && <p>Cadastre o aniversariante no CRM antes de continuar.</p>}
                <label >Responsável adicional (opcional)<select {...acessibilidade('responsavelAdicionalId')} value={form.responsavelAdicionalId ?? ''} onChange={e => campo('responsavelAdicionalId', e.target.value || null)}><option value="">Nenhum</option>{contexto.responsaveis.map(r => <option key={r.id} value={r.id}>{r.nome}</option>)}</select>{erroCampo('responsavelAdicionalId')}</label>
                <label >Idade no evento (opcional)<input {...acessibilidade('idadeAniversariante')} type="number" min={0} max={120} value={form.idadeAniversariante} onChange={e => campo('idadeAniversariante', e.target.value === '' ? '' : Number(e.target.value))} />{erroCampo('idadeAniversariante')}</label>
                <label >Tema<input {...acessibilidade('temaFesta')} maxLength={200} value={form.temaFesta ?? ''} onChange={e => campo('temaFesta', e.target.value)} />{erroCampo('temaFesta')}</label>
                <label >Buffet<select {...acessibilidade('buffetDefinicao')} value={form.buffetDefinicao} onChange={e => campo('buffetDefinicao', e.target.value as 'agora' | 'depois')}><option value="depois">Definir depois</option><option value="agora">Definir agora</option></select>{erroCampo('buffetDefinicao')}</label>
                {form.buffetDefinicao === 'agora' && buffet.map(([key, label]) => <label  key={key}>{label}<textarea maxLength={2000} value={form[key] ?? ''} onChange={e => campo(key, e.target.value)} /></label>)}
                <fieldset><legend>Adicionais</legend>{form.pacote === 'premium' && <p>Premium inclui 4 bombons. As quantidades abaixo são somente extras, sem compra mínima.</p>}{adicionaisDisponiveis===null?<p>{falhaAdicionais ?? 'Selecione data, pacote e convidados para consultar os adicionais.'}</p>:adicionaisDisponiveis.length===0?<p>Nenhum adicional oferecido para este pacote.</p>:adicionaisDisponiveis.map(a => { const marcado = form.adicionaisSelecionados.includes(a.id); const escolhidos = form.adicionaisEscolhas?.[a.id] ?? []; return <div key={a.id}><label style={{ display: 'block' }}><input type="checkbox" checked={marcado} onChange={e => { campo('adicionaisSelecionados', e.target.checked ? [...form.adicionaisSelecionados, a.id] : form.adicionaisSelecionados.filter(id => id !== a.id)); if (!e.target.checked) campo('adicionaisEscolhas', Object.fromEntries(Object.entries(form.adicionaisEscolhas ?? {}).filter(([k]) => k !== a.id))); }} />{a.nome} · {a.preco.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}{rotuloUnidade(a.unidadeCobranca)}{marcado && aceitaQuantidade(a.unidadeCobranca) && <input aria-label={`Quantidade de ${a.nome}`} type="number" min={1} step={1} value={form.adicionaisQuantidades?.[a.id] ?? 1} onChange={e => campo('adicionaisQuantidades', {...form.adicionaisQuantidades, [a.id]: Number(e.target.value)})}/>}{marcado && <> = {totalDoAdicional(a, form.adicionaisQuantidades?.[a.id] ?? 1, Number(form.convidadosPagantes) || 0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</>}</label>{marcado && a.escolhas && <div role="group" aria-label={`Opções de ${a.nome}`} style={{ paddingLeft: 24 }}><small>{a.escolhas.max ? `Escolha até ${a.escolhas.max} opções` : 'Escolha as opções'}</small>{a.escolhas.itens.map(op => { const ok = escolhidos.includes(op.id); return <label key={op.id} style={{ display: 'block' }}><input type="checkbox" checked={ok} disabled={!ok && a.escolhas!.max !== null && escolhidos.length >= a.escolhas!.max} onChange={() => campo('adicionaisEscolhas', { ...(form.adicionaisEscolhas ?? {}), [a.id]: ok ? escolhidos.filter(x => x !== op.id) : [...escolhidos, op.id] })} />{op.nome}</label>; })}</div>}</div>; })}</fieldset>
                <label >Alterações pretendidas do pacote<textarea value={form.alteracoesPacote ?? ''} onChange={e => campo('alteracoesPacote', e.target.value)} /></label>
                <label >Observações do cliente<textarea value={form.observacoesCliente ?? ''} onChange={e => campo('observacoesCliente', e.target.value)} /></label>
                <label >Observações da equipe<textarea maxLength={2000} value={form.observacoesEquipe ?? ''} onChange={e => campo('observacoesEquipe', e.target.value)} /></label>
                </fieldset><fieldset hidden={revisando} disabled={enviando} className={styles.card}><legend>Condições comerciais e pagamento</legend>
                <label >Valor comercial proposto (R$)<input {...acessibilidade('valorCombinado')} required inputMode="decimal" value={form.valorCombinado} onChange={e => campo('valorCombinado', e.target.value)} />{erroCampo('valorCombinado')}</label>
                <label >Forma de pagamento pretendida<select {...acessibilidade('formaPagamento')} value={form.formaPagamento} onChange={e => setForm(atual => ({ ...atual, formaPagamento: e.target.value as typeof form.formaPagamento, condicaoPixPretendida: null }))}><option value="pix_avista">PIX à vista</option><option value="pix_parcelado">PIX parcelado</option><option value="cartao_cielo">Cartão Cielo</option></select>{erroCampo('formaPagamento')}</label>
                {form.formaPagamento === 'pix_parcelado' && (['entrada', 'valorParcela', 'quantidadeParcelas'] as const).map((key, i) => <label key={key}>{['Entrada pretendida (R$)', 'Parcela pretendida (R$)', 'Quantidade pretendida'][i]}<input {...acessibilidade('condicaoPixPretendida')} id={i === 0 ? idFechamento('condicaoPixPretendida') : undefined} inputMode={key === 'quantidadeParcelas' ? 'numeric' : 'decimal'} value={form.condicaoPixPretendida?.[key] ?? ''} onChange={e => campo('condicaoPixPretendida', { ...form.condicaoPixPretendida, [key]: e.target.value === '' ? null : key === 'quantidadeParcelas' ? Number(e.target.value) : e.target.value.replace(',', '.') })} /></label>)}{erroCampo('condicaoPixPretendida')}
                <p>Na próxima etapa você vê o valor de tabela, o desconto e o total antes de confirmar. Valor combinado diferente da tabela e PIX parcelado vão para aprovação.</p>
            </fieldset>
            <div ref={revisaoRef} tabIndex={-1} hidden={!revisando} className={styles.review}>
                <section className={styles.card}><h2>Cliente e festa</h2>{resumo}</section>
                {quadroValores}
                <section className={styles.card}><h2>Detalhes da contratação</h2><p>Buffet: {form.buffetDefinicao === 'agora' ? 'Definido nesta proposta' : 'Definir depois'}</p>{form.buffetDefinicao === 'agora' && buffet.map(([key, label]) => form[key] ? <p key={key}>{label}: {form[key]}</p> : null)}<p>Adicionais: {form.adicionaisSelecionados.length ? form.adicionaisSelecionados.map(id => { const a = adicionaisDisponiveis?.find(a => a.id === id); const ops = (form.adicionaisEscolhas?.[id] ?? []).map(op => a?.escolhas?.itens.find(i => i.id === op)?.nome).filter(Boolean); return `${a?.nome ?? id}${a && aceitaQuantidade(a.unidadeCobranca) ? ` × ${form.adicionaisQuantidades?.[id] ?? 1}` : ''}${ops.length ? ` (${ops.join(', ')})` : ''}`; }).join(', ') : 'Nenhum'}</p><p>Responsável adicional: {contexto.responsaveis.find(r => r.id === form.responsavelAdicionalId)?.nome ?? 'Nenhum'}</p>{form.alteracoesPacote && <p>Alterações do pacote: {form.alteracoesPacote}</p>}{form.observacoesCliente && <p>Observações do cliente: {form.observacoesCliente}</p>}{form.observacoesEquipe && <p>Observações da equipe: {form.observacoesEquipe}</p>}</section>
            </div>
            {tentouRevisar && !revisando && <ResumoErros id="fechamento-erros" erros={errosLista} titulo="Antes de continuar, corrija:" />}
            {criacaoIncerta && <div role="alert"><p>{MENSAGEM_NAO_CONFIRMADO}</p><p>Tentar de novo envia o mesmo pedido: se ele já foi criado, nada é criado em dobro.</p><p>Se não der para confirmar, confira em <Link href={LISTA_CONTRATOS}>Contratos</Link>, na aba Para gerar, se o fechamento foi criado antes de começar outro.</p><button type="button" disabled={enviando} onClick={() => void tentarCriarDeNovo()}>{enviando ? 'Criando fechamento…' : 'Tentar de novo'}</button></div>}
            <div className={styles.actions}>{revisando && <button type="button" disabled={enviando || criacaoIncerta} onClick={() => { consultaPrevia.current++; setPrevia(null); setValorMudou(null); setDescontoMudou(false); setRevisando(false); requestAnimationFrame(() => edicaoRef.current?.querySelector<HTMLElement>('select, input')?.focus()); }}>Voltar e corrigir</button>}<button type="submit" disabled={enviando || incerto || criacaoIncerta || modeloBloqueiaPj || (revisando && !podeConfirmar)}>{enviando ? 'Criando fechamento…' : revisando ? rotuloConfirmar(pronta?.revisaoComercial) : 'Revisar contratação'}</button></div>
        </form><aside className={styles.summary} aria-label="Resumo atualizado"><h2>Resumo da contratação</h2>{resumo}<hr/>{revisando ? <p>Confira os valores no quadro &quot;Valores e pagamento&quot;.</p> : <><p>Valor comercial proposto</p><strong>{form.valorCombinado ? `R$ ${form.valorCombinado}` : 'Valor pendente'}</strong><p>O total de tabela aparece na revisão, antes de confirmar.</p></>}{pendencias.length > 0 && <div className={styles.pending}><strong>Antes de continuar</strong><ul>{pendencias.map(item => <li key={item}>{item}</li>)}</ul></div>}<p>Sem aprovação pendente, confirmar cria o fechamento e já gera o contrato. Com aprovação, o contrato é gerado depois dela; as assinaturas seguem na tela do contrato.</p></aside></div>
    </main>;
}
