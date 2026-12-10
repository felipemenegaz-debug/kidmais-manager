import assert from 'node:assert/strict';
import test from 'node:test';
import { conferirPublicacao } from './conferencia-publicacao.ts';
import { modoEntendimento } from '../whatsapp/atendimento/configuracao.ts';

const BOM = {
    CONVITES_IA_ENABLED: 'true', CONVITES_IA_PROVIDER: 'openai', WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO: 'regras',
    WHATSAPP_ATENDIMENTO_CANAL_ENVIO: 'meta', IDENTIDADE_OTP_PROVIDER: 'whatsapp_cloud',
    SITE_RAZAO_SOCIAL: 'Demerzel Labs Ltda.', SITE_CNPJ: '69.938.612/0001-26', ASSINATURA_COMPROVANTE_EMAIL: 'true',
};
const IA_OK = { provedorOpenAi: true, tetoEmpresa: true, tetoCapacidade: true };
const IMPORTACAO_OK = { ligada: true, envioExterno: true, provedorOpenAi: true, origemOficial: true };
const DESLIGADA = { capacidadeForaDaContratacaoAtiva: false, whatsappIa: IA_OK, transcricao: { provedorOpenAi: true, origemOficial: true }, importacao: { ...IMPORTACAO_OK, ligada: false } };
const MODELO = { WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO: 'modelo', WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO: 'R6-2026-11-03-ata12' };
const falhas = (env: Record<string, string | undefined>, ia = DESLIGADA) => conferirPublicacao(env, ia).filter((i) => !i.ok).map((i) => i.id);

test('conferência pré-publicação: configuração coerente com o texto passa', () => {
    assert.deepEqual(falhas(BOM), []);
    assert.deepEqual(falhas({ ...BOM, CONVITES_IA_ENABLED: undefined, CONVITES_IA_PROVIDER: undefined }), [], 'convites com IA desligados não dependem do provedor');
    assert.deepEqual(falhas({ ...BOM, ...MODELO }), [], 'D-OF-1: modelo com autorização, OpenAI e os dois tetos');
    assert.deepEqual(falhas({ ...BOM, WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO: 'R6-2026-11-03-ata12' }), [], 'autorização sem o modo modelo: regras');
    assert.deepEqual(falhas(BOM, { ...DESLIGADA, whatsappIa: { provedorOpenAi: false, tetoEmpresa: false, tetoCapacidade: false } }), [], 'modo regras não depende da IA');
});

test('conferência pré-publicação: whatsapp-ia concorda com o modo do runtime (modoEntendimento)', () => {
    for (const autorizacao of [undefined, '', 'sim', 'R6-', 'R6-ab', ' R6-2026-11-03-ata12', 'r6-x-y-z', 'R6-2026-11-03-ata12', 'R6-abc', 'R6-' + 'a'.repeat(80), 'R6-' + 'a'.repeat(81)]) {
        const env = { ...BOM, ...MODELO, WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO: autorizacao, KIDMAIS_DEPLOY_ENV: 'production' };
        const runtime = modoEntendimento(env as unknown as NodeJS.ProcessEnv).modo === 'MODELO';
        assert.equal(falhas(env).includes('whatsapp-ia'), !runtime, `autorização ${JSON.stringify(autorizacao)}`);
    }
});

test('conferência pré-publicação: cada afirmação falsa do texto reprova o item correspondente', () => {
    assert.deepEqual(falhas({ ...BOM, CONVITES_IA_PROVIDER: undefined }), ['convites-provedor'], 'provedor ausente cai no Gemini');
    assert.deepEqual(falhas({ ...BOM, CONVITES_IA_PROVIDER: 'gemini' }), ['convites-provedor']);
    assert.deepEqual(falhas({ ...BOM, WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO: 'modelo' }), ['whatsapp-ia'], 'modelo sem autorização');
    assert.deepEqual(falhas({ ...BOM, ...MODELO, WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO: '  ' }), ['whatsapp-ia'], 'autorização em branco');
    // Astra r1 P2: o mesmo formato R6 do runtime (FORMATO_AUTORIZACAO_IA em lib/whatsapp/atendimento/configuracao.ts).
    for (const malformada of ['sim', 'true', 'R6-', 'R6-ab', ' R6-2026-11-03-ata12', 'r6-2026-11-03-ata12', 'R6--2026', 'R6-2026 11 03'])
        assert.deepEqual(falhas({ ...BOM, ...MODELO, WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO: malformada }), ['whatsapp-ia'], `autorização malformada: ${JSON.stringify(malformada)}`);
    for (const falta of ['provedorOpenAi', 'tetoEmpresa', 'tetoCapacidade'] as const)
        assert.deepEqual(falhas({ ...BOM, ...MODELO }, { ...DESLIGADA, whatsappIa: { ...IA_OK, [falta]: false } }), ['whatsapp-ia'], falta);
    assert.deepEqual(falhas({ ...BOM, ASSINATURA_COMPROVANTE_EMAIL: undefined }), ['comprovante-email']);
    assert.deepEqual(falhas(BOM, { ...DESLIGADA, capacidadeForaDaContratacaoAtiva: true }), ['assistente'], 'flags lidas em lib/inteligencia/flags.ts');
    assert.deepEqual(falhas({ ...BOM, CONTRACT_IMPORT_INTEGRATION_ENABLED: 'true' }), ['importacao-integracao'], 'integração sem a eliminação automática');
    assert.deepEqual(falhas({ ...BOM, WHATSAPP_ATENDIMENTO_CANAL_ENVIO: undefined }), ['whatsapp-canal-meta'], 'sem a variável o código envia pela Gupshup');
    assert.deepEqual(falhas({ ...BOM, WHATSAPP_ATENDIMENTO_CANAL_ENVIO: 'gupshup' }), ['whatsapp-canal-meta']);
    assert.deepEqual(falhas({ ...BOM, IDENTIDADE_OTP_PROVIDER: 'gupshup' }), ['otp-meta']);
    assert.deepEqual(falhas({ ...BOM, IDENTIDADE_OTP_PROVIDER: undefined }), ['otp-meta']);
    assert.deepEqual(falhas({ ...BOM, GUPSHUP_OTP_ENABLED: 'true' }), ['otp-meta']);
    assert.deepEqual(falhas({ ...BOM, SITE_RAZAO_SOCIAL: 'Mary Marra Menegaz – EPP' }), ['site-responsavel']);
    assert.deepEqual(falhas({ ...BOM, SITE_CNPJ: '20.119.900/0001-60' }), ['site-responsavel']);
});

