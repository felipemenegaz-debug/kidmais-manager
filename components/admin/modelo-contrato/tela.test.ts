import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as conteudoMod from '../../../lib/contratos/modelo-empresa/conteudo.ts';
import * as contratadaMod from '../../../lib/contratos/modelo-empresa/contratada.ts';
import * as edicaoMod from '../../../lib/contratos/modelo-empresa/edicao.ts';
import * as fixosMod from '../../../lib/contratos/modelo-empresa/valores-fixos.ts';
import * as compatibilidadePjMod from '../../../lib/contratos/modelo-empresa/compatibilidade-pj.ts';
import { CAMPOS_CONTRATO, CAMPOS_IDENTIFICACAO } from '../../../lib/contratos/modelo-empresa/campos.ts';
import type { ConteudoModelo } from '../../../lib/contratos/modelo-empresa/conteudo.ts';
import * as controleMod from './controleSalvamento.ts';
import * as protegerMod from './protegerSaida.ts';
import * as emUsoMod from './emUso.ts';
import * as esqueletoMod from '../../../lib/contratos/modelo-empresa/esqueleto.ts';
import { achar, carregarComponente, cssFalso, elementos, texto, tique, type Elemento } from '../teste-componente.ts';

/**
 * Tela do modelo de contrato dirigida de verdade (hooks isolados, fetch controlado), cenários da revisão do código pelo
 * Astra (28/10/2026): P2-1 resposta de salvamento de um rascunho não contamina outro; P2-2 ler/reler abre com a
 * contratada efetiva (GET depois da leitura); P2-3 "Inserir" fora da edição não reaproveita seleção antiga.
 */
function Botao(props: { children?: unknown }) { return props.children; }
const Partes = {
  BlocoIdentificacao: function BlocoIdentificacao() {}, ClausulaLeitura: function ClausulaLeitura() {}, ContadorPublicar: function ContadorPublicar() {},
  EstadoSalvamento: function EstadoSalvamento() {}, ListaValoresFixos: function ListaValoresFixos() {}, PainelObrigatorios: function PainelObrigatorios() {}, AvisoPendencias: function AvisoPendencias() {},
};

const D1 = (titulo: string): ConteudoModelo => ({
  titulo, contratada: { nome: 'Buffet do Modelo', documento: '', endereco: '', representante: '' }, preambulo: [], observacoes: [], cidadeAssinatura: 'Goiânia/GO',
  clausulas: [
    { titulo: 'Objeto', texto: 'Festa {{festa.pacote}} em {{festa.data}}, das {{festa.inicio}} às {{festa.fim}}, {{festa.convidados}} convidados.' },
    { titulo: 'Valor', texto: 'Total de {{valor.total}}, {{pagamento.condicao}}.' },
  ],
});
const PERFIL = { versao: 3, razao_social: 'Buffet Perfil Ltda', cnpj: '11222333000181', sede_cep: '74000000', sede_logradouro: 'Rua A', sede_numero: '1', sede_sem_numero: false, sede_complemento: null, sede_bairro: 'Centro', sede_cidade: 'Goiânia', sede_uf: 'GO' };
const rascunho = (id: string, nome: string, versao: number, comContratada = true) => ({
  id, situacao: 'RASCUNHO', arquivoNome: nome, versao, avisos: [], revisao: { conteudo: D1(`Contrato ${nome}`), avisos: [] },
  contratadaEfetiva: comContratada ? contratadaMod.comporContratada({ ...PERFIL, razao_social: `Buffet ${nome} Ltda` }, D1('x')) : undefined,
});
const PAINEL = {
  migracaoPendente: false, ativo: null, versoes: [], perfilVersaoAtual: null, identificacao: CAMPOS_IDENTIFICACAO,
  campos: CAMPOS_CONTRATO.map(({ chave, rotulo, grupo, exemplo }) => ({ chave, rotulo, grupo, exemplo })),
  rascunhos: [{ id: 'A', arquivoNome: 'a.pdf', criadoEm: '2026-10-28T10:00:00Z' }, { id: 'B', arquivoNome: 'b.pdf', criadoEm: '2026-10-28T11:00:00Z' }],
};

type Pedido = { url: string; metodo: string; corpo: unknown; responder(dados: unknown, status?: number): void; responderCom(r: Response): void; falhar(e: unknown): void };
function montar(props: object = {}) {
  const pedidos: Pedido[] = [];
  const adminFetch = (url: string, init: RequestInit = {}) => new Promise<Response>((resolver, rejeitar) => {
    pedidos.push({
      url, metodo: init.method ?? 'GET', corpo: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
      responder: (dados, status = 200) => resolver(Response.json(status < 300 ? { ok: true, data: dados } : { ok: false, erro: String(dados) }, { status })),
      responderCom: (r: Response) => resolver(r),
      // Falha de rede numa leitura: o adminFetch relança o erro nativo com `tipo: 'REDE'` (lib/http/admin-fetch.ts).
      falhar: (e: unknown) => rejeitar(e),
    });
  });
  const g = globalThis as Record<string, unknown>;
  g.document ??= { addEventListener() {}, removeEventListener() {} };
  const abertos: string[] = [];
  const dialogos: Array<{ titulo: string; mensagem: string }> = [];
  g.window = { addEventListener() {}, removeEventListener() {}, location: { origin: 'http://x', pathname: '/', search: '' }, open: (u: string) => { abertos.push(u); } };
  const m = carregarComponente('components/admin/ModeloContrato.tsx', {
    'next/navigation': { useRouter: () => ({ push() {} }) },
    '@/components/JanelaConfirmacao': { dialogo: { confirmar: async (titulo: string, mensagem: string, executar: () => Promise<unknown>) => { dialogos.push({ titulo, mensagem }); await executar(); return true; } } },
    './modelo-contrato/emUso': emUsoMod,
    '@/lib/http/admin-fetch': { adminFetch },
    '@/lib/contratos/modelo-empresa/conteudo': conteudoMod, '@/lib/contratos/modelo-empresa/contratada': contratadaMod,
    // Entrega B: aviso "Não serve para cliente pessoa jurídica" (função pura, módulo real).
    '@/lib/contratos/modelo-empresa/compatibilidade-pj': compatibilidadePjMod,
    '@/lib/contratos/modelo-empresa/edicao': edicaoMod, '@/lib/contratos/modelo-empresa/valores-fixos': fixosMod,
    // Contagem dos trechos "[escreva aqui …]" no topo (08/12/2026): módulo real.
    '@/lib/contratos/modelo-empresa/esqueleto': esqueletoMod,
    './modelo-contrato/controleSalvamento': controleMod, './modelo-contrato/protegerSaida': protegerMod, './modelo-contrato/partes': Partes,
    './workspace.module.css': cssFalso, './importacao-tabela.module.css': cssFalso, './modelo-contrato.module.css': cssFalso,
    './AdminPrimaryButton': { AdminPrimaryButton: Botao }, './importacao-tabela': { mensagemAviso: (a: string) => a },
  });
  let arvore: unknown = m.render('default', props);
  const tela = {
    pedidos, abertos, dialogos,
    get arvore() { return arvore; },
    async atualizar() { for (let i = 0; i < 4; i++) { arvore = m.render('default', props); m.efeitos(); await tique(); } arvore = m.render('default', props); return arvore; },
    ultimo(metodo: string, url?: string) {
      const p = [...pedidos].reverse().find((x) => x.metodo === metodo && (url === undefined || x.url === url));
      assert(p, `pedido ${metodo} ${url ?? ''} não feito`);
      return p;
    },
    botao(rotulo: string | RegExp) { return achar(arvore, 'button', rotulo); },
    parte<T extends keyof typeof Partes>(nome: T) { return elementos(arvore).find((e) => e.type === Partes[nome]) as Elemento | undefined; },
    badge() { return texto(elementos(arvore).find((e) => e.props?.className === 'badge')); },
  };
  return tela;
}
const clicar = (e: Elemento) => (e.props.onClick as (evento: { currentTarget: Elemento }) => void)({ currentTarget: e });

async function abrirDoPainel(t: ReturnType<typeof montar>, id: 'A' | 'B', versao: number) {
  await t.atualizar();
  const i = PAINEL.rascunhos.findIndex((r) => r.id === id);
  clicar(elementos(t.arvore).filter((e) => e.type === 'button' && texto(e) === 'Continuar revisão')[i]);
  await t.atualizar();
  t.ultimo('GET', `/api/admin/configuracoes/modelo-contrato/${id}`).responder(rascunho(id, `${id.toLowerCase()}.pdf`, versao));
  await t.atualizar();
}

