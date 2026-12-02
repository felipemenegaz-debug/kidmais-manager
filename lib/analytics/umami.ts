/**
 * Umami no site de venda (/conheca e /planos). Sem cookies; só entra quando as duas variáveis públicas existem.
 * Sem elas (padrão em staging e production até a decisão da hospedagem), nada é carregado e nenhum atributo vai ao HTML.
 * As UTMs da URL o próprio Umami lê. Os eventos levam só valores de uma lista fechada: nada de nome, e-mail, telefone ou CNPJ.
 * As páginas públicas dos buffets usam outro arquivo.
 */
export type AmbienteUmami = Record<string, string | undefined>;
export type ConfiguracaoUmami = { src: string; websiteId: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Endereço do script (http/https, sem usuário e senha) e website ID (UUID). Qualquer coisa fora disso desliga o Umami. */
export function configuracaoUmamiVenda(env: AmbienteUmami = process.env): ConfiguracaoUmami | null {
    const websiteId = env.NEXT_PUBLIC_UMAMI_VENDA_WEBSITE_ID?.trim() ?? '';
    const endereco = env.NEXT_PUBLIC_UMAMI_SCRIPT_URL?.trim() ?? '';
    if (!UUID.test(websiteId) || !endereco) return null;
    try {
        const url = new URL(endereco);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
        return { src: url.href, websiteId: websiteId.toLowerCase() };
    } catch { return null; }
}

export const LOCAIS = ['topo', 'plano-essencial', 'plano-profissional', 'plano-premium', 'final', 'fundador', 'flutuante', 'barra-celular', 'contato', 'navegacao', 'calculadora'] as const;
export type LocalEvento = (typeof LOCAIS)[number];

/** Nome do evento → propriedades aceitas e valores possíveis de cada uma. */
const EVENTOS = {
    /** Clique em "Agendar demonstração" (abre o WhatsApp ou o e-mail; o envio acontece fora do site). */
    'demonstracao-abrir': { local: LOCAIS, canal: ['whatsapp', 'email'], plano: ['essencial', 'profissional', 'premium'] },
    /** Clique em "Começar teste grátis" / "Testar o <plano>" (só com o cadastro aberto). */
    'cadastro-abrir': { local: LOCAIS, plano: ['essencial', 'profissional', 'premium'] },
    /** Plano escolhido na calculadora de preço. */
    'plano-escolher': { local: LOCAIS, plano: ['essencial', 'profissional', 'premium'] },
    /** Troca de ciclo (mensal/anual) na tabela de preços. */
    'preco-ciclo': { ciclo: ['mensal', 'anual'] },
    /** Clique num link de WhatsApp comercial ("Falar com a equipe", "Quero ser fundador", botão flutuante). */
    'whatsapp-clique': { local: LOCAIS, assunto: ['equipe', 'fundador'] },
    /** Mesmo clique, quando o canal é o e-mail de atendimento. */
    'email-clique': { local: LOCAIS, assunto: ['equipe', 'fundador'] },
} as const satisfies Record<string, Record<string, readonly string[]>>;

export type EventoVenda = keyof typeof EVENTOS;
export const NOMES_EVENTOS = Object.keys(EVENTOS) as EventoVenda[];
export type DadosEvento<E extends EventoVenda> = { [P in keyof (typeof EVENTOS)[E]]?: (typeof EVENTOS)[E][P] extends readonly (infer V)[] ? V : never };

/** Mantém só as propriedades e valores da lista do evento; o resto é descartado em silêncio. */
export function dadosPermitidos<E extends EventoVenda>(evento: E, dados: DadosEvento<E> = {} as DadosEvento<E>): Record<string, string> {
    const permitidas = EVENTOS[evento] as Record<string, readonly string[]> | undefined;
    if (!permitidas) return {};
    const saida: Record<string, string> = {};
    for (const [chave, valor] of Object.entries(dados as Record<string, unknown>)) {
        if (typeof valor === 'string' && permitidas[chave]?.includes(valor)) saida[chave] = valor;
    }
    return saida;
}

/**
 * Atributos que o script do Umami lê no clique (data-umami-event e data-umami-event-<prop>). Funciona em componente
 * de servidor. Sem configuração, devolve {} e o HTML sai igual ao de antes.
 */
export function atributosEvento<E extends EventoVenda>(evento: E, dados?: DadosEvento<E>, config: ConfiguracaoUmami | null = configuracaoUmamiVenda()): Record<string, string> {
    if (!config || !(evento in EVENTOS)) return {};
    const atributos: Record<string, string> = { 'data-umami-event': evento };
    for (const [chave, valor] of Object.entries(dadosPermitidos(evento, dados))) atributos[`data-umami-event-${chave}`] = valor;
    return atributos;
}

type Rastreador = { track: (evento: string, dados?: Record<string, string>) => unknown };

/** Registro pelo código (componentes de cliente). Sem o script carregado, não faz nada; nunca lança erro. */
export function registrarEvento<E extends EventoVenda>(evento: E, dados?: DadosEvento<E>, janela: { umami?: Rastreador } | undefined = typeof window === 'undefined' ? undefined : window as unknown as { umami?: Rastreador }): boolean {
    const umami = janela?.umami;
    if (!umami || typeof umami.track !== 'function' || !(evento in EVENTOS)) return false;
    try { umami.track(evento, dadosPermitidos(evento, dados)); return true; } catch { return false; }
}
