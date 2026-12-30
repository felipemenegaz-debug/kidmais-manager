import type { DbExecutor } from '../../db/contracts.ts';
import type { EnviarEmail, MensagemEmail } from '../../acessos/email.ts';
import { configuracaoSchema } from './core.ts';
import { destinatariosAutorizados, destinosDe, planoDoAviso, resumoDe, codigo, escapar, REPETIR_APOS_MINUTOS, type DestinoAviso, type EscopoAviso } from './aviso-equipe.ts';
import { registrar } from '../../log/registro.ts';
import { FRACAO_AVISO, tetoMensal, type ConsumoSomado } from './teto-mensal.ts';
import { diaFalado, nomeDoMes, preverMes, viradaDoMes } from './uso-mes.ts';

/**
 * F2 do Wall-e no Essencial (29/12/2026): um e-mail quando o mês chega a 80% do limite e um quando chega a 100%, para os
 * mesmos e-mails do aviso de passagem (só pessoas com acesso ao Atendimento, conferidas de novo antes de CADA envio).
 *
 * Sem migration: o consumo da 135 só sobe, então a passagem por 80% e por 100% acontece uma vez por mês. Quem soma o
 * consumo grava a marca `contexto.avisoLimite.<nível>` na conversa daquele envio, na MESMA transação: desfeita a reserva, a
 * marca some junto. Cada nível tem a própria marca: o de 100% nunca apaga nem encerra um de 80% ainda por entregar. Se a
 * conversa for excluída antes do envio, o e-mail se perde e a faixa do painel continua avisando.
 *
 * O texto depende só da marca (nunca do número do momento): a chave de idempotência do provedor exige conteúdo igual em
 * todas as tentativas. Nada da conversa ou da família vai no e-mail.
 */
export type NivelLimite = 'AVISO' | 'LIMITE';
export type MarcaLimite = { nivel: NivelLimite; mes: string; limite: number; aviso: number; acaba: string | null; estado: 'PENDENTE' | 'FEITO'; destinos: Record<string, DestinoAviso>; feitos: string[];
  /** Nome da empresa e link do e-mail, fixados na primeira tentativa (a chave de idempotência exige conteúdo igual). */
  nome?: string; link?: string };

/** Nível cruzado ao ir de `antes` para `depois`; os dois de uma vez = só o de 100%. */
export function nivelCruzado(antes: number, depois: number, limite: number): NivelLimite | null {
  const aviso = Math.ceil(limite * FRACAO_AVISO);
  return antes < limite && depois >= limite ? 'LIMITE' : antes < aviso && depois >= aviso ? 'AVISO' : null;
}

/**
 * Chamar logo depois de reservarConsumo, na mesma transação, com o mês e o total que ela gravou (nunca relidos: a leitura
 * seguinte pode já ser do mês novo). É complementar: o SAVEPOINT garante que uma falha aqui só perde o e-mail; a mensagem
 * e a contagem ficam.
 */
export async function marcarAvisoLimite(tx: DbExecutor, conversaId: string, somado: ConsumoSomado | null, somadas: number, com082: () => Promise<boolean>, agora = new Date()) {
  if (!somado) return;
  const limite = tetoMensal(), nivel = nivelCruzado(somado.usadas - somadas, somado.usadas, limite);
  if (!nivel) return;
  await tx.query('SAVEPOINT aviso_limite');
  try {
    if (await com082()) {
      const previsao = nivel === 'AVISO' ? preverMes({ mes: somado.mes, usadas: somado.usadas, limite }, agora) : null;
      const marca: MarcaLimite = { nivel, mes: somado.mes, limite, aviso: Math.ceil(limite * FRACAO_AVISO), acaba: previsao?.tipo === 'ACABA' ? previsao.dia : null, estado: 'PENDENTE', destinos: {}, feitos: [] };
      await tx.query(`UPDATE whatsapp_atendimento_conversas SET contexto=COALESCE(contexto,'{}'::jsonb)||jsonb_build_object('avisoLimite',
          (CASE WHEN jsonb_typeof(contexto->'avisoLimite')='object' THEN contexto->'avisoLimite' ELSE '{}'::jsonb END)||jsonb_build_object($2::text,$3::jsonb)) WHERE id=$1`, [conversaId, nivel, JSON.stringify(marca)]);
    }
    await tx.query('RELEASE SAVEPOINT aviso_limite');
  } catch (erro) {
    await tx.query('ROLLBACK TO SAVEPOINT aviso_limite');
    registrar('[Atendimento WhatsApp]', 'aviso do limite do mês não enviado', { falha: codigo(erro) });
  }
}

