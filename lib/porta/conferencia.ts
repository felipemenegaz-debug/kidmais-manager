import { createHash } from 'node:crypto';
import type { DbExecutor } from '../db/contracts';
import { registrarAuditoria } from '../clientes/repositories/auditoria.repository';
import { valorPorPessoaDoContrato } from '../contratos/documento/oficial/configuracao';
import { hojeBrasilia, reaisDe, somarDias } from '../financeiro/calculos';
import { auditarAvulsaCancelada, criarEntradaManual } from '../financeiro/servico';
import { contratadosDoSnapshot, detalhar, janelaDaPorta, podeConferirDesde, repetidas } from './domain';
import { comandoConferenciaSchema, type ComandoConferencia } from './schema';
import { abrirEscrita, abrirLeitura, chaveDa, conviteDaFesta, exigirPorta, festaNaPorta, lerChegadas, lerConferencias, lerLista, MSG_PORTA_INDISPONIVEL, paraContar, regraDaFesta,
  temConferencias, type Contexto, type LinhaConferencia, type LinhaFesta } from './service';

/**
 * Conferência da festa (190, F2a) e cobrança separada (F2b). Só a Gestão (FESTA_CORRIGIR): aqui aparece valor. A decisão guarda a contagem que
 * a pessoa viu. Cobrar cria uma entrada avulsa em Contas a receber; contrato, versão, parcelas e valor contratado não são tocados, e nada é
 * enviado para a família. Sem a 190, a conta aparece e fechar responde 503.
 */
const SO_GESTAO = 'Somente a Gestão confere a contagem e cobra.';
const MSG_CONTAGEM_MUDOU = 'A contagem mudou enquanto você conferia. Veja os números de novo.';
const DIAS_PARA_VENCER = 7;

/** Valor por pessoa a mais escrito no contrato vigente, lido do modelo do documento gerado. Contrato do próprio buffet, importado ou sem esse valor: null, e a Gestão digita. */
async function valorDoContrato(tx: DbExecutor, festaId: string) {
  const d = (await tx.query<{ codigo: string }>(`SELECT d.template_codigo AS codigo FROM festas f JOIN contrato_fluxos cf ON cf.contrato_id=f.contrato_id
    JOIN contrato_documentos d ON d.contrato_versao_id=cf.versao_vigente_id AND d.categoria='CONTRATO' WHERE f.id=$1::uuid ORDER BY d.revisao DESC, d.criado_em DESC, d.id LIMIT 1`, [festaId])).rows[0];
  return d ? valorPorPessoaDoContrato(d.codigo) : null;
}

const ordenado = (o: object) => Object.entries(o).sort(([a], [b]) => a < b ? -1 : 1), resumoDe = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');

async function ler(tx: DbExecutor, empresaId: string, festaId: string, f: LinhaFesta) {
  const regra = await regraDaFesta(tx, empresaId, festaId), chegadas = await lerChegadas(tx, festaId), { validas } = chegadas;
  const contratados = contratadosDoSnapshot(f.snapshot);
  const { itens } = await lerLista(tx, await conviteDaFesta(tx, empresaId, festaId), contratados, new Set(validas.flatMap(m => chaveDa(m) ?? [])));
  const dobradas = new Set(repetidas(itens, validas.map(m => ({ chave: chaveDa(m), aparelho: m.aparelho, adultos: m.adultos, criancas: m.criancas }))));
  const contagem = detalhar(paraContar(validas), regra.regra, contratados);
  return { regra, chegadas: validas.length, marcacoes: chegadas.linhas, contagem, assinatura: resumoDe([ordenado(contagem), ordenado(regra.regra)]),
    repetidas: itens.filter(i => dobradas.has(i.chave)).map(i => ({ chave: i.chave, nome: i.nome, confirmados: i.situacao === 'CONFIRMADA' ? i.adultos + i.criancas : 0,
      marcacoes: validas.filter(m => chaveDa(m) === i.chave).map(m => ({ id: m.id, adultos: m.adultos, criancas: m.criancas, marcadoEm: m.marcado_em })) })) };
}

