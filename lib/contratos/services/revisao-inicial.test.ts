import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { hashSnapshotContrato } from './snapshot-core.ts';

function carregar(mocks: Record<string, unknown> = {}) {
    const exports: Record<string, unknown> = {};
    const js = ts.transpileModule(readFileSync('lib/contratos/services/revisao-inicial.ts', 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const deps = { './snapshot-core': { hashSnapshotContrato }, './errors': {
        ContratoServiceError: class extends Error { constructor(_code: string, message: string) { super(message); } },
    }, ...mocks };
    new Function('require','exports',js)((id: string) => deps[id as keyof typeof deps] ?? {}, exports);
    return exports;
}
type Versao = { id: string; contratoId: string; status: string };
type Edicao = { contrato_id: string; contrato_versao_id: string; estado: string };
const v: Versao = { id: 'v2', contratoId: 'c', status: 'ATIVA' };
const e: Edicao = { contrato_id: 'c', contrato_versao_id: 'v2', estado: 'EM_ELABORACAO' };
const exigir = carregar().exigirVersaoEditavel as (v: Versao,e: Edicao|null,c: string,p: string|null,s: boolean)=>void;
for(const historico of ['Kidmais assinou V1','ambas as partes assinaram V1']) test(`${historico}: V2 ativa sem assinatura própria permanece editável`,()=>{
    assert.doesNotThrow(()=>exigir(v,e,'c','v2',false));
});
for(const status of ['ASSINADA','CANCELADA','SUBSTITUIDA']) test(`versão ${status} recusa edição mesmo com ponteiro ativo`,()=>{
    assert.throws(()=>exigir({...v,status},e,'c','v2',false),/não pode ser editada/);
});
for(const estado of ['ASSINADA_KIDMAIS','AGUARDANDO_CLIENTE','CONCLUIDA','CANCELADA']) test(`edição ${estado} recusa alteração`,()=>{
    assert.throws(()=>exigir(v,{...e,estado},'c','v2',false));
});
test('assinatura própria recusa edição mesmo se estado informado ainda disser elaboração',()=>{
    assert.throws(()=>exigir(v,e,'c','v2',true),/não pode ser editada/);
});
test('versão fora do contrato, edição de outra versão e ponteiro inativo são recusados',()=>{
    assert.throws(()=>exigir({...v,contratoId:'outro'},e,'c','v2',false));
    assert.throws(()=>exigir(v,{...e,contrato_id:'outro'},'c','v2',false));
    assert.throws(()=>exigir(v,{...e,contrato_versao_id:'v1'},'c','v2',false));
    assert.throws(()=>exigir(v,e,'c','v1',false));
    assert.throws(()=>exigir(v,e,'c',null,false));
    assert.throws(()=>exigir(v,null,'c','v2',false));
});
test('reabrir edição usa proposta V2, sem reverter para campos do fechamento original',async()=>{
    const proposta={fechamento:{convidados:60},cliente:{id:'cl'},aniversariante:{id:'a'},resumo:{adicionais:{itens:[{codigo:'MESA_CAFE',quantidade:2}]}},baseHash:'base'};
    const queries:string[]=[];
    const tx={query:async(sql:string,p:unknown[])=>{queries.push(sql);assert.deepEqual(p,['v2']);return {rows:[{dados_fonte:{revisaoInicial:proposta}}]};}};
    const fn=carregar().fonteDaRevisaoInicial as (v:unknown,f:unknown,t:unknown)=>Promise<{fechamento:{convidados:number};adicionais:unknown;fonteHash:string}>;
    const result=await fn({...v,snapshotHash:'hash-v2'},{fechamento:{convidados:50}},tx);
    assert.equal(result.fechamento.convidados,60);assert.deepEqual(result.adicionais,[{codigo:'MESA_CAFE',quantidade:2}]);
    assert.equal(result.fonteHash,hashSnapshotContrato({versao:'v2',snapshot:'hash-v2',proposta}));
    assert(queries.every(sql=>sql.startsWith('SELECT')));
});
test('fonte desatualizada impede cálculo e persistência da proposta',async()=>{
    const fn=carregar().prepararEdicaoInicial as (...args:unknown[])=>Promise<unknown>;
    await assert.rejects(fn({},v,e,{fonteHash:'atual'},{fonteHash:'antiga'}),/revisão mudou/);
});
/**
 * F1a: o aviso da retomada desconta a ocupação da própria contratação (ex.: PRE_RESERVA da garantia ativa); a regra da
 * aplicação (horarioDaPropostaLivre sem o 4º argumento) continua sem descontar. A agenda simulada marca o horário oficial
 * OCUPADO quando sobra alguma ocupação depois da exclusão pedida, como consultarDisponibilidadePeriodo.
 */
function agendaSimulada(ocupantes: string[], falhar = false) {
    class AvailabilityServiceError extends Error {}
    const excluidos: unknown[] = [];
    const m = carregar({
        '../../disponibilidade/services': { AvailabilityServiceError, duracaoDoIntervalo: () => 720,
            consultarDisponibilidadeData: async (_d: string, _tx: unknown, excluir: string | undefined) => {
                excluidos.push(excluir);
                if (falhar) throw new AvailabilityServiceError('data passada');
                const ocupado = ocupantes.some(o => o !== excluir);
                return { periodos: [{ configuracaoId: 'cfg', horarios: [{ inicio: '10:00', fim: '22:00', status: ocupado ? 'OCUPADO' : 'DISPONIVEL' }] }] };
            } },
        '../../fechamentos/services/edicao-administrativa.service': {
            horarioPersonalizadoLivre: async (_tx: unknown, fid: string) => !ocupantes.some(o => o !== fid) },
    });
    type Fn = (tx: unknown, f: unknown, personalizado: boolean, excluirProprio?: boolean) => Promise<boolean>;
    return { destino: m.destinoDaPropostaDisponivel as Fn, livre: m.horarioDaPropostaLivre as Fn, excluidos };
}
const fF1a = { id: 'f', dataEvento: '2027-04-20', horarioInicio: '10:00:00', horarioFim: '22:00:00', configuracaoAgendaId: 'cfg' };
for (const personalizado of [false, true]) test(`F1a destino (horarioPersonalizado=${personalizado}): ocupado só pela própria contratação = disponível; por outra = indisponível`, async () => {
    let a = agendaSimulada(['f']);
    assert.equal(await a.destino({}, fF1a, personalizado), true);
    assert.equal(a.excluidos[0], 'f', 'a consulta oficial exclui a própria contratação');
    a = agendaSimulada(['f', 'outro']);
    assert.equal(await a.destino({}, fF1a, personalizado), false);
});
test('aplicação (sem excluirProprio): consulta oficial sem exclusão, como antes', async () => {
    const a = agendaSimulada(['f']);
    assert.equal(await a.livre({}, fF1a, false), false);
    assert.deepEqual(a.excluidos, [undefined]);
});
test('F1a destino: data recusada pela consulta conta como indisponível', async () => {
    assert.equal(await agendaSimulada([], true).destino({}, fF1a, true), false);
});
/** P2-e do Astra r1: sem proposta, a regra do horário personalizado só vale quando o intervalo não está na grade. */
function gradeSimulada(grade: { inicio: string; fim: string; status: string }[], personalizadoLivre: boolean) {
    const m = carregar({
        '../../disponibilidade/services': { AvailabilityServiceError: class extends Error {}, duracaoDoIntervalo: () => 720,
            consultarDisponibilidadeData: async () => ({ periodos: [{ configuracaoId: 'cfg', horarios: grade }] }) },
        '../../fechamentos/services/edicao-administrativa.service': { horarioPersonalizadoLivre: async () => personalizadoLivre },
    });
    return m.destinoDaPropostaDisponivel as (tx: unknown, f: unknown, p: boolean | 'FORA_DA_GRADE') => Promise<boolean>;
}
test('F1a FORA_DA_GRADE: intervalo da grade ocupado não vira livre pela regra personalizada; fora da grade, a regra personalizada vale', async () => {
    const naGrade = gradeSimulada([{ inicio: '10:00', fim: '22:00', status: 'OCUPADO' }], true);
    assert.equal(await naGrade({}, fF1a, 'FORA_DA_GRADE'), false);
    assert.equal(await naGrade({}, fF1a, true), true, 'com a proposta marcada personalizada, a regra dela continua valendo');
    const foraDaGrade = gradeSimulada([{ inicio: '10:00', fim: '14:00', status: 'DISPONIVEL' }], true);
    assert.equal(await foraDaGrade({}, fF1a, 'FORA_DA_GRADE'), true);
    assert.equal(await foraDaGrade({}, fF1a, false), false);
    assert.equal(await gradeSimulada([{ inicio: '10:00', fim: '22:00', status: 'DISPONIVEL' }], false)({}, fF1a, 'FORA_DA_GRADE'), true, 'oficial livre');
});

/** P2-e do Astra r1: o aviso confere o destino do snapshot (data, horário, configuração e salão), não o fechamento atual. */
function snapshotSimulado(o: { porSalao: boolean; serve: boolean; livre?: boolean }) {
    const consultas: unknown[][] = [], servidos: unknown[][] = [];
    const m = carregar({
        '../../disponibilidade/services': { AvailabilityServiceError: class extends Error {}, duracaoDoIntervalo: () => 240,
            consultarDisponibilidadeData: async (data: string, _tx: unknown, excluir: string | undefined) => {
                consultas.push([data, excluir]);
                return { periodos: [{ configuracaoId: 'cfg-snap', horarios: [{ inicio: '15:00', fim: '19:00', status: o.livre === false ? 'OCUPADO' : 'DISPONIVEL' }] }] };
            } },
        '../../fechamentos/services/edicao-administrativa.service': { horarioPersonalizadoLivre: async () => false },
        '../../agenda/salao-festa.ts': { escopoPorSalao: async () => o.porSalao,
            salaoServeNoDestino: async (_tx: unknown, d: unknown, salaoId: string) => { servidos.push([d, salaoId]); return o.serve; } },
        '../repositories/models': { salaoDoSnapshot: (s: { schemaVersao: number; evento: { salao?: unknown } }) => s.schemaVersao === 3 ? s.evento.salao : null },
    });
    const tx = { query: async (sql: string) => ({ rows: sql.includes('FROM fechamentos') ? [{ empresa: 'emp', unidade: 'uni' }] : [] }) };
    const fn = m.destinoDoSnapshotDisponivel as (tx: unknown, b: unknown, s: unknown, p: boolean | 'FORA_DA_GRADE') => Promise<boolean>;
    return { chamar: (snap: unknown) => fn(tx, base, snap, false), consultas, servidos };
}
const base = { id: 'f', dataEvento: '2027-04-20', horarioInicio: '10:00:00', horarioFim: '14:00:00', configuracaoAgendaId: 'cfg-atual', pacoteId: 'p-atual', convidados: 50 };
const evento = { data: '2027-06-10', horarioInicio: '15:00', horarioFim: '19:00', pacote: { id: 'p-snap' }, convidados: 80 };
test('F1a destino do snapshot: consulta a data, horário e configuração documentados (não os do fechamento) e sem contar a própria contratação', async () => {
    const s = snapshotSimulado({ porSalao: false, serve: false });
    assert.equal(await s.chamar({ schemaVersao: 3, evento: { ...evento, configuracaoAgendaId: 'cfg-snap', salao: { id: 'sal', nome: 'Jardim' } } }), true, 'escopo não é POR_SALAO: salão não decide');
    assert.deepEqual(s.consultas, [['2027-06-10', 'f']]);
    assert.deepEqual(s.servidos, []);
    assert.equal(await snapshotSimulado({ porSalao: false, serve: true, livre: false }).chamar({ schemaVersao: 3, evento: { ...evento, configuracaoAgendaId: 'cfg-snap' } }), false);
});
test('F1a destino do snapshot: salão fixado e escopo POR_SALAO — vale a regra estrita da emissão, com a própria contratação excluída', async () => {
    const snap = { schemaVersao: 3, evento: { ...evento, configuracaoAgendaId: 'cfg-snap', salao: { id: 'sal', nome: 'Jardim' } } };
    let s = snapshotSimulado({ porSalao: true, serve: false });
    assert.equal(await s.chamar(snap), false, 'salão do snapshot não serve: aviso');
    assert.deepEqual(s.servidos, [[{ fechamentoId: 'f', data: '2027-06-10', inicio: '15:00', fim: '19:00', configuracaoId: 'cfg-snap', pacoteId: 'p-snap',
        empresaId: 'emp', estabelecimentoId: 'uni', convidados: 80 }, 'sal']]);
    s = snapshotSimulado({ porSalao: true, serve: true });
    assert.equal(await s.chamar(snap), true);
    s = snapshotSimulado({ porSalao: true, serve: false });
    assert.equal(await s.chamar({ schemaVersao: 2, evento }), false, 'V2 usa a configuração do fechamento (cfg-atual), fora do período simulado');
    assert.deepEqual(s.servidos, []);
});

test('r4: hashDaBaseDoFechamento usa a mesma fórmula da base gravada na proposta (fechamento + adicionais)', async () => {
    const fechamento = { id: 'f', convidados: 70 }, adicionais = [{ adicionalId: 'a1', quantidade: 2 }];
    const m = carregar({ '../../fechamentos/repositories': { buscarFechamentoPorId: async () => fechamento, listarAdicionaisDoFechamento: async () => adicionais } });
    assert.equal(await (m.hashDaBaseDoFechamento as (tx: unknown, id: string) => Promise<string>)({}, 'f'), hashSnapshotContrato({ fechamento, adicionais }));
});
for(const partes of [[],['KIDMAIS'],['CLIENTE']]) test(`promoção sem dupla assinatura é recusada: ${partes.join(',')||'nenhuma'}`,async()=>{
    const fn=carregar().aplicarRevisaoInicial as (...args:unknown[])=>Promise<unknown>;
    const tx={query:async(sql:string)=>{assert(sql.startsWith('SELECT'));return {rows:sql.includes('contrato_fluxos')?[{versao_vigente_id:null,versao_em_preparacao_id:'v2'}]:partes.map(parte=>({parte}))};}};
    await assert.rejects(fn(tx,{...v,status:'ASSINADA'},{}),/dupla assinatura/);
});
