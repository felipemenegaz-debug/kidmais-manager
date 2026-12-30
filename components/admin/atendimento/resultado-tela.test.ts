import assert from 'node:assert/strict';
import test from 'node:test';
import type { ResultadoAtendimento } from '../../../lib/whatsapp/atendimento/resultado.ts';
import { achar, carregarComponente, cssFalso, elementos, texto, tique } from '../teste-componente.ts';

const vazio = { sessoes: 0, entradas: 0, saidas: [], ia: { chamadas: 0, semPreco: 0, custos: [] } };
import { situacaoTeto } from '../../../lib/whatsapp/atendimento/teto-mensal.ts';
const teto = (usadas: number, limite = 1000) => ({ ...situacaoTeto(usadas, limite, '2026-12'), divisao: { walle: usadas, equipe: 0, apagadas: 0 } });

async function montar(entrada: Omit<ResultadoAtendimento, 'teto'> & { teto?: ResultadoAtendimento['teto'] }, erro?: string) {
  const dados: ResultadoAtendimento = { teto: teto(0), ...entrada };
  const urls: string[] = [];
  const h = carregarComponente('components/admin/atendimento/ResultadoAtendimento.tsx', {
    'next/link': { default: (p: { children?: unknown }) => p.children },
    '@/lib/http/admin-fetch': {
      adminFetch: async (url: string) => {
        urls.push(url);
        return { ok: !erro, json: async () => ({ ok: !erro, data: dados, erro }) };
      },
    },
    './atendimento.module.css': cssFalso,
  });
  const inicial = h.render();
  h.efeitos();
  await tique();
  return { inicial, tela: h.render(), urls };
}

test('resultado: dois meses, entrega confirmada, cobertura em São Paulo e números em português', async () => {
  const { inicial, tela, urls } = await montar({
    primeiraMensagemEm: '2026-12-01T01:30:00.000Z',
    meses: [{
      mes: '2026-12', sessoes: 2345, entradas: 3456,
      saidas: [{ estado: 'ENTREGUE', equipe: 1234, automatica: 11 }, { estado: 'INCERTO', equipe: 0, automatica: 8 }],
      ia: { chamadas: 1234, semPreco: 1, custos: [
        { moeda: 'USD', custoEstimadoMicros: '1234567001' },
        { moeda: 'BRL', custoEstimadoMicros: '1' },
        { moeda: 'EUR', custoEstimadoMicros: '0' },
      ] },
    }, { mes: '2026-11', ...vazio }],
  });
  assert.match(texto(inicial), /Carregando resultado/);
  assert.deepEqual(urls, ['/api/admin/atendimento/resultado']);
  assert.deepEqual(elementos(tela).filter(e => e.type === 'h2').map(texto), ['dezembro de 2026', 'novembro de 2026']);
  assert.match(texto(tela), /Medidas internas de uso.*A fatura da Meta é separada/);
  assert.match(texto(tela), /30\/11\/2026.*Números de mensagens anteriores a essa data não aparecem/);
  assert.match(texto(tela), /Sessões de atendimento de 24 h2\.345Mensagens de entrada3\.456/);
  assert.doesNotMatch(texto(tela), /24 h/, '24 e h ficam juntos na quebra de linha (espaço não separável)');
  assert.equal(achar(tela, 'tr', /ENTREGUEEntrega confirmada1\.23411/).props['data-confirmada'], true);
  assert.equal(achar(tela, 'tr', 'INCERTO08').props['data-confirmada'], false);
  assert.match(texto(tela), /Custo estimado de IA1\.234 chamadas · 1 com preço ausenteUSD 1\.234,567BRL < 0,0001EUR 0,00/);
  assert.equal(achar(tela, 'header').props.className, 'topo topoResultado');
});

