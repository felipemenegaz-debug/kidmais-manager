import type { DbExecutor } from '../../../db/contracts.ts';
import { lerCampanha, type CanalCampanha } from '../../../marketing/campanhas.ts';
import type { IdentificadoresClique } from '../../../marketing/identificadores-clique.ts';
import { cliqueDoGoogle } from '../../../marketing/protocolo-whatsapp.ts';
import { emSavepoint, marketingDisponivel, temOrigens } from '../origem-chegada.ts';
import type { ResultadoWallE } from './tipos.ts';

/**
 * Contexto comercial da campanha na resposta do Wall-e (162).
 *
 * Escrito por código, fora do modelo: uma frase fixa por canal e, no máximo, o nome de um pacote tirado do catálogo da
 * empresa. A única fonte é a campanha do iA.Fest que o protocolo do site comprovou, conferida de novo na hora (mesma
 * empresa, ATIVA, no período, plano com Marketing). O texto do anúncio, o nome da campanha, preço, promoção e os
 * identificadores de clique nunca chegam à frase nem ao modelo. Anúncio da Meta sem campanha do iA.Fest não tem contexto:
 * o ID dele não diz o que foi anunciado.
 *
 * Nada aqui muda política: a resposta, a passagem à equipe, a memória e o teto são os de sempre.
 */
const FRASE: Record<CanalCampanha, string> = {
  GOOGLE: 'Que bom que você chegou pelo Google', INSTAGRAM: 'Que bom que você chegou pelo nosso Instagram',
  FACEBOOK: 'Que bom que você chegou pelo nosso Facebook', WHATSAPP: 'Que bom que você chegou pela nossa divulgação',
  EMAIL: 'Que bom que você chegou pelo nosso e-mail', INDICACAO: 'Que bom que você chegou por uma indicação',
  OFFLINE: 'Que bom que você chegou pelo nosso material impresso', OUTRO: 'Que bom que você chegou pela nossa divulgação',
};
/** Só com o identificador de clique de anúncio: a mesma campanha pode ser do Perfil da Empresa, que não é anúncio. */
const FRASE_ANUNCIO_GOOGLE = 'Que bom que você chegou pelo nosso anúncio no Google';
/** Chave extra em `fonte` da saída que levou a frase, como a do aviso de transcrição: diz que foi o sistema quem escreveu. */
export const MARCA_CAMPANHA = 'campanhaId';
/** A chegada só vale para a conversa que ela abriu: depois disso, a frase soaria fora de hora. */
export const HORAS_CONTEXTO_CAMPANHA = 24;

const plano = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Pacote que a campanha anuncia: só quando o nome dela diz "pacote <nome>", com o nome inteiro de um pacote ativo até o
 * fim do trecho (trechos separados por - | : , / ou parênteses). Dois pacotes, nome parecido ou repetido: nenhum.
 * Devolve o nome do CATÁLOGO, nunca o da campanha.
 */
export function pacoteDaCampanha(nomeCampanha: string, pacotes: readonly { nome: string }[]): string | null {
  const trechos = nomeCampanha.split(/[-–—|:,/()[\]]+/).map(plano);
  const citados = pacotes.filter((p) => {
    const nome = plano(p.nome).replace(/^pacote /, '');
    return nome && trechos.some((t) => ` ${t}`.endsWith(` pacote ${nome}`));
  });
  return citados.length === 1 ? citados[0].nome.trim() : null;
}

export function fraseDaCampanha(canal: CanalCampanha, pacote: string | null, anuncioDoGoogle = false) {
  return `${canal === 'GOOGLE' && anuncioDoGoogle ? FRASE_ANUNCIO_GOOGLE : FRASE[canal] ?? FRASE.OUTRO}${pacote ? `, sobre o ${/^pacote\b/i.test(pacote) ? pacote : `pacote ${pacote}`}` : ''}.`;
}

