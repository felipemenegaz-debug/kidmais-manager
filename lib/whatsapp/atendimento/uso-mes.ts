import type { DbExecutor } from '../../db/contracts.ts';
import { limitesMesesSaoPaulo } from './mes-sao-paulo.ts';
import { situacaoTeto, tetoDoMes, type SituacaoTeto } from './teto-mensal.ts';

/**
 * F2 do Wall-e no Essencial (29/12/2026): uso do mês para o medidor do Atendimento e a tela Resultado. O total é SEMPRE o
 * consumo da 135 (tetoDoMes), o mesmo que para o Wall-e. A divisão entre Wall-e e equipe vem das mensagens guardadas; o que
 * foi apagado (exclusão, retenção) continua no total e aparece em `apagadas`. `divisao` null: a soma das mensagens passou do
 * total (não dá para dividir sem inventar), e a tela mostra só o total.
 */
export type UsoDoMes = SituacaoTeto & { divisao: { walle: number; equipe: number; apagadas: number } | null };

export async function usoDoMes(tx: DbExecutor, empresa: string, ambiente: string, com082: boolean): Promise<UsoDoMes | null> {
  const teto = await tetoDoMes(tx, empresa, ambiente);
  if (!teto) return null;
  // Respostas da equipe pelo celular (eco do app) não contam no limite. `fonte` só existe com a 082.
  const semEco = com082 ? " AND (m.fonte IS NULL OR m.fonte->>'tipo' IS DISTINCT FROM 'APP_WHATSAPP')" : '';
  // Total e divisão na MESMA leitura e só do mês lido: um envio no meio ou a virada não trocam uma apagada por outra.
  const r = (await tx.query<{ walle: number; equipe: number; usadas: number | null }>(`SELECT (SELECT usadas FROM whatsapp_atendimento_consumo_mensal WHERE empresa_id=$1 AND ambiente=$2 AND mes=$3) AS usadas,
      (count(*) FILTER (WHERE m.autor_usuario_id IS NULL))::int AS walle,
      (count(*) FILTER (WHERE m.autor_usuario_id IS NOT NULL))::int AS equipe
    FROM whatsapp_atendimento_conversas c JOIN whatsapp_atendimento_mensagens m ON m.conversa_id=c.id
    WHERE c.empresa_id=$1 AND c.ambiente=$2 AND m.empresa_id=$1 AND m.ambiente=$2 AND m.direcao='SAIDA'
      AND m.criada_em >= (to_date($3||'-01','YYYY-MM-DD')::timestamp AT TIME ZONE 'America/Sao_Paulo')
      AND m.criada_em < ((to_date($3||'-01','YYYY-MM-DD') + interval '1 month') AT TIME ZONE 'America/Sao_Paulo')${semEco}`, [empresa, ambiente, teto.mes])).rows[0];
  const walle = Number(r?.walle ?? 0), equipe = Number(r?.equipe ?? 0), usadas = Number(r?.usadas ?? 0), apagadas = usadas - walle - equipe;
  return { ...situacaoTeto(usadas, teto.limite, teto.mes), divisao: apagadas >= 0 ? { walle, equipe, apagadas } : null };
}

const DIA_MS = 86_400_000;
/** Antes disto o ritmo do mês ainda não diz nada: nenhuma previsão. */
export const DIAS_PARA_PREVER = 3, MENSAGENS_PARA_PREVER = 30;
/** ACABA: dia (AAAA-MM-DD, São Paulo) em que o limite acaba no ritmo do mês. CABE: total estimado no fim do mês. */
export type Previsao = { tipo: 'ACABA'; dia: string } | { tipo: 'CABE'; total: number };

const diaSp = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
/** Média do mês até agora. Sem base (começo do mês, pouco uso, limite já atingido, outro mês): null. */
export function preverMes(uso: Pick<SituacaoTeto, 'mes' | 'usadas' | 'limite'>, agora: Date): Previsao | null {
  const mes = limitesMesesSaoPaulo(agora)[0];
  const inicio = Date.parse(mes.inicio), fim = Date.parse(mes.fim), passados = agora.getTime() - inicio;
  if (mes.mes !== uso.mes || uso.usadas >= uso.limite || passados < DIAS_PARA_PREVER * DIA_MS || uso.usadas < MENSAGENS_PARA_PREVER) return null;
  const porMs = uso.usadas / passados, acaba = agora.getTime() + (uso.limite - uso.usadas) / porMs;
  if (acaba < fim) return { tipo: 'ACABA', dia: diaSp.format(new Date(acaba)) };
  return { tipo: 'CABE', total: Math.min(uso.limite, Math.round(porMs * (fim - inicio) / 10) * 10) };
}

/** Dia 1º do mês seguinte (AAAA-MM-DD): quando a contagem zera. */
export function viradaDoMes(mes: string) {
  const [ano, m] = mes.split('-').map(Number);
  return m === 12 ? `${ano + 1}-01-01` : `${ano}-${String(m + 1).padStart(2, '0')}-01`;
}
const NOME_MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const nomeDoMes = (mes: string) => NOME_MES[Number(mes.slice(5, 7)) - 1] ?? '';
/** "1º de abril", "28 de março". */
export const diaFalado = (dia: string) => `${Number(dia.slice(8, 10)) === 1 ? '1º' : Number(dia.slice(8, 10))} de ${nomeDoMes(dia)}`;
/** Mês (AAAA-MM) de um instante, em São Paulo. */
export const mesDoInstante = (em: string | Date) => diaSp.format(new Date(em)).slice(0, 7);