test('conferência pré-publicação (textos 2026-12-02): com o áudio ligado, a transcrição precisa usar a OpenAI', () => {
    const OUTRO = { ...DESLIGADA, transcricao: { provedorOpenAi: false, origemOficial: true } };
    const OUTRA_ORIGEM = { ...DESLIGADA, transcricao: { provedorOpenAi: true, origemOficial: false } };
    assert.deepEqual(falhas({ ...BOM, WHATSAPP_ATENDIMENTO_AUDIO: 'true' }, OUTRO), ['whatsapp-audio-transcricao'], 'chave ligada e provedor diferente da OpenAI');
    assert.deepEqual(falhas({ ...BOM, ...MODELO, WHATSAPP_ATENDIMENTO_AUDIO: 'true' }, OUTRO), ['whatsapp-audio-transcricao'], 'também com o modelo de conversa ligado e aprovado');
    assert.deepEqual(falhas({ ...BOM, WHATSAPP_ATENDIMENTO_AUDIO: 'true' }), [], 'chave ligada e provedor OpenAI');
    // r2 (Astra r1, P1): provedor OpenAI apontado para outra origem HTTPS reprova, com ou sem o modelo de conversa.
    assert.deepEqual(falhas({ ...BOM, WHATSAPP_ATENDIMENTO_AUDIO: 'true' }, OUTRA_ORIGEM), ['whatsapp-audio-transcricao'], 'chave ligada e outra origem');
    assert.deepEqual(falhas({ ...BOM, ...MODELO, WHATSAPP_ATENDIMENTO_AUDIO: 'true' }, OUTRA_ORIGEM), ['whatsapp-audio-transcricao'], 'outra origem com o modelo ligado');
    for (const desligada of [undefined, '', 'false', 'TRUE', '1', ' true'])
        for (const ia of [OUTRO, OUTRA_ORIGEM])
            assert.deepEqual(falhas({ ...BOM, WHATSAPP_ATENDIMENTO_AUDIO: desligada }, ia), [], `sem a chave (${JSON.stringify(desligada)}) a transcrição não é exigida`);
});

test('conferência pré-publicação: o resultado não carrega valores do ambiente', () => {
    const segredo = 'sk-valor-que-nao-pode-vazar';
    const saida = JSON.stringify(conferirPublicacao({ ...BOM, WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO: segredo, CONVITES_OPENAI_API_KEY: segredo }, DESLIGADA));
    assert.ok(!saida.includes(segredo));
});

test('conferência pré-publicação (textos 2026-12-10, A3): importação ligada exige eliminação; envio externo só para a OpenAI', () => {
    const RETENCAO = { IMPORTACAO_RETENCAO_EMBUTIDA: 'on' };
    const ia = (importacao: Partial<typeof IMPORTACAO_OK>) => ({ ...DESLIGADA, importacao: { ...IMPORTACAO_OK, ...importacao } });
    assert.deepEqual(falhas({ ...BOM, ...RETENCAO }, ia({})), [], 'ligada, eliminação ligada, OpenAI oficial');
    assert.deepEqual(falhas(BOM, ia({ ligada: false, envioExterno: false, provedorOpenAi: false, origemOficial: false })), [], 'desligada e sem envio externo não exige nada');
    // Com a importação desligada, a leitura do modelo de contrato e da tabela de preços ainda envia o arquivo: destino conferido.
    assert.deepEqual(falhas(BOM, ia({ ligada: false, provedorOpenAi: false })), ['documento-externo-destino'], 'desligada, envio externo, outro provedor');
    assert.deepEqual(falhas(BOM, ia({ ligada: false, origemOficial: false })), ['documento-externo-destino'], 'desligada, envio externo, outra origem');
    for (const retencao of [undefined, '', 'true', 'ON', ' on'])
        assert.deepEqual(falhas({ ...BOM, IMPORTACAO_RETENCAO_EMBUTIDA: retencao }, ia({})), ['importacao-eliminacao'], `retenção ${JSON.stringify(retencao)}`);
    assert.deepEqual(falhas({ ...BOM, ...RETENCAO }, ia({ provedorOpenAi: false })), ['documento-externo-destino'], 'outro provedor');
    assert.deepEqual(falhas({ ...BOM, ...RETENCAO }, ia({ origemOficial: false })), ['documento-externo-destino'], 'outra origem');
    assert.deepEqual(falhas({ ...BOM, ...RETENCAO }, ia({ envioExterno: false, provedorOpenAi: false, origemOficial: false })), [], 'sem envio externo nenhum documento sai');
    // A importação ligada não reprova mais o item do assistente (D-IMP-3: em todos os planos).
    assert.ok(!falhas({ ...BOM, ...RETENCAO }, ia({})).includes('assistente'));
    // A integração da importação passa com a eliminação automática ligada.
    assert.deepEqual(falhas({ ...BOM, ...RETENCAO, CONTRACT_IMPORT_INTEGRATION_ENABLED: 'true' }, ia({})), []);
});
