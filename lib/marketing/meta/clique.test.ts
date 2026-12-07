import assert from 'node:assert/strict';
import test from 'node:test';
import type { ReactElement } from 'react';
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
