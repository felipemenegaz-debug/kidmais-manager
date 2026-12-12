import { condicoesComerciais, planosComerciais, valorComercial, type PlanoComercialId } from '../assinatura/planos-comerciais.ts';
import { dias } from '../assinatura/texto.ts';
import { PRIMEIRA_UNIDADE_EXTRA_PREMIUM, UNIDADES_INCLUIDAS_PREMIUM } from '../assinatura/limites-unidades-planos.ts';
/**
 * Fonte única da vitrine (/conheca e /planos). Regra de 15/11/2026 (Felipe): não existe selo "Em breve".
 * A oferta exige evidência de produção. A prévia do suporte em validação é identificada separadamente.
 * "Recurso disponível" (este catálogo) é separado de "incluído no plano" (itens de cada plano).
 * Topo, painéis, abas, fluxo, planos e dúvidas leem daqui. Na dúvida, o recurso fica oculto e vai para a lista de Felipe.
 * `termos`: palavras que denunciam a promessa no texto da página. Todo recurso tem termos: o teste de lançamento oculta cada um
 * por vez e falha se algum termo continuar na página (topo, demos, painéis, planos, dúvidas e metadata).
 */
export type StatusRecurso = 'disponivel' | 'oculto' | 'em_validacao';
type Recurso = { nome: string; status: StatusRecurso; evidencia: string; termos: readonly string[] };

