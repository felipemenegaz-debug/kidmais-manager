"use client";

import { faltaEscolha, fraseEscolhas } from '@/lib/comercial/limites-escolhas';
import AdicionaisPizzaConsulta from './AdicionaisPizzaConsulta';
import PacotesPdf from './PacotesPdf';
import FestaDecoracao from './FestaDecoracao';
import FundoFesta from "@/components/site/FundoFesta";
import { fonteTexto, fonteTitulo } from "@/components/site/fonte";
import { PausaGlobal } from "@/components/site/PausaGlobal";
import { motivoPacoteNoPeriodo } from '@/lib/comercial/venda-periodo';
import EscolhaPacote from './EscolhaPacote';
import ContatoEmpresa from './ContatoEmpresa';
import ConvidadosChip from './ConvidadosChip';
import { invalidarPendentes, mensagemHorarioRecusado, soAMaisRecente, travaAposConvidados } from './convidados-trava';
import { candidatoDaEntrada, destinoDaRecusaDoSalao, motivoForaDoSalao, situacaoDoPreferido, type DestinoEnviado, type SalaoPreferido } from './salao-preferido';
import { inicioPublico, buscaDaAgenda } from '@/components/disponibilidade/pacotes-da-data';
import { codigoServidorDoPacoteDaMarca, idDaTelaDoCodigo, motivoNaoComporta, pacoteDaTela, pacotesExibidos, regrasDisponibilidadeDaTela, regrasKidmaisNaTela, type FatosPacote } from './pacotes-tela';
import { convidadosDaUrl } from '@/components/disponibilidade/convidados-tela';
import { FormEvent, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ATALHOS_CONVIDADOS, erroConvidadosEmpresa, erroConvidadosFechamento } from '@/lib/fechamentos/convidados';
import { apiPublica, paginaPublica } from '@/lib/fechamentos/rota-publica';
import { centavosComerciais, validarPretensaoPix } from "@/lib/comercial/condicao-pagamento";
import CalendarioDisponibilidade from "./CalendarioDisponibilidade";
import { MarcaPublicaCabecalho, useMarcaPublica, usePaginaEmbutida } from "./MarcaPublica";
import { navegacaoPublica } from "@/lib/pagina-embutida/navegacao";
import { rotuloDescontoPix, textoCondicoesPagamento } from "@/lib/fechamentos/marca-publica";
import type { RegrasPagamento } from "@/lib/comercial/regras-pagamento";
import styles from "./FechamentoWizard.module.css";
import UmamiPublico from "@/components/analytics/UmamiPublico";
import { capturarCliqueNoNavegador, fbcDoNavegador } from "@/components/marketing/meta/CapturarCliqueMeta";
import { registrarEventoPublico, EMPRESA_GLOBAL } from "@/lib/analytics/umami-publico";
import { rotuloCanal, textoBotaoReservaEmail, textoEnvioCodigo, useReservaEmailEspera, type EnvioCodigoPublico } from "@/components/identidade/reserva-email";
import { AvisoGlobal, MensagemCampo, ResumoErros } from "@/components/ui/ErrosFormulario";
import { focarPrimeiroErro, mapaErros, propsCampo, type ErroCampo } from "@/lib/ui/erros-formulario";

/** ID estável de cada controle da identificação (N1/N2): o erro aponta para ele. */
const idPublico = (campo: string) => `fechamento-publico-${campo}`;
import {
  CONTATO_KIDMAIS,
  PACOTES_FECHAMENTO_V1,
} from "./data";
import {
  calcularTotalPagamento,
  partesDaCotacao,
  pagamentoSomaDia,
  rotuloCartao,
  formatarMoedaDigitada,
  moedaParaNumero,
  numeroParaMoeda,
} from "./calculos";
import {
  FechamentoForm,
  PacoteId,
} from "./types";
import {
  candidatoPreferido,
  candidatosDisponiveis,
  codigoDoHorarioLegado,
  horarioLegadoDoCodigo,
  rotuloAjuste,
} from "./periodos";
import type { HorarioCandidatoPublico, PeriodoDisponibilidadePublica } from "@/lib/disponibilidade/services/models";
import {
  descontoEfetivo,
  avisoDescontoDoPacote,
} from "@/lib/comercial/descontos";
import { descontoSobreBase, textoPercentual, type OrigemDesconto } from "@/lib/comercial/descontos-dia";
import { campoPromocoes } from "@/lib/comercial/promocoes-pacote";
import {
  CONFIG_SEM_RESPOSTA,
  DisponibilidadeConfig,
  statusDataPacote,
  hojeIsoLocal,
} from "@/lib/agenda/disponibilidade";
import { cpfValido } from "@/lib/clientes/utils";
import { idadeDaFesta, lerNascimento, textoIdadeDaFesta } from "@/lib/clientes/data-nascimento";
import { hojeBrasilia } from "@/lib/financeiro/calculos";
import { CamposIdade } from "./CamposIdade";
import { cnpjRaizPlaceholder, cnpjValido, normalizarCnpj } from "@/lib/cadastro/cnpj";
import { formatarCnpj } from "@/lib/contratos/documento/contratante-pj";
import { aceitaQuantidade, agruparPorCategoria, lerAdicionaisDisponiveis, mensagemFalhaAdicionais, pendenciaEscolhas, rotuloUnidade, totalDoAdicional, type AdicionalDaEtapa, type EstadoAdicionais } from "./adicionais-etapa";

const ETAPAS = [
  "Pacote",
  "Data e horário",
  "Convidados",
  "Buffet",
  "Personalização",
  "Valor",
  "Seus dados",
  "Resumo",
  "Pagamento",
] as const;

type IdentificacaoClienteStatus =
  | "AGUARDANDO_CPF"
  | "CLIENTE_ENCONTRADO"
  | "CODIGO_ENVIADO"
  | "VERIFICADO"
  | "NOVO_CLIENTE"
  | "RECUPERACAO";

type CanalIdentidadePublico = {
  canal: "WHATSAPP" | "SMS" | "EMAIL";
  destinoMascarado: string;
};

type ClienteContextoValidado = {
  cliente: {
    nomeCompleto: string;
    cpf: string | null;
    /** Só para PJ (Entrega B); ausente = PF. */
    tipoPessoa?: "PJ";
    cnpj?: string | null;
    rg: string | null;
    telefone: string | null;
    whatsapp: string | null;
    email: string | null;
    cep: string | null;
    logradouro: string | null;
    numero: string | null;
    complemento: string | null;
    bairro: string | null;
    cidade: string | null;
    uf: string | null;
  };
  aniversariantes: Array<{
    id: string;
    nome: string;
    dataNascimento: string | null;
    temaPadrao: string | null;
  }>;
  cadastro: {
    completoParaContrato: boolean;
    camposFaltantes: Array<{ campo: string; label: string }>;
  };
};

type CategoriaBuffet = { codigo:string; nome:string; min:number; max:number; itens:{id:string;nome:string}[] };
type AdicionalDisponivel = AdicionalDaEtapa;
type Cotacao = { total: number; adicionais: number; valorTabela: number; valor: number; desconto: { percentual: number; valor: number; titulo: string | null; origem: OrigemDesconto }; categoria: string; categoriaNome: string; convidadosFaturados: number; minimoFaturavelAplicado: boolean; faixa: { min: number; max: number | null } };
function mensagemCotacao(codigo: string | undefined, erro?: string, equipe = 'equipe Kidmais') {
  if (codigo === 'TABELA_PRECO_NAO_CONFIGURADA' || codigo === 'PRECO_PACOTE_NAO_CONFIGURADO' || codigo === 'PRECO_AMBIGUO') return `Este pacote ainda não tem preço publicado para essa data e horário. Fale com a ${equipe}.`;
  if (codigo === 'PACOTE_INDISPONIVEL' || codigo === 'PACOTE_SOB_CONSULTA') return erro ?? 'Este pacote não está disponível nessa data e horário.';
  return erro && codigo ? erro : 'Não foi possível calcular o preço agora. Tente novamente em instantes.';
}
function descricaoCotacao(c: Cotacao, convidados: number) {
  const faixa = c.faixa.max == null ? `a partir de ${c.faixa.min}` : c.faixa.min === c.faixa.max ? `${c.faixa.min}` : `${c.faixa.min} a ${c.faixa.max}`;
  const faturados = c.minimoFaturavelAplicado ? ` · cobrança mínima de ${c.convidadosFaturados} convidados` : '';
  return `${convidados} convidados (faixa ${faixa}) · ${c.categoriaNome.toLocaleLowerCase('pt-BR')}${faturados}`;
}
const CAMPO_CATEGORIA:Record<string,'buffetSalgados'|'buffetDoces'|'buffetBolo'|'buffetLembrancinha'|'buffetEmpratado'|'buffetBombom'> = {
  SALGADOS:'buffetSalgados',DOCES:'buffetDoces',MASSA_BOLO:'buffetBolo',RECHEIO_BOLO:'buffetBolo',
  LEMBRANCINHAS:'buffetLembrancinha',EMPRATADOS:'buffetEmpratado',BOMBONS:'buffetBombom',
};

const ICONE_CATEGORIA:Record<string,string> = {
  SALGADOS:'🥟',DOCES:'🍬',MASSA_BOLO:'🎂',RECHEIO_BOLO:'🎂',LEMBRANCINHAS:'🎁',EMPRATADOS:'🍽️',BOMBONS:'🍫',BEBIDAS:'🥤',
};
/** Opções do buffet visíveis antes do "Ver mais" (as já marcadas aparecem sempre). */
const OPCOES_VISIVEIS_BUFFET = 12;

const FORM_INICIAL: FechamentoForm = {
  dataFesta: "",
  configuracaoId: "",
  horarioBase: "",
  ajusteHorario: "0",
  horarioInicio: "",
  horarioFim: "",
  statusDisponibilidade: "",

  pacote: "",
  convidadosPagantes: "",

  buffetDefinicao: "depois",
  buffetSalgados: "",
  buffetBebidas: "",
  buffetDoces: "",
  buffetBolo: "",
  buffetOutros: "",
  buffetLembrancinha: "",
  buffetEmpratado: "",
  buffetBombom: "",

  adicionaisSelecionados: [],
  adicionaisQuantidades: {},
  adicionaisEscolhas: {},
  alteracoesPacote: "",
  observacoesCliente: "",

  valorCombinado: "",

  nomeCliente: "",
  cpf: "",
  rg: "",
  email: "",
  telefone: "",
  whatsapp: "",

  cep: "",
  logradouro: "",
  numero: "",
  complemento: "",
  bairro: "",
  cidade: "",
  uf: "DF",

  outroResponsavel: "",

  nomeAniversariante: "",
  idadeAniversariante: "",
  nascimentoAniversariante: "",
  temaFesta: "",

  formaPagamento: "",
  pixEntrada: "",
  pixParcela: "",
  pixQuantidade: "",
};

function somenteDigitos(valor: string) {
  return valor.replace(/\D/g, "");
}

function formatarCPF(valor: string) {
  return somenteDigitos(valor)
    .slice(0, 11)
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d{1,2})$/, "$1-$2");
}

/** Identificação: CPF (só dígitos, até 11) ou CNPJ numérico/alfanumérico (14 posições), formatado enquanto digita. */
function formatarDocumento(valor: string, tipo: TipoDocumentoIdentificacao) {
  if (tipo === "CPF") return formatarCPF(valor);
  return valor.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 14)
    .replace(/^(.{2})(.)/, "$1.$2")
    .replace(/^(.{2}\..{3})(.)/, "$1.$2")
    .replace(/^(.{2}\..{3}\..{3})(.)/, "$1/$2")
    .replace(/^(.{2}\..{3}\..{3}\/.{4})(.)/, "$1-$2");
}

type TipoDocumentoIdentificacao = "CPF" | "CNPJ";

/** CNPJ válido digitado na identificação (normalizado), ou null (CPF ou texto inválido). */
function cnpjDaIdentificacao(valor: string) {
  const cnpj = normalizarCnpj(valor);
  return /^[0-9A-Z]{12}\d{2}$/.test(cnpj) && cnpjValido(cnpj) && !cnpjRaizPlaceholder(cnpj) ? cnpj : null;
}

/** Corpo das rotas de identidade: PF continua mandando `cpf` como antes; CNPJ vai em `documento`. */
function corpoDocumento(valor: string) {
  const cnpj = cnpjDaIdentificacao(valor);
  return cnpj ? { documento: cnpj } : { cpf: somenteDigitos(valor) };
}

function formatarTelefone(valor: string) {
  const digitos = somenteDigitos(valor).slice(0, 11);
  if (digitos.length <= 10) {
    return digitos
      .replace(/(\d{2})(\d)/, "($1) $2")
      .replace(/(\d{4})(\d)/, "$1-$2");
  }
  return digitos
    .replace(/(\d{2})(\d)/, "($1) $2")
    .replace(/(\d{5})(\d)/, "$1-$2");
}

function formatarCEP(valor: string) {
  return somenteDigitos(valor)
    .slice(0, 8)
    .replace(/(\d{5})(\d)/, "$1-$2");
}

function clienteParaForm(clienteDetalhe: ClienteContextoValidado) {
  const { cliente } = clienteDetalhe;
  return {
    nomeCliente: cliente.nomeCompleto,
    cpf: formatarCPF(cliente.cpf ?? ""),
    cnpj: cliente.tipoPessoa === "PJ" ? formatarCnpj(cliente.cnpj) : "",
    rg: cliente.rg ?? "",
    email: cliente.email ?? "",
    telefone: formatarTelefone(cliente.telefone ?? ""),
    whatsapp: formatarTelefone(cliente.whatsapp ?? ""),
    cep: formatarCEP(cliente.cep ?? ""),
    logradouro: cliente.logradouro ?? "",
    numero: cliente.numero ?? "",
    complemento: cliente.complemento ?? "",
    bairro: cliente.bairro ?? "",
    cidade: cliente.cidade ?? "",
    uf: cliente.uf ?? "DF",
    outroResponsavel: "",
  };
}

async function lerErroApi(resposta: Response, fallback: string) {
  const body = await resposta.json().catch(() => null);
  return body?.erro || fallback;
}


