import type { DbExecutor } from '../../../db/contracts.ts';
import { lerOrigens } from '../../../marketing/origens.ts';
import { emSavepoint } from '../origem-chegada.ts';
import type { Conversa, Mensagem } from '../service.ts';
import { FECHAMENTO_ABERTO, variantesDoTelefone } from './oportunidade.ts';
import { montarMenu, textoMenu, type MenuOrigem } from './origem-declarada.ts';

import { registrarResposta, semEvidencia, type Resposta } from './registro-origem.ts';
export { respostaDeOrigem } from './registro-origem.ts';

// Vale no acolhimento e no primeiro pedido. Só perguntar em conversa nova para o funil.
export async function perguntaDeOrigem(tx: DbExecutor, c: Conversa, hoje: string, unidade: string | null, espaco: number): Promise<{ texto: string; menu: MenuOrigem } | null> {
  let pergunta: { texto: string; menu: MenuOrigem } | null = null;
  const ok = await emSavepoint(tx, async () => {
    if (!await semEvidencia(tx, c)) return;
    const anterior = await tx.query(`SELECT 1 FROM whatsapp_atendimento_mensagens
        WHERE empresa_id=$1 AND ambiente=$2 AND conversa_id=$3 AND direcao='SAIDA'
          AND fonte ? 'origemDeclarada' AND estado NOT IN ('CANCELADA','FALHOU')
      UNION ALL SELECT 1 FROM marketing_contatos k WHERE k.empresa_id=$1 AND k.telefone=ANY($4::text[])
        AND (k.status IN ('NOVO','EM_ATENDIMENTO') OR EXISTS (
          SELECT 1 FROM fechamentos f WHERE f.empresa_id=k.empresa_id AND f.id=k.fechamento_id AND f.status=ANY($5::text[]))
          OR EXISTS (SELECT 1 FROM whatsapp_atendimento_oportunidades o WHERE o.empresa_id=k.empresa_id
            AND o.contato_id=k.id AND o.ambiente=$2 AND o.conversa_id=$3))
      UNION ALL SELECT 1 FROM fechamentos f JOIN clientes cl ON cl.empresa_id=f.empresa_id AND cl.id=f.cliente_id
        WHERE f.empresa_id=$1 AND f.status=ANY($5::text[]) AND cl.status <> 'MESCLADO'
          AND (cl.telefone=ANY($4::text[]) OR cl.whatsapp=ANY($4::text[])) LIMIT 1`,
    [c.empresa_id, c.ambiente, c.id, variantesDoTelefone(c.contato), FECHAMENTO_ABERTO]);
    if (anterior.rows.length) return;
    const ativas = await tx.query<{ origem_codigo: string }>(`SELECT DISTINCT origem_codigo FROM marketing_campanhas
      WHERE empresa_id=$1 AND status='ATIVA' AND inicio <= $2::date AND (fim IS NULL OR fim >= $2::date)
        AND (estabelecimento_id IS NULL OR estabelecimento_id::text=$3)`, [c.empresa_id, hoje, unidade]);
    const habilitadas = (await lerOrigens(tx, c.empresa_id)).filter(o => o.ativa);
    const menu = montarMenu(ativas.rows.map(a => a.origem_codigo), habilitadas.map(o => o.codigo));
    const texto = '\n\n' + textoMenu(menu);
    if (menu.opcoes.length >= 2 && [...texto].length <= espaco) pergunta = { texto, menu };
  });
  return ok ? pergunta : null;
}

// Revalida sob a trava da conversa. A memória e o pedido pendente não são sobrescritos por uma escolha.
export async function gravarRespostaDeOrigem(tx: DbExecutor, c: Conversa, m: Mensagem, resposta: Resposta) {
  const { escolha, menu } = resposta;
  const especificar = await registrarResposta(tx, c, m, resposta);
  const pendente = c.contexto?.pendente as { campos?: unknown; opcional?: boolean } | undefined;
  const campos = !pendente?.opcional && Array.isArray(pendente?.campos) ? pendente.campos : [];
  const retomar = menu.antecipada ? 'Quer ver os pacotes ou já tem uma data em mente?'
    : campos.includes('data') ? 'Para qual data você está pensando na festa?'
    : campos.includes('convidados') ? 'Quantos convidados você espera?'
    : campos.includes('turno') ? 'Qual período do dia você prefere para a festa?' : 'Podemos seguir com o orçamento.';
  const texto = especificar ? 'Por onde você nos conheceu? Escreva em poucas palavras, como “rádio local” ou “TikTok”, sem dados pessoais. Se preferir, siga com o orçamento.'
    : (escolha === 'pular' ? 'Tudo bem! ' : 'Obrigado! ') + retomar;
  const fonte = { tipo: 'WALLE', fontes: [], ...(especificar ? { origemDeclarada: { ...menu, outro: true } } : {}) };
  await tx.query("UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id=$1", [m.id]);
  return (await tx.query(`INSERT INTO whatsapp_atendimento_mensagens
    (conversa_id,empresa_id,ambiente,origem_id,origem_grupo_id,ordem,direcao,texto,estado,versao_conversa,fonte)
    VALUES($1,$2,$3,$4,$4,0,'SAIDA',$5,'PENDENTE',$6,$7::jsonb) ON CONFLICT DO NOTHING RETURNING id`,
  [c.id, c.empresa_id, c.ambiente, m.id, texto, c.versao, JSON.stringify(fonte)])).rows.length;
}