export const recursos = {
    agenda: { nome: 'Agenda e datas livres', status: 'disponivel', termos: ['agenda', 'data livre', 'datas livres'], evidencia: 'Núcleo do sistema em production desde a V1; production 8e18941e (PR #414, 15/11/2026).' },
    clientes: { nome: 'Clientes e aniversariantes', status: 'disponivel', termos: ['aniversariantes', 'histórico de cada cliente'], evidencia: 'Núcleo do sistema em production desde a V1; production 8e18941e (15/11/2026).' },
    festas: { nome: 'Festas e pacotes', status: 'disponivel', termos: ['pacote'], evidencia: 'Núcleo do sistema em production; pacotes P_ LIVE em production (nota "Disponibilidade pacotes 20261022").' },
    contratos: { nome: 'Contrato com o modelo do buffet', status: 'disponivel', termos: ['contrato'], evidencia: 'Contratos LIVE em production; tela simplificada fases 1+2 LIVE em production (23/10/2026).' },
    assinatura_codigo: { nome: 'Assinatura do contrato por código', status: 'disponivel', termos: ['por código', 'assinatura do contrato', 'assinado', 'aguardando assinatura', 'aceitar e assinar'], evidencia: 'Código por WhatsApp com reserva por e-mail: PR #414 LIVE em production 8e18941e, reserva ligada e provada em production em 15/11/2026 (PEDIDO_CLIENTE 14:38Z).' },
    // 24/11/2026 (decisão de Felipe): horário nobre saiu da oferta; empresa nova nasce com todos os horários como PADRAO e nenhuma tela marca nobre (D2 do plano de descontos).
    horarios: { nome: 'Horário e adicionais na cotação', status: 'disponivel', termos: ['adicionais'], evidencia: 'Fechamento com horários e adicionais: PR #358 LIVE em production a56fa0f2 (08/11/2026), conferido logado.' },
    pix: { nome: 'Parcelas com Pix copia e cola', status: 'disponivel', termos: ['pix'], evidencia: 'Pix copia e cola com a chave do buffet em production desde a V1; production 8e18941e.' },
    financeiro: { nome: 'Contas a receber', status: 'disponivel', termos: ['recebimento', 'dar baixa', 'dá baixa', 'a receber', 'recebida'], evidencia: 'Financeiro P1 (recebimento parcial e data real da baixa) LIVE em staging e production (nota "Evolucao financeiro basico e avancado 20261106").' },
    exportacao: { nome: 'Exportação dos dados', status: 'disponivel', termos: ['exporta'], evidencia: 'Rota app/api/admin/exportacao e lib/exportacao presentes em production 8e18941e, sem trava de ambiente (conferido em 15/11/2026).' },
    permissoes: { nome: 'Papéis e usuários', status: 'disponivel', termos: ['usuários', 'papéis', 'próprio acesso', 'próprio login', 'sua equipe', 'equipe maior', 'equipe grande', 'limite de equipe', 'sem limite'], evidencia: 'Gestão e equipe com acessos próprios em production; limites por plano em lib/assinatura/planos-comerciais.ts.' },
    convite: { nome: 'Convite da festa com IA', status: 'disponivel', termos: ['convite'], evidencia: 'Convites V1 LIVE em production (b736fb2, 17/10/2026); CONVITES_ENABLED e CONVITES_IA_ENABLED=true em production (nota "Variaveis production 20261112"); convite pronto E-CP1 LIVE em production.' },
    ajuda: { nome: 'Central de ajuda e vídeos', status: 'disponivel', termos: ['central de ajuda', 'vídeos'], evidencia: 'Central de ajuda LIVE em production por recorte auditado (03/11/2026); 3 vídeos piloto LIVE em production.' },
    suporte: { nome: 'Suporte por WhatsApp e e-mail', status: 'disponivel', termos: ['suporte'], evidencia: 'Decisão de Felipe D-LAN-2 (23/11/2026): WhatsApp em horário comercial e e-mail fora dele, sem promessa de 24 h; canais em SITE_ATENDIMENTO_WHATSAPP e SITE_ATENDIMENTO_EMAIL.' },
    implantacao: { nome: 'Implantação guiada', status: 'disponivel', termos: ['implantação'], evidencia: 'Serviço humano, incluído em todos os planos e sem cobrança (decisão de Felipe, 15/11/2026).' },

    orcamento: { nome: 'Orçamento online', status: 'disponivel', termos: ['orçamento online', 'página do buffet', 'pré-reserva', 'no seu site'], evidencia: 'Orçamento incorporado em production na #788. Disponibilidade sujeita ao plano e à configuração.' },
    agenda_saloes: { nome: 'Agenda por salão', status: 'oculto', termos: ['por salão', 'mais de um salão', 'salões'], evidencia: 'AGENDA_MAIS_DE_UM_SALAO desligada em production (um salão; nota "Variaveis production 20261112").' },
    // 29/11/2026 (P-1, Felipe aprovou mostrar o que o Profissional já tem): a P2 (#381/#388) era o motivo da ocultação, mas contas a pagar,
    // fluxo de caixa e relatórios existem desde a V1 e não dependem dela. As operações da P2 (abertura, liquidação, reversão) seguem
    // com as chaves FINANCEIRO_*_ATIVA desligadas e não são prometidas aqui.
    financeiro_completo: { nome: 'Financeiro completo', status: 'disponivel', termos: ['financeiro completo', 'contas a pagar', 'fluxo de caixa', 'caixa completo'], evidencia: 'Contas a pagar, fluxo de caixa e relatórios (app/admin/financeiro, 877166e3, V1) no código de production c18d6fb0 (árvore igual a staging a1f1229f, 29/11/2026), sem chave de ambiente; travados no Essencial por FINANCEIRO_COMPLETO (lib/assinatura/recursos-plano.ts), para qualquer empresa.' },
    // Atribuição por link e conversões são independentes do editor de site e das mensagens automáticas.
    campanhas: { nome: 'Marketing e conversões', status: 'disponivel', termos: ['campanha', 'Google Ads', 'Meta Ads', 'API de Conversões'], evidencia: 'Conversão por campanha em production (4e45e9e8), canal Google por link e API de Conversões da Meta (c445d9ed). Não há leitura de gastos de mídia.' },
    marketing: { nome: 'Criação de site e automações', status: 'oculto', termos: ['site com fotos', 'automações para retomar'], evidencia: 'Publicação de site e envio de automações não confirmados para todos os buffets.' },
    funil: { nome: 'Funil de oportunidades', status: 'disponivel', termos: ['funil', 'motivo da perda', 'próxima ação'], evidencia: 'Funil #415/#420 em production desde a promoção de 20/11/2026 (#479) com a 122 aplicada em production em 16/11/2026; Recusar pedido #480 LIVE em production (20/11). Código igual em c18d6fb0 (29/11/2026). Travado no Essencial por MARKETING, para qualquer empresa (lib/oportunidades, rotaMarketing).' },
    resultados_origem: { nome: 'Resultados por origem do cliente', status: 'disponivel', termos: ['por origem', 'origem do cliente'], evidencia: 'Painel de resultados do Marketing (lib/marketing/metricas.ts) em production c18d6fb0, usado na Kidmais em 29/11/2026; contatos, negociações, contratos e receita pela origem registrada, sem chave de ambiente. Travado no Essencial por MARKETING.' },
    importacao: { nome: 'Importação por IA', status: 'disponivel', termos: ['importação', 'importa', 'a ia lê'], evidencia: 'Leitura de contratos habilitada para todas as empresas em production em 11/12. Revisão antes de aplicar.' },
    copiloto: { nome: 'Copiloto', status: 'em_validacao', termos: ['copiloto'], evidencia: 'Prévia do suporte na Central de Ajuda, sem incluir na contratação.' },
    mcp: { nome: 'ChatGPT e Claude', status: 'oculto', termos: ['chatgpt', 'claude'], evidencia: 'MCP_ENABLED=true só para empresas da allowlist; experiência #389 aberta para staging, sem merge.' },
    familia: { nome: 'Área da família', status: 'disponivel', termos: ['área da família', 'minha festa', 'pós-festa', 'festas anteriores'], evidencia: 'Várias festas e histórico em production na #815.' },
    // 29/11/2026: código em production, mas SATISFACAO_PESQUISA_ENABLED e as automações seguem desligadas e não há envio real.
    pesquisa: { nome: 'Pesquisa de satisfação', status: 'oculto', termos: ['pesquisa de satisfação', 'agradecimento e pesquisa'], evidencia: 'O envio automático é apresentado apenas como planejamento.' },
    mensagens: { nome: 'Mensagens programadas', status: 'oculto', termos: ['mensagens programadas', 'mensagem programada'], evidencia: 'Transporte só "simulado"; não há envio real implementado (nota "Variaveis production 20261112").' },
    logo_convite: { nome: 'Logo do buffet no convite', status: 'disponivel', termos: ['logo do buffet no convite'], evidencia: '#421 e #429 (73a33e67, 060edb8d) na branch production desde a promoção 2 (c43b63d8, 18/11/2026); conferido com git merge-base em 23/11/2026.' },
    marca: { nome: 'Marca do buffet nas telas e PDFs', status: 'oculto', termos: ['marca do seu buffet', 'sua logo', 'nos pdfs'], evidencia: '#361 em production desde a promoção 3 (263eda9a, 19/11/2026), mas ela tira a Kidmais das telas e PDFs de outros buffets e põe o nome do buffet. O painel promete logo e cores do buffet nas telas do cliente e nos documentos, o que não existe (23/11/2026).' },
    walle_whatsapp: { nome: 'Wall-e no WhatsApp', status: 'disponivel', termos: ['wall-e'], evidencia: 'WhatsApp multiempresa em production: número 5359 da Kidmais conectado e prova de resposta do Wall-e em 18/11/2026 23:47Z; modo modelo provado em 21/11/2026 (nota "WhatsApp multiempresa acompanhamento 20261112").' },
    multiunidade: { nome: 'Unidade extra', status: 'oculto', termos: ['unidade extra'], evidencia: 'Sem fluxo para contratar, cobrar ou provisionar unidade extra (docs/MATRIZ_RECURSOS_PLANOS_20261010.md).' },
    creditos: { nome: 'Créditos extras de IA', status: 'oculto', termos: ['créditos', 'franquia'], evidencia: 'CREDITOS_* com catálogo oculto e sem compra em production.' },
    cartao: { nome: 'Cartão de crédito nas parcelas', status: 'oculto', termos: ['parcelas no cartão', 'cartão de crédito nas parcelas', 'pagar com cartão'], evidencia: 'Depende da conexão Asaas da conta do buffet; não comprovada.' },
} satisfies Record<string, Recurso>;
export type RecursoId = keyof typeof recursos;