export const chaveDoLimite = (empresa: string, ambiente: string, m: Pick<MarcaLimite, 'mes' | 'nivel'>, para: string) => `walle-limite/${empresa}/${ambiente}/${m.mes}/${m.nivel}/${resumoDe(para)}`;

/** Recebe só nome da empresa, marca e link: não há parâmetro para dado da família. */
export function mensagemAvisoLimite(d: { para: string; empresaNome: string; marca: Pick<MarcaLimite, 'nivel' | 'mes' | 'limite' | 'aviso' | 'acaba'>; link: string; idempotencia: string }): MensagemEmail {
  const n = (v: number) => v.toLocaleString('pt-BR'), { nivel, mes, limite, aviso, acaba } = d.marca, volta = diaFalado(viradaDoMes(mes));
  const titulo = nivel === 'LIMITE' ? `O Wall-e está pausado até ${volta}` : `O Atendimento chegou a ${n(aviso)} das ${n(limite)} mensagens de ${nomeDoMes(mes)}`;
  const linhas = nivel === 'LIMITE'
    ? [`O limite de ${n(limite)} mensagens de ${nomeDoMes(mes)} foi atingido.`, 'Quem escrever agora não recebe resposta automática: a conversa espera a equipe.', 'A equipe pode responder pelo celular, que não conta no limite. Pelo painel, a Meta pode cobrar do buffet.', `O Wall-e volta a atender em ${volta}.`]
    : [...(acaba ? [`No ritmo atual, as mensagens acabam por volta de ${diaFalado(acaba)}.`] : []), `Ao chegar a ${n(limite)}, o Wall-e para de responder até ${volta} e as conversas que chegarem ficam com a equipe.`, 'Respostas da equipe pelo celular não contam no limite.'];
  const rodape = 'Por privacidade, este e-mail não traz mensagens nem dados das famílias.';
  return { para: d.para, assunto: `iA.Fest · ${d.empresaNome}: ${nivel === 'LIMITE' ? 'Wall-e pausado pelo limite do mês' : 'Wall-e perto do limite do mês'}`,
    texto: [`iA.Fest · ${d.empresaNome}`, '', titulo, '', ...linhas, '', `Ver o uso do mês (pede login no painel): ${d.link}`, '', rodape].join('\n'),
    html: `<div style="font-family:Arial,sans-serif;color:#151B2E;line-height:1.5">
<p><strong>iA.Fest · ${escapar(d.empresaNome)}</strong></p>
<p><strong>${escapar(titulo)}</strong></p>
${linhas.map((l) => `<p>${escapar(l)}</p>`).join('\n')}
<p><a href="${escapar(d.link)}" style="display:inline-block;background:#7C3AED;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Ver o uso do mês</a></p>
<p style="color:#555;font-size:13px">O link pede login no painel. ${escapar(rodape)}</p>
</div>`, idempotencia: d.idempotencia };
}

function lerMarca(v: unknown): MarcaLimite | null {
  const m = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  if ((m.nivel !== 'AVISO' && m.nivel !== 'LIMITE') || typeof m.mes !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(m.mes) || !Number.isInteger(m.limite) || !Number.isInteger(m.aviso)) return null;
  return { nivel: m.nivel, mes: m.mes, limite: Number(m.limite), aviso: Number(m.aviso), acaba: typeof m.acaba === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(m.acaba) ? m.acaba : null,
    estado: m.estado === 'FEITO' ? 'FEITO' : 'PENDENTE', destinos: destinosDe(m.destinos), feitos: Array.isArray(m.feitos) ? m.feitos.filter((f): f is string => typeof f === 'string') : [],
    ...(typeof m.nome === 'string' ? { nome: m.nome } : {}), ...(typeof m.link === 'string' ? { link: m.link } : {}) };
}