test('P2-1: resposta do Salvar de A chega depois de abrir B → não muda B (nome, versão, contratada, salvo)', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato').responder(PAINEL);
  await abrirDoPainel(t, 'A', 4);
  assert.equal(t.badge(), 'a.pdf');
  (t.parte('BlocoIdentificacao')!.props.onCampo as (c: string, v: string) => void)('representante', 'Ana');
  await t.atualizar();
  clicar(t.botao('Salvar rascunho'));
  await t.atualizar();
  const patchA = t.ultimo('PATCH');
  assert.equal(patchA.url, '/api/admin/configuracoes/modelo-contrato/A');
  clicar(t.botao('Voltar a Documentos'));
  await t.atualizar();
  clicar(t.botao(/^Sair sem salvar/));
  await t.atualizar();
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato').responder?.(PAINEL);
  await abrirDoPainel(t, 'B', 7);
  assert.equal(t.badge(), 'b.pdf');
  (t.parte('BlocoIdentificacao')!.props.onCampo as (c: string, v: string) => void)('representante', 'Bia');
  await t.atualizar();
  assert.equal(t.parte('EstadoSalvamento')!.props.alterado, true);

  patchA.responder({ ...rascunho('A', 'a.pdf', 5), revisao: { conteudo: D1('Contrato a.pdf'), avisos: [], envioId: (patchA.corpo as { revisao: { envioId: string } }).revisao.envioId } });
  await t.atualizar();
  assert.equal(t.badge(), 'b.pdf', 'a tela continua em B');
  assert.equal(t.parte('EstadoSalvamento')!.props.alterado, true, 'B continua com alterações não salvas');
  assert.equal(t.parte('EstadoSalvamento')!.props.salvoEm, null);
  assert.equal((t.parte('BlocoIdentificacao')!.props.contratada as { valores: { nome: string } }).valores.nome, 'Buffet b.pdf Ltda');
  clicar(t.botao('Salvar rascunho'));
  await t.atualizar();
  const patchB = t.ultimo('PATCH');
  assert.equal(patchB.url, '/api/admin/configuracoes/modelo-contrato/B');
  assert.equal((patchB.corpo as { versao: number }).versao, 7, 'B salva com a própria versão');
  assert.equal((patchB.corpo as { revisao: { conteudo: { titulo: string } } }).revisao.conteudo.titulo, 'Contrato b.pdf');
  patchB.responder(rascunho('B', 'b.pdf', 8));
  await t.atualizar();
});

test('P2-2: ler um contrato abre pelo GET do rascunho, com a contratada efetiva e Publicar liberado', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato').responder(PAINEL);
  await t.atualizar();
  (achar(t.arvore, 'input').props.onChange as (e: unknown) => void)({ target: { files: [{ name: 'c.pdf' }] } });
  await t.atualizar();
  clicar(achar(t.arvore, Botao, 'Ler contrato'));
  await t.atualizar();
  t.ultimo('POST', '/api/admin/inteligencia/modelo-contrato').responder(rascunho('C', 'c.pdf', 2, false));
  await t.atualizar();
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato/C').responder(rascunho('C', 'c.pdf', 2));
  await t.atualizar();
  assert.equal((t.parte('BlocoIdentificacao')!.props.contratada as { estado: string }).estado, 'PERFIL');
  assert.equal(achar(t.arvore, Botao, 'Publicar modelo').props.disabled, false);
});

test('P2-3: seleção feita na edição não vale depois de "Concluir" nem em outra cláusula; Inserir pergunta a cláusula', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato').responder(PAINEL);
  await abrirDoPainel(t, 'A', 4);
  const textoAntes = () => (t.parte('BlocoIdentificacao') && elementos(t.arvore).filter((e) => e.type === Partes.ClausulaLeitura).map((e) => (e.props.clausula as { texto: string }).texto));
  const inserir = () => (t.parte('PainelObrigatorios')!.props.onInserir as (c: string) => void)('festa.data');
  const editar = async (i: number) => { clicar(elementos(t.arvore).filter((e) => e.type === 'button' && /^(Editar|Concluir)$/.test(texto(e)))[i]); await t.atualizar(); };
  const selecionar = async () => {
    const area = achar(t.arvore, 'textarea');
    (area.props.onSelect as (e: unknown) => void)({ currentTarget: { selectionStart: 0, selectionEnd: 5, value: area.props.value } });
    await t.atualizar();
  };

  await editar(0); await selecionar(); await editar(0); // seleciona e conclui
  const antes = textoAntes();
  inserir(); await t.atualizar();
  assert.match(texto(t.arvore), /Em qual cláusula inserir Data da festa\?/);
  assert.deepEqual(textoAntes(), antes, 'nada substituído');
  clicar(t.botao('Cancelar')); await t.atualizar();

  await editar(0); await selecionar(); await editar(1); // seleção na 1, edição passa para a 2
  inserir(); await t.atualizar();
  assert.match(texto(t.arvore), /Em qual cláusula inserir/);
  clicar(t.botao('Cancelar')); await t.atualizar();

  await editar(0); await selecionar(); // seleção na cláusula em edição: insere no cursor
  inserir(); await t.atualizar();
  const area = achar(t.arvore, 'textarea');
  assert.match(String(area.props.value), /^\{\{festa\.data\}\} \{\{festa\.pacote\}\}/);
});

// ── Rodada 3 (revisão Astra R2): toda resposta tardia de outra abertura é ignorada, não só a do Salvar ─────────────
const editarB = async (t: ReturnType<typeof montar>) => {
  (t.parte('BlocoIdentificacao')!.props.onCampo as (c: string, v: string) => void)('representante', 'Bia');
  await t.atualizar();
  assert.equal(t.parte('EstadoSalvamento')!.props.alterado, true);
};
async function irParaB(t: ReturnType<typeof montar>) {
  clicar(t.botao('Voltar a Documentos'));
  await t.atualizar();
  await abrirDoPainel(t, 'B', 7);
  assert.equal(t.badge(), 'b.pdf');
  await editarB(t);
}

test('R2: descarte de A confirmado, B aberto e editado antes da resposta → B continua aberto, com as alterações', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato').responder(PAINEL);
  await abrirDoPainel(t, 'A', 4);
  clicar(t.botao('Descartar rascunho'));
  await t.atualizar();
  const descarteA = t.ultimo('POST', '/api/admin/configuracoes/modelo-contrato/A');
  assert.deepEqual(descarteA.corpo, { acao: 'descartar' });
  await irParaB(t);
  descarteA.responder({ descartado: true });
  await t.atualizar();
  assert.equal(t.badge(), 'b.pdf', 'B não foi fechado');
  assert.equal(t.parte('EstadoSalvamento')!.props.alterado, true, 'alterações de B preservadas');
  assert.doesNotMatch(texto(t.arvore), /Rascunho descartado/);
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato').responder(PAINEL);
  await t.atualizar();
});

test('R2: prévia de A responde depois de abrir B → não abre o PDF de A nem troca a contratada de B (nem por null)', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato').responder(PAINEL);
  await abrirDoPainel(t, 'A', 4);
  clicar(t.botao('Prévia em PDF'));
  await t.atualizar();
  const previaA = t.ultimo('POST', '/api/admin/configuracoes/modelo-contrato/A');
  await irParaB(t);
  const contratadaB = t.parte('BlocoIdentificacao')!.props.contratada;
  // Prévia de A com impressão diferente (dispararia "Atualizar dados" na abertura antiga).
  const pedidosAntes = t.pedidos.length;
  const corpo = new Blob(['%PDF-1.4']);
  const resposta = new Response(corpo, { status: 200, headers: { 'X-Contratada-Sha256': 'f'.repeat(64), 'Content-Type': 'application/pdf' } });
  previaA.responderCom(resposta);
  await t.atualizar();
  const getsDeA = t.pedidos.slice(pedidosAntes).filter((p) => p.metodo === 'GET' && p.url.endsWith('/A'));
  for (const g of getsDeA) g.responder({ ...rascunho('A', 'a.pdf', 4), situacao: 'DESCARTADA', contratadaEfetiva: null });
  await t.atualizar();
  assert.equal(getsDeA.length, 0, 'nem consulta A');
  assert.deepEqual(t.abertos, [], 'PDF de A não é aberto sobre B');
  assert.equal(t.parte('BlocoIdentificacao')!.props.contratada, contratadaB, 'contratada de B intacta');
  assert.equal(t.badge(), 'b.pdf');
});