test('resultado: custo estimado com 2 a 4 casas, arredondado, e "< 0,0001" acima de zero', async () => {
  const casos: [string, string][] = [
    ['1919', 'USD 0,0019'], ['1500000', 'USD 1,50'], ['12345678', 'USD 12,3457'], ['99', 'USD < 0,0001'],
    ['1', 'USD < 0,0001'], ['100', 'USD 0,0001'], ['149', 'USD 0,0001'], ['150', 'USD 0,0002'], ['0', 'USD 0,00'],
    ['999950', 'USD 1,00'], ['1234567890123', 'USD 1.234.567,8901'], ['120000', 'USD 0,12'], ['123000', 'USD 0,123'],
  ];
  for (const [micros, esperado] of casos) {
    const { tela } = await montar({ primeiraMensagemEm: null, meses: [{ mes: '2026-12', ...vazio,
      ia: { chamadas: 1, semPreco: 0, custos: [{ moeda: 'USD', custoEstimadoMicros: micros }] } }] });
    assert.equal(texto(achar(tela, 'li', /USD/)), esperado, micros);
  }
});

test('resultado: estados vazio, preço ausente em todas as chamadas e falha de leitura', async () => {
  const dados = { primeiraMensagemEm: null, meses: [
    { mes: '2026-12', ...vazio },
    { mes: '2026-11', ...vazio, ia: { chamadas: 1, semPreco: 1, custos: [] } },
  ] };
  const { tela } = await montar(dados);
  assert.match(texto(tela), /Nenhuma mensagem guardada neste ambiente para a empresa ativa/);
  assert.match(texto(tela), /Nenhuma mensagem guardada neste mês/);
  assert.match(texto(tela), /Nenhuma chamada de IA registrada neste mês/);
  assert.match(texto(tela), /1 chamada · 1 com preço ausenteNenhuma chamada com preço conhecido/);
  const falha = await montar(dados, 'Seu acesso não inclui o Atendimento WhatsApp desta empresa.');
  assert.equal(achar(falha.tela, 'p', /Seu acesso/).props.role, 'alert');
});

test('resultado: nota do uso do mês — estimativa e franquia da Meta, sem repetir o bloco nem afirmar cobrança', async () => {
  const base = { primeiraMensagemEm: null, meses: [{ mes: '2026-12', ...vazio }] };
  const p = async (t: ResultadoAtendimento['teto']) => achar((await montar({ ...base, teto: t })).tela, 'p', /Contagem estimada pelo iA\.Fest/);
  const fim = ' Se houver cobrança, ela vai para o cartão da conta do WhatsApp do buffet. Confira na Meta a contagem oficial e se houve cobrança.';
  for (const t of [teto(12), teto(800), teto(1000), teto(10, 300)]) {
    const nota = await p(t);
    assert.equal(texto(nota), `Contagem estimada pelo iA.Fest: inclui envios que falharam ou foram cancelados. A Meta não cobra as primeiras 1.000 respostas do mês por número.${fim}`);
    assert.equal(nota.props.role, undefined); assert.equal(nota.props['data-teto'], t.estado);
  }
  // Franquia da Meta separada do limite do Wall-e: acima dela, destaque e "confira", sem dar a cobrança como certa.
  const acima = await p(teto(1100, 1500));
  assert.deepEqual([acima.props['data-teto'], acima.props.role], ['NORMAL', 'alert']);
  assert.equal(texto(acima), `Contagem estimada pelo iA.Fest: inclui envios que falharam ou foram cancelados. A estimativa passou das 1.000 respostas do mês que a Meta não cobra.${fim}`);
  // ceil (Astra r1, P3): limite 7 ⇒ aviso em 6 (floor daria 5).
  assert.equal(teto(0, 7).aviso, 6);
  assert.equal(teto(5, 7).estado, 'NORMAL');
  // Sem teto aplicável (piloto, em qualquer canal, ou sem a 135): nada aparece.
  assert.equal(elementos((await montar({ ...base, teto: null })).tela).filter(e => e.type === 'p' && /Contagem estimada/.test(texto(e))).length, 0);
});
