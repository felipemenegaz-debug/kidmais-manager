import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { elementos, carregarComponente, cssFalso, texto } from './teste-componente.ts';

/**
 * Área Documentos (pedido de Felipe, 07/12/2026; antes "Importar documentos", 23/10/2026): o contrato do buffet no topo
 * (a tela ModeloContrato) e um botão para importar cada documento; tabela e contrato de festa abrem a tela que já existia.
 */
const Link = function Link() {};
const Tabela = function ImportacaoTabelaPrecos() {};
const Contrato = function ModeloContrato() {};
const Festa = function ImportacaoContrato() {};
// Os botões são AbaDocumento (Link com a pergunta de saída do contrato do buffet, plano v3).
const tela = () => carregarComponente('components/admin/Documentos.tsx', {
  './modelo-contrato/AbaDocumento': { default: Link }, './ImportacaoTabelaPrecos': { default: Tabela }, './ModeloContrato': { default: Contrato },
  './importacao/ImportacaoContrato': { default: Festa }, './documentos.module.css': cssFalso,
});
const HREFS = ['/admin/configuracoes/documentos?documento=tabela', '/admin/configuracoes/documentos#importar-contrato', '/admin/configuracoes/documentos?documento=festa'];

test('Documentos: sem documento na URL, o contrato do buffet com os três botões de importar no rodapé', () => {
  const m = tela();
  const documentoDaUrl = (m.modulo as { documentoDaUrl(v: unknown): string }).documentoDaUrl;
  assert.equal(documentoDaUrl('tabela'), 'tabela');
  assert.equal(documentoDaUrl('festa'), 'festa');
  for (const v of ['contrato', undefined, '', 'outra', ['tabela'], ['festa']]) assert.equal(documentoDaUrl(v), 'contrato', JSON.stringify(v));
  const arvore = m.render('default', { documento: 'contrato' });
  const contrato = elementos(arvore).find((e) => e.type === Contrato);
  assert.ok(contrato, 'o contrato do buffet é a página');
  // O rodapé é a função interna ImportarDocumentos: renderiza para ver os botões.
  const el = contrato!.props.rodape as { type: (p: object) => unknown; props: object };
  const secao = el.type(el.props);
  const rodape = elementos(secao);
  assert.match(texto(secao), /^Importar documentos/);
  assert.deepEqual(rodape.filter((e) => e.type === Link).map((a) => a.props.href), HREFS);
  assert.deepEqual(rodape.filter((e) => e.type === Link).map((a) => texto(a)), [
    'Tabela de preçosPDF com pacotes, preços e adicionais', 'Contrato do buffetPDF do contrato que o buffet já usa', 'Contrato antigo de uma festaUm ou vários, de festas já fechadas',
  ]);
  assert.equal(elementos(arvore).some((e) => e.type === Tabela || e.type === Festa), false);
});

test('Documentos: tabela e contrato de festa abrem a tela de sempre, com "← Documentos"', () => {
  const m = tela();
  for (const [documento, componente] of [['tabela', Tabela], ['festa', Festa]] as const) {
    const arvore = m.render('default', { documento });
    assert.ok(elementos(arvore).some((e) => e.type === componente), documento);
    assert.equal(elementos(arvore).some((e) => e.type === Contrato), false, documento);
    const voltar = elementos(arvore).find((e) => e.type === Link);
    assert.equal(voltar?.props.href, '/admin/configuracoes/documentos');
    assert.equal(texto(voltar), '← Documentos');
  }
  // "Contrato antigo de uma festa" é o MESMO fluxo de Contratos › Importar contrato antigo.
  assert.equal(readFileSync('app/admin/contratos/importar/page.tsx', 'utf8').includes("import ImportacaoContrato from '@/components/admin/importacao/ImportacaoContrato'"), true);
});

test('Configurações: um cartão "Documentos"; os endereços antigos redirecionam para o mesmo documento', () => {
  const hub = readFileSync('components/admin/HubConfiguracoes.tsx', 'utf8');
  assert.match(hub, /route:'documentos', title:'Documentos'/);
  assert.match(hub, /contrato antigo de uma festa/);
  assert.doesNotMatch(hub, /route:'importar-tabela'|route:'modelo-contrato'|route:'importar-documentos'/);
  assert.match(readFileSync('app/admin/configuracoes/importar-tabela/page.tsx', 'utf8'), /redirect\('\/admin\/configuracoes\/documentos\?documento=tabela'\)/);
  assert.match(readFileSync('app/admin/configuracoes/modelo-contrato/page.tsx', 'utf8'), /redirect\('\/admin\/configuracoes\/documentos'\)/);
  const antigo = readFileSync('app/admin/configuracoes/importar-documentos/page.tsx', 'utf8');
  assert.match(antigo, /documento === 'tabela' \|\| documento === 'festa' \? `\/admin\/configuracoes\/documentos\?documento=\$\{documento\}` : '\/admin\/configuracoes\/documentos'/);
  assert.doesNotMatch(readFileSync('components/admin/PacotesAdmin.tsx', 'utf8'), /configuracoes\/importar-tabela|configuracoes\/importar-documentos/);
  assert.match(readFileSync('components/admin/ContratoAdmin.tsx', 'utf8'), /<Link href="\/admin\/configuracoes\/documentos">Abrir Documentos<\/Link>/);
});

test('Festas: o botão "Importar contrato de festa" fica no topo, como em Contratos, e leva ao mesmo fluxo', () => {
  const festas = readFileSync('components/festas/FestaConsole.tsx', 'utf8');
  assert.match(festas, /<div className=\{styles\.tituloFestas\}><h1>Festas<\/h1><Link className=\{styles\.importarContrato\} href="\/admin\/contratos\/importar">Importar contrato de festa<\/Link><\/div>/);
  assert.match(readFileSync('components/admin/ContratoAdmin.tsx', 'utf8'), /href="\/admin\/contratos\/importar">Importar contrato antigo<\/Link>/);
  const css = readFileSync('components/festas/festa.module.css', 'utf8');
  assert.match(css, /\.importarContrato \{ composes: primario from "\.\.\/admin\/visual\.module\.css"; \}/);
  assert.match(css, /\.page a\.importarContrato \{ color:white; text-decoration:none; \}/, 'o link de Festas não herda o sublinhado de .page a');
});
