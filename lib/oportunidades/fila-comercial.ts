import { SQL_ORIGEM_NEGOCIACAO, sqlAtribuicaoOculta } from "../marketing/atribuicao.ts";
import type { Alvo, TIPOS_ACAO } from './modelo.ts';
import type { DbExecutor } from '../db/contracts.ts';
import { ambienteDoDeploy } from './ambiente.ts';
import { SQL_MENSAGEM_PROPOSTA } from './mensagem-proposta.ts';

// Só compromissos afirmativos com data explícita. A data da festa e perguntas sobre disponibilidade não são retornos.
const fraseRetorno = /(?:^|[.!]\s+)(?:eu (?:te |lhe )?retorno|(?:te |lhe )retorno|(?:vou |vamos )(?:te |lhe )?(?:retornar|ligar|chamar)|(?:pode me (?:chamar|ligar)|me (?:chame|ligue)))\s+(?:no dia |dia |na |no )?(hoje|amanhã|amanha|segunda(?:-feira)?|terça(?:-feira)?|quarta(?:-feira)?|quinta(?:-feira)?|sexta(?:-feira)?|sábado|domingo|\d{2}\/\d{2}\/\d{4})[.! ]*$/i;
export function dataPrometida(frase:string, dia:string) {
  const termo=fraseRetorno.exec(frase.trim())?.[1]?.toLowerCase();
  if (!termo) return null;
  if (termo.includes('/')) {
    const [d,m,a]=termo.split('/'), iso=`${a}-${m}-${d}`;
    const data=new Date(iso+'T12:00:00Z');
    return Number.isFinite(data.getTime()) && data.toISOString().startsWith(iso) ? iso : null;
  }
  const base=new Date(dia+'T12:00:00Z');
  const semana=['domingo','segunda','terça','quarta','quinta','sexta','sábado'];
  const indice=semana.indexOf(termo.split('-')[0]);
  const dias=termo==='hoje'?0:indice<0?1:((indice-base.getUTCDay()+7)%7 || 7);
  base.setUTCDate(base.getUTCDate()+dias);
  return base.toISOString().slice(0,10);
}
export type Sinal = {
  data: string | null; entrada: string | null; saida: string | null;
  proposta: string | null; feita: string | null; prometidaEm?: string | null;
};
export function classificar(s: Sinal, hoje: string, agora: number) {
  const instante = (v: string | null) => v ? new Date(v).getTime() : -Infinity;
  const entrada = instante(s.entrada), saida = instante(s.saida), feita = instante(s.feita);
  if (s.data && s.data > hoje) return null;
  // Uma interação recente dá tempo à conversa mesmo quando há tarefa agendada.
  if (agora - Math.max(entrada, saida) < 3_600_000) return null;
  if (s.data && saida > instante(s.prometidaEm ?? null) && saida >= entrada && saida >= Date.parse(s.data+'T00:00:00-03:00')) return null;
  if (s.data) return s.data < hoje ? 'Retorno vencido' : 'Retorno para hoje';
  if (entrada > Math.max(saida, feita)) return 'Mensagem aguardando resposta';
  const proposta = instante(s.proposta);
  if (s.proposta && proposta >= feita && entrada <= proposta
      && agora - Math.max(proposta, saida) >= 48 * 3_600_000) return 'Proposta aguardando cliente';
  return null;
}

type Linha = Sinal & { id: string; tipo: 'CONTATO' | 'FECHAMENTO'; nome: string;
  conversa: string | null; responsavel: string | null; responsavelId: string | null;
  tipoAcao: (typeof TIPOS_ACAO)[number] | null; acao: string | null; observacao: string | null; rascunho: string | null; campanha: string | null; };