/** Um bloco aparece só quando todos os recursos dele estão disponíveis. Lista vazia = texto institucional, sempre visível. */
export function visivel(ids: readonly RecursoId[]): boolean {
    return ids.every(id => recursos[id].status === 'disponivel');
}
/** Seção do Wall-e: a conversa de exemplo fala de data livre, pacote e preço. */
export const RECURSOS_SECAO_WALLE: readonly RecursoId[] = ['walle_whatsapp', 'agenda', 'festas', 'horarios'];
export function filtrar<T extends { recursos: readonly RecursoId[] }>(itens: readonly T[]): T[] {
    return itens.filter(item => visivel(item.recursos));
}

export type ItemPlano = { texto: string; recursos: RecursoId[]; excluido?: boolean; introducao?: boolean };
export type Plano = {
    id: PlanoComercialId; nome: string; mensalCentavos: number; destaque?: boolean; itens: ItemPlano[];
    /** Linha comercial completa; só vale quando os recursos dela estão disponíveis. */
    descricao: string; descricaoRecursos: RecursoId[];
    /** Linha usada enquanto algum recurso da descrição completa está oculto; só vale com os recursos dela disponíveis. */
    descricaoAtual: string; descricaoAtualRecursos: RecursoId[];
    /** Última linha: não promete recurso nenhum. */
    descricaoMinima: string;
};
export const comercial = condicoesComerciais;
export const planos: Plano[] = [
    { id: 'essencial', ...planosComerciais.essencial, descricao: 'Organize. Para sair do caderno e da planilha.', descricaoRecursos: [], descricaoAtual: 'Organize. Para sair do caderno e da planilha.', descricaoAtualRecursos: [], descricaoMinima: 'Organize. Para sair do caderno e da planilha.', itens: [
        { texto: 'Até 3 usuários', recursos: ['permissoes'] },
        { texto: 'Agenda, clientes, festas e pacotes', recursos: ['agenda', 'clientes', 'festas'] },
        { texto: 'Contrato com o seu modelo', recursos: ['contratos'] },
        { texto: 'Assinatura do contrato por código, sem aplicativo', recursos: ['contratos', 'assinatura_codigo'] },
        { texto: 'Pix copia e cola e contas a receber', recursos: ['pix', 'financeiro'] },
        // Horários e adicionais não têm barreira por plano (lib/assinatura/recursos-plano.ts): valem em todos.
        { texto: 'Horários e adicionais na cotação', recursos: ['horarios'] },
        { texto: 'Convite da festa com IA', recursos: ['convite'] },
        { texto: 'Área da Família com documentos e histórico de festas', recursos: ['familia'] },
        { texto: 'Proposta negociada por link e parcelas automáticas após as assinaturas', recursos: ['contratos', 'assinatura_codigo', 'financeiro'] },
        { texto: 'Importação de contratos por IA, até 5 documentos na implantação', recursos: ['importacao', 'contratos', 'implantacao'] },
        // 01/11/2026 (D-PL-3): IA que ajuda o dono entra em todos os planos; os tamanhos das franquias só vão ao site depois do piloto.
        { texto: 'Copiloto de IA, franquia básica', recursos: ['copiloto'] },
        { texto: 'Central de ajuda com vídeos', recursos: ['ajuda'] },
        // D-LAN-2 (23/11/2026): WhatsApp em horário comercial; e-mail fora dele. Sem promessa de 24 h.
        { texto: 'Suporte por WhatsApp em horário comercial e por e-mail fora dele', recursos: ['suporte'] },
        { texto: 'Implantação guiada incluída', recursos: ['implantacao'] },
        { texto: 'Financeiro completo', recursos: ['financeiro_completo'], excluido: true },
        { texto: 'Orçamento online', recursos: ['orcamento'], excluido: true },
        // 01/11/2026 (D-PL-1): o atendimento por IA no WhatsApp não entra no Essencial, nem como adicional.
        { texto: 'Wall-e no WhatsApp', recursos: ['walle_whatsapp'], excluido: true },
    ] },
    { id: 'profissional', ...planosComerciais.profissional, descricao: 'Venda mais. Acompanhe as oportunidades, o caixa e os resultados das vendas.', descricaoRecursos: ['financeiro_completo', 'orcamento', 'funil', 'resultados_origem', 'permissoes'], descricaoAtual: 'Cresça. Contas a pagar, fluxo de caixa, funil de vendas e uma equipe maior no sistema.', descricaoAtualRecursos: ['financeiro_completo', 'funil', 'permissoes'], descricaoMinima: 'Cresça. Para buffets em crescimento.', itens: [
        { texto: 'Tudo do Essencial, mais:', recursos: [], introducao: true },
        { texto: 'Até 10 usuários', recursos: ['permissoes'] },
        { texto: 'Orçamento online no seu site, mediante configuração', recursos: ['orcamento'] },
        { texto: 'Financeiro completo: contas a pagar, fluxo de caixa e relatórios', recursos: ['financeiro_completo'] },
        { texto: 'Funil de oportunidades: etapa de cada negociação, próxima ação e motivo da perda', recursos: ['funil'] },
        { texto: 'Resultados por origem do cliente: contatos, contratos e receita', recursos: ['resultados_origem', 'contratos'] },
        // 29/11/2026 (Felipe): Wall-e no Profissional sem franquia de conversas. O limite é o teto mensal por empresa que o código
        // já aplica (lib/whatsapp/atendimento/teto-mensal.ts: até 1.000, equipe e Wall-e somados, aviso a partir de 80% do teto, 800 no padrão de 1.000), o mesmo dos Termos.
        // Sem prometer gratuidade da Meta (Astra r1, P2): a contagem é estimativa do sistema e não vê envios fora dele.
        { texto: 'Wall-e no WhatsApp: pausa ao atingir o teto mensal de até 1.000 mensagens registradas para envio pelo sistema, somando as dele e as da equipe. A equipe continua atendendo', recursos: ['walle_whatsapp'] },
        { texto: 'Google Ads e Meta Ads por link de campanha, com envio de conversões à Meta quando configurado', recursos: ['campanhas'] },
        { texto: 'Criação de site com fotos e automações para retomar propostas', recursos: ['marketing'] },
        { texto: 'Importação de contratos por IA, até 10 documentos por mês', recursos: ['importacao', 'contratos'] },
        { texto: 'Copiloto de IA, franquia maior', recursos: ['copiloto'] },
        { texto: 'Convite da festa com IA, franquia maior', recursos: ['convite', 'creditos'] },
    ] },
    // 30/11/2026 (Felipe): "Atenda 24 h" saiu da linha do Premium; o Wall-e também está no Profissional.
    { id: 'premium', ...planosComerciais.premium, destaque: true, descricao: 'Sua empresa não precisa contratar um plano para cada endereço.', descricaoRecursos: ['permissoes'], descricaoAtual: 'Para buffets com várias unidades.', descricaoAtualRecursos: ['permissoes'], descricaoMinima: 'Para buffets com várias unidades.', itens: [
        { texto: 'Tudo do Profissional, mais:', recursos: [], introducao: true },
        { texto: 'Usuários ilimitados', recursos: ['permissoes'] },
        // 02/12/2026 (Felipe): Premium inclui 3 unidades; a partir da 4ª, unidade extra (adicional abaixo). Os números vêm
        // de lib/assinatura/limites-unidades-planos.ts, a mesma fonte de LIMITE_UNIDADES.premium. Fica oculto com 'multiunidade' até o fluxo existir em production.
        { texto: `Até ${UNIDADES_INCLUIDAS_PREMIUM} unidades do buffet na mesma conta; a partir da ${PRIMEIRA_UNIDADE_EXTRA_PREMIUM}ª, unidade extra`, recursos: ['multiunidade'] },
        { texto: 'Importação de contratos por IA, até 30 documentos por mês', recursos: ['importacao', 'contratos'] },
        { texto: 'Copiloto de IA, franquia ampla', recursos: ['copiloto'] },
        { texto: 'Convite da festa com IA, franquia ampla', recursos: ['convite', 'creditos'] },
        // 29/11/2026: o Wall-e vem do Profissional ("Tudo do Profissional"), com o mesmo teto de 1.000. Teto maior por empresa
        // não existe no código (pede migration e tela); até lá o Premium não promete nada além do Profissional no Wall-e.
        // D-LAN-4 (23/11/2026): o teste grátis libera tudo do Premium para qualquer buffet (portão do atendimento: TESTE = sim).
        // 30/11/2026, decisão de Felipe: o item "Teste grátis de N dias com tudo do Premium, aberto a todos os buffets" saiu
        // deste cartão. O teste vale para todos os planos e já está no bloco do teste (Planos.tsx) e no topo de /conheca.
        // D-LAN-2 (23/11/2026): mesmos canais do Essencial; a prioridade é na fila de resposta.
        { texto: 'Suporte prioritário por WhatsApp em horário comercial e por e-mail fora dele', recursos: ['suporte'] },
        { texto: 'Implantação dedicada, com a conexão do seu WhatsApp', recursos: ['implantacao', 'walle_whatsapp'] },
    ] },
];
export function descricaoPlano(plano: Plano): string {
    if (visivel(plano.descricaoRecursos)) return plano.descricao;
    return visivel(plano.descricaoAtualRecursos) ? plano.descricaoAtual : plano.descricaoMinima;
}
/** Implantação não é adicional pago (15/11/2026): está incluída em todos os planos.
 * O Wall-e não é adicional: desde 29/11/2026 está incluído no Profissional e no Premium (antes, D-OF-1, só no Premium). */