async function recebidoDa(tx: DbExecutor, entradaId: string) {
  return (await tx.query<{ recebido: number }>(`SELECT (CASE WHEN l.total IS NULL AND e.recebido_em IS NOT NULL THEN e.valor ELSE COALESCE(l.total, 0) END * 100)::float8 AS recebido
    FROM financeiro_entradas_manuais e LEFT JOIN LATERAL (SELECT sum(valor) AS total FROM financeiro_entradas_liquidacoes WHERE entrada_id=e.id) l ON true WHERE e.id=$1::uuid`, [entradaId])).rows[0]?.recebido ?? 0;
}

export async function consultarConferencia(festaId: string, ctx: Contexto) {
  return abrirLeitura(ctx, async (tx, t, pode, caps) => {
    exigirPorta(caps.includes('FESTA_CORRIGIR'), 'SEM_PERMISSAO', SO_GESTAO, 403);
    const empresaId = t.empresaComprovada, f = await festaNaPorta(tx, empresaId, festaId, true), instalada = await temConferencias(tx);
    const { regra, chegadas, marcacoes, contagem, assinatura, repetidas: aConferir } = await ler(tx, empresaId, festaId, f);
    const evento = (f.snapshot as { evento?: { data?: string; horarioInicio?: string; horarioFim?: string } }).evento;
    const desde = podeConferirDesde(janelaDaPorta(f.snapshot)), todas = await lerConferencias(tx, festaId), valendo = todas.find(c => !c.cancelada_em);
    const mostrar = (c: LinhaConferencia) => ({ id: c.id, decisao: c.decisao, contagem: c.contagem, pagantes: c.pagantes, contratados: c.contratados, quantidade: c.quantidade, valorCentavos: c.valor_unitario_centavos,
      vencimento: c.vencimento, motivo: c.motivo, por: c.por, em: c.criada_em, cancelada: c.cancelada_em && { em: c.cancelada_em, motivo: c.cancelada_motivo } });
    return {
      festaId, instalada, cancelada: f.invalidada || f.cancelada,
      festa: { nome: f.aniversariante?.trim().split(/\s+/)[0] ?? '', data: evento?.data?.slice(0, 10) ?? null, inicio: evento?.horarioInicio?.slice(0, 5) ?? null, fim: evento?.horarioFim?.slice(0, 5) ?? null },
      podeConferir: instalada && pode('FESTA_CORRIGIR'), desde, aberta: !!desde && f.agora >= desde,
      hoje: hojeBrasilia(f.agora), regra, contagem, chegadas, marcacoes, assinatura, repetidas: aConferir, valorContratoCentavos: await valorDoContrato(tx, festaId), vencimentoSugerido: somarDias(hojeBrasilia(f.agora), DIAS_PARA_VENCER),
      conferencia: valendo ? { ...mostrar(valendo), recebidoCentavos: valendo.entrada_id ? Math.round(await recebidoDa(tx, valendo.entrada_id)) : 0,
        // Regra 20: o que chega depois avisa e não muda a cobrança.
        mudou: valendo.marcacoes !== marcacoes || valendo.pagantes !== contagem.pagantes } : null,
      anteriores: todas.filter(c => c.cancelada_em).map(mostrar),
    };
  });
}

const hashDo = (i: ComandoConferencia) => resumoDe(ordenado(i));
const MSG_JA_CONFERIDA = 'Esta festa já foi conferida. Veja a decisão antes de mudar.';