/** Trava dos avisos de uma empresa no ambiente, até o fim da transação (separada da linha da conversa, que segue livre). */
const TRAVA = "hashtextextended('kidmais:aviso-limite:' || $1::text || ':' || $2::text, 0)";
type Transacao = <T>(trabalho: (tx: DbExecutor) => Promise<T>) => Promise<T>;
/** `atual`: o que esta volta gravou no destinatário (reserva e, depois, despacho); quem o encontra diferente perdeu a vez. */
type Vez = { conversaId: string; empresaId: string; marca: MarcaLimite; para: string; antes: DestinoAviso | undefined; atual: DestinoAviso };
const gravar = (tx: DbExecutor, id: string, marca: MarcaLimite) => tx.query("UPDATE whatsapp_atendimento_conversas SET contexto=jsonb_set(contexto,ARRAY['avisoLimite',$2::text],$3::jsonb) WHERE id=$1", [id, marca.nivel, JSON.stringify(marca)]);
/** Troca o destinatário (`novo` null: tira), só se a marca segue PENDENTE e ele ainda é o que esta volta gravou. Marca já
 *  encerrada por outro worker nunca reabre: o e-mail de 100% pode ter saído contando com isso. */
const trocarDestino = async (tx: DbExecutor, v: Vez, novo: DestinoAviso | null) => (await tx.query(`UPDATE whatsapp_atendimento_conversas
    SET contexto=CASE WHEN $4::jsonb IS NULL THEN contexto #- ARRAY['avisoLimite',$2::text,'destinos',$3::text] ELSE jsonb_set(contexto,ARRAY['avisoLimite',$2::text,'destinos',$3::text],$4::jsonb) END
  WHERE id=$1 AND contexto->'avisoLimite'->$2::text->>'mes'=$5 AND contexto->'avisoLimite'->$2::text->>'estado'='PENDENTE'
    AND contexto->'avisoLimite'->$2::text->'destinos'->$3::text=$6::jsonb RETURNING id`,
  [v.conversaId, v.marca.nivel, resumoDe(v.para), novo ? JSON.stringify(novo) : null, v.marca.mes, JSON.stringify(v.atual)])).rows.length === 1;

/**
 * Um destinatário por volta, em dois passos antes do provedor:
 *  1. RESERVA: a transação acha uma marca pendente, revalida escopo, empresa, mês, configuração e acesso e guarda a vez, sem
 *     gastar tentativa. Parada aqui, a vez fica livre em 10 minutos e o aviso de 100% continua esperando.
 *  2. DESPACHO e envio, sob a trava da empresa: só passa se a vez ainda é desta volta e a marca segue pendente; é aqui que a
 *     tentativa conta. A trava fica até o provedor responder (10 s no máximo, em email.ts), sem travar a conversa, e quem
 *     reserva precisa dela: ninguém encerra o de 80% nem libera o de 100% com um envio em curso, por mais que ele demore. Ninguém espera a trava:
 *     ocupada, a vez é devolvida e o próximo lote continua.
 * O prazo é lido de novo antes do provedor; vencido, a vez é devolvida. Falha: até 3 tentativas por pessoa, com 10 minutos entre elas (planoDoAviso). Mês virado: a marca é encerrada sem envio. Um aviso de 80% que ainda
 * não saiu sai mesmo depois dos 1.000: o texto diz que CHEGOU a 80%. O de 100% espera o de 80% da empresa terminar (aceito
 * ou esgotado, no máximo cerca de 30 minutos com o provedor falhando), em qualquer conversa e com mais de um worker.
 * O nome da empresa e o link ficam na marca desde a primeira tentativa: a repetição leva o MESMO conteúdo com a mesma chave.
 * Nunca lança pelo envio; `falhas` traz só códigos.
 */
