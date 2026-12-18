import type { DbExecutor } from '../../../db/contracts.ts';
import { registrarSeAusente } from '../../../marketing/atribuicao.ts';
import { lerOrigens } from '../../../marketing/origens.ts';
import { emSavepoint, JANELA_ATRIBUICAO_DIAS, marketingDisponivel, temOrigens } from '../origem-chegada.ts';
import type { Mensagem } from '../service.ts';
import { interpretarEscolha, lerMenu, type Escolha, type MenuOrigem } from './origem-declarada.ts';

type Escopo = { id: string; empresa_id: string; ambiente: string; contato: string; ultima_entrada_em: string; oportunidade_pendente_em?: string | null };

export async function semEvidencia(tx: DbExecutor, c: Escopo) {
  return await temOrigens(tx) && await marketingDisponivel(tx, c.empresa_id)
    && !(await tx.query(`SELECT 1 FROM whatsapp_atendimento_origens
      WHERE empresa_id=$1 AND ambiente=$2 AND conversa_id=$3
        AND recebida_em > $4::timestamptz - make_interval(days => $5) LIMIT 1`,
    [c.empresa_id, c.ambiente, c.id, c.ultima_entrada_em, JANELA_ATRIBUICAO_DIAS])).rows.length;
}

export type Resposta = { perguntaId: string; menu: MenuOrigem; escolha: Escolha };

// Só a entrada imediatamente posterior a uma pergunta aceita pelo provedor pode ser uma escolha.
// Uma edição nas campanhas não muda o significado das letras que a família recebeu.
export async function respostaDeOrigem(ex: DbExecutor, m: Mensagem, texto: string): Promise<Resposta | null> {
  if (texto.length > 140 || !/^\s*\(?\p{L}/u.test(texto) || Number(m.versao_conversa) < 1) return null;
  const pergunta = (await ex.query<{ id: string; menu: unknown }>(`SELECT id, fonte->'origemDeclarada' AS menu
    FROM whatsapp_atendimento_mensagens WHERE empresa_id=$1 AND ambiente=$2 AND conversa_id=$3
      AND direcao='SAIDA' AND autor_usuario_id IS NULL AND estado IN ('SUBMETIDA','ENTREGUE')
      AND fonte->>'tipo'='WALLE' AND fonte ? 'origemDeclarada' AND versao_conversa=$4
      AND criada_em > clock_timestamp()-interval '24 hours' AND date_trunc('second',iniciada_em) <= $5::timestamptz
    ORDER BY criada_em DESC LIMIT 1`, [m.empresa_id, m.ambiente, m.conversa_id, Number(m.versao_conversa) - 1, m.criada_em])).rows[0];
  const menu = lerMenu(pergunta?.menu);
  const escolha = menu && interpretarEscolha(menu, texto);
  return menu && escolha ? { perguntaId: pergunta.id, menu, escolha } : null;
}

// Retorna true somente quando a família pediu para especificar Outro. A conversa já está travada.
export async function registrarResposta(tx: DbExecutor, c: Escopo, m: Mensagem, resposta: Resposta, alvo?: string) {
  const { escolha, perguntaId } = resposta;
  let especificar = false;
  if (escolha !== 'pular') await emSavepoint(tx, async () => {
    if (!await semEvidencia(tx, c)) return;
    const codigo = escolha === 'especificar' ? 'OUTRO' : escolha.codigo;
    if (!(await lerOrigens(tx, c.empresa_id)).some(o => o.ativa && o.codigo === codigo)) return;
    // Antes de um pedido só guardamos o ID, inclusive se um cartão apareceu por outra via nesse intervalo.
    const antecipada = resposta.menu.antecipada === true && !alvo;
    const cartoes = antecipada ? [] : (await tx.query<{ id: string }>(`SELECT k.id FROM marketing_contatos k
      JOIN whatsapp_atendimento_oportunidades o ON o.contato_id=k.id AND o.empresa_id=k.empresa_id
      JOIN whatsapp_atendimento_mensagens p ON p.conversa_id=o.conversa_id AND p.empresa_id=o.empresa_id AND p.ambiente=o.ambiente
      WHERE k.empresa_id=$1 AND o.ambiente=$2 AND o.conversa_id=$3 AND o.anonimizado_em IS NULL
        AND p.id=$4 AND p.estado IN ('SUBMETIDA','ENTREGUE') AND k.telefone=$5
        AND p.fonte ? 'origemDeclarada' AND p.versao_conversa=$6
        AND k.status='NOVO' AND k.fechamento_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM marketing_atribuicoes a WHERE a.empresa_id=k.empresa_id
          AND a.alvo_tipo='CONTATO' AND a.alvo_id=k.id AND a.vigente)
      LIMIT 2 FOR UPDATE OF k`, [c.empresa_id, c.ambiente, c.id, perguntaId, c.contato, Number(m.versao_conversa) - 1])).rows;
    if (!cartoes.length && (c.oportunidade_pendente_em || antecipada) && !alvo) {
      if (escolha === 'especificar') { especificar = true; return; }
      // Apenas o ID. A escolha é relida e revalidada na captura, após as provas.
      await tx.query(`UPDATE whatsapp_atendimento_conversas SET contexto=jsonb_set(COALESCE(contexto,'{}'::jsonb),'{origemDeclaradaEntradaId}',to_jsonb($4::text))
        WHERE id=$1 AND empresa_id=$2 AND ambiente=$3 AND (oportunidade_pendente_em IS NOT NULL OR $5::boolean)`,
      [c.id, c.empresa_id, c.ambiente, m.id, antecipada]);
      return;
    }
    if (cartoes.length !== 1 || (alvo && cartoes[0].id !== alvo)) return;
    if (escolha === 'especificar') { especificar = true; return; }
    await registrarSeAusente(tx, c.empresa_id, {
      alvoTipo: 'CONTATO', alvoId: cartoes[0].id, canalAtendimento: 'WHATSAPP', metodo: 'INFORMADO',
      origemCodigo: codigo, detalhe: escolha.detalhe ?? null,
    });
  });
  return especificar;
}

export async function concluirDeclaracao(tx: DbExecutor, c: Escopo, entrada: string, alvo: string) {
  await emSavepoint(tx, async () => {
    const m = (await tx.query<Mensagem>(`SELECT * FROM whatsapp_atendimento_mensagens
      WHERE id::text=$1 AND empresa_id=$2 AND ambiente=$3 AND conversa_id=$4 AND direcao='ENTRADA' AND estado='PROCESSADA'`,
    [entrada, c.empresa_id, c.ambiente, c.id])).rows[0];
    if (!m?.texto) return;
    const resposta = await respostaDeOrigem(tx, m, m.texto);
    if (resposta && typeof resposta.escolha === 'object') await registrarResposta(tx, c, m, resposta, alvo);
  });
}