export const adicionais: { nome: string; recursos: RecursoId[]; centavos: number | null; periodo: string; descricao: string }[] = [
    { nome: 'Unidade extra', recursos: ['multiunidade'], centavos: 14700, periodo: '/mês', descricao: `No Premium, a partir da ${PRIMEIRA_UNIDADE_EXTRA_PREMIUM}ª unidade da operação.` },
    { nome: 'Créditos extras de IA', recursos: ['creditos', 'copiloto'], centavos: null, periodo: '', descricao: 'Para quem usa a IA além do que o plano inclui. Condições a definir.' },
];

/** Painéis interativos da seção "Toque e veja como funciona". */
/** A primeira fileira conta o ciclo com o cliente: atendimento (início), fechamento (meio) e pós-festa (fim). */
export type PainelId = 'atendimento' | 'assinatura' | 'mensagens' | 'convite' | 'parcelas' | 'ajuda' | 'marca';
export const paineis: { id: PainelId; recursos: RecursoId[] }[] = [
    { id: 'atendimento', recursos: ['walle_whatsapp', 'agenda', 'festas'] },
    { id: 'assinatura', recursos: ['assinatura_codigo', 'contratos', 'agenda', 'festas'] },
    { id: 'mensagens', recursos: ['mensagens', 'contratos', 'assinatura_codigo', 'festas'] },
    { id: 'convite', recursos: ['convite'] },
    { id: 'parcelas', recursos: ['pix', 'financeiro'] },
    { id: 'ajuda', recursos: ['ajuda'] },
    { id: 'marca', recursos: ['marca', 'logo_convite'] },
];