export async function filaComercial(tx: DbExecutor, empresa: string, hoje: string, agora = Date.now(), alvo?:Alvo) {
  const resultado = await tx.query<Linha & {frase:string|null; diaPromessa:string|null; prometidaEm:string|null}>(`WITH alvos AS (
    SELECT k.id, 'CONTATO' AS tipo, k.nome, k.responsavel_id, k.id AS contato
    FROM marketing_contatos k WHERE k.empresa_id=$1 AND ($4::uuid IS NULL OR ($5::text='CONTATO' AND k.id=$4)) AND k.fechamento_id IS NULL AND k.status IN ('NOVO','EM_ATENDIMENTO')
    UNION ALL
    SELECT f.id, 'FECHAMENTO', c.nome_completo, f.usuario_responsavel_id,
      (SELECT k.id FROM marketing_contatos k WHERE k.empresa_id=$1 AND k.fechamento_id=f.id ORDER BY k.recebido_em DESC,k.id LIMIT 1)
    FROM fechamentos f LEFT JOIN clientes c ON c.id=f.cliente_id AND c.empresa_id=$1
    WHERE f.empresa_id=$1 AND ($4::uuid IS NULL OR ($5::text='FECHAMENTO' AND f.id=$4)) AND f.status IN ('RASCUNHO','AGUARDANDO_APROVACAO','APROVADO')
  )
  SELECT a.id,a.tipo,coalesce(a.nome,'Sem cliente') AS nome,cv.id AS conversa,u.nome AS responsavel,
    u.id AS "responsavelId",p.data::text,p.tipo AS "tipoAcao",p.id AS acao,p.observacao,p.rascunho_followup AS rascunho,
    h.feita,greatest(h.proposta,m.proposta) AS proposta,m.entrada,m.saida,cp.nome AS campanha,
    promessa.texto AS frase,promessa.criada_em AS "prometidaEm",(promessa.criada_em AT TIME ZONE 'America/Sao_Paulo')::date::text AS "diaPromessa"
  FROM alvos a LEFT JOIN whatsapp_atendimento_oportunidades w ON w.contato_id=a.contato AND w.empresa_id=$1
  LEFT JOIN whatsapp_atendimento_conversas cv ON cv.id=w.conversa_id AND cv.empresa_id=$1 AND cv.ambiente=$2
  LEFT JOIN LATERAL (SELECT max(criada_em) FILTER (WHERE direcao='ENTRADA') AS entrada,
    max(criada_em) FILTER (WHERE direcao='SAIDA' AND estado IN ('SUBMETIDA','ENTREGUE','PENDENTE','ENVIANDO','INCERTO')
      AND (cv.estado <> 'AGUARDANDO_HUMANO' OR autor_usuario_id IS NOT NULL OR fonte->>'tipo'='APP_WHATSAPP')) AS saida,
    max(criada_em) FILTER (WHERE ${SQL_MENSAGEM_PROPOSTA}) AS proposta
    FROM whatsapp_atendimento_mensagens WHERE conversa_id=cv.id AND empresa_id=$1 AND ambiente=$2) m ON true
  LEFT JOIN LATERAL (SELECT texto,criada_em FROM whatsapp_atendimento_mensagens
    WHERE conversa_id=cv.id AND empresa_id=$1 AND ambiente=$2 AND
      ((direcao='SAIDA' AND estado IN ('SUBMETIDA','ENTREGUE') AND (autor_usuario_id IS NOT NULL OR fonte->>'tipo'='APP_WHATSAPP')
        AND texto !~* '(pode me|me chame|me ligue)') OR
       (direcao='ENTRADA' AND texto ~* '(pode me|me chame|me ligue)'))
      AND texto ~* $3
    ORDER BY criada_em DESC,id DESC LIMIT 1) promessa ON true
  LEFT JOIN oportunidades_acoes p ON p.empresa_id=$1 AND p.encerrada_em IS NULL
    AND (CASE WHEN a.tipo='CONTATO' THEN p.contato_id ELSE p.fechamento_id END)=a.id
  LEFT JOIN LATERAL (SELECT max(encerrada_em) AS feita, max(encerrada_em) FILTER (WHERE tipo='Enviar proposta') AS proposta
    FROM oportunidades_acoes WHERE empresa_id=$1 AND resultado='FEITA'
    AND (CASE WHEN a.tipo='CONTATO' THEN contato_id ELSE fechamento_id END)=a.id) h ON true
  LEFT JOIN usuarios_administrativos u ON u.id=coalesce(a.responsavel_id,p.responsavel_id,cv.responsavel_id)
  LEFT JOIN marketing_atribuicoes at ON at.empresa_id=$1 AND at.vigente AND at.alvo_id=a.id AND at.alvo_tipo=a.tipo
  LEFT JOIN fechamentos f ON a.tipo='FECHAMENTO' AND f.id=a.id AND f.empresa_id=$1
  LEFT JOIN LATERAL (${SQL_ORIGEM_NEGOCIACAO}) herdada ON f.id IS NOT NULL
  -- Rodada 5 (P1): a campanha some quando a atribuição que a fornece vem de cartão anonimizado (regra única pela origem).
  LEFT JOIN marketing_campanhas cp ON cp.id=coalesce(at.campanha_id,herdada.campanha_id) AND cp.empresa_id=$1
    AND NOT ${sqlAtribuicaoOculta("CASE WHEN at.campanha_id IS NOT NULL THEN at.id ELSE herdada.id END")}
  WHERE w.anonimizado_em IS NULL AND (w.contato_id IS NULL OR w.ambiente=$2)
    AND NOT coalesce(cv.nao_contatar,false) AND coalesce(cv.estado,'') <> 'ENCERRADA'
  ORDER BY p.data NULLS LAST,a.id`, [empresa, ambienteDoDeploy(), fraseRetorno.source,alvo?.id ?? null,alvo?.tipo ?? null]);
  return resultado.rows.flatMap(({frase,diaPromessa,...l}) => {
    if (l.tipoAcao && !['WhatsApp','Ligar','Cobrar'].includes(l.tipoAcao)) return [];
    const promessa = frase && diaPromessa && new Date(l.prometidaEm!).getTime() > (l.feita ? new Date(l.feita).getTime() : -Infinity)
      ? dataPrometida(frase,diaPromessa) : null;
    if (promessa && (!l.data || promessa>l.data)) l.data=promessa;
    const motivo = classificar(l, hoje, agora);
    if (!motivo) return [];
    const proposta = motivo === 'Proposta aguardando cliente' || Boolean(l.proposta && l.data && Number(new Date(l.proposta)) >= (l.feita ? Number(new Date(l.feita)) : -Infinity) && (!l.entrada || Number(new Date(l.entrada))<=Number(new Date(l.proposta))));
    return [{ ...l, motivo, fila: proposta ? 'Propostas a retomar' : 'Follow-up' }];
  });
}
