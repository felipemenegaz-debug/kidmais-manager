import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { carregarModulo } from '../acessos/teste-carregador.ts';
import type { Regra } from './regra-calculo.ts';
import { agruparFestas, DIAS_MAXIMO, MSG_PERIODO_INVALIDO, periodoDaLista, situacaoDaEquipe, type Linha } from './lista-festas.ts';

/** Página Equipes (M02-F1b): regras puras da lista e fiação lida pela fonte (rota, página, menu, aba Equipe). */
const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const fonte = (p: string) => readFileSync(resolve(raiz, p), 'utf8');

test('período: padrão de hoje a 60 dias, teto de 180 a partir do início, data inválida ou invertida recusada', () => {
  assert.deepEqual(periodoDaLista('2026-12-19'), { de: '2026-12-19', ate: '2027-02-17', ajustado: false });
  assert.deepEqual(periodoDaLista('2026-12-19', '2027-01-10', ''), { de: '2027-01-10', ate: '2027-03-11', ajustado: false });
  assert.deepEqual(periodoDaLista('2026-12-19', '2026-12-01', '2026-12-01'), { de: '2026-12-01', ate: '2026-12-01', ajustado: false });
  assert.deepEqual(periodoDaLista('2026-12-19', '2027-01-01', '2028-01-01'), { de: '2027-01-01', ate: '2027-06-30', ajustado: true });
  assert.equal(DIAS_MAXIMO, 180);
  for (const [de, ate] of [['2026-02-30', null], ['19/12/2026', null], ['2026-12-19', '2026-12-18'], ['2026-12-19', 'amanhã'], ["2026-12-19' OR 1=1", null]]) {
    assert.throws(() => periodoDaLista('2026-12-19', de, ate), new RangeError(MSG_PERIODO_INVALIDO));
  }
});

test('situação: sem equipe, faltam N, completa; "a rever" só com vagas e sempre entra em "só incompletas"', () => {
  assert.deepEqual(situacaoDaEquipe(0, 0, false), { situacao: 'SEM_EQUIPE', rotulo: 'Sem equipe', vagas: 0, preenchidas: 0, faltam: 0, aRever: false, cobertura: null, pendente: true });
  assert.deepEqual(situacaoDaEquipe(3, 1, false), { situacao: 'FALTAM', rotulo: 'Faltam 2 pessoas', vagas: 3, preenchidas: 1, faltam: 2, aRever: false, cobertura: '1 de 3 preenchidas', pendente: true });
  assert.deepEqual(situacaoDaEquipe(3, 3, false), { situacao: 'COMPLETA', rotulo: 'Equipe completa', vagas: 3, preenchidas: 3, faltam: 0, aRever: false, cobertura: '3 de 3 preenchidas', pendente: false });
  const revisar = situacaoDaEquipe(3, 3, true);
  assert.equal(revisar.situacao, 'COMPLETA');
  assert.equal(revisar.aRever, true);
  assert.equal(revisar.pendente, true, 'completa mas a rever entra no filtro');
  assert.equal(situacaoDaEquipe(1, 1, false).cobertura, '1 de 1 preenchida');
  assert.equal(situacaoDaEquipe(2, 1, false).rotulo, 'Falta 1 pessoa', 'singular');
  for (const s of [situacaoDaEquipe(0, 0, false), situacaoDaEquipe(3, 1, false), situacaoDaEquipe(3, 3, false)]) {
    assert.notEqual(s.rotulo, 'Completa', 'o selo não se confunde com o nome do pacote "Completa"');
  }
  assert.equal(situacaoDaEquipe(0, 0, true).aRever, false, 'sem vaga não há o que rever');
});

const base: Linha = {
  festa_id: 'f1', evento_data: '2027-01-10', horario_inicio: '14:00', horario_fim: '18:00', pacote: 'Completa', convidados: '50',
  aniversariante_nome: 'Lia', aniversariante_idade: null, aniversariante_nascimento: null, nascimento_crm: '2020-03-01',
  estabelecimento_id: 'e1', salao_id: 's1', estabelecimento: 'Unidade Centro', salao: 'Salão Azul',
  vaga_id: null, ref_data: null, ref_inicio: null, ref_fim: null, ref_estabelecimento_id: null, ref_salao_id: null, tem_titular: null,
  pacote_id: null, funcao: null,
};
const vaga = (id: string, titular: boolean, mudar: Partial<Linha> = {}): Linha => ({ ...base, vaga_id: id, ref_data: '2027-01-10', ref_inicio: '14:00', ref_fim: '18:00', ref_estabelecimento_id: 'e1', ref_salao_id: 's1', tem_titular: titular, ...mudar });

