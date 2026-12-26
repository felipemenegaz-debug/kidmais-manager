import { createHash } from 'node:crypto';
import { withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { consultarSessao, type SessaoAdmin } from '../autenticacao/service';
import { provarTenant, revalidarTenant, type TenantComprovado } from '../saas/provar-tenant';
import { validarAmbienteFesta } from '../festas/ambiente';
import { exigir, FestaError } from '../festas/domain';
import { contrato as contratoDaFesta, type Contrato } from '../festas/repository';
import { flagLigada, type Ambiente } from '../config/ler';
import { reconciliarEquipe } from '../contratos/services/equipe-cancelamento.service';
import { revogarOfertasAbertas } from '../contratos/services/equipe-ofertas-invalidar';
import {
  FUSO, MSG_TURNO_VAZIO, foraDoHorario, janelaDaFesta, localSaoPaulo, mensagemForaDoHorario, mudancas, previsto, refDoSnapshot,
  podeEditarRegra, textoPrevisto, turnoLocal, turnoSugerido, turnoVazio, veValores, type Intervalo, type RefFesta, type RefVaga,
} from './domain';
import { comandoEquipeSchema, prestadorSchema, type ComandoEquipe } from './schema';
import { diaEHora } from './convites-mensagem';
import { tokenConflito } from './convites-dominio';
import { chamadaInstalada, encerrarChamadasDaPessoa, MSG_CHAMADA_INDISPONIVEL } from './convites-eventos';
import { aceiteDaDesignacao, encerrarAceite, MOTIVO_TERMOS_MUDARAM, revogarOfertasDoPrestador, termosDoAceiteMudam } from './aceite-vigencia';
import { dadosJaRemovidos, MSG_JA_REMOVIDO, SQL_DADOS_REMOVIDOS } from './remocao-marcador';
import { MOTIVO_REMOVIDO, NOME_REMOVIDO } from './remocao-dados-regra';
import { regrasDosPacotes, sugestaoInstalada } from './sugestao.service';
import { menorNoTurnoNoturno, mensagemMenorNoturnoPainel } from './menor-noturno';
import {
  conferirSelecao, entradaDoSnapshot, mesmaPrevia, reciboDoLote, MSG_SELECAO_INVALIDA, MSG_SUGESTAO_INDISPONIVEL, MSG_SUGESTAO_MUDOU, previaDe, sugestaoDaFesta,
  type VagaAberta,
} from './sugestao';

/**
 * Equipe da festa (M02-F1). Mesma ordem das Festas: sessão (travada quando escreve) → tenant comprovado (a empresa vem
 * sempre do vínculo autenticado) → capacidade → posse da festa na empresa → travas (fechamento → contrato → fluxo) →
 * repetição → conferências de tela antiga → ação + evento no mesmo tx → revalidarTenant.
 *
 * - Identificador de outra empresa responde igual a inexistente (404 com a mesma mensagem).
 * - Valores só para a Gestão (papel REPRESENTANTE_AUTORIZADO nesta empresa). Quem só opera troca o titular sem receber nem
 *   sobrescrever valor; a designação dele fica "a confirmar pela Gestão" (valor desconhecido).
 * - Nada aqui cria ou altera conta a pagar, saída, margem ou título. Sem gating de plano: todo plano cadastra e escala.
 */

export type Contexto = { token: string; requestId: string; userAgent: string | null; empresaSolicitada?: string | null };

export const MSG_TELA_ANTIGA_FESTA = 'Festa ou versão contratual atualizada por outra operação. Atualize a tela.';
export const MSG_TELA_ANTIGA_VAGA = 'Esta vaga foi alterada por outra operação. Atualize a tela.';
export const MSG_TELA_ANTIGA_PRESTADOR = 'Este cadastro foi alterado por outra operação. Atualize a tela.';
export const MSG_SO_GESTAO_VALOR = 'Somente a Gestão informa valores.';

/** conflitoVisto: só nos convites (M02-F2 r3), a designação em conflito que a tela mostra e devolve ao confirmar. */
export type Aviso = { tipo: 'CONFLITO' | 'FORA_DO_HORARIO' | 'ACEITE_ENCERRA'; mensagem: string; festaId?: string; inicio?: string; fim?: string; conflitoVisto?: string };

/** 409 com a lista de avisos: o sistema avisa e deixa decidir (o cliente reenvia com confirmarAvisos). */
export class EquipeAvisos extends FestaError {
  avisos: Aviso[];
  constructor(avisos: Aviso[]) { super('Confira os avisos antes de salvar.', 409); this.avisos = avisos; }
}

export function equipeLigada(env: Ambiente = process.env) { return flagLigada('EQUIPE_ENABLED', env); }

/** Exportados para os convites (M02-F2, lib/equipe/convites.ts), que seguem a mesma ordem de travas e as mesmas conferências. */
export function hash(v: unknown) { return createHash('sha256').update(JSON.stringify(v)).digest('hex'); }

export async function schemaInstalado(tx: DbExecutor) {
  return (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.festa_equipe_eventos') IS NOT NULL AS ok")).rows[0]?.ok === true;
}

/**
 * exigirSchema=false só na LEITURA dos convites (M02-F2 r7, P2 do Astra): ela valida sessão, empresa, capacidade e posse da
 * festa e responde "não instalado" quando falta a 167 ou a 168. As leituras da F1 e todos os comandos seguem com 503.
 */
export async function abrir(tx: DbExecutor, ctx: Contexto, lock: boolean, exigirSchema = true) {
  await validarAmbienteFesta(tx);
  const s = await consultarSessao(ctx.token, tx, lock);
  const tenant = await provarTenant(tx, s, ctx.empresaSolicitada);
  if (exigirSchema) exigir(await schemaInstalado(tx), 'A equipe da festa ainda não está disponível.', 503);
  return { s, tenant };
}

export async function capacidades(tx: DbExecutor, t: TenantComprovado) {
  return (await tx.query<{ capacidade: string }>('SELECT capacidade FROM festa_membership_capacidades WHERE membership_id=$1 AND empresa_id=$2 AND revogado_em IS NULL',
    [t.membershipId, t.empresaComprovada])).rows.map(r => r.capacidade);
}
export async function autorizar(tx: DbExecutor, t: TenantComprovado, cap: string) {
  exigir((await capacidades(tx, t)).includes(cap), `Capacidade necessária: ${cap}.`, 403);
}

type FestaLida = { id: string; contrato_id: string; invalidada_em: string | null };
export async function festaNoTenant(tx: DbExecutor, empresaId: string, id: string) {
  return (await tx.query<FestaLida>('SELECT f.id,f.contrato_id,f.invalidada_em::text FROM festas f JOIN contratos co ON co.id=f.contrato_id JOIN fechamentos fe ON fe.id=co.fechamento_id WHERE f.id=$1 AND fe.empresa_id=$2::uuid',
    [id, empresaId])).rows[0];
}

export type VagaLinha = {
  id: string; festa_id: string; funcao: string; tarefas: string | null; inicio: Date; fim: Date; valor_centavos: number | null; revisao: number;
  ref_versao_id: string; ref_data: string; ref_inicio: string | null; ref_fim: string | null; encerrada_em: string | null; encerrada_motivo: string | null;
  ref_estabelecimento_id: string | null; ref_salao_id: string | null;
  /**
   * Início e fim em microssegundos, lidos pelo banco (B1b-2, decisão de Felipe em 24/12/2026): o JavaScript só enxerga milissegundos,
   * então 22:00:00 e 22:00:00.000001 dão o mesmo hash de termos. Duas vagas só se juntam num grupo com início e fim iguais até o
   * microssegundo (r2, P2 do Astra); sem a leitura, cada vaga é um grupo só dela (fail-closed). A 182 exige o minuto cheio no banco.
   */
  inicio_us?: string;
  fim_us?: string;
};
export const COLUNAS_VAGA = `v.id,v.festa_id,v.funcao,v.tarefas,v.inicio,v.fim,v.valor_centavos::int AS valor_centavos,v.revisao,v.ref_versao_id,
  v.ref_data::text AS ref_data,to_char(v.ref_inicio,'HH24:MI') AS ref_inicio,to_char(v.ref_fim,'HH24:MI') AS ref_fim,
  v.encerrada_em::text AS encerrada_em,v.encerrada_motivo,v.ref_estabelecimento_id,v.ref_salao_id,
  (extract(epoch FROM v.inicio)*1000000)::bigint::text AS inicio_us,(extract(epoch FROM v.fim)*1000000)::bigint::text AS fim_us`;
export const refDaVaga = (v: VagaLinha): RefVaga => ({ data: v.ref_data, inicio: v.ref_inicio, fim: v.ref_fim, estabelecimentoId: v.ref_estabelecimento_id, salaoId: v.ref_salao_id });

/** Horário (snapshot da versão vigente) e unidade (estabelecimento e salão do fechamento) da festa, para a referência do turno (C7). */
export async function refDaFesta(tx: DbExecutor, c: Contrato): Promise<RefFesta> {
  const u = (await tx.query<{ estabelecimento_id: string | null; salao_id: string | null }>(
    'SELECT estabelecimento_id,salao_id FROM fechamentos WHERE id=$1::uuid', [c.fechamento_id])).rows[0];
  return { ...refDoSnapshot(c.snapshot), estabelecimentoId: u?.estabelecimento_id ?? null, salaoId: u?.salao_id ?? null };
}

type DesignacaoLinha = {
  id: string; vaga_id: string; prestador_id: string; nome: string; tipo: string; valor_centavos: number | null; valor_a_confirmar: boolean;
  inicio_vigencia: string; fim_vigencia: string | null; motivo_fim: string | null;
  /** Os dados desta pessoa foram removidos a pedido (D-EF-8). */
  removido?: boolean;
};
const COLUNAS_DESIGNACAO = `d.id,d.vaga_id,d.prestador_id,p.nome,p.tipo,d.valor_centavos::int AS valor_centavos,d.valor_a_confirmar,
  d.inicio_vigencia::text AS inicio_vigencia,d.fim_vigencia::text AS fim_vigencia,d.motivo_fim,(NOT p.ativo AND ${SQL_DADOS_REMOVIDOS}) AS removido`;

export const local = (d: Date) => localSaoPaulo(new Date(d));

/** Turno real a partir da entrada local (America/Sao_Paulo), convertido pelo banco. Exportado só para a prova da prévia (F1c.1 r3). */
export async function turnoReal(tx: DbExecutor, data: string, horaInicio: string, horaFim: string): Promise<Intervalo> {
  exigir(!turnoVazio(horaInicio, horaFim), MSG_TURNO_VAZIO, 400);
  const t = turnoLocal(data, horaInicio, horaFim);
  const r = (await tx.query<{ inicio: Date; fim: Date }>(`SELECT ($1::timestamp AT TIME ZONE '${FUSO}') AS inicio,($2::timestamp AT TIME ZONE '${FUSO}') AS fim`, [t.inicio, t.fim])).rows[0];
  return { inicio: new Date(r.inicio), fim: new Date(r.fim) };
}

/** Turno da consulta de conflitos: um intervalo calculado ou o de uma vaga que já existe, lido direto do banco. */
export type TurnoDosConflitos = Intervalo | { vagaId: string };

/**
 * Conflitos do profissional na MESMA empresa (qualquer unidade), em vagas abertas de festas não removidas e de contratação não cancelada.
 * Com `{ vagaId }`, o início e o fim são os da própria vaga no PostgreSQL, sem passar por Date (B1b-3, P2 do Astra na r4 da B1b-2):
 * sem a 182, um fim às 22:00:00.000001 continua sobrepondo uma escala que começa às 22:00:00.
 */
export async function conflitos(tx: DbExecutor, empresaId: string, prestadorId: string, turno: TurnoDosConflitos, excetoVagaId: string | null) {
  const vagaId = 'vagaId' in turno ? turno.vagaId : null;
  return (await tx.query<{ designacao_id: string; vaga_id: string; festa_id: string; inicio: Date; fim: Date; inicio_us: string; fim_us: string; funcao: string }>(
    `WITH alvo AS (SELECT $4::timestamptz AS inicio,$5::timestamptz AS fim WHERE $6::uuid IS NULL
        UNION ALL SELECT a.inicio,a.fim FROM festa_vagas a WHERE $6::uuid IS NOT NULL AND a.empresa_id=$1::uuid AND a.id=$6::uuid)
     SELECT d.id AS designacao_id,v.id AS vaga_id,v.festa_id,v.inicio,v.fim,(extract(epoch FROM v.inicio)*1000000)::bigint::text AS inicio_us,
       (extract(epoch FROM v.fim)*1000000)::bigint::text AS fim_us,v.funcao FROM festa_designacoes d
       JOIN festa_vagas v ON v.empresa_id=d.empresa_id AND v.id=d.vaga_id AND v.encerrada_em IS NULL
       JOIN festas f ON f.id=v.festa_id AND f.invalidada_em IS NULL
       JOIN contratos co ON co.id=f.contrato_id AND co.status<>'CANCELADO'
       CROSS JOIN alvo
      WHERE d.empresa_id=$1::uuid AND d.prestador_id=$2::uuid AND d.fim_vigencia IS NULL
        AND ($3::uuid IS NULL OR d.vaga_id<>$3::uuid) AND v.inicio<alvo.fim AND alvo.inicio<v.fim
      ORDER BY v.inicio`, [empresaId, prestadorId, excetoVagaId, vagaId ? null : (turno as Intervalo).inicio, vagaId ? null : (turno as Intervalo).fim, vagaId])).rows;
}

export async function avisosDoTurno(tx: DbExecutor, empresaId: string, turno: Intervalo, ref: RefFesta, prestadorId: string | null, vagaId: string | null,
  comIds = false, pelaVaga = false) {
  const avisos: Aviso[] = [];
  // pelaVaga: conflitos pelo turno da própria vaga no banco (convite de vaga que já existe); o aviso de horário segue pelo `turno`.
  if (prestadorId) for (const c of await conflitos(tx, empresaId, prestadorId, pelaVaga && vagaId ? { vagaId } : turno, vagaId)) {
    avisos.push({ tipo: 'CONFLITO', ...(comIds ? { conflitoVisto: tokenConflito(c) } : {}), festaId: c.festa_id, inicio: local(c.inicio), fim: local(c.fim),
      mensagem: `O profissional já está escalado como ${c.funcao} de ${diaEHora(local(c.inicio))} a ${diaEHora(local(c.fim))}.` });
  }
  if (foraDoHorario(turno, janelaDaFesta(ref))) avisos.push({ tipo: 'FORA_DO_HORARIO', mensagem: mensagemForaDoHorario(ref) });
  return avisos;
}
export function decidirAvisos(avisos: Aviso[], confirmado: boolean) { if (avisos.length && !confirmado) throw new EquipeAvisos(avisos); }

/** Os extremos do turno mudam em microssegundos (o turno novo vem em minuto cheio; sem a leitura em us, conta como mudança). */
const extremosMudam = (v: { inicio_us?: string; fim_us?: string }, turno: { inicio: Date; fim: Date }) => v.inicio_us == null || v.fim_us == null
  || BigInt(v.inicio_us) !== BigInt(turno.inicio.getTime()) * 1000n || BigInt(v.fim_us) !== BigInt(turno.fim.getTime()) * 1000n;

export async function evento(tx: DbExecutor, e: { empresaId: string; festaId: string | null; vagaId?: string | null; prestadorId?: string | null; tipo: string;
  /** null: só a limpeza por prazo (limpeza-prazo.ts), que não tem autor; o banco aceita com a 185. */
  usuarioId: string | null; chave?: string | null; payloadHash?: string | null; dados: Record<string, unknown>; valores?: Record<string, unknown> | null }) {
  await tx.query(`INSERT INTO festa_equipe_eventos(empresa_id,festa_id,vaga_id,prestador_id,tipo,usuario_id,chave_idempotencia,payload_hash,dados,valores)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb)`,
  [e.empresaId, e.festaId, e.vagaId ?? null, e.prestadorId ?? null, e.tipo, e.usuarioId, e.chave ?? null, e.payloadHash ?? null,
    JSON.stringify(e.dados), e.valores ? JSON.stringify(e.valores) : null]);
}

/** Repetição: mesma chave na mesma empresa, mesmo comando e mesmo usuário devolve o resultado gravado; senão recusa. */
export async function repeticao(tx: DbExecutor, empresaId: string, chave: string, payloadHash: string, s: SessaoAdmin, festaId: string | null) {
  // Mesma chave em paralelo: a segunda espera a primeira e devolve o resultado dela (nunca 23505).
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('kidmais:equipe:' || $1::text || ':' || $2::text, 0))", [empresaId, chave]);
  const e = (await tx.query<{ payload_hash: string; usuario_id: string; festa_id: string | null; dados: { resultado?: unknown } }>(
    'SELECT payload_hash,usuario_id,festa_id,dados FROM festa_equipe_eventos WHERE empresa_id=$1::uuid AND chave_idempotencia=$2::uuid', [empresaId, chave])).rows[0];
  if (!e) return null;
  exigir(e.payload_hash === payloadHash && e.usuario_id === s.usuario_id && e.festa_id === festaId, 'Chave já utilizada com outro comando.');
  return (e.dados.resultado ?? {}) as Record<string, unknown>;
}

/** Nomes de estabelecimentos e salões da empresa (salão com ou sem unidade), para mostrar a transferência. Id de outra empresa não tem nome. */
export async function nomesDasUnidades(tx: DbExecutor, empresaId: string, extras: (string | null | undefined)[], vagas: VagaLinha[] = []) {
  const ids = [...new Set([...extras, ...vagas.flatMap(v => [v.ref_estabelecimento_id, v.ref_salao_id])].filter((x): x is string => !!x))];
  if (!ids.length) return new Map<string, string>();
  const r = (await tx.query<{ id: string; nome: string }>(`SELECT e.id,e.nome FROM estabelecimentos e WHERE e.empresa_id=$1::uuid AND e.id=ANY($2::uuid[])
    UNION ALL SELECT s.id,s.nome FROM agenda_saloes s WHERE s.empresa_id=$1::uuid AND s.id=ANY($2::uuid[])`,
  [empresaId, ids])).rows;
  return new Map(r.map(x => [x.id, x.nome]));
}
export const nomeDe = (m: Map<string, string>, id: string | null | undefined) => (id ? m.get(id) ?? 'unidade sem nome' : null);

// ---------------------------------------------------------------------------------------------------------------------
// Leitura da equipe da festa
// ---------------------------------------------------------------------------------------------------------------------

export async function consultarEquipeDaFesta(festaId: string, ctx: Contexto) {
  return withTransaction(async tx => {
    const { s, tenant } = await abrir(tx, ctx, false);
    const caps = await capacidades(tx, tenant);
    exigir(caps.includes('FESTA_CONSULTAR'), 'Capacidade necessária: FESTA_CONSULTAR.', 403);
    const empresaId = tenant.empresaComprovada, gestao = veValores(tenant.papelAtual);
    const f = await festaNoTenant(tx, empresaId, festaId);
    exigir(f, 'Festa não encontrada.', 404);
    // Retomada (C1): o que ficou aberto NESTA festa (removida ou contratação cancelada na pausa) é encerrado antes de ler.
    // Só a festa lida (D6): outras festas ficam para a leitura delas ou para a exportação, que reconcilia a empresa; os
    // comandos não reconciliam, e conflitos e previsto já ignoram festa cancelada ou removida, então nada parece vigente.
    // Pré-condição: usuário e empresas já travados por provarTenant (abrir).
    await reconciliarEquipe(tx, empresaId, s.usuario_id, { provocadaPor: 'LEITURA_DA_FESTA', festaId });
    const c = await contratoDaFesta(tx, f.contrato_id);
    const ref = await refDaFesta(tx, c);
    const janela = janelaDaFesta(ref);
    const cancelada = c.status === 'CANCELADO', removida = !!f.invalidada_em;
    const vagas = (await tx.query<VagaLinha>(`SELECT ${COLUNAS_VAGA} FROM festa_vagas v WHERE v.empresa_id=$1::uuid AND v.festa_id=$2::uuid ORDER BY v.inicio,v.criado_em`,
      [empresaId, festaId])).rows;
    const ids = vagas.map(v => v.id);
    const unidades = await nomesDasUnidades(tx, empresaId, [ref.estabelecimentoId, ref.salaoId], vagas);
    const designacoes = ids.length ? (await tx.query<DesignacaoLinha>(`SELECT ${COLUNAS_DESIGNACAO} FROM festa_designacoes d
      JOIN prestadores p ON p.empresa_id=d.empresa_id AND p.id=d.prestador_id
      WHERE d.empresa_id=$1::uuid AND d.vaga_id=ANY($2::uuid[]) ORDER BY d.inicio_vigencia,d.id`, [empresaId, ids])).rows
      // Dados removidos a pedido: o nome guardado é do registro do pagamento, que só a Gestão consulta.
      .map(d => !gestao && d.removido ? { ...d, nome: NOME_REMOVIDO } : d) : [];
    const saida = [];
    for (const v of vagas) {
      const turno = { inicio: new Date(v.inicio), fim: new Date(v.fim) };
      const aberta = designacoes.find(d => d.vaga_id === v.id && !d.fim_vigencia) ?? null;
      const encerrada = !!v.encerrada_em;
      const mudou = encerrada ? [] : mudancas(refDaVaga(v), ref);
      const revisar = mudou.length > 0;
      const sugerido = revisar ? turnoSugerido(turno, refDaVaga(v), ref) : null;
      const conflitosTitular = aberta && !encerrada ? (await conflitos(tx, empresaId, aberta.prestador_id, turno, v.id))
        .map(x => ({ festaId: x.festa_id, funcao: x.funcao, inicio: local(x.inicio), fim: local(x.fim) })) : [];
      saida.push({
        id: v.id, revisao: v.revisao, funcao: v.funcao, tarefas: v.tarefas ?? '', inicio: local(turno.inicio), fim: local(turno.fim),
        encerrada, encerradaMotivo: v.encerrada_motivo,
        ...(gestao ? { valorCentavos: v.valor_centavos } : {}),
        foraDoHorario: !encerrada && foraDoHorario(turno, janela),
        revisar: revisar ? {
          mudou,
          antes: { data: v.ref_data, inicio: v.ref_inicio, fim: v.ref_fim, estabelecimento: nomeDe(unidades, v.ref_estabelecimento_id), salao: nomeDe(unidades, v.ref_salao_id),
            turnoInicio: local(turno.inicio), turnoFim: local(turno.fim) },
          depois: { data: ref.data, inicio: ref.inicio, fim: ref.fim, estabelecimento: nomeDe(unidades, ref.estabelecimentoId), salao: nomeDe(unidades, ref.salaoId),
            turnoInicio: sugerido ? local(sugerido.inicio) : null, turnoFim: sugerido ? local(sugerido.fim) : null },
        } : null,
        titular: aberta ? {
          designacaoId: aberta.id, prestadorId: aberta.prestador_id, nome: aberta.nome, tipo: aberta.tipo, desde: aberta.inicio_vigencia,
          ...(gestao ? { valorCentavos: aberta.valor_centavos, aConfirmar: aberta.valor_a_confirmar } : {}),
          conflitos: conflitosTitular,
        } : null,
        historico: designacoes.filter(d => d.vaga_id === v.id).map(d => ({
          designacaoId: d.id, prestadorId: d.prestador_id, nome: d.nome, inicio: d.inicio_vigencia, fim: d.fim_vigencia, motivoFim: d.motivo_fim,
          ...(gestao ? { valorCentavos: d.valor_centavos, aConfirmar: d.valor_a_confirmar } : {}),
        })),
      });
    }
    const conta = previsto(vagas.map(v => {
      const d = designacoes.find(x => x.vaga_id === v.id && !x.fim_vigencia);
      return { encerrada: !!v.encerrada_em, titular: d ? { valorCentavos: d.valor_a_confirmar ? null : d.valor_centavos } : null };
    }));
    // "em" sai em ISO (UTC, com Z): o texto do Postgres ("2026-12-18 22:08:01.123456+00") não é lido igual por todo navegador (r4, P2 da Fable).
    const eventos = (await tx.query<{ tipo: string; criado_em: string; usuario: string | null; vaga_id: string | null; dados: Record<string, unknown>; valores: Record<string, unknown> | null }>(
      `SELECT e.tipo,to_char(e.criado_em AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS criado_em,u.nome AS usuario,e.vaga_id,e.dados,e.valores FROM festa_equipe_eventos e LEFT JOIN usuarios_administrativos u ON u.id=e.usuario_id
        WHERE e.empresa_id=$1::uuid AND e.festa_id=$2::uuid ORDER BY e.criado_em,e.id`, [empresaId, festaId])).rows
      .map(e => { const { resultado: _r, ...dados } = e.dados; void _r; return { tipo: e.tipo, em: e.criado_em, usuario: e.usuario, vagaId: e.vaga_id, dados, ...(gestao ? { valores: e.valores } : {}) }; });
    const abertas = saida.filter(v => !v.encerrada);
    const podeOperar = caps.includes('FESTA_OPERAR') && !cancelada && !removida;
    const sugestao = await sugestaoDaLeitura(tx, empresaId, c.snapshot, abertas.map(v => ({ funcao: v.funcao, temTitular: !!v.titular })), podeOperar, podeEditarRegra(tenant.papelAtual));
    await revalidarTenant(tx, tenant);
    return {
      festaId, versaoId: c.versao_id, horarioFesta: { data: ref.data, inicio: ref.inicio, fim: ref.fim }, horarioInformado: janela !== null, cancelada, removida,
      podeOperar, veValores: gestao, sugestao,
      vagas: saida,
      pendentes: {
        descobertas: abertas.filter(v => !v.titular).length,
        aRevisar: abertas.filter(v => v.revisar).length,
        conflitos: abertas.filter(v => v.titular && v.titular.conflitos.length).length,
        ...(gestao ? { aConfirmar: designacoes.filter(d => !d.fim_vigencia && d.valor_a_confirmar).length } : {}),
      },
      previsto: gestao ? { ...conta, texto: textoPrevisto(conta) } : { vagasDescobertas: conta.vagasDescobertas },
      eventos,
    };
  });
}

/**
 * Equipe sugerida no detalhe (M02-F1c.2). Só leitura: nenhum INSERT/UPDATE e nada além da retomada que a F1 já fazia.
 * Sem a 169 E a 170 (r2, P2-3 do Astra: uma conferência de catálogo, antes de qualquer SQL nas tabelas da regra), devolve null e
 * a tela fica como hoje. "aplicavel" exige quem pode operar a festa e uma sugestão calculada.
 * Nunca há valor: a regra é lida sem os valores padrão. "podeEditarRegra" (M02-F1c.3) diz se o link da regra é para mudar ou só ver.
 */
async function sugestaoDaLeitura(tx: DbExecutor, empresaId: string, snapshot: unknown, abertas: VagaAberta[], podeOperar: boolean, editaRegra: boolean) {
  if (!await sugestaoInstalada(tx)) return null;
  const entrada = entradaDoSnapshot(snapshot);
  const regra = entrada.pacoteId ? (await regrasDosPacotes(tx, empresaId, [entrada.pacoteId])).get(entrada.pacoteId) ?? null : null;
  const s = sugestaoDaFesta(entrada, regra, abertas);
  return { aplicavel: podeOperar && s.ok, podeEditarRegra: editaRegra, regraId: regra?.id ?? null, regraRevisao: regra?.revisao ?? null, convidados: entrada.convidados, ...s };
}

// ---------------------------------------------------------------------------------------------------------------------
// Comandos da equipe da festa
// ---------------------------------------------------------------------------------------------------------------------

type Ambito = { tx: DbExecutor; s: SessaoAdmin; tenant: TenantComprovado; gestao: boolean; festaId: string; c: Contrato; ref: RefFesta; chave: string; payloadHash: string };

async function vagaTravada(a: Ambito, vagaId: string, revisao: number) {
  const v = (await a.tx.query<VagaLinha>(`SELECT ${COLUNAS_VAGA} FROM festa_vagas v WHERE v.id=$1::uuid AND v.empresa_id=$2::uuid AND v.festa_id=$3::uuid FOR UPDATE`,
    [vagaId, a.tenant.empresaComprovada, a.festaId])).rows[0];
  exigir(v, 'Vaga não encontrada.', 404);
  exigir(v.revisao === revisao, MSG_TELA_ANTIGA_VAGA);
  exigir(!v.encerrada_em, 'Esta vaga foi encerrada.');
  return v;
}
/** O nome daqui vai para eventos e mensagens: de quem teve os dados removidos, sai o nome trocado (o do cadastro é só do pagamento). */
async function titularAberto(a: Ambito, vagaId: string) {
  const t = (await a.tx.query<DesignacaoLinha>(`SELECT ${COLUNAS_DESIGNACAO} FROM festa_designacoes d JOIN prestadores p ON p.empresa_id=d.empresa_id AND p.id=d.prestador_id
    WHERE d.empresa_id=$1::uuid AND d.vaga_id=$2::uuid AND d.fim_vigencia IS NULL FOR UPDATE OF d`, [a.tenant.empresaComprovada, vagaId])).rows[0] ?? null;
  return t?.removido ? { ...t, nome: NOME_REMOVIDO } : t;
}
/** Texto livre sobre quem já teve os dados removidos não é gravado: a frase poderia trazer o nome de volta, e não haveria outra remoção. */
const motivoDaSaida = (t: DesignacaoLinha | null, motivo: string) => t?.removido ? MOTIVO_REMOVIDO : motivo;
/** Quem teve os dados removidos não volta à escala: a vaga dele não vai para um turno que ainda não terminou. */
function exigirTitularComDados(t: DesignacaoLinha | null, turno: Intervalo) {
  exigir(!t?.removido || turno.fim.getTime() <= Date.now(), 'Os dados do titular desta vaga foram removidos. Troque ou retire o titular antes de mudar o horário.');
}
/**
 * Titular com o cadastro do profissional travado ANTES de ler conflitos (r4, P1 do Astra): mesma ordem do aceite público e da
 * escala direta (vaga → profissional → designação), mantida até o fim da transação. Assim, nenhum aceite ou escala desse
 * profissional em outra festa grava no meio entre a leitura dos conflitos e a mudança do turno.
 */
async function titularComProfissionalTravado(a: Ambito, vagaId: string) {
  const previo = (await a.tx.query<{ prestador_id: string }>('SELECT prestador_id FROM festa_designacoes WHERE empresa_id=$1::uuid AND vaga_id=$2::uuid AND fim_vigencia IS NULL',
    [a.tenant.empresaComprovada, vagaId])).rows[0];
  if (previo) await a.tx.query('SELECT 1 FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid FOR UPDATE', [previo.prestador_id, a.tenant.empresaComprovada]);
  const t = await titularAberto(a, vagaId);
  // Com a vaga travada o titular não muda; se mudou, é outra operação no meio: tela antiga, nada gravado.
  exigir((t?.prestador_id ?? null) === (previo?.prestador_id ?? null), MSG_TELA_ANTIGA_VAGA);
  return t;
}
// r5 (Fable): o sistema não avisa a pessoa; o texto diz isso sem prometer aviso. r6 (Fable): sem "convide de novo" aqui; a F1 não
// conhece o plano (fiacao.test.ts) e, fora do plano, não há como convidar. A tela acrescenta a frase quando os convites estão no plano.
const avisoAceiteEncerra = (nome: string): Aviso => ({ tipo: 'ACEITE_ENCERRA',
  mensagem: `${nome} aceitou o convite com os termos atuais. Ao salvar, o aceite deixa de valer e a vaga fica descoberta. `
    + `O sistema não avisa ${nome.trim().split(/\s+/)[0] ?? nome}. Fale com essa pessoa.` });
function revisaoPendente(v: VagaLinha, ref: RefFesta) { return mudancas(refDaVaga(v), ref).length > 0; }
export const MSG_REVISAR = 'A festa foi remarcada ou mudou de unidade: revise o turno desta vaga antes.';
async function subirRevisao(a: Ambito, vagaId: string) {
  await a.tx.query('UPDATE festa_vagas SET revisao=revisao+1,atualizado_em=clock_timestamp() WHERE id=$1 AND empresa_id=$2', [vagaId, a.tenant.empresaComprovada]);
}
function exigirRefComData(ref: RefFesta): asserts ref is RefFesta & { data: string } { exigir(ref.data, 'A festa não tem data no contrato.'); }
const turnoJson = (t: Intervalo) => ({ inicio: local(t.inicio), fim: local(t.fim) });

/**
 * Ações da F1 que mudam os termos ou o titular da vaga: a oferta aberta (M02-F2) deixa de valer, com este motivo.
 * editar_vaga só revoga quando algum valor efetivo muda (r7, P2 do Astra): salvar os mesmos dados não mexe na vaga nem no convite.
 */
const REVOGA_OFERTA: Partial<Record<ComandoEquipe['acao'], string>> = {
  editar_vaga: 'A vaga foi alterada (função, tarefas, turno ou valor).',
  designar: 'O titular foi escolhido direto na vaga.',
  revisar_turno: 'O turno foi revisado depois da remarcação.',
  encerrar_vaga: 'A vaga foi encerrada.',
};

/**
 * Rotina interna da criação de vaga (a mesma da criar_vaga e do lote da sugestão): INSERT com a referência da festa (versão,
 * data, horários e unidade) e o evento VAGA_CRIADA. O turno já vem conferido (turnoReal) e os avisos já decididos. No lote,
 * cada vaga tem o seu evento SEM a chave do lote (UNIQUE empresa_id+chave_idempotencia): a chave fica só no recibo.
 */
async function inserirVaga(a: Ambito, v: { funcao: string; tarefas: string; turno: Intervalo; valor: number | null; avisos: Aviso[];
  chave: string | null; payloadHash: string | null; origem?: 'SUGESTAO' | 'MAIS_VAGAS'; resultado?: Record<string, unknown>; turnoDe?: string }) {
  const { tx, s, tenant, festaId, c, ref } = a;
  const empresaId = tenant.empresaComprovada;
  exigirRefComData(ref);
  const r = (await tx.query<{ id: string }>(`INSERT INTO festa_vagas(empresa_id,festa_id,funcao,tarefas,inicio,fim,valor_centavos,ref_versao_id,ref_data,ref_inicio,ref_fim,
      ref_estabelecimento_id,ref_salao_id,criado_por)
    VALUES($1,$2,$3,NULLIF($4,''),coalesce((SELECT m.inicio FROM festa_vagas m WHERE m.id=$15::uuid AND m.empresa_id=$1::uuid),$5::timestamptz),
      coalesce((SELECT m.fim FROM festa_vagas m WHERE m.id=$15::uuid AND m.empresa_id=$1::uuid),$6::timestamptz),$7,$8,$9::date,$10::time,$11::time,$12,$13,$14) RETURNING id`,
  [empresaId, festaId, v.funcao, v.tarefas, v.turno.inicio, v.turno.fim, v.valor, c.versao_id, ref.data, ref.inicio, ref.fim,
    ref.estabelecimentoId ?? null, ref.salaoId ?? null, s.usuario_id, v.turnoDe ?? null])).rows[0];
  const resultado = v.resultado ? { ...v.resultado, vagaIds: [...((v.resultado.vagaIds as string[] | undefined) ?? []), r.id] } : { vagaId: r.id };
  await evento(tx, { empresaId, festaId, usuarioId: s.usuario_id, chave: v.chave, payloadHash: v.payloadHash, vagaId: r.id, tipo: 'VAGA_CRIADA',
    dados: { funcao: v.funcao, turno: turnoJson(v.turno), avisos: v.avisos.map(x => x.tipo), ...(v.origem ? { origem: v.origem } : {}), resultado },
    valores: v.valor !== null ? { vaga: v.valor } : null });
  return r.id;
}

/**
 * aplicar_sugestao (M02-F1c.2). Chega aqui depois de: sessão travada → empresa → FESTA_OPERAR → catálogo 169+170 →
 * fechamento → contrato → fluxo (FOR UPDATE) → repetição (advisory da chave; o replay devolve o resultado gravado mesmo que a
 * regra tenha mudado depois) → versão do contrato → festa removida ou cancelada. Aqui: regra do pacote FOR SHARE (a gravação
 * da regra trava a mesma linha FOR UPDATE) → vagas abertas relidas sob a trava do fluxo, a mesma que a criação manual segura
 * → déficit recalculado pela MESMA função da tela → prévia igual à vista (senão 409, nada criado) → seleção até o déficit →
 * aviso de horário uma vez para o lote → vagas (valor nulo para todos) → um recibo SUGESTAO_APLICADA (também com zero vagas).
 * Nunca edita turno, encerra vaga, muda termos, promove reserva nem autoriza conflito: só cria vagas novas.
 */
async function aplicarSugestao(a: Ambito, i: Extract<ComandoEquipe, { acao: 'aplicar_sugestao' }>) {
  const { tx, s, tenant, festaId, c, ref, chave, payloadHash } = a;
  const empresaId = tenant.empresaComprovada;
  const entrada = entradaDoSnapshot(c.snapshot);
  const regra = entrada.pacoteId ? (await regrasDosPacotes(tx, empresaId, [entrada.pacoteId], true)).get(entrada.pacoteId) ?? null : null;
  // r2 da F1c.4 (P2-1 do Astra): a mesma regra (id) na mesma revisão. Mudar só o pacote que a guarda não invalida a prévia.
  exigir(regra && regra.id === i.regraId && regra.revisao === i.regraRevisao, MSG_SUGESTAO_MUDOU);
  const abertas = (await tx.query<VagaAberta>(`SELECT v.funcao,EXISTS (SELECT 1 FROM festa_designacoes d WHERE d.empresa_id=v.empresa_id AND d.vaga_id=v.id AND d.fim_vigencia IS NULL) AS "temTitular"
    FROM festa_vagas v WHERE v.empresa_id=$1::uuid AND v.festa_id=$2::uuid AND v.encerrada_em IS NULL`, [empresaId, festaId])).rows;
  const sug = sugestaoDaFesta(entrada, regra, abertas);
  exigir(sug.ok && mesmaPrevia(i.previa, previaDe(sug)), MSG_SUGESTAO_MUDOU);
  const sel = conferirSelecao(sug, i.selecao);
  exigir(sel, MSG_SELECAO_INVALIDA, 400);
  exigirRefComData(ref);
  const turnos = [];
  for (const it of sel.itens) {
    const e = it.funcao.entrada!;
    turnos.push({ ...it, turno: await turnoReal(tx, e.data, e.horaInicio, e.horaFim) });
  }
  // Um aviso só para o lote: as funções cujo turno (com a folga da regra) passa do horário da festa, com os horários.
  const janela = janelaDaFesta(ref);
  const fora = turnos.filter(t => foraDoHorario(t.turno, janela));
  const avisos: Aviso[] = fora.length ? [{ tipo: 'FORA_DO_HORARIO', mensagem: `${mensagemForaDoHorario(ref)} ${fora.map(t =>
    `${t.funcao.rotulo}: ${local(t.turno.inicio).slice(11)}–${local(t.turno.fim).slice(11)}`).join('; ')}.` }] : [];
  decidirAvisos(avisos, i.confirmarAvisos);
  const vagaIds: string[] = [];
  for (const t of turnos) {
    for (let n = 0; n < t.quantidade; n++) {
      vagaIds.push(await inserirVaga(a, { funcao: t.funcao.rotulo, tarefas: '', turno: t.turno, valor: null,
        avisos: fora.includes(t) ? avisos : [], chave: null, payloadHash: null, origem: 'SUGESTAO' }));
    }
  }
  const resultado = { vagaIds, criadas: vagaIds.length };
  // r2 (P2-1 do Astra): cada função uma vez, com o que faltava e o que foi pedido, dimensionado para caber no CHECK da 167.
  const pedidasPorChave = new Map(turnos.map(t => [t.funcao.chave, t.quantidade]));
  await evento(tx, { empresaId, festaId, usuarioId: s.usuario_id, chave, payloadHash, tipo: 'SUGESTAO_APLICADA', dados: reciboDoLote({
    regraId: regra.id, regraRevisao: regra.revisao, faixa: sug.faixa, convidados: entrada.convidados,
    funcoes: sug.funcoes.filter(f => !f.ajuste && !f.soNaFesta && f.faltam > 0).map(f => ({ rotulo: f.rotulo, faltavam: f.faltam, pedidas: pedidasPorChave.get(f.chave) ?? 0 })),
    avisos: avisos.map(x => x.tipo), vagaIds,
  }) });
  return resultado;
}

/**
 * mais_vagas (tela B): cria `quantidade` vagas iguais à vaga dada (função, tarefas, turno e valor copiados; o valor nunca sai na
 * resposta). Faz parte da chamada em lote: sem a 175, 503 sem gravar nada. Aviso de horário uma vez. Cada vaga tem o seu VAGA_CRIADA; a chave do comando fica no último, com o
 * resultado do lote (o tipo do evento é fixo na 170, sem recibo próprio). Não mexe na vaga dada nem em convites.
 */
async function maisVagas(a: Ambito, i: Extract<ComandoEquipe, { acao: 'mais_vagas' }>) {
  const { tx, tenant, ref, chave, payloadHash } = a;
  exigir(await chamadaInstalada(tx), MSG_CHAMADA_INDISPONIVEL, 503);
  const v = await vagaTravada(a, i.vagaId, i.revisao);
  exigir(!revisaoPendente(v, ref), MSG_REVISAR);
  const turno = { inicio: new Date(v.inicio), fim: new Date(v.fim) };
  const avisos = await avisosDoTurno(tx, tenant.empresaComprovada, turno, ref, null, null);
  decidirAvisos(avisos, i.confirmarAvisos);
  const vagaIds: string[] = [];
  for (let n = 0; n < i.quantidade; n++) {
    const ultima = n === i.quantidade - 1;
    // Início e fim copiados da linha da vaga modelo no banco (B1b-2 r3, P2 do Astra): sem a 182, um modelo às 22:00:00.000001
    // gera cópias no mesmo instante exato e elas ficam no grupo dele.
    vagaIds.push(await inserirVaga(a, { funcao: v.funcao, tarefas: v.tarefas ?? '', turno, valor: v.valor_centavos, avisos, origem: 'MAIS_VAGAS', turnoDe: v.id,
      chave: ultima ? chave : null, payloadHash: ultima ? payloadHash : null, ...(ultima ? { resultado: { modelo: v.id, criadas: i.quantidade, vagaIds: [...vagaIds] } } : {}) }));
  }
  return { modelo: v.id, criadas: vagaIds.length, vagaIds };
}

async function executar(a: Ambito, i: ComandoEquipe): Promise<Record<string, unknown>> {
  const { tx, s, tenant, gestao, festaId, c, ref, chave, payloadHash } = a;
  const empresaId = tenant.empresaComprovada;
  const base = { empresaId, festaId, usuarioId: s.usuario_id, chave, payloadHash };
  if (i.acao === 'criar_vaga') {
    exigirRefComData(ref);
    const turno = await turnoReal(tx, i.data, i.horaInicio, i.horaFim);
    const avisos = await avisosDoTurno(tx, empresaId, turno, ref, null, null);
    decidirAvisos(avisos, i.confirmarAvisos);
    const valor = gestao ? (i.valorCentavos ?? null) : null;
    const vagaId = await inserirVaga(a, { funcao: i.funcao, tarefas: i.tarefas, turno, valor, avisos, chave, payloadHash });
    return { vagaId };
  }
  if (i.acao === 'aplicar_sugestao') return aplicarSugestao(a, i);
  if (i.acao === 'mais_vagas') return maisVagas(a, i);
  // Designar com a 175 (r8, P1 do Astra): as vagas da função são travadas em ordem de id antes da vaga, como na chamada, porque
  // a designação encerra os convites de chamada da pessoa nas vagas do grupo (encerrarChamadasDaPessoa). Sem a 175, igual a antes.
  const comChamada = i.acao === 'designar' && await chamadaInstalada(tx);
  const funcaoLida = comChamada ? (await tx.query<{ funcao: string }>('SELECT funcao FROM festa_vagas WHERE id=$1::uuid AND empresa_id=$2::uuid AND festa_id=$3::uuid',
    [i.vagaId, empresaId, festaId])).rows[0]?.funcao : undefined;
  if (comChamada && funcaoLida !== undefined) await tx.query(`SELECT id FROM festa_vagas WHERE empresa_id=$1::uuid AND festa_id=$2::uuid AND (funcao=$3 OR id=$4::uuid)
    ORDER BY id FOR UPDATE`, [empresaId, festaId, funcaoLida, i.vagaId]);
  const v = await vagaTravada(a, i.vagaId, i.revisao);
  // A função mudou entre a leitura e a trava: o conjunto travado não é o da vaga (a revisão já recusaria; conferido à parte).
  if (comChamada) exigir(v.funcao === funcaoLida, MSG_TELA_ANTIGA_VAGA);
  // M02-F2: mudança da vaga por fora do convite revoga a oferta aberta na mesma transação (se a ação falhar, nada muda).
  const revoga = REVOGA_OFERTA[i.acao];
  if (revoga && i.acao !== 'editar_vaga') await revogarOfertasAbertas(tx, { empresaId, vagaIds: [v.id], motivo: revoga, usuarioId: s.usuario_id, manterChamadas: i.acao === 'designar' });
  const pendente = revisaoPendente(v, ref);
  const turnoAtual = { inicio: new Date(v.inicio), fim: new Date(v.fim) };
  if (i.acao === 'editar_vaga') {
    exigir(!pendente, MSG_REVISAR);
    const turno = await turnoReal(tx, i.data, i.horaInicio, i.horaFim);
    const mudaValor = gestao && i.valorCentavos !== undefined;
    // r7 (P2 do Astra): os valores efetivos comparados com a vaga travada. Sem diferença em função, tarefas, turno e valor, nada
    // da vaga é regravado: a revisão fica a mesma (é a que o convite aberto guarda) e o convite segue valendo pelo link já
    // enviado. Com qualquer diferença (inclusive só o valor ou só as tarefas), o convite aberto é revogado, como antes, e na
    // mesma ordem de travas (vaga → oferta → profissional).
    const mudou = i.funcao !== v.funcao || i.tarefas !== (v.tarefas ?? '') || turno.inicio.getTime() !== turnoAtual.inicio.getTime()
      || turno.fim.getTime() !== turnoAtual.fim.getTime() || (mudaValor && (i.valorCentavos ?? null) !== v.valor_centavos);
    if (mudou) await revogarOfertasAbertas(tx, { empresaId, vagaIds: [v.id], motivo: revoga!, usuarioId: s.usuario_id });
    const t = await titularComProfissionalTravado(a, v.id);
    exigirTitularComDados(t, turno);
    // Titular vindo de aceite e termos novos (função, tarefas ou turno): a escala dele termina ao salvar (r4, P1 do Astra).
    const aceite = t ? await aceiteDaDesignacao(tx, empresaId, t.id) : null;
    const encerra = !!aceite && termosDoAceiteMudam(aceite, { funcao: i.funcao, tarefas: i.tarefas, inicio: turno.inicio, fim: turno.fim,
      ref_estabelecimento_id: v.ref_estabelecimento_id, ref_salao_id: v.ref_salao_id });
    // Titular que continua na vaga e horário novo à noite (B1b): quem tem 16 ou 17 anos não fica escalado no turno da noite.
    if (t && !encerra && mudou) exigir(!(await menorNoTurnoNoturno(tx, { empresaId, prestadorId: t.prestador_id, inicio: turno.inicio, fim: turno.fim })), mensagemMenorNoturnoPainel(t.nome));
    const avisos = [...(encerra ? [avisoAceiteEncerra(t!.nome)] : []), ...await avisosDoTurno(tx, empresaId, turno, ref, encerra ? null : t?.prestador_id ?? null, v.id)];
    decidirAvisos(avisos, i.confirmarAvisos);
    if (mudou) await tx.query(`UPDATE festa_vagas SET funcao=$3,tarefas=NULLIF($4,''),inicio=$5,fim=$6,valor_centavos=CASE WHEN $7 THEN $8::bigint ELSE valor_centavos END,
      revisao=revisao+1,atualizado_em=clock_timestamp() WHERE id=$1 AND empresa_id=$2`,
    [v.id, empresaId, i.funcao, i.tarefas, turno.inicio, turno.fim, mudaValor, mudaValor ? i.valorCentavos : null]);
    if (encerra) await encerrarAceite(tx, { empresaId, vagaId: v.id, designacaoId: t!.id, aceite: aceite!, usuarioId: s.usuario_id, origem: 'VAGA_ATUALIZADA' });
    const resultado = { vagaId: v.id };
    await evento(tx, { ...base, vagaId: v.id, prestadorId: encerra ? t!.prestador_id : null, tipo: 'VAGA_ATUALIZADA', dados: {
      antes: { funcao: v.funcao, tarefas: v.tarefas ?? '', turno: turnoJson(turnoAtual) }, depois: { funcao: i.funcao, tarefas: i.tarefas, turno: turnoJson(turno) },
      avisos: avisos.map(x => x.tipo), turnoMudou: mudou && extremosMudam(v, turno),
      ...(encerra ? { titularEncerrado: { prestadorId: t!.prestador_id, nome: t!.nome }, motivo: MOTIVO_TERMOS_MUDARAM } : {}), resultado,
    }, valores: mudaValor ? { vagaAntes: v.valor_centavos, vagaDepois: i.valorCentavos ?? null } : null });
    return resultado;
  }
  if (i.acao === 'designar') {
    exigir(!pendente, MSG_REVISAR);
    const p = (await tx.query<{ id: string; nome: string; ativo: boolean; valor_padrao_centavos: number | null }>(
      'SELECT id,nome,ativo,valor_padrao_centavos::int AS valor_padrao_centavos FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid FOR UPDATE', [i.prestadorId, empresaId])).rows[0];
    exigir(p, 'Profissional não encontrado.', 404);
    exigir(p.ativo, 'Profissional inativo: reative o cadastro antes de escalar.');
    // Trava de 16 e 17 anos no turno da noite (B1b, regra de Felipe 22/12): lida com o cadastro já travado, antes de gravar.
    exigir(!(await menorNoTurnoNoturno(tx, { empresaId, prestadorId: p.id, vagaId: v.id })), mensagemMenorNoturnoPainel(p.nome));
    const atual = await titularAberto(a, v.id);
    exigir(!atual || atual.prestador_id !== p.id, 'Este profissional já é o titular da vaga.');
    if (atual) exigir(i.motivo.trim().length >= 3, 'Informe o motivo da troca.', 400);
    const avisos = await avisosDoTurno(tx, empresaId, turnoAtual, ref, p.id, v.id);
    decidirAvisos(avisos, i.confirmarAvisos);
    // Gestão: valor informado ou, sem ele, cópia do valor da vaga ou do padrão do profissional NESTE momento (mudar o padrão
    // depois não altera esta designação). Quem só opera: valor desconhecido, "a confirmar pela Gestão".
    const valor = gestao ? (i.valorCentavos !== undefined ? i.valorCentavos : (v.valor_centavos ?? p.valor_padrao_centavos ?? null)) : null;
    if (atual) await tx.query('UPDATE festa_designacoes SET fim_vigencia=clock_timestamp(),motivo_fim=$3,encerrada_por=$4 WHERE id=$1 AND empresa_id=$2',
      [atual.id, empresaId, motivoDaSaida(atual, i.motivo.trim()), s.usuario_id]);
    const d = (await tx.query<{ id: string }>(`INSERT INTO festa_designacoes(empresa_id,vaga_id,prestador_id,valor_centavos,valor_a_confirmar,criada_por)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, [empresaId, v.id, p.id, valor, !gestao, s.usuario_id])).rows[0];
    await subirRevisao(a, v.id);
    if (comChamada) await encerrarChamadasDaPessoa(tx, { empresaId, festaId, vaga: v, prestadorId: p.id, usuarioId: s.usuario_id });
    const resultado = { vagaId: v.id, designacaoId: d.id };
    await evento(tx, { ...base, vagaId: v.id, prestadorId: p.id, tipo: atual ? 'TITULAR_TROCADO' : 'TITULAR_DESIGNADO', dados: {
      de: atual ? { prestadorId: atual.prestador_id, nome: atual.nome } : null, para: { prestadorId: p.id, nome: p.nome },
      motivo: atual ? motivoDaSaida(atual, i.motivo.trim()) : null, aConfirmar: !gestao, avisos: avisos.map(x => x.tipo), resultado,
    }, valores: { anterior: atual ? (atual.valor_a_confirmar ? null : atual.valor_centavos) : null, novo: valor } });
    return resultado;
  }
  if (i.acao === 'remover_titular') {
    const atual = await titularAberto(a, v.id);
    exigir(atual, 'A vaga não tem titular.');
    await tx.query('UPDATE festa_designacoes SET fim_vigencia=clock_timestamp(),motivo_fim=$3,encerrada_por=$4 WHERE id=$1 AND empresa_id=$2', [atual.id, empresaId, motivoDaSaida(atual, i.motivo), s.usuario_id]);
    await subirRevisao(a, v.id);
    const resultado = { vagaId: v.id };
    await evento(tx, { ...base, vagaId: v.id, prestadorId: atual.prestador_id, tipo: 'TITULAR_REMOVIDO', dados: { de: { prestadorId: atual.prestador_id, nome: atual.nome }, motivo: motivoDaSaida(atual, i.motivo), resultado },
      valores: { anterior: atual.valor_a_confirmar ? null : atual.valor_centavos } });
    return resultado;
  }
  if (i.acao === 'confirmar_valor') {
    exigir(gestao, MSG_SO_GESTAO_VALOR, 403);
    const atual = await titularAberto(a, v.id);
    exigir(atual, 'A vaga não tem titular.');
    await tx.query('UPDATE festa_designacoes SET valor_centavos=$3,valor_a_confirmar=false WHERE id=$1 AND empresa_id=$2', [atual.id, empresaId, i.valorCentavos]);
    await subirRevisao(a, v.id);
    const resultado = { vagaId: v.id, designacaoId: atual.id };
    await evento(tx, { ...base, vagaId: v.id, prestadorId: atual.prestador_id, tipo: 'VALOR_CONFIRMADO', dados: { para: { prestadorId: atual.prestador_id, nome: atual.nome }, resultado },
      valores: { anterior: atual.valor_a_confirmar ? null : atual.valor_centavos, novo: i.valorCentavos } });
    return resultado;
  }
  if (i.acao === 'revisar_turno') {
    exigirRefComData(ref);
    const turno = await turnoReal(tx, i.data, i.horaInicio, i.horaFim);
    const t = await titularComProfissionalTravado(a, v.id);
    exigirTitularComDados(t, turno);
    // Turno, unidade ou salão novos para um titular vindo de aceite: a escala dele termina ao salvar (r4, P1 do Astra).
    const aceite = t ? await aceiteDaDesignacao(tx, empresaId, t.id) : null;
    const encerra = !!aceite && termosDoAceiteMudam(aceite, { funcao: v.funcao, tarefas: v.tarefas, inicio: turno.inicio, fim: turno.fim,
      ref_estabelecimento_id: ref.estabelecimentoId ?? null, ref_salao_id: ref.salaoId ?? null });
    // Titular que continua na vaga e turno novo à noite (B1b, r1 do Astra): quem tem 16 ou 17 anos não fica escalado à noite.
    if (t && !encerra) exigir(!(await menorNoTurnoNoturno(tx, { empresaId, prestadorId: t.prestador_id, inicio: turno.inicio, fim: turno.fim })), mensagemMenorNoturnoPainel(t.nome));
    const avisos = [...(encerra ? [avisoAceiteEncerra(t!.nome)] : []), ...await avisosDoTurno(tx, empresaId, turno, ref, encerra ? null : t?.prestador_id ?? null, v.id)];
    decidirAvisos(avisos, i.confirmarAvisos);
    await tx.query(`UPDATE festa_vagas SET inicio=$3,fim=$4,ref_versao_id=$5,ref_data=$6::date,ref_inicio=$7::time,ref_fim=$8::time,
        ref_estabelecimento_id=$9,ref_salao_id=$10,revisao=revisao+1,atualizado_em=clock_timestamp()
      WHERE id=$1 AND empresa_id=$2`, [v.id, empresaId, turno.inicio, turno.fim, c.versao_id, ref.data, ref.inicio, ref.fim, ref.estabelecimentoId ?? null, ref.salaoId ?? null]);
    if (encerra) await encerrarAceite(tx, { empresaId, vagaId: v.id, designacaoId: t!.id, aceite: aceite!, usuarioId: s.usuario_id, origem: 'TURNO_REVISADO' });
    const resultado = { vagaId: v.id };
    await evento(tx, { ...base, vagaId: v.id, prestadorId: encerra ? t!.prestador_id : null, tipo: 'TURNO_REVISADO', dados: {
      antes: { festa: refDaVaga(v), turno: turnoJson(turnoAtual) }, mudou: mudancas(refDaVaga(v), ref),
      depois: { festa: ref, turno: turnoJson(turno) }, avisos: avisos.map(x => x.tipo), turnoMudou: extremosMudam(v, turno),
      ...(encerra ? { titularEncerrado: { prestadorId: t!.prestador_id, nome: t!.nome }, motivo: MOTIVO_TERMOS_MUDARAM } : {}), resultado,
    } });
    return resultado;
  }
  // encerrar_vaga
  const atual = await titularAberto(a, v.id);
  if (atual) await tx.query('UPDATE festa_designacoes SET fim_vigencia=clock_timestamp(),motivo_fim=$3,encerrada_por=$4 WHERE id=$1 AND empresa_id=$2', [atual.id, empresaId, motivoDaSaida(atual, i.motivo), s.usuario_id]);
  await tx.query(`WITH agora AS (SELECT clock_timestamp() AS t) UPDATE festa_vagas x SET encerrada_em=agora.t,encerrada_motivo=$3,revisao=x.revisao+1,atualizado_em=agora.t
    FROM agora WHERE x.id=$1 AND x.empresa_id=$2`, [v.id, empresaId, motivoDaSaida(atual, i.motivo)]);
  const resultado = { vagaId: v.id };
  await evento(tx, { ...base, vagaId: v.id, prestadorId: atual?.prestador_id ?? null, tipo: 'VAGA_ENCERRADA', dados: { motivo: motivoDaSaida(atual, i.motivo), titular: atual ? { prestadorId: atual.prestador_id, nome: atual.nome } : null, resultado },
    valores: atual ? { anterior: atual.valor_a_confirmar ? null : atual.valor_centavos } : null });
  return resultado;
}

export async function comandarEquipe(festaId: string, raw: unknown, ctx: Contexto) {
  const i = comandoEquipeSchema.parse(raw);
  return withTransaction(async tx => {
    const { s, tenant } = await abrir(tx, ctx, true);
    await autorizar(tx, tenant, 'FESTA_OPERAR');
    // M02-F1c.2: o lote da sugestão só existe com a regra (169) e o recibo (170). Sem eles o 503 antecede as travas DA FESTA
    // (fechamento, contrato e fluxo, abaixo) e qualquer SQL nas tabelas da regra; a sessão e o vínculo já foram travados e
    // conferidos em abrir(). Sem os dois nada foi gravado por esse comando, então não há replay.
    if (i.acao === 'aplicar_sugestao') exigir(await sugestaoInstalada(tx), MSG_SUGESTAO_INDISPONIVEL, 503);
    // Mais vagas iguais sem a 175 (r9, P3 do Astra): o 503 vem antes da conferência da versão da tela.
    if (i.acao === 'mais_vagas') exigir(await chamadaInstalada(tx), MSG_CHAMADA_INDISPONIVEL, 503);
    const empresaId = tenant.empresaComprovada, gestao = veValores(tenant.papelAtual);
    const pre = await festaNoTenant(tx, empresaId, festaId);
    exigir(pre, 'Festa não encontrada.', 404);
    // Mesma ordem de travas do cancelamento e das Festas: fechamento → contrato → fluxo.
    const c = await contratoDaFesta(tx, pre.contrato_id, true);
    const f = await festaNoTenant(tx, empresaId, festaId);
    exigir(f, 'Festa não encontrada.', 404);
    const payloadHash = hash({ festaId, ...i });
    const replay = await repeticao(tx, empresaId, i.chave, payloadHash, s, festaId);
    if (replay) { await revalidarTenant(tx, tenant); return replay; }
    exigir(c.versao_id === i.versaoId, MSG_TELA_ANTIGA_FESTA);
    exigir(!f.invalidada_em, 'Esta Festa foi removida e permanece somente para consulta.');
    exigir(c.status !== 'CANCELADO', 'Contratação cancelada: Festa disponível somente para consulta.');
    if (!gestao && 'valorCentavos' in i && i.valorCentavos !== undefined) throw new FestaError(MSG_SO_GESTAO_VALOR, 403);
    const resultado = await executar({ tx, s, tenant, gestao, festaId, c, ref: await refDaFesta(tx, c), chave: i.chave, payloadHash }, i);
    await revalidarTenant(tx, tenant);
    return resultado;
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Profissionais (cadastro local por empresa)
// ---------------------------------------------------------------------------------------------------------------------

type PrestadorLinha = { id: string; tipo: string; nome: string; telefone: string | null; funcoes: string[]; valor_padrao_centavos: number | null; ativo: boolean; revisao: number };
const COLUNAS_PRESTADOR = 'p.id,p.tipo,p.nome,p.telefone,p.funcoes,p.valor_padrao_centavos::int AS valor_padrao_centavos,p.ativo,p.revisao';
function prestadorSaida(p: PrestadorLinha, gestao: boolean) {
  return { id: p.id, tipo: p.tipo, nome: p.nome, telefone: p.telefone, funcoes: p.funcoes, ativo: p.ativo, revisao: p.revisao,
    ...(gestao ? { valorPadraoCentavos: p.valor_padrao_centavos } : {}) };
}

export async function consultarPrestadores(ctx: Contexto, filtro: { busca?: string | null; incluirInativos?: boolean } = {}) {
  return withTransaction(async tx => {
    const { tenant } = await abrir(tx, ctx, false);
    const caps = await capacidades(tx, tenant);
    exigir(caps.includes('FESTA_CONSULTAR'), 'Capacidade necessária: FESTA_CONSULTAR.', 403);
    const gestao = veValores(tenant.papelAtual);
    const busca = (filtro.busca ?? '').trim().slice(0, 60);
    const digitos = busca.replace(/\D+/g, '');
    const linhas = (await tx.query<PrestadorLinha & { removido: boolean }>(`SELECT ${COLUNAS_PRESTADOR},(NOT p.ativo AND ${SQL_DADOS_REMOVIDOS}) AS removido FROM prestadores p
      WHERE p.empresa_id=$1::uuid AND ($2::boolean OR p.ativo)
        AND ($3::text='' OR (p.nome ILIKE '%'||$3||'%' AND ($5::boolean OR p.ativo OR NOT ${SQL_DADOS_REMOVIDOS})) OR EXISTS(SELECT 1 FROM unnest(p.funcoes) f WHERE f ILIKE '%'||$3||'%') OR ($4::text<>'' AND p.telefone LIKE '%'||$4||'%'))
      ORDER BY p.ativo DESC,CASE WHEN $5::boolean OR p.ativo OR NOT ${SQL_DADOS_REMOVIDOS} THEN p.nome ELSE '${NOME_REMOVIDO}' END,p.id LIMIT 200`, [tenant.empresaComprovada, !!filtro.incluirInativos, busca.replace(/[%_\\]/g, ''), digitos, gestao])).rows;
    await revalidarTenant(tx, tenant);
    return { total: linhas.length, podeOperar: caps.includes('FESTA_OPERAR'), veValores: gestao, prestadores: linhas.map(p => ({ ...prestadorSaida(p, gestao), ...(p.removido ? { dadosRemovidos: true, ...(gestao ? {} : { nome: NOME_REMOVIDO }) } : {}) })) };
  });
}

export async function comandarPrestador(raw: unknown, ctx: Contexto) {
  const i = prestadorSchema.parse(raw);
  return withTransaction(async tx => {
    const { s, tenant } = await abrir(tx, ctx, true);
    await autorizar(tx, tenant, 'FESTA_OPERAR');
    const empresaId = tenant.empresaComprovada, gestao = veValores(tenant.papelAtual);
    const payloadHash = hash(i);
    const replay = await repeticao(tx, empresaId, i.chave, payloadHash, s, null);
    if (replay) { await revalidarTenant(tx, tenant); return replay; }
    if (!gestao && i.valorPadraoCentavos !== undefined) throw new FestaError(MSG_SO_GESTAO_VALOR, 403);
    const base = { empresaId, festaId: null, usuarioId: s.usuario_id, chave: i.chave, payloadHash };
    if (i.acao === 'criar') {
      const valor = gestao ? (i.valorPadraoCentavos ?? null) : null;
      const p = (await tx.query<{ id: string; revisao: number }>(`INSERT INTO prestadores(empresa_id,tipo,nome,telefone,funcoes,valor_padrao_centavos,ativo,criado_por)
        VALUES($1,$2,$3,$4,$5::text[],$6,$7,$8) RETURNING id,revisao`, [empresaId, i.tipo, i.nome, i.telefone, i.funcoes, valor, i.ativo, s.usuario_id])).rows[0];
      const resultado = { prestadorId: p.id, revisao: p.revisao };
      await evento(tx, { ...base, prestadorId: p.id, tipo: 'PRESTADOR_CRIADO', dados: { nome: i.nome, tipo: i.tipo, funcoes: i.funcoes, ativo: i.ativo, resultado },
        valores: valor !== null ? { padraoNovo: valor } : null });
      await revalidarTenant(tx, tenant);
      return resultado;
    }
    // Inativação (varredura r4): os convites abertos dele são revogados (vagas travadas antes do cadastro, na ordem do aceite).
    // Sem a 168 não faz nada. Designações nunca mudam aqui (regra da F1). Se a revisão não conferir, a transação desfaz tudo.
    const revogados = !i.ativo ? await revogarOfertasDoPrestador(tx, { empresaId, prestadorId: i.id, usuarioId: s.usuario_id }) : 0;
    const antes = (await tx.query<PrestadorLinha>(`SELECT ${COLUNAS_PRESTADOR} FROM prestadores p WHERE p.id=$1::uuid AND p.empresa_id=$2::uuid FOR UPDATE`, [i.id, empresaId])).rows[0];
    exigir(antes, 'Profissional não encontrado.', 404);
    exigir(antes.revisao === i.revisao, MSG_TELA_ANTIGA_PRESTADOR);
    // Dados removidos a pedido (D-EF-8): o cadastro não volta. A mesma pessoa entra com um cadastro novo.
    exigir(antes.ativo || !(await dadosJaRemovidos(tx, empresaId, antes.id)), MSG_JA_REMOVIDO);
    const mudaValor = gestao && i.valorPadraoCentavos !== undefined;
    // Só o cadastro muda: designações já feitas guardam o próprio valor e nunca são tocadas aqui.
    const p = (await tx.query<{ revisao: number }>(`UPDATE prestadores SET tipo=$3,nome=$4,telefone=$5,funcoes=$6::text[],ativo=$7,
      valor_padrao_centavos=CASE WHEN $8 THEN $9::bigint ELSE valor_padrao_centavos END,revisao=revisao+1,atualizado_em=clock_timestamp()
      WHERE id=$1 AND empresa_id=$2 RETURNING revisao`, [antes.id, empresaId, i.tipo, i.nome, i.telefone, i.funcoes, i.ativo, mudaValor, mudaValor ? i.valorPadraoCentavos : null])).rows[0];
    const resultado = { prestadorId: antes.id, revisao: p.revisao };
    await evento(tx, { ...base, prestadorId: antes.id, tipo: 'PRESTADOR_ATUALIZADO', dados: {
      antes: { nome: antes.nome, tipo: antes.tipo, funcoes: antes.funcoes, ativo: antes.ativo }, depois: { nome: i.nome, tipo: i.tipo, funcoes: i.funcoes, ativo: i.ativo },
      ...(revogados ? { convitesRevogados: revogados } : {}), resultado,
    }, valores: mudaValor ? { padraoAntes: antes.valor_padrao_centavos, padraoNovo: i.valorPadraoCentavos ?? null } : null });
    await revalidarTenant(tx, tenant);
    return resultado;
  });
}

export { FestaError };