for (const ordem of ['B responde primeiro', 'A responde primeiro'] as const) {
  test(`R3: clicar A e depois B (${ordem}) → abre B, a última escolha`, async () => {
    const t = montar();
    await t.atualizar();
    t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato').responder(PAINEL);
    await t.atualizar();
    const continuar = () => elementos(t.arvore).filter((e) => e.type === 'button' && texto(e) === 'Continuar revisão');
    clicar(continuar()[0]);
    await t.atualizar();
    const getA = t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato/A');
    clicar(continuar()[1]);
    await t.atualizar();
    const getB = t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato/B');
    const [primeiro, segundo] = ordem === 'A responde primeiro'
      ? [() => getA.responder(rascunho('A', 'a.pdf', 4)), () => getB.responder(rascunho('B', 'b.pdf', 7))]
      : [() => getB.responder(rascunho('B', 'b.pdf', 7)), () => getA.responder(rascunho('A', 'a.pdf', 4))];
    primeiro();
    await t.atualizar();
    if (ordem === 'A responde primeiro') {
      assert.equal(t.badge(), '', 'A não abre: não é mais a última escolha');
      assert.equal(achar(t.arvore, 'main').props['aria-busy'], true, 'B segue pendente: a tela continua ocupada (Astra R4, P3)');
      assert.equal(achar(t.arvore, Botao, 'Ler contrato').props.disabled, true);
    }
    segundo();
    await t.atualizar();
    assert.equal(t.badge(), 'b.pdf');
  });
}

test('R3: ler C e, durante a leitura, abrir A → a leitura que termina depois não substitui A', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato').responder(PAINEL);
  await t.atualizar();
  (achar(t.arvore, 'input').props.onChange as (e: unknown) => void)({ target: { files: [{ name: 'c.pdf' }] } });
  await t.atualizar();
  clicar(achar(t.arvore, Botao, 'Ler contrato'));
  await t.atualizar();
  const leitura = t.ultimo('POST', '/api/admin/inteligencia/modelo-contrato');
  clicar(elementos(t.arvore).filter((e) => e.type === 'button' && texto(e) === 'Continuar revisão')[0]);
  await t.atualizar();
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato/A').responder(rascunho('A', 'a.pdf', 4));
  await t.atualizar();
  assert.equal(t.badge(), 'a.pdf');
  const antes = t.pedidos.length;
  leitura.responder(rascunho('C', 'c.pdf', 2, false));
  await t.atualizar();
  assert.equal(t.pedidos.slice(antes).some((p) => p.url.endsWith('/C')), false, 'nem busca C');
  assert.equal(t.badge(), 'a.pdf');
});

test('P3: a tela passa TODOS os valores fixos à lista (também os que têm sugestão)', () => {
  assert.match(readFileSync('components/admin/ModeloContrato.tsx', 'utf8'), /<ListaValoresFixos valoresFixos=\{fixos\} \/>/);
});

// ── Plano UX achados Frente C (rev. 3), A3: "Lendo o contrato com IA…" só durante a leitura pela IA ─────────────────
const LENDO = /Lendo o contrato com IA/;
const escolherArquivo = async (t: ReturnType<typeof montar>) => {
  (achar(t.arvore, 'input').props.onChange as (e: unknown) => void)({ target: { files: [{ name: 'c.pdf' }] } });
  await t.atualizar();
};

test('A3: abrir rascunho, prévia e descartar não mostram "Lendo"; ler mostra e o erro desliga', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato').responder(PAINEL);
  await t.atualizar();
  clicar(elementos(t.arvore).filter((e) => e.type === 'button' && texto(e) === 'Continuar revisão')[0]);
  await t.atualizar();
  assert.doesNotMatch(texto(t.arvore), LENDO, 'abrir rascunho pendente: sem "Lendo"');
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato/A').responder(rascunho('A', 'a.pdf', 4));
  await t.atualizar();
  clicar(t.botao('Prévia em PDF'));
  await t.atualizar();
  assert.doesNotMatch(texto(t.arvore), LENDO, 'prévia pendente: sem "Lendo"');
  t.ultimo('POST', '/api/admin/configuracoes/modelo-contrato/A').responder('falhou', 500);
  await t.atualizar();
  clicar(t.botao('Voltar a Documentos'));
  await t.atualizar();
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato').responder?.(PAINEL);
  await t.atualizar();
  await escolherArquivo(t);
  clicar(achar(t.arvore, Botao, 'Ler contrato'));
  await t.atualizar();
  assert.match(texto(t.arvore), LENDO, 'leitura pendente: mostra "Lendo"');
  t.ultimo('POST', '/api/admin/inteligencia/modelo-contrato').responder('A leitura falhou.', 500);
  await t.atualizar();
  assert.doesNotMatch(texto(t.arvore), LENDO, 'erro na leitura desliga');
});

test('A3: "Ler de novo" no ramo "Leitura não concluída" mostra "Lendo" até a resposta', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato').responder(PAINEL);
  await t.atualizar();
  clicar(elementos(t.arvore).filter((e) => e.type === 'button' && texto(e) === 'Continuar revisão')[0]);
  await t.atualizar();
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato/A').responder({ ...rascunho('A', 'a.pdf', 4), revisao: null, avisos: ['MODELO_INESPERADO'] });
  await t.atualizar();
  assert.match(texto(t.arvore), /Leitura não concluída/);
  assert.doesNotMatch(texto(t.arvore), LENDO);
  clicar(achar(t.arvore, Botao, 'Ler de novo'));
  await t.atualizar();
  assert.match(texto(t.arvore), /Leitura não concluída/);
  assert.match(texto(t.arvore), LENDO, 'reler pendente no ramo "Leitura não concluída"');
  t.ultimo('POST', '/api/admin/inteligencia/modelo-contrato?id=A').responder({ ...rascunho('A', 'a.pdf', 5), revisao: null, avisos: ['MODELO_INESPERADO'] });
  await t.atualizar();
  assert.doesNotMatch(texto(t.arvore), LENDO, 'reler concluído desliga');
});

test('A3: leitura sobreposta a abrir rascunho — "Lendo" não fica preso nem some antes da leitura acabar', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato').responder(PAINEL);
  await t.atualizar();
  await escolherArquivo(t);
  clicar(achar(t.arvore, Botao, 'Ler contrato'));
  await t.atualizar();
  const leitura = t.ultimo('POST', '/api/admin/inteligencia/modelo-contrato');
  clicar(elementos(t.arvore).filter((e) => e.type === 'button' && texto(e) === 'Continuar revisão')[0]);
  await t.atualizar();
  // As duas pendentes, no painel: a leitura está em andamento, então "Lendo" aparece.
  assert.match(texto(t.arvore), LENDO);
  // A LEITURA termina primeiro e a abertura do rascunho continua pendente (a tela segue no painel e ainda ocupada):
  // "Lendo" some já aqui, porque só a leitura o liga. Na versão antiga ele ficava enquanto houvesse qualquer operação.
  leitura.responder('falhou', 500);
  await t.atualizar();
  assert.match(texto(t.arvore), /Importar o contrato do buffet \(PDF\)/, 'ainda no painel, com a abertura pendente');
  assert.doesNotMatch(texto(t.arvore), LENDO, 'leitura encerrada: sem "Lendo", mesmo com a abertura pendente');
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato/A').responder(rascunho('A', 'a.pdf', 4));
  await t.atualizar();
  assert.doesNotMatch(texto(t.arvore), LENDO, 'nada preso depois das duas respostas');
});

// Staging 03/12/2026: PDF com razão social e cidade da assinatura em branco abre como rascunho; a tela diz o que falta
// pelo valor EFETIVO e libera Publicar quando o buffet completa os campos.
const incompleto = (id: string, nome: string, cidade: string, contratada?: unknown) => ({
  id, situacao: 'RASCUNHO', arquivoNome: 'v.pdf', versao: 2, avisos: [],
  revisao: { conteudo: { ...D1('Contrato v.pdf'), contratada: { ...D1('x').contratada, nome }, cidadeAssinatura: cidade }, avisos: [] },
  contratadaEfetiva: contratada,
});
async function abrirIncompleto(resposta: unknown) {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato').responder(PAINEL);
  await t.atualizar();
  clicar(elementos(t.arvore).filter((e) => e.type === 'button' && texto(e) === 'Continuar revisão')[0]);
  await t.atualizar();
  t.ultimo('GET', '/api/admin/configuracoes/modelo-contrato/A').responder(resposta);
  await t.atualizar();
  return t;
}
const pendenciasDe = (t: ReturnType<typeof montar>) => t.parte('AvisoPendencias')!.props.pendencias;