test('agrupamento: uma festa por id, vagas abertas contadas, "a rever" pelo mesmo critério da tela da festa', () => {
  const [f] = agruparFestas([vaga('v1', true), vaga('v2', false), vaga('v3', true)]);
  assert.equal(f.nome, 'Lia — 6 anos', 'idade pela data do CRM; a data de nascimento não sai na resposta');
  assert.equal(f.vagas, 3); assert.equal(f.preenchidas, 2); assert.equal(f.rotulo, 'Falta 1 pessoa'); assert.equal(f.aRever, false);
  assert.equal(f.convidados, 50); assert.equal(f.horaInicio, '14:00'); assert.equal(f.estabelecimento, 'Unidade Centro');
  assert.equal(Object.keys(f).some((k) => /nascimento|valor|pix|cpf|documento|telefone|email/i.test(k)), false);

  const sem = agruparFestas([base]);
  assert.equal(sem.length, 1); assert.equal(sem[0].situacao, 'SEM_EQUIPE');

  // A9: festa remarcada com todas as vagas preenchidas → completa e a rever.
  const remarcada = agruparFestas([vaga('v1', true, { evento_data: '2027-01-17' }), vaga('v2', true, { evento_data: '2027-01-17' })].map((l) => ({ ...l, evento_data: '2027-01-17' })))[0];
  assert.equal(remarcada.situacao, 'COMPLETA'); assert.equal(remarcada.aRever, true); assert.equal(remarcada.pendente, true);
  assert.equal(agruparFestas([vaga('v1', true, { horario_inicio: '15:00' })])[0].aRever, true, 'horário mudou');
  assert.equal(agruparFestas([vaga('v1', true, { salao_id: 's2' })])[0].aRever, true, 'salão mudou');
  assert.equal(agruparFestas([vaga('v1', true, { estabelecimento_id: 'e2' })])[0].aRever, true, 'unidade mudou');

  const duas = agruparFestas([vaga('v1', true), { ...base, festa_id: 'f2' }]);
  assert.deepEqual(duas.map((x) => x.festaId), ['f1', 'f2'], 'ordem do banco preservada');
});