async function fechar(festaId: string, i: Exclude<ComandoConferencia, { acao: 'cancelar' }>, ctx: Contexto) {
  return abrirEscrita(ctx, 'FESTA_CORRIGIR', async (tx, s, t) => {
    // A festa primeiro: quem é de outra empresa recebe 404, com ou sem a 190 e com qualquer id.
    await festaNaPorta(tx, t.empresaComprovada, festaId, true);
    exigirPorta(await temConferencias(tx), 'INDISPONIVEL', MSG_PORTA_INDISPONIVEL, 503);
    // provarTenant já travou a empresa: nenhuma marcação, conferência ou recebimento desta empresa entra até o fim.
    const empresaId = t.empresaComprovada, hash = hashDo(i);
    const repetida = (await tx.query<{ festa_id: string; empresa_id: string; pedido_hash: string }>('SELECT festa_id, empresa_id, pedido_hash FROM festa_conferencias WHERE id=$1::uuid', [i.id])).rows[0];
    if (repetida) { exigirPorta(repetida.empresa_id === empresaId && repetida.festa_id === festaId && repetida.pedido_hash === hash, 'JA_CONFERIDA', MSG_JA_CONFERIDA); return { id: i.id, repetida: true }; }

    const f = await festaNaPorta(tx, empresaId, festaId), desde = podeConferirDesde(janelaDaPorta(f.snapshot));
    exigirPorta(desde && f.agora >= desde, 'CEDO_PARA_CONFERIR', 'Confira a contagem depois do fim da festa.');
    exigirPorta(!(await lerConferencias(tx, festaId)).some(c => !c.cancelada_em), 'JA_CONFERIDA', MSG_JA_CONFERIDA);
    const { regra, chegadas, marcacoes, contagem: c, assinatura, repetidas: aConferir } = await ler(tx, empresaId, festaId, f);
    exigirPorta(chegadas, 'SEM_CHEGADAS', 'Nenhuma chegada foi marcada nesta festa.');
    exigirPorta(i.visto.pagantes === c.pagantes && i.visto.contratados === c.contratados && i.visto.marcacoes === marcacoes && i.visto.assinatura === assinatura, 'CONTAGEM_MUDOU', MSG_CONTAGEM_MUDOU);
    exigirPorta(aConferir.every(r => i.repetidasCertas.includes(r.chave)), 'REPETIDA_ABERTA', 'Confira as famílias marcadas em dois aparelhos antes de fechar.');

    const doContrato = await valorDoContrato(tx, festaId);
    let entradaId: string | null = null, decisao: LinhaConferencia['decisao'];
    if (i.acao === 'cobrar') {
      exigirPorta(c.acima > 0 && i.quantidade <= c.acima, 'NADA_A_COBRAR', c.acima ? `Só ${c.acima} a mais nesta festa.` : 'Ninguém a mais nesta festa.');
      exigirPorta(i.motivo || (i.quantidade === c.acima && (doContrato === null || doContrato === i.valorCentavos)), 'MOTIVO_OBRIGATORIO', 'Escreva o motivo da diferença.', 400);
      exigirPorta(i.vencimento >= hojeBrasilia(f.agora), 'DADOS_INVALIDOS', 'O vencimento não pode ser no passado.', 400);
      const total = i.quantidade * i.valorCentavos;
      exigirPorta(total <= 100_000_000_00, 'DADOS_INVALIDOS', 'O valor da cobrança é alto demais. Confira.', 400);
      const contratante = (f.snapshot as { contratante?: { nomeCompleto?: string } }).contratante?.nomeCompleto?.trim() ?? '';
      entradaId = (await criarEntradaManual(tx, empresaId, s.usuario_id, hojeBrasilia(f.agora), { descricao: `Convidados a mais: ${i.quantidade} x ${reaisDe(i.valorCentavos)}`, contraparte: [...contratante].slice(0, 160).join('') || null,
        festaId, valor: total / 100, vencimento: i.vencimento, status: 'A receber', chave: `conferencia:${i.id}` })).id;
      decisao = 'COBRAR';
    } else {
      // Sem o número de contratados no contrato não dá para dizer que ninguém passou: fechar pede motivo.
      const sobra = c.contratados === null || c.acima > 0;
      exigirPorta(!sobra || i.motivo, 'MOTIVO_OBRIGATORIO', 'Escreva por que não vai cobrar.', 400);
      decisao = sobra ? 'NAO_COBRAR' : 'SEM_EXCEDENTE';
    }
    const guardada = { ...c, regra: regra.regra, repetidasConferidas: aConferir.length };
    await tx.query(`INSERT INTO festa_conferencias (id, empresa_id, festa_id, decisao, contagem, pagantes, contratados, marcacoes, quantidade, valor_unitario_centavos, valor_contrato_centavos, vencimento, entrada_id, motivo, pedido_hash, criada_por)
      VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, $12::date, $13::uuid, $14, $15, $16::uuid)`, [i.id, empresaId, festaId, decisao, JSON.stringify(guardada), c.pagantes, c.contratados, marcacoes,
      ...(i.acao === 'cobrar' ? [i.quantidade, i.valorCentavos, doContrato, i.vencimento] : [null, null, doContrato, null]), entradaId, i.motivo, hash, s.usuario_id]);
    await registrarAuditoria({ atorTipo: 'USUARIO', usuarioId: s.usuario_id, acao: 'FESTA_CONTAGEM_CONFERIDA', entidadeTipo: 'FESTA', entidadeId: festaId, dadosAntes: null,
      dadosDepois: { conferenciaId: i.id, decisao, pagantes: c.pagantes, contratados: c.contratados, entradaId, ...(i.acao === 'cobrar' ? { quantidade: i.quantidade, valorCentavos: i.valorCentavos } : {}) },
      justificativa: i.motivo ?? 'Contagem da festa conferida', origem: 'FESTA', requestId: ctx.requestId, userAgent: ctx.userAgent }, tx);
    return { id: i.id, repetida: false };
  }, SO_GESTAO);
}