test('vazios: sem perfil, nome e cidade em branco → as duas pendências e Publicar travado; completar no editor libera', async () => {
  const t = await abrirIncompleto(incompleto('A', '', '', contratadaMod.comporContratada(null, D1('x'))));
  assert.deepEqual(pendenciasDe(t), ['razao_social', 'cidade_assinatura']);
  assert.deepEqual(t.parte('ContadorPublicar')!.props.pendencias, ['razao_social', 'cidade_assinatura']);
  assert.equal(achar(t.arvore, Botao, 'Publicar modelo').props.disabled, true);
  (t.parte('BlocoIdentificacao')!.props.onCampo as (c: string, v: string) => void)('nome', 'Buffet Alegria');
  await t.atualizar();
  assert.deepEqual(pendenciasDe(t), ['cidade_assinatura'], 'só a cidade falta');
  assert.equal(achar(t.arvore, Botao, 'Publicar modelo').props.disabled, true);
  const cidade = elementos(t.arvore).find((e) => e.type === 'label' && texto(e).startsWith('Cidade da assinatura'))!;
  (achar(cidade, 'input').props.onChange as (e: unknown) => void)({ target: { value: 'Goiânia/GO' } });
  await t.atualizar();
  assert.deepEqual(pendenciasDe(t), []);
  assert.equal(achar(t.arvore, Botao, 'Publicar modelo').props.disabled, false);
});

test('vazios: perfil completo fornece a razão social → só a cidade pendente; com a cidade, só a razão social do modelo em branco não trava', async () => {
  const doPerfil = contratadaMod.comporContratada(PERFIL, D1('x'));
  const t = await abrirIncompleto(incompleto('A', '', '  ', doPerfil));
  assert.deepEqual(pendenciasDe(t), ['cidade_assinatura']);
  assert.equal(achar(t.arvore, Botao, 'Publicar modelo').props.disabled, true);
  const t2 = await abrirIncompleto(incompleto('A', '', 'Goiânia/GO', doPerfil));
  assert.deepEqual(pendenciasDe(t2), []);
  assert.equal(achar(t2.arvore, Botao, 'Publicar modelo').props.disabled, false);
});
test('vazios sem Gestão (GET sem contratada efetiva): só a cidade é pendência; a razão social fica "a conferir"', async () => {
  const t = await abrirIncompleto(incompleto('A', '', '', undefined));
  assert.deepEqual(pendenciasDe(t), ['cidade_assinatura']);
  assert.equal(t.parte('AvisoPendencias')!.props.razaoSocialAConferir, true);
  assert.equal(achar(t.arvore, Botao, 'Publicar modelo').props.disabled, true, 'sem Gestão não publica (como antes)');
  const t2 = await abrirIncompleto(incompleto('A', 'Buffet Alegria', 'Goiânia/GO', undefined));
  assert.deepEqual(pendenciasDe(t2), []);
  assert.equal(t2.parte('AvisoPendencias')!.props.razaoSocialAConferir, false);
});

test('vazios com erro na leitura do perfil: só a cidade é pendência; a razão social fica "a conferir" por "Atualizar dados da empresa"', async () => {
  const erro = contratadaMod.erroContratada('Não foi possível ler os dados da empresa no perfil.');
  const t = await abrirIncompleto(incompleto('A', '', '', erro));
  assert.deepEqual(pendenciasDe(t), ['cidade_assinatura']);
  const aviso = t.parte('AvisoPendencias')!;
  assert.equal(aviso.props.razaoSocialAConferir, true);
  assert.equal(aviso.props.perfilComErro, true);
  // O botão "Atualizar dados da empresa" é do BlocoIdentificacao (desenhado com contratada não nula, inclusive ERRO).
  const bloco = t.parte('BlocoIdentificacao')!;
  assert.equal((bloco.props.contratada as { estado: string }).estado, 'ERRO');
  assert.equal(typeof bloco.props.onAtualizar, 'function');
  assert.equal(achar(t.arvore, Botao, 'Publicar modelo').props.disabled, true);
  const t2 = await abrirIncompleto(incompleto('A', 'Buffet Alegria', 'Goiânia/GO', erro));
  assert.deepEqual(pendenciasDe(t2), []);
  assert.equal(t2.parte('AvisoPendencias')!.props.razaoSocialAConferir, false);
});

test('1 caractere: digitar a 1ª letra não salva sozinho; "Salvar rascunho" avisa o campo, não envia e mantém a edição', async () => {
  const t = await abrirIncompleto(incompleto('A', '', '', contratadaMod.comporContratada(null, D1('x'))));
  const patches = () => t.pedidos.filter((p) => p.metodo === 'PATCH').length;
  (t.parte('BlocoIdentificacao')!.props.onCampo as (c: string, v: string) => void)('nome', 'B');
  await t.atualizar();
  assert.equal(patches(), 0, 'sem salvamento automático');
  assert.equal(t.parte('EstadoSalvamento')!.props.alterado, true);
  clicar(t.botao('Salvar rascunho'));
  await t.atualizar();
  assert.equal(patches(), 0, 'não envia 1 caractere');
  assert.match(texto(elementos(t.arvore).find((e) => e.type === 'p' && e.props.role === 'alert')), /Razão social da contratada: Use pelo menos 2 caracteres ou deixe em branco/);
  assert.equal(t.parte('EstadoSalvamento')!.props.alterado, true, 'edição preservada');
  assert.equal((t.parte('BlocoIdentificacao')!.props.modelo as { nome: string }).nome, 'B');
  (t.parte('BlocoIdentificacao')!.props.onCampo as (c: string, v: string) => void)('nome', 'Bu');
  await t.atualizar();
  clicar(t.botao('Salvar rascunho'));
  await t.atualizar();
  assert.equal(patches(), 1, 'com 2 caracteres salva');
});
// Corrigir o modelo em uso e deixar de usar o modelo próprio (04/12/2026).
const API_PAINEL = '/api/admin/configuracoes/modelo-contrato';
const ATIVO = { id: '11111111-1111-4111-8111-111111111111', versao: 2, aprovadoEm: '2026-12-01T10:00:00Z', conteudo: D1('Contrato em uso') };
const V1_ID = '22222222-2222-4222-8222-222222222222';
const COM_ATIVO = { ...PAINEL, rascunhos: [], ativo: ATIVO, versoes: [{ id: ATIVO.id, versao: 2, situacao: 'ATIVO', aprovadoEm: ATIVO.aprovadoEm }, { id: V1_ID, versao: 1, situacao: 'SUBSTITUIDO', aprovadoEm: '2026-11-01T10:00:00Z' }] };
const DESATIVADO = { ...COM_ATIVO, ativo: null, versoes: COM_ATIVO.versoes.map((v) => ({ ...v, situacao: 'SUBSTITUIDO' })) };

test('em uso (puro): versões anteriores incluem a deixada de usar; a confirmação diz as três consequências', () => {
  assert.deepEqual(emUsoMod.versoesAnteriores(COM_ATIVO.versoes), [1]);
  assert.deepEqual(emUsoMod.versoesAnteriores(DESATIVADO.versoes), [2, 1]);
  assert.deepEqual(emUsoMod.versoesAnteriores([]), []);
  assert.equal(emUsoMod.avisoCorrecaoAberta(false), '');
  assert.match(emUsoMod.avisoCorrecaoAberta(true), /reaberta/);
});

