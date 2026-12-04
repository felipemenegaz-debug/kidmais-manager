import type { AssistenteId } from '@/lib/integracoes/oauth/situacao-conexao';

/**
 * Textos do guia de conexão. Passos e links conferidos na documentação oficial em 06/11/2026; os fabricantes mudam menus,
 * por isso a tela sempre aponta a ajuda oficial e avisa que os nomes podem variar. Só links publicados por eles: nada de
 * link direto inventado nem promessa de conexão em um clique.
 */
export const GUIA_CONFERIDO_EM = '06/11/2026';

export type GuiaAssistente = {
    id: AssistenteId;
    nome: string;
    resumo: string;
    configurar: readonly string[];
    avisos: readonly string[];
    links: ReadonlyArray<{ rotulo: string; url: string }>;
    habilitarNaConversa: string;
};

export const GUIAS: Readonly<Record<AssistenteId, GuiaAssistente>> = {
    chatgpt: {
        id: 'chatgpt',
        nome: 'ChatGPT',
        resumo: 'Adicionado como servidor MCP personalizado, na versão web.',
        configurar: [
            'Na versão web do ChatGPT, abra a página de plugins (botão abaixo).',
            'Clique em + e escolha “Add custom MCP server”.',
            'Dê o nome iA.Fest e cole o endereço em “Server URL”.',
            'Escolha OAuth na autenticação. Se aparecer a escolha de como registrar o cliente, use Client ID Metadata Document (CIMD) e não informe client ID nem secret próprios.',
            'Leia o aviso de risco e confirme.',
            'Clique em “Create as a plugin” e instale o plugin criado.',
        ],
        avisos: [
            'Depende do seu plano e das permissões do espaço de trabalho, que podem bloquear conectores personalizados.',
        ],
        links: [
            { rotulo: 'Abrir plugins do ChatGPT', url: 'https://chatgpt.com/plugins' },
            { rotulo: 'Ver instruções da OpenAI', url: 'https://developers.openai.com/api/docs/guides/custom-mcp-server' },
        ],
        habilitarNaConversa: 'Na conversa, digite @ no campo de mensagem e selecione o plugin iA.Fest.',
    },
    claude: {
        id: 'claude',
        nome: 'Claude',
        resumo: 'Adicionado como conector personalizado.',
        configurar: [
            'No Claude, abra Customize → Connectors.',
            'Clique em + Add e escolha “Add custom connector”.',
            'Dê o nome iA.Fest, cole o endereço e clique em Continue.',
            'Revise a autenticação detectada e clique em Continue.',
            'Em Authentication, escolha “Sign in now” ou “Sign in when needed”; não use “No sign in”.',
            'Em OAuth client, escolha “Use Claude’s published identity”. O iA.Fest não aceita “Register automatically” nem cliente próprio.',
            'Deixe Request headers em branco e conclua em Add.',
        ],
        avisos: [
            'No plano Free, o limite é de um conector personalizado.',
            'Em Team e Enterprise, quem adiciona é o responsável pela organização, em Organization settings → Connectors, com as mesmas escolhas; depois cada pessoa abre Customize → Connectors e clica em Connect.',
        ],
        links: [
            { rotulo: 'Ver instruções da Anthropic', url: 'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp' },
        ],
        habilitarNaConversa: 'Na conversa, clique em + no canto inferior esquerdo, abra Connectors e ligue o iA.Fest.',
    },
};

export const LISTA_ASSISTENTES: readonly AssistenteId[] = ['chatgpt', 'claude'];

/** Só leitura. A ordem coloca a ajuda primeiro; financeiro nunca começa marcado (ESCOPOS_INICIAIS). */
export const ROTULO_ESCOPO: Readonly<Record<string, string>> = {
    'conhecimento:read': 'Consultar ajuda e documentação',
    'agenda:read': 'Consultar agenda, datas livres e contratos pendentes (sem nomes)',
    'financeiro:read': 'Consultar resumo dos recebíveis',
    'oportunidades:read': 'Consultar follow-up comercial e conversão por campanha',
    'oportunidades:write': 'Atualizar follow-up comercial',
    'clientes:read': 'Consultar festas e famílias pelo nome',
};

