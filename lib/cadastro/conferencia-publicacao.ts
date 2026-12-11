/**
 * Conferência pré-publicação dos textos legais definitivos (R-5): o texto afirma estados da configuração que só o
 * ambiente comprova. Cada item lê apenas nomes de variáveis e compara com valores esperados; o resultado nunca inclui
 * valores do ambiente. Rode no shell do serviço com `node --experimental-strip-types scripts/conferir-publicacao-textos-legais.mjs`.
 *
 * As flags da IA só podem ser lidas por lib/inteligencia/flags.ts e o Core não importa a IA; por isso o estado das
 * capacidades de IA fora da contratação chega pronto, calculado pelo script com `capacidadeForaDaContratacaoAtiva`.
 */
import { flagLigada } from '../config/ler.ts';
import { FORMATO_AUTORIZACAO_IA } from '../whatsapp/atendimento/configuracao.ts';

export type Ambiente = Readonly<Record<string, string | undefined>>;
export type ItemConferencia = { id: string; afirmacao: string; ok: boolean };
export type EstadoIa = {
    capacidadeForaDaContratacaoAtiva: boolean;
    /** D-OF-1: calculado por lib/inteligencia/publicacao.ts (provedor do atendimento e tetos mensais do AI_BUDGET_JSON). */
    whatsappIa: { provedorOpenAi: boolean; tetoEmpresa: boolean; tetoCapacidade: boolean };
    /**
     * Textos 2026-12-02: calculado por lib/inteligencia/publicacao.ts (provedor de AI_TRANSCRIPTION_PROVIDER e origem
     * efetiva de AI_OPENAI_BASE_URL, lida pela mesma função do transcritor).
     */
    transcricao: { provedorOpenAi: boolean; origemOficial: boolean };
    /** Textos 2026-12-10 (A3): calculado por lib/inteligencia/publicacao.ts (estadoImportacaoParaPublicacao). */
    importacao: { ligada: boolean; envioExterno: boolean; provedorOpenAi: boolean; origemOficial: boolean };
};

const ligado = (v: string | undefined) => v === 'true';
/** Rotina de eliminação da importação: lida pelo leitor único, com a mesma ficha da rotina (lib/importacao-contrato/retencao-embutida.ts). */
const retencaoLigada = (env: Ambiente) => flagLigada('IMPORTACAO_RETENCAO_EMBUTIDA', env);

export function conferirPublicacao(env: Ambiente, ia: EstadoIa): ItemConferencia[] {
    return [
        { id: 'convites-provedor', afirmacao: 'Convites com IA usam a OpenAI; o Gemini não está habilitado (sem provedor declarado o código usa o Gemini)',
            ok: !ligado(env.CONVITES_IA_ENABLED) || env.CONVITES_IA_PROVIDER === 'openai' },
        // D-OF-1 (13/11): a IA do atendimento pode ser ligada (Profissional e Premium desde 29/11); se estiver, precisa estar como o texto descreve.
        { id: 'whatsapp-ia', afirmacao: 'Com a IA do atendimento ligada: provedor OpenAI, teto mensal por empresa e teto mensal do whatsapp_atendimento configurados',
            ok: env.WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO !== 'modelo'
                || (FORMATO_AUTORIZACAO_IA.test(env.WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO ?? '')
                    && ia.whatsappIa.provedorOpenAi && ia.whatsappIa.tetoEmpresa && ia.whatsappIa.tetoCapacidade) },
        // Textos 2026-12-02: as mensagens de voz vão ao provedor de transcrição, e os textos só nomeiam a OpenAI.
        // r2 (Astra r1, P1): o áudio inteiro vai para a origem de AI_OPENAI_BASE_URL; só a origem oficial da API aprova.
        // A chave é global do ambiente e este item não confere aceites: antes de ligá-la em production, conferir o aceite
        // vigente das versões 2026-12-02 de toda empresa ATIVA alcançada conforme a seção 10, qualquer que seja o plano ou o estado do
        // assistente (docs/lgpd/REACEITE-EMPRESA-EXISTENTE.md, seção 10).
        { id: 'whatsapp-audio-transcricao', afirmacao: 'Com a transcrição das mensagens de voz ligada (WHATSAPP_ATENDIMENTO_AUDIO): provedor de transcrição OpenAI, na origem oficial https://api.openai.com',
            ok: !ligado(env.WHATSAPP_ATENDIMENTO_AUDIO) || (ia.transcricao.provedorOpenAi && ia.transcricao.origemOficial) },
        { id: 'assistente', afirmacao: 'Assistente administrativo (e operacional/Demerzel) fora da contratação',
            ok: !ia.capacidadeForaDaContratacaoAtiva },
        // Textos 2026-12-10 (A3): documentos (contrato importado, modelo de contrato, tabela de preços) só saem do sistema para
        // a OpenAI na origem oficial. O envio externo vale para a leitura do modelo e da tabela mesmo com a importação
        // desligada, por isso o destino é conferido sempre que o envio está autorizado.
        { id: 'documento-externo-destino', afirmacao: 'Com o envio de documentos ao provedor autorizado: só a OpenAI na origem oficial https://api.openai.com',
            ok: !ia.importacao.envioExterno || (ia.importacao.provedorOpenAi && ia.importacao.origemOficial) },
        // Importação ligada exige a rotina de eliminação (IMPORTACAO_RETENCAO_EMBUTIDA=on). A migration 157 e o reaceite das
        // empresas não são lidos aqui: conferir pela seção 11 de docs/lgpd/REACEITE-EMPRESA-EXISTENTE.md antes de ligar em production.
        { id: 'importacao-eliminacao', afirmacao: 'Com a importação de contratos por IA ligada: eliminação automática ligada',
            ok: !ia.importacao.ligada || retencaoLigada(env) },
        { id: 'whatsapp-canal-meta', afirmacao: 'O atendimento pelo WhatsApp envia só pela Meta (sem a variável o código envia pela Gupshup, que saiu dos textos)',
            ok: env.WHATSAPP_ATENDIMENTO_CANAL_ENVIO === 'meta' },
        { id: 'otp-meta', afirmacao: 'Os códigos de verificação saem pela Meta (WhatsApp Cloud API), não pela Gupshup',
            ok: (env.IDENTIDADE_OTP_PROVIDER ?? '').trim().toLowerCase() === 'whatsapp_cloud' && env.GUPSHUP_OTP_ENABLED !== 'true' },
        { id: 'importacao-integracao', afirmacao: 'Integração de importação de contratos só com a eliminação automática ligada',
            ok: !ligado(env.CONTRACT_IMPORT_INTEGRATION_ENABLED) || retencaoLigada(env) },
        { id: 'comprovante-email', afirmacao: 'A cópia do comprovante da contratação é enviada por e-mail',
            ok: ligado(env.ASSINATURA_COMPROVANTE_EMAIL) },
        { id: 'site-responsavel', afirmacao: 'Site identifica a Demerzel Labs Ltda., CNPJ 69.938.612/0001-26',
            ok: (env.SITE_RAZAO_SOCIAL ?? '').startsWith('Demerzel Labs') && env.SITE_CNPJ === '69.938.612/0001-26' },
    ];
}