// Rodada 4 (QA Sol P1): sem modelo próprio, outro buffet não gera contratos novos; só a Kidmais volta ao modelo oficial.
const SEM_CONTRATO = /não consegue gerar contratos novos até publicar outro modelo/;
const OFICIAL = /voltam ao modelo oficial da Kidmais nos pacotes que têm modelo oficial; nos demais pacotes não será possível gerar contrato até publicar outro modelo/;
test('em uso (puro): textos sem modelo próprio dizem a verdade nos dois casos e nunca prometem "texto padrão"', () => {
  for (const [sem, efeito, outro] of [['SEM_CONTRATO', SEM_CONTRATO, OFICIAL], ['OFICIAL_KIDMAIS', OFICIAL, SEM_CONTRATO]] as const) {
    const textos = [emUsoMod.mensagemDesativar(sem), emUsoMod.avisoDesativado(3, sem), emUsoMod.estadoSemModelo(sem)];
    for (const tx of textos) {
      assert.match(tx, efeito, sem);
      assert.doesNotMatch(tx, outro, sem);
      assert.doesNotMatch(tx, /texto padrão|padrão do iA\.Fest/i, sem);
      assert.match(tx, /contratos já gerados guardam o próprio PDF e não mudam/, sem);
    }
    assert.match(textos[0], /corrigir a última versão, criar do zero ou importar um PDF e publicar quando quiser.*Deixar de usar este modelo\?$/, sem);
    assert.match(textos[1], /versão 3/, sem);
    assert.match(textos[2], /^A empresa não está usando modelo próprio\..*corrigir a última versão, criar do zero ou importar um PDF/, sem);
  }
});

test('em uso: sem modelo ativo não há Corrigir nem Deixar de usar', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder({ ...PAINEL, rascunhos: [] });
  await t.atualizar();
  assert.match(texto(t.arvore), /ainda não tem contrato próprio/);
  assert.equal(elementos(t.arvore).some((e) => e.type === 'button' && /Editar contrato|Deixar de usar/.test(texto(e))), false);
});

test('em uso: "Corrigir modelo em uso" pede o rascunho da versão mostrada e abre a revisão com o texto em uso e o aviso de correção', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder(COM_ATIVO);
  await t.atualizar();
  clicar(t.botao(emUsoMod.BOTAO_CORRIGIR));
  await t.atualizar();
  const pedido = t.ultimo('POST', API_PAINEL);
  assert.deepEqual(pedido.corpo, { acao: 'corrigir', modeloId: ATIVO.id });
  pedido.responder({ id: 'K', reaberto: false });
  await t.atualizar();
  t.ultimo('GET', `${API_PAINEL}/K`).responder({ ...rascunho('K', 'Correção da versão 2', 1), correcao: true, revisao: { conteudo: D1('Contrato em uso'), avisos: [] } });
  await t.atualizar();
  assert.equal(t.badge(), 'Correção da versão 2');
  assert.match(texto(t.arvore), /Correção de um modelo publicado: nada muda nos contratos até você publicar/);
  assert.deepEqual(elementos(t.arvore).filter((e) => e.type === Partes.ClausulaLeitura).map((e) => (e.props.clausula as { texto: string }).texto), D1('x').clausulas.map((c) => c.texto));
  t.ultimo('GET', API_PAINEL).responder({ ...COM_ATIVO, rascunhos: [{ id: 'K', arquivoNome: 'Correção da versão 2', criadoEm: '2026-12-04T10:00:00Z' }] });
  await t.atualizar();
  assert.equal(t.badge(), 'Correção da versão 2', 'a recarga do painel não fecha a revisão');
  assert.equal(achar(t.arvore, Botao, 'Publicar modelo').props.disabled, false, 'mesma revisão e mesma publicação');
});

for (const [sem, efeito, outro] of [['SEM_CONTRATO', SEM_CONTRATO, OFICIAL], ['OFICIAL_KIDMAIS', OFICIAL, SEM_CONTRATO]] as const) {
  test(`em uso (${sem}): "Deixar de usar este modelo" confirma o que o servidor diz, envia a versão mostrada e o painel mostra o estado sem modelo`, async () => {
    const t = montar();
    await t.atualizar();
    t.ultimo('GET', API_PAINEL).responder({ ...COM_ATIVO, semModeloProprio: sem });
    await t.atualizar();
    clicar(t.botao(emUsoMod.BOTAO_DESATIVAR));
    await t.atualizar();
    assert.deepEqual(t.dialogos.at(-1), { titulo: emUsoMod.TITULO_DESATIVAR, mensagem: emUsoMod.mensagemDesativar(sem) });
    assert.match(t.dialogos.at(-1)!.mensagem, efeito);
    const pedido = t.ultimo('POST', API_PAINEL);
    assert.deepEqual(pedido.corpo, { acao: 'desativar', modeloId: ATIVO.id });
    pedido.responder({ modeloId: ATIVO.id, versao: 2, desativado: true });
    await t.atualizar();
    t.ultimo('GET', API_PAINEL).responder({ ...DESATIVADO, semModeloProprio: sem });
    await t.atualizar();
    const status = texto(elementos(t.arvore).find((e) => e.type === 'p' && e.props.role === 'status'));
    assert.match(status, /deixou de usar o modelo próprio \(versão 2\)/);
    assert.match(status, efeito);
    // Estado visível no painel (não só na confirmação), em destaque.
    const estado = elementos(t.arvore).find((e) => e.type === 'p' && e.props.className === 'alerta' && /não está usando modelo próprio/.test(texto(e)));
    assert.ok(estado, 'estado sem modelo visível no painel');
    assert.match(texto(estado), efeito);
    assert.doesNotMatch(texto(t.arvore), outro);
    assert.doesNotMatch(texto(t.arvore), /texto padrão/);
    assert.match(texto(t.arvore), /Versões anteriores: 2, 1\./);
    assert.equal(elementos(t.arvore).some((e) => e.type === 'button' && texto(e) === emUsoMod.BOTAO_DESATIVAR), false);
    assert.ok(t.botao(emUsoMod.BOTAO_CORRIGIR_ULTIMA), 'a empresa ainda pode corrigir o texto guardado');
  });
}

test('em uso: painel sem o campo do servidor assume o caso que recusa (não promete modelo oficial)', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder(DESATIVADO);
  await t.atualizar();
  assert.match(texto(t.arvore), SEM_CONTRATO);
  assert.doesNotMatch(texto(t.arvore), OFICIAL);
});

test('em uso: recusa do servidor (sem Gestão) aparece como erro e o painel continua com o modelo', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder(COM_ATIVO);
  await t.atualizar();
  clicar(t.botao(emUsoMod.BOTAO_DESATIVAR));
  await t.atualizar();
  t.ultimo('POST', API_PAINEL).responder('Apenas o proprietário pode deixar de usar o modelo de contrato.', 403);
  await t.atualizar();
  assert.match(texto(elementos(t.arvore).find((e) => e.type === 'p' && e.props.role === 'alert')), /Apenas o proprietário/);
  assert.match(texto(t.arvore), /Versão 2, publicada em/);
});

// Rodada 2 (Astra r1): correção sem ativo, correção encerrada entre o POST e o GET, aviso de origem.
test('em uso (puro): aviso de origem da correção e desfecho de correção encerrada', () => {
  const origem = { modeloId: V1_ID, versao: 1 };
  assert.equal(emUsoMod.avisoOrigemCorrecao(null, ATIVO), '', 'não é correção');
  assert.equal(emUsoMod.avisoOrigemCorrecao({ modeloId: ATIVO.id, versao: 2 }, ATIVO), '', 'origem ainda é a versão em uso');
  assert.equal(emUsoMod.avisoOrigemCorrecao(origem, ATIVO), 'Esta correção partiu da versão 1, mas o modelo em uso agora é a versão 2. Publicar substitui a versão 2.');
  assert.equal(emUsoMod.avisoOrigemCorrecao(origem, null), 'Esta correção partiu da versão 1, mas a empresa não está usando modelo próprio agora. Publicar passa a usar este texto nos próximos contratos.');
  assert.match(emUsoMod.desfechoRascunhoEncerrado('PUBLICADA', true, true), /^Esta correção já foi publicada em outra tela.*painel foi atualizado/);
  assert.match(emUsoMod.desfechoRascunhoEncerrado('DESCARTADA', true, true), /^Esta correção foi descartada em outra tela.*painel foi atualizado.*abra uma nova correção/);
  assert.match(emUsoMod.desfechoRascunhoEncerrado('PUBLICADA', false, true), /^Este rascunho já foi publicado em outra tela.*painel foi atualizado/);
  assert.match(emUsoMod.desfechoRascunhoEncerrado('DESCARTADA', false, true), /^Este rascunho foi descartado em outra tela.*importe o arquivo de novo/);
  assert.equal(emUsoMod.desfechoRascunhoEncerrado('RASCUNHO', true, true), '');
  // P3 (QA Sol): recarga do painel falhou → diz o desfecho sem afirmar a atualização.
  for (const [situacao, correcao] of [['PUBLICADA', true], ['DESCARTADA', true], ['PUBLICADA', false], ['DESCARTADA', false]] as const) {
    const d = emUsoMod.desfechoRascunhoEncerrado(situacao, correcao, false);
    assert.match(d, /em outra tela\./);
    assert.doesNotMatch(d, /painel foi atualizado/);
    assert.match(d, /Não foi possível atualizar o painel; recarregue a página\./);
  }
  assert.equal(emUsoMod.desfechoRascunhoEncerrado('RASCUNHO', false, false), '');
  // P3 (QA Sol): falha de rede de leitura em português; os demais erros mantêm a mensagem.
  assert.equal(emUsoMod.mensagemDoErro(Object.assign(new TypeError('Failed to fetch'), { tipo: 'REDE', enviado: true })), emUsoMod.MENSAGEM_FALHA_REDE);
  assert.equal(emUsoMod.mensagemDoErro(new Error('Apenas o proprietário.')), 'Apenas o proprietário.');
});

