import type { DbExecutor } from '../db/contracts.ts';

/**
 * Faixa de idade do profissional (M02-F5a, decisão de Felipe de 22/12/2026): menor de 16 não se cadastra; 16 e 17 entram
 * marcados "menor de 18" e não podem receber nem aceitar turno que passa das 22h ou começa antes das 5h (CF art. 7º XXXIII;
 * ECA art. 67, I); monitor/recreador e bebida alcoólica geram aviso forte, sem bloqueio.
 *
 * Contrato combinado com a sessão de freelancers (relatos 22/12 03:15Z), que integra a trava nos convites:
 * - Entrada: executor da transação, empresaId e prestadorId (cadastro do profissional no buffet). Opcional: naData
 *   (YYYY-MM-DD, o dia da festa); sem ela vale o dia de hoje em America/Sao_Paulo pelo relógio do banco.
 * - Saída: 'MAIOR' | 'MENOR_16_17' | 'DESCONHECIDA'.
 * - DESCONHECIDA quando a migration 171 não existe, quando o cadastro do buffet não está ligado a uma pessoa do aplicativo
 *   ou quando não há data válida. DESCONHECIDA não trava nem avisa (o buffet já cadastra hoje sem idade).
 * - Nunca lança por falta da 171 e não pega trava nova: só lê, sob a trava do profissional (prestadores) que o chamador já
 *   segura na ordem da F2. Erro de banco de verdade (conexão, permissão) continua subindo.
 * - Conta excluída pela pessoa (183): o nascimento saiu. Quem tinha 16 ou 17 anos ao excluir continua MENOR_16_17 por até 2 anos, o
 *   tempo máximo até completar 18; depois, ou se já era maior, DESCONHECIDA. Vale só enquanto ninguém entrou de novo por este cadastro.
 * - Quem ainda não tinha 16 na data pedida (só acontece com data anterior ao cadastro) sai MENOR_16_17: a faixa mais
 *   restrita que o contrato oferece, nunca MAIOR.
 */
export type FaixaIdade = 'MAIOR' | 'MENOR_16_17' | 'DESCONHECIDA';

export const IDADE_MINIMA_CADASTRO = 16;
export const MAIORIDADE = 18;

const DATA = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Lê YYYY-MM-DD de calendário real (sem 31/02); devolve null para qualquer outra coisa. */
export function lerData(texto: string | null | undefined): { ano: number; mes: number; dia: number } | null {
  const m = typeof texto === 'string' ? DATA.exec(texto) : null;
  if (!m) return null;
  const ano = Number(m[1]), mes = Number(m[2]), dia = Number(m[3]);
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return null;
  return { ano, mes, dia };
}

/**
 * Idade completa em anos na data de referência. Nascido em 29/02 faz aniversário em 01/03 nos anos comuns (o dia 29 não
 * existe; antes de 01/03 ainda não completou). Devolve null com data inválida ou nascimento depois da referência.
 */
export function idadeEm(nascimento: string | null | undefined, referencia: string): number | null {
  const n = lerData(nascimento), r = lerData(referencia);
  if (!n || !r) return null;
  let idade = r.ano - n.ano;
  if (r.mes < n.mes || (r.mes === n.mes && r.dia < n.dia)) idade -= 1;
  return idade < 0 ? null : idade;
}

export function faixaPelaIdade(idade: number | null): FaixaIdade {
  if (idade === null) return 'DESCONHECIDA';
  return idade >= MAIORIDADE ? 'MAIOR' : 'MENOR_16_17';
}

export function faixaEm(nascimento: string | null | undefined, referencia: string): FaixaIdade {
  return faixaPelaIdade(idadeEm(nascimento, referencia));
}

/** Para o cadastro do aplicativo: idade mínima de 16 na data do cadastro. */
export function podeSeCadastrar(nascimento: string | null | undefined, hoje: string): boolean {
  const idade = idadeEm(nascimento, hoje);
  return idade !== null && idade >= IDADE_MINIMA_CADASTRO;
}

export type EntradaFaixa = { empresaId: string; prestadorId: string; naData?: string };

/** Faixa do profissional do buffet. Ver o contrato no início do arquivo. */
export async function faixaDeIdadeDoProfissional(tx: DbExecutor, i: EntradaFaixa): Promise<FaixaIdade> {
  if (i.naData !== undefined && !lerData(i.naData)) throw new Error('naData deve ser YYYY-MM-DD');
  const tem171 = (await tx.query<{ ok: boolean }>(
    "SELECT to_regclass('public.equipe_pessoa_vinculos') IS NOT NULL AND to_regclass('public.equipe_pessoas') IS NOT NULL AS ok")).rows[0]?.ok === true;
  if (!tem171) return 'DESCONHECIDA';
  // O último vínculo do cadastro (o aberto, se houver). to_jsonb lê as colunas da 183 sem exigir que ela exista.
  const linha = (await tx.query<{ nascimento: string | null; menor_ate?: string | null; hoje: string }>(
    `SELECT CASE WHEN v.encerrado_em IS NULL THEN to_char(p.nascimento, 'YYYY-MM-DD') END AS nascimento,
            CASE WHEN v.motivo_fim = 'EXCLUSAO_A_PEDIDO' AND to_jsonb(p)->>'menor_na_exclusao' = 'true'
                 THEN to_char((v.encerrado_em AT TIME ZONE 'America/Sao_Paulo') + interval '2 years', 'YYYY-MM-DD') END AS menor_ate,
            to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS hoje
       FROM public.equipe_pessoa_vinculos v
       JOIN public.equipe_pessoas p ON p.id = v.pessoa_id
      WHERE v.empresa_id = $1::uuid AND v.prestador_id = $2::uuid
      ORDER BY (v.encerrado_em IS NULL) DESC, v.encerrado_em DESC, v.id LIMIT 1`,
    [i.empresaId, i.prestadorId])).rows[0];
  if (!linha) return 'DESCONHECIDA';
  const naData = i.naData ?? linha.hoje;
  if (linha.menor_ate) return naData < linha.menor_ate ? 'MENOR_16_17' : 'DESCONHECIDA';
  return faixaEm(linha.nascimento, naData);
}
