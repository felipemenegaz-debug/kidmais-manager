import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * F4a, especificação 11.B (testes estáticos, sem banco). O varredor (`scripts/contratos/inventario-f4a.cjs`) lê o código
 * com o parser do TypeScript, monta cada SQL (literais, `${}`, `+`, condicionais e constantes do arquivo) e lista:
 * 11.B.1 escritores de `pre_reserva_recebimentos` e quem os chama; 11.B.2 cancelamentos de contrato; 11.B.3 editores de
 * catálogo (`FOR UPDATE` / `FOR NO KEY UPDATE`, também condicionais e `OF <apelido>`) e o que esperam depois da trava;
 * 11.B.5 ordem data → habilitação. Item novo em qualquer inventário reprova: volta ao plano (não basta incluir aqui).
 * A cobertura por FK (11.B.4) é do teste PG.
 */
const exigir = createRequire(import.meta.url);
type Item = { arquivo: string; funcao: string; linha: number; modo: string; tabela: string; op: string; chama: string; corpo: string; onde: string; espera: string };
type Resultado = { travasCatalogo: Item[]; naoResolvidas: Item[]; escritasRecebimento: Item[]; chamadasRecebimento: Item[]; cancelamentos: Item[] };
const inv = exigir('../../../scripts/contratos/inventario-f4a.cjs') as {
    analisar(o: { raiz: string; catalogo: string[] }): Resultado;
    esperasAposTravasDoCatalogo(r: Resultado, o: { raiz: string }): Item[];
    inversoesDataHabilitacao(o: { raiz: string }): Item[];
};
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** Tabelas que a F4 trava `FOR KEY SHARE` (lidas de `fontes.ts`) e as duas que a F4 lê sem pré-trava (11.B.3/11.B.4). */
function catalogoDaF4(raiz = RAIZ): string[] {
    const fontes = readFileSync(path.join(raiz, 'lib/contratos/reservas/fontes.ts'), 'utf8');
    const share = [...fontes.matchAll(/\bshare\(\s*'([a-z_]+)'/g)].map(m => m[1]);
    return [...new Set([...share, 'agenda_saloes', 'empresa_regras_pagamento'])].sort();
}

const CATALOGO_ESPERADO = ['adicionais', 'agenda_saloes', 'buffet_categorias', 'buffet_itens', 'configuracao_agenda', 'empresa_regras_pagamento',
    'pacotes', 'precos_adicional', 'precos_pacote', 'regras_desconto_pacote', 'tabelas_preco'];

/** Editores conferidos no plano (11.B.3). `arquivo#função#modo#tabela`. */
const EDITORES_DO_CATALOGO = [
    'lib/agenda/configuracao-unidade-anterior-73959dc7.ts#horarioProprio#UPDATE#configuracao_agenda',
    'lib/agenda/configuracao-unidade-anterior-73959dc7.ts#travarSaloesDoEscopo#NO KEY UPDATE#agenda_saloes',
    'lib/agenda/configuracao-unidade.ts#horarioProprio#UPDATE#configuracao_agenda',
    'lib/agenda/configuracao-unidade.ts#travarSaloesDoEscopo#NO KEY UPDATE#agenda_saloes',
    'lib/agenda/salao-apresentacao.ts#travarSalao#UPDATE#agenda_saloes',
    'lib/comercial/adicionais-admin.ts#excluirAdicionalAdmin#UPDATE#adicionais',
    'lib/comercial/adicionais-admin.ts#salvarAdicionalAdmin#UPDATE#adicionais',
    // 28/12/2026: desconto de uma data. Trava só as linhas da mesma data, depois da trava da empresa; não espera outra linha.
    'lib/comercial/descontos-data-admin.ts#salvarDescontoDataAdmin#UPDATE#regras_desconto_pacote',
    'lib/comercial/descontos-dia-admin.ts#linhasDaTela#UPDATE#regras_desconto_pacote',
    'lib/comercial/pacote-precos.ts#travarCorrente#UPDATE#tabelas_preco',
    'lib/comercial/pacotes-admin.ts#buscar#UPDATE#pacotes',
    'lib/comercial/regras-pagamento-admin.ts#linhaDaEmpresa#UPDATE#empresa_regras_pagamento',
    'lib/comercial/tabelas-preco-admin.ts#incluirPrecoPacoteAdmin#UPDATE#tabelas_preco',
    'lib/comercial/tabelas-preco-admin.ts#publicarTabelaPrecoAdmin#UPDATE#tabelas_preco',
    'lib/comercial/tabelas-preco-admin.ts#travarTabelaRascunho#UPDATE#tabelas_preco',
];

/** 11.B.1: quem escreve `pre_reserva_recebimentos`. `arquivo#função#operação`. */
const ESCRITORES_DO_RECEBIMENTO = [
    'lib/pre-reserva/confirmacao.ts#confirmarSinal#INSERT',
    'lib/pre-reserva/destinacao.ts#destinarSinalFormalizado#UPDATE',
    'lib/pre-reserva/destinacao.ts#encerrarGarantia#UPDATE',
    'lib/pre-reserva/destinacao.ts#reverterCreditoPorAditivo#UPDATE',
    'lib/pre-reserva/destinacao.ts#reverterCreditoSemBaixa#UPDATE',
    'lib/pre-reserva/devolucao.ts#assumirDevolucao#UPDATE',
    'lib/pre-reserva/devolucao.ts#confirmarDevolucao#UPDATE',
];

/** 11.B.1: chamadas a esses escritores (importados de `pre-reserva/`). `arquivo#função#chama`. */
const CHAMADAS_AO_RECEBIMENTO = [
    'app/api/admin/fechamentos/[fechamentoId]/confirmar-sinal/route.ts#POST#confirmarSinal',
    'app/api/admin/pre-reserva/devolucoes/assumir/route.ts#POST#assumirDevolucao',
    'app/api/admin/pre-reserva/devolucoes/baixar/route.ts#POST#confirmarDevolucao',
    'lib/contratos/services/administrativo.service.ts#cancelarContratacaoInicial#encerrarGarantia',
    'lib/contratos/services/cancelamento.service.ts#cancelarContratacaoDaFesta#reverterCreditoSemBaixa',
    'lib/contratos/services/fluxo-publico.ts#promoverVigencia#reverterCreditoPorAditivo',
    'lib/fechamentos/services/revisao-comercial.service.ts#executar#encerrarGarantia',
    'lib/festas/formalizacao.ts#garantirFestaFormalizada#destinarSinalFormalizado',
    'lib/oportunidades/service.ts#perder#encerrarGarantia',
    'lib/pre-reserva/desistencia.ts#desistirDaGarantia#encerrarGarantia',
];

/** 11.B.2 / 4.6: todo `UPDATE contratos SET status = 'CANCELADO'` encerra a reserva na mesma função, salvo estas. */
const CANCELAMENTOS = [
    'lib/contratos/services/administrativo.service.ts#cancelarContratacaoInicial',
    'lib/contratos/services/cancelamento.service.ts#cancelarContratacaoDaFesta',
    'lib/oportunidades/service.ts#perder',
];
const CANCELAMENTO_SEM_RESERVA: Record<string, string> = {
    // Contrato já ASSINADO: a reserva já foi CONVERTIDA no aceite (4.6).
    'lib/contratos/services/cancelamento.service.ts#cancelarContratacaoDaFesta': 'contrato assinado; reserva convertida',
};

/** 11.B.5: inversões data → habilitação que existem hoje e ficam (FOR SHARE compatível com o da F4). */
const INVERSOES_CONHECIDAS = ['lib/pre-reserva/confirmacao.ts#confirmarSinal', 'lib/pre-reserva/meu-pedido.ts#prepararOferta'];

const ordenado = (xs: Iterable<string>) => [...new Set(xs)].sort();

function varrer(raiz: string, catalogo: string[]) {
    return inv.analisar({ raiz, catalogo });
}

test('F4a 11.B.3: catálogo da F4 lido de fontes.ts', () => {
    assert.deepEqual(catalogoDaF4(), CATALOGO_ESPERADO);
});

test('F4a 11.B: inventários do código atual batem com o plano', () => {
    const r = varrer(RAIZ, catalogoDaF4());
    assert.deepEqual(r.naoResolvidas, [], 'trava de escrita sem tabela resolvida: o varredor precisa entender o SQL');
    assert.deepEqual(ordenado(r.travasCatalogo.map((t: Item) => `${t.arquivo}#${t.funcao}#${t.modo}#${t.tabela}`)), ordenado(EDITORES_DO_CATALOGO),
        'editor de catálogo novo ou sumido: conferir no plano (11.B.3) antes de mudar a lista');
    assert.deepEqual(inv.esperasAposTravasDoCatalogo(r, { raiz: RAIZ }), [],
        'editor de catálogo segura a linha e espera data, fechamento, contrato ou recebimento: parar e voltar ao plano');
    assert.deepEqual(ordenado(r.escritasRecebimento.map((e: Item) => `${e.arquivo}#${e.funcao}#${e.op}`)), ordenado(ESCRITORES_DO_RECEBIMENTO),
        'escritor de pre_reserva_recebimentos fora da tabela do plano (11.B.1)');
    assert.deepEqual(ordenado(r.chamadasRecebimento.map((c: Item) => `${c.arquivo}#${c.funcao}#${c.chama}`)), ordenado(CHAMADAS_AO_RECEBIMENTO),
        'chamada nova a escritor do recebimento (11.B.1)');
    assert.deepEqual(ordenado(r.cancelamentos.map((c: Item) => `${c.arquivo}#${c.funcao}`)), ordenado(CANCELAMENTOS),
        'cancelamento de contrato novo (11.B.2)');
    for (const c of r.cancelamentos) {
        const chave = `${c.arquivo}#${c.funcao}`;
        const encerra = /\bencerrarReservaPorCancelamento\s*\(/.test(c.corpo);
        assert.equal(encerra, !(chave in CANCELAMENTO_SEM_RESERVA), `${chave}: encerrar a reserva na mesma transação (4.6)`);
    }
});

test('F4a 11.B.5: inversões data → habilitação só as conhecidas; a F4 pega pré-travas antes da data', () => {
    assert.deepEqual(ordenado(inv.inversoesDataHabilitacao({ raiz: RAIZ }).map((i: Item) => `${i.arquivo}#${i.funcao}`)), ordenado(INVERSOES_CONHECIDAS));
    const pre = readFileSync(path.join(RAIZ, 'lib/contratos/reservas/pre-travas.ts'), 'utf8');
    const corpo = pre.slice(pre.indexOf('export async function travarFontesDaCriacao'));
    const pos = ['lerFechamentoDaReserva(', 'travarSinal(', 'travarCatalogo(', 'kidmais062_travar_habilitacao'].map(m => corpo.indexOf(m));
    assert.ok(pos.every(p => p >= 0) && pos.every((p, i) => i === 0 || p > pos[i - 1]), 'ordem: fechamento → sinal → catálogo → habilitação');
    const lib = readFileSync(path.join(RAIZ, 'lib/contratos/reservas/liberacao.ts'), 'utf8');
    assert.equal(lib.match(/adquirirLockConfirmacaoAgenda\(/g)?.length, 1, 'D(X) só em destinoConferido');
    assert.match(lib, /async function destinoConferido\(tx: DbExecutor, ctx: Extract<ContextoReserva, \{ modo: 'HABILITADA' \}>[^)]*\) \{\n\s*await adquirirLockConfirmacaoAgenda\(ctx\.f\.data, tx\);/);
    for (const nome of ['renovarReservaNoTx', 'reservarHorarioNoTx']) {
        const f = lib.slice(lib.indexOf(`export async function ${nome}`));
        assert.ok(f.indexOf('criacaoHabilitada(') >= 0 && f.indexOf('criacaoHabilitada(') < f.indexOf('destinoConferido('), `${nome}: pré-travas antes de D(X)`);
    }
    const planejar = lib.slice(lib.indexOf('export async function planejarReservaDaLiberacao'), lib.indexOf('async function destinoConferido'));
    assert.match(planejar, /preTravasDaReserva\(/);
    assert.doesNotMatch(planejar, /adquirirLockConfirmacaoAgenda|destinoConferido\(/);
    // Aceite: A1 (lerFontesDoAceite) trava catálogo sem data; só A2 (conferirDestinoDoAceite) pega D(X), depois.
    const aceite = readFileSync(path.join(RAIZ, 'lib/contratos/reservas/aceite.ts'), 'utf8');
    const a1 = aceite.slice(aceite.indexOf('export async function lerFontesDoAceite'), aceite.indexOf('export async function destinoPrevistoDoAceite'));
    assert.match(a1, /travarCatalogo\(/);
    assert.doesNotMatch(a1, /adquirirLockConfirmacaoAgenda\(|kidmais:agenda:/);
    assert.equal(aceite.match(/adquirirLockConfirmacaoAgenda\(/g)?.length, 1, 'aceite: D(X) só em conferirDestinoDoAceite');
    assert.match(aceite, /export async function conferirDestinoDoAceite\([^)]*\{[^)]*\}\) \{\n\s*if \(!aceite\) return;\n\s*await adquirirLockConfirmacaoAgenda\(aceite\.f\.data, tx\);/);
    for (const outro of ['encerrar.ts', 'gravar.ts', 'simular.ts', 'fontes.ts', 'pre-travas.ts', 'proprias.ts'])
        assert.doesNotMatch(readFileSync(path.join(RAIZ, 'lib/contratos/reservas', outro), 'utf8'), /adquirirLockConfirmacaoAgenda\(|kidmais:agenda:/, `${outro} não pega data`);
});

/** Mini-repositório num diretório temporário: cada mutante precisa ser pego pelo varredor. */
function miniRepo(arquivos: Record<string, string>) {
    const raiz = mkdtempSync(path.join(tmpdir(), 'f4a-inventario-'));
    for (const [rel, texto] of Object.entries(arquivos)) {
        mkdirSync(path.dirname(path.join(raiz, rel)), { recursive: true });
        writeFileSync(path.join(raiz, rel), texto);
    }
    return raiz;
}
const CAT = ['pacotes', 'tabelas_preco', 'agenda_saloes'];

test('F4a 11.B mutantes: editor condicional, OF <apelido>, constante e espera depois da trava', () => {
    const raiz = miniRepo({
        'lib/comercial/cond.ts': "export async function buscarPacote(tx: any, id: string, travar = true) {\n  return tx.query(`SELECT * FROM pacotes WHERE id = $1${travar ? ' FOR UPDATE' : ''}`, [id]);\n}\n",
        'lib/comercial/of.ts': "export async function comFechamento(tx: Item) {\n  await tx.query(`SELECT p.id FROM fechamentos f JOIN pacotes p ON p.id = f.pacote_id FOR UPDATE OF p`);\n}\n",
        'lib/comercial/constante.ts': "const TRAVA = 'FOR NO KEY UPDATE';\nexport async function salao(tx: any, travar: boolean) {\n  const modo = travar ? 'FOR UPDATE' : '';\n  await tx.query(`SELECT * FROM agenda_saloes ${TRAVA}`);\n  await tx.query('SELECT * FROM tabelas_preco ' + modo);\n}\n",
        'lib/comercial/espera.ts': "import { adquirirLockConfirmacaoAgenda } from '../agenda/x';\nexport async function editar(tx: Item) {\n  await tx.query('SELECT 1 FROM pacotes WHERE id = $1 FOR UPDATE');\n  await adquirirLockConfirmacaoAgenda('2027-01-01', tx);\n}\n",
        'lib/comercial/chamador.ts': "import { buscarPacote } from './cond';\nexport async function salvar(tx: Item) {\n  await buscarPacote(tx, 'x');\n  await tx.query('SELECT 1 FROM fechamentos WHERE id = $1 FOR UPDATE');\n}\n",
        'lib/comercial/solto.ts': "export async function solto(tx: any, tabela: string) {\n  await tx.query(`SELECT 1 FROM ${tabela} FOR UPDATE`);\n}\n",
    });
    try {
        const r = varrer(raiz, CAT);
        assert.deepEqual(ordenado(r.travasCatalogo.map((t: Item) => `${t.arquivo}#${t.funcao}#${t.modo}#${t.tabela}`)), ordenado([
            'lib/comercial/cond.ts#buscarPacote#UPDATE#pacotes',
            'lib/comercial/of.ts#comFechamento#UPDATE#pacotes',
            'lib/comercial/constante.ts#salao#NO KEY UPDATE#agenda_saloes',
            'lib/comercial/constante.ts#salao#UPDATE#tabelas_preco',
            'lib/comercial/espera.ts#editar#UPDATE#pacotes',
        ]));
        assert.deepEqual(r.naoResolvidas.map((n: Item) => `${n.arquivo}#${n.funcao}`), ['lib/comercial/solto.ts#solto']);
        assert.deepEqual(ordenado(inv.esperasAposTravasDoCatalogo(r, { raiz }).map((e: Item) => `${e.onde}#${e.espera}`)), ordenado([
            'lib/comercial/espera.ts#editar#data',
            'lib/comercial/chamador.ts#salvar#fechamento/contrato/recebimento',
        ]));
    } finally { rmSync(raiz, { recursive: true, force: true }); }
});

test('F4a 11.B mutantes: escritor do recebimento, chamada importada, homônimo local, cancelamento e inversão', () => {
    const raiz = miniRepo({
        'lib/pre-reserva/novo.ts': "export async function zerarRecebimento(tx: Item) {\n  await tx.query(`UPDATE pre_reserva_recebimentos SET valor = 0`);\n}\n",
        'lib/contratos/usa.ts': "import { zerarRecebimento } from '../pre-reserva/novo';\nexport async function usar(tx: Item) { await zerarRecebimento(tx); }\n",
        'components/Homonimo.tsx': "function zerarRecebimento() { return 1; }\nexport function Tela() { zerarRecebimento(); return null; }\n",
        'lib/contratos/cancela.ts': "export async function cancelar(tx: Item) {\n  await tx.query(`UPDATE contratos c SET \"status\" = 'CANCELADO' WHERE c.id = $1`);\n}\nexport async function cancelarCerto(tx: Item) {\n  await tx.query(\"UPDATE public.contratos SET status='CANCELADO'\");\n  await encerrarReservaPorCancelamento(tx);\n}\ndeclare function encerrarReservaPorCancelamento(tx: Item): Promise<void>;\n",
        'lib/agenda/inverte.ts': "export async function inverte(tx: Item) {\n  await adquirirLockConfirmacaoAgenda('2027-01-01', tx);\n  await tx.query('SELECT public.kidmais062_travar_habilitacao($1)');\n}\nexport async function certa(tx: Item) {\n  await tx.query('SELECT public.kidmais062_travar_habilitacao($1)');\n  await adquirirLockConfirmacaoAgenda('2027-01-01', tx);\n}\ndeclare function adquirirLockConfirmacaoAgenda(d: string, tx: any): Promise<void>;\n",
    });
    try {
        const r = varrer(raiz, CAT);
        assert.deepEqual(r.escritasRecebimento.map((e: Item) => `${e.arquivo}#${e.funcao}#${e.op}`), ['lib/pre-reserva/novo.ts#zerarRecebimento#UPDATE']);
        assert.deepEqual(r.chamadasRecebimento.map((c: Item) => `${c.arquivo}#${c.funcao}#${c.chama}`), ['lib/contratos/usa.ts#usar#zerarRecebimento']);
        const cancel = Object.fromEntries(r.cancelamentos.map((c: Item) => [c.funcao, /\bencerrarReservaPorCancelamento\s*\(/.test(c.corpo)]));
        assert.deepEqual(cancel, { cancelar: false, cancelarCerto: true });
        assert.deepEqual(inv.inversoesDataHabilitacao({ raiz }).map((i: Item) => `${i.arquivo}#${i.funcao}`), ['lib/agenda/inverte.ts#inverte']);
    } finally { rmSync(raiz, { recursive: true, force: true }); }
});