test('em uso: sem modelo ativo, "Corrigir a última versão" pede a versão 2 do histórico e a revisão avisa que publicar passa a usar o texto', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder(DESATIVADO);
  await t.atualizar();
  assert.equal(elementos(t.arvore).some((e) => e.type === 'button' && texto(e) === emUsoMod.BOTAO_CORRIGIR), false);
  clicar(t.botao(emUsoMod.BOTAO_CORRIGIR_ULTIMA));
  await t.atualizar();
  const pedido = t.ultimo('POST', API_PAINEL);
  assert.deepEqual(pedido.corpo, { acao: 'corrigir', modeloId: ATIVO.id }, 'id da última versão (2), conferido no servidor');
  pedido.responder({ id: 'K', reaberto: false });
  await t.atualizar();
  t.ultimo('GET', `${API_PAINEL}/K`).responder({ ...rascunho('K', 'Correção da versão 2', 1), correcao: true, correcaoDe: { modeloId: ATIVO.id, versao: 2 } });
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder(DESATIVADO);
  await t.atualizar();
  assert.equal(t.badge(), 'Correção da versão 2');
  assert.match(texto(t.arvore), /partiu da versão 2, mas a empresa não está usando modelo próprio agora\. Publicar passa a usar este texto nos próximos contratos\./);
  assert.equal(achar(t.arvore, Botao, 'Publicar modelo').props.disabled, false);
});

test('em uso: correção de versão que já não é a ativa mostra quem será substituída antes de publicar', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder(COM_ATIVO);
  await t.atualizar();
  clicar(t.botao(emUsoMod.BOTAO_CORRIGIR));
  await t.atualizar();
  t.ultimo('POST', API_PAINEL).responder({ id: 'K', reaberto: true });
  await t.atualizar();
  // Rascunho de correção da versão 1 (aberto antes de a versão 2 ser publicada).
  t.ultimo('GET', `${API_PAINEL}/K`).responder({ ...rascunho('K', 'Correção da versão 1', 3), correcao: true, correcaoDe: { modeloId: V1_ID, versao: 1 } });
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder(COM_ATIVO);
  await t.atualizar();
  assert.match(texto(t.arvore), /partiu da versão 1, mas o modelo em uso agora é a versão 2\. Publicar substitui a versão 2\./);
});

for (const [situacao, desfecho] of [['PUBLICADA', /já foi publicada em outra tela/], ['DESCARTADA', /foi descartada em outra tela/]] as const) {
  test(`em uso: correção ${situacao} em outra tela entre o POST e o GET → não abre o editor, recarrega o painel e diz o desfecho`, async () => {
    const t = montar();
    await t.atualizar();
    t.ultimo('GET', API_PAINEL).responder(COM_ATIVO);
    await t.atualizar();
    clicar(t.botao(emUsoMod.BOTAO_CORRIGIR));
    await t.atualizar();
    t.ultimo('POST', API_PAINEL).responder({ id: 'K', reaberto: true });
    await t.atualizar();
    const paineis = t.pedidos.filter((p) => p.metodo === 'GET' && p.url === API_PAINEL).length;
    t.ultimo('GET', `${API_PAINEL}/K`).responder({ ...rascunho('K', 'Correção da versão 2', 4), situacao, correcao: true, correcaoDe: { modeloId: ATIVO.id, versao: 2 } });
    await t.atualizar();
    assert.equal(t.pedidos.filter((p) => p.metodo === 'GET' && p.url === API_PAINEL).length, paineis + 1, 'painel recarregado');
    t.ultimo('GET', API_PAINEL).responder({ ...COM_ATIVO, ativo: { ...ATIVO, id: V1_ID, versao: 3 } });
    await t.atualizar();
    assert.equal(t.badge(), '', 'o editor não abriu');
    assert.equal(elementos(t.arvore).some((e) => e.type === Partes.ClausulaLeitura), false);
    assert.match(texto(elementos(t.arvore).find((e) => e.type === 'p' && e.props.role === 'status')), desfecho);
    assert.match(texto(t.arvore), /Versão 3, publicada em/);
  });
}

// Rodada 3 (Astra r2): "Continuar revisão" e "Recarregar" passam pelo mesmo caminho de abertura — rascunho de importação
// ou de correção já encerrado em outra tela não abre o editor.
const CORRECAO_NA_LISTA = { id: 'K', arquivoNome: 'Correção da versão 2', criadoEm: '2026-12-04T10:00:00Z', correcao: true };
for (const correcao of [false, true]) {
  for (const [situacao, desfecho] of [
    ['PUBLICADA', correcao ? /^Esta correção já foi publicada em outra tela/ : /^Este rascunho já foi publicado em outra tela/],
    ['DESCARTADA', correcao ? /^Esta correção foi descartada em outra tela/ : /^Este rascunho foi descartado em outra tela/],
  ] as const) {
    test(`continuar revisão: ${correcao ? 'correção' : 'importação'} ${situacao} em outra tela → não abre o editor, recarrega o painel e diz o desfecho`, async () => {
      const t = montar();
      await t.atualizar();
      const lista = { ...COM_ATIVO, rascunhos: [...PAINEL.rascunhos, CORRECAO_NA_LISTA] };
      t.ultimo('GET', API_PAINEL).responder(lista);
      await t.atualizar();
      const id = correcao ? 'K' : 'A';
      clicar(elementos(t.arvore).filter((e) => e.type === 'button' && texto(e) === 'Continuar revisão')[correcao ? 2 : 0]);
      await t.atualizar();
      const paineis = t.pedidos.filter((p) => p.metodo === 'GET' && p.url === API_PAINEL).length;
      const base = correcao ? { ...rascunho('K', 'Correção da versão 2', 4), correcao: true, correcaoDe: { modeloId: ATIVO.id, versao: 2 } } : rascunho('A', 'a.pdf', 4);
      t.ultimo('GET', `${API_PAINEL}/${id}`).responder({ ...base, situacao });
      await t.atualizar();
      assert.equal(t.pedidos.filter((p) => p.metodo === 'GET' && p.url === API_PAINEL).length, paineis + 1, 'painel recarregado');
      t.ultimo('GET', API_PAINEL).responder({ ...lista, rascunhos: lista.rascunhos.filter((r) => r.id !== id) });
      await t.atualizar();
      assert.equal(t.badge(), '', 'o editor não abriu');
      assert.equal(elementos(t.arvore).some((e) => e.type === Partes.ClausulaLeitura), false);
      assert.match(texto(elementos(t.arvore).find((e) => e.type === 'p' && e.props.role === 'status')), desfecho);
      assert.equal(elementos(t.arvore).filter((e) => e.type === 'button' && texto(e) === 'Continuar revisão').length, 2, 'a lista já não mostra o encerrado');
    });
  }
}