/** Abas de módulos (substituem o carrossel de capturas). Telas de exemplo com dados fictícios. */
export type Modulo = { id: string; nome: string; titulo: string; texto: string; itens: string[]; tela: [string, string][]; recursos: RecursoId[] };
export const modulos: Modulo[] = [
    { id: 'campanhas', nome: 'Marketing e conversões', recursos: ['campanhas', 'contratos', 'financeiro'], titulo: 'Quais anúncios viraram festas?', texto: 'Use um link diferente em cada campanha de Google Ads ou Meta Ads. Compare os contatos, os contratos e os valores recebidos no iA.Fest. No Profissional e no Premium.',
        itens: ['Links e QR Codes por campanha', 'Receita contratada e recebida em colunas separadas', 'Envio de conversões elegíveis pela API de Conversões da Meta, quando configurada'],
        tela: [['Origem', 'Google Ads'], ['Contatos', '40'], ['Contratos', '4'], ['Conversão', '10%'], ['Contratado', 'R$ 22.600'], ['Recebido', 'R$ 11.300']] },
    { id: 'orcamento', nome: 'Orçamento online', recursos: ['orcamento', 'festas', 'horarios'], titulo: 'A família escolhe a data no seu site.', texto: 'Com a página do buffet configurada, a família consulta horários, escolhe um pacote e envia o pedido. A equipe pode negociar condições e enviar a proposta por link.',
        itens: ['Promoções por período e dia da semana', 'Adicionais conforme o pacote', 'Pré-reserva com prazo e sinal, quando habilitada'],
        tela: [['Sábado, 17 de outubro', '15h'], ['Festa Completa', '50 pessoas'], ['Total', 'R$ 5.650'], ['Pedido', 'Em análise']] },
    { id: 'agenda', nome: 'Agenda e festas', recursos: ['agenda', 'festas', 'clientes'], titulo: 'Todas as datas e festas num lugar só.', texto: 'A agenda mostra o que está livre e o que já foi vendido. Cada festa guarda o cliente, o pacote e o horário.',
        itens: ['Datas livres, ocupadas e bloqueios por horário', 'Pacotes com faixas de convidados', 'Aniversariantes e histórico de cada cliente'],
        tela: [['sáb 13 · 15h', 'Sofia, 6 anos'], ['sáb 13 · 19h', 'livre'], ['dom 14 · 15h', 'Miguel, 4 anos'], ['sáb 20 · 15h', 'Helena, 5 anos']] },
    { id: 'contratos', nome: 'Contratos', recursos: ['contratos', 'assinatura_codigo'], titulo: 'O seu modelo de contrato, preenchido sozinho.', texto: 'Os dados da festa entram nos campos do seu modelo. O cliente confere pelo celular e assina com um código.',
        itens: ['Seu texto jurídico, com campos automáticos', 'Assinatura por código, sem aplicativo', 'PDF, versões e histórico de alterações'],
        tela: [['Contrato 0142 · Sofia', 'assinado'], ['Contrato 0143 · Miguel', 'aguardando assinatura'], ['Contrato 0144 · Helena', 'rascunho']] },
    { id: 'financeiro', nome: 'Recebimentos', recursos: ['pix', 'financeiro'], titulo: 'Cada parcela no seu lugar.', texto: 'Cada parcela da festa tem Pix copia e cola na chave da sua empresa. Você dá baixa com a data real do pagamento.',
        itens: ['Recebimento parcial e data real da baixa', 'O que vence esta semana', 'Dinheiro direto na conta do buffet'],
        tela: [['Recebido em março', 'R$ 18.400,00'], ['A receber em março', 'R$ 9.650,00'], ['Vence esta semana', '3 parcelas']] },
    { id: 'convites', nome: 'Convites', recursos: ['convite'], titulo: 'O convite sai da própria festa.', texto: 'A família escolhe um modelo, usa uma foto ou pede uma arte à IA. Os convidados confirmam presença pelo link.',
        itens: ['Modelos prontos, foto ou arte por IA', 'Convidados confirmam sem criar conta', 'Lista para a portaria com adultos e crianças por família'],
        tela: [['Confirmados', '14 famílias'], ['Adultos · crianças', '26 · 19'], ['Aguardando resposta', '6 famílias']] },
    { id: 'equipe', nome: 'Equipe e dados', recursos: ['permissoes', 'exportacao'], titulo: 'Cada um com o próprio acesso.', texto: 'A Gestão cuida da empresa e das configurações. A equipe opera com o próprio login. Os dados podem ser exportados quando você quiser.',
        itens: ['Gestão e equipe com papéis diferentes', 'Acesso individual, sem senha compartilhada', 'Exportação dos dados da empresa'],
        tela: [['Carla', 'Gestão'], ['Rafael', 'Equipe'], ['Exportação', 'pronta para baixar']] },
    { id: 'saloes', nome: 'Agenda por salão', recursos: ['agenda_saloes'], titulo: 'Mais de um salão. A mesma unidade, organizada.', texto: 'Cada espaço recebe uma festa por vez, com horários, intervalos de preparo e bloqueios.',
        itens: ['Disponibilidade por salão', 'Intervalo para preparar a próxima festa', 'Conflito conferido antes de confirmar'],
        tela: [['Salão Principal · sáb 15h', 'Sofia, 6 anos'], ['Espaço Jardim · sáb 15h', 'Miguel, 4 anos']] },
    { id: 'financeiro-completo', nome: 'Financeiro completo', recursos: ['financeiro_completo', 'financeiro'], titulo: 'Da parcela do cliente ao caixa do buffet.', texto: 'Contas a receber e a pagar, fluxo de caixa e relatórios ligados às festas. No Profissional e no Premium.',
        itens: ['Despesas por categoria', 'Fluxo de caixa', 'Custos por evento'], tela: [['Entradas do mês', 'R$ 42.300,00'], ['Saídas do mês', 'R$ 17.850,00']] },
    { id: 'funil', nome: 'Funil de oportunidades', recursos: ['funil', 'contratos'], titulo: 'Cada negociação com o próximo passo.', texto: 'O funil mostra a etapa de cada negociação: novo contato, proposta, contrato e sinal. Cada uma tem a próxima ação, com data e responsável. Se a família desistir, você registra o motivo da perda. No Profissional e no Premium.',
        itens: ['Novo contato, proposta, contrato e sinal', 'Próxima ação com data e responsável', 'Motivo da perda: preço, data ocupada, outro buffet'],
        tela: [['Novo contato · Sofia, 6 anos', 'WhatsApp hoje'], ['Proposta · Helena, 5 anos', 'ligar na sexta'], ['Sinal · Miguel, 4 anos', 'cobrar na segunda']] },
    { id: 'marketing', nome: 'Marketing e site', recursos: ['marketing', 'campanhas', 'festas', 'contratos', 'resultados_origem'], titulo: 'Da campanha nas redes à próxima festa.', texto: 'Crie um site com fotos e pacotes e configure automações para retomar propostas paradas.',
        itens: ['Site com fotos e pacotes', 'Um link para cada campanha', 'Do clique ao contrato, por origem'], tela: [['Instagram · Dia das Crianças', '38 contatos']] },
    { id: 'importacao', nome: 'Importação por IA', recursos: ['importacao', 'contratos', 'festas', 'horarios'], titulo: 'Comece com os documentos que você já usa.', texto: 'A IA lê a tabela de preços, o modelo de contrato e os contratos já vendidos. Você revisa antes de aplicar.',
        itens: ['Pacotes e adicionais', 'Modelo de contrato', 'Festas antigas'], tela: [['tabela-2027.pdf', '3 pacotes · 12 adicionais']] },
    { id: 'copiloto', nome: 'Copiloto', recursos: ['copiloto', 'ajuda'], titulo: 'Como faço isso no iA.Fest?', texto: 'O Copiloto orienta você com os passos da Central de Ajuda. Se não encontrar a resposta, indica como falar com o atendimento.',
        itens: ['Pergunte com suas palavras', 'Confira a orientação dentro do sistema', 'Você decide quando fazer a alteração'],
        tela: [['Você', 'Como bloqueio um dia?'], ['Copiloto', 'Escolha a data e marque Dia inteiro.']] },
    { id: 'mcp', nome: 'ChatGPT e Claude', recursos: ['mcp'], titulo: 'Use o assistente que você já tem.', texto: 'Conecte o ChatGPT ou o Claude à sua conta e pergunte sobre a agenda, os recebíveis e os documentos do buffet. O assistente cruza as respostas e raciocina com você. A conexão é só de leitura.',
        itens: ['Quantas festas tenho amanhã e quais ainda estão sem contrato assinado?', 'Monte a prioridade de cobrança da semana com o que está vencido e o que vence em 7 dias.', 'Pelos procedimentos do buffet, como respondo a um pedido de remarcação? Escreva a mensagem para a família.', 'Quanto do que tenho a receber está atrasado há mais de 60 dias?'],
        tela: [['Você', 'Monte a prioridade de cobrança da semana.'], ['Vencido há mais de 60 dias', 'R$ 1.412,50 · comece por aqui'], ['Vencido até 30 dias', 'R$ 2.825,00'], ['Vence em 7 dias', '3 parcelas · R$ 4.237,50']] },
    { id: 'familia', nome: 'Área da Família', recursos: ['familia', 'contratos', 'pix', 'horarios'], titulo: 'A próxima festa e as que já aconteceram.', texto: 'Pelo celular, o contratante alterna entre as festas do mesmo buffet. Com uma festa ativa, também consulta o histórico disponível das anteriores.',
        itens: ['Contrato, cardápio e adicionais combinados', 'Parcelas e Pix sem instalar aplicativo', 'Acesso de um segundo responsável apenas à festa compartilhada'],
        tela: [['Outubro', 'Próxima festa'], ['Próxima parcela', 'R$ 1.412,50'], ['Ano passado', 'Consultar histórico']] },
    { id: 'pesquisa', nome: 'Pesquisa de satisfação', recursos: ['pesquisa'], titulo: 'Saiba como foi cada festa.', texto: 'Depois do evento, a família responde uma pesquisa curta pelo celular.',
        itens: ['Notas e comentários por evento'], tela: [['Média do mês', '4,8 de 5']] },
];