test('rota: só GET, chave antes de tudo, sessão admin, nada de retomada, leitura por linha ou escrita', () => {
  const rota = fonte('app/api/admin/equipe/festas/route.ts');
  assert.doesNotMatch(rota, /export const (POST|PUT|PATCH|DELETE)\b/);
  const corpo = rota.slice(rota.indexOf('async function GET'));
  const linhas = corpo.split('\n').map((l) => l.trim());
  assert.equal(linhas[1], 'if (!equipeLigada()) return desligada();', 'a chave é a primeira linha do handler');
  assert.ok(corpo.indexOf('equipeLigada()') < corpo.indexOf('exigirApiAdminCrmDisponivel(request)'));
  assert.ok(corpo.indexOf('exigirApiAdminCrmDisponivel(request)') < corpo.indexOf('consultarFestasDaEquipe('));
  assert.match(fonte('lib/equipe/caminho-desligado.ts'), /\\\/api\\\/admin\\\/equipe\(\?:\\\/\|\$\)/, 'o proxy já esconde /api/admin/equipe/* com a chave desligada');

  const svc = fonte('lib/equipe/lista-festas.service.ts');
  for (const proibido of [/reconciliarEquipe/, /consultarEquipeDaFesta/, /\bINSERT\b/i, /\bUPDATE\b/i, /\bDELETE\b/i, /FOR UPDATE/i, /festa_equipe_eventos\s+\(/]) {
    assert.doesNotMatch(svc, proibido, `serviço da lista: ${proibido}`);
  }
  assert.match(svc, /exigir\(caps\.includes\('FESTA_CONSULTAR'\)/);
  assert.match(svc, /exigir\(await schemaInstalado\(tx\), MSG_EQUIPE_INDISPONIVEL, 503\)/);
  assert.match(svc, /export const MSG_EQUIPE_INDISPONIVEL = 'A equipe da festa ainda não está disponível\.'/);
  assert.match(fonte('lib/equipe/service.ts'), /'A equipe da festa ainda não está disponível\.', 503/, 'mesmo texto da F1');
  // r7 do Astra (P3): leitura sem trava exclusiva da empresa, tudo no mesmo instantâneo.
  assert.match(svc, /return withTransacaoLeitura\(async tx => \{/);
  assert.doesNotMatch(svc, /withTransaction\b|provarTenant\(|revalidarTenant/);
  assert.ok(svc.indexOf('consultarSessao(ctx.token, tx') < svc.indexOf('provarTenantParaLeitura(tx, s,'), 'sessão na mesma transação');
  assert.ok(svc.indexOf('provarTenantParaLeitura(tx, s,') < svc.indexOf('SQL_LISTA_FESTAS, ['), 'tenant comprovado antes da leitura');
});

test('consulta em lote: empresa comprovada em todas as junções, exclusões antes da agregação, sem snapshot inteiro nem valores', () => {
  const svc = fonte('lib/equipe/lista-festas.service.ts');
  const sql = svc.slice(svc.indexOf('export const SQL_LISTA_FESTAS'), svc.indexOf('`;', svc.indexOf('export const SQL_LISTA_FESTAS')));
  assert.match(sql, /JOIN fechamentos fe ON fe\.id = co\.fechamento_id AND fe\.empresa_id = \$1::uuid/);
  assert.match(sql, /JOIN contratos co ON co\.id = f\.contrato_id AND co\.status <> 'CANCELADO'/);
  assert.match(sql, /ORDER BY evento_data, horario_inicio NULLS LAST, f\.id\n  LIMIT \$4 OFFSET \$5\n\)/, 'lotes na ordem estável');
  assert.match(sql, /WHERE f\.invalidada_em IS NULL/);
  assert.match(sql, /LEFT JOIN estabelecimentos e ON e\.empresa_id = \$1::uuid/);
  assert.match(sql, /LEFT JOIN agenda_saloes s ON s\.empresa_id = \$1::uuid/);
  assert.match(sql, /LEFT JOIN festa_vagas va ON va\.empresa_id = \$1::uuid AND va\.festa_id = p\.festa_id AND va\.encerrada_em IS NULL/);
  assert.match(sql, /festa_designacoes d WHERE d\.empresa_id = \$1::uuid AND d\.vaga_id = va\.id AND d\.fim_vigencia IS NULL/);
  assert.doesNotMatch(sql, /v\.snapshot\s+AS|v\.snapshot,|SELECT \*|f\.\*|fe\.\*|co\.\*/, 'nunca o snapshot inteiro');
  assert.doesNotMatch(sql, /valor|preco|pix|cpf|documento|comercial|telefone|email|financeiro|pagamento/i);
});

test('M02-F1c.5: a conta das festas depois do período usa a mesma origem e a mesma visibilidade da lista, e só devolve contagem e data', () => {
  const svc = fonte('lib/equipe/lista-festas.service.ts').replaceAll('\r\n', '\n');
  const trecho = (nome: string) => svc.slice(svc.indexOf(`export const ${nome} = `), svc.indexOf('`;', svc.indexOf(`export const ${nome} = `)));
  const criterios = (sql: string) => sql.slice(sql.indexOf('  FROM festas f\n'), sql.indexOf('f.invalidada_em IS NULL')).split('\n').filter((l) => !/LEFT JOIN/.test(l));
  const lista = criterios(trecho('SQL_LISTA_FESTAS')), depois = criterios(trecho('SQL_FESTAS_DEPOIS'));
  assert.equal(lista.length, 6, 'controle: FROM, quatro junções e WHERE');
  assert.deepEqual(depois, lista);
  assert.match(trecho('SQL_FESTAS_DEPOIS'), /^export const SQL_FESTAS_DEPOIS = `SELECT count\(\*\)::int AS festas, min\(left\(v\.snapshot#>>'\{evento,data\}', 10\)\) AS proxima\n  FROM/);
  // r15 do Astra (P2-1): as duas consultas exigem o mesmo dia civil existente, pela regra única de lista-contratos.ts.
  for (const nome of ['SQL_LISTA_FESTAS', 'SQL_FESTAS_DEPOIS']) assert.equal(trecho(nome).split('AND ${DIA_EXISTE}').length, 2, nome);
  assert.match(svc, /const DIA_EXISTE = `\(\$\{dataCalendarioSql\("left\(v\.snapshot#>>'\{evento,data\}', 10\)"\)\}\) IS NOT NULL`;/);
  assert.match(svc, /festasDepois\(tx, tenant\.empresaComprovada, periodo\.ate\)/, 'mesma transação, empresa comprovada e fim efetivo');
});

test('página, menu e aba: notFound com a chave desligada, Equipes logo abaixo de Festas, link abre a aba Equipe', () => {
  const pagina = fonte('app/admin/equipes/page.tsx');
  assert.match(pagina, /await connection\(\);\s*if \(!equipeLigada\(\)\) notFound\(\);/);
  const lista = fonte('components/equipes/ListaEquipes.tsx');
  assert.match(lista, /href=\{`\/admin\/festas\/\$\{f\.festaId\}\?aba=equipe`\}/);
  assert.match(lista, /\/api\/admin\/equipe\/festas/);
  assert.doesNotMatch(lista, /valor|pix|cpf/i);
  const consola = fonte('components/festas/FestaConsole.tsx');
  assert.match(consola, /useEffect\(\(\)=>\{if\(festaId&&equipeEnabled&&new URLSearchParams\(window\.location\.search\)\.get\('aba'\)==='equipe'\)\{setAba\('Equipe'\);setVindoDeEquipes\(true\);\}\},\[festaId,equipeEnabled\]\);/);
  assert.match(consola, /\{vindoDeEquipes\?<Link href="\/admin\/equipes">Voltar às equipes<\/Link>:<Link href="\/admin\/festas">Voltar às festas<\/Link>\}/);
  // Textos da tela (Fable T1, T3 a T5; QA P3-2, P3-3).
  assert.match(lista, /Abra uma festa para ver ou montar a equipe\./);
  assert.doesNotMatch(lista, /Toque numa festa/);
  assert.match(lista, /`Pacote \$\{f\.pacote\}`/);
  assert.match(lista, /f\.situacao === 'COMPLETA' \? styles\.completa : styles\.alerta/, '"Sem equipe" com o destaque de pendência');
  assert.match(lista, /if \(r\.status === 400\) return \{ dados: null, mensagem: MSG_CORRIGIR_DATAS, podeTentar: false \};/);
  assert.match(lista, /Você não tem acesso para ver as equipes\. Peça ajuda à Gestão\./);
  assert.match(lista, /\{atual\.podeTentar && <button/);
  assert.match(lista, /value=\{de \|\| usado\?\.de \|\| ''\}/);
  assert.match(lista, /value=\{ate \|\| usado\?\.ate \|\| ''\}/);
  // T2: ícone próprio, diferente do de Clientes (users) e do de Oportunidades (settings).
  assert.match(fonte('components/admin/AdminShell.tsx'), /if \(href === '\/admin\/equipes'\) return 'team';/);
  assert.match(fonte('components/admin/AdminIcon.tsx'), /team: faPeopleGroup/);
  assert.match(fonte('app/api/admin/autenticacao/route.ts'), /equipe: flagLigada\('EQUIPE_ENABLED'\),/);
  assert.match(fonte('components/admin/AdminShell.tsx'), /equipe: b\.data\.recursos\?\.equipe === true/);
});

test('chave desligada (r7 do Astra; mutante M6 do QA): o GET responde 404 sem consultar sessão, empresa nem equipe', async () => {
  const chamadas: string[] = [];
  const banco = {
    db: () => ({ query: async (sql: string) => { chamadas.push(`db:${sql.slice(0, 40)}`); return { rows: [] }; } }),
    withTransaction: async () => { chamadas.push('withTransaction'); throw new Error('não devia abrir transação'); },
    withTransacaoLeitura: async () => { chamadas.push('withTransacaoLeitura'); throw new Error('não devia abrir transação'); },
  };
  const parar = Object.assign(new Error('Autenticação administrativa necessária (controle).'), { httpStatus: 401 });
  const dubles = {
    'lib/db/postgres': banco,
    'lib/http/admin-crm-api': {
      tokenAdmin: () => 't', exigirApiAdminCrmDisponivel: async () => { chamadas.push('sessao'); throw parar; },
    },
    'lib/festas/service': { ambienteFesta: async () => { chamadas.push('ambiente'); } },
    'lib/equipe/lista-festas.service': { consultarFestasDaEquipe: async () => { chamadas.push('lista'); return { festas: [] }; } },
  };
  const rota = carregarModulo(resolve(raiz, 'app/api/admin/equipe/festas/route.ts'), dubles) as { GET(req: unknown): Promise<Response> };
  const pedido = { method: 'GET', url: 'http://localhost/api/admin/equipe/festas', nextUrl: new URL('http://localhost/api/admin/equipe/festas'), headers: new Headers() };
  const antes = process.env.EQUIPE_ENABLED;
  try {
    for (const valor of [undefined, 'false', '0']) {
      if (valor === undefined) delete process.env.EQUIPE_ENABLED; else process.env.EQUIPE_ENABLED = valor;
      chamadas.length = 0;
      await assert.rejects(rota.GET(pedido), (e: unknown) => String((e as { digest?: string }).digest) === 'NEXT_HTTP_ERROR_FALLBACK;404', `404 do Next com EQUIPE_ENABLED=${valor}`);
      assert.deepEqual(chamadas, [], 'nenhuma consulta de sessão, ambiente ou equipe');
    }
    // Controle: com a chave ligada, o mesmo handler passa da chave e chega à sessão (os dublês estão ligados).
    process.env.EQUIPE_ENABLED = 'true';
    chamadas.length = 0;
    const r = await rota.GET(pedido);
    assert.deepEqual(chamadas, ['ambiente', 'sessao'], 'com a chave ligada a sessão é consultada');
    assert.equal(r.status, 401);
  } finally {
    if (antes === undefined) delete process.env.EQUIPE_ENABLED; else process.env.EQUIPE_ENABLED = antes;
  }
});

test('M02-F1c.2: sugestão pela regra do pacote antes do filtro; festa completa que a regra pede mais vira pendente', () => {
  const P = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
  const regra: Regra = { pacoteId: P, funcoes: [{ chave: 'monitor', rotulo: 'Monitor', minutosAntes: 0, minutosDepois: 0, valorCentavos: null }],
    faixas: [{ de: 1, ate: 60, quantidades: [{ chave: 'monitor', quantidade: 3 }] }] };
  const regras = new Map([[P, regra]]);
  const comPacote = (l: Linha): Linha => ({ ...l, pacote_id: P.toUpperCase() });
  const completa = agruparFestas([vaga('v1', true, { funcao: 'Monitor' }), vaga('v2', true, { funcao: ' monitor ' })].map(comPacote), regras)[0];
  assert.equal(completa.situacao, 'COMPLETA'); assert.deepEqual(completa.sugestao, { sugeridas: 3, faltam: 1, ajustar: 0 }); assert.equal(completa.pendente, true);
  const cheia = agruparFestas([1, 2, 3].map((n) => comPacote(vaga('v' + n, true, { funcao: 'Monitor' }))), regras)[0];
  assert.deepEqual(cheia.sugestao, { sugeridas: 3, faltam: 0, ajustar: 0 }); assert.equal(cheia.pendente, false);
  const sem = agruparFestas([comPacote(base)], regras)[0];
  assert.equal(sem.situacao, 'SEM_EQUIPE'); assert.deepEqual(sem.sugestao, { sugeridas: 3, faltam: 3, ajustar: 0 });
  assert.equal(agruparFestas([comPacote(base)], null)[0].sugestao, null, 'sem a 169: como na F1b');
  assert.equal(agruparFestas([base], regras)[0].sugestao, null, 'pacote não identificado (snapshot antigo)');
  assert.equal(agruparFestas([{ ...comPacote(base), convidados: '61' }], regras)[0].sugestao, null, 'fora das faixas');
  assert.equal(agruparFestas([{ ...comPacote(base), convidados: null }], regras)[0].sugestao, null, 'convidados não informados');
});

test('r2 (P2-4 do Astra): função que pede ajuste de folga entra nas sugeridas e nas pendências ("ajustar folga")', () => {
  const P = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
  const regra: Regra = { pacoteId: P, funcoes: [{ chave: 'monitor', rotulo: 'Monitor', minutosAntes: 0, minutosDepois: 0, valorCentavos: null },
    { chave: 'vigia', rotulo: 'Vigia', minutosAntes: 720, minutosDepois: 720, valorCentavos: null }],
  faixas: [{ de: 1, ate: 60, quantidades: [{ chave: 'monitor', quantidade: 1 }, { chave: 'vigia', quantidade: 2 }] }] };
  const regras = new Map([[P, regra]]);
  const semVagas = agruparFestas([{ ...base, pacote_id: P }], regras)[0];
  assert.deepEqual(semVagas.sugestao, { sugeridas: 3, faltam: 1, ajustar: 2 }, 'três pessoas, não uma');
  const monitorCompleto = agruparFestas([{ ...vaga('v1', true, { funcao: 'Monitor' }), pacote_id: P }], regras)[0];
  assert.equal(monitorCompleto.situacao, 'COMPLETA');
  assert.deepEqual(monitorCompleto.sugestao, { sugeridas: 3, faltam: 0, ajustar: 2 });
  assert.equal(monitorCompleto.pendente, true, 'os dois vigias continuam faltando: a festa fica nas pendências');
});

test('r2 (P3-4 do Astra): convidados como valor JSON, lidos por inteiroConvidados como no detalhe', () => {
  const P = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
  const regra: Regra = { pacoteId: P, funcoes: [{ chave: 'monitor', rotulo: 'Monitor', minutosAntes: 0, minutosDepois: 0, valorCentavos: null }],
    faixas: [{ de: 1, ate: 60, quantidades: [{ chave: 'monitor', quantidade: 1 }] }] };
  const regras = new Map([[P, regra]]);
  const com = (c: unknown) => agruparFestas([{ ...base, pacote_id: P, convidados: c }], regras)[0];
  // jsonb 40.0 chega do driver como o número 40 (JSON.parse); o detalhe recebe o mesmo número.
  assert.equal(com(JSON.parse('40.0')).convidados, 40); assert.deepEqual(com(JSON.parse('40.0')).sugestao, { sugeridas: 1, faltam: 1, ajustar: 0 });
  assert.equal(com('40.0').convidados, null, 'texto "40.0" não é inteiro (igual ao detalhe)'); assert.equal(com('40.0').sugestao, null);
  assert.equal(com('40').convidados, 40); assert.equal(com(40.5).convidados, null);
  const svc = fonte('lib/equipe/lista-festas.service.ts');
  assert.match(svc, /v\.snapshot#>'\{evento,convidados\}' AS convidados/, 'tipo JSON preservado na consulta');
});

test('chave desligada (mutante M5 do QA): a página Equipes chama notFound antes de montar a lista', async () => {
  const montou: string[] = [];
  const pagina = carregarModulo(resolve(raiz, 'app/admin/equipes/page.tsx'), {
    'next/server': { connection: async () => undefined },
    'components/equipes/ListaEquipes': { __esModule: true, default: function ListaEquipes() { montou.push('lista'); return null; } },
    'lib/equipe/service': { equipeLigada: () => process.env.EQUIPE_ENABLED === 'true' },
  }) as { default(): Promise<unknown> };
  const antes = process.env.EQUIPE_ENABLED;
  try {
    for (const valor of [undefined, 'false']) {
      if (valor === undefined) delete process.env.EQUIPE_ENABLED; else process.env.EQUIPE_ENABLED = valor;
      await assert.rejects(pagina.default(), (e: unknown) => String((e as { digest?: string }).digest) === 'NEXT_HTTP_ERROR_FALLBACK;404');
    }
    process.env.EQUIPE_ENABLED = 'true';
    const el = await pagina.default() as { type?: { name?: string } };
    assert.equal(el?.type?.name, 'ListaEquipes', 'controle: com a chave ligada a página devolve a lista');
  } finally {
    if (antes === undefined) delete process.env.EQUIPE_ENABLED; else process.env.EQUIPE_ENABLED = antes;
  }
});

test('r2 (P2-4 do Astra): a linha da lista diz o que falta criar e, à parte, o que depende de ajustar a folga da regra', async () => {
  const { carregarComponente, cssFalso } = await import('../../components/admin/teste-componente.ts');
  const t = carregarComponente('components/equipes/ListaEquipes.tsx', {
    'next/link': { __esModule: true, default: () => null }, '@/lib/http/admin-fetch': { adminFetch: async () => null },
    '@/lib/festas/ux': { erroHumano: () => '' }, '@/components/festas/festa.module.css': cssFalso, './equipes.module.css': cssFalso,
  });
  const texto = t.modulo.textoSugestao as (f: object) => string | null, selo = t.modulo.seloSugestao as (f: object) => string | null;
  const f = (situacao: string, sugestao: object | null) => ({ situacao, sugestao });
  assert.equal(texto(f('INCOMPLETA', { sugeridas: 3, faltam: 1, ajustar: 2 })), 'A regra pede mais 1 vaga · 2 vagas dependem de ajustar a folga na regra');
  assert.equal(selo(f('INCOMPLETA', { sugeridas: 3, faltam: 1, ajustar: 2 })), 'Sugestão a aplicar');
  assert.equal(texto(f('COMPLETA', { sugeridas: 3, faltam: 0, ajustar: 1 })), '1 vaga depende de ajustar a folga na regra');
  assert.equal(selo(f('COMPLETA', { sugeridas: 3, faltam: 0, ajustar: 1 })), 'Ajustar a folga da regra');
  assert.equal(texto(f('SEM_EQUIPE', { sugeridas: 2, faltam: 0, ajustar: 2 })), 'Equipe sugerida: 2 pessoas · 2 vagas dependem de ajustar a folga na regra');
  assert.equal(texto(f('SEM_EQUIPE', { sugeridas: 2, faltam: 2, ajustar: 0 })), 'Equipe sugerida: 2 pessoas');
  assert.equal(texto(f('COMPLETA', { sugeridas: 2, faltam: 0, ajustar: 0 })), null);
  assert.equal(selo(f('COMPLETA', null)), null);
});

test('M02-F1c.3: na página Equipes o selo "Ajustar a folga da regra" é alerta (laranja) e o de "Sugestão a aplicar" segue violeta', async () => {
  const { carregarComponente, cssFalso, elementos, texto, tique } = await import('../../components/admin/teste-componente.ts');
  const festa = (festaId: string, sugestao: object) => ({ festaId, data: '2027-01-05', horaInicio: '15:00', horaFim: '19:00', estabelecimento: null, salao: null, pacote: 'Completa',
    convidados: 80, nome: festaId, situacao: 'COMPLETA', rotulo: 'Equipe completa', cobertura: null, aRever: false, sugestao });
  const data = { periodo: { de: '2027-01-01', ate: '2027-02-01', ajustado: false }, limitada: false,
    festas: [festa('ajuste', { sugeridas: 3, faltam: 0, ajustar: 1 }), festa('criar', { sugeridas: 3, faltam: 1, ajustar: 1 }), festa('nada', { sugeridas: 3, faltam: 0, ajustar: 0 })] };
  const t = carregarComponente('components/equipes/ListaEquipes.tsx', {
    'next/link': { __esModule: true, default: () => null }, '@/lib/http/admin-fetch': { adminFetch: async () => Response.json({ ok: true, data }) },
    '@/lib/festas/ux': { erroHumano: () => '' }, '@/components/festas/festa.module.css': cssFalso, './equipes.module.css': cssFalso,
  });
  t.render(); t.efeitos(); for (let i = 0; i < 4; i++) await tique();
  const selos = elementos(t.render()).filter((e) => e.props['data-sugestao'] === '').map((e) => [texto(e), e.props.className]);
  assert.deepEqual(selos, [['Ajustar a folga da regra', 'selo alerta'], ['Sugestão a aplicar', 'selo sugestao']]);
});
