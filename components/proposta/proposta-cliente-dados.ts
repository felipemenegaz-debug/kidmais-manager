import type { FormaComercial } from "../../lib/comercial/condicao-pagamento.ts";
import { normalizarCnpj } from "../../lib/cadastro/cnpj.ts";

/**
 * Regras puras da página da cliente da proposta (151, Etapa 4; r1 do Astra): o corpo da conclusão (P1-2 e P1-3), a
 * credencial da aba (P2-3) e os rótulos da forma de pagamento (P3). Sem React: o componente e as suítes usam o mesmo
 * código, para a prova da PJ e da atualização cadastral sair do formulário real até o snapshot do contrato.
 */

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** Local (não importa lib/clientes/utils, que usa o alias @/ e não carrega fora do Next). */
const somenteDigitos = (v: string) => v.replace(/\D/g, "");

/** Rótulos públicos, tipados pelas formas do domínio: uma forma nova sem rótulo não compila (P3). */
export const FORMAS_PROPOSTA: Record<FormaComercial, string> = {
  PIX_AVISTA: "Pix à vista", PIX_PARCELADO: "Pix parcelado", CARTAO_CIELO: "Cartão",
};
export function rotuloForma(forma: string) {
  return (FORMAS_PROPOSTA as Record<string, string>)[forma] ?? "Conforme combinado com o buffet";
}

export const CADASTRO_VAZIO = {
  nomeCompleto: "", email: "", telefone: "", whatsapp: "", cep: "", logradouro: "", numero: "", complemento: "", bairro: "", cidade: "", uf: "",
  nomeFantasia: "", representanteNome: "", representanteCpf: "",
};
export type Cadastro = typeof CADASTRO_VAZIO;

/** O que a consulta do CEP preenche. Número e complemento são sempre da pessoa. */
const CAMPOS_DO_CEP = ["logradouro", "bairro", "cidade", "uf"] as const;
export type CampoDoCep = (typeof CAMPOS_DO_CEP)[number];

/**
 * Outro CEP completo na tela: rua, bairro, cidade e UF do CEP anterior (`dono`) saem na hora, para nunca seguirem com o CEP
 * novo, nem se a busca falhar. De volta ao CEP do cadastro comprovado (`base`), volta o endereço salvo.
 */
export function trocarCep(atual: Cadastro, cepNaTela: string, dono: string, base: Cadastro | null): Cadastro {
  const novo = { ...atual, cep: cepNaTela }, cep = somenteDigitos(cepNaTela);
  if (cep === dono) return novo;
  const salvo = base && somenteDigitos(base.cep) === cep ? base : null;
  if (salvo || dono) for (const k of CAMPOS_DO_CEP) novo[k] = salvo ? salvo[k] : "";
  return novo;
}

/** Junta o endereço achado. Fica o que a pessoa escreveu durante a busca (`mexidos`); com `soVazios` (CEP do endereço já salvo ou na tela), completa só o que falta. */
export function aplicarCep(
  atual: Cadastro, achado: Record<CampoDoCep | "cep", string>, soVazios: boolean, mexidos: ReadonlySet<CampoDoCep>,
): Cadastro {
  if (somenteDigitos(atual.cep) !== achado.cep) return atual;
  const novo = { ...atual };
  for (const k of CAMPOS_DO_CEP) if (!mexidos.has(k) && achado[k] && !(soVazios && atual[k].trim())) novo[k] = achado[k];
  return novo;
}

/** Cadastro do contexto da identidade (cliente existente) no formato do formulário. */
export function cadastroDoContexto(c: Record<string, string | null | undefined>): Cadastro {
  const t = (v: string | null | undefined) => v ?? "";
  return {
    ...CADASTRO_VAZIO,
    nomeCompleto: t(c.nomeCompleto), email: t(c.email), telefone: t(c.telefone), whatsapp: t(c.whatsapp ?? c.telefone), cep: t(c.cep),
    logradouro: t(c.logradouro), numero: t(c.numero), complemento: t(c.complemento), bairro: t(c.bairro), cidade: t(c.cidade), uf: t(c.uf),
    nomeFantasia: t(c.nomeFantasia), representanteNome: t(c.representanteNome), representanteCpf: t(c.representanteCpf),
  };
}