/** "Uma festa, do pedido ao ...": cada passo só aparece com os recursos dele disponíveis. */
// Os dois exemplos planejados são identificados na jornada e não liberam os envios nos planos.
export const passos: { quem: 'Cliente' | 'Você' | 'Buffet' | 'Wall-E' | 'iA.Fest'; titulo: string; texto: string; recursos: RecursoId[]; planejado?: boolean }[] = [
    { quem: 'Você', titulo: 'Divulga a data', texto: 'Use um link por campanha. Assim, dá para ver quais anúncios geram pedidos e quais viram contratos.', recursos: ['campanhas', 'contratos'] },
    { quem: 'Cliente', titulo: 'Pede um orçamento', texto: 'A família chama pelo WhatsApp e informa a data desejada e o número de convidados.', recursos: ['orcamento', 'walle_whatsapp'] },
    { quem: 'Wall-E', titulo: 'Envia a proposta inicial', texto: 'Consulta a agenda, apresenta os pacotes e valores e envia o link para a família montar a festa.', recursos: ['walle_whatsapp', 'agenda', 'festas', 'orcamento'] },
    { quem: 'iA.Fest', titulo: 'Organiza o funil', texto: 'Registra o contato e a campanha de origem, quando identificada. A equipe vê quem precisa de retorno e quando.', recursos: ['campanhas', 'funil'] },
    { quem: 'Cliente', titulo: 'Monta a festa', texto: 'Pelo link, a família escolhe horário, pacote e adicionais, preenche os dados e envia o pedido.', recursos: ['horarios', 'festas', 'orcamento'] },
    { quem: 'Buffet', titulo: 'Revisa e assina', texto: 'O buffet confere o pedido, acerta condições especiais e assina o contrato antes de liberá-lo para a família.', recursos: ['contratos', 'assinatura_codigo'] },
    { quem: 'Cliente', titulo: 'Assina pelo celular', texto: 'A família lê o contrato e confirma a assinatura com um código, sem instalar aplicativo.', recursos: ['contratos', 'assinatura_codigo'] },
    { quem: 'iA.Fest', titulo: 'Confirma a festa', texto: 'Com as duas assinaturas, o sistema confirma a festa na agenda e gera as parcelas no financeiro.', recursos: ['agenda', 'contratos', 'assinatura_codigo', 'financeiro'] },
    { quem: 'Buffet', titulo: 'Confere os pagamentos', texto: 'O Pix cai na conta do buffet. A equipe registra o que recebeu e acompanha o saldo em aberto.', recursos: ['pix', 'financeiro'] },
    { quem: 'Cliente', titulo: 'Convida os amigos', texto: 'A família envia o convite e acompanha as confirmações. No dia da festa, a lista já está pronta para a entrada.', recursos: ['convite'] },
    { quem: 'Wall-E', titulo: 'Pede uma avaliação', texto: 'Depois da festa, envia uma mensagem de agradecimento e pergunta à família como foi a experiência.', recursos: ['walle_whatsapp', 'familia'], planejado: true },
    { quem: 'Wall-E', titulo: 'Convida para a próxima', texto: 'Se a família ainda não marcou outra festa, envia um convite para comemorar o próximo aniversário no buffet.', recursos: ['walle_whatsapp', 'familia', 'clientes', 'convite'], planejado: true },
];
export function tituloFluxo(): string {
    return 'Uma festa, passo a passo.';
}