/** Cancela a decisão e, se houver, a cobrança dela, desde que nada tenha sido recebido. A festa volta a ficar por conferir. Vale também com o contrato cancelado. */
async function cancelar(festaId: string, i: Extract<ComandoConferencia, { acao: 'cancelar' }>, ctx: Contexto) {
  return abrirEscrita(ctx, 'FESTA_CORRIGIR', async (tx, s, t) => {
    await festaNaPorta(tx, t.empresaComprovada, festaId, true);
    exigirPorta(await temConferencias(tx), 'INDISPONIVEL', MSG_PORTA_INDISPONIVEL, 503);
    const c = (await tx.query<{ entrada_id: string | null; cancelada: boolean; decisao: string }>(`SELECT entrada_id, decisao, cancelada_em IS NOT NULL AS cancelada FROM festa_conferencias
      WHERE id=$1::uuid AND festa_id=$2::uuid AND empresa_id=$3::uuid FOR UPDATE`, [i.conferenciaId, festaId, t.empresaComprovada])).rows[0];
    exigirPorta(c, 'CONFERENCIA_NAO_ENCONTRADA', 'Conferência não encontrada nesta festa.', 404);
    if (c.cancelada) return { id: i.conferenciaId, repetida: true };
    if (c.entrada_id) {
      // Mesma trava de quem registra o recebimento (liquidarEntradaManual).
      await tx.query('SELECT 1 FROM financeiro_entradas_manuais WHERE id=$1::uuid FOR UPDATE', [c.entrada_id]);
      exigirPorta(await recebidoDa(tx, c.entrada_id) === 0, 'COM_RECEBIMENTO', 'Esta cobrança já tem recebimento e não pode ser cancelada.');
    }
    await tx.query('UPDATE festa_conferencias SET cancelada_por=$2::uuid, cancelada_em=clock_timestamp(), cancelada_motivo=$3 WHERE id=$1::uuid', [i.conferenciaId, s.usuario_id, i.motivo]);
    if (c.entrada_id) await auditarAvulsaCancelada(tx, t.empresaComprovada, s.usuario_id, c.entrada_id, i.motivo);
    await registrarAuditoria({ atorTipo: 'USUARIO', usuarioId: s.usuario_id, acao: 'FESTA_CONFERENCIA_CANCELADA', entidadeTipo: 'FESTA', entidadeId: festaId, dadosAntes: { conferenciaId: i.conferenciaId, decisao: c.decisao, entradaId: c.entrada_id },
      dadosDepois: null, justificativa: i.motivo, origem: 'FESTA', requestId: ctx.requestId, userAgent: ctx.userAgent }, tx);
    return { id: i.conferenciaId, repetida: false };
  }, SO_GESTAO);
}

export async function comandarConferencia(festaId: string, raw: unknown, ctx: Contexto) {
  const i = comandoConferenciaSchema.parse(raw);
  return i.acao === 'cancelar' ? cancelar(festaId, i, ctx) : fechar(festaId, i, ctx);
}
export type DadosDaConferencia = Awaited<ReturnType<typeof consultarConferencia>>;