/** Depois do cumprimento da apresentação ("Olá! … Sou o Wall-e"); nas demais respostas, num parágrafo antes. */
export function comFraseDaCampanha(texto: string, frase: string) {
  const apresentacao = /^((?:Olá|Bom dia|Boa tarde|Boa noite)!(?: Tudo bem, e você\?)?) (?=Sou o Wall-e)/.exec(texto);
  return apresentacao ? `${apresentacao[1]} ${frase} ${texto.slice(apresentacao[0].length)}` : `${frase}\n\n${texto}`;
}

type Origem = { id: string; campanha_id: string | null; identificadores: IdentificadoresClique; usado: boolean; repetida: boolean; respondida: boolean };

/**
 * Frase devida nesta resposta, já marcada como usada (na transação da resposta: se ela for desfeita, a marca também é).
 * Só a chegada MAIS RECENTE da conversa conta, uma vez, e a mesma campanha não se repete em 24 horas. Se a equipe ou o
 * Wall-e já respondeu depois dela, a saudação soaria fora de hora e não sai. Passagem à equipe, silêncio, regime de várias
 * unidades e resposta que começa por anexo seguem sem ela, assim como a resposta que passaria de `limite` caracteres
 * (nesse caso a chegada não é dada como usada). Qualquer falha: sem frase.
 */
export async function contextoDaCampanha(tx: DbExecutor, conversa: { id: string; empresa: string; ambiente: string }, resultado: ResultadoWallE, hoje: string, limite: number): Promise<{ campanhaId: string; frase: string } | null> {
  const primeira = resultado.saidas[0];
  if (resultado.passagem || resultado.silencio || resultado.parar || resultado.manterInteresse || !primeira?.texto?.trim() || primeira.anexo) return null;
  let devido: { campanhaId: string; frase: string } | null = null;
  const ok = await emSavepoint(tx, async () => {
    if (!await temOrigens(tx)) return;
    const o = (await tx.query<Origem>(`SELECT o.id::text, o.campanha_id::text, o.identificadores, o.contexto_usado_em IS NOT NULL AS usado,
        EXISTS(SELECT 1 FROM whatsapp_atendimento_origens u WHERE u.conversa_id=o.conversa_id AND u.campanha_id=o.campanha_id
          AND u.contexto_usado_em > clock_timestamp() - make_interval(hours => $4)) AS repetida,
        EXISTS(SELECT 1 FROM whatsapp_atendimento_mensagens m WHERE m.conversa_id=o.conversa_id AND m.direcao='SAIDA' AND m.criada_em > o.recebida_em
          AND m.estado NOT IN ('CANCELADA','FALHOU')) AS respondida
      FROM whatsapp_atendimento_origens o WHERE o.conversa_id=$1 AND o.empresa_id=$2 AND o.ambiente=$3
        AND o.recebida_em > clock_timestamp() - make_interval(hours => $4)
      ORDER BY o.recebida_em DESC, o.id DESC LIMIT 1`, [conversa.id, conversa.empresa, conversa.ambiente, HORAS_CONTEXTO_CAMPANHA])).rows[0];
    if (!o?.campanha_id || o.usado || o.repetida || o.respondida || !await marketingDisponivel(tx, conversa.empresa)) return;
    const c = await lerCampanha(tx, conversa.empresa, o.campanha_id);
    if (!c || c.status !== 'ATIVA' || c.inicio > hoje || (c.fim && c.fim < hoje)) return;
    // A família já falou de um pacote: o da campanha não entra, para não parecer outra escolha.
    const pacotes = resultado.contexto.pacote ? [] : (await tx.query<{ nome: string }>('SELECT nome FROM pacotes WHERE empresa_id=$1::uuid AND vigente AND ativo AND arquivado_em IS NULL', [conversa.empresa])).rows;
    const frase = fraseDaCampanha(c.canal, pacoteDaCampanha(c.nome, pacotes), cliqueDoGoogle(o.identificadores));
    if ([...comFraseDaCampanha(primeira.texto!, frase)].length > limite) return;
    await tx.query('UPDATE whatsapp_atendimento_origens SET contexto_usado_em=clock_timestamp() WHERE id=$1::uuid AND contexto_usado_em IS NULL', [o.id]);
    devido = { campanhaId: c.id, frase };
  });
  return ok ? devido : null;
}
