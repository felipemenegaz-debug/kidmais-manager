import assert from 'node:assert/strict';
import test from 'node:test';
import { isValidElement, type ReactElement } from 'react';
import { carregarModulo } from '../../acessos/teste-carregador.ts';
import { guardarClique, lerFbc } from './clique.ts';

const AGORA = 1796550000000;
const DIAS_90 = 90 * 24 * 60 * 60 * 1000;
const EMPRESA = '22222222-2222-4222-8222-222222222222';

function armazenamento() {
  const dados = new Map<string, string>();
  return {
    getItem: (chave: string) => dados.get(chave) ?? null,
    setItem: (chave: string, valor: string) => { dados.set(chave, valor); },
    removeItem: (chave: string) => { dados.delete(chave); },
  };
}

test('mantém a primeira captura do mesmo clique e troca por um clique novo', () => {
  const storage = armazenamento();
  guardarClique(storage, EMPRESA, new URLSearchParams('fbclid=A_a-1'), AGORA);
  guardarClique(storage, EMPRESA, new URLSearchParams('fbclid=A_a-1'), AGORA + 1);
  assert.equal(lerFbc(storage, EMPRESA, AGORA + 1), `fb.1.${AGORA}.A_a-1`);
  const novo = 'z'.repeat(500);
  guardarClique(storage, EMPRESA, new URLSearchParams({ fbclid: novo }), AGORA + 2);
  assert.equal(lerFbc(storage, EMPRESA, AGORA + 2), `fb.1.${AGORA + 2}.${novo}`);
});

test('ignora cliques inválidos e remove o valor expirado após 90 dias', () => {
  const storage = armazenamento();
  for (const invalido of ['', 'a.b', 'a%20b', 'a%0A', '%C3%A1', 'x'.repeat(501)]) {
    guardarClique(storage, EMPRESA, new URLSearchParams('fbclid=' + invalido), AGORA);
    assert.equal(lerFbc(storage, EMPRESA, AGORA), undefined);
  }
  guardarClique(storage, EMPRESA, new URLSearchParams('fbclid=a'), AGORA);
  guardarClique(storage, EMPRESA, new URLSearchParams('fbclid=a.b'), AGORA + 1);
  assert.equal(lerFbc(storage, EMPRESA, AGORA + DIAS_90), `fb.1.${AGORA}.a`);
  assert.equal(lerFbc(storage, EMPRESA, AGORA + DIAS_90 + 1), undefined);
  assert.equal(lerFbc(storage, EMPRESA, AGORA + 1), undefined);
});

test('storage indisponível falha em silêncio', () => {
  const storage = armazenamento();
  const bloqueado = () => { throw new Error('storage bloqueado'); };
  const busca = new URLSearchParams('fbclid=a');
  guardarClique({ ...storage, setItem: bloqueado }, EMPRESA, busca, AGORA);
  guardarClique({ ...storage, getItem: bloqueado }, EMPRESA, busca, AGORA);
  assert.equal(lerFbc({ ...storage, getItem: bloqueado }, EMPRESA, AGORA), undefined);
});

test('recaptura o mesmo clique na primeira visita após 90 dias e preserva o novo horário', () => {
  const storage = armazenamento();
  const busca = new URLSearchParams('fbclid=A_a-1');
  const limite = AGORA + DIAS_90;
  const recaptura = limite + 1;
  guardarClique(storage, EMPRESA, busca, AGORA);
  guardarClique(storage, EMPRESA, busca, limite);
  assert.equal(lerFbc(storage, EMPRESA, limite), `fb.1.${AGORA}.A_a-1`);
  guardarClique(storage, EMPRESA, busca, recaptura);
  assert.equal(lerFbc(storage, EMPRESA, recaptura), `fb.1.${recaptura}.A_a-1`);
  guardarClique(storage, EMPRESA, busca, recaptura + 1);
  assert.equal(lerFbc(storage, EMPRESA, recaptura + 1), `fb.1.${recaptura}.A_a-1`);
});

test('site público preserva o clique válido no redirecionamento e entrega a empresa à captura na página canônica', async () => {
  const canonica = 'https://buffet.test/';
  const site = { empresaId: EMPRESA, conteudo: { galeria: [], identidade: {}, formulario: { ativo: false } } };
  const paginaPublica = carregarModulo('components/marketing/site/PaginaPublica.tsx', {
    'next/navigation': { permanentRedirect: (destino: string) => { throw new Error(destino); } },
    'lib/db/postgres': { db: () => assert.fail('não precisa consultar datas') },
    'lib/marketing/site/rotas-publicas': {
      resolverPagina: async (via: { host: string }) => ({ site, redirecionarPara: via.host === 'www.buffet.test' ? canonica : null }),
    },
    'lib/marketing/site/seo': { dadosEstruturados: () => ({}), jsonLdSeguro: () => '{}' },
    'lib/marketing/sugestoes': {},
    'components/marketing/site/SitePublicoPagina': 'SitePublicoPagina',
    'components/marketing/meta/CapturarCliqueMeta': 'CapturarCliqueMeta',
  }).default as (props: { via: { tipo: string; host: string }; parametros: Record<string, string | string[]> }) =>
    Promise<ReactElement<{ children: ReactElement<{ empresaId: string }>[] }>>;

  const apelido = { tipo: 'DOMINIO', host: 'www.buffet.test' };
  const destino = new URL(canonica + '?fbclid=A_a-1');
  await assert.rejects(paginaPublica({ via: apelido, parametros: { fbclid: ['A_a-1', 'outro'], email: 'omitido@test' } }), { message: destino.href });
  await assert.rejects(paginaPublica({ via: apelido, parametros: { fbclid: 'inválido!' } }), { message: canonica });

  const pagina = await paginaPublica({ via: { tipo: 'DOMINIO', host: destino.host }, parametros: Object.fromEntries(destino.searchParams) });
  const captura = pagina.props.children[0];
  assert.equal(captura.type, 'CapturarCliqueMeta');
  assert.equal(captura.props.empresaId, EMPRESA);
  const storage = armazenamento();
  guardarClique(storage, captura.props.empresaId, destino.searchParams, AGORA);
  assert.equal(lerFbc(storage, EMPRESA, AGORA), `fb.1.${AGORA}.A_a-1`);
});

