export type ItemNavegacao = {
    href: string;
    rotulo: string;
    grupo: 'Principal' | 'Operação' | 'Marketing' | 'Satisfação' | 'Financeiro' | 'Configurações';
    /** Número ao lado do item (ex.: retornos abertos); ausente ou 0 = sem número. */
    contador?: number;
    /** Palavra lida junto do número pelo leitor de tela (padrão "abertos"). */
    rotuloContador?: string;
};

const PRINCIPAL: ItemNavegacao[] = [
    { href: '/admin/dashboard', rotulo: 'Dashboard', grupo: 'Principal' },
];

const OPERACAO: ItemNavegacao[] = [
    { href: '/clientes', rotulo: 'Clientes', grupo: 'Operação' },
    { href: '/admin/oportunidades', rotulo: 'Oportunidades', grupo: 'Operação' },
    { href: '/admin/contratos', rotulo: 'Contratos', grupo: 'Operação' },
    { href: '/admin/festas', rotulo: 'Festas', grupo: 'Operação' },
    { href: '/admin/convites', rotulo: 'Convites', grupo: 'Operação' },
    { href: '/admin/disponibilidade', rotulo: 'Agenda', grupo: 'Operação' },
    { href: '/admin/atendimento', rotulo: 'Atendimento WhatsApp', grupo: 'Operação' },
];
/**
 * Fechamento negociado por link (etapa 3): Equipe e Gestão. Só aparece com a chave FECHAMENTO_NEGOCIADO_ENABLED ligada,
 * que o servidor devolve como um booleano (`recursos.fechamentoNegociado`); ausente = oculto. A barreira está nas APIs.
 */
export const FECHAMENTOS_NEGOCIADOS: ItemNavegacao = { href: '/admin/fechamentos/negociados', rotulo: 'Fechamentos negociados', grupo: 'Operação' };
/**
 * Equipes (M02-F1b): próximas festas e a equipe de cada uma, logo abaixo de Festas. Só aparece com a chave EQUIPE_ENABLED
 * ligada (`recursos.equipe`); ausente = oculto. A barreira está na página e na API (FESTA_CONSULTAR).
 */
export const EQUIPES: ItemNavegacao = { href: '/admin/equipes', rotulo: 'Equipes', grupo: 'Operação' };
/**
 * Lembretes (fatia 1a): lista de 30 dias, sem envio, abaixo do Atendimento WhatsApp. Só aparece com LEMBRETES_ENABLED ligada
 * (`recursos.lembretes`); ausente = oculto. A barreira está na página e na API (leitura financeira).
 */
export const LEMBRETES: ItemNavegacao = { href: '/admin/lembretes', rotulo: 'Lembretes', grupo: 'Operação' };
/**
 * Visitas ao buffet (189, fatia 2): pedidos, próximas e horários, abaixo da Agenda. Só aparece quando o servidor devolve o número
 * de visitas que pedem resposta (`recursos.visitas`): chave VISITAS_ENABLED ligada, 189 aplicada e acesso ao Marketing.
 */
export const VISITAS_BUFFET: ItemNavegacao = { href: '/admin/visitas', rotulo: 'Visitas ao buffet', grupo: 'Operação', rotuloContador: 'para responder' };

/**
 * Marketing (goal local 14/10/2026): aparece com o recurso MARKETING no plano e alguma capacidade de Marketing na
 * empresa (Gestão tem todas). A barreira está nas APIs (lib/marketing/http.ts); o menu só acompanha.
 */
export const VISITAS_MARKETING = { href: '/admin/marketing/visitas', rotulo: 'Site e visitas', grupo: 'Marketing' } as const;
const MARKETING: ItemNavegacao[] = [
    { href: '/admin/marketing', rotulo: 'Resultados', grupo: 'Marketing' },
    { href: '/admin/marketing/campanhas', rotulo: 'Campanhas', grupo: 'Marketing' },
    { href: '/admin/marketing/canais', rotulo: 'Canais de aquisição', grupo: 'Marketing' },
    { href: '/admin/marketing/origens', rotulo: 'Pedidos e contatos', grupo: 'Marketing' },
    { href: '/admin/marketing/site', rotulo: 'Site do buffet', grupo: 'Marketing' },
    VISITAS_MARKETING,
    { href: '/admin/marketing/automacoes', rotulo: 'Acompanhamento', grupo: 'Marketing' },
];

/**
 * Satisfação (PS-4): cada item pela própria permissão devolvida pelo servidor (`recursos.satisfacao`): Resultados por VER,
 * Retornos por TRATAR, com o número de retornos abertos do escopo TRATAR. Ausente ou null = grupo oculto (falha fechada,
 * diferente do Marketing). A barreira está nas APIs; o menu só acompanha.
 */
function itensSatisfacao(s: MenuSatisfacaoNavegacao | null | undefined): ItemNavegacao[] {
    if (!s) return [];
    return [
        ...(s.ver ? [{ href: '/admin/satisfacao', rotulo: 'Resultados', grupo: 'Satisfação' as const }] : []),
        ...(s.tratar ? [{ href: '/admin/satisfacao/retornos', rotulo: 'Retornos', grupo: 'Satisfação' as const, contador: s.retornosAbertos }] : []),
    ];
}