/**
 * Revisão r1, P2-5: a permissão de agenda passou a cobrir mais dados e vale também para conexões autorizadas antes.
 * O cartão diz isso com todas as letras, em vez de só trocar o rótulo.
 */
export const AVISO_AGENDA_AMPLIADA = 'A permissão de agenda foi ampliada e vale também para conexões autorizadas antes: além do resumo do dia, o assistente pode consultar horários, convidados e situação do contrato de cada festa por período (até 62 dias por consulta, de até 1 ano atrás a 2 anos à frente), datas livres e o total de contratos aguardando assinatura, com até 100 deles detalhados em dias desde a criação e dias até a festa ou desde que ela passou. Sem nomes de clientes nem pacotes. Se não quiser, desconecte e reconecte sem marcar a agenda.';
/** Etapa 0b: aparece só quando a pessoa concedeu clientes:read (nunca concedida por padrão). */
export const AVISO_NOMES_CONCEDIDOS = 'Esta conexão vê nomes: o assistente pode consultar uma festa pelo nome do aniversariante (a criança) ou do cliente e, com a permissão do financeiro, quanto cada família deve, com atraso e próximo vencimento. Não vê CPF, telefone, e-mail, endereço nem data de nascimento. Se não quiser, desconecte e reconecte sem marcar essa permissão.';

/** Aparece só quando a pessoa concedeu oportunidades:read; a frase dos valores, só se também concedeu o financeiro. */
export function avisoOportunidadesConcedidas(escopos: readonly string[]) {
    const base = 'Esta conexão vê nomes de oportunidades: o assistente pode consultar o follow-up comercial e a conversão por campanha, com a lista de nomes por trás de cada número, inclusive de quem já assinou o contrato e não está mais na fila. Telefone, e-mail e documento escritos em campos de texto livre são ocultados automaticamente, mas a ocultação pode não reconhecer todos os formatos.';
    const valores = escopos.includes('financeiro:read') ? ' Com a permissão do financeiro, também vê o valor de cada contrato, recebimento e estorno dessas listas.' : '';
    return base + valores + ' Se não quiser, desconecte e reconecte sem marcar essa permissão.';
}

export const ORDEM_ESCOPOS: readonly string[] = ['conhecimento:read', 'agenda:read', 'financeiro:read', 'clientes:read', 'oportunidades:read', 'oportunidades:write'];

/** Começa só com a ajuda: agenda, financeiro e nomes (clientes:read) exigem marcação da própria pessoa, mesmo que o assistente peça tudo. */
export const ESCOPOS_INICIAIS: readonly string[] = ['conhecimento:read'];

/** Primeira consulta: documental, sem dado da empresa. Confirmação só pela chamada real registrada no iA.Fest. */
export const PERGUNTA_PRIMEIRA_CONSULTA = 'Use o iA.Fest para buscar na documentação “como desconectar assistentes”, com limite 1, e informe o título, a seção e a versão. Não consulte agenda nem financeiro.';

/** Exemplos por permissão: a tela mostra só os das permissões concedidas. */
export const EXEMPLOS_POR_ESCOPO: Readonly<Record<string, readonly string[]>> = {
    'conhecimento:read': [
        'Pela ajuda do iA.Fest, como conecto o WhatsApp da empresa? Cite o título e a versão.',
        'Pela ajuda do iA.Fest, como desconecto um assistente?',
    ],
    'agenda:read': [
        'Quantas festas tenho hoje no iA.Fest e em quais horários? Diga a data consultada.',
        'Quantos contratos aguardam assinatura no iA.Fest e quantos dias faltam para cada festa?',
        'Quantas festas tenho de 1 a 31 de dezembro no iA.Fest, dia a dia?',
        'Quais sábados de dezembro estão livres para 80 convidados no iA.Fest?',
    ],
    'financeiro:read': [
        'Qual o resumo de contas a receber no iA.Fest: em aberto, vencido e vencendo em 7 dias? Diga a data de referência.',
    ],
    'oportunidades:read': ['Quais propostas estão aguardando cliente e têm retomada devida?', 'Quantos contatos de cada campanha viraram contrato neste mês no iA.Fest?'],
    'oportunidades:write': ['Adie o retorno desta oportunidade para a data combinada.'],
    'clientes:read': [
        'Como está a festa da Alice no iA.Fest: quantos dias faltam e quantas pendências abertas?',
        'Quais famílias têm parcelas vencidas no iA.Fest e há quantos dias? (precisa também do resumo dos recebíveis)',
    ],
};