/** Campos obrigatórios do contrato. Representante da PJ é opcional, como no cadastro PJ do CRM e do fluxo público. */
export function cadastroCompleto(c: Cadastro) {
  const faltando = (["nomeCompleto", "email", "whatsapp", "cep", "logradouro", "numero", "bairro", "cidade", "uf"] as const)
    .filter((k) => !c[k].trim());
  return faltando.length === 0 && c.nomeCompleto.trim().length >= 3 && c.uf.trim().length === 2 && somenteDigitos(c.cep).length === 8;
}

/** Mesma comparação do fluxo público (FechamentoWizard): o que a cliente mudou em relação ao cadastro comprovado. */
export function cadastroAlterado(base: Cadastro, atual: Cadastro) {
  const txt = (k: keyof Cadastro) => atual[k].trim() !== base[k].trim();
  const dig = (k: keyof Cadastro) => somenteDigitos(atual[k]) !== somenteDigitos(base[k]);
  return txt("nomeCompleto") || atual.email.trim().toLowerCase() !== base.email.trim().toLowerCase() || dig("whatsapp") || dig("cep")
    || txt("logradouro") || txt("numero") || txt("complemento") || txt("bairro") || txt("cidade")
    || atual.uf.trim().toUpperCase() !== base.uf.trim().toUpperCase();
}

export type IdentidadeDaConclusao =
  | { tipo: "NOVO_CLIENTE" }
  | { tipo: "CLIENTE_EXISTENTE"; provaToken: string; base: Cadastro; atualizar: boolean | null };

/**
 * Atualização do cadastro comprovado: só com alteração E autorização explícita da cliente (a mesma decisão do fluxo
 * público). Cadastro comprovado incompleto não pode ser mantido como está (o contrato precisa do endereço): a página
 * só oferece "atualizar" nesse caso.
 */
export function atualizarCadastroNoEnvio(identidade: IdentidadeDaConclusao, cadastro: Cadastro) {
  return identidade.tipo === "CLIENTE_EXISTENTE" && cadastroAlterado(identidade.base, cadastro) && identidade.atualizar === true;
}

export type EntradaCorpo = {
  token: string; versaoId: string; conteudoHash: string; chave: string;
  documento: string; pj: boolean; identidade: IdentidadeDaConclusao; cadastro: Cadastro;
  aniversarianteId: string; aniversarianteNome: string; idade: string; /** ISO; só quando a pessoa informou a data aqui. */ nascimento?: string | null; tema: string; observacoes: string;
  buffet: { modo: "DEPOIS" } | { modo: "AGORA"; escolhas: string[] };
};

/**
 * Corpo da conclusão. PJ (P1-2): `nomeCompleto` é a RAZÃO SOCIAL digitada e o representante vai no campo próprio.
 * Cliente existente (P1-3): `atualizarCadastro` = alteração autorizada; telefone do cadastro preservado.
 * PJ existente (r2 do Astra): nome fantasia e representante só se definem na criação; a tela os mostra como estão no
 * cadastro, sem edição, e o corpo não os leva (nada que o servidor descartaria).
 */
