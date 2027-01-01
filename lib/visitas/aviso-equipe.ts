import type { DbExecutor } from '../db/contracts.ts';
import { withTransacaoLeitura } from '../db/postgres.ts';
import { criarEnviarEmail, origemPublica, situacaoEmail, type EnviarEmail, type MensagemEmail } from '../acessos/email.ts';
import { registrar } from '../log/registro.ts';
import { ambienteDoDeploy } from '../oportunidades/ambiente.ts';
import { nomePublicoDaEmpresa } from '../perfil/nome-publico.ts';
import { escapar, PAPEIS_AVISO, resumoDe } from '../whatsapp/atendimento/aviso-equipe.ts';
import { configuracaoSchema } from '../whatsapp/atendimento/core.ts';

/**
 * E-mail à equipe quando a família pede uma visita ou outro horário (189, fatia 3). Sai depois do COMMIT, uma tentativa por pessoa: se falhar,
 * o pedido continua em "Visitas ao buffet" e no número do menu. Nada da família vai no e-mail, nem o horário: só o nome do buffet e o link do
 * painel, que pede login. Vários pedidos em cinco minutos viram um aviso só (a mesma chave de envio, com o mesmo texto).
 */
export type MotivoAviso = 'PEDIDO' | 'TROCA';
const MAXIMO = 10, JANELA_MS = 300_000;
const TEXTO: Record<MotivoAviso, { assunto: string; frase: string }> = {
  PEDIDO: { assunto: 'Pedido de visita esperando resposta', frase: 'Uma família pediu um horário para conhecer o buffet.' },
  TROCA: { assunto: 'Família pediu outro horário de visita', frase: 'Uma família pediu para mudar o horário da visita.' },
};

export function mensagemDaVisita(d: { para: string; buffet: string; motivo: MotivoAviso; link: string; idempotencia: string }): MensagemEmail {
  const { assunto, frase } = TEXTO[d.motivo], linhas = [frase, 'O pedido tem prazo: sem resposta, ele vence e o horário volta a ficar livre.'], fim = 'Por privacidade, este e-mail não traz dados da família.';
  return { para: d.para, assunto: `${assunto} · ${d.buffet}`.replace(/\s+/g, ' ').slice(0, 200), idempotencia: d.idempotencia,
    texto: [`iA.Fest · ${d.buffet}`, '', ...linhas, '', `Responder no painel (pede login): ${d.link}`, '', fim].join('\n'),
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111"><p><strong>iA.Fest · ${escapar(d.buffet)}</strong></p>${linhas.map(l => `<p>${escapar(l)}</p>`).join('')}`
      + `<p><a href="${escapar(d.link)}" style="display:inline-block;padding:12px 20px;border-radius:10px;background:#7C3AED;color:#fff;text-decoration:none">Responder no painel</a></p><p style="color:#555;font-size:13px">${escapar(fim)}</p></div>` };
}

/** Só a Gestão e quem tem permissão de responder, com acesso ativo. Entre eles, os e-mails de aviso cadastrados no Atendimento; se nenhum pode responder, todos. */
export async function destinatariosDaVisita(tx: DbExecutor, empresaId: string): Promise<string[]> {
  const com = (await tx.query<{ ok: boolean }>("SELECT to_regclass('public.whatsapp_atendimento_config') IS NOT NULL AS ok")).rows[0]?.ok;
  const linhas = com ? (await tx.query<{ configuracao: unknown }>('SELECT configuracao FROM whatsapp_atendimento_config WHERE empresa_id=$1::uuid AND ambiente=$2', [empresaId, ambienteDoDeploy()])).rows : [];
  const escolhidos = new Set(linhas.flatMap(l => { const c = configuracaoSchema.safeParse(l.configuracao); return c.success ? c.data.avisoEquipe?.emails ?? [] : []; }).map(e => e.toLowerCase()));
  const podem = (await tx.query<{ email: string }>(`SELECT DISTINCT lower(u.email) AS email,m.papel='REPRESENTANTE_AUTORIZADO' AS gestao FROM usuarios_administrativos u JOIN memberships m ON m.usuario_id=u.id JOIN empresas e ON e.id=m.empresa_id
      WHERE m.empresa_id=$1::uuid AND m.status='ATIVA' AND e.status='ATIVA' AND u.ativo AND m.papel=ANY($2::text[])
        AND (m.papel='REPRESENTANTE_AUTORIZADO' OR EXISTS (SELECT 1 FROM marketing_membership_capacidades c WHERE c.empresa_id=m.empresa_id AND c.membership_id=m.id AND c.capacidade='MARKETING_CAMPANHAS_EDITAR' AND c.revogado_em IS NULL))
      ORDER BY 2 DESC,1`, [empresaId, [...PAPEIS_AVISO]])).rows.map(l => l.email);
  const lista = podem.filter(e => escolhidos.has(e));
  return (lista.length ? lista : podem).slice(0, MAXIMO);
}

type Portas = { ler: typeof withTransacaoLeitura; enviar: EnviarEmail; configurado: () => boolean; origem: () => string; agora: () => number };
const PORTAS: Portas = { ler: withTransacaoLeitura, enviar: m => criarEnviarEmail()(m), configurado: () => situacaoEmail().configurado, origem: () => origemPublica(), agora: Date.now };

/** Nunca lança: a resposta à família já saiu. Devolve quantos e-mails o provedor aceitou. */
export async function avisarEquipeDaVisita(empresaId: string, motivo: MotivoAviso, portas: Partial<Portas> = {}): Promise<number> {
  const p = { ...PORTAS, ...portas };
  try {
    if (!p.configurado()) return 0;
    const { buffet, lista } = await p.ler(async tx => ({ buffet: await nomePublicoDaEmpresa(tx, empresaId) ?? 'seu buffet', lista: await destinatariosDaVisita(tx, empresaId) }));
    const link = `${p.origem()}/admin/visitas`, janela = Math.floor(p.agora() / JANELA_MS);
    const envios = await Promise.allSettled(lista.map(para => p.enviar(mensagemDaVisita({ para, buffet, motivo, link, idempotencia: `visita/${empresaId}/${motivo}/${janela}/${resumoDe(para)}` }))));
    const falhas = envios.filter(e => e.status === 'rejected');
    if (falhas.length) registrar('[visitas]', 'aviso à equipe não saiu', { quantidade: falhas.length }, 'aviso');
    return envios.length - falhas.length;
  } catch (erro) { registrar('[visitas]', 'aviso à equipe falhou', { erro }, 'erro'); return 0; }
}
