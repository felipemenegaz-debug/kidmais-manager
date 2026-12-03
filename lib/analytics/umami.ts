/**
 * Umami no site de venda (/conheca e /planos). Sem cookies. Só entra quando as duas variáveis públicas existem;
 * sem elas (padrão em staging e production até a decisão da hospedagem), nada é carregado e nenhum atributo vai ao HTML.
 * Toda carga passa pelo `data-before-send` (antesDeEnviarVenda), última barreira antes da rede:
 *   - url vira só a rota (/conheca ou /planos) mais as UTMs com valor seguro; qualquer outro parâmetro sai;
 *   - título vira a rota; hostname e referrer externo passam por listas de hosts; referrer local só leva rotas de venda;
 *   - id e salt do visitante saem; nome de evento fora da lista derruba o envio; dados passam pela lista do evento.
 * Os eventos levam só valores de uma lista fechada: nada de nome, e-mail, telefone ou CNPJ.
 * As páginas públicas dos buffets usam outro arquivo (umami-publico.ts), com outra função de before-send.
 */
export type AmbienteUmami = Record<string, string | undefined>;
/** `campanhas`: valores de utm_campaign autorizados (UMAMI_VENDA_CAMPANHAS, separados por vírgula); os demais não saem. */
export type ConfiguracaoUmami = { src: string; websiteId: string; campanhas: string[] };

/** Chave do localStorage lida pelo script oficial do Umami para desativar a contagem. */
export const CHAVE_UMAMI_DESLIGADO = 'umami.disabled';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CAMPANHA = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const proprio = (objeto: object, chave: unknown): boolean => typeof chave === 'string' && Object.prototype.hasOwnProperty.call(objeto, chave);

/** Lista de campanhas autorizadas: minúsculas, letras, números, hífen e sublinhado; o que não cabe é ignorado. */
export function campanhasAutorizadas(valor: string | undefined): string[] {
    const lista = (valor ?? '').split(',').map(v => v.trim().toLowerCase()).filter(v => CAMPANHA.test(v));
    return [...new Set(lista)].slice(0, 100);
}