export function corpoDaConclusao(e: EntradaCorpo) {
  const c = e.cadastro;
  const existente = e.identidade.tipo === "CLIENTE_EXISTENTE";
  return {
    token: e.token, versaoId: e.versaoId, conteudoHash: e.conteudoHash, chaveIntencao: e.chave,
    identidade: e.identidade.tipo === "CLIENTE_EXISTENTE"
      ? { tipo: "CLIENTE_EXISTENTE", provaToken: e.identidade.provaToken, atualizarCadastro: atualizarCadastroNoEnvio(e.identidade, c) }
      : { tipo: "NOVO_CLIENTE" },
    cliente: {
      nomeCompleto: c.nomeCompleto.trim(),
      cpf: e.pj ? "" : somenteDigitos(e.documento),
      ...(e.pj ? { cnpj: normalizarCnpj(e.documento) } : {}),
      ...(e.pj && !existente ? { nomeFantasia: c.nomeFantasia.trim() || null, representanteNome: c.representanteNome.trim() || null,
        representanteCpf: somenteDigitos(c.representanteCpf) || null } : {}),
      telefone: existente && c.telefone.trim() ? somenteDigitos(c.telefone) : somenteDigitos(c.whatsapp),
      whatsapp: somenteDigitos(c.whatsapp), email: c.email.trim(),
      cep: somenteDigitos(c.cep), logradouro: c.logradouro.trim(), numero: c.numero.trim(),
      complemento: c.complemento.trim() || null, bairro: c.bairro.trim(), cidade: c.cidade.trim(), uf: c.uf.trim().toUpperCase(),
    },
    aniversariante: {
      aniversarianteIdExistente: e.aniversarianteId || null,
      nome: e.aniversarianteId ? "" : e.aniversarianteNome.trim(),
      idade: e.idade.trim() === "" ? null : Number(e.idade),
      ...(e.nascimento ? { dataNascimento: e.nascimento } : {}),
    },
    temaFesta: e.tema.trim() || null,
    observacoesCliente: e.observacoes.trim() || null,
    buffet: e.buffet,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Credencial da aba (P2-3)

export type JanelaDaAba = {
  location: { hash: string; pathname: string; search: string };
  history: { state: unknown; replaceState(estado: unknown, titulo: string, url: string): void };
  sessionStorage: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void; key(i: number): string | null; readonly length: number };
};

const prefixo = (empresa: string) => `proposta:${empresa}:`;
const CAMPO_ESTADO = "propostaAbertura";

function esquecerTodas(empresa: string, j: JanelaDaAba) {
  const chaves: string[] = [];
  for (let i = 0; i < j.sessionStorage.length; i += 1) {
    const k = j.sessionStorage.key(i);
    if (k && (k.startsWith(prefixo(empresa)) || k === `proposta:${empresa}`)) chaves.push(k);
  }
  for (const k of chaves) j.sessionStorage.removeItem(k);
}

function estadoSem(j: JanelaDaAba) {
  const atual = j.history.state && typeof j.history.state === "object" ? { ...(j.history.state as Record<string, unknown>) } : {};
  delete atual[CAMPO_ESTADO];
  return atual;
}

/**
 * Token da abertura desta aba. Fragmento PRESENTE: é a única fonte; inválido = link indisponível, e qualquer credencial
 * anterior da empresa nesta aba é esquecida (nunca reabre a proposta anterior). Válido: guardado sob um id de abertura
 * gravado no estado DESTA entrada do histórico, e o fragmento sai da barra. Sem fragmento (recarga): só o token da
 * abertura registrada nesta entrada do histórico; nenhuma outra.
 */
export function tokenDaAbertura(empresa: string, j: JanelaDaAba, novoId: () => string): string | null {
  const bruto = j.location.hash.replace(/^#/, "");
  const url = `${j.location.pathname}${j.location.search}`;
  if (bruto) {
    esquecerTodas(empresa, j);
    const p = bruto.includes("=") ? new URLSearchParams(bruto) : null;
    const valor = p ? p.get("t") ?? p.get("token") : bruto;
    if (valor && TOKEN.test(valor)) {
      const id = novoId();
      j.sessionStorage.setItem(prefixo(empresa) + id, valor);
      j.history.replaceState({ ...estadoSem(j), [CAMPO_ESTADO]: id }, "", url);
      return valor;
    }
    j.history.replaceState(estadoSem(j), "", url);
    return null;
  }
  const estado = j.history.state && typeof j.history.state === "object" ? (j.history.state as Record<string, unknown>)[CAMPO_ESTADO] : null;
  if (typeof estado !== "string") return null;
  const guardado = j.sessionStorage.getItem(prefixo(empresa) + estado);
  return guardado && TOKEN.test(guardado) ? guardado : null;
}

/** Prova da identidade vencida ou já usada (r2 do Astra): a página pede novo código e guarda o que foi preenchido. */
export const provaVencida = (codigo: string | null | undefined) => codigo === "PROVA_INVALIDA_OU_EXPIRADA";

export type JanelaComEventos = JanelaDaAba & {
  addEventListener(tipo: "hashchange" | "popstate", f: () => void): void;
  removeEventListener(tipo: "hashchange" | "popstate", f: () => void): void;
};

/**
 * Troca de abertura NA MESMA ABA sem recarregar (r2 do Astra, P2): outro fragmento no mesmo caminho (hashchange) ou
 * navegação pelo histórico (popstate). Fragmento presente = abertura nova SEMPRE (inclusive inválido = link
 * indisponível). Sem fragmento = o token registrado na entrada do histórico; igual ao atual, nada muda (o navegador
 * dispara popstate e hashchange para o mesmo fragmento, e o primeiro já o tirou da barra). O componente usa isto no
 * efeito de montagem; a troca reinicia a tela inteira (ver `PropostaCliente`).
 */
export function acompanharAbertura(empresa: string, j: JanelaComEventos, novoId: () => string, atual: () => string | null,
  aoTrocar: (token: string | null) => void) {
  const conferir = () => {
    const comFragmento = j.location.hash.replace(/^#/, "") !== "";
    const token = tokenDaAbertura(empresa, j, novoId);
    if (!comFragmento && token === atual()) return;
    aoTrocar(token);
  };
  j.addEventListener("hashchange", conferir);
  j.addEventListener("popstate", conferir);
  return () => { j.removeEventListener("hashchange", conferir); j.removeEventListener("popstate", conferir); };
}

/** Depois do protocolo: a credencial desta aba não é mais necessária. */
export function esquecerAbertura(empresa: string, j: JanelaDaAba) {
  esquecerTodas(empresa, j);
}

// ---------------------------------------------------------------------------------------------------------------------
// Orçamento com 2 ou 3 opções (186)

type ItensDaOpcao = {
  pacoteComposicao: { inclusos: Array<{ nome: string }>; itensEspecificos: Array<{ nome: string }>; buffet: Array<{ nome: string; escolhasMax: number }> };
  adicionais: Array<{ nome: string }>;
};

const escolhasDoCardapio = (n: number) => (n === 1 ? "1 escolha" : `até ${n} escolhas`);

/** Itens do pacote congelado de uma opção: nome → quantidade de escolhas do cardápio (0 = item comum). */
function itensDoPacote(o: ItensDaOpcao) {
  const c = o.pacoteComposicao;
  return new Map([...[...c.inclusos, ...c.itensEspecificos].map((i) => [i.nome.trim(), 0] as const), ...c.buffet.map((b) => [b.nome.trim(), b.escolhasMax] as const)]);
}

/**
 * O que muda entre as opções, tirado do pacote congelado de cada uma (nada é digitado pelo buffet): `comuns` = em todas; `aMais[i]` = só
 * o que a opção i tem além disso; `linhas` = item por item. A categoria do cardápio é a mesma pelo NOME: com quantidades diferentes ela
 * está em todas, "a mais" só em quem tem mais que a menor, e a comparação mostra a quantidade. Adicional contratado conta como "tem":
 * o mesmo item pago numa opção e incluído no pacote de outra não aparece como falta.
 */
export function compararOpcoes(opcoes: ItensDaOpcao[]) {
  const pacotes = opcoes.map(itensDoPacote);
  const adicionais = opcoes.map((o) => new Set(o.adicionais.map((a) => a.nome.trim())));
  const comQuantidade = (item: string, n: number) => (n ? `${item} (${escolhasDoCardapio(n)})` : item);
  const emTodas = new Map([...(pacotes[0] ?? [])].filter(([item]) => pacotes.every((p) => p.has(item)))
    .map(([item]) => [item, Math.min(...pacotes.map((p) => p.get(item)!))] as const));
  const todos = [...new Set([...pacotes.flatMap((p) => [...p.keys()]), ...adicionais.flatMap((a) => [...a])])];
  return {
    comuns: [...emTodas].map(([item, n]) => comQuantidade(item, n)),
    aMais: pacotes.map((p) => [...p].filter(([item, n]) => !emTodas.has(item) || n > emTodas.get(item)!).map(([item, n]) => comQuantidade(item, n))),
    linhas: todos.map((item) => ({ item, celulas: opcoes.map((_, i) => {
      const n = pacotes[i].get(item);
      return n ? escolhasDoCardapio(n) : n === 0 || adicionais[i].has(item) ? "Sim" : "Não";
    }) })).filter((l) => new Set(l.celulas).size > 1),
  };
}

/** Opção em foco: a que a família marcou, se ainda existe na proposta aberta; senão, a recomendada. */
export function opcaoEmFoco<T extends { versaoId: string; recomendada: boolean }>(opcoes: T[], marcada: string | null): T {
  return opcoes.find((o) => o.versaoId === marcada) ?? opcoes.find((o) => o.recomendada) ?? opcoes[0];
}