test('recarregar: rascunho publicado em outra tela enquanto estava aberto → fecha o editor, recarrega o painel e diz o desfecho', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder(PAINEL);
  await abrirDoPainel(t, 'A', 4);
  assert.equal(t.badge(), 'a.pdf');
  // Salvar recusado por versão (409): a tela oferece "Recarregar a versão salva".
  (t.parte('BlocoIdentificacao')!.props.onCampo as (c: string, v: string) => void)('representante', 'Ana');
  await t.atualizar();
  clicar(t.botao('Salvar rascunho'));
  await t.atualizar();
  t.ultimo('PATCH').responder('Versão mudou.', 409);
  await t.atualizar();
  clicar(t.botao('Recarregar a versão salva'));
  await t.atualizar();
  const paineis = t.pedidos.filter((p) => p.metodo === 'GET' && p.url === API_PAINEL).length;
  t.ultimo('GET', `${API_PAINEL}/A`).responder({ ...rascunho('A', 'a.pdf', 5), situacao: 'PUBLICADA' });
  await t.atualizar();
  assert.equal(t.pedidos.filter((p) => p.metodo === 'GET' && p.url === API_PAINEL).length, paineis + 1, 'painel recarregado');
  t.ultimo('GET', API_PAINEL).responder({ ...PAINEL, rascunhos: PAINEL.rascunhos.slice(1) });
  await t.atualizar();
  assert.equal(t.badge(), '', 'o editor fechou');
  assert.match(texto(elementos(t.arvore).find((e) => e.type === 'p' && e.props.role === 'status')), /^Este rascunho já foi publicado em outra tela/);
});

// Rodada 4 (QA Sol P3).
for (const caminho of ['corrigir', 'continuar'] as const) {
  test(`P3a (${caminho}): correção publicada em outra tela e a recarga do painel falha → diz o desfecho sem afirmar que o painel foi atualizado`, async () => {
    const t = montar();
    await t.atualizar();
    t.ultimo('GET', API_PAINEL).responder({ ...COM_ATIVO, rascunhos: [CORRECAO_NA_LISTA] });
    await t.atualizar();
    if (caminho === 'corrigir') {
      clicar(t.botao(emUsoMod.BOTAO_CORRIGIR));
      await t.atualizar();
      t.ultimo('POST', API_PAINEL).responder({ id: 'K', reaberto: true });
    } else {
      clicar(t.botao('Continuar revisão'));
    }
    await t.atualizar();
    const paineis = t.pedidos.filter((p) => p.metodo === 'GET' && p.url === API_PAINEL).length;
    t.ultimo('GET', `${API_PAINEL}/K`).responder({ ...rascunho('K', 'Correção da versão 2', 4), situacao: 'PUBLICADA', correcao: true, correcaoDe: { modeloId: ATIVO.id, versao: 2 } });
    await t.atualizar();
    assert.equal(t.pedidos.filter((p) => p.metodo === 'GET' && p.url === API_PAINEL).length, paineis + 1, 'uma recarga só');
    assert.equal(elementos(t.arvore).find((e) => e.type === 'p' && e.props.role === 'status'), undefined, 'o desfecho espera a recarga');
    t.ultimo('GET', API_PAINEL).responder('Falha no servidor.', 500);
    await t.atualizar();
    assert.equal(t.pedidos.filter((p) => p.metodo === 'GET' && p.url === API_PAINEL).length, paineis + 1, 'não recarrega de novo');
    const status = texto(elementos(t.arvore).find((e) => e.type === 'p' && e.props.role === 'status'));
    assert.match(status, /^Esta correção já foi publicada em outra tela\./);
    assert.doesNotMatch(status, /painel foi atualizado/);
    assert.match(status, /Não foi possível atualizar o painel; recarregue a página\./);
    assert.equal(t.badge(), '', 'o editor não abriu');
  });
}

// Rodada 5 (QA Sol r4, P3): desfecho de A não pode cair no editor de B aberto durante a recarga do painel.
test('P3 r5: A encerrado, recarga do painel pendente, abre B → quando a recarga termina, o editor de B não mostra o desfecho de A', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder(PAINEL);
  await t.atualizar();
  clicar(elementos(t.arvore).filter((e) => e.type === 'button' && texto(e) === 'Continuar revisão')[0]);
  await t.atualizar();
  const paineis = t.pedidos.filter((p) => p.metodo === 'GET' && p.url === API_PAINEL).length;
  t.ultimo('GET', `${API_PAINEL}/A`).responder({ ...rascunho('A', 'a.pdf', 4), situacao: 'PUBLICADA' });
  await t.atualizar();
  assert.equal(t.pedidos.filter((p) => p.metodo === 'GET' && p.url === API_PAINEL).length, paineis + 1, 'recarga do painel pedida');
  const recarga = t.ultimo('GET', API_PAINEL);
  // Recarga pendente: abre B.
  clicar(elementos(t.arvore).filter((e) => e.type === 'button' && texto(e) === 'Continuar revisão')[1]);
  await t.atualizar();
  t.ultimo('GET', `${API_PAINEL}/B`).responder(rascunho('B', 'b.pdf', 7));
  await t.atualizar();
  assert.equal(t.badge(), 'b.pdf');
  recarga.responder({ ...PAINEL, rascunhos: PAINEL.rascunhos.slice(1) });
  await t.atualizar();
  assert.equal(t.badge(), 'b.pdf', 'B continua aberto');
  assert.doesNotMatch(texto(t.arvore), /em outra tela/, 'o desfecho de A não aparece no editor de B');
  assert.ok(elementos(t.arvore).some((e) => e.type === Partes.ClausulaLeitura), 'editor de B aberto');
});

test('P3b: falha de rede no GET da correção aparece em português, não "Failed to fetch"', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder(COM_ATIVO);
  await t.atualizar();
  clicar(t.botao(emUsoMod.BOTAO_CORRIGIR));
  await t.atualizar();
  t.ultimo('POST', API_PAINEL).responder({ id: 'K', reaberto: false });
  await t.atualizar();
  t.ultimo('GET', `${API_PAINEL}/K`).falhar(Object.assign(new TypeError('Failed to fetch'), { tipo: 'REDE', enviado: true }));
  await t.atualizar();
  const alerta = texto(elementos(t.arvore).find((e) => e.type === 'p' && e.props.role === 'alert'));
  assert.equal(alerta, emUsoMod.MENSAGEM_FALHA_REDE);
  assert.doesNotMatch(texto(t.arvore), /Failed to fetch/);
  assert.equal(t.badge(), '', 'o editor não abriu');
});

// Decisão de Felipe (04/12/2026): "Modelo importado." só logo depois da leitura do PDF nesta tela.
test('recemLido: "Ler contrato" abre com recemLido; reabrir pela lista e "Corrigir modelo em uso" abrem sem', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder(PAINEL);
  await t.atualizar();
  await escolherArquivo(t);
  clicar(achar(t.arvore, Botao, 'Ler contrato'));
  await t.atualizar();
  t.ultimo('POST', '/api/admin/inteligencia/modelo-contrato').responder(incompleto('C', '', '', undefined));
  await t.atualizar();
  t.ultimo('GET', `${API_PAINEL}/C`).responder(incompleto('C', '', '', contratadaMod.comporContratada(null, D1('x'))));
  await t.atualizar();
  assert.equal(t.parte('AvisoPendencias')!.props.recemLido, true, 'acabou de ler o PDF');
  clicar(t.botao('Voltar a Documentos'));
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder?.(PAINEL);
  await t.atualizar();
  clicar(elementos(t.arvore).filter((e) => e.type === 'button' && texto(e) === 'Continuar revisão')[0]);
  await t.atualizar();
  t.ultimo('GET', `${API_PAINEL}/A`).responder(incompleto('A', '', '', contratadaMod.comporContratada(null, D1('x'))));
  await t.atualizar();
  assert.equal(t.badge(), 'v.pdf');
  assert.equal(t.parte('AvisoPendencias')!.props.recemLido, false, 'rascunho salvo reaberto pela lista');

  const c = montar();
  await c.atualizar();
  c.ultimo('GET', API_PAINEL).responder(COM_ATIVO);
  await c.atualizar();
  clicar(c.botao(emUsoMod.BOTAO_CORRIGIR));
  await c.atualizar();
  c.ultimo('POST', API_PAINEL).responder({ id: 'K', reaberto: false });
  await c.atualizar();
  c.ultimo('GET', `${API_PAINEL}/K`).responder({ ...incompleto('K', '', '', contratadaMod.comporContratada(null, D1('x'))), correcao: true });
  await c.atualizar();
  assert.equal(c.parte('AvisoPendencias')!.props.recemLido, false, 'rascunho de correção');
});

