export const PACOTES_CONTRATAVEIS_V1 = [
  { id: "pocket", codigo: "POCKET" },
  { id: "mini", codigo: "MINI_FESTA" },
  { id: "compacta", codigo: "COMPACTA" },
  { id: "essencial", codigo: "ESSENCIAL" },
  { id: "completa", codigo: "COMPLETA" },
  { id: "premium", codigo: "PREMIUM" },
  { id: "pizza_party_scienza", codigo: "PIZZA_PARTY" },
] as const;

// Regra comercial vigente para novas consultas/edições; não regrava snapshots históricos.
export const LIMITES_PIZZA_PARTY = Object.freeze({ minimo: 20, maximo: 100 });
export function limitesPizzaParty(persistido?: { minimo: number | null; maximo: number | null } | null) {
  return { minimo: persistido?.minimo ?? LIMITES_PIZZA_PARTY.minimo, maximo: persistido?.maximo ?? LIMITES_PIZZA_PARTY.maximo };
}

export function erroConvidadosPizzaParty(pacote: string, quantidade: number, persistido?: { minimo: number | null; maximo: number | null } | null) {
  if (!['PIZZA_PARTY', 'pizza_party_scienza'].includes(pacote)) return null;
  const limites = limitesPizzaParty(persistido);
  return !Number.isInteger(quantidade) || quantidade < limites.minimo || quantidade > limites.maximo
    ? `Pizza Party atende de ${limites.minimo} a ${limites.maximo} convidados. Informe uma quantidade inteira nesse intervalo.`
    : null;
}

const ids = new Set<string>(PACOTES_CONTRATAVEIS_V1.map((pacote) => pacote.id));
const codigos = new Set<string>(PACOTES_CONTRATAVEIS_V1.map((pacote) => pacote.codigo));

export function pacoteIdContratavelV1(id: string) {
  return ids.has(id.trim().toLowerCase());
}

export function pacoteCodigoContratavelV1(codigo: string) {
  return codigos.has(codigo.trim().toUpperCase());
}

/** Formato do código técnico do pacote (o mesmo da API de Pacotes): POCKET, P_9F…; nunca coincide com um id V1 (minúsculo). */
export const CODIGO_PACOTE_LIVRE = /^[A-Z][A-Z0-9_]{1,49}$/;

/**
 * Id do pacote vindo da tela → código no banco.
 * - Endereço atual da Kidmais (`porCodigo` falso, dona da agenda pública): só os sete ids V1, como antes.
 * - Endereço da empresa (/b/<código>) e agenda das demais empresas: id V1 (compatibilidade) ou o próprio código do
 *   pacote da empresa (P_…, POCKET importado). Formato só; a existência na empresa é provada pela busca por código.
 */
export function codigoDoPacoteDaTela(id: string, porCodigo: boolean): string | null {
  const v1 = PACOTES_CONTRATAVEIS_V1.find((pacote) => pacote.id === id);
  if (v1) return v1.codigo;
  return porCodigo && CODIGO_PACOTE_LIVRE.test(id) ? id : null;
}

/**
 * Pacote extra da dona (F1, 09/12/2026): pacote próprio da Kidmais criado em "Novo pacote" (P_…), fora dos sete V1. Só a
 * forma; a existência na empresa é provada pela busca por código no tenant. Um código V1 (POCKET…) nunca é extra: na dona
 * esses pacotes seguem pelo id V1 e pelas regras da Kidmais, e o código maiúsculo não pode servir de atalho para fugir delas.
 */
export function pacoteExtraDaDona(id: string): boolean {
  return CODIGO_PACOTE_LIVRE.test(id) && !codigos.has(id);
}

/**
 * Id do pacote vindo de uma tela do PAINEL (agenda, fechamento administrativo, proposta) → código no banco.
 * - Dona da agenda pública: os sete ids V1, como antes, e os pacotes extras dela pelo próprio código (P_…).
 * - Demais empresas: igual a `codigoDoPacoteDaTela(id, true)`.
 * O endereço público usa `codigoDoPacoteDoEndereco` (F2, 09/12/2026: a dona também vende os extras ao cliente).
 */
export function codigoDoPacoteDoPainel(id: string, dona: boolean): string | null {
  if (!dona) return codigoDoPacoteDaTela(id, true);
  return codigoDoPacoteDaTela(id, false) ?? (pacoteExtraDaDona(id) ? id : null);
}

/** Pacote que segue as regras fixas da Kidmais (limites, Pizza Party sob consulta): só os ids V1 na dona. */
export function pacoteComRegrasKidmais(id: string, dona: boolean): boolean {
  return dona && ids.has(id);
}

/**
 * Id do pacote vindo de uma tela PÚBLICA (cotação, fechamento, adicionais, catálogo) → código no banco (F2, 09/12/2026).
 * - Endereço da empresa (/b/<código>, `porCodigo`): igual a `codigoDoPacoteDaTela(id, true)`.
 * - Endereço atual (dona da agenda pública): os sete ids V1, como antes, e os pacotes extras dela pelo próprio código
 *   (P_…), a mesma regra do painel. Código V1 cru (POCKET) continua recusado: os sete seguem pelo id V1 e pelas regras da
 *   Kidmais. A existência na empresa é provada pela busca por código no tenant (P_ de outra empresa = não encontrado).
 */
export function codigoDoPacoteDoEndereco(id: string, porCodigo: boolean): string | null {
  return porCodigo ? codigoDoPacoteDaTela(id, true) : codigoDoPacoteDoPainel(id, true);
}

/**
 * Código de pacote do banco que o endereço atual oferece (F2): um dos sete códigos V1 ou um extra da dona. Filtra a oferta
 * pública da dona sem deixar de fora nem duplicar os sete.
 */
export function codigoDaOfertaDaDona(codigo: string): boolean {
  return codigos.has(codigo) || pacoteExtraDaDona(codigo);
}
