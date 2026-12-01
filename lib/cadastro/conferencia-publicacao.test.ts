import assert from 'node:assert/strict';
import test from 'node:test';
import { conferirPublicacao } from './conferencia-publicacao.ts';

const BOM = {
    CONVITES_IA_ENABLED: 'true', CONVITES_IA_PROVIDER: 'openai', WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO: 'regras',
    WHATSAPP_ATENDIMENTO_CANAL_ENVIO: 'meta', IDENTIDADE_OTP_PROVIDER: 'whatsapp_cloud',
    SITE_RAZAO_SOCIAL: 'Demerzel Labs Ltda.', SITE_CNPJ: '69.938.612/0001-26',
};
const DESLIGADA = { capacidadeForaDaContratacaoAtiva: false };
const falhas = (env: Record<string, string | undefined>, ia = DESLIGADA) => conferirPublicacao(env, ia).filter((i) => !i.ok).map((i) => i.id);

test('conferência pré-publicação: configuração coerente com o texto passa', () => {
    assert.deepEqual(falhas(BOM), []);
    assert.deepEqual(falhas({ ...BOM, CONVITES_IA_ENABLED: undefined, CONVITES_IA_PROVIDER: undefined }), [], 'convites com IA desligados não dependem do provedor');
});

test('conferência pré-publicação: cada afirmação falsa do texto reprova o item correspondente', () => {
    assert.deepEqual(falhas({ ...BOM, CONVITES_IA_PROVIDER: undefined }), ['convites-provedor'], 'provedor ausente cai no Gemini');
    assert.deepEqual(falhas({ ...BOM, CONVITES_IA_PROVIDER: 'gemini' }), ['convites-provedor']);
    assert.deepEqual(falhas({ ...BOM, WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO: 'modelo' }), ['whatsapp-ia']);
    assert.deepEqual(falhas({ ...BOM, WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO: 'R6-2026-11-03-ata12' }), ['whatsapp-ia']);
    assert.deepEqual(falhas(BOM, { capacidadeForaDaContratacaoAtiva: true }), ['assistente-importacao'], 'flags lidas em lib/inteligencia/flags.ts');
    assert.deepEqual(falhas({ ...BOM, CONTRACT_IMPORT_INTEGRATION_ENABLED: 'true' }), ['importacao-integracao']);
    assert.deepEqual(falhas({ ...BOM, WHATSAPP_ATENDIMENTO_CANAL_ENVIO: undefined }), ['whatsapp-canal-meta'], 'sem a variável o código envia pela Gupshup');
    assert.deepEqual(falhas({ ...BOM, WHATSAPP_ATENDIMENTO_CANAL_ENVIO: 'gupshup' }), ['whatsapp-canal-meta']);
    assert.deepEqual(falhas({ ...BOM, IDENTIDADE_OTP_PROVIDER: 'gupshup' }), ['otp-meta']);
    assert.deepEqual(falhas({ ...BOM, IDENTIDADE_OTP_PROVIDER: undefined }), ['otp-meta']);
    assert.deepEqual(falhas({ ...BOM, GUPSHUP_OTP_ENABLED: 'true' }), ['otp-meta']);
    assert.deepEqual(falhas({ ...BOM, SITE_RAZAO_SOCIAL: 'Mary Marra Menegaz – EPP' }), ['site-responsavel']);
    assert.deepEqual(falhas({ ...BOM, SITE_CNPJ: '20.119.900/0001-60' }), ['site-responsavel']);
});

test('conferência pré-publicação: o resultado não carrega valores do ambiente', () => {
    const segredo = 'sk-valor-que-nao-pode-vazar';
    const saida = JSON.stringify(conferirPublicacao({ ...BOM, WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO: segredo, CONVITES_OPENAI_API_KEY: segredo }, DESLIGADA));
    assert.ok(!saida.includes(segredo));
});