export const confianca: { titulo: string; texto: string; recursos: RecursoId[] }[] = [
    { titulo: 'Feito dentro de um buffet', texto: 'O iA.Fest nasceu na operação de um buffet infantil, que usa o sistema todos os dias.', recursos: [] },
    { titulo: 'Nenhum pagamento passa pelo iA.Fest', texto: 'O Pix usa a chave da sua empresa. Não há taxa sobre as festas.', recursos: ['pix'] },
    { titulo: 'Exportação a qualquer hora', texto: 'Os dados da sua empresa podem ser exportados quando você quiser.', recursos: ['exportacao'] },
    { titulo: 'Cada um no seu papel', texto: 'A Gestão cuida da empresa e das configurações. A equipe opera com o próprio acesso.', recursos: ['permissoes'] },
];

/** Roteiro fixo da conversa de exemplo do Wall-e (sem IA na página). */
export const roteiroWallE: { pergunta: string; respostas: string[]; passagem?: string }[] = [
    { pergunta: 'Tem data dia 13 à tarde?', respostas: ['Sábado, dia 13, está livre às 15h. Para quantos convidados é a festa?'] },
    { pergunta: 'Quanto fica para 40 convidados?', respostas: ['O Pacote Diversão atende até 40 convidados: R$ 5.200,00.', 'Quer que eu envie o orçamento para conferir?'] },
    { pergunta: 'Dá para visitar o espaço?', respostas: ['Claro! Vou chamar a Carla, do atendimento, para combinar o horário com você.'], passagem: 'Wall-e passou a conversa para a Carla' },
];