const FINANCEIRO: ItemNavegacao[] = [
    { href: '/admin/financeiro', rotulo: 'Visão geral', grupo: 'Financeiro' },
    { href: '/admin/financeiro/contas-receber', rotulo: 'Contas a receber', grupo: 'Financeiro' },
    { href: '/admin/financeiro/contas-pagar', rotulo: 'Contas a pagar', grupo: 'Financeiro' },
    { href: '/admin/financeiro/fluxo-caixa', rotulo: 'Fluxo de caixa', grupo: 'Financeiro' },
    { href: '/admin/financeiro/relatorios', rotulo: 'Relatórios', grupo: 'Financeiro' },
];
const DEVOLUCOES_PRE_RESERVA: ItemNavegacao = {
    href: '/admin/financeiro/devolucoes-pre-reserva', rotulo: 'Devoluções de pré-reserva', grupo: 'Financeiro',
};

/**
 * O grupo já se chama Configurações; a rota /admin/configuracoes continua existindo, sem item redundante.
 * Cada item segue a MESMA autoridade que o servidor exige na API correspondente (D7):
 *   - `empresa`: Gestão NA EMPRESA selecionada (memberships.papel; exigirGestaoNoTenant / perfil por membership);
 *   - `plataforma`: recurso da instalação inteira (temAutoridadeDePlataforma, F1) — nunca o papel de empresa.
 */
const CONFIGURACAO: Array<ItemNavegacao & { autoridade: 'empresa' | 'plataforma' }> = [
    // 23/11/2026 (pedido de Felipe): Perfil da empresa abre o grupo, e a Pré-reserva saiu do menu para dentro da Agenda,
    // porque a pré-reserva bloqueia a agenda. A rota antiga leva à seção da Agenda (app/admin/configuracoes/pre-reserva).
    { href: '/admin/configuracoes/perfil-empresa', rotulo: 'Perfil da empresa', grupo: 'Configurações', autoridade: 'empresa' },
    { href: '/admin/configuracoes/origens', rotulo: 'Opções de origem', grupo: 'Configurações', autoridade: 'empresa' },
    // 093: a agenda da unidade e, desde 23/11/2026, a pré-reserva da empresa. O assistente da primeira entrada é de
    // qualquer usuário; a tela, de Gestão (as duas APIs exigem Gestão).
    { href: '/admin/configuracoes/agenda', rotulo: 'Agenda', grupo: 'Configurações', autoridade: 'empresa' },
    // 102: apresentação dos salões ao cliente (fotos, itens, declaração). Ler: membership; gravar: Gestão (sem exceção).
    { href: '/admin/configuracoes/saloes', rotulo: 'Salões', grupo: 'Configurações', autoridade: 'empresa' },
    { href: '/admin/configuracoes/pacotes', rotulo: 'Pacotes', grupo: 'Configurações', autoridade: 'empresa' },
    { href: '/admin/configuracoes/catalogo', rotulo: 'Itens do Buffet', grupo: 'Configurações', autoridade: 'empresa' },
    // Documentos (antes "Importar documentos", 23/10/2026; área do contrato do buffet, pedido de Felipe de 07/12/2026): no menu
    // de Configurações, como os demais itens da empresa, só para Gestão. É só visibilidade do atalho: quem decide são as
    // APIs de cada documento — enviar e ler o PDF pede sessão admin no Tenant Context; revisar e publicar a tabela ou
    // aprovar o modelo de contrato já exige Gestão; o contrato de festa segue a regra da importação de contratos.
    { href: '/admin/configuracoes/documentos', rotulo: 'Documentos', grupo: 'Configurações', autoridade: 'empresa' },
    { href: '/admin/configuracoes/acessos', rotulo: 'Usuários e acessos', grupo: 'Configurações', autoridade: 'empresa' },
    // D1 (16/11/2026): descontos do Pix e nome do cartão da empresa; a API exige Gestão (exigirGestaoNoTenant).
    { href: '/admin/configuracoes/descontos', rotulo: 'Descontos e formas de pagamento', grupo: 'Configurações', autoridade: 'empresa' },
    // 083: o WhatsApp é da EMPRESA (cada uma conecta o próprio número): Gestão na empresa selecionada.
    // 04/12/2026 (pedido de Felipe): um botão só, Meta, com o WhatsApp Business e as conversões dos anúncios na mesma
    // página. O endereço /admin/configuracoes/whatsapp continua funcionando (é o registrado na Meta), fora do menu.
    { href: '/admin/configuracoes/meta', rotulo: 'Meta', grupo: 'Configurações', autoridade: 'empresa' },
    // 095: compra e devolução de créditos são da Gestão da empresa (lib/creditos/compra.ts exigirGestao).
    { href: '/admin/configuracoes/creditos', rotulo: 'IA e créditos', grupo: 'Configurações', autoridade: 'empresa' },
];