const EMPRESA_LEGADA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ROTAS = 'app/b/[empresa]';
const CENARIOS_DISPONIBILIDADE = [
  { nome: 'empresa da rota nova', legado: false, ambiente: undefined, fbclid: 'A_a-1', empresaId: EMPRESA, guarda: true },
  { nome: 'empresa legada com ID normalizado', legado: true, ambiente: `  ${EMPRESA_LEGADA.toUpperCase()}  `, fbclid: 'A_a-1', empresaId: EMPRESA_LEGADA, guarda: true },
  { nome: 'empresa legada sem ID', legado: true, ambiente: undefined, fbclid: 'A_a-1', empresaId: undefined, guarda: false },
  { nome: 'fbclid inválido', legado: false, ambiente: undefined, fbclid: 'a.b', empresaId: EMPRESA, guarda: false },
];

for (const cenario of CENARIOS_DISPONIBILIDADE) {
  test(`disponibilidade → orçamento: ${cenario.nome}`, async (t) => {
    const chave = 'AGENDA_PUBLICA_EMPRESA_ID';
    const valorOriginal = process.env[chave];
    const janelaOriginal = Object.getOwnPropertyDescriptor(globalThis, 'window');
    t.after(() => {
      if (valorOriginal === undefined) delete process.env[chave];
      else process.env[chave] = valorOriginal;
      if (janelaOriginal) Object.defineProperty(globalThis, 'window', janelaOriginal);
      else Reflect.deleteProperty(globalThis, 'window');
    });
    if (cenario.ambiente === undefined) delete process.env[chave];
    else process.env[chave] = cenario.ambiente;

    const codigo = 'buffet-teste';
    const entrada = new URL(`https://buffet.test/b/${codigo}/disponibilidade`);
    entrada.searchParams.set('fbclid', cenario.fbclid);
    const storage = armazenamento();
    const gravacao = t.mock.method(storage, 'setItem');
    const navegador = { localStorage: storage, location: entrada };
    Object.defineProperty(globalThis, 'window', { configurable: true, value: navegador });
    t.mock.method(Date, 'now', () => AGORA);

    const { default: CapturarCliqueMeta, fbcDoNavegador } = carregarModulo('components/marketing/meta/CapturarCliqueMeta.tsx', {
      react: { useEffect: (efeito: () => void) => efeito() },
    }) as unknown as {
      default: (props: { empresaId: string }) => null;
      fbcDoNavegador: (empresaId?: string) => string | undefined;
    };
    const dubles = {
      [`${ROTAS}/empresa-publica`]: {
        codigoDaEmpresaLegada: async () => cenario.legado ? codigo : null,
        exigirEmpresaPublica: async () => ({ id: EMPRESA, codigo }),
        logoDoAssistente: async () => null,
        redirecionarAtalhoDoPainel: async () => {},
      },
      'components/disponibilidade/DisponibilidadePublica': 'DisponibilidadePublica',
      'components/fechamento/MarcaPublica': 'MarcaPublicaProvider',
      'components/marketing/meta/CapturarCliqueMeta': CapturarCliqueMeta,
      'components/fechamento/FechamentoWizard': 'FechamentoWizard',
      'lib/db/postgres': {},
      'lib/marketing/meta/lead-publico': { ativacaoMetaPublica: async () => undefined },
    };
    const props = { params: Promise.resolve({ empresa: codigo }) };
    const disponibilidade = carregarModulo(`${ROTAS}/disponibilidade/page.tsx`, dubles).default as
      (props: { params: Promise<{ empresa: string }> }) => Promise<ReactElement<{ children: unknown[] }>>;
    const pagina = await disponibilidade(props);
    const captura = pagina.props.children.find(
      (filho): filho is ReactElement<{ empresaId: string }> => isValidElement(filho) && filho.type === CapturarCliqueMeta,
    );
    assert.equal(captura?.props.empresaId, cenario.empresaId);
    if (captura) CapturarCliqueMeta(captura.props);
    assert.equal(gravacao.mock.callCount(), cenario.guarda ? 1 : 0);

    // Simula a navegação com a nova query da escolha de data, sem levar o fbclid.
    navegador.location = new URL(`/b/${codigo}/orcamento?origem=DISPONIBILIDADE`, entrada);
    const propsOrcamento = { ...props, searchParams: Promise.resolve(Object.fromEntries(navegador.location.searchParams)) };
    type Wizard = ReactElement<{ empresaIdMeta?: string }>;
    const orcamento = carregarModulo(`${ROTAS}/orcamento/page.tsx`, dubles).default as
      (props: typeof propsOrcamento) => Promise<Wizard | ReactElement<{ children: Wizard }>>;
    const destino = await orcamento(propsOrcamento);
    const wizard = 'children' in destino.props ? destino.props.children : destino as Wizard;
    assert.equal(wizard.type, 'FechamentoWizard');
    assert.equal(wizard.props.empresaIdMeta, cenario.empresaId);
    assert.equal(fbcDoNavegador(wizard.props.empresaIdMeta), cenario.guarda ? `fb.1.${AGORA}.${cenario.fbclid}` : undefined);
    assert.equal(fbcDoNavegador(cenario.legado ? EMPRESA : EMPRESA_LEGADA), undefined);
  });
}