export default function FechamentoWizard({ empresa = null, logo = null, base, ativacaoMeta, empresaIdMeta }: {
  empresa?: string | null; logo?: string | null; base?: string | null; ativacaoMeta?: number; empresaIdMeta?: string;
} = {}) {
  const marca = useMarcaPublica();
  const embutida = usePaginaEmbutida();
  // Código público do buffet para o Umami; no endereço global, o rótulo EMPRESA_GLOBAL.
  const empresaEvento = empresa ?? base ?? (marca.kidmais ? EMPRESA_GLOBAL : null);
  // Endereço por empresa: regras entregues pela página (servidor). Endereço atual: regras da empresa configurada,
  // lidas em /api/fechamentos/pacotes; até chegarem (ou antes da 077), o legado — o mesmo que o servidor aplica.
  const [regrasDoServidor, setRegrasDoServidor] = useState<RegrasPagamento | null>(null);
  // Regra devolvida pelo envio recusado (409 REGRAS_PAGAMENTO_MUDARAM): vale sobre as anteriores e o cliente confirma de novo.
  const [regrasAtualizadas, setRegrasAtualizadas] = useState<RegrasPagamento | null>(null);
  const pagamento = regrasAtualizadas ?? (empresa ? marca.pagamento : (regrasDoServidor ?? marca.pagamento));
  const router = useRouter();
  const navegar = useMemo(() => navegacaoPublica(embutida, router), [embutida, router]);
  const [etapa, setEtapa] = useState(0);
  const [form, setForm] = useState<FechamentoForm>(FORM_INICIAL);
  const [erro, setErro] = useState("");
  /** N1/N2: pendências da identificação ligadas ao campo exato (borda vermelha, mensagem abaixo, resumo com links). */
  const [errosCampo, setErrosCampo] = useState<ErroCampo[]>([]);
  const envioEmCurso = useRef(false);
  const [enviando, setEnviando] = useState(false);
  const [concluido, setConcluido] = useState(false);
  const [consentimentoMeta, setConsentimentoMeta] = useState<number>();
  const [consultaBuffet, setConsultaBuffet] = useState<{ chave: string; categorias: CategoriaBuffet[] | null } | null>(null);
  const [tentativaBuffet, setTentativaBuffet] = useState(0);
  const [escolhasBuffet,setEscolhasBuffet]=useState<Record<string,string[]>>({});
  const [categoriasAbertas,setCategoriasAbertas]=useState<string[]>([]);
  const [adicionaisDisponiveis,setAdicionaisDisponiveis]=useState<AdicionalDisponivel[]|null>(null);
  const [tentativaAdicionais,setTentativaAdicionais]=useState(0);
  // Resultado da última consulta, preso à chave (pacote, data, convidados, tentativa) que o gerou.
  const [consultaAdicionais,setConsultaAdicionais]=useState<{chave:string;estado:'ok'|'erro';codigo?:string}|null>(null);
  const [configDisponibilidade, setConfigDisponibilidade] =
    useState<DisponibilidadeConfig>(CONFIG_SEM_RESPOSTA);
  // Candidatos livres do horário escolhido na data e os horários configurados do dia (qualquer quantidade).
  const [candidatosHorario, setCandidatosHorario] =
    useState<HorarioCandidatoPublico[]>([]);
  const [periodosDoDia, setPeriodosDoDia] =
    useState<PeriodoDisponibilidadePublica[]>([]);
  const [origemInterna, setOrigemInterna] = useState(false);
  const [preselecaoDisponibilidade, setPreselecaoDisponibilidade] = useState(false);
  // S-C: convidados vieram da disponibilidade (convidados primeiro): a etapa Convidados não aparece; o número fica no chip.
  const [convidadosDaEntrada, setConvidadosDaEntrada] = useState(false);
  // P2-R1 (Astra): horário recusado para o número alterado no chip; trava as etapas seguintes até nova alteração válida.
  const [horarioRecusado, setHorarioRecusado] = useState<string | null>(null);
  // S-D: salão de preferência escolhido em "Conheça os salões" (conferido de novo pelo servidor no envio, sob a trava).
  const [salaoPreferido, setSalaoPreferido] = useState<SalaoPreferido | null>(null);
  // Agenda com pacote e horário na mesma tela (28/12/2026): o pacote veio escolhido; confere tudo e abre nos extras.
  const [abrindoNosExtras, setAbrindoNosExtras] = useState(false);
  const [entradaResolvida, setEntradaResolvida] = useState(false);
  const [entradaPublicaInvalida, setEntradaPublicaInvalida] = useState(false);
  const [validandoDisponibilidade, setValidandoDisponibilidade] = useState(false);
  const [identificacaoStatus, setIdentificacaoStatus] =
    useState<IdentificacaoClienteStatus>("AGUARDANDO_CPF");
  const [cpfIdentificacao, setCpfIdentificacao] = useState("");
  const [tipoDocumentoIdentificacao, setTipoDocumentoIdentificacao] = useState<TipoDocumentoIdentificacao>("CPF");
  const [clienteEncontrado, setClienteEncontrado] =
    useState<ClienteContextoValidado | null>(null);
  const [canaisIdentidade, setCanaisIdentidade] =
    useState<CanalIdentidadePublico[]>([]);
  const [canalSelecionado, setCanalSelecionado] =
    useState<CanalIdentidadePublico["canal"] | "">("");
  const [validacaoId, setValidacaoId] = useState<string | null>(null);
  const [envioCodigo, setEnvioCodigo] = useState<EnvioCodigoPublico | null>(null);
  const { liberada: reservaEmailLiberada, segundosRestantes: reservaEmailSegundos } = useReservaEmailEspera(
    envioCodigo?.canal === "WHATSAPP" ? envioCodigo.reservaEmail?.liberaEm : null,
  );
  const [provaIdentidade, setProvaIdentidade] = useState<string | null>(null);
  const [codigoValidacao, setCodigoValidacao] = useState("");
  const [erroIdentificacao, setErroIdentificacao] = useState("");
  const [processandoIdentidade, setProcessandoIdentidade] = useState(false);
  const [aniversarianteSelecionadoId, setAniversarianteSelecionadoId] = useState("");
  const [solicitarAtualizacaoCadastro, setSolicitarAtualizacaoCadastro] =
    useState<boolean | null>(null);
  const [recuperacaoCadastralPendente, setRecuperacaoCadastralPendente] = useState(false);
  const [consultandoCep, setConsultandoCep] = useState(false);
  const [erroCep, setErroCep] = useState("");
  const cepConsultaSeq = useRef(0);
  // P2-R3 (Astra): só a revalidação de horário mais recente muda a tela (trocas rápidas no chip sobrepõem consultas).
  const revalidacaoSeq = useRef(0);
  // S-D (revisão do Astra): motivo da última recusa da revalidação (horário ou salão de preferência), para a trava do chip.
  const ultimaRecusa = useRef<string | null>(null);

  const configuracaoCartao = preselecaoDisponibilidade && !origemInterna ? form.configuracaoId : "";
  const chaveCatalogo = JSON.stringify([empresa, form.convidadosPagantes, salaoPreferido?.id, configuracaoCartao, preselecaoDisponibilidade ? form.dataFesta : null]);
  const [catalogoCarregado, setCatalogoCarregado] = useState<{ chave: string; fatos: FatosPacote } | null>(null);
  const fatosPacote = catalogoCarregado?.chave === chaveCatalogo ? catalogoCarregado.fatos : null;
  // Falha da lista de pacotes: no endereço atual o catálogo continua; em outra empresa a etapa mostra o erro.
  const [falhaPacotes, setFalhaPacotes] = useState(false);
  const [tentativaPacotes, setTentativaPacotes] = useState(0);
  useEffect(() => {
    if (!entradaResolvida || entradaPublicaInvalida) return;
    const controller = new AbortController();
    const parametros = new URLSearchParams();
    if (Number(form.convidadosPagantes) > 0) parametros.set("convidados", String(form.convidadosPagantes));
    if (configuracaoCartao) parametros.set("configuracaoId", configuracaoCartao);
    if (salaoPreferido) parametros.set("salao", salaoPreferido.id);
    if (preselecaoDisponibilidade && form.dataFesta) parametros.set("data", form.dataFesta);
    const doSalao = parametros.size ? "?" + parametros.toString() : "";
    void fetch(apiPublica(`/api/fechamentos/pacotes${doSalao}`, empresa), { signal: controller.signal, cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((body) => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(body?.pacotes)) { setFalhaPacotes(true); return; }
        setFalhaPacotes(false);
        setCatalogoCarregado({ chave: chaveCatalogo, fatos: Object.fromEntries(body.pacotes.map((item: { codigo: string }) => [item.codigo, item])) });
        if (body.pagamento) setRegrasDoServidor(body.pagamento as RegrasPagamento);
      })
      .catch(() => { if (!controller.signal.aborted) setFalhaPacotes(true); });
    return () => controller.abort();
  }, [entradaResolvida, entradaPublicaInvalida, empresa, tentativaPacotes, salaoPreferido, form.dataFesta, preselecaoDisponibilidade, chaveCatalogo, configuracaoCartao, form.convidadosPagantes]);
  const pacotesDaEtapa = pacotesExibidos(marca.kidmais, PACOTES_FECHAMENTO_V1, fatosPacote);
  const codigoPacote = codigoServidorDoPacoteDaMarca(marca.kidmais, form.pacote);
  const fato = codigoPacote ? fatosPacote?.[codigoPacote] : undefined;
  const pacote = pacoteDaTela(marca.kidmais, PACOTES_FECHAMENTO_V1, fatosPacote, form.pacote);
  const chaveBuffet = JSON.stringify([empresa, codigoPacote, tentativaBuffet]);
  const resultadoBuffet = consultaBuffet?.chave === chaveBuffet ? consultaBuffet.categorias : undefined;
  const categoriasBuffet = resultadoBuffet ?? [];
  useEffect(()=>{
    const codigo=codigoPacote;
    if(!origemInterna || !codigo)return;
    const controller=new AbortController();
    void fetch(apiPublica(`/api/fechamentos/catalogo?pacote=${encodeURIComponent(codigo)}`, empresa),{signal:controller.signal})
      .then(async r => {
        if (!r.ok) throw new Error();
        const body = await r.json();
        if (!controller.signal.aborted) setConsultaBuffet({ chave: chaveBuffet, categorias: body.categorias });
      })
      .catch(() => { if (!controller.signal.aborted) setConsultaBuffet({ chave: chaveBuffet, categorias: null }); });
    return ()=>controller.abort();
  },[origemInterna, codigoPacote, empresa, chaveBuffet]);
  const chaveAdicionais=form.pacote && form.dataFesta && Number.isInteger(Number(form.convidadosPagantes)) && Number(form.convidadosPagantes)>=1
    ? [form.pacote,form.dataFesta,form.convidadosPagantes,tentativaAdicionais].join('|')
    : null;
  // Carregando ≠ erro: sem resultado para a consulta atual, está carregando; a falha só aparece depois de a
  // consulta falhar de verdade. Derivado da chave: nenhum setState síncrono no efeito.
  const adicionaisEstado:EstadoAdicionais=consultaAdicionais && consultaAdicionais.chave===chaveAdicionais ? consultaAdicionais.estado : 'carregando';
  useEffect(()=>{
    if(!chaveAdicionais)return;
    const controller=new AbortController();
    const url=`/api/fechamentos/adicionais?pacote=${encodeURIComponent(form.pacote)}&data=${encodeURIComponent(form.dataFesta)}&convidados=${encodeURIComponent(form.convidadosPagantes)}`;
    void fetch(apiPublica(url, empresa),{signal:controller.signal,cache:'no-store'})
      .then(async r=>{if(!r.ok){const corpo=await r.json().catch(()=>null) as {codigo?:string}|null;throw Object.assign(Error('Não foi possível consultar adicionais.'),{codigo:corpo?.codigo});}return r.json();})
      .then(body=>{
        const disponiveis=lerAdicionaisDisponiveis(body);
        if(!disponiveis)throw Error('Resposta de adicionais inválida.');
        setAdicionaisDisponiveis(disponiveis);
        setConsultaAdicionais({chave:chaveAdicionais,estado:'ok'});
        setForm(atual=>({...atual,adicionaisSelecionados:atual.adicionaisSelecionados.filter(id=>disponiveis.some(item=>item.id===id))}));
      }).catch((falha:{codigo?:string})=>{ if(controller.signal.aborted)return; setAdicionaisDisponiveis(null); setConsultaAdicionais({chave:chaveAdicionais,estado:'erro',codigo:falha?.codigo}); });
    return ()=>controller.abort();
  },[chaveAdicionais,form.pacote,form.dataFesta,form.convidadosPagantes,empresa]);
  const convidados = Number(form.convidadosPagantes || 0);

  function validarConvidadosDoPacote(convidados: number) {
    if (preselecaoDisponibilidade && pacote && !pacote.sobConsulta) {
      return erroConvidadosEmpresa(convidados, { ...pacote, minPagantes: 1 });
    }
    // Extra da dona (P_…, F2): limites do cadastro, como em /b; os sete V1 seguem as regras fixas do endereço atual.
    return regrasKidmaisNaTela(marca.kidmais, form.pacote) ? erroConvidadosFechamento(convidados, pacote) : erroConvidadosEmpresa(convidados, pacote);
  }

  const naoComportaNaTela = (id: string) =>
    motivoForaDoSalao(fatosPacote, codigoServidorDoPacoteDaMarca(marca.kidmais, id) ?? id, salaoPreferido) ?? motivoDaVenda(id);
  function motivoDaVenda(id: string) {
    const codigo = codigoServidorDoPacoteDaMarca(marca.kidmais, id) ?? id;
    const publicado = fatosPacote?.[codigo];
    if (!preselecaoDisponibilidade || !form.configuracaoId) return motivoNaoComporta(marca.kidmais, PACOTES_FECHAMENTO_V1, fatosPacote, id, convidados);
    if (!publicado?.disponibilidade) return "Pacote sem oferta publicada para esta data.";
    const motivo = motivoPacoteNoPeriodo({ ...publicado, codigo, disponibilidade: publicado.disponibilidade }, marca.kidmais, convidados, form.dataFesta, form.configuracaoId);
    const horario = candidatosHorario.find(h => h.inicio === form.horarioInicio && h.fim === form.horarioFim);
    return motivo ?? (horario?.pacotesVendaveis && !horario.pacotesVendaveis.includes(codigo) ? "Sem oferta para este horário e quantidade de convidados." : null);
  }

  const dadosCadastraisAlterados = useMemo(() => {
    if (!clienteEncontrado || identificacaoStatus !== "VERIFICADO") return false;
    const base = clienteParaForm(clienteEncontrado);
    return (
      form.nomeCliente.trim() !== base.nomeCliente.trim() ||
      somenteDigitos(form.cpf) !== somenteDigitos(base.cpf) ||
      form.rg.trim() !== base.rg.trim() ||
      form.email.trim().toLowerCase() !== base.email.trim().toLowerCase() ||
      somenteDigitos(form.telefone) !== somenteDigitos(base.telefone) ||
      somenteDigitos(form.whatsapp) !== somenteDigitos(base.whatsapp) ||
      somenteDigitos(form.cep) !== somenteDigitos(base.cep) ||
      form.logradouro.trim() !== base.logradouro.trim() ||
      form.numero.trim() !== base.numero.trim() ||
      form.complemento.trim() !== base.complemento.trim() ||
      form.bairro.trim() !== base.bairro.trim() ||
      form.cidade.trim() !== base.cidade.trim() ||
      form.uf.trim().toUpperCase() !== base.uf.trim().toUpperCase()
    );
  }, [clienteEncontrado, form, identificacaoStatus]);

  useEffect(() => {
    let cancelado = false;

    void (async () => {
      await Promise.resolve();
      if (cancelado) return;

      const params = new URLSearchParams(window.location.search);
      // Na página embutida (site do buffet) é sempre o cliente final: o modo interno do atendimento não liga por parâmetro.
      const interna = !embutida && (
        params.get("contexto") === "ADMIN" ||
        params.get("origem") === "ATENDIMENTO_KIDMAIS");
      setOrigemInterna(interna);
      if (!interna && empresaIdMeta) capturarCliqueNoNavegador(empresaIdMeta, params);

      const origemDisponibilidade = params.get("origem") === "DISPONIBILIDADE";
      const dataPreselecionada = params.get("data") ?? "";
      // Horário configurado: configuracaoId (atual); senão codigoPeriodo; senão o legado periodo=almoco|noite.
      const configuracaoIdParam = params.get("configuracaoId") ?? "";
      const codigoPeriodoParam =
        params.get("codigoPeriodo") || codigoDoHorarioLegado(params.get("periodo")) || "";
      const ajusteParam = params.get("ajuste");
      const convidadosParam = convidadosDaUrl(params.get("convidados"));
      if (convidadosParam) setForm(anterior => ({ ...anterior, convidadosPagantes: convidadosParam }));
      const inicioParam = params.get("inicio");
      const fimParam = params.get("fim");
      const ajustePreselecionado =
        ajusteParam && /^-?\d{1,3}$/.test(ajusteParam) ? ajusteParam : null;
      const parametrosDisponibilidadeValidos =
        /^\d{4}-\d{2}-\d{2}$/.test(dataPreselecionada) &&
        Boolean(configuracaoIdParam || codigoPeriodoParam) &&
        Boolean(ajustePreselecionado) &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(inicioParam ?? "") &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(fimParam ?? "");

      // O fluxo público oficial sempre começa em Disponibilidade.
      if (!interna && (!origemDisponibilidade || !convidadosParam)) {
        navegar.replace(paginaPublica("/disponibilidade", empresa, base, embutida) + (convidadosParam ? `?convidados=${convidadosParam}` : ""));
        return;
      }

      if (origemDisponibilidade && !parametrosDisponibilidadeValidos) {
        navegar.replace(paginaPublica("/disponibilidade", empresa, base, embutida) + (convidadosParam ? `?convidados=${convidadosParam}` : ""));
        return;
      }

      if (
        origemDisponibilidade &&
        (configuracaoIdParam || codigoPeriodoParam) &&
        ajustePreselecionado &&
        inicioParam &&
        fimParam
      ) {
        try {
          const resposta = await fetch(
            apiPublica(`/api/disponibilidade?data=${encodeURIComponent(dataPreselecionada)}${convidadosParam ? `&convidados=${convidadosParam}` : ""}`, empresa),
            { cache: "no-store" },
          );
          if (!resposta.ok) throw new Error();
          const json = await resposta.json();
          const periodos: PeriodoDisponibilidadePublica[] = json.data?.periodos ?? [];
          const periodo = periodos.find((item) =>
            configuracaoIdParam
              ? item.configuracaoId === configuracaoIdParam
              : item.codigo === codigoPeriodoParam,
          );
          const encontrado = candidatoDaEntrada(periodo, { ajuste: Number(ajustePreselecionado), inicio: inicioParam, fim: fimParam });
          // D-AG-2: endereço antigo com início que pertence a outro horário configurado volta para a agenda.
          const candidato = periodo && encontrado && (interna || inicioPublico(periodos, periodo, encontrado)) ? encontrado : null;

          if (cancelado) return;

          if (!periodo || !candidato || candidato.status !== "DISPONIVEL") {
            setErro(
              "O horário escolhido não está mais disponível. Volte à disponibilidade e escolha uma nova opção.",
            );
            setEntradaPublicaInvalida(true);
            setEntradaResolvida(true);
            return;
          }

          setConfigDisponibilidade({
            agenda: [],
            pacoteOverrides: [],
            descontos: json.comercial?.descontos ?? [],
            ...(json.comercial?.descontosEmpresa ? { descontosEmpresa: json.comercial.descontosEmpresa } : {}),
            ...campoPromocoes(json.comercial?.promocoes),
          });
          setCandidatosHorario(candidatosDisponiveis(periodo));
          setPeriodosDoDia(periodos);
          // Pacote escolhido na agenda junto com o horário; sem ele (endereço antigo), a etapa Pacote abre como antes.
          const pacoteDaAgenda = !interna && convidadosParam ? idDaTelaDoCodigo(marca.kidmais, params.get("pacote")) : "";
          setAbrindoNosExtras(Boolean(pacoteDaAgenda));
          // Início e fim vêm do candidato escolhido, exatamente como a agenda devolveu.
          setForm((anterior) => ({
            ...anterior,
            dataFesta: dataPreselecionada,
            configuracaoId: periodo.configuracaoId,
            horarioBase: horarioLegadoDoCodigo(periodo.codigo),
            ajusteHorario: String(candidato.ajusteMinutos),
            horarioInicio: candidato.inicio,
            horarioFim: candidato.fim,
            statusDisponibilidade: "disponivel",
            ...(pacoteDaAgenda ? { pacote: pacoteDaAgenda as PacoteId } : {}),
            ...(convidadosParam ? { convidadosPagantes: convidadosParam } : {}),
          }));
          setPreselecaoDisponibilidade(true);
          setConvidadosDaEntrada(Boolean(convidadosParam));
          const salaoParam = params.get("salao");
          if (salaoParam && convidadosParam && empresa) {
            const situacao = await situacaoDoPreferido(empresa, salaoParam, {
              data: dataPreselecionada, configuracaoId: periodo.configuracaoId, inicio: candidato.inicio, fim: candidato.fim, convidados: convidadosParam,
            });
            if (cancelado) return;
            if (situacao.tipo !== "livre") {
              // R-D1: salão que deixou de servir → aviso e volta à escolha (nunca segue com outro em silêncio).
              params.set("aviso", "salao");
              navegar.replace(`${paginaPublica("/saloes", empresa, base, embutida)}?${params.toString()}`);
              return;
            }
            setSalaoPreferido(situacao.salao);
          }
        } catch {
          if (!cancelado) {
            setErro(
              "Não foi possível revalidar o horário escolhido. Volte à disponibilidade e tente novamente.",
            );
            setEntradaPublicaInvalida(true);
            setEntradaResolvida(true);
          }
          return;
        }
      }

      if (!interna || cancelado) {
        if (!cancelado) setEntradaResolvida(true);
        return;
      }

      // O fluxo interno não pode confiar em query string para cliente/origem.
      // Ele será ativado quando houver sessão/permissão autenticada da equipe.
      setErro(
        "O Fechamento iniciado pelo CRM interno aguarda a camada de autenticação da equipe. Use o fluxo público para testes por enquanto.",
      );
      setEntradaResolvida(true);
    })();

    return () => {
      cancelado = true;
    };
  }, [navegar, empresa, base, embutida, empresaIdMeta, marca.kidmais]);

  // Início e fim do candidato escolhido (a agenda é a fonte; nada é recalculado na tela).
  const intervaloSelecionado = useMemo(
    () => form.horarioInicio && form.horarioFim ? { inicio: form.horarioInicio, fim: form.horarioFim } : null,
    [form.horarioInicio, form.horarioFim],
  );
  const horario = intervaloSelecionado ? `${intervaloSelecionado.inicio} às ${intervaloSelecionado.fim}` : "";

  const [editandoRevisao, setEditandoRevisao] = useState(false);
  const [resumoAberto, setResumoAberto] = useState(false);
  const indicesEtapasVisiveis = !origemInterna ? [0, 4, 6, 8] : preselecaoDisponibilidade
    ? convidadosDaEntrada ? [0, 3, 4, 5, 6, 7, 8] : [0, 2, 3, 4, 5, 6, 7, 8]
    : [0, 1, 2, 3, 4, 5, 6, 7, 8];
  // Etapa que confere convidados e espera a cotação: a própria Convidados, ou o Pacote quando ela não aparece (S-C).
  const etapaDosConvidados = preselecaoDisponibilidade && convidadosDaEntrada ? 0 : 2;
  const etapaAposPacote = preselecaoDisponibilidade && convidadosDaEntrada ? 3 : 2;
  const etapasVisiveis = origemInterna ? indicesEtapasVisiveis.map((indice) => ETAPAS[indice]) : ["Pacote", "Extras", "Seus dados", "Revisar e enviar"];
  const etapaVisualAtual = Math.max(0, indicesEtapasVisiveis.indexOf(etapa));
  const numeroEtapaVisivel = (indiceReal: number) =>
    String(Math.max(0, indicesEtapasVisiveis.indexOf(indiceReal)) + 1);

  // Preço do pacote: cotação do servidor, o mesmo cálculo do envio (tabela publicada, horário, faixa e desconto).
  const inicioCotacao = intervaloSelecionado?.inicio ?? '';
  const fimCotacao = intervaloSelecionado?.fim ?? '';
  const [versaoCotacao, setVersaoCotacao] = useState(0);
  const extrasCotacao = JSON.stringify({ adicionaisSelecionados: form.adicionaisSelecionados, adicionaisQuantidades: form.adicionaisQuantidades, adicionaisEscolhas: form.adicionaisEscolhas });
  const chaveCotacao = form.pacote && form.dataFesta && form.configuracaoId && inicioCotacao && convidados >= 1
    ? [form.pacote, form.dataFesta, form.configuracaoId, form.ajusteHorario, inicioCotacao, fimCotacao, convidados, extrasCotacao, versaoCotacao].join('|')
    : null;
  const [cotacao, setCotacao] = useState<{ chave: string; estado: 'ok' | 'erro'; dados?: Cotacao; erro?: string } | null>(null);
  useEffect(() => {
    if (!chaveCotacao) return;
    const controller = new AbortController();
    const temporizador = setTimeout(() => {
      void fetch(apiPublica('/api/fechamentos/cotacao', empresa), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', signal: controller.signal,
        // horarioBase (legado) só vai para TURNO_1/TURNO_2; o servidor revalida pelo configuracaoId.
        body: JSON.stringify({ pacote: form.pacote, dataFesta: form.dataFesta, configuracaoId: form.configuracaoId, horarioBase: form.horarioBase || undefined, ajusteHorario: form.ajusteHorario, horarioInicio: inicioCotacao, horarioFim: fimCotacao, convidados, ...JSON.parse(extrasCotacao) }),
      }).then(async (r) => {
        const corpo = await r.json().catch(() => null) as { ok?: boolean; data?: Cotacao; erro?: string; codigo?: string } | null;
        if (controller.signal.aborted) return;
        if (r.ok && corpo?.data) setCotacao({ chave: chaveCotacao, estado: 'ok', dados: corpo.data });
        else setCotacao({ chave: chaveCotacao, estado: 'erro', erro: mensagemCotacao(corpo?.codigo, corpo?.erro, marca.equipe) });
      }).catch(() => { if (!controller.signal.aborted) setCotacao({ chave: chaveCotacao, estado: 'erro', erro: mensagemCotacao(undefined, undefined, marca.equipe) }); });
    }, 250);
    return () => { clearTimeout(temporizador); controller.abort(); };
  }, [extrasCotacao, chaveCotacao, form.pacote, form.dataFesta, form.configuracaoId, form.horarioBase, form.ajusteHorario, inicioCotacao, fimCotacao, convidados, empresa, marca.equipe]);
  const cotacaoAtual = cotacao && cotacao.chave === chaveCotacao ? cotacao : null;
  const cotacaoEstado: 'sem' | 'carregando' | 'ok' | 'erro' = !chaveCotacao ? 'sem' : !cotacaoAtual ? 'carregando' : cotacaoAtual.estado;
  // "Continuar" clicado enquanto o preço é calculado: avança sozinho quando a cotação chega (ou mostra o erro dela).
  const [avancarAposCotacao, setAvancarAposCotacao] = useState(false);
  const referenciaTabela = cotacaoAtual?.estado === 'ok' && cotacaoAtual.dados ? cotacaoAtual.dados.valorTabela : null;

  const adicionaisValor = useMemo(
    () => !origemInterna ? cotacaoAtual?.dados?.adicionais ?? 0 :
      form.adicionaisSelecionados.reduce((total, id) => {
        const adicional = adicionaisDisponiveis?.find((item) => item.id === id);
        return total + (adicional ? totalDoAdicional(adicional, form.adicionaisQuantidades[id] ?? 1, convidados) : 0);
      }, 0),
    [origemInterna, cotacaoAtual, form.adicionaisSelecionados, form.adicionaisQuantidades, adicionaisDisponiveis, convidados]
  );

  // D4: aviso "Economize" pelas regras da empresa (/b/<código>); sem elas, o de sempre (15% de segunda a quinta).
  const avisoEconomizeTela = avisoDescontoDoPacote(configDisponibilidade, form.pacote, pagamento.descontoDiaUtil, hojeIsoLocal());
  const descontoAtual = descontoEfetivo(
    configDisponibilidade,
    form.pacote,
    form.dataFesta,
    form.horarioBase,
    pagamento.descontoDiaUtil,
    form.configuracaoId,
  );

  const calculoDesconto =
    referenciaTabela != null && cotacaoAtual?.dados
      ? {
          percentual: cotacaoAtual.dados.desconto.percentual,
          valorDesconto: cotacaoAtual.dados.desconto.valor,
          valorPacoteComDesconto: cotacaoAtual.dados.valor,
        }
      : {
          percentual: 0,
          valorDesconto: 0,
          valorPacoteComDesconto: 0,
        };

  // D4 (Astra r1, P2): depois de cotar, percentual, título e valor do desconto vêm da MESMA cotação do servidor
  // (o calendário pode ter sido lido antes de uma mudança de regra). Antes de cotar, a prévia do calendário.
  const descontoTela = cotacaoAtual?.dados
    ? {
        ativo: cotacaoAtual.dados.desconto.valor > 0,
        percentual: cotacaoAtual.dados.desconto.percentual / 100,
        // Astra r2 (P2): a origem vem da regra que a cotação aplicou (o calendário pode dizer outra).
        origem: cotacaoAtual.dados.desconto.valor > 0 ? cotacaoAtual.dados.desconto.origem : ("nenhum" as const),
        titulo: cotacaoAtual.dados.desconto.valor > 0 ? cotacaoAtual.dados.desconto.titulo ?? `${textoPercentual(cotacaoAtual.dados.desconto.percentual)}% de desconto nesta data` : "",
      }
    : descontoAtual;

  const valorPacoteConsiderado =
    referenciaTabela != null
      ? calculoDesconto.valorPacoteComDesconto
      : null;

  const totalCalculado = !origemInterna ? cotacaoAtual?.dados?.total ?? null :
    valorPacoteConsiderado != null
      ? valorPacoteConsiderado + adicionaisValor
      : null;

  // Astra r2 (P2): "A partir de" com o percentual da cotação quando ela existe e a mesma regra de centavos do servidor.
  const precoInicialComDesconto =
    pacote && pacote.precoInicial != null && descontoTela.ativo
      ? descontoSobreBase(pacote.precoInicial, descontoTela.percentual * 100).aplicado
      : null;

  // A conta de tabela da cotação: o Pix à vista soma com o desconto do dia quando o buffet escolheu (177), como no contrato.
  const partesDaTabela = partesDaCotacao(cotacaoAtual?.dados, adicionaisValor);
  const valorInformado = origemInterna ? moedaParaNumero(form.valorCombinado) : totalCalculado ?? 0;
  const errosPorCampo = mapaErros(errosCampo);
  const marcar = (nome: string) => propsCampo(idPublico(nome), errosPorCampo[idPublico(nome)]);
  const mensagemDe = (nome: string) => <MensagemCampo id={idPublico(nome)} mensagem={errosPorCampo[idPublico(nome)]} />;

  function atualizar<K extends keyof FechamentoForm>(
    campo: K,
    valor: FechamentoForm[K]
  ) {
    setForm((anterior) => ({ ...anterior, [campo]: valor }));
    setErro("");
    const resolvidos = campo === "whatsapp" || campo === "telefone" ? [idPublico("whatsapp"), idPublico("telefone")] : [idPublico(String(campo))];
    setErrosCampo((atual) => atual.filter((e) => !resolvidos.includes(e.campo)));
  }

  /** Troca (ou limpa) o horário configurado: data e início precisam ser escolhidos de novo. */
  function limparHorario(horarioEscolhido: Pick<FechamentoForm, "configuracaoId" | "horarioBase">) {
    setCandidatosHorario([]);
    setForm((anterior) => ({
      ...anterior,
      ...horarioEscolhido,
      dataFesta: "",
      statusDisponibilidade: "",
      ajusteHorario: "0",
      horarioInicio: "",
      horarioFim: "",
    }));
    setErro("");
  }

  async function buscarEnderecoPorCep(cepInformado: string, sequencia: number) {
    const cep = somenteDigitos(cepInformado);
    if (cep.length !== 8) return;

    setConsultandoCep(true);
    setErroCep("");

    try {
      const resposta = await fetch("/api/endereco/consultar-cep", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cep }),
      });

      if (!resposta.ok) {
        throw new Error(
          await lerErroApi(
            resposta,
            "Não foi possível localizar esse CEP. Preencha o endereço manualmente.",
          ),
        );
      }

      const json = await resposta.json();
      if (sequencia !== cepConsultaSeq.current) return;

      setForm((anterior) => ({
        ...anterior,
        cep: formatarCEP(json.cep ?? cep),
        logradouro: json.logradouro ?? "",
        bairro: json.bairro ?? "",
        cidade: json.cidade ?? "",
        uf: String(json.uf ?? "").toUpperCase(),
      }));
      setErroCep("");
      setErro("");
    } catch (error) {
      if (sequencia !== cepConsultaSeq.current) return;
      setErroCep(
        error instanceof Error
          ? error.message
          : "Não foi possível localizar esse CEP. Preencha o endereço manualmente.",
      );
    } finally {
      if (sequencia === cepConsultaSeq.current) {
        setConsultandoCep(false);
      }
    }
  }

  function atualizarCep(valor: string) {
    const cepFormatado = formatarCEP(valor);
    const cep = somenteDigitos(cepFormatado);
    const sequencia = ++cepConsultaSeq.current;

    setForm((anterior) => ({ ...anterior, cep: cepFormatado }));
    setErro("");
    setErrosCampo((atual) => atual.filter((e) => e.campo !== idPublico("cep")));
    setErroCep("");
    setConsultandoCep(false);

    if (cep.length === 8) {
      void buscarEnderecoPorCep(cep, sequencia);
    }
  }

  async function buscarClientePorCpf() {
    const cpf = somenteDigitos(cpfIdentificacao);
    const cnpj = cnpjDaIdentificacao(cpfIdentificacao);
    setErroIdentificacao("");

    if (tipoDocumentoIdentificacao === "CNPJ" ? !cnpj : cpf.length !== 11 || !cpfValido(cpf)) {
      setErroIdentificacao(tipoDocumentoIdentificacao === "CNPJ"
        ? "Informe um CNPJ válido para continuar."
        : "Informe um CPF válido para continuar.");
      return;
    }

    // A consulta de CPF é sempre da empresa do endereço (o servidor resolve a empresa; nunca do corpo do pedido).
    setProcessandoIdentidade(true);
    try {
      const resposta = await fetch(apiPublica("/api/identidade/consultar-cpf", empresa), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(corpoDocumento(cpfIdentificacao)),
      });

      if (!resposta.ok) {
        throw new Error(
          await lerErroApi(resposta, "Não foi possível consultar o CPF agora."),
        );
      }

      const json = await resposta.json();
      setClienteEncontrado(null);
      setProvaIdentidade(null);
      setValidacaoId(null);
      setEnvioCodigo(null);
      setCodigoValidacao("");
      setAniversarianteSelecionadoId("");
      setSolicitarAtualizacaoCadastro(null);
      setRecuperacaoCadastralPendente(false);
      // Empresa (CNPJ): cadastro existente segue a validação; sem cadastro, a empresa é cadastrada neste fechamento.
      setForm((anterior) => ({ ...anterior, nomeFantasia: "", representanteNome: "", representanteCpf: "",
        ...(cnpj ? { cpf: "", rg: "", cnpj: formatarCnpj(cnpj) } : { cpf: formatarCPF(cpf), cnpj: "" }) }));

      if (json.situacao === "NOVO_CLIENTE") {
        setCanaisIdentidade([]);
        setCanalSelecionado("");
        setIdentificacaoStatus("NOVO_CLIENTE");
        return;
      }

      const canais = (json.canais ?? []) as CanalIdentidadePublico[];
      setCanaisIdentidade(canais);
      setCanalSelecionado(canais[0]?.canal ?? "");
      setIdentificacaoStatus("CLIENTE_ENCONTRADO");
    } catch (error) {
      setErroIdentificacao(
        error instanceof Error
          ? error.message
          : "Não foi possível consultar o CPF agora.",
      );
    } finally {
      setProcessandoIdentidade(false);
    }
  }

  async function enviarCodigoValidacao() {
    const documento = corpoDocumento(cpfIdentificacao);
    const canal = canalSelecionado || canaisIdentidade[0]?.canal;
    if (!canal) {
      setErroIdentificacao(
        "Este cadastro não possui um contato disponível para validação.",
      );
      return;
    }

    setProcessandoIdentidade(true);
    setCodigoValidacao("");
    setErroIdentificacao("");

    try {
      const resposta = await fetch(apiPublica("/api/identidade/iniciar-desafio", empresa), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...documento, canal }),
      });
      if (!resposta.ok) {
        throw new Error(
          await lerErroApi(resposta, "Não foi possível enviar o código agora."),
        );
      }

      const json = await resposta.json();
      setValidacaoId(json.validacaoId);
      setEnvioCodigo(json as EnvioCodigoPublico);
      // Reserva automática (WhatsApp falhou): o código foi para o e-mail, mas a escolha do cliente continua a mesma.
      setCanaisIdentidade((atuais) =>
        atuais.map((item) =>
          item.canal === json.canal
            ? { ...item, destinoMascarado: json.destinoMascarado }
            : item,
        ),
      );
      setIdentificacaoStatus("CODIGO_ENVIADO");
    } catch (error) {
      setErroIdentificacao(
        error instanceof Error ? error.message : "Não foi possível enviar o código agora.",
      );
    } finally {
      setProcessandoIdentidade(false);
    }
  }

  /** "Não recebeu? Receber por e-mail": o código do WhatsApp deixa de valer e um novo vai para o e-mail do cadastro. */
  async function receberCodigoPorEmail() {
    if (!validacaoId) return;
    setProcessandoIdentidade(true);
    setCodigoValidacao("");
    setErroIdentificacao("");

    try {
      const resposta = await fetch(apiPublica("/api/identidade/receber-por-email", empresa), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ validacaoId }),
      });
      if (!resposta.ok) {
        throw new Error(
          await lerErroApi(resposta, "Não foi possível enviar o código por e-mail agora."),
        );
      }

      const json = await resposta.json();
      setValidacaoId(json.validacaoId);
      setEnvioCodigo(json as EnvioCodigoPublico);
    } catch (error) {
      setErroIdentificacao(
        error instanceof Error ? error.message : "Não foi possível enviar o código por e-mail agora.",
      );
    } finally {
      setProcessandoIdentidade(false);
    }
  }

  async function confirmarCodigoValidacao() {
    if (!validacaoId || somenteDigitos(codigoValidacao).length !== 6) {
      setErroIdentificacao("Informe o código de 6 dígitos.");
      return;
    }

    setProcessandoIdentidade(true);
    setErroIdentificacao("");

    try {
      const confirmacao = await fetch(apiPublica("/api/identidade/confirmar-codigo", empresa), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          validacaoId,
          codigo: somenteDigitos(codigoValidacao),
        }),
      });
      if (!confirmacao.ok) {
        throw new Error(
          await lerErroApi(confirmacao, "Código inválido ou expirado."),
        );
      }

      const prova = await confirmacao.json();
      const contextoResposta = await fetch(apiPublica("/api/identidade/contexto", empresa), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provaToken: prova.provaToken }),
      });
      if (!contextoResposta.ok) {
        throw new Error(
          await lerErroApi(
            contextoResposta,
            "A identidade foi confirmada, mas não foi possível carregar o cadastro.",
          ),
        );
      }

      const contextoJson = await contextoResposta.json();
      const contexto: ClienteContextoValidado = {
        cliente: contextoJson.cliente,
        aniversariantes: contextoJson.aniversariantes ?? [],
        cadastro: contextoJson.cadastro,
      };

      setProvaIdentidade(prova.provaToken);
      setClienteEncontrado(contexto);
      setForm((anterior) => ({ ...anterior, ...clienteParaForm(contexto) }));
      setIdentificacaoStatus("VERIFICADO");
      setRecuperacaoCadastralPendente(false);
      setSolicitarAtualizacaoCadastro(null);
      setAniversarianteSelecionadoId("");
      setErroIdentificacao("");
    } catch (error) {
      setErroIdentificacao(
        error instanceof Error ? error.message : "Não foi possível confirmar o código.",
      );
    } finally {
      setProcessandoIdentidade(false);
    }
  }

  async function iniciarRecuperacaoCadastral() {
    const documento = corpoDocumento(cpfIdentificacao);
    setProcessandoIdentidade(true);
    setErroIdentificacao("");

    try {
      const resposta = await fetch(apiPublica("/api/identidade/solicitar-recuperacao", empresa), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(documento),
      });
      if (!resposta.ok) {
        throw new Error(
          await lerErroApi(
            resposta,
            "Não foi possível registrar a validação cadastral pendente.",
          ),
        );
      }

      setClienteEncontrado(null);
      setProvaIdentidade(null);
      setIdentificacaoStatus("RECUPERACAO");
      setRecuperacaoCadastralPendente(true);
      setErroIdentificacao("");
    } catch (error) {
      setErroIdentificacao(
        error instanceof Error
          ? error.message
          : "Não foi possível registrar a validação cadastral pendente.",
      );
    } finally {
      setProcessandoIdentidade(false);
    }
  }

  /** Cadastro escolhido na lista (null = aniversariante novo). Com data guardada, o que foi digitado não conta. */
  const aniversarianteCadastrado = identificacaoStatus === "VERIFICADO"
    ? clienteEncontrado?.aniversariantes.find((item) => item.id === aniversarianteSelecionadoId) ?? null : null;
  const nascimentoGuardado = aniversarianteCadastrado?.dataNascimento ?? null;
  const nascimento = nascimentoGuardado ? { iso: null, erro: null } : lerNascimento(form.nascimentoAniversariante, form.dataFesta, hojeBrasilia());
  const idadeCalculada = idadeDaFesta(nascimentoGuardado ?? nascimento.iso, form.dataFesta);

  function selecionarAniversariante(id: string) {
    setAniversarianteSelecionadoId(id);
    setErrosCampo((atual) => atual.filter((e) => ![idPublico("nomeAniversariante"), idPublico("nascimentoAniversariante")].includes(e.campo)));
    if (id === "NOVO") {
      setForm((anterior) => ({
        ...anterior,
        nomeAniversariante: "",
        idadeAniversariante: "",
        nascimentoAniversariante: "",
        temaFesta: "",
      }));
      return;
    }

    const aniversariante = clienteEncontrado?.aniversariantes.find(
      (item) => item.id === id,
    );
    if (!aniversariante) return;

    setForm((anterior) => ({
      ...anterior,
      nomeAniversariante: aniversariante.nome,
      idadeAniversariante: "",
      nascimentoAniversariante: "",
      temaFesta: aniversariante.temaPadrao ?? "",
    }));
  }

  function alternarAdicional(id: string) {
    setForm((anterior) => ({
      ...anterior,
      adicionaisSelecionados: anterior.adicionaisSelecionados.includes(id)
        ? anterior.adicionaisSelecionados.filter((item) => item !== id)
        : [...anterior.adicionaisSelecionados, id],
      adicionaisEscolhas: anterior.adicionaisSelecionados.includes(id)
        ? Object.fromEntries(Object.entries(anterior.adicionaisEscolhas ?? {}).filter(([chave]) => chave !== id))
        : anterior.adicionaisEscolhas ?? {},
    }));
  }

  function alternarEscolha(adicionalId: string, itemId: string) {
    setForm((anterior) => {
      const atuais = anterior.adicionaisEscolhas?.[adicionalId] ?? [];
      const proximos = atuais.includes(itemId) ? atuais.filter((x) => x !== itemId) : [...atuais, itemId];
      return { ...anterior, adicionaisEscolhas: { ...(anterior.adicionaisEscolhas ?? {}), [adicionalId]: proximos } };
    });
  }

  /** true = horário vale; false = recusado (mensagem já mostrada); null = resposta antiga descartada (P2-R3). */
  async function revalidarHorarioAtual(convidadosInformados: number = convidados): Promise<boolean | null> {
    if (!form.dataFesta || !form.configuracaoId || !intervaloSelecionado) {
      setErro("Escolha uma data e um horário válidos para continuar.");
      return false;
    }

    ultimaRecusa.current = null;
    const intervalo = intervaloSelecionado;
    const acharCandidato = (periodos: PeriodoDisponibilidadePublica[]) => {
      const periodo = periodos.find((item) => item.configuracaoId === form.configuracaoId);
      const livre = periodo?.codigo === "HORARIO_LIVRE";
      const candidato = periodo?.horarios?.find(
        (item) =>
          item.inicio === intervalo.inicio &&
          (livre || item.fim === intervalo.fim) &&
          item.ajusteMinutos === Number(form.ajusteHorario),
      );
      return { periodo, livre, candidato };
    };
    setValidandoDisponibilidade(true);
    const resultado = await soAMaisRecente(revalidacaoSeq, async () => {
      const resposta = await fetch(
        // 2c-2: no horário livre, o fim vem da duração do pacote escolhido.
        // S-C: com os convidados, só conta salão livre que comporta (o mesmo que o servidor revalida na cotação).
        apiPublica(`/api/disponibilidade?data=${encodeURIComponent(form.dataFesta)}${fato?.duracaoMinutos ? `&duracao=${fato.duracaoMinutos}` : ""}${convidadosInformados >= 1 ? `&convidados=${convidadosInformados}` : ""}`, empresa),
        { cache: "no-store" },
      );
      if (!resposta.ok) throw new Error();
      const json = await resposta.json();
      // S-D (revisão do Astra, P2): o salão de preferência é conferido NESTA mesma consulta (mesma sequência e espera:
      // resposta antiga de qualquer das duas é descartada junto), no fim do candidato — que no horário livre já vem
      // pela duração do pacote escolhido (trocar de pacote revalida o salão na nova duração).
      const { candidato: c } = acharCandidato(json.data?.periodos ?? []);
      const preferido = salaoPreferido && empresa && c && convidadosInformados >= 1
        ? await situacaoDoPreferido(empresa, salaoPreferido.id, {
          data: form.dataFesta, configuracaoId: form.configuracaoId, inicio: c.inicio, fim: c.fim, convidados: convidadosInformados,
        })
        : null;
      return { json, preferido };
    });
    // Resposta de uma consulta mais antiga: descartada sem tocar em nada (a mais recente decide e encerra a espera).
    if (!resultado.vigente) return null;
    try {
      if (!resultado.ok) throw new Error();
      const { json, preferido } = resultado.valor;
      const periodos: PeriodoDisponibilidadePublica[] = json.data?.periodos ?? [];
      const { periodo, livre, candidato } = acharCandidato(periodos);
      if (livre && candidato && candidato.fim !== intervaloSelecionado.fim) {
        setForm((atual) => ({ ...atual, horarioFim: candidato.fim }));
      }

      if (candidato && candidato.status !== "DISPONIVEL" && candidato.capacidade?.motivo === "CAPACIDADE") {
        setErro(`Nenhum salão livre neste horário comporta ${convidadosInformados} convidados. Altere a quantidade ou volte à disponibilidade.`);
        return false;
      }

      if (!periodo || !candidato || candidato.status !== "DISPONIVEL") {
        setErro(
          "Este horário não está mais disponível. Volte à disponibilidade e escolha uma nova opção.",
        );
        return false;
      }

      if (preselecaoDisponibilidade && codigoPacote && candidato.pacotesVendaveis && !candidato.pacotesVendaveis.includes(codigoPacote)) {
        setCandidatosHorario(candidatosDisponiveis(periodo));
        setErro("Este pacote deixou de estar disponível no horário escolhido.");
        return false;
      }

      if (salaoPreferido && preferido?.tipo !== "livre") {
        ultimaRecusa.current = `O ${salaoPreferido.nome} não serve para ${convidadosInformados} convidados neste horário. Troque o salão ou a quantidade.`;
        setErro(ultimaRecusa.current);
        return false;
      }

      setCandidatosHorario(candidatosDisponiveis(periodo));
      setPeriodosDoDia(periodos);
      setConfigDisponibilidade({
        agenda: [],
        pacoteOverrides: origemInterna ? json.comercial?.pacoteOverrides ?? [] : [],
        descontos: json.comercial?.descontos ?? [],
        ...(json.comercial?.descontosEmpresa ? { descontosEmpresa: json.comercial.descontosEmpresa } : {}),
        ...campoPromocoes(json.comercial?.promocoes),
      });
      setHorarioRecusado(null);
      return true;
    } catch {
      setErro(
        "Não foi possível revalidar a disponibilidade agora. Tente novamente.",
      );
      return false;
    } finally {
      setValidandoDisponibilidade(false);
    }
  }

  function validarEtapaAtual() {
    // P2-R1 (Astra): depois do Pacote, com os convidados vindos da disponibilidade, a combinação alterada no chip precisa
    // estar confirmada (horário revalidado e cotação pronta) antes de qualquer etapa seguinte avançar ou enviar.
    const trava = travaAposConvidados({
      convidadosDaEntrada: preselecaoDisponibilidade && convidadosDaEntrada, etapa, etapaDosConvidados,
      cotacao: cotacaoEstado, erroCotacao: cotacaoAtual?.erro, revalidando: validandoDisponibilidade, horarioRecusado,
    });
    if (trava.tipo === "aguardar") {
      setErro(etapa === ETAPAS.length - 1 ? "Aguarde a confirmação do horário e do preço para enviar." : "");
      if (etapa < ETAPAS.length - 1) setAvancarAposCotacao(true);
      return false;
    }
    if (trava.tipo === "erro") {
      setErro(trava.mensagem);
      return false;
    }

    // Outra empresa (e extra da dona, F2): só vale pacote que o servidor oferece (lista já carregada).
    if (etapa === 0 && (!form.pacote || (!regrasKidmaisNaTela(marca.kidmais, form.pacote) && !pacote))) {
      setErro("Escolha um pacote para continuar.");
      return false;
    }

    if (etapa === 0 && salaoPreferido && form.pacote) {
      const fora = motivoForaDoSalao(fatosPacote, codigoServidorDoPacoteDaMarca(marca.kidmais, form.pacote) ?? form.pacote, salaoPreferido);
      if (fora) { setErro(`${fora} Escolha um pacote deste salão ou troque o salão.`); return false; }
    }

    if (etapa === 0 && preselecaoDisponibilidade && convidados > 0 && form.pacote) {
      const motivo = naoComportaNaTela(form.pacote);
      if (motivo) { setErro(motivo); return false; }
    }

    if (etapa === 0 && pacote?.sobConsulta) {
      setErro(`O Pizza Party está sob consulta. Fale com a ${marca.equipe} para confirmar disponibilidade e valor antes da formalização.`);
      return false;
    }

    if (
      etapa === 0 &&
      preselecaoDisponibilidade &&
      form.pacote &&
      form.dataFesta &&
      form.configuracaoId
    ) {
      const comercial = statusDataPacote(
        configDisponibilidade,
        form.pacote,
        form.dataFesta,
        form.horarioBase,
        regrasDisponibilidadeDaTela(marca.kidmais, fatosPacote, form.pacote),
        form.configuracaoId,
      );
      if (comercial.status === "indisponivel") {
        setErro(
          comercial.motivo ||
            "Este pacote não está disponível para a data e período escolhidos.",
        );
        return false;
      }
    }

    if (
      etapa === 1 &&
      (!form.dataFesta || !form.configuracaoId || !intervaloSelecionado || !form.statusDisponibilidade)
    ) {
      setErro("Escolha o horário e uma data no calendário.");
      return false;
    }

    if (etapa === etapaDosConvidados) {
      const mensagem = validarConvidadosDoPacote(convidados);
      if (mensagem) { setErro(mensagem); return false; }
      if (cotacaoEstado === 'carregando') { setErro(''); setAvancarAposCotacao(true); return false; }
      if (cotacaoEstado === 'erro') { setErro(cotacaoAtual?.erro ?? mensagemCotacao(undefined, undefined, marca.equipe)); return false; }
    }

    if (etapa === 3 && form.buffetDefinicao === 'agora') {
      const pendencia = resultadoBuffet === undefined ? 'Aguarde a consulta das opções de buffet.'
        : resultadoBuffet === null ? 'Não foi possível consultar as opções. Tente novamente ou escolha depois.'
        : faltaEscolha(resultadoBuffet, escolhasBuffet);
      if (pendencia) { setErro(pendencia); return false; }
    }

    if ((etapa === 4 || (!origemInterna && etapa === 8)) && adicionaisEstado !== 'ok') {
      setErro(adicionaisEstado === 'carregando' ? 'Aguarde a consulta dos adicionais.' : 'A consulta de adicionais está indisponível. Tente novamente antes de continuar.');
      return false;
    }

    if (etapa === 4 && form.adicionaisSelecionados.some(id => !Number.isSafeInteger(form.adicionaisQuantidades[id] ?? 1) || (form.adicionaisQuantidades[id] ?? 1) < 1)) {
      setErro('Informe quantidades inteiras maiores que zero para os extras selecionados.');
      return false;
    }

    if (etapa === 4 || (!origemInterna && etapa === 8)) {
      const pendencia = form.adicionaisSelecionados
        .map((id) => { const item = adicionaisDisponiveis?.find((a) => a.id === id); return item ? pendenciaEscolhas(item, form.adicionaisEscolhas?.[id] ?? []) : null; })
        .find(Boolean);
      if (pendencia) {
        if (etapa === 8) {
          setEditandoRevisao(true);
          setEtapa(4);
        }
        setErro(pendencia);
        return false;
      }
    }

    if (etapa === 5) {
      try { centavosComerciais(valorInformado); }
      catch {
        setErro("Informe um valor combinado válido, dentro do limite monetário e com precisão de centavos.");
        return false;
      }
    }

    if (etapa === 6) {
      if (origemInterna) {
        setErro(
          "O fluxo interno será liberado quando a autenticação da equipe estiver pronta. Não é seguro confiar em IDs enviados pelo navegador.",
        );
        return false;
      }

      if (identificacaoStatus === "RECUPERACAO") {
        setErro(
          `A validação cadastral ficou pendente. A ${marca.equipe} precisa confirmar sua identidade antes de continuar online.`,
        );
        return false;
      }

      if (!["VERIFICADO", "NOVO_CLIENTE"].includes(identificacaoStatus)) {
        setErro("Identifique o contratante para continuar.");
        return false;
      }

      const temContato =
        somenteDigitos(form.whatsapp).length >= 10 ||
        somenteDigitos(form.telefone).length >= 10;

      // Cada obrigatório que falta fica marcado no próprio campo, na ordem da tela; o primeiro recebe rolagem e foco.
      const pendentes: ErroCampo[] = [];
      const exigir = (falta: boolean, nome: string, mensagem: string) => { if (falta) pendentes.push({ campo: idPublico(nome), mensagem }); };
      exigir(!form.nomeCliente, "nomeCliente", form.cnpj ? "Informe a razão social." : "Informe o nome completo.");
      exigir(!form.cnpj && (somenteDigitos(form.cpf).length !== 11 || !cpfValido(form.cpf)), "cpf", "Informe um CPF válido.");
      const cpfRepresentante = somenteDigitos(form.representanteCpf ?? "");
      exigir(Boolean(form.cnpj) && cpfRepresentante.length > 0 && (cpfRepresentante.length !== 11 || !cpfValido(cpfRepresentante)), "representanteCpf", "Informe um CPF válido para o representante.");
      exigir(Boolean(form.cnpj) && cpfRepresentante.length > 0 && !form.representanteNome?.trim(), "representanteNome", "Informe o nome do representante.");
      exigir(!temContato, "whatsapp", "Informe WhatsApp ou telefone com DDD.");
      exigir(!form.email, "email", "Informe o e-mail.");
      exigir(somenteDigitos(form.cep).length !== 8, "cep", "Informe o CEP com 8 dígitos.");
      exigir(!form.logradouro, "logradouro", "Informe o endereço.");
      exigir(!form.numero, "numero", "Informe o número.");
      exigir(!form.bairro, "bairro", "Informe o bairro.");
      exigir(!form.cidade, "cidade", "Informe a cidade.");
      exigir(form.uf.length !== 2, "uf", "Informe a UF com 2 letras.");
      exigir(!form.nomeAniversariante, "nomeAniversariante", "Informe o nome do aniversariante.");
      exigir(Boolean(nascimento.erro), "nascimentoAniversariante", nascimento.erro ?? "");
      setErrosCampo(pendentes);
      if (pendentes.length) {
        setErro("");
        focarPrimeiroErro(pendentes, { resumoId: "fechamento-publico-erros" });
        return false;
      }

      if (identificacaoStatus === "VERIFICADO" && !provaIdentidade) {
        setErro("Sua validação de identidade expirou. Confirme o CPF novamente.");
        return false;
      }

      if (dadosCadastraisAlterados && solicitarAtualizacaoCadastro === null) {
        setErro(`Escolha se deseja atualizar o cadastro ${marca.da} com os dados revisados.`);
        return false;
      }
    }

    if (etapa === 8 && !form.formaPagamento) {
      setErro("Escolha a preferência de pagamento.");
      return false;
    }
    if (etapa === 8 && form.formaPagamento === "pix_parcelado") {
      try {
        validarPretensaoPix({ entrada: form.pixEntrada ? form.pixEntrada.replace(",", ".") : null,
          valorParcela: form.pixParcela ? form.pixParcela.replace(",", ".") : null,
          quantidadeParcelas: form.pixQuantidade ? Number(form.pixQuantidade) : null });
      } catch (error) {
        setErro(error instanceof Error ? error.message : "Confira a condição pretendida.");
        return false;
      }
    }

    return true;
  }

  async function continuar() {
    setAvancarAposCotacao(false);
    if (!validarEtapaAtual()) return;

    if (etapa === 0 && preselecaoDisponibilidade) {
      const aindaDisponivel = await revalidarHorarioAtual();
      if (!aindaDisponivel) return;
      if (!origemInterna && !editandoRevisao) registrarEventoPublico("pacote-escolhido", { empresa: empresaEvento });
      const proxima = origemInterna ? etapaAposPacote : 4;
      setEtapa(editandoRevisao ? 8 : proxima);
    } else {
      if (etapa === 0 && !origemInterna && !editandoRevisao) registrarEventoPublico("pacote-escolhido", { empresa: empresaEvento });
      setEtapa(origemInterna ? Math.min(etapa + 1, ETAPAS.length - 1) : editandoRevisao ? 8 : indicesEtapasVisiveis[etapaVisualAtual + 1]);
    }

    setEditandoRevisao(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const continuarAposCotacao = useEffectEvent(() => { void continuar(); });
  useEffect(() => {
    // A espera vale na etapa que confere convidados e, no fluxo de convidados primeiro, nas seguintes (P2-R1).
    const etapaQueEspera = etapa === etapaDosConvidados || (preselecaoDisponibilidade && convidadosDaEntrada && etapa > etapaDosConvidados);
    if (!avancarAposCotacao || !etapaQueEspera || validandoDisponibilidade || (cotacaoEstado !== 'ok' && cotacaoEstado !== 'erro')) return;
    const t = setTimeout(continuarAposCotacao, 0);
    return () => clearTimeout(t);
  }, [avancarAposCotacao, etapa, etapaDosConvidados, cotacaoEstado, validandoDisponibilidade, preselecaoDisponibilidade, convidadosDaEntrada]);

  // Mesmas conferências do "Continuar" da etapa Pacote (lista do servidor, cotação e horário). Se algo mudou, a etapa
  // Pacote aparece com o motivo; nada avança em silêncio.
  const aberturaIniciada = useRef(false);
  const abrirNosExtras = useEffectEvent(async () => {
    aberturaIniciada.current = true;
    if (form.pacote && fatosPacote && !pacote && !regrasKidmaisNaTela(marca.kidmais, form.pacote)) {
      setForm((anterior) => ({ ...anterior, pacote: "" }));
      setErro("O pacote escolhido na agenda não está mais disponível. Escolha outro.");
    } else if (!falhaPacotes) await continuar();
    setAbrindoNosExtras(false);
  });
  useEffect(() => {
    if (!abrindoNosExtras || !entradaResolvida || aberturaIniciada.current) return;
    if (!falhaPacotes && (!fatosPacote || (cotacaoEstado !== 'ok' && cotacaoEstado !== 'erro'))) return;
    const t = setTimeout(() => { void abrirNosExtras(); }, 0);
    return () => clearTimeout(t);
  }, [abrindoNosExtras, entradaResolvida, falhaPacotes, fatosPacote, cotacaoEstado]);

  // Volta para a agenda com a data, o pacote e o início já escolhidos.
  // Entrada recusada (formulário ainda vazio): convidados e data do próprio endereço.
  const linkAgenda = () => {
    const entrada = form.dataFesta ? null : new URLSearchParams(window.location.search);
    return paginaPublica("/disponibilidade", empresa, base, embutida) + buscaDaAgenda(entrada
      ? { convidados: convidadosDaUrl(entrada.get("convidados")) ?? 0, data: entrada.get("data") }
      : { convidados, data: form.dataFesta, pacote: codigoPacote, inicio: form.horarioInicio });
  };

  // S-C: validação do chip (sem pacote: o teto do pedido online e a forma do número).
  const validarConvidadosDoChip = (quantidade: number) =>
    marca.kidmais ? erroConvidadosFechamento(quantidade) : erroConvidadosEmpresa(quantidade);
  // S-D: "trocar" o salão volta à escolha com o mesmo horário e os convidados atuais.
  const linkTrocarSalao = () => {
    const p = new URLSearchParams(window.location.search);
    p.set("convidados", String(convidados));
    if (codigoPacote) p.set("pacote", codigoPacote); else p.delete("pacote");
    p.delete("aviso");
    return `${paginaPublica("/saloes", empresa, base, embutida)}?${p.toString()}`;
  };

  // S-C: novo número no chip: a cotação é refeita (a chave inclui os convidados) e o horário é revalidado; se o pacote
  // escolhido deixa de comportar, avisa e volta ao Pacote.
  async function alterarConvidados(quantidade: number) {
    // P2-R3 (rodada 3): a troca invalida QUALQUER revalidação pendente (do chip ou do Continuar) antes de tudo, inclusive
    // no retorno antecipado abaixo; sem consulta substituta, a espera termina aqui.
    invalidarPendentes(revalidacaoSeq);
    setValidandoDisponibilidade(false);
    setAvancarAposCotacao(false);
    atualizar("convidadosPagantes", quantidade);
    const motivo = form.pacote ? validarConvidadosDoPacote(quantidade) : null;
    if (motivo) {
      setEtapa(0);
      setErro(`${motivo} Escolha outro pacote para ${quantidade} convidados.`);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setHorarioRecusado(null);
    const valido = await revalidarHorarioAtual(quantidade);
    // null = uma troca mais nova já está em andamento: esta resposta não vale mais (P2-R3).
    // S-D: a revalidação já confere o salão de preferência (mesma sequência); a recusa dela vira a trava do chip.
    if (valido === false) setHorarioRecusado(ultimaRecusa.current ?? mensagemHorarioRecusado(quantidade));
  }

  function voltar() {
    setAvancarAposCotacao(false);
    setErro("");
    setEditandoRevisao(false);
    setEtapa((atual) =>
      !origemInterna ? indicesEtapasVisiveis[Math.max(0, etapaVisualAtual - 1)] : preselecaoDisponibilidade && atual === etapaAposPacote ? 0 : Math.max(atual - 1, 0),
    );
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function finalizar(event: FormEvent) {
    event.preventDefault();
    if (etapa !== 8 || envioEmCurso.current) return;
    // Com a soma ligada, o uso interno também espera: sem a cotação, a conta mostrada ainda é a antiga e o servidor recusaria (409).
    const somaSemCotacao = pagamentoSomaDia(form.formaPagamento, pagamento) && cotacaoEstado === "carregando";
    if ((!origemInterna && totalCalculado === null) || somaSemCotacao) { setErro("Aguarde a cotação atualizada."); return; }
    if (!validarEtapaAtual()) return;

    envioEmCurso.current = true;
    const aindaDisponivel = await revalidarHorarioAtual();
    if (!aindaDisponivel || !intervaloSelecionado || !form.configuracaoId) {
      envioEmCurso.current = false;
      return;
    }

    setEnviando(true);
    setErro("");
    // E2b (P2-C1): o destino que vai ao POST — a volta de uma recusa usa exatamente este, nunca a URL de entrada.
    const enviado: DestinoEnviado = {
      data: form.dataFesta, configuracaoId: form.configuracaoId, ajuste: form.ajusteHorario,
      inicio: intervaloSelecionado.inicio, fim: intervaloSelecionado.fim, convidados,
      ...(codigoPacote ? { pacote: codigoPacote } : {}),
    };

    try {
      const resposta = await fetch(apiPublica("/api/fechamentos", empresa), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(salaoPreferido ? { salaoPreferido: salaoPreferido.id } : {}),
          identidadeTipo:
            identificacaoStatus === "VERIFICADO"
              ? "CLIENTE_EXISTENTE"
              : "NOVO_CLIENTE",
          provaIdentidade:
            identificacaoStatus === "VERIFICADO" ? provaIdentidade : null,
          solicitarAtualizacaoCadastro:
            identificacaoStatus === "VERIFICADO" && dadosCadastraisAlterados
              ? Boolean(solicitarAtualizacaoCadastro)
              : false,
          aniversarianteIdExistente:
            identificacaoStatus === "VERIFICADO" &&
            aniversarianteSelecionadoId &&
            aniversarianteSelecionadoId !== "NOVO"
              ? aniversarianteSelecionadoId
              : null,
          ...form,
          idadeAniversariante: idadeCalculada?.idade ?? form.idadeAniversariante,
          dataNascimentoAniversariante: nascimento.iso,
          escolhasBuffet: form.buffetDefinicao === 'agora' ? escolhasBuffet : {},
          // Percentual mostrado para a forma escolhida: se a regra mudou desde então, o servidor recusa (409) e devolve a atual.
          ...(form.formaPagamento ? {
            descontoFormaPagamentoExibido: form.formaPagamento === "pix_avista" ? pagamento.pixAvistaPercentual
              : form.formaPagamento === "pix_parcelado" ? pagamento.pixParceladoPercentual : (pagamento.cartaoPercentual ?? 0),
            // A opção do buffet, também com Pix de 0%: se ela mudou no meio do caminho, o servidor pede nova conferência.
            somaDescontoDiaExibida: form.formaPagamento === "pix_avista" && pagamento.pixAvistaSomaDia === true,
            ...(valorInformado ? { valorFinalExibidoCentavos: Math.round(calcularTotalPagamento(valorInformado, form.formaPagamento, pagamento, partesDaTabela).total * 100) } : {}),
          } : {}),
          condicaoPixPretendida: form.formaPagamento === "pix_parcelado" ? {
            entrada: form.pixEntrada ? form.pixEntrada.replace(",", ".") : null,
            valorParcela: form.pixParcela ? form.pixParcela.replace(",", ".") : null,
            quantidadeParcelas: form.pixQuantidade ? Number(form.pixQuantidade) : null,
          } : null,
          // Horário configurado; horarioBase (legado) só para TURNO_1/TURNO_2.
          configuracaoId: enviado.configuracaoId,
          horarioBase: form.horarioBase || undefined,
          horarioInicio: enviado.inicio,
          horarioFim: enviado.fim,
          horarioExibicao: horario,
          referenciaTabela,
          descontoDiaUtilAtivo:
            descontoTela.origem === "dia_util",
          percentualDescontoDiaUtil:
            descontoTela.percentual,
          valorDescontoDiaUtil:
            calculoDesconto.valorDesconto,
          origemDesconto:
            descontoTela.origem,
          tituloDesconto:
            descontoTela.titulo,
          valorPacoteConsiderado,
          adicionaisValor,
          ...(!origemInterna && totalCalculado !== null ? { totalExibidoCentavos: Math.round(totalCalculado * 100) } : {}),
          totalCalculado,
          valorInformado,
          ...(!origemInterna && ativacaoMeta !== undefined && consentimentoMeta === ativacaoMeta
            ? { consentimentoMeta, fbc: fbcDoNavegador(empresaIdMeta) } : {}),
          status: "AGUARDANDO_APROVACAO",
        }),
      });

      if (!resposta.ok) {
        const falha = await resposta.json().catch(() => null);
        // E2b: salão recusado no envio (genérico ou com motivo) → volta à escolha de salões, sem pré-selecionar nada.
        const volta = destinoDaRecusaDoSalao(base ?? empresa, new URLSearchParams(window.location.search), enviado, falha, embutida && base == null);
        if (volta) {
          navegar.replace(volta);
          return;
        }
        // Regra de pagamento mudou depois que a tela carregou: mostra os valores novos e pede nova confirmação.
        if (falha?.codigo === "PRECO_MUDOU" && Number.isSafeInteger(falha.detalhes?.totalCentavos)) {
          setVersaoCotacao(v => v + 1);
          setErro(`O preço mudou para ${numeroParaMoeda(falha.detalhes.totalCentavos / 100)}. Confira e confirme novamente.`);
          return;
        }
        if (falha?.codigo === "REGRAS_PAGAMENTO_MUDARAM" && falha?.detalhes?.pagamento) {
          setRegrasAtualizadas(falha.detalhes.pagamento as RegrasPagamento);
          // A composição do preço também pode ter mudado com o mesmo total: a cotação é refeita junto.
          setVersaoCotacao(v => v + 1);
          setErro(falha.erro || "O desconto desta forma de pagamento mudou. Confira o novo valor e envie de novo.");
          return;
        }
        throw new Error(
          falha?.erro || "Não foi possível enviar o fechamento para conferência.",
        );
      }
      setConcluido(true);
      if (!origemInterna) registrarEventoPublico("pedido-enviado", { empresa: empresaEvento });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      setErro(
        error instanceof Error
          ? error.message
          : "Não foi possível enviar agora. Seus dados continuam nesta tela; tente novamente.",
      );
    } finally {
      envioEmCurso.current = false;
      setEnviando(false);
    }
  }

  const classePagina = origemInterna ? styles.page : `${styles.page} ${styles.publico} ${fonteTexto.variable} ${fonteTitulo.variable}`;
  const fundo = origemInterna ? <FestaDecoracao /> : <FundoFesta />;

  if (!entradaResolvida || (abrindoNosExtras && !entradaPublicaInvalida)) {
    return (
      <main className={classePagina} data-site-venda={origemInterna ? undefined : true}>
        {fundo}
        <section className={styles.successCard} role="status">
          <p className={styles.eyebrow}>Validando disponibilidade</p>
          <h1>Confirmando sua data e horário.</h1>
          <p className={styles.successText}>
            Aguarde um instante enquanto conferimos a agenda {marca.da}.
          </p>
        </section>
      </main>
    );
  }

  if (entradaPublicaInvalida && !origemInterna) {
    return (
      <main className={classePagina} data-site-venda={origemInterna ? undefined : true}>
        {fundo}
        <section className={styles.successCard}>
          <p className={styles.eyebrow}>Disponibilidade alterada</p>
          <h1>Precisamos escolher outro horário.</h1>
          <p className={styles.successText}>
            {erro || "O horário selecionado não está mais disponível."}
          </p>
          <a className={styles.primaryButton} href={linkAgenda()}>
            Voltar para disponibilidade
          </a>
        </section>
      </main>
    );
  }

  if (concluido) {
    return (
      <main className={classePagina} data-site-venda={origemInterna ? undefined : true}>
        {fundo}
        <section className={styles.successCard}>
          <div className={styles.confirmationBrand}><MarcaPublicaCabecalho logo={logo} /></div>
          <div className={styles.successIcon}>✓</div>
          <p className={styles.eyebrow}>Solicitação recebida</p>
          <h1>Agora {marca.a} confere os últimos detalhes.</h1>
          <p className={styles.successText}>
            A equipe vai revalidar a disponibilidade da agenda, o pacote,
            adicionais e o valor informado. Depois da aprovação, o contrato
            será disponibilizado para aceite e o pagamento poderá ser liberado.
          </p>

          <div className={styles.successSummary}>
            <div>
              <span>Pacote</span>
              <strong>{pacote?.nome}</strong>
            </div>
            <div>
              <span>Convidados pagantes</span>
              <strong>{convidados}</strong>
            </div>
            <div>
              <span>Data</span>
              <strong>
                {new Date(`${form.dataFesta}T12:00:00`).toLocaleDateString("pt-BR")}
              </strong>
            </div>
          </div>

          {salaoPreferido ? (
            <div className={styles.infoBox}>
              <strong>Salão de preferência: {salaoPreferido.nome} · a confirmação vem no contrato.</strong>
              <p>Emitir o contrato não reserva o salão; a reserva acontece quando você assina.</p>
            </div>
          ) : null}

          <div className={styles.warningBox}>
            <strong>A data ainda não está reservada.</strong>
            <p>
              Conforme a regra comercial {marca.da}, o envio das informações
              não garante reserva. A confirmação depende de disponibilidade,
              assinaturas {marca.da} e do cliente no contrato.
            </p>
          </div>

          {marca.kidmais && <>
          <a
            className={styles.primaryButton}
            href={CONTATO_KIDMAIS.whatsappUrl}
            target="_blank"
            rel="noreferrer"
          >
            Falar com a Kidmais no WhatsApp
          </a>

          <p className={styles.smallMuted}>
            WhatsApp Kidmais: {CONTATO_KIDMAIS.whatsapp}
          </p>
          </>}
          {!marca.kidmais && <ContatoEmpresa nome={marca.nome} contato={marca.contato} titulo={`Fale com ${marca.nome}`} />}
          {!origemInterna && <a className={`${styles.secondaryButton} ${styles.smallMuted}`} href={base == null && empresa ? `/b/${encodeURIComponent(empresa)}/meu-pedido` : "/meu-pedido"}{...(embutida ? { target: "_blank", rel: "noreferrer" } : {})}>Meu pedido</a>}
        </section>
      </main>
    );
  }

  return (
    <main className={classePagina} data-site-venda={origemInterna ? undefined : true}>
      {fundo}
      {!origemInterna && <UmamiPublico rota="/orcamento" empresa={empresaEvento} dados={{ origem: preselecaoDisponibilidade ? "disponibilidade" : "direto" }} />}

      <div className={styles.shell}>
        <header className={styles.header}>
          <MarcaPublicaCabecalho logo={logo} subtitle="Fechamento da sua festa" />

          {origemInterna ? <div className={styles.secureBadge}><span>●</span> Ambiente seguro</div> : <PausaGlobal classe={styles.pause} />}
        </header>

        <section className={styles.hero}>
          <p className={styles.eyebrow}>Vamos finalizar sua comemoração</p>
          <h1>Sua festa, organizada de um jeito simples.</h1>
          <p>
            Confirme os detalhes abaixo. Você poderá revisar tudo antes de
            enviar para conferência da {marca.equipe}.
          </p>
        </section>

        <nav className={styles.progress}>
          <div className={styles.progressTop}>
            <span>Etapa {etapaVisualAtual + 1} de {etapasVisiveis.length}</span>
            <strong>{etapasVisiveis[etapaVisualAtual]}</strong>
          </div>
          <div className={styles.progressTrack}>
            <div
              className={styles.progressFill}
              style={{ width: `${((etapaVisualAtual + 1) / etapasVisiveis.length) * 100}%` }}
            />
          </div>
        </nav>

        <div className={origemInterna ? undefined : styles.corpoPublico}>
        {!origemInterna && <aside className={styles.resumoPublico} aria-label="Resumo da festa">
          <button type="button" className={styles.alternarResumo} aria-expanded={resumoAberto} onClick={() => setResumoAberto(v => !v)}>
            Resumo da festa · {totalCalculado == null ? "A confirmar" : numeroParaMoeda(totalCalculado)}
          </button>
          <div className={resumoAberto ? styles.resumoAberto : styles.resumoDetalhes}>
            <strong>Resumo da festa</strong>
            <span>{form.dataFesta.split("-").reverse().join("/")} · {horario}</span>
            <span>{convidados} convidados</span><span>{pacote?.nome || "Escolha o pacote"}</span>
            <strong>Total · {totalCalculado == null ? "A confirmar" : numeroParaMoeda(totalCalculado)}</strong>
          </div>
        </aside>}
        <form className={styles.card} onSubmit={finalizar} noValidate>
          {etapa === 0 && (
            <section className={styles.step}>
              <StepTitle numero={numeroEtapaVisivel(0)} titulo="Escolha o pacote">
                {preselecaoDisponibilidade
                  ? "Escolha o pacote para a sua festa."
                  : "Primeiro selecione o tipo de festa. Na próxima etapa o calendário será ajustado às regras e às datas previamente liberadas para esse pacote."}
              </StepTitle>

              <div className={styles.packageIntro}>
              {preselecaoDisponibilidade && form.dataFesta && intervaloSelecionado ? (
                <div className={styles.infoBox}>
                  <a className={styles.secondaryButton} href={linkAgenda()}>
                    Alterar data ou horário
                  </a>
                </div>
              ) : null}
                {!empresa && <PacotesPdf mostrarDownload={origemInterna} />}
              </div>

              {convidadosDaEntrada && convidados >= 1 ? (
                <ConvidadosChip convidados={convidados} validar={validarConvidadosDoChip} onAlterar={(n) => { void alterarConvidados(n); }} />
              ) : null}

              {salaoPreferido ? (
                <div className={styles.guestChip}>
                  <span>Salão de preferência: <strong>{salaoPreferido.nome}</strong> · a confirmação vem no contrato</span>
                  <a href={linkTrocarSalao()}>trocar</a>
                </div>
              ) : null}

              {convidadosDaEntrada && cotacaoEstado === 'erro' && form.pacote ? (
                <div className={styles.infoBox} role="alert"><strong>{cotacaoAtual?.erro}</strong></div>
              ) : null}

              <EscolhaPacote
                veioDaDisponibilidade={Boolean(preselecaoDisponibilidade) && !origemInterna}
                itens={preselecaoDisponibilidade && !fatosPacote ? null : pacotesDaEtapa}
                falha={falhaPacotes}
                selecionado={form.pacote}
                convidados={convidadosDaEntrada && convidados >= 1 ? convidados : null}
                naoComporta={naoComportaNaTela}
                salao={salaoPreferido?.nome ?? null}
                onTentarNovamente={() => { setFalhaPacotes(false); setTentativaPacotes((n) => n + 1); }}
                onEscolher={(item) => {
                      const novoPacote = item.id as PacoteId;
                      if (novoPacote !== form.pacote) setEscolhasBuffet({});
                      atualizar("pacote", novoPacote);

                      if (
                        preselecaoDisponibilidade &&
                        form.dataFesta &&
                        form.configuracaoId
                      ) {
                        const comercial = statusDataPacote(
                          configDisponibilidade,
                          novoPacote,
                          form.dataFesta,
                          form.horarioBase,
                          regrasDisponibilidadeDaTela(marca.kidmais, fatosPacote, novoPacote),
                          form.configuracaoId,
                        );
                        atualizar(
                          "statusDisponibilidade",
                          comercial.status === "indisponivel"
                            ? ""
                            : comercial.status === "excecao"
                              ? "excecao"
                              : comercial.status === "consulta"
                                ? "consulta"
                                : "disponivel",
                        );
                        return;
                      }

                      limparHorario({ configuracaoId: "", horarioBase: "" });
                }}
              />
              {!marca.kidmais && pacotesDaEtapa?.length === 0 && <ContatoEmpresa nome={marca.nome} contato={marca.contato} />}

              {pacote && (
                <div className={styles.packageDetails}>
                  {pacote.sobConsulta && (
                    <div className={`${styles.detailWide} ${styles.consultNotice}`}>
                      <strong>Sob consulta</strong>
                      <p>A {marca.equipe} precisa confirmar disponibilidade e valor antes do fechamento e do contrato.</p>
                      <AdicionaisPizzaConsulta empresa={empresa} limites={{ minimo: pacote.minPagantes, maximo: pacote.maxPagantes }} />
                      {!empresa && <a href={CONTATO_KIDMAIS.whatsappUrl} target="_blank" rel="noreferrer">Falar com a Kidmais</a>}
                    </div>
                  )}
                  <div>
                    <span>Mínimo</span>
                    <strong>{pacote.minPagantes} pagantes</strong>
                  </div>
                  <div>
                    <span>Limite do pacote</span>
                    <strong>{pacote.limiteCadastrado ? `${pacote.maxPagantes} convidados` : "Não informado"}</strong>
                  </div>
                  <div className={styles.detailWide}>
                    <span>Buffet</span>
                    <p>{categoriasBuffet.length ? categoriasBuffet.map((categoria) => categoria.nome).join(", ") : fato ? "Composição não cadastrada." : pacote.buffet}</p>
                  </div>
                  <div className={styles.detailWide}>
                    <span>Duração</span>
                    <p>{fato ? (fato.duracaoMinutos == null ? "Duração não cadastrada." : `${fato.duracaoMinutos} minutos`) : pacote.duracao}</p>
                  </div>
                  {pacote.observacao && (
                    <div className={styles.detailWide}>
                      <span>Observação</span>
                      <p>{pacote.observacao}</p>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {etapa === 1 && pacote && (
            <section className={styles.step}>
              <StepTitle numero={numeroEtapaVisivel(1)} titulo="Confirme a data e o horário">
                {preselecaoDisponibilidade
                  ? "A seleção feita na tela de disponibilidade foi preservada. Você pode mantê-la ou alterar abaixo."
                  : "O horário funciona como filtro do calendário. Assim cada dia mostra um único status, sem misturar disponibilidade da manhã e da noite."}
              </StepTitle>

              {preselecaoDisponibilidade && form.dataFesta && intervaloSelecionado ? (
                <div className={styles.infoBox}>
                  <strong>Data e horário selecionados antes do fechamento</strong>
                  <p>
                    {form.dataFesta.split("-").reverse().join("/")} · {horario}.
                    A consulta não reservou a data e o horário será revalidado novamente antes da confirmação.
                  </p>
                  <a className={styles.secondaryButton} href={linkAgenda()}>
                    Alterar data ou horário
                  </a>
                </div>
              ) : null}

              <div className={styles.datePricePreview}>
                <div>
                  <span>Valor de tabela</span>
                  <strong>
                    {pacote.precoInicial == null ? "Sob consulta" : `A partir de ${numeroParaMoeda(pacote.precoInicial)}`}
                  </strong>
                </div>

                {form.dataFesta && descontoTela.ativo ? (
                  <>
                    <div className={styles.dateDiscountLine}>
                      <span>Desconto da data</span>
                      <strong>
                        -{textoPercentual(descontoTela.percentual * 100)}%
                      </strong>
                      <small>{descontoTela.titulo}</small>
                    </div>

                    <div className={styles.datePriceFinal}>
                      <span>Valor com desconto</span>
                      <strong>
                        A partir de{" "}
                        {numeroParaMoeda(
                          precoInicialComDesconto ??
                            pacote.precoInicial ?? 0
                        )}
                      </strong>
                    </div>
                  </>
                ) : (
                  <div className={styles.datePriceNeutral}>
                    <span>Valor para a data selecionada</span>
                    <strong>
                      {form.dataFesta
                        ? pacote.precoInicial == null
                          ? "Sob consulta"
                          : `A partir de ${numeroParaMoeda(pacote.precoInicial)}`
                        : "Selecione uma data para calcular"}
                    </strong>
                  </div>
                )}

                <small className={styles.datePriceFootnote}>
                  O valor exato é recalculado após informar a quantidade de
                  convidados. Descontos especiais da data aparecem aqui
                  automaticamente.
                </small>
              </div>

              {periodosDoDia.length > 0 ? (
                <div className={styles.fieldGroup}>
                  <span className={styles.groupLabel}>1. Escolha o horário</span>
                  {/* Horários configurados da agenda (qualquer quantidade); trocar refaz a escolha da data. */}
                  <div className={styles.optionGridTwo}>
                    {periodosDoDia.map((periodo) => (
                      <ChoiceCard
                        key={periodo.configuracaoId}
                        selected={form.configuracaoId === periodo.configuracaoId}
                        icon={periodo.codigo === "TURNO_1" ? "☀" : "✦"}
                        title={periodo.nome || `${periodo.horarioInicioPadrao} às ${periodo.horarioFimPadrao}`}
                        text={`${periodo.horarioInicioPadrao}–${periodo.horarioFimPadrao} · ver disponibilidade deste horário`}
                        onClick={() => {
                          setPreselecaoDisponibilidade(false);
                          limparHorario({ configuracaoId: periodo.configuracaoId, horarioBase: horarioLegadoDoCodigo(periodo.codigo) });
                        }}
                      />
                    ))}
                  </div>
                </div>
              ) : null}

              {pacote ? (
                <>
                  <span className={styles.calendarSectionLabel}>2. Escolha a data</span>

                  {avisoEconomizeTela && (
                    <div className={styles.discountCallout}>
                      <strong>
                        {avisoEconomizeTela.titulo}
                      </strong>
                      <p>
                        As datas elegíveis recebem o selo <b>{avisoEconomizeTela.selo}</b>.
                        {marca.A} também pode liberar promoções especiais em
                        outras datas, que aparecem com o percentual definido
                        no calendário.
                      </p>
                    </div>
                  )}

                  <CalendarioDisponibilidade
                    empresa={empresa}
                    descontoDiaUtil={pagamento.descontoDiaUtil}
                    pacote={form.pacote as PacoteId}
                    regrasPacote={regrasDisponibilidadeDaTela(marca.kidmais, fatosPacote, form.pacote)}
                    duracaoMinutos={fato?.duracaoMinutos ?? null}
                    configuracaoId={form.configuracaoId}
                    dataSelecionada={form.dataFesta}
                    onSelecionar={(data, status, candidatos, periodo, periodos) => {
                      setPreselecaoDisponibilidade(false);
                      setCandidatosHorario(candidatos);
                      if (periodos.length > 0) setPeriodosDoDia(periodos);
                      const preferido = candidatoPreferido(candidatos);
                      setForm((anterior) => ({
                        ...anterior,
                        dataFesta: data,
                        statusDisponibilidade: status,
                        ...(periodo ? {
                          configuracaoId: periodo.configuracaoId,
                          horarioBase: horarioLegadoDoCodigo(periodo.codigo),
                        } : {}),
                        ajusteHorario: preferido ? String(preferido.ajusteMinutos) : "0",
                        horarioInicio: preferido?.inicio ?? "",
                        horarioFim: preferido?.fim ?? "",
                      }));
                    }}
                    onTrocarHorario={(novoId) => {
                      setPreselecaoDisponibilidade(false);
                      const periodo = periodosDoDia.find((item) => item.configuracaoId === novoId);
                      limparHorario({ configuracaoId: novoId, horarioBase: horarioLegadoDoCodigo(periodo?.codigo) });
                    }}
                    onConfigChange={setConfigDisponibilidade}
                  />


                </>
              ) : (
                <div className={styles.infoBox}>
                  <strong>Escolha um horário para visualizar o calendário.</strong>
                  <p>
                    As cores são calculadas separadamente para cada horário configurado.
                  </p>
                </div>
              )}

              {form.dataFesta && (
                <>
                  <label className={styles.field}>
                    <span>Início da festa</span>
                    <select
                      value={form.ajusteHorario}
                      onChange={(e) => {
                        const escolhido = candidatosHorario.find((item) => String(item.ajusteMinutos) === e.target.value);
                        if (!escolhido) return;
                        setForm((anterior) => ({
                          ...anterior,
                          ajusteHorario: String(escolhido.ajusteMinutos),
                          horarioInicio: escolhido.inicio,
                          horarioFim: escolhido.fim,
                        }));
                      }}
                    >
                      {candidatosHorario.map((item) => (
                        <option key={item.ajusteMinutos} value={String(item.ajusteMinutos)}>
                          {item.inicio} às {item.fim} · {rotuloAjuste(item.ajusteMinutos)}
                        </option>
                      ))}
                    </select>
                    <small>
                      Apenas os inícios realmente livres para esta data aparecem.
                    </small>
                    <small>
                      Horário desejado: {horario || "-"}. O horário será
                      revalidado antes da confirmação.
                    </small>
                  </label>

                  {form.statusDisponibilidade === "consulta" && (
                    <div className={styles.consultNotice}>
                      <strong>Esta data será enviada para avaliação.</strong>
                      <p>
                        Você pode continuar o fechamento normalmente. {marca.A}
                        decidirá se abre exceção para este pacote e horário.
                      </p>
                    </div>
                  )}
                </>
              )}

              <div className={styles.infoBox}>
                <strong>Como ler o calendário?</strong>
                <p>
                  Verde = disponível; azul = pode ser solicitado para análise;
                  vermelho = horário ocupado ou bloqueado. A cor vale apenas
                  para o horário selecionado acima.
                </p>
              </div>
            </section>
          )}

          {etapa === 2 && (
            <section className={styles.step}>
              <StepTitle numero={numeroEtapaVisivel(2)} titulo="Quantos convidados pagantes?">
                {marca.kidmais ? "A Kidmais atende até 150 pessoas; alguns pacotes possuem limite menor." : "Cada pacote tem um limite próprio de convidados."}
              </StepTitle>

              <label className={styles.field}>
                <span>Quantidade de convidados pagantes</span>
                <input
                  type="number"
                  min={preselecaoDisponibilidade ? 1 : pacote?.minPagantes ?? 1}
                  max={pacote?.maxPagantes ?? 150}
                  inputMode="numeric"
                  placeholder="Ex.: 50"
                  value={form.convidadosPagantes}
                  onChange={(e) =>
                    atualizar(
                      "convidadosPagantes",
                      e.target.value ? Number(e.target.value) : ""
                    )
                  }
                />
                {pacote && (
                  <small>
                    Mínimo do {pacote.nome}: {pacote.minPagantes}.{pacote.limiteCadastrado ? ` Máximo: ${pacote.maxPagantes}.` : ""}
                  </small>
                )}
              </label>

              <div className={styles.quickChoices}>
                {ATALHOS_CONVIDADOS
                  .filter(
                    (qtd) =>
                      !pacote ||
                      (qtd >= pacote.minPagantes && qtd <= pacote.maxPagantes)
                  )
                  .map((qtd) => (
                    <button
                      type="button"
                      key={qtd}
                      onClick={() => atualizar("convidadosPagantes", qtd)}
                    >
                      {qtd}
                    </button>
                  ))}
              </div>

              {cotacaoEstado === 'carregando' && <p role="status">Calculando o preço da sua festa…</p>}
              {cotacaoEstado === 'erro' && erro !== cotacaoAtual?.erro && <div className={styles.infoBox} role="alert"><strong>{cotacaoAtual?.erro}</strong></div>}
              {referenciaTabela != null && cotacaoAtual?.dados && (
                <div className={styles.priceReference}>
                  <span>Preço da tabela para sua festa</span>

                  {calculoDesconto.valorDesconto > 0 ? (
                    <>
                      <div className={styles.discountPriceLine}>
                        <del>{numeroParaMoeda(referenciaTabela)}</del>
                        <span>{cotacaoAtual.dados.desconto.titulo ?? `-${textoPercentual(calculoDesconto.percentual)}%`}</span>
                      </div>
                      <strong>
                        {numeroParaMoeda(calculoDesconto.valorPacoteComDesconto)}
                      </strong>
                      <small>
                        Você economiza {numeroParaMoeda(calculoDesconto.valorDesconto)}
                        no valor do pacote nesta data. Adicionais não entram
                        neste desconto.
                      </small>
                    </>
                  ) : (
                    <>
                      <strong>{numeroParaMoeda(referenciaTabela)}</strong>
                      <small>
                        {descricaoCotacao(cotacaoAtual.dados, convidados)}. Calculado com a tabela publicada; o
                        valor final é conferido {marca.pela} conforme as condições combinadas.
                      </small>
                    </>
                  )}
                </div>
              )}
            </section>
          )}

          {etapa === 3 && (
            <section className={styles.step}>
              <StepTitle numero={numeroEtapaVisivel(3)} titulo="Preferências do buffet">
                Você pode informar suas preferências agora ou deixar essa
                definição para depois. Esta etapa não é obrigatória.
              </StepTitle>

              <div className={styles.buffetDecisionGrid}>
                <button
                  type="button"
                  className={`${styles.buffetDecisionCard} ${
                    form.buffetDefinicao === "agora"
                      ? styles.buffetDecisionSelected
                      : ""
                  }`}
                  onClick={() => atualizar("buffetDefinicao", "agora")}
                >
                  <span className={styles.radioVisual}>
                    {form.buffetDefinicao === "agora" ? "✓" : ""}
                  </span>
                  <strong>Quero informar agora</strong>
                  <p>
                    Registre suas preferências de salgados, bebidas, doces,
                    bolo e outros itens.
                  </p>
                </button>

                <button
                  type="button"
                  className={`${styles.buffetDecisionCard} ${
                    form.buffetDefinicao === "depois"
                      ? styles.buffetDecisionSelected
                      : ""
                  }`}
                  onClick={() => atualizar("buffetDefinicao", "depois")}
                >
                  <span className={styles.radioVisual}>
                    {form.buffetDefinicao === "depois" ? "✓" : ""}
                  </span>
                  <strong>Prefiro definir depois</strong>
                  <p>
                    Você continua o fechamento normalmente e combina o buffet
                    posteriormente com a {marca.equipe}.
                  </p>
                </button>
              </div>

              {form.buffetDefinicao === "agora" && (
                <>
                  <div className={styles.buffetInfoBox}>
                    <strong>Preferências preliminares</strong>
                    <p>
                      Informe o que já deseja definir. A equipe confirmará as
                      opções disponíveis dentro do pacote escolhido.
                    </p>
                  </div>

                  {resultadoBuffet === null && <button type="button" onClick={() => setTentativaBuffet(v => v + 1)}>Tentar consultar o buffet novamente</button>}
                  {categoriasBuffet.map(categoria=>{
                    const escolhidos=escolhasBuffet[categoria.codigo]??[];
                    const cheio=escolhidos.length>=categoria.max;
                    const aberta=categoriasAbertas.includes(categoria.codigo);
                    const visiveis=aberta?categoria.itens:categoria.itens.filter((item,i)=>i<OPCOES_VISIVEIS_BUFFET||escolhidos.includes(item.id));
                    const ocultas=categoria.itens.length-visiveis.length;
                    return <fieldset key={categoria.codigo} className={styles.buffetCategoria}>
                    <legend className={styles.buffetCategoriaTitulo}>{ICONE_CATEGORIA[categoria.codigo]&&<span aria-hidden="true">{ICONE_CATEGORIA[categoria.codigo]}</span>}{categoria.nome}</legend>
                    <span>{fraseEscolhas(categoria.min, categoria.max)}</span>
                    <span className={`${styles.buffetContador} ${cheio?styles.buffetContadorCheio:''}`} aria-live="polite">{escolhidos.length} de {categoria.max}{cheio?' · limite atingido':' escolhidos'}</span>
                    <div className={styles.buffetOpcoes}>{visiveis.map(item=>{
                      const selecionado=escolhidos.includes(item.id);
                      return <label key={item.id} className={`${styles.buffetOpcao} ${selecionado?styles.buffetOpcaoMarcada:''} ${!selecionado&&cheio?styles.buffetOpcaoBloqueada:''}`}>
                        <input type="checkbox" checked={selecionado} disabled={!selecionado&&cheio} onChange={()=>{
                          const atuais=escolhasBuffet[categoria.codigo]??[];
                          if(!selecionado&&atuais.length>=categoria.max){setErro(`Escolha até ${categoria.max} em ${categoria.nome}.`);return;}
                          setErro('');
                          const proximos=selecionado?atuais.filter(id=>id!==item.id):[...atuais,item.id];
                          setEscolhasBuffet({...escolhasBuffet,[categoria.codigo]:proximos});
                          const nomeEscolhas=categoria.itens.filter(i=>proximos.includes(i.id)).map(i=>i.nome).join(', ');
                          const campo=CAMPO_CATEGORIA[categoria.codigo];
                          if(campo){
                            if(campo==='buffetBolo'){
                              const outra=categoria.codigo==='MASSA_BOLO'?'RECHEIO_BOLO':'MASSA_BOLO';
                              const cOutra=categoriasBuffet.find(c=>c.codigo===outra);
                              const textoOutra=cOutra?.itens.filter(i=>(escolhasBuffet[outra]??[]).includes(i.id)).map(i=>i.nome).join(', ')??'';
                              setForm(f=>({...f,buffetBolo:categoria.codigo==='MASSA_BOLO'?`Massa: ${nomeEscolhas}; Recheio: ${textoOutra}`:`Massa: ${textoOutra}; Recheio: ${nomeEscolhas}`}));
                            }else setForm(f=>({...f,[campo]:nomeEscolhas}));
                          }
                        }}/><span>{item.nome}</span>
                      </label>;
                    })}</div>
                    {(ocultas>0||(aberta&&categoria.itens.length>OPCOES_VISIVEIS_BUFFET))&&<button type="button" className={styles.buffetVerMais} aria-expanded={aberta}
                      onClick={()=>setCategoriasAbertas(aberta?categoriasAbertas.filter(c=>c!==categoria.codigo):[...categoriasAbertas,categoria.codigo])}>
                      {aberta?'Mostrar menos ▴':`Ver mais ${ocultas} ${ocultas===1?'opção':'opções'} ▾`}
                    </button>}
                  </fieldset>;})}

                  <div className={styles.buffetFormGrid}>
                    {!categoriasBuffet.some(c=>c.codigo==='SALGADOS')&&<label className={styles.field}>
                      <span>Salgados</span>
                      <textarea
                        rows={3}
                        placeholder="Ex.: preferências de salgados..."
                        value={form.buffetSalgados}
                        onChange={(e) =>
                          atualizar("buffetSalgados", e.target.value)
                        }
                      />
                    </label>}

                    <label className={styles.field}>
                      <span>Bebidas e sucos</span>
                      <textarea
                        rows={3}
                        placeholder="Ex.: sabores de suco, bebidas..."
                        value={form.buffetBebidas}
                        onChange={(e) =>
                          atualizar("buffetBebidas", e.target.value)
                        }
                      />
                    </label>

                    {!categoriasBuffet.some(c=>c.codigo==='DOCES')&&<label className={styles.field}>
                      <span>Doces</span>
                      <textarea
                        rows={3}
                        placeholder="Ex.: preferências de doces..."
                        value={form.buffetDoces}
                        onChange={(e) =>
                          atualizar("buffetDoces", e.target.value)
                        }
                      />
                    </label>}

                    {!categoriasBuffet.some(c=>c.codigo==='MASSA_BOLO')&&<label className={styles.field}>
                      <span>Bolo</span>
                      <textarea
                        rows={3}
                        placeholder="Ex.: sabor, recheio ou observações..."
                        value={form.buffetBolo}
                        onChange={(e) =>
                          atualizar("buffetBolo", e.target.value)
                        }
                      />
                    </label>}

                    {marca.kidmais && (['buffetLembrancinha','buffetEmpratado','buffetBombom'] as const).map((key,i)=>(i===0 ? ['mini','completa','premium'].includes(form.pacote)||form.adicionaisSelecionados.some(a=>a.startsWith('lembrancinha')) : form.pacote==='premium'||form.adicionaisSelecionados.includes(i===1?'empratado':'bombom'))&&!categoriasBuffet.some(c=>c.codigo===['LEMBRANCINHAS','EMPRATADOS','BOMBONS'][i])&&<label className={styles.field} key={key}><span>{['Lembrancinha','Empratado','Bombom'][i]}</span><textarea rows={2} maxLength={2000} value={form[key]} onChange={e=>atualizar(key,e.target.value)} placeholder="Não definido"/></label>)}
                    <label className={`${styles.field} ${styles.spanTwo}`}>
                      <span>Outras preferências do buffet</span>
                      <textarea
                        rows={3}
                        placeholder="Outros itens ou observações sobre o buffet."
                        value={form.buffetOutros}
                        onChange={(e) =>
                          atualizar("buffetOutros", e.target.value)
                        }
                      />
                    </label>
                  </div>
                </>
              )}

              {form.buffetDefinicao === "depois" && (
                <div className={styles.infoBox}>
                  <strong>Sem problema.</strong>
                  <p>
                    O buffet ficará marcado como “a definir” e poderá ser
                    escolhido posteriormente, sem impedir o fechamento.
                  </p>
                </div>
              )}
            </section>
          )}

          {etapa === 4 && (
            <section className={styles.step}>
              <StepTitle numero={numeroEtapaVisivel(4)} titulo={origemInterna ? "Quer adicionar algo à festa?" : "Extras"}>
                Selecione apenas o que foi solicitado. O valor será conferido
                pela equipe antes do contrato.
              </StepTitle>

              {marca.kidmais && form.pacote === "premium" && <p>A Festa Premium inclui 4 bombons. Informe abaixo somente a quantidade extra desejada; nenhuma compra extra é obrigatória.</p>}
              {adicionaisEstado === "carregando" && <p role="status">Consultando os adicionais deste pacote…</p>}
              {adicionaisEstado === "erro" && (
                <div className={styles.infoBox} role="alert">
                  <strong>{mensagemFalhaAdicionais(consultaAdicionais?.codigo, false, marca.equipe)}</strong>
                  <p>Nenhum adicional foi selecionado. Tente novamente para continuar.</p>
                  <button type="button" onClick={() => setTentativaAdicionais((n) => n + 1)}>Tentar novamente</button>
                </div>
              )}
              {adicionaisEstado === "ok" && (
                <>
                  {agruparPorCategoria(adicionaisDisponiveis ?? []).length === 0 && <p>Nenhum adicional disponível para este pacote.</p>}
                  {agruparPorCategoria(adicionaisDisponiveis ?? []).map((grupo) => (
                    <div className={styles.additionalSection} key={grupo.categoria}>
                      <div className={styles.additionalSectionTopo}><h3>{grupo.titulo}</h3><span>{grupo.itens.length} {grupo.itens.length === 1 ? "opção" : "opções"}</span></div>
                      <div className={styles.additionalGrid}>
                        {grupo.itens.map((item) => {
                          const preco = item.preco;
                          const selected = form.adicionaisSelecionados.includes(item.id);
                          return (
                            <div key={item.id} className={selected && item.escolhas ? styles.additionalItemAberto : undefined}>
                              <button
                                type="button"
                                role="checkbox"
                                aria-checked={selected}
                                className={`${styles.additionalCard} ${selected ? styles.additionalSelected : ""}`}
                                onClick={() => alternarAdicional(item.id)}
                              >
                                <span className={styles.checkBox}>{selected ? "✓" : ""}</span>
                                <span className={styles.additionalTexto}>
                                  <strong>{item.nome}</strong>
                                  <b>{numeroParaMoeda(preco)}<small>{rotuloUnidade(item.unidadeCobranca)}</small></b>
                                </span>
                              </button>
                              {selected && aceitaQuantidade(item.unidadeCobranca) && (() => {
                                const quantidade = form.adicionaisQuantidades[item.id] ?? 1;
                                const definir = (valor: number) => atualizar("adicionaisQuantidades", { ...form.adicionaisQuantidades, [item.id]: Math.max(1, Math.round(valor) || 1) });
                                return <div className={styles.quantidadeLinha}>
                                  <span>{item.unidadeCobranca === "CENTO" ? "Centos" : "Quantidade extra"}</span>
                                  <span className={styles.stepper}>
                                    <button type="button" aria-label={`Diminuir ${item.nome}`} disabled={quantidade <= 1} onClick={() => definir(quantidade - 1)}>−</button>
                                    <input type="number" min={1} step={1} aria-label={item.unidadeCobranca === "CENTO" ? `Quantos centos de ${item.nome}` : `Quantidade extra de ${item.nome}`} value={quantidade} onChange={e => definir(Number(e.target.value))} />
                                    <button type="button" aria-label={`Aumentar ${item.nome}`} onClick={() => definir(quantidade + 1)}>+</button>
                                  </span>
                                  <span>= {numeroParaMoeda(totalDoAdicional(item, quantidade, convidados))}</span>
                                </div>;
                              })()}
                              {selected && item.escolhas && (
                                <fieldset className={styles.escolhasAdicional}>
                                  <legend>{item.escolhas.max ? `Escolha até ${item.escolhas.max} opções` : "Escolha as opções"}</legend>
                                  {item.escolhas.itens.map((opcao) => {
                                    const marcada = (form.adicionaisEscolhas?.[item.id] ?? []).includes(opcao.id);
                                    const cheio = !marcada && item.escolhas!.max !== null && (form.adicionaisEscolhas?.[item.id] ?? []).length >= item.escolhas!.max;
                                    return (
                                      <label key={opcao.id} className={`${styles.buffetOpcao} ${marcada ? styles.buffetOpcaoMarcada : ""} ${cheio ? styles.buffetOpcaoBloqueada : ""}`}>
                                        <input type="checkbox" checked={marcada} disabled={cheio} onChange={() => alternarEscolha(item.id, opcao.id)} />
                                        <span>{opcao.nome}</span>
                                      </label>
                                    );
                                  })}
                                </fieldset>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}

                  <div className={styles.liveTotals}>
                    <div>
                      <span>Pacote</span>
                      <strong>
                        {valorPacoteConsiderado != null
                          ? numeroParaMoeda(valorPacoteConsiderado)
                          : "A confirmar"}
                      </strong>
                      {descontoTela.ativo && (
                        <small>
                          Desconto aplicado: -
                          {numeroParaMoeda(calculoDesconto.valorDesconto)}
                        </small>
                      )}
                    </div>

                    <div>
                      <span>Adicionais selecionados</span>
                      <strong>{numeroParaMoeda(adicionaisValor)}</strong>
                      <small>
                        {form.adicionaisSelecionados.length}{" "}
                        {form.adicionaisSelecionados.length === 1
                          ? "item selecionado"
                          : "itens selecionados"}
                      </small>
                    </div>

                    <div className={styles.liveTotalGrand}>
                      <span>Valor total da festa</span>
                      <strong>
                        {totalCalculado != null
                          ? numeroParaMoeda(totalCalculado)
                          : "A confirmar"}
                      </strong>
                      <small>
                        Atualiza instantaneamente conforme você adiciona ou remove itens.
                      </small>
                    </div>
                  </div>

                  {marca.kidmais && (adicionaisDisponiveis ?? []).some((item) => item.categoria === "MESA") && (
                    <div className={styles.infoBox}>
                      <strong>Referência de tamanho das mesas</strong>
                      <p>
                        Pequena: até 50 pessoas. Média: 60 a 100. Grande: 110 a 150.
                      </p>
                    </div>
                  )}

                  <label className={styles.field}>
                    <span>Alterações combinadas no pacote</span>
                    <textarea
                      rows={4}
                      placeholder="Ex.: retirar item, substituir opção, condição negociada..."
                      value={form.alteracoesPacote}
                      onChange={(e) => atualizar("alteracoesPacote", e.target.value)}
                    />
                  </label>

                  <label className={styles.field}>
                    <span>Observações para a {marca.equipe}</span>
                    <textarea
                      rows={4}
                      placeholder="Inclua qualquer informação importante para o fechamento."
                      value={form.observacoesCliente}
                      onChange={(e) =>
                        atualizar("observacoesCliente", e.target.value)
                      }
                    />
                  </label>
                </>
              )}
            </section>
          )}

          {etapa === 5 && (
            <section className={styles.step}>
              <StepTitle numero={numeroEtapaVisivel(5)} titulo="Confirme o valor combinado">
                O sistema mostra referências da tabela, mas {marca.a} continua
                responsável pela aprovação do valor final.
              </StepTitle>

              {convidadosDaEntrada && convidados >= 1 ? (
                <ConvidadosChip convidados={convidados} validar={validarConvidadosDoChip} onAlterar={(n) => { void alterarConvidados(n); }} />
              ) : null}
              {convidadosDaEntrada && (horarioRecusado || cotacaoEstado === 'erro') ? (
                <div className={styles.warningBox} role="alert"><strong>{horarioRecusado ?? cotacaoAtual?.erro}</strong></div>
              ) : null}
              {convidadosDaEntrada && !horarioRecusado && (validandoDisponibilidade || cotacaoEstado === 'carregando') ? (
                <p role="status">Confirmando o horário e o preço para {convidados} convidados…</p>
              ) : null}

              <div className={styles.valueCards}>
                <div>
                  <span>Pacote • referência</span>
                  <strong>
                    {referenciaTabela != null
                      ? numeroParaMoeda(referenciaTabela)
                      : "A confirmar"}
                  </strong>
                </div>

                {descontoTela.ativo && (
                  <div className={styles.discountValueCard}>
                    <span>Desconto da data</span>
                    <strong>
                      -{numeroParaMoeda(calculoDesconto.valorDesconto)}
                    </strong>
                    <small>{textoPercentual(descontoTela.percentual * 100)}% sobre o valor do pacote</small>
                  </div>
                )}

                {descontoTela.ativo && (
                  <div>
                    <span>Pacote após desconto</span>
                    <strong>
                      {numeroParaMoeda(
                        calculoDesconto.valorPacoteComDesconto
                      )}
                    </strong>
                  </div>
                )}

                <div>
                  <span>Valor dos adicionais</span>
                  <strong>{numeroParaMoeda(adicionaisValor)}</strong>
                </div>

                <div className={styles.totalValueCard}>
                  <span>Valor total calculado</span>
                  <strong>
                    {totalCalculado != null
                      ? numeroParaMoeda(totalCalculado)
                      : "A confirmar"}
                  </strong>
                </div>

                <div>
                  <span>Valor combinado</span>
                  <strong>
                    {valorInformado > 0
                      ? numeroParaMoeda(valorInformado)
                      : "Digite abaixo"}
                  </strong>
                </div>
              </div>

              <label className={styles.field}>
                <span>Valor total combinado no atendimento</span>
                <input
                  className={styles.moneyInput}
                  type="text"
                  inputMode="numeric"
                  placeholder="R$ 0,00"
                  value={form.valorCombinado}
                  onChange={(e) => {
                    const digitos = e.target.value.replace(/\D/g, "");
                    atualizar(
                      "valorCombinado",
                      digitos ? formatarMoedaDigitada(digitos) : ""
                    );
                  }}
                />
              </label>

              {totalCalculado != null && (
                <button
                  type="button"
                  className={styles.useCalculatedButton}
                  onClick={() =>
                    atualizar(
                      "valorCombinado",
                      formatarMoedaDigitada(String(Math.round(totalCalculado * 100)))
                    )
                  }
                >
                  Usar valor calculado ({numeroParaMoeda(totalCalculado)})
                </button>
              )}

              {descontoTela.ativo && (
                <div className={styles.discountAppliedNotice}>
                  <strong>Desconto comercial aplicado</strong>
                  <p>
                    Esta data possui {textoPercentual(descontoTela.percentual * 100)}% de
                    desconto sobre o valor do pacote. Os adicionais permanecem
                    com seus valores normais.
                  </p>
                </div>
              )}

              <div className={styles.infoBox}>
                <strong>Pagamento</strong>
                <p>{textoCondicoesPagamento({ ...marca, pagamento })}</p>
              </div>
            </section>
          )}

          {etapa === 6 && (
            <section className={styles.step}>
              <StepTitle numero={numeroEtapaVisivel(6)} titulo="Dados para o fechamento">
                {origemInterna
                  ? "Confira os dados do contratante antes de continuar."
                  : "Use seu CPF ou o CNPJ da empresa para localizar um cadastro existente ou continuar com um novo cadastro."}
              </StepTitle>

              {!origemInterna && identificacaoStatus === "AGUARDANDO_CPF" && (
                <div className={styles.identificationPanel}>
                  <div className={styles.identificationIntro}>
                    <strong>Já fez festa com {marca.a}?</strong>
                    <p>
                      Não precisa lembrar. Informe seu CPF (ou o CNPJ, se a contratante for uma empresa)
                      e o sistema verifica automaticamente se já existe um cadastro.
                    </p>
                  </div>
                  <div className={styles.documentChoice} role="radiogroup" aria-label="Tipo de documento do contratante">
                    {(["CPF", "CNPJ"] as const).map((tipo) => (
                      <button
                        key={tipo}
                        type="button"
                        role="radio"
                        aria-checked={tipoDocumentoIdentificacao === tipo}
                        className={tipoDocumentoIdentificacao === tipo ? styles.documentChoiceSelected : ""}
                        onClick={() => {
                          if (tipo === tipoDocumentoIdentificacao) return;
                          setTipoDocumentoIdentificacao(tipo);
                          setCpfIdentificacao("");
                          setErroIdentificacao("");
                        }}
                      >
                        {tipo === "CPF" ? "Pessoa física (CPF)" : "Empresa (CNPJ)"}
                      </button>
                    ))}
                  </div>
                  <label className={styles.field}>
                    <span>{tipoDocumentoIdentificacao === "CNPJ" ? "CNPJ da empresa contratante *" : "CPF do contratante *"}</span>
                    <input
                      type="text"
                      inputMode={tipoDocumentoIdentificacao === "CNPJ" ? "text" : "numeric"}
                      autoCapitalize={tipoDocumentoIdentificacao === "CNPJ" ? "characters" : "off"}
                      autoComplete="off"
                      placeholder={tipoDocumentoIdentificacao === "CNPJ" ? "00.000.000/0000-00" : "000.000.000-00"}
                      value={cpfIdentificacao}
                      onChange={(e) => {
                        setCpfIdentificacao(formatarDocumento(e.target.value, tipoDocumentoIdentificacao));
                        setErroIdentificacao("");
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className={styles.primaryButton}
                    onClick={buscarClientePorCpf}
                  >
                    Continuar
                  </button>
                </div>
              )}

              {!origemInterna && identificacaoStatus === "CLIENTE_ENCONTRADO" && (
                <div className={styles.identificationPanel}>
                  <span className={styles.foundBadge}>Cadastro encontrado</span>
                  <h3>Encontramos um cadastro para este {cnpjDaIdentificacao(cpfIdentificacao) ? "CNPJ" : "CPF"}.</h3>
                  <p className={styles.identificationText}>
                    Para proteger seus dados, nenhuma informação pessoal é exibida antes da validação.{" "}
                    {canaisIdentidade.length > 0 && canaisIdentidade.every((item) => item.canal === "EMAIL")
                      ? "O código será enviado para o e-mail cadastrado."
                      : "O código será enviado pelo WhatsApp transacional oficial para o número cadastrado."}
                  </p>

                  {canaisIdentidade.length > 0 ? (
                    <div className={styles.birthdayGrid}>
                      {canaisIdentidade.map((item) => (
                        <button
                          key={item.canal}
                          type="button"
                          className={`${styles.birthdayCard} ${
                            canalSelecionado === item.canal ? styles.birthdaySelected : ""
                          }`}
                          onClick={() => setCanalSelecionado(item.canal)}
                        >
                          <strong>
                            {rotuloCanal(item.canal)}
                          </strong>
                          <span>{item.destinoMascarado}</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className={styles.warningBox}>
                      <strong>Não há contato disponível para envio automático.</strong>
                      <p>A {marca.equipe} precisará validar seu cadastro manualmente.</p>
                    </div>
                  )}

                  <div className={styles.identificationActions}>
                    {canaisIdentidade.length > 0 && (
                      <button
                        type="button"
                        className={styles.primaryButton}
                        onClick={enviarCodigoValidacao}
                        disabled={processandoIdentidade}
                      >
                        {processandoIdentidade ? "Enviando..." : "Enviar código"}
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={iniciarRecuperacaoCadastral}
                      disabled={processandoIdentidade}
                    >
                      Não tenho acesso aos contatos cadastrados
                    </button>
                  </div>
                </div>
              )}

              {!origemInterna && identificacaoStatus === "CODIGO_ENVIADO" && (
                <div className={styles.identificationPanel}>
                  <span className={styles.foundBadge}>Código enviado</span>
                  <h3>Digite o código recebido.</h3>
                  <p className={styles.identificationText}>
                    {envioCodigo ? textoEnvioCodigo(envioCodigo) : <>O código foi enviado para {
                      canaisIdentidade.find((item) => item.canal === canalSelecionado)?.destinoMascarado ??
                      "o contato selecionado"
                    }.</>}
                  </p>
                  <label className={styles.field}>
                    <span>Código de 6 dígitos</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="000000"
                      value={codigoValidacao}
                      onChange={(e) => {
                        setCodigoValidacao(somenteDigitos(e.target.value).slice(0, 6));
                        setErroIdentificacao("");
                      }}
                    />
                  </label>
                  <div className={styles.identificationActions}>
                    <button
                      type="button"
                      className={styles.primaryButton}
                      onClick={confirmarCodigoValidacao}
                      disabled={processandoIdentidade}
                    >
                      {processandoIdentidade ? "Confirmando..." : "Confirmar código"}
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={enviarCodigoValidacao}
                      disabled={processandoIdentidade}
                    >
                      Enviar novo código
                    </button>
                    {envioCodigo?.canal === "WHATSAPP" && envioCodigo.reservaEmail && (
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        onClick={receberCodigoPorEmail}
                        disabled={processandoIdentidade || !reservaEmailLiberada}
                      >
                        {textoBotaoReservaEmail(reservaEmailLiberada, reservaEmailSegundos, envioCodigo.reservaEmail.destinoMascarado)}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {erroIdentificacao && (
                <div className={styles.inlineError} role="alert">{erroIdentificacao}</div>
              )}

              {identificacaoStatus === "NOVO_CLIENTE" && !origemInterna && (
                <div className={styles.infoBox}>
                  <strong>Nenhum cadastro encontrado.</strong>
                  <p>
                    {form.cnpj
                      ? "Vamos cadastrar a empresa durante este fechamento. Informe a razão social e, se quiser, o representante."
                      : "Vamos criar seu cadastro durante este fechamento. Você não precisará fazer nenhum cadastro separado."}
                  </p>
                </div>
              )}

              {identificacaoStatus === "RECUPERACAO" && !origemInterna && (
                <div className={styles.warningBox}>
                  <strong>Validação de identidade pendente</strong>
                  <p>
                    Sua solicitação foi registrada. Para proteger seus dados, o fechamento online
                    ficará pausado até a confirmação da {marca.equipe}. Nenhum dado cadastral antigo
                    foi revelado e nenhum novo Cliente foi criado.
                  </p>
                  {marca.kidmais && <div className={styles.identificationActions}>
                    <a
                      className={styles.primaryButton}
                      href={CONTATO_KIDMAIS.whatsappUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Falar com a Kidmais no WhatsApp
                    </a>
                  </div>}
                  {!marca.kidmais && <ContatoEmpresa nome={marca.nome} contato={marca.contato} titulo={`Fale com ${marca.nome}`} />}
                </div>
              )}

              {["VERIFICADO", "NOVO_CLIENTE"].includes(identificacaoStatus) && (
                <>
                  {clienteEncontrado && identificacaoStatus === "VERIFICADO" && (
                    <div className={styles.existingClientHeader}>
                      <div>
                        <span className={styles.foundBadge}>Identidade confirmada</span>
                        <strong>{clienteEncontrado.cliente.nomeCompleto}</strong>
                        <small>Cadastro existente carregado para conferência.</small>
                      </div>
                    </div>
                  )}

                  <div className={styles.formGrid}>
                    <Field label={form.cnpj ? "Razão social *" : "Nome completo *"} wide>
                      <input
                        type="text"
                        autoComplete={form.cnpj ? "organization" : "name"}
                        {...marcar("nomeCliente")}
                        value={form.nomeCliente}
                        onChange={(e) => atualizar("nomeCliente", e.target.value)}
                      />
                      {mensagemDe("nomeCliente")}
                    </Field>

                    {/* Entrega B: PJ (o CNPJ vem da identificação). Sem CPF nem RG do contratante; na empresa nova, nome
                        fantasia e representante opcionais, como no CRM. */}
                    {form.cnpj ? (<>
                    <Field label="CNPJ">
                      <input type="text" value={form.cnpj} readOnly />
                    </Field>
                    {identificacaoStatus === "NOVO_CLIENTE" && (<>
                    <Field label="Nome fantasia">
                      <input type="text" value={form.nomeFantasia ?? ""} maxLength={180} onChange={(e) => atualizar("nomeFantasia", e.target.value)} />
                    </Field>
                    <Field label="Representante (nome)">
                      <input type="text" autoComplete="name" {...marcar("representanteNome")} value={form.representanteNome ?? ""} maxLength={180}
                        onChange={(e) => atualizar("representanteNome", e.target.value)} />
                      {mensagemDe("representanteNome")}
                    </Field>
                    <Field label="CPF do representante">
                      <input type="text" inputMode="numeric" placeholder="000.000.000-00" {...marcar("representanteCpf")} value={form.representanteCpf ?? ""}
                        onChange={(e) => atualizar("representanteCpf", formatarCPF(e.target.value))} />
                      {mensagemDe("representanteCpf")}
                    </Field>
                    </>)}
                    </>) : (<>
                    <Field label="CPF *">
                      <input
                        type="text"
                        inputMode="numeric"
                        placeholder="000.000.000-00"
                        {...marcar("cpf")}
                        value={form.cpf}
                        readOnly={identificacaoStatus === "VERIFICADO"}
                        onChange={(e) => atualizar("cpf", formatarCPF(e.target.value))}
                      />
                      {mensagemDe("cpf")}
                    </Field>

                    <Field label="RG">
                      <input
                        type="text"
                        value={form.rg}
                        onChange={(e) => atualizar("rg", e.target.value)}
                      />
                    </Field>
                    </>)}

                    <Field label="WhatsApp">
                      <input
                        type="tel"
                        autoComplete="tel"
                        placeholder="(61) 99999-9999"
                        {...marcar("whatsapp")}
                        value={form.whatsapp}
                        onChange={(e) =>
                          atualizar("whatsapp", formatarTelefone(e.target.value))
                        }
                      />
                      {mensagemDe("whatsapp")}
                    </Field>

                    <Field label="Telefone">
                      <input
                        type="tel"
                        placeholder="(61) 3333-3333"
                        {...marcar("telefone")}
                        value={form.telefone}
                        onChange={(e) =>
                          atualizar("telefone", formatarTelefone(e.target.value))
                        }
                      />
                      <small>Informe WhatsApp ou telefone. O segundo contato é opcional.</small>
                    </Field>

                    <Field label="E-mail *">
                      <input
                        type="email"
                        autoComplete="email"
                        {...marcar("email")}
                        value={form.email}
                        onChange={(e) => atualizar("email", e.target.value)}
                      />
                      {mensagemDe("email")}
                    </Field>

                    <Field label="CEP *">
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="postal-code"
                        placeholder="00000-000"
                        {...marcar("cep")}
                        value={form.cep}
                        onChange={(e) => atualizarCep(e.target.value)}
                      />
                      {mensagemDe("cep")}
                      {consultandoCep && <small>Buscando endereço...</small>}
                      {!consultandoCep && erroCep && (
                        <small role="alert">{erroCep}</small>
                      )}
                      {!consultandoCep && !erroCep && (
                        <small>Ao informar os 8 dígitos, o endereço é preenchido automaticamente.</small>
                      )}
                    </Field>

                    <Field label="Endereço *" wide>
                      <input
                        type="text"
                        {...marcar("logradouro")}
                        value={form.logradouro}
                        onChange={(e) => atualizar("logradouro", e.target.value)}
                      />
                      {mensagemDe("logradouro")}
                    </Field>

                    <Field label="Número *">
                      <input
                        type="text"
                        {...marcar("numero")}
                        value={form.numero}
                        onChange={(e) => atualizar("numero", e.target.value)}
                      />
                      {mensagemDe("numero")}
                    </Field>

                    <Field label="Complemento">
                      <input
                        type="text"
                        value={form.complemento}
                        onChange={(e) => atualizar("complemento", e.target.value)}
                      />
                    </Field>

                    <Field label="Bairro *">
                      <input
                        type="text"
                        {...marcar("bairro")}
                        value={form.bairro}
                        onChange={(e) => atualizar("bairro", e.target.value)}
                      />
                      {mensagemDe("bairro")}
                    </Field>

                    <Field label="Cidade *">
                      <input
                        type="text"
                        {...marcar("cidade")}
                        value={form.cidade}
                        onChange={(e) => atualizar("cidade", e.target.value)}
                      />
                      {mensagemDe("cidade")}
                    </Field>

                    <Field label="UF *">
                      <input
                        type="text"
                        maxLength={2}
                        {...marcar("uf")}
                        value={form.uf}
                        onChange={(e) => atualizar("uf", e.target.value.toUpperCase())}
                      />
                      {mensagemDe("uf")}
                    </Field>

                    <Field label="Outro responsável" wide>
                      <input
                        type="text"
                        placeholder="Opcional"
                        value={form.outroResponsavel}
                        onChange={(e) =>
                          atualizar("outroResponsavel", e.target.value)
                        }
                      />
                    </Field>
                  </div>

                  {clienteEncontrado && identificacaoStatus === "VERIFICADO" && dadosCadastraisAlterados && (
                    <div className={styles.updateDecision}>
                      <strong>Você alterou dados do cadastro.</strong>
                      <p>
                        Escolha explicitamente se deseja gravar essas alterações no cadastro principal {marca.da}.
                        Sem autorização, o CRM permanecerá como está.
                      </p>
                      <div className={styles.optionGridTwo}>
                        <button
                          type="button"
                          className={`${styles.choiceCard} ${
                            solicitarAtualizacaoCadastro === false ? styles.choiceSelected : ""
                          }`}
                          onClick={() => setSolicitarAtualizacaoCadastro(false)}
                        >
                          <strong>Manter cadastro atual</strong>
                          <small>Não gravar as alterações no cadastro principal.</small>
                        </button>
                        <button
                          type="button"
                          className={`${styles.choiceCard} ${
                            solicitarAtualizacaoCadastro === true ? styles.choiceSelected : ""
                          }`}
                          onClick={() => setSolicitarAtualizacaoCadastro(true)}
                        >
                          <strong>Atualizar cadastro</strong>
                          <small>Solicitar atualização com os dados revisados.</small>
                        </button>
                      </div>
                    </div>
                  )}

                  <div className={styles.sectionDivider} />

                  <h3 className={styles.subTitle}>Aniversariante</h3>

                  {clienteEncontrado && identificacaoStatus === "VERIFICADO" && (
                    <div className={styles.birthdaySelector}>
                      <p>Para quem será a festa?</p>
                      <div className={styles.birthdayGrid}>
                        {clienteEncontrado.aniversariantes.map((item) => {
                          const idade = idadeDaFesta(item.dataNascimento, form.dataFesta);
                          return (
                            <button
                              type="button"
                              key={item.id}
                              className={`${styles.birthdayCard} ${
                                aniversarianteSelecionadoId === item.id ? styles.birthdaySelected : ""
                              }`}
                              onClick={() => selecionarAniversariante(item.id)}
                            >
                              <strong>{item.nome}</strong>
                              <span>{idade == null ? "Data de nascimento não informada" : textoIdadeDaFesta(idade)}</span>
                              {item.temaPadrao && <small>Tema anterior/preferido: {item.temaPadrao}</small>}
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          className={`${styles.birthdayCard} ${
                            aniversarianteSelecionadoId === "NOVO" ? styles.birthdaySelected : ""
                          }`}
                          onClick={() => selecionarAniversariante("NOVO")}
                        >
                          <strong>+ Outro aniversariante</strong>
                          <span>{form.cnpj ? "Adicionar ao mesmo cadastro" : "Adicionar ao mesmo cadastro da família"}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {(!clienteEncontrado || identificacaoStatus !== "VERIFICADO" || aniversarianteSelecionadoId) && (
                    <div className={styles.formGrid}>
                      <Field label="Nome do aniversariante *" wide>
                        <input
                          type="text"
                          {...marcar("nomeAniversariante")}
                          value={form.nomeAniversariante}
                          readOnly={Boolean(
                            clienteEncontrado &&
                            identificacaoStatus === "VERIFICADO" &&
                            aniversarianteSelecionadoId &&
                            aniversarianteSelecionadoId !== "NOVO"
                          )}
                          onChange={(e) =>
                            atualizar("nomeAniversariante", e.target.value)
                          }
                        />
                        {mensagemDe("nomeAniversariante")}
                      </Field>

                      <CamposIdade key={aniversarianteSelecionadoId} id={idPublico("nascimentoAniversariante")} rotuloIdade="Idade que vai fazer"
                        guardada={Boolean(nascimentoGuardado)} texto={form.nascimentoAniversariante} erroData={nascimento.erro}
                        erroExterno={errosPorCampo[idPublico("nascimentoAniversariante")]} calculada={idadeCalculada} idade={form.idadeAniversariante}
                        aoMudarData={(x) => atualizar("nascimentoAniversariante", x)} aoMudarIdade={(x) => atualizar("idadeAniversariante", x)}
                        classes={{ campo: styles.field, erro: styles.nascimentoErro, idade: styles.idadeCalculada }} />

                      <Field label="Tema da festa">
                        <input
                          type="text"
                          placeholder="Ex.: Carros"
                          value={form.temaFesta}
                          readOnly={Boolean(
                            clienteEncontrado &&
                            identificacaoStatus === "VERIFICADO" &&
                            aniversarianteSelecionadoId &&
                            aniversarianteSelecionadoId !== "NOVO"
                          )}
                          onChange={(e) => atualizar("temaFesta", e.target.value)}
                        />
                      </Field>
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {(etapa === 7 || (!origemInterna && etapa === 8)) && (
            <section className={styles.step}>
              <StepTitle numero={numeroEtapaVisivel(origemInterna ? 7 : 8)} titulo={origemInterna ? "Revise os detalhes" : "Revisar e enviar"}>
                Confira as informações antes de enviar para {marca.a}.
              </StepTitle>

              {!origemInterna && <div className={styles.revisarLinks}>{[0, 4, 6].map((indice, i) => (
                <button type="button" key={indice} className={styles.secondaryButton} aria-label={`Alterar ${etapasVisiveis[i]}`}
                  onClick={() => { setEditandoRevisao(true); setErro(""); setEtapa(indice); window.scrollTo(0, 0); }}>
                  Alterar {etapasVisiveis[i]}
                </button>
              ))}</div>}
              <div className={styles.summaryGrid}>
                <Summary
                  label="Cadastro do contratante"
                  value={
                    recuperacaoCadastralPendente
                      ? "Existente • atualização pendente"
                      : identificacaoStatus === "VERIFICADO"
                        ? "Cliente existente • identidade confirmada"
                        : "Novo cliente"
                  }
                />
                {origemInterna && <Summary
                  label="Origem do fechamento"
                  value={origemInterna ? (marca.kidmais ? "Atendimento Kidmais" : "Atendimento do buffet") : "Cliente"}
                />}
                <Summary label="Pacote" value={pacote?.nome || "-"} />
                {salaoPreferido ? (
                  <Summary label="Salão de preferência" value={`${salaoPreferido.nome} · a confirmação vem no contrato`} />
                ) : null}
                <Summary
                  label="Convidados pagantes"
                  value={String(form.convidadosPagantes || "-")}
                />
                <Summary
                  label="Data"
                  value={
                    form.dataFesta
                      ? new Date(`${form.dataFesta}T12:00:00`).toLocaleDateString(
                          "pt-BR"
                        )
                      : "-"
                  }
                />
                <Summary label="Horário desejado" value={horario || "-"} />
                <Summary
                  label="Disponibilidade"
                  value={
                    form.statusDisponibilidade === "disponivel"
                      ? "Disponível"
                      : form.statusDisponibilidade === "consulta"
                        ? "Sujeita à avaliação"
                        : form.statusDisponibilidade === "excecao"
                          ? "Exceção — requer aprovação"
                          : "-"
                  }
                />
                <Summary
                  label="Pacote • referência"
                  value={
                    referenciaTabela != null
                      ? numeroParaMoeda(referenciaTabela)
                      : "A confirmar"
                  }
                />
                <Summary
                  label="Adicionais"
                  value={numeroParaMoeda(adicionaisValor)}
                />
                {descontoTela.ativo && (
                  <Summary
                    label={descontoTela.titulo || "Desconto da data"}
                    value={`${textoPercentual(descontoTela.percentual * 100)}% • -${numeroParaMoeda(
                      calculoDesconto.valorDesconto
                    )}`}
                  />
                )}

                <Summary
                  label="Total calculado"
                  value={
                    totalCalculado != null
                      ? numeroParaMoeda(totalCalculado)
                      : "A confirmar"
                  }
                />

                {origemInterna && <Summary
                  label="Valor combinado"
                  value={
                    valorInformado
                      ? numeroParaMoeda(valorInformado)
                      : "Não informado"
                  }
                />}
                <Summary
                  label="Buffet"
                  value={
                    form.buffetDefinicao === "depois"
                      ? "A definir depois"
                      : "Preferências informadas"
                  }
                />

                <Summary
                  label="Aniversariante"
                  value={form.nomeAniversariante || "-"}
                />
              </div>

              {form.buffetDefinicao === "agora" && (
                <div className={styles.buffetSummaryBox}>
                  <strong>Preferências de buffet</strong>

                  {form.buffetSalgados && (
                    <p><b>Salgados:</b> {form.buffetSalgados}</p>
                  )}
                  {form.buffetBebidas && (
                    <p><b>Bebidas e sucos:</b> {form.buffetBebidas}</p>
                  )}
                  {form.buffetDoces && (
                    <p><b>Doces:</b> {form.buffetDoces}</p>
                  )}
                  {form.buffetBolo && (
                    <p><b>Bolo:</b> {form.buffetBolo}</p>
                  )}
                  {form.buffetOutros && (
                    <p><b>Outros:</b> {form.buffetOutros}</p>
                  )}

                  {(['buffetLembrancinha','buffetEmpratado','buffetBombom'] as const).map((k,i)=>form[k]&&<p key={k}><b>{['Lembrancinha','Empratado','Bombom'][i]}:</b> {form[k]}</p>)}
                  {!form.buffetLembrancinha && !form.buffetEmpratado && !form.buffetBombom && !form.buffetSalgados &&
                    !form.buffetBebidas &&
                    !form.buffetDoces &&
                    !form.buffetBolo &&
                    !form.buffetOutros && (
                      <p>
                        O cliente optou por definir agora, mas ainda não
                        registrou preferências.
                      </p>
                    )}
                </div>
              )}

              <div className={styles.warningBox}>
                <strong>Importante sobre a reserva</strong>
                <p>
                  O envio deste fechamento não garante a reserva da data. A
                  confirmação ocorre após conferência da disponibilidade,
                  assinaturas {marca.da} e do cliente no contrato.
                </p>
              </div>
            </section>
          )}

          {etapa === 8 && (
            <section className={styles.step}>
              {origemInterna ? <StepTitle numero={numeroEtapaVisivel(8)} titulo="Como pretende pagar?">
                Esta é apenas a preferência. O pagamento será liberado depois
                que {marca.a} aprovar o fechamento e disponibilizar o contrato.
              </StepTitle> : <h3>Forma de pagamento</h3>}

              {pagamento.promocao && (
                <p className={styles.promoBadge} role="status">
                  <strong>{pagamento.promocao.nome}</strong> · desconto da promoção já aplicado nos valores abaixo
                </p>
              )}
              <div className={styles.paymentGrid}>
                <PaymentCard
                  title="PIX à vista"
                  subtitle={rotuloDescontoPix(pagamento.pixAvistaPercentual)}
                  selected={form.formaPagamento === "pix_avista"}
                  total={
                    valorInformado
                      ? numeroParaMoeda(
                          calcularTotalPagamento(valorInformado, "pix_avista", pagamento, partesDaTabela)
                            .total
                        )
                      : undefined
                  }
                  detail={valorInformado && calcularTotalPagamento(valorInformado, "pix_avista", pagamento, partesDaTabela).baseDesconto != null
                    ? "Somado ao desconto que o pacote já tem nesta data." : undefined}
                  onClick={() => atualizar("formaPagamento", "pix_avista")}
                />
                <PaymentCard
                  title="PIX parcelado"
                  subtitle={rotuloDescontoPix(pagamento.pixParceladoPercentual)}
                  detail={`Parcelas e condições são confirmadas diretamente com ${marca.a}.`}
                  selected={form.formaPagamento === "pix_parcelado"}
                  total={
                    valorInformado
                      ? numeroParaMoeda(
                          calcularTotalPagamento(
                            valorInformado,
                            "pix_parcelado",
                            pagamento,
                          ).total
                        )
                      : undefined
                  }
                  onClick={() => atualizar("formaPagamento", "pix_parcelado")}
                />
                <PaymentCard
                  title="Cartão"
                  subtitle={rotuloCartao(pagamento)}
                  detail="Condições liberadas depois da aprovação."
                  selected={form.formaPagamento === "cartao_cielo"}
                  total={
                    valorInformado
                      ? numeroParaMoeda(calcularTotalPagamento(valorInformado, "cartao_cielo", pagamento).total)
                      : undefined
                  }
                  onClick={() => atualizar("formaPagamento", "cartao_cielo")}
                />
              </div>

              {form.formaPagamento === "pix_parcelado" && (
                <fieldset className={styles.warningBox}>
                  <legend>Condição pretendida</legend>
                  <p>Informe como gostaria de parcelar. A condição será conferida e aprovada {marca.pela} antes da liberação do contrato.</p>
                  <div className={styles.paymentGrid}>
                    <label className={styles.field}>Entrada (R$)
                      <input inputMode="decimal" placeholder="Opcional, ex.: 1000,00" value={form.pixEntrada}
                        onChange={(event) => atualizar("pixEntrada", event.target.value)} />
                    </label>
                    <label className={styles.field}>Valor da parcela (R$)
                      <input inputMode="decimal" placeholder="Opcional, ex.: 500,00" value={form.pixParcela}
                        onChange={(event) => atualizar("pixParcela", event.target.value)} />
                    </label>
                    <label className={styles.field}>Quantidade de parcelas
                      <input type="number" min="1" step="1" placeholder="Opcional" value={form.pixQuantidade}
                        onChange={(event) => atualizar("pixQuantidade", event.target.value)} />
                    </label>
                  </div>
                  <p>Esta proposta não cria parcelas financeiras.</p>
                </fieldset>
              )}

              <div className={styles.contractNotice}>
                <div>1</div>
                <span>
                  <strong>{marca.titulo} confere e aprova</strong>
                  <small>Agenda, valor e condições são revalidados.</small>
                </span>
                <div>2</div>
                <span>
                  <strong>Contrato é disponibilizado</strong>
                  <small>O cliente visualiza e aceita o documento.</small>
                </span>
                <div>3</div>
                <span>
                  <strong>Confirmação da contratação</strong>
                  <small>{origemInterna
                    ? <>O envio não reserva a data. A confirmação depende da disponibilidade e das assinaturas {marca.daMaiusculo} e do CLIENTE.</>
                    : "A contratação é confirmada após a assinatura das duas partes."}</small>
                </span>
              </div>

              {/* Aceite da Meta (147), pedido de Felipe em 04/12/2026: dentro do cartão da última etapa, logo antes do
                  envio, com texto claro e sempre opcional (desmarcado; o pedido segue igual sem ele). Só no link público. */}
              {etapa === ETAPAS.length - 1 && !origemInterna && ativacaoMeta !== undefined && (
                <label className={styles.metaOptIn} data-aceite-meta="">
                  <input type="checkbox" checked={consentimentoMeta === ativacaoMeta}
                    onChange={(e) => setConsentimentoMeta(e.target.checked ? ativacaoMeta : undefined)} />
                  <span>
                    <strong>Aceito que os dados deste pedido sejam enviados à Meta (Facebook e Instagram) para medir os anúncios {marca.da}.</strong>
                    <small>Opcional. O e-mail e o telefone vão codificados, nunca em texto aberto. Se não marcar, seu pedido segue igual. Se você chegou por um anúncio, vai também o código do clique no anúncio.{' '}
                      <a href="/privacidade#tratamento-de-dados" target="_blank" rel="noopener">Aviso de privacidade</a></small>
                  </span>
                </label>
              )}
            </section>
          )}

          <ResumoErros id="fechamento-publico-erros" erros={errosCampo} titulo="Confira os campos marcados:" />
          {/* Erro que não é de campo: aviso fixo, visível de qualquer ponto da etapa (antes ficava só no fim da página). */}
          <AvisoGlobal mensagem={erro} onFechar={() => setErro("")} />

          <footer className={styles.actions}>
            {etapa > 0 ? (
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={voltar}
              >
                Voltar
              </button>
            ) : (
              <span />
            )}

            {etapa < ETAPAS.length - 1 ? (
              etapa === 6 && identificacaoStatus === "RECUPERACAO" && !origemInterna ? (
                <span />
              ) : (
                <button
                  type="button"
                  className={styles.primaryButton}
                  onClick={continuar}
                  disabled={validandoDisponibilidade || avancarAposCotacao}
                  aria-busy={avancarAposCotacao || undefined}
                >
                  {validandoDisponibilidade ? "Revalidando horário..." : avancarAposCotacao ? "Calculando preço…" : "Continuar"}
                  {!validandoDisponibilidade && !avancarAposCotacao && <span>→</span>}
                </button>
              )
            ) : (
              <button
                type="submit"
                className={styles.primaryButton}
                disabled={enviando || validandoDisponibilidade}
              >
                {validandoDisponibilidade
                  ? "Revalidando horário..."
                  : enviando
                    ? "Enviando..."
                    : "Enviar para conferência"}
                {!enviando && !validandoDisponibilidade && <span>→</span>}
              </button>
            )}
          </footer>
        </form>
        </div>

        {!empresa && <footer className={styles.pageFooter}>
          <span>Kidmais • {CONTATO_KIDMAIS.whatsapp}</span>
          <span>{CONTATO_KIDMAIS.site}</span>
        </footer>}
        {!marca.kidmais && marca.contato && <footer className={styles.pageFooter}>
          <ContatoEmpresa nome={marca.nome} contato={marca.contato} titulo={marca.nome} />
        </footer>}
      </div>
    </main>
  );
}

function StepTitle({
  numero,
  titulo,
  children,
}: {
  numero: string;
  titulo: string;
  children: React.ReactNode;
}) {
  return (
    <div className={styles.stepTitle}>
      <span className={styles.stepNumber}>{numero}</span>
      <div>
        <h2>{titulo}</h2>
        <p>{children}</p>
      </div>
    </div>
  );
}

function ChoiceCard({
  selected,
  icon,
  title,
  text,
  onClick,
}: {
  selected: boolean;
  icon: string;
  title: string;
  text: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`${styles.choiceCard} ${
        selected ? styles.choiceSelected : ""
      }`}
      onClick={onClick}
    >
      <span className={styles.choiceIcon}>{icon}</span>
      <strong>{title}</strong>
      <small>{text}</small>
    </button>
  );
}

function Field({
  label,
  wide = false,
  children,
}: {
  label: string;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className={`${styles.field} ${wide ? styles.spanTwo : ""}`}>
      <span>{label}</span>
      {children}
    </label>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <article className={styles.summaryCard}>
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  );
}

function PaymentCard({
  title,
  subtitle,
  detail,
  selected,
  total,
  onClick,
}: {
  title: string;
  subtitle: string;
  detail?: string;
  selected: boolean;
  total?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`${styles.paymentCard} ${
        selected ? styles.paymentSelected : ""
      }`}
      onClick={onClick}
    >
      <span className={styles.radioVisual}>{selected ? "✓" : ""}</span>
      <strong>{title}</strong>
      <span className={styles.paymentSubtitle}>{subtitle}</span>
      {total && <b>{total}</b>}
      {detail && <small>{detail}</small>}
    </button>
  );
}