/** Endereço do script (http/https, sem usuário e senha) e website ID (UUID). Qualquer coisa fora disso desliga o Umami. */
export function configuracaoUmamiVenda(env: AmbienteUmami = process.env): ConfiguracaoUmami | null {
    const websiteId = env.NEXT_PUBLIC_UMAMI_VENDA_WEBSITE_ID?.trim() ?? '';
    const endereco = env.NEXT_PUBLIC_UMAMI_SCRIPT_URL?.trim() ?? '';
    if (!UUID.test(websiteId) || !endereco) return null;
    try {
        const url = new URL(endereco);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
        return { src: url.href, websiteId: websiteId.toLowerCase(), campanhas: campanhasAutorizadas(env.UMAMI_VENDA_CAMPANHAS) };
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

export function eventoConhecido(nome: unknown): nome is EventoVenda {
    return proprio(EVENTOS, nome);
}

/** Mantém só as propriedades e valores da lista do evento; o resto é descartado em silêncio. */
export function dadosPermitidos<E extends EventoVenda>(evento: E, dados: DadosEvento<E> = {} as DadosEvento<E>): Record<string, string> {
    if (!eventoConhecido(evento) || !dados || typeof dados !== 'object') return {};
    const permitidas = EVENTOS[evento] as Record<string, readonly string[]>;
    const saida: Record<string, string> = {};
    for (const [chave, valor] of Object.entries(dados as Record<string, unknown>)) {
        if (typeof valor === 'string' && proprio(permitidas, chave) && permitidas[chave].includes(valor)) saida[chave] = valor;
    }
    return saida;
}

/**
 * Atributos que o script do Umami lê no clique (data-umami-event e data-umami-event-<prop>). Funciona em componente
 * de servidor. Sem configuração, devolve {} e o HTML sai igual ao de antes.
 */
export function atributosEvento<E extends EventoVenda>(evento: E, dados?: DadosEvento<E>, config: ConfiguracaoUmami | null = configuracaoUmamiVenda()): Record<string, string> {
    if (!config || !eventoConhecido(evento)) return {};
    const atributos: Record<string, string> = { 'data-umami-event': evento };
    for (const [chave, valor] of Object.entries(dadosPermitidos(evento, dados))) atributos[`data-umami-event-${chave}`] = valor;
    return atributos;
}

/* ---------- Barreira antes da rede (data-before-send) ---------- */

export const ROTAS_VENDA = ['/conheca', '/planos'] as const;
/**
 * UTMs: só valores autorizados de antemão. utm_source e utm_medium por listas fixas; utm_campaign pela lista do servidor
 * (UMAMI_VENDA_CAMPANHAS); utm_term e utm_content nunca saem (texto livre).
 */
export const FONTES_UTM = ['google', 'instagram', 'facebook', 'meta', 'whatsapp', 'email', 'youtube', 'tiktok', 'linkedin', 'bing', 'kidmais', 'indicacao', 'site'] as const;
export const MEIOS_UTM = ['cpc', 'pago', 'social', 'organico', 'organic', 'email', 'whatsapp', 'referral', 'indicacao', 'display', 'video', 'bio', 'stories', 'qr'] as const;

function rotaVenda(caminho: string): string | null {
    const limpo = caminho.replace(/\/+$/, '').toLowerCase() || '/';
    return (ROTAS_VENDA as readonly string[]).includes(limpo) ? limpo : null;
}

/** URL para o Umami: só a rota do site de venda e as UTMs autorizadas. Fora das rotas de venda: null (não envia). */
export function urlLimpaVenda(entrada: unknown, campanhas: readonly string[] = []): string | null {
    if (typeof entrada !== 'string' || !entrada.trim()) return null;
    let url: URL;
    try { url = new URL(entrada.trim(), 'http://rota.invalid'); } catch { return null; }
    const rota = rotaVenda(url.pathname);
    if (!rota) return null;
    const permitidos: Record<string, readonly string[]> = { utm_source: FONTES_UTM, utm_medium: MEIOS_UTM, utm_campaign: campanhas };
    const utms = new URLSearchParams();
    for (const [chave, lista] of Object.entries(permitidos)) {
        const valor = url.searchParams.get(chave)?.trim().toLowerCase();
        if (valor && lista.includes(valor)) utms.set(chave, valor);
    }
    const busca = utms.toString();
    return busca ? `${rota}?${busca}` : rota;
}

/**
 * Origens externas que podem aparecer no referrer (buscadores e redes). Qualquer outra vira vazio: o próprio domínio
 * pode carregar nome de pessoa (ex.: maria-silva.exemplo.test).
 */
export const ORIGENS_REFERRER = [
    'google.com', 'google.com.br', 'bing.com', 'duckduckgo.com', 'search.yahoo.com', 'br.search.yahoo.com', 'yandex.com', 'ecosia.org',
    'instagram.com', 'l.instagram.com', 'facebook.com', 'm.facebook.com', 'l.facebook.com', 'lm.facebook.com',
    'youtube.com', 'm.youtube.com', 'tiktok.com', 'linkedin.com', 'lnkd.in', 't.co', 'x.com', 'web.whatsapp.com',
    'chatgpt.com', 'kidmaisfestas.com',
] as const;

export function referrerLimpoVenda(entrada: unknown): string {
    if (typeof entrada !== 'string' || !entrada.trim()) return '';
    const valor = entrada.trim();
    if (valor.startsWith('/') && !valor.startsWith('//')) {
        try { return rotaVenda(new URL(valor, 'http://rota.invalid').pathname) ?? ''; } catch { return ''; }
    }
    try {
        const url = new URL(valor);
        if (!['http:', 'https:'].includes(url.protocol) || url.port) return '';
        const host = url.hostname.replace(/^www\./, '');
        return (ORIGENS_REFERRER as readonly string[]).includes(host) ? `https://${url.hostname.toLowerCase()}` : '';
    } catch { return ''; }
}

const HOSTS_VENDA = new Set([
    'manager.kidmaisfestas.com',
    'iafest.demerzellabs.com.br',
    'staging-iafest.demerzellabs.com.br',
    'kidmais-manager-staging.onrender.com',
    'kidmais-manager-production.onrender.com',
]);
const IDIOMAS_VENDA = new Set(['pt', 'pt-BR']);
const DIMENSOES_TELA = /^[1-9][0-9]{0,4}x[1-9][0-9]{0,4}$/;

/** `data-before-send` do tracker: só `event` passa (page view é um `event` sem nome), refeito com url, título e referrer limpos. */
export function antesDeEnviarVenda(tipo: unknown, carga: unknown, config: ConfiguracaoUmami): Record<string, unknown> | null {
    if (tipo !== 'event' || !carga || typeof carga !== 'object') return null;
    const entrada = carga as Record<string, unknown>;
    if (typeof entrada.website !== 'string') return null;
    const saida: Record<string, unknown> = { website: config.websiteId };
    if (typeof entrada.screen === 'string' && DIMENSOES_TELA.test(entrada.screen)) saida.screen = entrada.screen;
    if (typeof entrada.language === 'string' && IDIOMAS_VENDA.has(entrada.language)) saida.language = entrada.language;
    if (typeof entrada.hostname === 'string' && HOSTS_VENDA.has(entrada.hostname)) saida.hostname = entrada.hostname;
    const url = urlLimpaVenda(entrada.url, config.campanhas);
    if (!url) return null;
    saida.url = url;
    saida.title = url.split('?')[0];
    saida.referrer = referrerLimpoVenda(entrada.referrer);
    if (entrada.name !== undefined) {
        if (!eventoConhecido(entrada.name)) return null;
        saida.name = entrada.name;
        const dados = dadosPermitidos(entrada.name, entrada.data as never);
        if (Object.keys(dados).length) saida.data = dados;
    }
    return saida;
}

/** Nome da função global que o script lê em data-before-send (diferente do das páginas públicas). */
export const NOME_ANTES_DE_ENVIAR = 'iafestUmamiVendaAntesDeEnviar';

type Rastreador = { track: (evento: string, dados?: Record<string, string>) => unknown };
export type JanelaVenda = { umami?: Rastreador; [NOME_ANTES_DE_ENVIAR]?: unknown };
/** Barreiras instaladas por este módulo: privado, nenhum outro script consegue se passar por uma delas. */
const BARREIRAS = new WeakSet<object>();

const janelaAtual = (): JanelaVenda | undefined => typeof window === 'undefined' ? undefined : window as unknown as JanelaVenda;

/** Instala a barreira na janela, com as campanhas autorizadas. Só o componente UmamiVenda chama, e só com a configuração válida. */
export function instalarAntesDeEnviar(config: ConfiguracaoUmami, janela: JanelaVenda | undefined = janelaAtual()): void {
    if (!janela) return;
    const configuracao = { ...config, campanhas: [...config.campanhas] };
    const barreira = (tipo: unknown, carga: unknown) => antesDeEnviarVenda(tipo, carga, configuracao);
    BARREIRAS.add(barreira);
    janela[NOME_ANTES_DE_ENVIAR] = barreira;
}

const barreiraInstalada = (janela: JanelaVenda) => {
    const barreira = janela[NOME_ANTES_DE_ENVIAR];
    return typeof barreira === 'function' && BARREIRAS.has(barreira);
};

/**
 * Registro pelo código (componentes de cliente). Só envia se o site de venda instalou a barreira (configuração válida)
 * e o script carregou. Nunca lança erro, nem por getter, nem por Promise rejeitada.
 */
export function registrarEvento<E extends EventoVenda>(evento: E, dados?: DadosEvento<E>, janela: JanelaVenda | undefined = janelaAtual()): boolean {
    try {
        if (!janela || !barreiraInstalada(janela) || !eventoConhecido(evento)) return false;
        const umami = janela.umami;
        if (!umami || typeof umami.track !== 'function') return false;
        const retorno = umami.track(evento, dadosPermitidos(evento, dados)) as { then?: unknown } | undefined;
        if (retorno && typeof retorno.then === 'function') (retorno as Promise<unknown>).then(undefined, () => undefined);
        return true;
    } catch { return false; }
}
