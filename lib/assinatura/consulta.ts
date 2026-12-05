import type { DbExecutor } from '../db/contracts';
import type { TenantComprovado } from '../saas/provar-tenant.ts';
import { precoDoCiclo, ConfiguracaoComercialInvalida } from './configuracao.ts';
import { lerEstadoComercial } from './estado.ts';
import { configuracaoAsaas } from './asaas.ts';
import { consultarOfertas } from './ofertas.ts';
import { consultarRenovacao } from './renovacao-repositorio.ts';
import { consultarVagas } from './limites-usuarios.ts';
import { sinteseContratacao } from './comprovante.ts';
import { consultarBeneficioFundador } from './beneficio-fundador.ts';
import { resolverUnidades, unidadesLigadas } from './limites-unidades.ts';

/**
 * Tela "Assinatura" da empresa comprovada (E4/E8): situação, datas e exceções vigentes. Qualquer vínculo ativo
 * consulta; ações de cobrança (assinar, cancelar) são só da Gestão e chegam com o provedor (E8).
 * Nunca expõe motivo interno de exceção, ids do provedor, nem dados de outra empresa.
 */
export async function consultarAssinatura(tx: DbExecutor, tenant: TenantComprovado, env: Record<string, string | undefined> = process.env) {
    const estado = await lerEstadoComercial(tx, tenant.empresaComprovada);
    let precos: { MENSAL: number | null; ANUAL: number | null } = { MENSAL: null, ANUAL: null };
    let configuracaoValida = true;
    try {
        precos = { MENSAL: precoDoCiclo('MENSAL', env), ANUAL: precoDoCiclo('ANUAL', env) };
    }
    catch (error) {
        if (!(error instanceof ConfiguracaoComercialInvalida))
            throw error;
        configuracaoValida = false;
    }
    const a = estado.assinatura;
    // E8: só o necessário para a tela escolher as ações (sem ids do provedor nem valores).
    let cobranca = { disponivel: false, vinculada: false, provedorSituacao: null as string | null, sincronizadoEm: null as string | null };
    if (a && (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.cobranca_eventos') IS NOT NULL AS ok")).rows[0]?.ok) {
        const c = (await tx.query<{ vinculada: boolean; provedor_situacao: string | null; sincronizado_em: string | null }>(
            `SELECT provedor_assinatura_id IS NOT NULL AS vinculada, provedor_situacao,
                    to_char(sincronizado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS sincronizado_em
               FROM empresa_assinaturas WHERE empresa_id = $1::uuid`, [tenant.empresaComprovada])).rows[0];
        cobranca = { disponivel: configuracaoAsaas(env).ligado, vinculada: c?.vinculada === true, provedorSituacao: c?.provedor_situacao ?? null, sincronizadoEm: c?.sincronizado_em ?? null };
    }
    // U1 (138): só com UNIDADES_MULTIPLAS=true e ANTES das outras consultas do objeto (vagas, renovação...), que seguem na mesma
    // transação mesmo se a leitura falhar (savepoint). Usa o mesmo estado (mesmo instante): nenhuma segunda leitura do relógio.
    // Sem tabela, sem linha ou INDISPONIVEL = null (tela igual à de hoje); com a chave desligada a chave nem aparece.
    const unidades = unidadesLigadas(env) ? unidadesDaTela(await resolverUnidades(tx, tenant.empresaComprovada, { estado, soComLinha: true })) : undefined;
    return {
        ...(unidades !== undefined ? { unidades } : {}),
        vagas: await consultarVagas(tx, tenant.empresaComprovada),
        renovacao: await consultarRenovacao(tx, tenant.empresaComprovada),
        ofertas: await consultarOfertas(tx, tenant.empresaComprovada, env),
        // Síntese e comprovante (grupo B): identificação do contratante só para a Gestão.
        contratacao: tenant.papelAtual === 'REPRESENTANTE_AUTORIZADO' && a ? await sinteseContratacao(tx, tenant.empresaComprovada) : null,
        // Situação atual do benefício Fundador, separada do comprovante do aceite: também só para a Gestão.
        fundador: tenant.papelAtual === 'REPRESENTANTE_AUTORIZADO' && a ? await consultarBeneficioFundador(tx, tenant.empresaComprovada) : null,
        cobranca,
        instalado: estado.instalado,
        cobrado: a !== null,
        gestao: tenant.papelAtual === 'REPRESENTANTE_AUTORIZADO',
        agora: estado.agora,
        acesso: estado.acesso,
        assinatura: a ? { situacao: a.situacao, ciclo: a.ciclo, testeInicio: a.testeInicio, testeFim: a.testeFim, periodoAtualFim: a.periodoAtualFim, emAtrasoDesde: a.emAtrasoDesde, encerradaEm: a.encerradaEm } : null,
        excecoes: estado.excecoes.filter((e) => e.tipo !== 'EXTENSAO_TESTE').map((e) => ({ tipo: e.tipo, validaAte: e.validaAte })),
        precos: configuracaoValida ? precos : null,
    };
}

/** "Meu plano" mostra só uso e autorizadas (sem plano, situação ou motivo); INDISPONIVEL vira null. */
function unidadesDaTela(r: Awaited<ReturnType<typeof resolverUnidades>>) {
    if (!r || r.estado === 'INDISPONIVEL' || !r.liberacao) return null;
    return { uso: r.uso, autorizadas: r.liberacao.unidades, podeCriar: r.liberacao.podeCriar, permiteCriar: r.permiteCriar };
}
