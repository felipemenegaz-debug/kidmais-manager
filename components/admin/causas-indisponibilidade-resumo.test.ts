import test from 'node:test';
import assert from 'node:assert/strict';
import type { CausaIndisponibilidade } from '../../lib/agenda/ocupantes-do-dia.ts';
import { carregarComponente } from './teste-componente.ts';

/**
 * Fechamento negociado, pendência 3 (07/12/2026): a festa com remarcação para o mesmo horário entra duas vezes nas
 * causas (CONFIRMADA e REVISAO_DESTINO). O resumo de uma linha das alternativas não mostrava o aviso e repetia a mesma
 * descrição. Agora o aviso diferencia a remarcação, e linhas idênticas aparecem uma vez só.
 */
const { resumoDasCausas } = carregarComponente('components/admin/CausasDaIndisponibilidade.tsx', {
  '@/lib/http/admin-fetch': { adminFetch: () => Promise.reject(new Error('sem rede no teste')) },
  '@/lib/pre-reserva/apresentacao-admin': { formatarInstanteSP: (v: string) => v },
}).modulo as { resumoDasCausas: (c: CausaIndisponibilidade[]) => string };

const festa = (extra: Partial<Extract<CausaIndisponibilidade, { tipo: 'FESTA' }>> = {}): CausaIndisponibilidade => ({
  tipo: 'FESTA', origem: 'CONFIRMADA', regra: 'SOBREPOSICAO', inicio: '14:00', fim: '18:00', salao: 'Salão A', aviso: null,
  contratante: 'Maria', aniversariante: 'Ana', idade: 5, tema: 'Fundo do mar', pacote: 'Pocket', convidados: 40,
  link: null, garantidaAte: null, ...extra,
});

test('resumo: festa e remarcação no mesmo horário não repetem a descrição; a remarcação diz que é remarcação', () => {
  const causas = [festa(), festa({ origem: 'REVISAO_DESTINO', aviso: 'Remarcação em andamento' })];
  assert.equal(resumoDasCausas(causas),
    'Festa de Ana 14:00–18:00 (no mesmo horário); Festa de Ana 14:00–18:00 (no mesmo horário, remarcação em andamento)');
});

test('resumo: linhas idênticas aparecem uma vez; causas diferentes seguem na ordem', () => {
  const generico: CausaIndisponibilidade = { tipo: 'OCUPADO', texto: 'Horário ocupado' };
  const bloqueio: CausaIndisponibilidade = { tipo: 'BLOQUEIO', motivo: 'Manutenção', observacoes: null, periodo: 'dia inteiro', alcance: 'UNIDADE' };
  assert.equal(resumoDasCausas([bloqueio, festa(), festa(), generico, generico]),
    'Bloqueio: Manutenção; Festa de Ana 14:00–18:00 (no mesmo horário); Horário ocupado');
  // Sem aniversariante, o contratante; sem nenhum dos dois, só o intervalo. Pré-reserva continua com o próprio nome.
  assert.equal(resumoDasCausas([festa({ aniversariante: null }), festa({ origem: 'PRE_RESERVA', aniversariante: null, contratante: null, inicio: '19:00', fim: '22:00', regra: 'INTERVALO_MINIMO' })]),
    'Festa de Maria 14:00–18:00 (no mesmo horário); Pré-reserva 19:00–22:00 (dentro do intervalo mínimo entre festas)');
});

test('F4b: a reserva do contrato aparece como "Reservado (contrato)" com o prazo, nunca "Ocupado" nem "Festa"', () => {
  const reserva = festa({ origem: 'RESERVA_CONTRATO', garantidaAte: '2026-12-11T15:00:00.000Z' });
  assert.equal(resumoDasCausas([reserva]), 'Reservado (contrato) de Ana 14:00–18:00, até 11/12/2026 12:00 (no mesmo horário)');
  assert.equal(resumoDasCausas([festa({ origem: 'RESERVA_CONTRATO', garantidaAte: 'invalido' })]), 'Reservado (contrato) de Ana 14:00–18:00 (no mesmo horário)');
  assert.equal(resumoDasCausas([festa({ origem: 'RESERVA_CONTRATO' })]), 'Reservado (contrato) de Ana 14:00–18:00 (no mesmo horário)');
  // O prazo é só da reserva do contrato: a pré-reserva não ganha "até" no resumo.
  assert.equal(resumoDasCausas([festa({ origem: 'PRE_RESERVA', garantidaAte: 'x' })]), 'Pré-reserva de Ana 14:00–18:00 (no mesmo horário)');
});
