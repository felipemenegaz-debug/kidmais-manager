"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiPublica } from "@/lib/fechamentos/rota-publica";
import { cpfValido, somenteDigitos } from "@/lib/clientes/utils";
import { idadeDaFesta, lerNascimento, textoIdadeDaFesta } from "@/lib/clientes/data-nascimento";
import { hojeBrasilia } from "@/lib/financeiro/calculos";
import { CamposIdade } from "@/components/fechamento/CamposIdade";
import { cnpjRaizPlaceholder, cnpjValido, normalizarCnpj } from "@/lib/cadastro/cnpj";
import { CABECALHO_CONTEXTO_PROPOSTA } from "@/lib/fechamentos/propostas/contexto-identificacao-nome";
import { textoBotaoReservaEmail, textoEnvioCodigo, useReservaEmailEspera, type EnvioCodigoPublico } from "@/components/identidade/reserva-email";
import {
  acompanharAbertura, aplicarCep, CADASTRO_VAZIO, cadastroAlterado, cadastroCompleto, cadastroDoContexto, compararOpcoes, corpoDaConclusao, esquecerAbertura,
  opcaoEmFoco, provaVencida, rotuloForma, tokenDaAbertura, trocarCep, type Cadastro, type CampoDoCep,
} from "./proposta-cliente-dados";
import { cepAoDigitar, consultarCep } from "@/lib/equipe-app/cep";
import styles from "./PropostaCliente.module.css";

/**
 * Página da cliente da proposta negociada (151, Etapa 4). Componente próprio e enxuto (não é o FechamentoWizard):
 * confere a proposta → identifica (CPF ou CNPJ, nova ou existente, pelas rotas de identidade com `fluxo=proposta`)
 * → escolhas liberadas (aniversariante, tema, buffet agora ou depois) → confere e envia → protocolo.
 * Valores, pacote, data, horário e unidade são só exibidos: o navegador nunca os envia. Sem evento de Lead.
 * Orçamento com 2 ou 3 opções (186): a primeira etapa vira a escolha (a recomendada já marcada) e o envio diz só QUAL opção,
 * pela versão e pelo hash dela. Com um pacote só, a página é a de sempre.
 */

type Opcao = { chave: string; nome: string };
type Categoria = { codigo: string; nome: string; escolhasMin: number; escolhasMax: number; opcoes: Opcao[] };
type Vista = {
  situacao: "EMITIDA"; versaoId: string; conteudoHash: string; validaAte: string;
  unidade: { nome: string } | null; data: string; inicio: string; fim: string; periodoNome: string | null;
  salao: { nome: string } | null; pacote: { nome: string };
  convidados: { reais: number; minimoFaturavel: number; faturados: number };
  cobranca: { modo: "POR_CONVIDADO" | "VALOR_FECHADO"; centavos: number };
  composicao: { faturados: number; pacoteCentavos: number; adicionaisCentavos: number; totalCentavos: number; descontoPercentual: number; descontoCentavos: number; valorContratoCentavos: number };
  adicionais: Array<{ nome: string; quantidade: number; valorTotalCentavos: number; observacao: string | null }>;
  pacoteComposicao: { inclusos: Array<{ nome: string }>; itensEspecificos: Array<{ nome: string }>; buffet: Categoria[] };
  pagamento: { forma: string; descontoPercentual: number; condicaoPix: { entradaCentavos: number | null; parcelaCentavos: number | null; quantidadeParcelas: number | null } | null };
};
type VistaOpcao = Vista & { nome: string; recomendada: boolean };
type VistaAberta = Vista & { contextoIdentificacao?: string | null; opcoes?: VistaOpcao[] };
/** Orçamento com opções: a que virou pedido, com o valor da hora do envio. */
type OpcaoConcluida = { nome: string; valorContratoCentavos: number };
type Estado =
  | { tipo: "CARREGANDO" } | { tipo: "INDISPONIVEL"; mensagem: string } | { tipo: "EXPIRADA" }
  | { tipo: "CONCLUIDA"; protocolo: string | null; opcao: OpcaoConcluida | null } | { tipo: "ABERTA"; vista: VistaAberta };
type Canal = { canal: "WHATSAPP" | "SMS" | "EMAIL"; destinoMascarado: string };
type Aniversariante = { id: string; nome: string; dataNascimento?: string | null };
type Etapa = "PROPOSTA" | "IDENTIFICACAO" | "ESCOLHAS" | "CONFERIR";
type Envio = EnvioCodigoPublico & { validacaoId: string };
/**
 * CARREGAR: o código foi confirmado e a prova está guardada em memória, mas o cadastro não carregou (repetir, P2-4).
 * Os canais seguem junto: prova vencida volta a ENCONTRADO para um código novo do MESMO documento (r2 do Astra).
 */
type Canais = { canais: Canal[]; canal: Canal["canal"] };
type Identidade =
  | { status: "INICIO" } | { status: "NOVO" }
  | ({ status: "ENCONTRADO" } & Canais)
  | ({ status: "CODIGO"; envio: Envio } & Canais)
  | ({ status: "CARREGAR"; provaToken: string } & Canais)
  | ({ status: "VERIFICADO"; provaToken: string; aniversariantes: Aniversariante[]; base: Cadastro } & Canais);

const INDISPONIVEL = "Este link não está disponível. Fale com o buffet para receber um link atualizado.";
const PROVA_VENCIDA = "A confirmação da sua identidade venceu. Envie um novo código para continuar: os dados que você preencheu ficam guardados.";

