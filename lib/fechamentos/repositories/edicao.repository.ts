import {escolhasDisponiveis} from './escolhas-buffet';
import type { DbExecutor } from '../../db/contracts';
import type { FechamentoRecord } from './models';
import type { ResumoComercial } from '../../comercial/services';
import { criarFechamentoAdicional, listarAdicionaisDoFechamento } from './fechamento.repository';
import { escreverSalao, type OrigemSalao } from '../../agenda/escrever-salao.ts';
/** 094 instalada: o fechamento guarda o salão da festa. */
export async function salaoDaFestaInstalado(tx: DbExecutor) {
    const r = await tx.query<{ ok: boolean }>("SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='fechamentos' AND column_name='salao_id') ok");
    return r.rows[0]?.ok === true;
}
/** Data e hora no formato do PostgreSQL (`YYYY-MM-DD`, `HH:MM:SS`), para comparar valores do TypeScript com os do banco. */
export function horaCanonica(h: string) { return h.length === 5 ? `${h}:00` : h.slice(0, 8); }
/**
 * F4a (21.34.1): a mesma condição do CASE de `salao_id` em persistirEdicaoFechamento (abaixo), para quem precisa PREVER
 * a edição sem gravar (destino previsto do aceite). Muda data, início, fim ou configuração da agenda → o salão é solto.
 * Os dois lados são conferidos pelo teste estático da F4a (mesmos quatro campos).
 */
export function edicaoSoltaSalao(
    atual: { dataEvento: string; horarioInicio: string; horarioFim: string; configuracaoAgendaId: string | null },
    novo: { dataEvento: string; horarioInicio: string; horarioFim: string; configuracaoAgendaId: string | null }) {
    return atual.dataEvento.slice(0, 10) !== novo.dataEvento.slice(0, 10)
        || horaCanonica(atual.horarioInicio) !== horaCanonica(novo.horarioInicio)
        || horaCanonica(atual.horarioFim) !== horaCanonica(novo.horarioFim)
        || (atual.configuracaoAgendaId ?? null) !== (novo.configuracaoAgendaId ?? null);
}
/** Persistência interna do resultado validado pelo serviço de Fechamento. */
export async function persistirEdicaoFechamento(tx: DbExecutor, f: FechamentoRecord, resumo: ResumoComercial, marca: { caminho: 'EDICAO_LIMPA_SALAO'; origem: OrigemSalao }) {
    const campos = ['dataEvento', 'horarioInicio', 'horarioFim', 'configuracaoAgendaId', 'pacoteId', 'tabelaPrecoId', 'precoPacoteId', 'regraDescontoPacoteId', 'categoriaHorario', 'categoriaPrecoAplicada', 'convidados', 'convidadosFaturados', 'valorPacoteBase', 'descontoPercentual', 'valorDescontoPacote', 'valorPacoteAplicado', 'valorAdicionais', 'valorTabela', 'valorNegociado', 'valorAprovado', 'status', 'formaPagamentoPretendida', 'condicaoPagamento', 'idadeAniversarianteEvento', 'temaFesta', 'buffetStatus', 'buffetSalgados', 'buffetBebidas', 'buffetDoces', 'buffetBolo', 'buffetOutros', 'buffetLembrancinha', 'buffetEmpratado', 'buffetBombom', 'observacoesEquipe'] as const;
    const disponiveis=await escolhasDisponiveis(tx);
    const camposAtivos=campos.filter(k=>disponiveis||!['buffetLembrancinha','buffetEmpratado','buffetBombom'].includes(k));
    const setters = camposAtivos.map((key, i) => `${key.replace(/[A-Z]/g, c => '_' + c.toLowerCase())}=$${i + 2}`);
    // 094: mudar data, horário ou configuração da agenda solta o salão da festa (comparado com a linha antiga no próprio
    // UPDATE); o sistema escolhe de novo na confirmação/formalização. Sem a coluna (antes da 094), nada muda.
    // B6 (D-LIB-4): só grava NULL; com a coluna, a escrita passa pela marca do escritor.
    const comSalao = await salaoDaFestaInstalado(tx);
    if (comSalao) {
        const p = (k: (typeof camposAtivos)[number]) => '$' + (camposAtivos.indexOf(k) + 2);
        setters.push(`salao_id=CASE WHEN (data_evento,horario_inicio,horario_fim,configuracao_agenda_id) IS DISTINCT FROM (${p('dataEvento')}::date,${p('horarioInicio')}::time,${p('horarioFim')}::time,${p('configuracaoAgendaId')}::uuid) THEN NULL ELSE salao_id END`);
    }
    const sql = `UPDATE fechamentos SET ${setters.join(',')} WHERE id=$1`, valores = [f.id, ...camposAtivos.map(key => f[key] ?? null)];
    // Sempre pelo escritor: a guarda estática não distingue o ramo sem a coluna (mesmo texto); sem a 094 a marca é inócua.
    await escreverSalao(tx, { escritor: 'B6', ...marca }, sql, valores);
    const anteriores = await listarAdicionaisDoFechamento(f.id, tx);
    await tx.query('DELETE FROM fechamento_adicionais WHERE fechamento_id=$1', [f.id]);
    for (const a of resumo.adicionais.itens)
        await criarFechamentoAdicional({ fechamentoId: f.id, adicionalId: a.adicionalId, precoAdicionalId: a.precoRegraId, nomeAplicado: a.nome, unidadeCobrancaAplicada: a.unidadeCobranca, quantidade: a.quantidade, valorUnitarioAplicado: a.valorUnitarioAplicado, valorTotal: a.valorTotal, observacoes: anteriores.find(x => x.adicionalId === a.adicionalId)?.observacoes ?? null }, tx);
}