export type Orientacao = {
    id: string;
    sintoma: string;
    comoConfirmar: string;
    oQueFazer: string;
};

/**
 * Sugestões de diagnóstico: partem do que a pessoa vê no assistente, que o iA.Fest não enxerga. Por isso ficam separadas
 * das causas comprovadas de cada conexão. A ordem vai do passo mais simples ao mais invasivo; recriar tudo não é o começo.
 */
export const ORIENTACOES: readonly Orientacao[] = [
    {
        id: 'nao-habilitado',
        sintoma: 'O assistente diz que não tem a ferramenta ou nem tenta consultar',
        comoConfirmar: 'Veja se há nova consulta registrada em Suas conexões depois da pergunta. Se não houver, o assistente pode não ter usado o iA.Fest, mas isso não prova a causa: uma tentativa pode ter sido recusada antes de virar consulta.',
        oQueFazer: 'Habilite o iA.Fest nesta conversa. Se a conversa for antiga, tente uma conversa nova antes de mexer no conector.',
    },
    {
        id: 'cliente-oauth',
        sintoma: 'O assistente mostra erro de cliente ou de registro OAuth ao conectar',
        comoConfirmar: 'A tela de autorização do iA.Fest não chega a abrir, e nenhuma conexão nova aparece em Suas conexões.',
        oQueFazer: 'Revise a escolha do cliente OAuth: no Claude, “Use Claude’s published identity”; no ChatGPT, CIMD, sem client ID nem secret próprios. Se o assistente não deixar editar, adicione o conector de novo só com essa troca.',
    },
    {
        id: 'conta-empresa',
        sintoma: 'A conexão não aparece aqui, ou os dados são de outra empresa',
        comoConfirmar: 'A lista mostra só as conexões do usuário em uso. Uma autorização dada com outro usuário não aparece nesta sessão.',
        oQueFazer: 'Entre com o usuário que autorizou para conferir e desconectar. Depois autorize de novo com o usuário e a empresa corretos.',
    },
    {
        id: 'permissao',
        sintoma: 'O assistente diz que não tem permissão',
        comoConfirmar: 'Confira as permissões da conexão em Suas conexões. Falta de permissão não significa que não haja dados.',
        oQueFazer: 'Se quiser liberar, reconecte pelo assistente e marque as permissões que deseja manter e as que deseja adicionar: a nova autorização substitui a anterior.',
    },
    {
        id: 'reconectar',
        sintoma: 'O assistente pede para reconectar ou diz que a autorização expirou',
        comoConfirmar: 'Veja se a conexão aparece como Precisa reconectar ou Desconectada. Se ainda aparecer ativa, tente uma conversa nova primeiro.',
        oQueFazer: 'Use a opção de reconectar do próprio assistente, nas configurações do conector. Não é preciso apagar o conector nem criar outro.',
    },
    {
        id: 'indisponivel',
        sintoma: 'A consulta falha com erro temporário',
        comoConfirmar: 'A conexão continua autorizada aqui. Pode ser o iA.Fest ou o próprio assistente, por isso uma falha isolada não diz qual dos dois.',
        oQueFazer: 'Tente de novo em alguns minutos, sem reconectar. Se continuar, fale com o suporte e informe o horário da tentativa.',
    },
];