test('recemLido: "Ler de novo" também é leitura do PDF nesta tela', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder(PAINEL);
  await t.atualizar();
  clicar(elementos(t.arvore).filter((e) => e.type === 'button' && texto(e) === 'Continuar revisão')[0]);
  await t.atualizar();
  t.ultimo('GET', `${API_PAINEL}/A`).responder({ ...rascunho('A', 'a.pdf', 4), revisao: null, avisos: ['MODELO_INESPERADO'] });
  await t.atualizar();
  clicar(achar(t.arvore, Botao, 'Ler de novo'));
  await t.atualizar();
  t.ultimo('POST', '/api/admin/inteligencia/modelo-contrato?id=A').responder(incompleto('A', '', '', undefined));
  await t.atualizar();
  t.ultimo('GET', `${API_PAINEL}/A`).responder(incompleto('A', '', '', contratadaMod.comporContratada(null, D1('x'))));
  await t.atualizar();
  assert.equal(t.parte('AvisoPendencias')!.props.recemLido, true);
});

// ── Área Documentos (pedido de Felipe, 07/12/2026; D-DOC-1..5) ─────────────────────────────────────────────────────
test('Documentos: sem contrato, "Criar do zero" e "Importar de um PDF"; criar abre o esqueleto com o aviso e Publicar fica bloqueado', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder({ ...PAINEL, rascunhos: [] });
  await t.atualizar();
  assert.match(texto(t.arvore), /^Documentos/);
  assert.match(texto(t.arvore), /Contrato do buffet.*ainda não tem contrato próprio\. Sem ele, não é possível gerar contratos no admin\./);
  assert.doesNotMatch(texto(t.arvore), /texto padrão/i, 'buffet que não é a Kidmais não tem texto padrão');
  const importar = elementos(t.arvore).find((e) => e.type === 'a' && texto(e) === emUsoMod.BOTAO_IMPORTAR_PDF);
  assert.equal(importar?.props.href, '#importar-contrato');
  assert.ok(elementos(t.arvore).some((e) => e.props?.id === 'importar-contrato'), 'a âncora leva ao card de importar o PDF');
  clicar(t.botao(emUsoMod.BOTAO_DO_ZERO));
  await t.atualizar();
  const pedido = t.ultimo('POST', API_PAINEL);
  assert.deepEqual(pedido.corpo, { acao: 'criar' });
  pedido.responder({ id: 'Z', reaberto: false });
  await t.atualizar();
  t.ultimo('GET', `${API_PAINEL}/Z`).responder({
    id: 'Z', situacao: 'RASCUNHO', arquivoNome: 'Contrato criado do zero', versao: 1, avisos: [], correcao: false, doZero: true, correcaoDe: null,
    revisao: { conteudo: esqueletoMod.ESQUELETO_CONTRATO, avisos: [] }, contratadaEfetiva: contratadaMod.comporContratada(PERFIL, esqueletoMod.ESQUELETO_CONTRATO),
  });
  await t.atualizar();
  assert.equal(t.badge(), 'Contrato criado do zero');
  assert.match(texto(t.arvore), /^Contrato do buffet/);
  assert.match(texto(t.arvore), /Contrato criado do zero: escreva o texto do buffet no lugar de cada "\[escreva aqui …\]"/);
  assert.match(texto(t.arvore), /Escreva o texto no lugar de "\[escreva aqui …\]" em: Cláusula 1, Cláusula 2, Cláusula 3, Cláusula 4, Cláusula 5\./);
  assert.equal(achar(t.arvore, Botao, 'Publicar modelo').props.disabled, true, 'o esqueleto nunca é publicado como está');
  const itens = t.parte('PainelObrigatorios')!.props.itens as Array<{ clausulas: number[] }>;
  assert.equal(itens.filter((i) => i.clausulas.length).length, 7, 'os 7 obrigatórios já estão no esqueleto');
  // Topo (08/12/2026): as 5 marcas contam uma a uma e não viram "1 outro problema"; a cidade em branco vai junto.
  const contador = t.parte('ContadorPublicar')!.props as { aEscrever: number; outrosProblemas: number; pendencias: string[] };
  assert.equal(contador.aEscrever, 5);
  assert.equal(contador.outrosProblemas, 0);
  assert.deepEqual(contador.pendencias, ['cidade_assinatura']);
  assert.ok(t.botao('Voltar a Documentos'));
});

test('Documentos: enquanto o painel carrega o cartão diz isso; se falhar, "Tentar de novo" lê de novo', async () => {
  const t = montar();
  await t.atualizar();
  assert.match(texto(t.arvore), /Contrato do buffet\s*Carregando o contrato do buffet…/);
  t.ultimo('GET', API_PAINEL).falhar(new Error('sem rede'));
  await t.atualizar();
  assert.match(texto(t.arvore), /Não foi possível carregar o contrato do buffet\./);
  clicar(t.botao('Tentar de novo'));
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder({ ...PAINEL, rascunhos: [] });
  await t.atualizar();
  assert.ok(t.botao(emUsoMod.BOTAO_DO_ZERO), 'carregou: mostra as ações');
  assert.doesNotMatch(texto(t.arvore), /Não foi possível carregar o contrato do buffet/);
});

test('Documentos: "Criar do zero" com rascunho do zero já aberto reabre o mesmo e diz isso', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder({ ...PAINEL, rascunhos: [] });
  await t.atualizar();
  clicar(t.botao(emUsoMod.BOTAO_DO_ZERO));
  await t.atualizar();
  t.ultimo('POST', API_PAINEL).responder({ id: 'Z', reaberto: true });
  await t.atualizar();
  t.ultimo('GET', `${API_PAINEL}/Z`).responder({ ...rascunho('Z', 'Contrato criado do zero', 3), doZero: true });
  await t.atualizar();
  assert.match(texto(elementos(t.arvore).find((e) => e.type === 'p' && e.props.role === 'status')), /Já havia um contrato criado do zero em andamento; ele foi reaberto\./);
});

test('Documentos: com contrato em uso, "Ver em PDF" pede a versão mostrada e abre o PDF; "Editar contrato" e "Deixar de usar" seguem lá', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder(COM_ATIVO);
  await t.atualizar();
  assert.match(texto(t.arvore), /Versão 2, publicada em .*Editar abre um rascunho: nada muda nos contratos até você publicar\./);
  assert.ok(t.botao(emUsoMod.BOTAO_CORRIGIR) && t.botao(emUsoMod.BOTAO_DESATIVAR));
  assert.equal(elementos(t.arvore).some((e) => e.type === 'button' && texto(e) === emUsoMod.BOTAO_DO_ZERO), false, 'com contrato em uso, edita-se o que está em uso');
  clicar(t.botao(emUsoMod.BOTAO_VER_PDF));
  await t.atualizar();
  const pedido = t.ultimo('POST', API_PAINEL);
  assert.deepEqual(pedido.corpo, { acao: 'ver', modeloId: ATIVO.id });
  pedido.responderCom(new Response(new Uint8Array([37, 80, 68, 70]), { headers: { 'Content-Type': 'application/pdf' } }));
  await t.atualizar();
  assert.equal(t.abertos.length, 1, 'abriu o PDF numa aba');
  assert.equal(t.pedidos.filter((p) => p.metodo !== 'GET').length, 1, 'ver não grava nada');
});

test('Documentos: "Ver em PDF" recusado (o modelo em uso mudou) mostra a mensagem do servidor e não abre nada', async () => {
  const t = montar();
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder(COM_ATIVO);
  await t.atualizar();
  clicar(t.botao(emUsoMod.BOTAO_VER_PDF));
  await t.atualizar();
  t.ultimo('POST', API_PAINEL).responder('O modelo em uso mudou desde que a tela abriu. Recarregue e confira.', 409);
  await t.atualizar();
  assert.match(texto(elementos(t.arvore).find((e) => e.type === 'p' && e.props.role === 'alert')), /O modelo em uso mudou/);
  assert.equal(t.abertos.length, 0);
});

test('Documentos: o rodapé (botões de importar) só aparece no painel, nunca no editor', async () => {
  const Rodape = function Rodape() {};
  const t = montar({ rodape: { type: Rodape, props: {} } });
  await t.atualizar();
  t.ultimo('GET', API_PAINEL).responder(PAINEL);
  await abrirDoPainel(t, 'A', 4);
  assert.equal(elementos(t.arvore).some((e) => e.type === Rodape), false);
  clicar(t.botao('Voltar a Documentos'));
  await t.atualizar();
  assert.equal(elementos(t.arvore).some((e) => e.type === Rodape), true);
});