/** `financeiroCompleto: false` = plano sem contas a pagar (Essencial). Ausente = incluído (teste, legado, isenta). */
/** `marketing: false` = plano sem Marketing ou pessoa sem capacidade nesta empresa. Ausente = mostrado (compatibilidade). */
export type MenuSatisfacaoNavegacao = { ver: boolean; tratar: boolean; retornosAbertos: number };
/** `satisfacao`: permissões do menu Satisfação devolvidas pelo servidor; ausente ou null = grupo oculto. */
export type PermissoesNavegacao = { gestaoEmpresa: boolean; plataforma: boolean; financeiroCompleto?: boolean; marketing?: boolean; marketingVisitas?: boolean; pedidosNovos?:number; atendimentoAguardando?: number; satisfacao?: MenuSatisfacaoNavegacao | null; fechamentoNegociado?: boolean; equipe?: boolean; lembretes?: boolean; /** Visitas que pedem resposta; ausente ou null = item oculto. */ visitas?: number | null };

/** Telas do financeiro completo; a mesma matriz de lib/assinatura/recursos-plano.ts recusa as APIs no servidor. */
export const ROTAS_FINANCEIRO_COMPLETO = ['/admin/financeiro/contas-pagar', '/admin/financeiro/fluxo-caixa', '/admin/financeiro/relatorios'] as const;

/** `true`/`false` mantém o comportamento antigo (as duas autoridades juntas); o shell passa as duas separadas. */
export function itensNavegacao(permissoes: boolean | PermissoesNavegacao): ItemNavegacao[] {
    const p: PermissoesNavegacao = typeof permissoes === 'boolean' ? { gestaoEmpresa: permissoes, plataforma: permissoes } : permissoes;
    const financeiro = p.financeiroCompleto === false
        ? FINANCEIRO.filter((item) => !(ROTAS_FINANCEIRO_COMPLETO as readonly string[]).includes(item.href))
        : FINANCEIRO;
    // Fatia 8: selo "aguardando" no Atendimento WhatsApp (conversas esperando a equipe; 0 = sem número).
    const operacao = OPERACAO.filter(item=>item.href!=='/admin/oportunidades'||p.marketing!==false)
        .map(item => item.href === '/admin/atendimento' ? { ...item, contador: p.atendimentoAguardando ?? 0, rotuloContador: 'aguardando' } : item)
        .flatMap(item => item.href === '/admin/disponibilidade' && typeof p.visitas === 'number' ? [item, { ...VISITAS_BUFFET, contador: p.visitas }] : [item])
        .flatMap(item => item.href === '/admin/disponibilidade' && p.fechamentoNegociado === true ? [item, FECHAMENTOS_NEGOCIADOS] : [item])
        .flatMap(item => item.href === '/admin/festas' && p.equipe === true ? [item, EQUIPES] : [item])
        .flatMap(item => item.href === '/admin/atendimento' && p.lembretes === true ? [item, LEMBRETES] : [item]);
    const marketing = p.marketing === false ? [] : MARKETING
        .filter((item) => item !== VISITAS_MARKETING || p.marketingVisitas === true)
        .map((item) => item.href === '/admin/marketing/origens' ? { ...item, contador: p.pedidosNovos ?? 0 } : item);
    const base = [...PRINCIPAL, ...operacao, ...marketing, ...itensSatisfacao(p.satisfacao), ...financeiro];
    if (p.gestaoEmpresa) base.push(DEVOLUCOES_PRE_RESERVA);
    const config = CONFIGURACAO
        .filter((item) => (item.autoridade === 'empresa' ? p.gestaoEmpresa : p.plataforma))
        .map(({ autoridade: _autoridade, ...item }) => { void _autoridade; return item; });
    return [...base, ...config];
}

/**
 * Cartões do hub de Configurações (/admin/configuracoes): a MESMA autoridade do menu e da API. Rota sem autoridade
 * registrada continua visível; sem as permissões do shell (fora dele), o hub mostra tudo como antes.
 */
export function configuracaoVisivel(href: string, permissoes: PermissoesNavegacao | null) {
    const autoridade = autoridadeDaConfiguracao(href);
    if (!autoridade || !permissoes) return true;
    return autoridade === 'empresa' ? permissoes.gestaoEmpresa : permissoes.plataforma;
}

/** Configurações abertas só pelo hub, sem item no menu. Porta da festa: ler é da Equipe também; salvar exige Gestão (lib/porta/service.ts). */
const FORA_DO_MENU: Readonly<Record<string, 'empresa' | 'plataforma'>> = { '/admin/configuracoes/porta': 'empresa' };

/** Rotas de configuração e a autoridade que o servidor exige (usado no teste que amarra menu e API). */
export function autoridadeDaConfiguracao(href: string) {
    return CONFIGURACAO.find((item) => item.href === href)?.autoridade ?? FORA_DO_MENU[href] ?? null;
}

export function itemAtivo(caminho: string, href: string, itens: Array<{ href: string }>) {
    const candidatos = itens.filter((item) => caminho === item.href || caminho.startsWith(`${item.href}/`));
    if (candidatos.length === 0)
        return false;
    const melhor = candidatos.reduce((atual, item) => item.href.length > atual.href.length ? item : atual);
    return melhor.href === href;
}
