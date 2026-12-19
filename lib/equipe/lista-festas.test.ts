import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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
  assert.deepEqual(situacaoDaEquipe(3, 1, false), { situacao: 'FALTAM', rotulo: 'Faltam 2', vagas: 3, preenchidas: 1, faltam: 2, aRever: false, cobertura: '1 de 3 preenchidas', pendente: true });
  assert.deepEqual(situacaoDaEquipe(3, 3, false), { situacao: 'COMPLETA', rotulo: 'Completa', vagas: 3, preenchidas: 3, faltam: 0, aRever: false, cobertura: '3 de 3 preenchidas', pendente: false });
  const revisar = situacaoDaEquipe(3, 3, true);
  assert.equal(revisar.situacao, 'COMPLETA');
  assert.equal(revisar.aRever, true);
  assert.equal(revisar.pendente, true, 'completa mas a rever entra no filtro');
  assert.equal(situacaoDaEquipe(1, 1, false).cobertura, '1 de 1 preenchida');
  assert.equal(situacaoDaEquipe(0, 0, true).aRever, false, 'sem vaga não há o que rever');
});

const base: Linha = {
  festa_id: 'f1', evento_data: '2027-01-10', horario_inicio: '14:00', horario_fim: '18:00', pacote: 'Completa', convidados: '50',
  aniversariante_nome: 'Lia', aniversariante_idade: null, aniversariante_nascimento: null, nascimento_crm: '2020-03-01',
  estabelecimento_id: 'e1', salao_id: 's1', estabelecimento: 'Unidade Centro', salao: 'Salão Azul',
  vaga_id: null, ref_data: null, ref_inicio: null, ref_fim: null, ref_estabelecimento_id: null, ref_salao_id: null, tem_titular: null,
};
const vaga = (id: string, titular: boolean, mudar: Partial<Linha> = {}): Linha => ({ ...base, vaga_id: id, ref_data: '2027-01-10', ref_inicio: '14:00', ref_fim: '18:00', ref_estabelecimento_id: 'e1', ref_salao_id: 's1', tem_titular: titular, ...mudar });

test('agrupamento: uma festa por id, vagas abertas contadas, "a rever" pelo mesmo critério da tela da festa', () => {
  const [f] = agruparFestas([vaga('v1', true), vaga('v2', false), vaga('v3', true)]);
  assert.equal(f.nome, 'Lia — 6 anos', 'idade pela data do CRM; a data de nascimento não sai na resposta');
  assert.equal(f.vagas, 3); assert.equal(f.preenchidas, 2); assert.equal(f.rotulo, 'Faltam 1'); assert.equal(f.aRever, false);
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
  assert.ok(svc.indexOf('provarTenant(') < svc.indexOf('SQL_LISTA_FESTAS, ['), 'tenant comprovado antes da leitura');
  assert.ok(svc.indexOf('SQL_LISTA_FESTAS, [') < svc.indexOf('revalidarTenant('), 'tenant revalidado no fim');
});

test('consulta em lote: empresa comprovada em todas as junções, exclusões antes da agregação, sem snapshot inteiro nem valores', () => {
  const svc = fonte('lib/equipe/lista-festas.service.ts');
  const sql = svc.slice(svc.indexOf('export const SQL_LISTA_FESTAS'), svc.indexOf('`;', svc.indexOf('export const SQL_LISTA_FESTAS')));
  assert.match(sql, /JOIN fechamentos fe ON fe\.id = co\.fechamento_id AND fe\.empresa_id = \$1::uuid/);
  assert.match(sql, /JOIN contratos co ON co\.id = f\.contrato_id AND co\.status <> 'CANCELADO'/);
  assert.match(sql, /WHERE f\.invalidada_em IS NULL/);
  assert.match(sql, /LEFT JOIN estabelecimentos e ON e\.empresa_id = \$1::uuid/);
  assert.match(sql, /LEFT JOIN agenda_saloes s ON s\.empresa_id = \$1::uuid/);
  assert.match(sql, /LEFT JOIN festa_vagas va ON va\.empresa_id = \$1::uuid AND va\.festa_id = p\.festa_id AND va\.encerrada_em IS NULL/);
  assert.match(sql, /festa_designacoes d WHERE d\.empresa_id = \$1::uuid AND d\.vaga_id = va\.id AND d\.fim_vigencia IS NULL/);
  assert.doesNotMatch(sql, /v\.snapshot\s+AS|v\.snapshot,|SELECT \*|f\.\*|fe\.\*|co\.\*/, 'nunca o snapshot inteiro');
  assert.doesNotMatch(sql, /valor|preco|pix|cpf|documento|comercial|telefone|email|financeiro|pagamento/i);
});

test('página, menu e aba: notFound com a chave desligada, Equipes logo abaixo de Festas, link abre a aba Equipe', () => {
  const pagina = fonte('app/admin/equipes/page.tsx');
  assert.match(pagina, /await connection\(\);\s*if \(!equipeLigada\(\)\) notFound\(\);/);
  const lista = fonte('components/equipes/ListaEquipes.tsx');
  assert.match(lista, /href=\{`\/admin\/festas\/\$\{f\.festaId\}\?aba=equipe`\}/);
  assert.match(lista, /\/api\/admin\/equipe\/festas/);
  assert.doesNotMatch(lista, /valor|pix|cpf/i);
  const consola = fonte('components/festas/FestaConsole.tsx');
  assert.match(consola, /useEffect\(\(\)=>\{if\(festaId&&equipeEnabled&&new URLSearchParams\(window\.location\.search\)\.get\('aba'\)==='equipe'\)setAba\('Equipe'\);\},\[festaId,equipeEnabled\]\);/);
  assert.match(fonte('app/api/admin/autenticacao/route.ts'), /equipe: flagLigada\('EQUIPE_ENABLED'\),/);
  assert.match(fonte('components/admin/AdminShell.tsx'), /equipe: b\.data\.recursos\?\.equipe === true/);
});