const moeda = (centavos: number) => (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataLonga = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" });
const hora = (h: string) => h.slice(0, 5);

function documentoDe(valor: string): { tipo: "CPF" | "CNPJ"; corpo: { cpf: string } | { documento: string } } | null {
  const cnpj = normalizarCnpj(valor);
  if (/^[0-9A-Z]{12}\d{2}$/.test(cnpj) && cnpjValido(cnpj) && !cnpjRaizPlaceholder(cnpj)) return { tipo: "CNPJ", corpo: { documento: cnpj } };
  const cpf = somenteDigitos(valor);
  return cpf.length === 11 && cpfValido(cpf) ? { tipo: "CPF", corpo: { cpf } } : null;
}

async function erroDa(resposta: Response, padrao: string) {
  const corpo = await resposta.json().catch(() => null) as { erro?: string; codigo?: string } | null;
  return { mensagem: corpo?.erro || padrao, codigo: corpo?.codigo ?? null };
}

export default function PropostaCliente({ empresa }: { empresa: string }) {
  const [estado, setEstado] = useState<Estado>({ tipo: "CARREGANDO" });
  /** Orçamento com opções: a versão que a família marcou; null = a recomendada. */
  const [marcada, setMarcada] = useState<string | null>(null);
  const [etapa, setEtapa] = useState<Etapa>("PROPOSTA");
  const [aviso, setAviso] = useState("");
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [documento, setDocumento] = useState("");
  const [identidade, setIdentidade] = useState<Identidade>({ status: "INICIO" });
  const [codigo, setCodigo] = useState("");
  const [cadastro, setCadastro] = useState<Cadastro>(CADASTRO_VAZIO);
  const [avisoCep, setAvisoCep] = useState("");
  /** Consulta do CEP: só a última vale. `dono` é o CEP do endereço na tela; `mexidos`, o que a pessoa escreveu durante a busca. */
  const cepVez = useRef(0);
  const cepDono = useRef("");
  const cepMexidos = useRef(new Set<CampoDoCep>());
  const [aniversarianteId, setAniversarianteId] = useState("");
  const [aniversarianteNome, setAniversarianteNome] = useState("");
  const [idade, setIdade] = useState("");
  const [nascimentoTexto, setNascimentoTexto] = useState("");
  const [erroNascimento, setErroNascimento] = useState<string | null>(null);
  const [tema, setTema] = useState("");
  const [observacoes, setObservacoes] = useState("");
  const [buffetAgora, setBuffetAgora] = useState(false);
  const [escolhas, setEscolhas] = useState<Record<string, string[]>>({});
  const [chaveIntencao, setChaveIntencao] = useState<string | null>(null);
  const [protocolo, setProtocolo] = useState<string | null>(null);
  /** A opção enviada, guardada junto com o protocolo. */
  const [enviada, setEnviada] = useState<OpcaoConcluida | null>(null);
  const [atualizar, setAtualizar] = useState<boolean | null>(null);
  const token = useRef<string | null>(null);
  const contextoIdentificacao = useRef<string | null>(null);
  const versaoAtual = useRef<string | null>(null);
  const enviando = useRef(false);
  /** Geração da abertura (r2 do Astra): troca de fragmento ou histórico na mesma aba descarta toda resposta anterior. */
  const geracao = useRef(0);
  /** Reconfirmação depois da prova vencida: o cadastro carregado não sobrescreve o que a cliente já preencheu. */
  const reconfirmando = useRef(false);
  /** r3 (P3): já houve carga do cadastro comprovado deste documento (só então há formulário a preservar). */
  const cadastroCarregado = useRef(false);
  /** r3: troca de abertura pedida com uma CONCLUSÃO em voo; aplicada só depois da resposta (latest wins). */
  const trocaEmEspera = useRef<{ token: string | null } | null>(null);
  const [outraAbertura, setOutraAbertura] = useState<{ token: string | null } | null>(null);

  const api = useCallback((caminho: string) => apiPublica(caminho, empresa), [empresa]);
  const apiIdentidade = useCallback((caminho: string) => `${apiPublica(caminho, empresa)}&fluxo=proposta`, [empresa]);
  /** Cabeçalhos da identidade: o contexto selado da última abertura válida (P1-1); sem ele, vale a regra da cotação pública. */
  const cabecalhosIdentidade = useCallback((): Record<string, string> => ({
    "Content-Type": "application/json",
    ...(contextoIdentificacao.current ? { [CABECALHO_CONTEXTO_PROPOSTA]: contextoIdentificacao.current } : {}),
  }), []);

  /** Abre (ou reabre) a proposta. Versão nova publicada com a página aberta: mostra a nova e pede nova conferência. */
  const abrir = useCallback(async (silencioso: boolean) => {
    const g = geracao.current;
    const tokenDaVez = token.current;
    if (!tokenDaVez) { setEstado({ tipo: "INDISPONIVEL", mensagem: INDISPONIVEL }); return; }
    try {
      const resposta = await fetch(api("/api/propostas/abrir"), {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ token: tokenDaVez }),
      });
      if (g !== geracao.current) return;
      if (!resposta.ok) {
        if (silencioso && resposta.status !== 404) return;
        const { mensagem } = await erroDa(resposta, INDISPONIVEL);
        if (g === geracao.current) setEstado({ tipo: "INDISPONIVEL", mensagem });
        return;
      }
      const corpo = await resposta.json() as { situacao: "EXPIRADA" } | { situacao: "CONCLUIDA"; protocolo?: string | null; opcao?: OpcaoConcluida } | VistaAberta;
      if (g !== geracao.current) return;
      if (corpo.situacao === "EXPIRADA") { setEstado({ tipo: "EXPIRADA" }); return; }
      if (corpo.situacao === "CONCLUIDA") { setEstado({ tipo: "CONCLUIDA", protocolo: corpo.protocolo ?? null, opcao: corpo.opcao ?? null }); return; }
      const vista = corpo;
      contextoIdentificacao.current = vista.contextoIdentificacao ?? null;
      if (versaoAtual.current && versaoAtual.current !== vista.versaoId) {
        setAviso("O buffet atualizou esta proposta. Confira a nova versão antes de concluir.");
        setEtapa("PROPOSTA");
        setMarcada(null);
        setEscolhas({});
        setChaveIntencao(null);
      }
      versaoAtual.current = vista.versaoId;
      setEstado({ tipo: "ABERTA", vista });
    } catch {
      if (!silencioso && g === geracao.current) setEstado({ tipo: "INDISPONIVEL", mensagem: "Não foi possível abrir a proposta agora. Tente de novo em instantes." });
    }
  }, [api]);

  /**
   * Outra abertura na mesma aba (r2 do Astra, P2): nova geração (respostas pendentes da anterior são descartadas) e tela
   * inteira do zero — identidade, formulário, escolhas, chave e protocolo. O envio só volta a existir quando a proposta
   * do token NOVO carregar (`CARREGANDO` não mostra formulário).
   */
  const reiniciar = useCallback((novo: string | null) => {
    geracao.current += 1;
    token.current = novo;
    contextoIdentificacao.current = null; versaoAtual.current = null; enviando.current = false; reconfirmando.current = false;
    cadastroCarregado.current = false; trocaEmEspera.current = null; setOutraAbertura(null);
    setEstado({ tipo: "CARREGANDO" }); setEtapa("PROPOSTA"); setAviso(""); setErro(""); setOcupado(false);
    setDocumento(""); setIdentidade({ status: "INICIO" }); setCodigo(""); setCadastro(CADASTRO_VAZIO);
    cepVez.current += 1; cepDono.current = ""; cepMexidos.current.clear(); setAvisoCep("");
    setAniversarianteId(""); setAniversarianteNome(""); setIdade(""); setNascimentoTexto(""); setErroNascimento(null); setTema(""); setObservacoes("");
    setMarcada(null); setBuffetAgora(false); setEscolhas({}); setChaveIntencao(null); setProtocolo(null); setEnviada(null); setAtualizar(null);
    void abrir(false);
  }, [abrir]);

  /**
   * r3: outra abertura na mesma aba. Com uma conclusão em voo, a troca espera a resposta: o protocolo de A aparece antes
   * de B (a conclusão pode ter valido no servidor). Sem conclusão em voo, reinicia na hora.
   */
  const trocarAbertura = useCallback((novo: string | null) => {
    if (enviando.current) { trocaEmEspera.current = { token: novo }; return; }
    reiniciar(novo);
  }, [reiniciar]);

  useEffect(() => {
    // Montagem: a tela já nasce no estado inicial; só a credencial da aba e a abertura. Trocas depois = `reiniciar`.
    token.current = tokenDaAbertura(empresa, window, () => crypto.randomUUID());
    void abrir(false);
    return acompanharAbertura(empresa, window, () => crypto.randomUUID(), () => token.current, trocarAbertura);
  }, [trocarAbertura, abrir, empresa]);

  // Revisão publicada com a página aberta: confere de tempos em tempos e ao voltar para a aba (fora do envio).
  useEffect(() => {
    if (estado.tipo !== "ABERTA" || protocolo) return;
    const conferir = () => { if (!enviando.current && document.visibilityState === "visible") void abrir(true); };
    const intervalo = window.setInterval(conferir, 60_000);
    document.addEventListener("visibilitychange", conferir);
    return () => { window.clearInterval(intervalo); document.removeEventListener("visibilitychange", conferir); };
  }, [estado.tipo, protocolo, abrir]);

  const aberta = estado.tipo === "ABERTA" ? estado.vista : null;
  const opcoes = aberta?.opcoes?.length ? aberta.opcoes : null;
  const opcao = opcoes ? opcaoEmFoco(opcoes, marcada) : null;
  /** O que será contratado: a opção em foco ou, com um pacote só, a própria proposta. */
  const vista: Vista | null = opcao ?? aberta;
  const doc = documentoDe(documento);
  const pj = doc?.tipo === "CNPJ";

  /** Resposta de uma abertura que já foi trocada (outro fragmento/histórico) não mexe na tela atual. */
  const daVez = (g: number) => g === geracao.current;

  /** Cadastro inteiro novo na tela (outro documento ou o cadastro comprovado): a busca de CEP em andamento não vale mais. */
  function trocarCadastro(novo: Cadastro) {
    cepVez.current += 1; cepDono.current = somenteDigitos(novo.cep); cepMexidos.current.clear();
    setAvisoCep(""); setCadastro(novo);
  }

  /** CEP com 8 números busca rua, bairro, cidade e UF, como no fechamento público. Sem resposta, a pessoa preenche à mão. */
  async function mudarCep(texto: string) {
    const cepNovo = cepAoDigitar(texto, cadastro.cep);
    const cep = somenteDigitos(cepNovo);
    if (cep === somenteDigitos(cadastro.cep)) { setCadastro((atual) => ({ ...atual, cep: cepNovo })); return; }
    const vez = ++cepVez.current;
    cepMexidos.current.clear();
    if (cep.length !== 8) { setCadastro((atual) => ({ ...atual, cep: cepNovo })); setAvisoCep(cep.length > 8 ? "O CEP tem 8 números. Confira." : ""); return; }
    const dono = cepDono.current, base = verificado?.base ?? null;
    const soVazios = cep === dono || (base !== null && somenteDigitos(base.cep) === cep);
    cepDono.current = cep;
    setCadastro((atual) => trocarCep(atual, cepNovo, dono, base));
    setAvisoCep("Buscando o endereço…");
    try {
      const achado = await consultarCep(cep);
      if (vez !== cepVez.current) return;
      if (!achado) { setAvisoCep("CEP não encontrado. Confira o número ou preencha o endereço."); return; }
      const mexidos = new Set(cepMexidos.current);
      setCadastro((atual) => aplicarCep(atual, achado, soVazios, mexidos));
      setAvisoCep(achado.logradouro ? "Endereço encontrado. Confira e coloque o número." : "Cidade encontrada. Complete a rua, o número e o bairro.");
    } catch {
      if (vez === cepVez.current) setAvisoCep("Não deu para buscar o CEP agora. Preencha o endereço.");
    }
  }

  /** Dados conferidos: uma busca de CEP ainda sem resposta não muda mais o endereço. */
  function sairDosDados() {
    cepVez.current += 1; setAvisoCep("");
    setEtapa("ESCOLHAS");
  }

  function mudarEndereco(campo: CampoDoCep, valor: string) {
    cepMexidos.current.add(campo);
    setCadastro((atual) => ({ ...atual, [campo]: valor }));
  }

  async function consultarDocumento() {
    setErro("");
    if (!doc) { setErro("Informe um CPF ou CNPJ válido."); return; }
    const g = geracao.current;
    setOcupado(true);
    try {
      // Sem selo (sem pepper da identidade; r3 do Astra): nenhuma consulta de existência do documento. A página segue para o
      // formulário de cliente NOVA; a conclusão confere a duplicidade e, se o documento já tiver cadastro, recusa de forma
      // genérica, sem confirmar o vínculo. Com selo, a consulta do fluxo de identidade (presa ao selo e ao limite de taxa).
      if (!contextoIdentificacao.current) { trocarCadastro(CADASTRO_VAZIO); setIdentidade({ status: "NOVO" }); return; }
      const resposta = await fetch(apiIdentidade("/api/identidade/consultar-cpf"), {
        method: "POST", headers: cabecalhosIdentidade(), body: JSON.stringify(doc.corpo),
      });
      if (!daVez(g)) return;
      if (!resposta.ok) throw new Error((await erroDa(resposta, "Não foi possível consultar o documento agora.")).mensagem);
      const corpo = await resposta.json() as { situacao: string; canais?: Canal[] };
      if (!daVez(g)) return;
      if (corpo.situacao === "NOVO_CLIENTE") { trocarCadastro(CADASTRO_VAZIO); setIdentidade({ status: "NOVO" }); return; }
      const canais = corpo.canais ?? [];
      if (canais.length === 0) throw new Error("Este cadastro não tem um contato para receber o código. Fale com o buffet.");
      setIdentidade({ status: "ENCONTRADO", canais, canal: canais[0].canal });
    } catch (e) {
      if (daVez(g)) setErro(e instanceof Error ? e.message : "Não foi possível consultar o documento agora.");
    } finally { if (daVez(g)) setOcupado(false); }
  }

  /** Envia (ou reenvia) o código pelo canal escolhido; também serve para "Enviar novo código" (P2-4). */
  async function enviarCodigo() {
    if ((identidade.status !== "ENCONTRADO" && identidade.status !== "CODIGO") || !doc) return;
    const { canais, canal } = identidade;
    const g = geracao.current;
    setErro(""); setOcupado(true);
    try {
      const resposta = await fetch(apiIdentidade("/api/identidade/iniciar-desafio"), {
        method: "POST", headers: cabecalhosIdentidade(), body: JSON.stringify({ ...doc.corpo, canal }),
      });
      if (!daVez(g)) return;
      if (!resposta.ok) throw new Error((await erroDa(resposta, "Não foi possível enviar o código agora.")).mensagem);
      const envio = await resposta.json() as Envio;
      if (!daVez(g)) return;
      setCodigo("");
      setIdentidade({ status: "CODIGO", canais, canal, envio });
    } catch (e) {
      if (daVez(g)) setErro(e instanceof Error ? e.message : "Não foi possível enviar o código agora.");
    } finally { if (daVez(g)) setOcupado(false); }
  }

  /** "Não recebeu? Receber por e-mail": a mesma reserva do fluxo público, liberada no instante que o servidor informou. */
  async function receberPorEmail() {
    if (identidade.status !== "CODIGO") return;
    const atual = identidade;
    const g = geracao.current;
    setErro(""); setOcupado(true);
    try {
      const resposta = await fetch(apiPublica("/api/identidade/receber-por-email", empresa), {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ validacaoId: atual.envio.validacaoId }),
      });
      if (!daVez(g)) return;
      if (!resposta.ok) throw new Error((await erroDa(resposta, "Não foi possível enviar o código por e-mail agora.")).mensagem);
      const envio = await resposta.json() as Envio;
      if (!daVez(g)) return;
      setCodigo("");
      setIdentidade({ ...atual, envio });
    } catch (e) {
      if (daVez(g)) setErro(e instanceof Error ? e.message : "Não foi possível enviar o código por e-mail agora.");
    } finally { if (daVez(g)) setOcupado(false); }
  }

  /**
   * Prova vencida (na carga do cadastro ou na conclusão, r2 do Astra): descarta a prova local e volta à escolha do canal
   * do MESMO documento para um código novo. Cadastro, decisão de atualizar e escolhas da festa ficam como estão.
   */
  function pedirNovoCodigo(canais: Canais) {
    // r3 (P3): sem carga anterior do cadastro (prova vencida na PRIMEIRA carga) não há o que preservar: a carga seguinte preenche.
    reconfirmando.current = cadastroCarregado.current;
    setCodigo(""); setChaveIntencao(null);
    setIdentidade({ status: "ENCONTRADO", canais: canais.canais, canal: canais.canal });
    setEtapa("IDENTIFICACAO");
    setErro(PROVA_VENCIDA);
  }

  /** Carrega o cadastro com a prova JÁ confirmada (guardada em memória): uma falha aqui permite repetir sem novo código. */
  async function carregarCadastro(provaToken: string, canais: Canais) {
    const g = geracao.current;
    setErro(""); setOcupado(true);
    try {
      const contexto = await fetch(apiIdentidade("/api/identidade/contexto"), {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provaToken }),
      });
      if (!daVez(g)) return;
      if (!contexto.ok) {
        const { mensagem, codigo: cod } = await erroDa(contexto, "A identidade foi confirmada, mas o cadastro não carregou.");
        if (!daVez(g)) return;
        if (provaVencida(cod)) { pedirNovoCodigo(canais); return; }
        throw new Error(mensagem);
      }
      const corpo = await contexto.json() as { cliente: Record<string, string | null>; aniversariantes?: Aniversariante[] };
      if (!daVez(g)) return;
      const base = cadastroDoContexto(corpo.cliente);
      // Reconfirmação: o que a cliente já preencheu continua na tela (só a base comprovada é renovada).
      if (!reconfirmando.current) { trocarCadastro(base); setAtualizar(null); }
      reconfirmando.current = false;
      cadastroCarregado.current = true;
      setIdentidade({ status: "VERIFICADO", provaToken, aniversariantes: corpo.aniversariantes ?? [], base, ...canais });
    } catch (e) {
      if (!daVez(g)) return;
      setIdentidade({ status: "CARREGAR", provaToken, ...canais });
      setErro(e instanceof Error ? e.message : "A identidade foi confirmada, mas o cadastro não carregou.");
    } finally { if (daVez(g)) setOcupado(false); }
  }

  async function confirmarCodigo() {
    if (identidade.status !== "CODIGO") return;
    if (somenteDigitos(codigo).length !== 6) { setErro("Informe o código de 6 dígitos."); return; }
    const canais: Canais = { canais: identidade.canais, canal: identidade.canal };
    const g = geracao.current;
    setErro(""); setOcupado(true);
    let provaToken: string;
    try {
      const confirmacao = await fetch(apiIdentidade("/api/identidade/confirmar-codigo"), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ validacaoId: identidade.envio.validacaoId, codigo: somenteDigitos(codigo) }),
      });
      if (!daVez(g)) return;
      if (!confirmacao.ok) throw new Error((await erroDa(confirmacao, "Código inválido ou expirado.")).mensagem);
      provaToken = (await confirmacao.json() as { provaToken: string }).provaToken;
    } catch (e) {
      if (!daVez(g)) return;
      setErro(e instanceof Error ? e.message : "Não foi possível confirmar o código.");
      setOcupado(false);
      return;
    }
    if (!daVez(g)) return;
    await carregarCadastro(provaToken, canais);
  }

  const verificado = identidade.status === "VERIFICADO" ? identidade : null;
  const alterado = verificado ? cadastroAlterado(verificado.base, cadastro) : false;
  /** Cadastro comprovado incompleto: manter como está não gera contrato; só "atualizar" é oferecido. */
  const baseIncompleta = verificado ? !cadastroCompleto(verificado.base) : false;
  const decisaoPendente = alterado && (atualizar === null || (baseIncompleta && atualizar !== true));

  function escolhasValidas(v: Vista) {
    if (!buffetAgora) return true;
    return v.pacoteComposicao.buffet.every((c) => {
      const n = (escolhas[c.codigo] ?? []).length;
      return n >= c.escolhasMin && n <= c.escolhasMax;
    });
  }

  /** Outra opção = outro pacote: cardápio e chave do envio recomeçam; os dados da família e da festa ficam. */
  function marcarOpcao(versaoId: string) {
    if (enviando.current || versaoId === opcao?.versaoId) return;
    setMarcada(versaoId);
    setBuffetAgora(false); setEscolhas({}); setChaveIntencao(null); setErro("");
  }

  function alternarEscolha(c: Categoria, chave: string) {
    setChaveIntencao(null);
    setEscolhas((atual) => {
      const lista = atual[c.codigo] ?? [];
      if (lista.includes(chave)) return { ...atual, [c.codigo]: lista.filter((x) => x !== chave) };
      if (c.escolhasMax === 1) return { ...atual, [c.codigo]: [chave] };
      if (lista.length >= c.escolhasMax) return atual;
      return { ...atual, [c.codigo]: [...lista, chave] };
    });
  }

  /** Data guardada no cadastro escolhido, ou a digitada; com ela a idade é calculada e a digitada não conta. */
  const nascimentoGuardado = verificado?.aniversariantes.find((a) => a.id === aniversarianteId)?.dataNascimento ?? null;
  const dataDaFesta = (vista ?? (estado.tipo === "ABERTA" ? estado.vista : null))?.data ?? "";
  const nascimento = nascimentoGuardado ? { iso: null, erro: null } : lerNascimento(nascimentoTexto, dataDaFesta, hojeBrasilia());
  const idadeCalculada = idadeDaFesta(nascimentoGuardado ?? nascimento.iso, dataDaFesta);

  async function concluir() {
    if (!vista || enviando.current) return;
    // A mesma chave vale para os reenvios do MESMO conteúdo (duplo clique, resposta perdida): o servidor devolve o protocolo.
    const chave = chaveIntencao ?? crypto.randomUUID();
    const g = geracao.current;
    const canais: Canais | null = verificado ? { canais: verificado.canais, canal: verificado.canal } : null;
    setChaveIntencao(chave);
    enviando.current = true; setOcupado(true); setErro("");
    try {
      const resposta = await fetch(api("/api/propostas/concluir"), {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpoDaConclusao({
          token: token.current ?? "", versaoId: vista.versaoId, conteudoHash: vista.conteudoHash, chave, documento, pj, cadastro,
          identidade: verificado ? { tipo: "CLIENTE_EXISTENTE", provaToken: verificado.provaToken, base: verificado.base, atualizar } : { tipo: "NOVO_CLIENTE" },
          aniversarianteId, aniversarianteNome, idade: idadeCalculada ? String(idadeCalculada.idade) : idade, nascimento: nascimento.iso, tema, observacoes,
          buffet: buffetAgora ? { modo: "AGORA", escolhas: Object.values(escolhas).flat() } : { modo: "DEPOIS" },
        })),
      });
      if (!daVez(g)) return;
      if (resposta.ok) {
        const corpo = await resposta.json() as { protocolo: string };
        if (!daVez(g)) return;
        setProtocolo(corpo.protocolo);
        setEnviada(opcao ? { nome: opcao.nome, valorContratoCentavos: opcao.composicao.valorContratoCentavos } : null);
        // r3: outro link aberto durante o envio: mostra o protocolo de A e oferece abrir o outro (a credencial dele fica).
        const espera = trocaEmEspera.current;
        trocaEmEspera.current = null;
        if (espera) setOutraAbertura(espera); else esquecerAbertura(empresa, window);
        return;
      }
      const { mensagem, codigo: cod } = await erroDa(resposta, "Não foi possível concluir agora. Tente de novo.");
      if (!daVez(g)) return;
      if (provaVencida(cod) && canais) { pedirNovoCodigo(canais); return; }
      if (cod === "PROPOSTA_REVISADA") { await abrir(false); return; }
      if (cod === "PROPOSTA_JA_CONCLUIDA" || cod === "PROPOSTA_VENCIDA" || resposta.status === 404) { setChaveIntencao(null); await abrir(false); return; }
      setChaveIntencao(null);
      setErro(mensagem);
    } catch {
      if (daVez(g)) setErro("A conexão caiu antes da resposta. Toque em enviar de novo: o pedido não será duplicado.");
    } finally {
      if (daVez(g)) {
        enviando.current = false; setOcupado(false);
        // Sem protocolo (recusa ou queda): a troca pedida durante o envio vale agora.
        const espera = trocaEmEspera.current;
        trocaEmEspera.current = null;
        if (espera) reiniciar(espera.token);
      }
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  if (protocolo) {
    return (
      <Moldura>
        <section className={styles.cartao} aria-live="polite">
          <div className={styles.icone} aria-hidden>✓</div>
          <p className={styles.sobretitulo}>Pedido recebido</p>
          <h1 className={styles.titulo}>Agora o buffet confere os últimos detalhes.</h1>
          {enviada ? <p className={styles.texto} data-opcao-escolhida="">Você escolheu <strong>{enviada.nome}</strong>, por <strong>{moeda(enviada.valorContratoCentavos)}</strong>.</p> : null}
          <p className={styles.protocolo}>Protocolo <strong>{protocolo}</strong></p>
          <p className={styles.texto}>
            Recebemos a sua confirmação. O buffet vai conferir a agenda e preparar o contrato com as condições desta proposta.
          </p>
          <div className={styles.alerta}>
            <strong>A data ainda não está reservada.</strong>
            <p>O envio das informações não garante reserva. A confirmação depende de disponibilidade e das assinaturas no contrato.</p>
          </div>
          {outraAbertura ? (
            <div>
              <p className={styles.miudo}>Você abriu outro link de proposta enquanto este pedido era enviado.</p>
              <div className={styles.acoes}>
                <button type="button" className={styles.primario} onClick={() => reiniciar(outraAbertura.token)}>Abrir o outro link</button>
              </div>
            </div>
          ) : null}
        </section>
      </Moldura>
    );
  }
  if (estado.tipo === "CARREGANDO") return <Moldura><section className={styles.cartao}><p className={styles.texto} role="status">Carregando a proposta…</p></section></Moldura>;
  if (estado.tipo === "INDISPONIVEL") return <Moldura><Aviso titulo="Link indisponível" texto={estado.mensagem} /></Moldura>;
  if (estado.tipo === "EXPIRADA") return <Moldura><Aviso titulo="Proposta vencida" texto="O prazo desta proposta terminou. Fale com o buffet para receber uma nova." /></Moldura>;
  if (estado.tipo === "CONCLUIDA") {
    return <Moldura><Aviso titulo="Proposta já concluída" texto={`Esta proposta já foi concluída${estado.opcao ? `: ${estado.opcao.nome}, por ${moeda(estado.opcao.valorContratoCentavos)}` : ""}${estado.protocolo ? ` (protocolo ${estado.protocolo})` : ""}. O buffet vai entrar em contato com os próximos passos.`} /></Moldura>;
  }
  const v = vista ?? estado.vista;
  const escolhendo = opcoes !== null && etapa === "PROPOSTA";
  const podeIdentificar = identidade.status === "NOVO" || identidade.status === "VERIFICADO";
  const dadosOk = cadastroCompleto(cadastro) && !decisaoPendente;
  const aniversarianteOk = Boolean(aniversarianteId) || aniversarianteNome.trim().length > 0;

  return (
    <Moldura larga={escolhendo}>
      {aviso ? <p className={styles.alerta} role="status">{aviso}</p> : null}
      <ol className={styles.passos} aria-label="Etapas">
        {(["PROPOSTA", "IDENTIFICACAO", "ESCOLHAS", "CONFERIR"] as const).map((e, i) => (
          <li key={e} aria-current={etapa === e ? "step" : undefined} className={etapa === e ? styles.passoAtual : undefined}>{i + 1}. {ROTULO_ETAPA[e]}</li>
        ))}
      </ol>

      {escolhendo && opcao ? (
        <EscolhaDaOpcao opcoes={opcoes} escolhida={opcao} marcar={marcarOpcao} continuar={() => { setAviso(""); setEtapa("IDENTIFICACAO"); }} />
      ) : null}

      {etapa === "PROPOSTA" && !opcoes ? (
        <section className={styles.cartao}>
          <p className={styles.sobretitulo}>Proposta da sua festa</p>
          <h1 className={styles.titulo}>{v.pacote.nome}</h1>
          <Resumo v={v} />
          <p className={styles.miudo}>Válida até {validade(v)}.</p>
          <button type="button" className={styles.primario} onClick={() => { setAviso(""); setEtapa("IDENTIFICACAO"); }}>Conferi, quero continuar</button>
        </section>
      ) : null}

      {etapa === "IDENTIFICACAO" ? (
        <section className={styles.cartao}>
          <h2 className={styles.subtitulo}>Quem está contratando</h2>
          <label className={styles.campo}>CPF ou CNPJ
            <input inputMode="text" autoComplete="off" value={documento} disabled={identidade.status !== "INICIO" && identidade.status !== "NOVO"}
              onChange={(e) => { setDocumento(e.target.value); setIdentidade({ status: "INICIO" }); cadastroCarregado.current = false; }} />
          </label>
          {identidade.status === "INICIO" ? <button type="button" className={styles.primario} disabled={ocupado} onClick={consultarDocumento}>Continuar</button> : null}
          {identidade.status === "ENCONTRADO" ? (
            <>
              <p className={styles.texto}>Encontramos um cadastro. Para usar, confirme com o código enviado para:</p>
              {identidade.canais.map((c) => (
                <label key={c.canal} className={styles.opcao}>
                  <input type="radio" name="canal" checked={identidade.canal === c.canal} onChange={() => setIdentidade({ ...identidade, canal: c.canal })} />
                  {c.canal === "EMAIL" ? "E-mail" : c.canal === "SMS" ? "SMS" : "WhatsApp"} {c.destinoMascarado}
                </label>
              ))}
              <button type="button" className={styles.primario} disabled={ocupado} onClick={enviarCodigo}>Enviar código</button>
            </>
          ) : null}
          {identidade.status === "CODIGO" ? (
            <EtapaCodigo envio={identidade.envio} codigo={codigo} ocupado={ocupado} definirCodigo={(x) => setCodigo(somenteDigitos(x))}
              confirmar={confirmarCodigo} reenviar={enviarCodigo} porEmail={receberPorEmail}
              voltar={() => { setErro(""); setCodigo(""); setIdentidade({ status: "ENCONTRADO", canais: identidade.canais, canal: identidade.canal }); }} />
          ) : null}
          {identidade.status === "CARREGAR" ? (
            <>
              <p className={styles.ok}>Identidade confirmada.</p>
              <button type="button" className={styles.primario} disabled={ocupado} onClick={() => void carregarCadastro(identidade.provaToken, { canais: identidade.canais, canal: identidade.canal })}>Carregar meus dados de novo</button>
            </>
          ) : null}
          {podeIdentificar ? (
            <div className={styles.grade}>
              {identidade.status === "VERIFICADO" ? <p className={styles.ok}>Identidade confirmada.</p> : null}
              {pj ? (
                <>
                  <Campo rotulo="Razão social" valor={cadastro.nomeCompleto} definir={(x) => setCadastro({ ...cadastro, nomeCompleto: x })} />
                  {identidade.status === "NOVO" ? (
                    <>
                      <Campo rotulo="Nome fantasia (opcional)" valor={cadastro.nomeFantasia} definir={(x) => setCadastro({ ...cadastro, nomeFantasia: x })} />
                      <Campo rotulo="Representante (opcional)" valor={cadastro.representanteNome} definir={(x) => setCadastro({ ...cadastro, representanteNome: x })} />
                      <Campo rotulo="CPF do representante (opcional)" valor={cadastro.representanteCpf} definir={(x) => setCadastro({ ...cadastro, representanteCpf: x })} />
                    </>
                  ) : (
                    // PJ existente (r2 do Astra): nome fantasia e representante ficam como estão no cadastro do buffet.
                    <p className={styles.miudo} data-pj-existente>
                      Nome fantasia e representante seguem como estão no seu cadastro do buffet. Para mudar, fale com o buffet.
                    </p>
                  )}
                </>
              ) : <Campo rotulo="Nome completo" valor={cadastro.nomeCompleto} definir={(x) => setCadastro({ ...cadastro, nomeCompleto: x })} />}
              <Campo rotulo="E-mail" tipo="email" valor={cadastro.email} definir={(x) => setCadastro({ ...cadastro, email: x })} />
              <Campo rotulo="WhatsApp" tipo="tel" valor={cadastro.whatsapp} definir={(x) => setCadastro({ ...cadastro, whatsapp: x })} />
              <div className={styles.campoComAviso}>
                <Campo rotulo="CEP" numerico completar="postal-code" valor={cadastro.cep} definir={(x) => void mudarCep(x)} />
                <p className={styles.miudo} role="status">{avisoCep || "Com o CEP, preenchemos o endereço para você conferir."}</p>
              </div>
              <Campo rotulo="Endereço" valor={cadastro.logradouro} definir={(x) => mudarEndereco("logradouro", x)} />
              <Campo rotulo="Número" valor={cadastro.numero} definir={(x) => setCadastro({ ...cadastro, numero: x })} />
              <Campo rotulo="Complemento (opcional)" valor={cadastro.complemento} definir={(x) => setCadastro({ ...cadastro, complemento: x })} />
              <Campo rotulo="Bairro" valor={cadastro.bairro} definir={(x) => mudarEndereco("bairro", x)} />
              <Campo rotulo="Cidade" valor={cadastro.cidade} definir={(x) => mudarEndereco("cidade", x)} />
              <Campo rotulo="UF" valor={cadastro.uf} definir={(x) => mudarEndereco("uf", x.toUpperCase().slice(0, 2))} />
              {alterado ? (
                <div className={styles.alerta}>
                  <strong>Você alterou dados do seu cadastro.</strong>
                  {baseIncompleta ? (
                    <p>Seu cadastro está incompleto. Para o contrato sair com os dados certos, as alterações serão gravadas no cadastro.</p>
                  ) : <p>Escolha se quer gravar essas alterações no seu cadastro do buffet. Sem a sua autorização, o cadastro fica como está.</p>}
                  {!baseIncompleta ? (
                    <label className={styles.opcao}><input type="radio" name="atualizar" checked={atualizar === false} onChange={() => { setAtualizar(false); setChaveIntencao(null); }} /> Manter o cadastro atual</label>
                  ) : null}
                  <label className={styles.opcao}><input type="radio" name="atualizar" checked={atualizar === true} onChange={() => { setAtualizar(true); setChaveIntencao(null); }} /> Atualizar meu cadastro</label>
                </div>
              ) : null}
              <div className={styles.acoes}>
                <button type="button" className={styles.secundario} onClick={() => setEtapa("PROPOSTA")}>Voltar</button>
                <button type="button" className={styles.primario} disabled={!dadosOk} onClick={sairDosDados}>Continuar</button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {etapa === "ESCOLHAS" ? (
        <section className={styles.cartao}>
          <h2 className={styles.subtitulo}>Sobre a festa</h2>
          {identidade.status === "VERIFICADO" && identidade.aniversariantes.length > 0 ? (
            <label className={styles.campo}>Aniversariante
              <select value={aniversarianteId} onChange={(e) => { setAniversarianteId(e.target.value); setIdade(""); setNascimentoTexto(""); setErroNascimento(null); setChaveIntencao(null); }}>
                <option value="">Outra pessoa (novo cadastro)</option>
                {identidade.aniversariantes.map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
              </select>
            </label>
          ) : null}
          {!aniversarianteId ? <Campo rotulo="Nome do aniversariante" valor={aniversarianteNome} definir={(x) => { setAniversarianteNome(x); setChaveIntencao(null); }} /> : null}
          <CamposIdade key={aniversarianteId} id="proposta-nascimento" rotuloIdade="Idade na festa (opcional)" guardada={Boolean(nascimentoGuardado)}
            texto={nascimentoTexto} erroData={nascimento.erro} erroExterno={erroNascimento} calculada={idadeCalculada} idade={idade === "" ? "" : Number(idade)}
            aoMudarData={(x) => { setNascimentoTexto(x); setErroNascimento(null); setChaveIntencao(null); }}
            aoMudarIdade={(x) => { setIdade(String(x)); setChaveIntencao(null); }}
            classes={{ campo: styles.campo, erro: styles.erroCampo, idade: styles.idadeCalculada }} />
          <Campo rotulo="Tema (opcional)" valor={tema} definir={(x) => { setTema(x); setChaveIntencao(null); }} />
          {v.pacoteComposicao.buffet.length > 0 ? (
            <fieldset className={styles.grupo}>
              <legend>Cardápio</legend>
              <label className={styles.opcao}><input type="radio" name="buffet" checked={!buffetAgora} onChange={() => { setBuffetAgora(false); setChaveIntencao(null); }} /> Escolher depois, com a equipe</label>
              <label className={styles.opcao}><input type="radio" name="buffet" checked={buffetAgora} onChange={() => { setBuffetAgora(true); setChaveIntencao(null); }} /> Escolher agora</label>
              {buffetAgora ? v.pacoteComposicao.buffet.map((c) => (
                <div key={c.codigo} className={styles.categoria}>
                  <p className={styles.categoriaNome}>{c.nome} <span className={styles.miudo}>({c.escolhasMin === c.escolhasMax ? c.escolhasMax : `${c.escolhasMin} a ${c.escolhasMax}`} {c.escolhasMax === 1 ? "opção" : "opções"})</span></p>
                  {c.opcoes.map((o) => (
                    <label key={o.chave} className={styles.opcao}>
                      <input type="checkbox" checked={(escolhas[c.codigo] ?? []).includes(o.chave)} onChange={() => alternarEscolha(c, o.chave)} /> {o.nome}
                    </label>
                  ))}
                </div>
              )) : null}
            </fieldset>
          ) : null}
          <label className={styles.campo}>Observações (opcional)
            <textarea rows={3} maxLength={2000} value={observacoes} onChange={(e) => { setObservacoes(e.target.value); setChaveIntencao(null); }} />
          </label>
          <div className={styles.acoes}>
            <button type="button" className={styles.secundario} onClick={() => setEtapa("IDENTIFICACAO")}>Voltar</button>
            <button type="button" className={styles.primario} disabled={!aniversarianteOk || !escolhasValidas(v)} onClick={() => {
              setErroNascimento(nascimento.erro);
              if (nascimento.erro) document.getElementById("proposta-nascimento")?.focus(); else setEtapa("CONFERIR");
            }}>Conferir</button>
          </div>
        </section>
      ) : null}

      {etapa === "CONFERIR" ? (
        <section className={styles.cartao}>
          <h2 className={styles.subtitulo}>Confira e envie</h2>
          {opcao ? (
            <>
              <p className={styles.sobretitulo}>Opção escolhida</p>
              <h1 className={styles.titulo}>{opcao.nome}</h1>
            </>
          ) : null}
          <Resumo v={v} />
          <dl className={styles.lista}>
            <div><dt>Contratante</dt><dd>{cadastro.nomeCompleto}</dd></div>
            {pj && identidade.status === "NOVO" && cadastro.representanteNome.trim() ? <div><dt>Representante</dt><dd>{cadastro.representanteNome}</dd></div> : null}
            {alterado ? <div><dt>Cadastro</dt><dd>{atualizar ? "Será atualizado com estes dados" : "Fica como está"}</dd></div> : null}
            <div><dt>Aniversariante</dt><dd>{aniversarianteId && identidade.status === "VERIFICADO" ? identidade.aniversariantes.find((a) => a.id === aniversarianteId)?.nome : aniversarianteNome}{idadeCalculada ? `, ${textoIdadeDaFesta(idadeCalculada)}` : idade ? `, ${textoIdadeDaFesta({ idade: Number(idade), fazEm: null })}` : ""}</dd></div>
            {tema ? <div><dt>Tema</dt><dd>{tema}</dd></div> : null}
            <div><dt>Cardápio</dt><dd>{buffetAgora ? "Escolhido agora" : "Escolher depois"}</dd></div>
          </dl>
          {opcao ? <button type="button" className={styles.secundario} disabled={ocupado} onClick={() => setEtapa("PROPOSTA")}>Trocar de opção</button> : null}
          <div className={styles.acoes}>
            <button type="button" className={styles.secundario} disabled={ocupado} onClick={() => setEtapa("ESCOLHAS")}>Voltar</button>
            <button type="button" className={styles.primario} disabled={ocupado} onClick={concluir}>{ocupado ? "Enviando…" : "Enviar pedido"}</button>
          </div>
        </section>
      ) : null}
      {erro ? <p className={styles.erro} role="alert">{erro}</p> : null}
    </Moldura>
  );
}

const ROTULO_ETAPA: Record<Etapa, string> = { PROPOSTA: "Proposta", IDENTIFICACAO: "Seus dados", ESCOLHAS: "Festa", CONFERIR: "Enviar" };

/** Etapa do código com a mesma recuperação do fluxo público: voltar, novo código e reserva por e-mail (P2-4). */
function EtapaCodigo({ envio, codigo, ocupado, definirCodigo, confirmar, reenviar, porEmail, voltar }: {
  envio: Envio; codigo: string; ocupado: boolean; definirCodigo: (v: string) => void;
  confirmar: () => void; reenviar: () => void; porEmail: () => void; voltar: () => void;
}) {
  const { liberada, segundosRestantes } = useReservaEmailEspera(envio.canal === "WHATSAPP" ? envio.reservaEmail?.liberaEm : null);
  return (
    <>
      <p className={styles.texto}>{textoEnvioCodigo(envio)}</p>
      <label className={styles.campo}>Código
        <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={codigo} onChange={(e) => definirCodigo(e.target.value)} />
      </label>
      <button type="button" className={styles.primario} disabled={ocupado} onClick={confirmar}>Confirmar</button>
      <div className={styles.acoes}>
        <button type="button" className={styles.secundario} disabled={ocupado} onClick={voltar}>Voltar</button>
        <button type="button" className={styles.secundario} disabled={ocupado} onClick={reenviar}>Enviar novo código</button>
      </div>
      {envio.canal === "WHATSAPP" && envio.reservaEmail ? (
        <button type="button" className={styles.secundario} disabled={ocupado || !liberada} onClick={porEmail}>
          {textoBotaoReservaEmail(liberada, segundosRestantes, envio.reservaEmail.destinoMascarado)}
        </button>
      ) : null}
    </>
  );
}

function Moldura({ children, larga = false }: { children: React.ReactNode; larga?: boolean }) {
  return <div className={`${styles.coluna}${larga ? ` ${styles.larga}` : ""}`}>{children}</div>;
}

/** Orçamento com 2 ou 3 opções: o que é igual em todas, um cartão por opção, a comparação e a barra com a escolha. */
function EscolhaDaOpcao({ opcoes, escolhida, marcar, continuar }: {
  opcoes: VistaOpcao[]; escolhida: VistaOpcao; marcar: (versaoId: string) => void; continuar: () => void;
}) {
  const { comuns, aMais, linhas } = compararOpcoes(opcoes);
  const mesmoFim = opcoes.every((o) => o.fim === opcoes[0].fim);
  const v = escolhida;
  return (
    <>
      <section className={styles.cartao}>
        <p className={styles.sobretitulo}>Proposta da sua festa</p>
        <h1 className={styles.titulo}>Escolha a opção que combina com a sua festa</h1>
        <dl className={styles.lista}>
          <div><dt>Data</dt><dd>{dataLonga(v.data)}</dd></div>
          <div><dt>Horário</dt><dd>{mesmoFim ? `${hora(v.inicio)} às ${hora(v.fim)}` : `Começa às ${hora(v.inicio)}`}{v.periodoNome ? ` · ${v.periodoNome}` : ""}</dd></div>
          {v.unidade ? <div><dt>Unidade</dt><dd>{v.unidade.nome}</dd></div> : null}
          {v.salao ? <div><dt>Salão</dt><dd>{v.salao.nome}</dd></div> : null}
          <div><dt>Convidados</dt><dd>{textoConvidados(v)}</dd></div>
          <div><dt>Pagamento</dt><dd>{rotuloForma(v.pagamento.forma)}{v.pagamento.descontoPercentual > 0 ? `, ${v.pagamento.descontoPercentual}% de desconto já aplicado` : ""}</dd></div>
        </dl>
        <p className={styles.miudo}>Válida até {validade(v)}.</p>
      </section>
      <fieldset className={styles.escolhas} aria-label="Opções da proposta" style={{ "--n": opcoes.length } as React.CSSProperties}>
        {opcoes.map((o, i) => (
          <label key={o.versaoId} className={styles.cartaoOpcao} data-opcao={i}>
            <span className={styles.cabecaOpcao}>
              <input type="radio" name="opcao" value={i} checked={o.versaoId === escolhida.versaoId} onChange={() => marcar(o.versaoId)} />
              <span className={styles.nomeOpcao}>{o.nome}</span>
              {o.recomendada ? <span className={styles.selo}>Recomendada</span> : null}
            </span>
            <span className={styles.preco}>{moeda(o.composicao.valorContratoCentavos)}</span>
            <span className={styles.miudo}>
              {[
                `${o.pacote.nome}: ${moeda(o.composicao.pacoteCentavos)}${o.cobranca.modo === "POR_CONVIDADO" ? ` (${moeda(o.cobranca.centavos)} por convidado)` : ""}`,
                ...o.adicionais.map((a) => `${a.nome}${a.quantidade > 1 ? ` × ${a.quantidade}` : ""}: ${moeda(a.valorTotalCentavos)}`),
                ...(o.composicao.descontoCentavos > 0 ? [`Desconto (${rotuloForma(o.pagamento.forma)}): − ${moeda(o.composicao.descontoCentavos)}`] : []),
                ...(textoParcelas(o) ? [`Pagamento: ${textoParcelas(o)}`] : []),
                ...(mesmoFim ? [] : [`Horário: ${hora(o.inicio)} às ${hora(o.fim)}`]),
              ].map((linha) => <span key={linha} className={styles.linhaOpcao}>{linha}</span>)}
            </span>
            <span className={styles.aMais}>{aMais[i].length ? <><b>A mais nesta opção:</b> {aMais[i].join(", ")}.</> : "O que está em todas as opções."}</span>
          </label>
        ))}
      </fieldset>
      {comuns.length ? <section className={styles.cartao}><h2 className={styles.subtitulo}>Incluído em todas</h2><p className={styles.miudo}>{comuns.join(", ")}.</p></section> : null}
      {linhas.length ? (
        <details className={styles.cartao}>
          <summary className={styles.resumoComparar}>Comparar item por item</summary>
          <table className={styles.comparacao}>
            <thead><tr><th scope="col">Item</th>{opcoes.map((o) => <th key={o.versaoId} scope="col" className={o.versaoId === escolhida.versaoId ? styles.colunaMarcada : undefined}>{o.nome}</th>)}</tr></thead>
            <tbody>
              {linhas.map((l) => (
                <tr key={l.item}><th scope="row">{l.item}</th>
                  {l.celulas.map((celula, i) => <td key={opcoes[i].versaoId} className={`${celula === "Não" ? styles.nao : styles.sim}${opcoes[i].versaoId === escolhida.versaoId ? ` ${styles.colunaMarcada}` : ""}`}>{celula}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
      <div className={styles.barra}>
        <div>
          <p className={styles.miudo} aria-live="polite">Sua escolha: <strong className={styles.escolhaAtual}>{escolhida.nome}, {moeda(escolhida.composicao.valorContratoCentavos)}</strong></p>
          <button type="button" className={styles.primario} onClick={continuar}>Continuar com {escolhida.nome}</button>
        </div>
      </div>
    </>
  );
}

function Aviso({ titulo, texto }: { titulo: string; texto: string }) {
  return <section className={styles.cartao}><h1 className={styles.titulo}>{titulo}</h1><p className={styles.texto}>{texto}</p></section>;
}

function Campo({ rotulo, valor, definir, tipo = "text", numerico, completar }: {
  rotulo: string; valor: string; definir: (v: string) => void; tipo?: string; numerico?: boolean; completar?: string;
}) {
  return <label className={styles.campo}>{rotulo}<input type={tipo} inputMode={numerico ? "numeric" : undefined} autoComplete={completar} value={valor} onChange={(e) => definir(e.target.value)} /></label>;
}

const validade = (v: Vista) => new Date(v.validaAte).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
const textoConvidados = (v: Vista) => `${v.convidados.reais}${v.convidados.faturados !== v.convidados.reais ? ` (${v.convidados.faturados} cobrados)` : ""}`;
function textoParcelas(v: Vista) {
  const pix = v.pagamento.condicaoPix;
  return pix?.quantidadeParcelas ? `entrada ${moeda(pix.entradaCentavos ?? 0)} + ${pix.quantidadeParcelas}× ${moeda(pix.parcelaCentavos ?? 0)}` : "";
}

function Resumo({ v }: { v: Vista }) {
  return (
    <>
      <dl className={styles.lista}>
        <div><dt>Data</dt><dd>{dataLonga(v.data)}</dd></div>
        <div><dt>Horário</dt><dd>{hora(v.inicio)} às {hora(v.fim)}{v.periodoNome ? ` · ${v.periodoNome}` : ""}</dd></div>
        {v.unidade ? <div><dt>Unidade</dt><dd>{v.unidade.nome}</dd></div> : null}
        {v.salao ? <div><dt>Salão</dt><dd>{v.salao.nome}</dd></div> : null}
        <div><dt>Convidados</dt><dd>{textoConvidados(v)}</dd></div>
        <div><dt>Pacote</dt><dd>{v.cobranca.modo === "POR_CONVIDADO" ? `${moeda(v.cobranca.centavos)} por convidado` : "Valor fechado"} · {moeda(v.composicao.pacoteCentavos)}</dd></div>
        {v.adicionais.map((a) => <div key={a.nome}><dt>{a.nome}{a.quantidade > 1 ? ` × ${a.quantidade}` : ""}</dt><dd>{moeda(a.valorTotalCentavos)}</dd></div>)}
        {v.composicao.descontoCentavos > 0 ? <div><dt>Desconto ({rotuloForma(v.pagamento.forma)}, {v.composicao.descontoPercentual}%)</dt><dd>− {moeda(v.composicao.descontoCentavos)}</dd></div> : null}
        <div className={styles.total}><dt>Total</dt><dd>{moeda(v.composicao.valorContratoCentavos)}</dd></div>
        <div><dt>Pagamento</dt><dd>{rotuloForma(v.pagamento.forma)}{textoParcelas(v) ? ` · ${textoParcelas(v)}` : ""}</dd></div>
      </dl>
      {v.pacoteComposicao.inclusos.length + v.pacoteComposicao.itensEspecificos.length > 0 ? (
        <p className={styles.miudo}>Inclui: {[...v.pacoteComposicao.inclusos, ...v.pacoteComposicao.itensEspecificos].map((i) => i.nome).join(", ")}.</p>
      ) : null}
    </>
  );
}
