import { withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { exigir } from '../festas/domain';
import { revalidarTenant } from '../saas/provar-tenant';
import { abrir, autorizar, capacidades, type Contexto } from '../equipe/service';
import { localSaoPaulo, veValores } from '../equipe/domain';
import { cadastroAppInstalado, lerEndereco } from './endereco';
import { exclusaoInstalada } from './exclusao';
import { faixaDeIdadeDoProfissional } from './idade';
import { textoEndereco } from './endereco-texto';
import { semDdi } from './codigo';
import { TERMOS_COM_CONTATO } from './textos';
import { idSchema, painelSchema } from './schema';
import { novoSegredoApp } from './segredo';
import { dadosJaRemovidos } from '../equipe/remocao-marcador';
import { abertoEm, appInstalado, eventoApp, travarPessoa, VINCULOS_DA_SESSAO } from './sessao';

/**
 * Acesso ao aplicativo pela ficha do profissional (M02-F5a). Mesma ordem do painel da equipe: sessão → tenant → capacidade →
 * profissional da empresa → link → sessões.
 * - Emitir: só a Gestão. Quem abre o link vê os valores da pessoa, e valores são só da Gestão. O segredo volta uma vez, para copiar;
 *   o sistema não envia nada. O link anterior deixa de valer; os aparelhos que já entraram continuam.
 * - Encerrar: quem opera a festa. Fecha o link, o vínculo e as sessões que ficaram sem buffet nenhum para mostrar. Sessão que também
 *   abriu outro buffet (ativo) segue aberta, sem este. A pessoa fica presa antes: dois buffets encerrando juntos decidem um de cada vez.
 * - O buffet nunca vê CPF, nascimento nem se a pessoa trabalha em outro lugar.
 */
type Profissional = { id: string; nome: string; telefone: string | null; tipo: string; ativo: boolean };

async function situacao(tx: DbExecutor, empresaId: string, p: Profissional, gestao: boolean, podeOperar: boolean) {
  const l = (await tx.query<{ expira_em: Date; ativacoes: number; ultima_ativacao_em: Date | null; vale: boolean }>(`SELECT expira_em,ativacoes,ultima_ativacao_em,
      (ativacoes<2 AND clock_timestamp()<expira_em AND $3::boolean) AS vale FROM equipe_app_links WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND encerrado_em IS NULL`, [empresaId, p.id, p.ativo && p.tipo === 'PESSOA'])).rows[0];
  const v = (await tx.query<{ criado_em: Date; pessoa_id: string; telefone: string; termos_versao: string; responsavel_nome: string | null; responsavel_telefone: string | null }>(`SELECT w.criado_em,w.pessoa_id,q.telefone,q.termos_versao,q.responsavel_nome,q.responsavel_telefone
    FROM equipe_pessoa_vinculos w JOIN equipe_pessoas q ON q.id=w.pessoa_id WHERE w.empresa_id=$1::uuid AND w.prestador_id=$2::uuid AND w.encerrado_em IS NULL`, [empresaId, p.id])).rows[0];
  // Sem ninguém agora: quando fechou o último acesso, para a ficha não dizer que a pessoa nunca entrou.
  const fim = v ? null : (await tx.query<{ em: Date | null }>('SELECT max(encerrado_em) AS em FROM equipe_pessoa_vinculos WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid', [empresaId, p.id])).rows[0].em;
  const com183 = (gestao || !!fim) && await exclusaoInstalada(tx), excluida = fim && com183 ? await contaExcluida(tx, empresaId, p.id) : null;
  const pedido = gestao && com183 ? await remocaoPedida(tx, empresaId, p.id) : null;
  const menor = v || excluida?.em ? await faixaDeIdadeDoProfissional(tx, { empresaId, prestadorId: p.id }) === 'MENOR_16_17' : false;
  // Telefone e endereço que a própria pessoa informou: só a Gestão (M02-F5b, pedido de Felipe em 22/12/2026).
  const mostra = !!v && gestao && TERMOS_COM_CONTATO.includes(v.termos_versao);
  const endereco = v && mostra && await cadastroAppInstalado(tx) ? await lerEndereco(tx, v.pessoa_id) : null;
  return {
    contato: v && mostra ? { telefone: v.telefone, endereco: endereco && textoEndereco(endereco) } : null,
    disponivel: true as const, pessoa: p.tipo === 'PESSOA', ativo: p.ativo, podeGerar: gestao && podeOperar && p.ativo && p.tipo === 'PESSOA', podeEncerrar: podeOperar && !!(l || v),
    entrouEm: v ? localSaoPaulo(new Date(v.criado_em)) : null, encerradoEm: fim && localSaoPaulo(new Date(fim)), contaExcluidaEm: excluida?.em ?? null, remocaoPedidaEm: pedido, menorDeIdade: menor,
    responsavel: menor && gestao && v?.responsavel_nome ? { nome: v.responsavel_nome, telefone: v.responsavel_telefone } : null,
    link: l ? { vale: l.vale, expiraEm: localSaoPaulo(new Date(l.expira_em)), ativacoes: l.ativacoes, ultimaAtivacaoEm: l.ultima_ativacao_em ? localSaoPaulo(new Date(l.ultima_ativacao_em)) : null } : null,
  };
}

/** Quem usava este cadastro e saiu: quando a pessoa excluiu a conta. Só é lido sem ninguém no aplicativo agora. */
async function contaExcluida(tx: DbExecutor, empresaId: string, prestadorId: string) {
  const r = (await tx.query<{ em: Date | null }>(`SELECT CASE WHEN motivo_fim='EXCLUSAO_A_PEDIDO' THEN encerrado_em END AS em FROM equipe_pessoa_vinculos
    WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid ORDER BY encerrado_em DESC,id LIMIT 1`, [empresaId, prestadorId])).rows[0];
  return { em: r?.em ? localSaoPaulo(new Date(r.em)) : null };
}
/** Pedido para remover o cadastro. É da ficha: vale para quem já tinha o acesso encerrado e continua se alguém voltar a usar o aplicativo com ela. Atendido, a ficha some da tela. */
async function remocaoPedida(tx: DbExecutor, empresaId: string, prestadorId: string) {
  const em = (await tx.query<{ em: Date | null }>("SELECT max(criado_em) AS em FROM equipe_app_eventos WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND tipo='REMOCAO_PEDIDA'", [empresaId, prestadorId])).rows[0].em;
  return em && !await dadosJaRemovidos(tx, empresaId, prestadorId) ? localSaoPaulo(new Date(em)) : null;
}

async function profissional(tx: DbExecutor, empresaId: string, id: string, travar: boolean) {
  const p = (await tx.query<Profissional>(`SELECT id,nome,telefone,tipo,ativo FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid${travar ? ' FOR UPDATE' : ''}`, [id, empresaId])).rows[0];
  exigir(p, 'Profissional não encontrado.', 404);
  return p;
}

export async function consultarAcessoAoApp(prestadorId: string, ctx: Contexto) {
  const id = idSchema.parse(prestadorId);
  return withTransaction(async tx => {
    const { tenant } = await abrir(tx, ctx, false);
    await autorizar(tx, tenant, 'FESTA_CONSULTAR');
    const p = await profissional(tx, tenant.empresaComprovada, id, false);
    const podeOperar = (await capacidades(tx, tenant)).includes('FESTA_OPERAR');
    const r = await appInstalado(tx) ? await situacao(tx, tenant.empresaComprovada, p, veValores(tenant.papelAtual), podeOperar) : { disponivel: false as const };
    await revalidarTenant(tx, tenant);
    return r;
  });
}

/** Conta que usa este cadastro, presa até o COMMIT: uma correção de celular em andamento termina antes ou espera. Null: ninguém entrou. */
export async function donoPreso(tx: DbExecutor, empresaId: string, prestadorId: string) {
  const v = (await tx.query<{ pessoa_id: string }>('SELECT pessoa_id FROM equipe_pessoa_vinculos WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND encerrado_em IS NULL', [empresaId, prestadorId])).rows[0];
  if (!v) return null;
  await travarPessoa(tx, v.pessoa_id);
  return (await tx.query<{ telefone: string; nascimento: string; termos_versao: string }>("SELECT telefone,to_char(nascimento,'YYYY-MM-DD') AS nascimento,termos_versao FROM equipe_pessoas WHERE id=$1::uuid", [v.pessoa_id])).rows[0];
}
/**
 * Para qual celular a Gestão pode mandar o link. Com a conta já ligada, o link abre a conta: vale o celular dela, se a pessoa aceitou
 * mostrá-lo; sem o aceite, o do cadastro só serve se for o mesmo. Divergente: nenhum, e a tela pede para confirmar com a pessoa.
 */
async function destinoDoLink(tx: DbExecutor, empresaId: string, p: Profissional) {
  const dono = await donoPreso(tx, empresaId, p.id);
  if (!dono) return { telefone: p.telefone, confirmar: false };
  if (TERMOS_COM_CONTATO.includes(dono.termos_versao)) return { telefone: dono.telefone, confirmar: false };
  return semDdi(dono.telefone) === semDdi(p.telefone) ? { telefone: p.telefone, confirmar: false } : { telefone: null, confirmar: true };
}

/** Gera o link pessoal de um cadastro já preso (FOR UPDATE), ativo e de pessoa. O anterior deixa de valer. Devolve o segredo, uma única vez. */
export async function emitirLink(tx: DbExecutor, i: { empresaId: string; prestadorId: string; usuarioId: string }) {
  const base = { origem: 'PAINEL' as const, ...i };
  const anterior = (await tx.query<{ id: string }>(`UPDATE equipe_app_links SET encerrado_em=clock_timestamp(),encerrado_por=$3::uuid,motivo_fim='REEMITIDO'
    WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND encerrado_em IS NULL RETURNING id`, [i.empresaId, i.prestadorId, i.usuarioId])).rows[0];
  if (anterior) await eventoApp(tx, { ...base, linkId: anterior.id, tipo: 'LINK_ENCERRADO', dados: { motivo: 'REEMITIDO' } });
  const novo = novoSegredoApp();
  const l = (await tx.query<{ id: string }>(`INSERT INTO equipe_app_links(empresa_id,prestador_id,token_hash,emitido_por,emitido_em,expira_em)
    SELECT $1::uuid,$2::uuid,$3,$4::uuid,t,t+interval '72 hours' FROM (SELECT clock_timestamp() AS t) agora RETURNING id`, [i.empresaId, i.prestadorId, novo.hash, i.usuarioId])).rows[0];
  await eventoApp(tx, { ...base, linkId: l.id, tipo: 'LINK_EMITIDO' });
  return novo.segredo;
}

export async function comandarAcessoAoApp(prestadorId: string, raw: unknown, ctx: Contexto) {
  const id = idSchema.parse(prestadorId), { acao } = painelSchema.parse(raw);
  return withTransaction(async tx => {
    const { s, tenant } = await abrir(tx, ctx, true);
    await autorizar(tx, tenant, 'FESTA_OPERAR');
    const empresaId = tenant.empresaComprovada, gestao = veValores(tenant.papelAtual);
    exigir(await appInstalado(tx), 'O aplicativo da equipe ainda não está disponível.', 503);
    if (acao === 'emitir') exigir(gestao, 'Somente a Gestão gera o link do aplicativo.', 403);
    const p = await profissional(tx, empresaId, id, true);
    const base = { origem: 'PAINEL' as const, empresaId, prestadorId: p.id, usuarioId: s.usuario_id };
    if (acao === 'emitir') {
      exigir(p.tipo === 'PESSOA', 'O aplicativo é para pessoas da equipe, não para fornecedores.', 400);
      exigir(p.ativo, 'Este cadastro está inativo. Reative antes de gerar o link.');
    }
    const motivo = 'ENCERRADO_PELO_BUFFET';
    const anterior = acao === 'emitir' ? null : (await tx.query<{ id: string }>(`UPDATE equipe_app_links SET encerrado_em=clock_timestamp(),encerrado_por=$3::uuid,motivo_fim=$4
      WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND encerrado_em IS NULL RETURNING id`, [empresaId, p.id, s.usuario_id, motivo])).rows[0];
    if (anterior) await eventoApp(tx, { ...base, linkId: anterior.id, tipo: 'LINK_ENCERRADO', dados: { motivo } });
    let segredo: string | null = null, destino: Awaited<ReturnType<typeof destinoDoLink>> | null = null;
    if (acao === 'emitir') { destino = await destinoDoLink(tx, empresaId, p); segredo = await emitirLink(tx, { empresaId, prestadorId: p.id, usuarioId: s.usuario_id }); }
    else {
      const dono = (await tx.query<{ pessoa_id: string }>('SELECT pessoa_id FROM equipe_pessoa_vinculos WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND encerrado_em IS NULL', [empresaId, p.id])).rows[0];
      if (dono) await travarPessoa(tx, dono.pessoa_id);
      const v = (await tx.query<{ id: string; pessoa_id: string }>(`UPDATE equipe_pessoa_vinculos SET encerrado_em=clock_timestamp(),encerrado_por=$3::uuid,motivo_fim=$4
        WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND encerrado_em IS NULL RETURNING id,pessoa_id`, [empresaId, p.id, s.usuario_id, motivo])).rows[0];
      if (v) await eventoApp(tx, { ...base, pessoaId: v.pessoa_id, tipo: 'VINCULO_ENCERRADO', dados: { motivo } });
      // Só aparelhos que abriram ESTE vínculo: ativação de uma vigência anterior do mesmo cadastro não conta.
      const sessoes = !v ? [] : (await tx.query<{ id: string; pessoa_id: string }>(`UPDATE equipe_app_sessoes x SET encerrada_em=clock_timestamp(),motivo_fim='VINCULO_ENCERRADO'
        WHERE x.pessoa_id=$1::uuid AND x.encerrada_em IS NULL
          AND EXISTS(SELECT 1 FROM equipe_pessoa_vinculos w WHERE w.id=$2::uuid AND ${abertoEm('x.id')})
          AND NOT EXISTS(SELECT 1 FROM ${VINCULOS_DA_SESSAO} WHERE w.pessoa_id=x.pessoa_id AND w.encerrado_em IS NULL AND ${abertoEm('x.id')})
        RETURNING x.id,x.pessoa_id`, [v.pessoa_id, v.id])).rows;
      for (const x of sessoes) await eventoApp(tx, { ...base, pessoaId: x.pessoa_id, sessaoId: x.id, tipo: 'SESSAO_ENCERRADA', dados: { motivo: 'VINCULO_ENCERRADO' } });
    }
    const buffet = (await tx.query<{ nome: string }>('SELECT nome FROM empresas WHERE id=$1::uuid', [empresaId])).rows[0].nome;
    const atual = await situacao(tx, empresaId, p, gestao, true);
    await revalidarTenant(tx, tenant);
    return { ...atual, buffet, ...(segredo && destino ? { segredo, destino } : {}) };
  });
}