export async function avisarLimitesPendentes(transacao: Transacao, ambiente: string, enviar: EnviarEmail, origem: string,
  opcoes: { escopo: EscopoAviso; prazo?: number; relogio?: () => number; agora?: () => Date; maximo?: number }) {
  const relogio = opcoes.relogio ?? Date.now, prazo = opcoes.prazo ?? Infinity, agora = opcoes.agora ?? (() => new Date());
  const saida = { enviados: 0, falhas: [] as string[] }, vistas: string[] = [];
  for (let i = 0; i < (opcoes.maximo ?? 30) && relogio() < prazo; i++) {
    let vez: Vez | 'OUTRA' | null;
    try {
      vez = await transacao(async (tx) => {
        const e = await opcoes.escopo(tx);
        if (!e.multi && !e.piloto) return null;
        // Junta com o consumo do mês: só empresas que já passaram do aviso são lidas.
        const c = (await tx.query<{ id: string; empresa_id: string; nivel: NivelLimite; marca: unknown; configuracao: unknown; nome: string; mes: string }>(
          `SELECT c.id::text,c.empresa_id::text,n.nivel,c.contexto->'avisoLimite'->n.nivel AS marca,cfg.configuracao,e.nome,m.mes
             FROM whatsapp_atendimento_consumo_mensal m
             JOIN empresas e ON e.id=m.empresa_id AND e.status='ATIVA'
             JOIN whatsapp_atendimento_conversas c ON c.empresa_id=m.empresa_id AND c.ambiente=m.ambiente
             CROSS JOIN (VALUES ('AVISO',1),('LIMITE',2)) AS n(nivel,ordem)
             LEFT JOIN whatsapp_atendimento_config cfg ON cfg.empresa_id=c.empresa_id AND cfg.ambiente=c.ambiente
            WHERE m.ambiente=$1 AND m.mes=to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM') AND m.usadas >= $2
              AND ($3::boolean OR c.empresa_id=$4::uuid) AND NOT ((c.id::text||n.nivel)=ANY($5::text[]))
              AND c.contexto->'avisoLimite'->n.nivel->>'estado'='PENDENTE'
              AND (n.nivel='AVISO' OR NOT EXISTS(SELECT 1 FROM whatsapp_atendimento_conversas p WHERE p.empresa_id=c.empresa_id AND p.ambiente=c.ambiente
                AND p.contexto->'avisoLimite'->'AVISO'->>'estado'='PENDENTE' AND p.contexto->'avisoLimite'->'AVISO'->>'mes'=m.mes))
            ORDER BY c.empresa_id,n.ordem,c.id LIMIT 1 FOR UPDATE OF c SKIP LOCKED`,
          [ambiente, Math.ceil(tetoMensal() * FRACAO_AVISO), e.multi, e.multi ? null : e.piloto, vistas])).rows[0];
        if (!c) return null;
        // Envio em curso nesta empresa: nada é encerrado nem reservado agora.
        if (!(await tx.query<{ ok: boolean }>(`SELECT pg_try_advisory_xact_lock(${TRAVA}) AS ok`, [c.empresa_id, ambiente])).rows[0]?.ok) { vistas.push(c.id + c.nivel); return 'OUTRA' as const; }
        const marca = lerMarca(c.marca);
        const vencida = !marca || marca.nivel !== c.nivel || marca.mes !== c.mes;
        const config = configuracaoSchema.safeParse(c.configuracao);
        const pessoas = !vencida && config.success ? await destinatariosAutorizados(tx, c.empresa_id, config.data.avisoEquipe?.emails ?? []) : [];
        const plano = marca && !vencida ? planoDoAviso(pessoas, marca.feitos, marca.destinos, agora()) : null;
        const recente = (p: string) => { const d = marca?.destinos[resumoDe(p)]; return !!d && agora().getTime() - Date.parse(d.em) < REPETIR_APOS_MINUTOS * 60_000; };
        // Reserva recente de outro worker também espera (a primeira ainda tem n=0, que o plano daria como pronta).
        const para = plano?.prontos.find((p) => !recente(p));
        if (!marca || !plano || !para) {
          vistas.push(c.id + c.nivel);
          // Alguém ainda tem tentativa, ou a última acabou de ser despachada (outro worker pode estar enviando ou devolvê-la):
          // a marca continua pendente. Senão, acabou.
          const emCurso = !!plano?.pendentes.some(recente);
          if (!marca || !plano || (plano.semEnvio !== 'FALHOU' && !emCurso)) await tx.query("UPDATE whatsapp_atendimento_conversas SET contexto=jsonb_set(contexto,ARRAY['avisoLimite',$2::text,'estado'],'\"FEITO\"'::jsonb) WHERE id=$1", [c.id, c.nivel]);
          return 'OUTRA' as const;
        }
        const antes = marca.destinos[resumoDe(para)], em = agora().toISOString();
        const atual: DestinoAviso = antes?.n ? { n: antes.n, em, primeira: antes.primeira ?? antes.em } : { n: 0, em };
        marca.destinos[resumoDe(para)] = atual;
        marca.nome ??= c.nome; marca.link ??= `${origem}/admin/atendimento/resultado`;
        await gravar(tx, c.id, marca);
        return { conversaId: c.id, empresaId: c.empresa_id, marca, para, antes, atual };
      });
    } catch (erro) { saida.falhas.push(codigo(erro)); break; }
    if (vez === null) break;
    if (vez === 'OUTRA') continue;
    const feita = vez, { conversaId, empresaId, marca, para } = feita;
    const devolver = () => transacao((tx) => trocarDestino(tx, feita, feita.antes ?? null));
    // Astra r1 da F2 (P2): as transações também gastam o prazo do lote. Vencido, nada sai.
    const vencido = async () => { if (relogio() < prazo) return false; await devolver(); return true; };
    let fim: 'ENVIADO' | 'PERDEU_A_VEZ' | 'OCUPADA' | 'PRAZO';
    try {
      // A trava fica nesta transação; o que precisa sobreviver a uma queda (tentativa e aceite) é gravado em outra.
      fim = await transacao(async (trava) => {
        if (!(await trava.query<{ ok: boolean }>(`SELECT pg_try_advisory_xact_lock(${TRAVA}) AS ok`, [empresaId, ambiente])).rows[0]?.ok) { await devolver(); return 'OCUPADA' as const; }
        if (await vencido()) return 'PRAZO' as const;
        const em = agora().toISOString(), despacho: DestinoAviso = { n: feita.atual.n + 1, em, primeira: feita.atual.primeira ?? em };
        if (!(await transacao((tx) => trocarDestino(tx, feita, despacho)))) return 'PERDEU_A_VEZ' as const;
        feita.atual = despacho;
        if (await vencido()) return 'PRAZO' as const;
        await enviar(mensagemAvisoLimite({ para, empresaNome: marca.nome!, marca, link: marca.link!, idempotencia: chaveDoLimite(empresaId, ambiente, marca, para) }));
        saida.enviados++;
        await transacao((tx) => tx.query(`UPDATE whatsapp_atendimento_conversas SET contexto=jsonb_set(contexto,ARRAY['avisoLimite',$3::text,'feitos'],COALESCE(contexto->'avisoLimite'->$3::text->'feitos','[]'::jsonb)||jsonb_build_array($4::text))
          WHERE id=$1 AND contexto->'avisoLimite'->$3::text->>'mes'=$2`, [conversaId, marca.mes, marca.nivel, resumoDe(para)]));
        return 'ENVIADO' as const;
      });
    } catch (erro) { saida.falhas.push(codigo(erro)); continue; }
    if (fim === 'PRAZO') break;
    if (fim === 'OCUPADA') vistas.push(conversaId + marca.nivel);
  }
  return saida;
}