export type Pergunta = { pergunta: string; resposta: string; recursos: RecursoId[] };
export function perguntas(teste = dias(condicoesComerciais.testeDias)): Pergunta[] {
    return [
        { pergunta: 'Preciso cadastrar cartão para testar?', resposta: `Não. São ${teste} grátis, sem cartão. Se não assinar, a conta fica em somente leitura e seus dados podem ser exportados.`, recursos: ['exportacao'] },
        { pergunta: 'O iA.Fest recebe o pagamento dos meus clientes?', resposta: 'Não. O Pix usa a chave da sua empresa e o dinheiro cai direto na sua conta.', recursos: ['pix'] },
        { pergunta: 'Meu cliente precisa instalar algum aplicativo?', resposta: 'Não. Contrato, parcelas e convite abrem por link, no navegador do celular.', recursos: ['contratos', 'assinatura_codigo', 'convite'] },
        { pergunta: 'Posso manter o site que já tenho?', resposta: 'Sim. Com o orçamento online habilitado, você pode mostrar a disponibilidade no seu site. A família envia o pedido por ali e abre a contratação em uma página própria.', recursos: ['orcamento'] },
        { pergunta: 'Como acompanho o Google Ads e o Meta Ads?', resposta: 'Use o link de cada campanha nos anúncios. O painel de Marketing mostra os contatos, contratos e valores registrados no iA.Fest por origem. A conexão com a Meta também permite enviar, com consentimento, eventos de pedido, sinal confirmado e contrato assinado.', recursos: ['campanhas', 'contratos', 'assinatura_codigo', 'resultados_origem'] },
        { pergunta: 'O que é automático depois das assinaturas?', resposta: 'O iA.Fest coloca a festa na agenda e gera as parcelas do contrato. O buffet confere o dinheiro que entrou e registra o recebimento.', recursos: ['agenda', 'contratos', 'assinatura_codigo', 'financeiro'] },
        { pergunta: 'A família pode rever festas anteriores?', resposta: 'Sim. Com acesso a uma festa ativa, o contratante pode consultar as festas anteriores disponíveis no mesmo cadastro e buffet por até cinco anos a partir de cada evento. O histórico é somente para leitura.', recursos: ['familia'] },
        { pergunta: 'Já tenho tabela de preços e contratos em PDF. Perco o que fiz?', resposta: 'Não. A IA lê os PDFs e prepara pacotes, contratos e festas já vendidas. Você revisa antes de aplicar.', recursos: ['importacao', 'festas', 'contratos'] },
        { pergunta: 'O que é o Wall-e?', resposta: 'O atendente de IA do buffet no WhatsApp. Ele consulta a agenda, informa preços e formas de pagamento e passa a conversa para a equipe. Quem assume pode ver o resumo e usar respostas e arquivos da biblioteca.', recursos: ['walle_whatsapp', 'agenda'] },
        { pergunta: 'Posso usar o ChatGPT ou o Claude com o iA.Fest?', resposta: 'Sim. Você conecta o assistente que já usa e consulta a agenda e os recebíveis do buffet por conversa. Ele só lê; não altera nada.', recursos: ['mcp'] },
        { pergunta: 'A implantação é cobrada?', resposta: 'Não. A implantação guiada está incluída em todos os planos.', recursos: ['implantacao'] },
        { pergunta: 'Posso cancelar quando quiser?', resposta: 'Sim, pelos mesmos canais de atendimento. Seus dados continuam disponíveis para exportação conforme os termos de uso.', recursos: ['exportacao'] },
    ];
}

export type Ciclo = 'mensal' | 'anual';
/** Ciclos vendidos no site. D-LAN-5 (anual acumula com Fundador ou não) está em aberto: até decidir, só mensal.
 *  Com mais de um ciclo, a seleção Mensal/Anual volta sozinha. */
export const CICLOS_VENDIDOS: readonly Ciclo[] = ['mensal'];
export function valorPlano(plano: Plano, ciclo: Ciclo, fundador = false): number {
    return valorComercial(plano.id, ciclo, fundador);
}
export function precoExibido(centavos: number | null, publicado: boolean): string {
    return !publicado ? 'Preço a definir' : centavos === null ? 'A definir' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: centavos % 100 ? 2 : 0 }).format(centavos / 100);
}
/** Calculadora "custo por festa": rateio só da mensalidade regular (sem Fundador, sem adicionais). */
export function custoPorFesta(plano: Plano, festasPorMes: number): number {
    const festas = Math.min(40, Math.max(2, Math.round(festasPorMes)));
    return Math.round(plano.mensalCentavos / festas);
}
