import { withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { exigir, FestaError } from '../festas/domain';
import { cpfValido, somenteDigitos } from '../acessos/validacao';
import { versaoVigente } from '../cadastro/documentos-legais';
import { cadastroAppInstalado, conferirEndereco, gravarEndereco } from './endereco';
import { idadeEm, IDADE_MINIMA_CADASTRO, MAIORIDADE } from './idade';
import type { Endereco } from './endereco-texto';
import { dadosSchema, entradaSchema, sairSchema, type Cadastro } from './schema';
import { hashSegredoApp, novoSegredoApp } from './segredo';
import { ABERTO_NA_SESSAO, AO_ALCANCE, appInstalado, CONTA_INTEIRA, eventoApp, exigirSessaoApp, lerSessaoApp, travarPessoa, type SessaoApp } from './sessao';
import { letras, MSG_JA_TEM_CONTA, MSG_LINK_INDISPONIVEL, MSG_MENOR_DE_16, MSG_PARCIAL, MSG_RESPONSAVEL, primeiroNome, TERMOS_APP_VERSAO, TERMOS_COM_CONTATO } from './textos';

/**
 * Entrada no aplicativo pelo link pessoal (M02-F5a). A credencial é a posse do link (72 h, 2 ativações).
 * - "ver" não grava nada e não gasta ativação. "entrar" e "cadastrar" gastam uma, na mesma transação da sessão e do vínculo.
 * - Link desconhecido, vencido, encerrado, gasto, de empresa suspensa ou de cadastro inativo: sempre a mesma resposta.
 * - CPF repetido não junta contas: quem já tem conta liga o buffet novo abrindo o link dele com a sessão aberta. A exceção é a volta: se
 *   ESTE cadastro do buffet já foi da conta e o acesso foi encerrado, CPF e nascimento iguais aos dela religam a mesma conta. Sem isso,
 *   quem trabalha com um buffet só perderia a entrada depois de "Encerrar acesso" (celular perdido, por exemplo).
 * - Vínculo novo em conta que já tem outro aberto: só pelo aparelho com a conta inteira. Senão o link de um buffet mudaria o que os
 *   outros aparelhos da pessoa podem ver e corrigir.
 * - Travas, na ordem do painel: empresa → profissional → link → pessoa → sessão. O painel (emitir, encerrar) usa a mesma ordem.
 */
type Link = { id: string; empresa_id: string; prestador_id: string; buffet: string; nome: string; telefone: string | null; utilizavel: boolean; vale: boolean };
type Situacao = 'JA_ENTROU' | 'ENTRAR' | 'LIGAR' | 'CADASTRAR' | 'OUTRA_CONTA' | 'OUTRO_CADASTRO' | 'CONTA_PARCIAL';

const INDISPONIVEL = { situacao: 'INDISPONIVEL' as const, mensagem: MSG_LINK_INDISPONIVEL };

async function linkDoSegredo(tx: DbExecutor, segredo: string, travar: boolean): Promise<Link | null> {
  const hash = hashSegredoApp(segredo);
  if (travar) {
    const pre = (await tx.query<{ empresa_id: string; prestador_id: string }>('SELECT empresa_id,prestador_id FROM equipe_app_links WHERE token_hash=$1', [hash])).rows[0];
    if (!pre) return null;
    await tx.query('SELECT 1 FROM empresas WHERE id=$1::uuid FOR SHARE', [pre.empresa_id]);
    await tx.query('SELECT 1 FROM prestadores WHERE empresa_id=$1::uuid AND id=$2::uuid FOR UPDATE', [pre.empresa_id, pre.prestador_id]);
    await tx.query('SELECT 1 FROM equipe_app_links WHERE token_hash=$1 FOR UPDATE', [hash]);
  }
  // Consulta própria depois das travas: enxerga o que quem as segurava gravou.
  return (await tx.query<Link>(`SELECT l.id,l.empresa_id,l.prestador_id,e.nome AS buffet,p.nome,p.telefone,(e.status='ATIVA' AND p.ativo AND p.tipo='PESSOA') AS utilizavel,
      (l.encerrado_em IS NULL AND l.ativacoes<2 AND clock_timestamp()<l.expira_em AND e.status='ATIVA' AND p.ativo AND p.tipo='PESSOA') AS vale
    FROM equipe_app_links l JOIN empresas e ON e.id=l.empresa_id JOIN prestadores p ON p.empresa_id=l.empresa_id AND p.id=l.prestador_id
    WHERE l.token_hash=$1`, [hash])).rows[0] ?? null;
}

async function situacaoDo(tx: DbExecutor, l: Link, s: SessaoApp | null): Promise<{ situacao: Situacao; pessoaId: string | null }> {
  const dono = (await tx.query<{ pessoa_id: string }>('SELECT pessoa_id FROM equipe_pessoa_vinculos WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND encerrado_em IS NULL',
    [l.empresa_id, l.prestador_id])).rows[0]?.pessoa_id ?? null;
  if (dono) {
    if (!s) return { situacao: 'ENTRAR', pessoaId: dono };
    if (dono !== s.pessoaId) return { situacao: 'OUTRA_CONTA', pessoaId: null };
    const aberto = (await tx.query(`SELECT 1 FROM equipe_pessoa_vinculos w WHERE ${ABERTO_NA_SESSAO} AND w.empresa_id=$3::uuid AND w.prestador_id=$4::uuid`,
      [s.pessoaId, s.id, l.empresa_id, l.prestador_id])).rowCount;
    return { situacao: aberto ? 'JA_ENTROU' : 'ENTRAR', pessoaId: dono };
  }
  if (!s) return { situacao: 'CADASTRAR', pessoaId: null };
  const outro = (await tx.query('SELECT 1 FROM equipe_pessoa_vinculos WHERE empresa_id=$1::uuid AND pessoa_id=$2::uuid AND encerrado_em IS NULL', [l.empresa_id, s.pessoaId])).rowCount;
  if (outro) return { situacao: 'OUTRO_CADASTRO', pessoaId: null };
  const { inteira } = (await tx.query<{ inteira: boolean }>(`SELECT ${CONTA_INTEIRA} AS inteira`, [s.pessoaId, s.id])).rows[0];
  return inteira ? { situacao: 'LIGAR', pessoaId: s.pessoaId } : { situacao: 'CONTA_PARCIAL', pessoaId: null };
}

/** O buffet aprovou o pedido vendo se a pessoa é menor: a conta ligada tem de ter o mesmo nascimento. Conferido, ele sai do pedido. */
async function conferirNascimentoAprovado(tx: DbExecutor, l: Link, pessoaId: string) {
  if (!await cadastroAppInstalado(tx)) return;
  const difere = (await tx.query(`SELECT 1 FROM equipe_cadastro_pedidos c JOIN equipe_pessoas q ON q.id=$3::uuid
    WHERE c.empresa_id=$1::uuid AND c.prestador_id=$2::uuid AND c.nascimento<>q.nascimento`, [l.empresa_id, l.prestador_id, pessoaId])).rowCount;
  exigir(!difere, 'A data de nascimento é diferente da que você informou no pedido. Se errou no pedido, envie outro com o código do buffet.');
  await tx.query('UPDATE equipe_cadastro_pedidos SET nascimento=NULL WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND nascimento IS NOT NULL', [l.empresa_id, l.prestador_id]);
}

/** Gasta uma ativação (prazo e limite conferidos pelo relógio do banco no próprio UPDATE), abre a sessão se faltar e registra. */
async function ativar(tx: DbExecutor, l: Link, pessoaId: string, criarVinculo: boolean, s: SessaoApp | null) {
  const a = (await tx.query<{ ativacoes: number }>(`WITH agora AS (SELECT clock_timestamp() AS t)
    UPDATE equipe_app_links x SET ativacoes=x.ativacoes+1,ultima_ativacao_em=agora.t FROM agora
     WHERE x.id=$1::uuid AND x.encerrado_em IS NULL AND x.ativacoes<2 AND agora.t<x.expira_em RETURNING x.ativacoes`, [l.id])).rows[0];
  exigir(a, MSG_LINK_INDISPONIVEL, 410);
  const base = { origem: 'POSSE_DO_LINK' as const, empresaId: l.empresa_id, prestadorId: l.prestador_id, pessoaId, linkId: l.id };
  if (criarVinculo) {
    // Trava a pessoa: dois links do mesmo buffet, em cadastros diferentes, não ligam a mesma conta ao mesmo tempo.
    await travarPessoa(tx, pessoaId);
    const outro = (await tx.query('SELECT 1 FROM equipe_pessoa_vinculos WHERE empresa_id=$1::uuid AND pessoa_id=$2::uuid AND encerrado_em IS NULL', [l.empresa_id, pessoaId])).rowCount;
    exigir(!outro, 'Sua conta já está ligada a outro cadastro neste buffet. Fale com o buffet para acertar.');
    await conferirNascimentoAprovado(tx, l, pessoaId);
    await tx.query('INSERT INTO equipe_pessoa_vinculos(empresa_id,prestador_id,pessoa_id,link_id) VALUES($1,$2,$3,$4)', [l.empresa_id, l.prestador_id, pessoaId, l.id]);
  }
  let sessaoId = s?.id ?? null, sessao: { token: string; expiraEm: Date } | null = null;
  if (!sessaoId) {
    const { segredo, hash } = novoSegredoApp();
    const n = (await tx.query<{ id: string; expira_em: Date }>(`INSERT INTO equipe_app_sessoes(pessoa_id,empresa_id,link_id,token_hash,criada_em,ultima_atividade_em,expira_em)
      SELECT $1::uuid,$2::uuid,$3::uuid,$4,t,t,t+interval '30 days' FROM (SELECT clock_timestamp() AS t) agora RETURNING id,expira_em`, [pessoaId, l.empresa_id, l.id, hash])).rows[0];
    sessaoId = n.id; sessao = { token: segredo, expiraEm: new Date(n.expira_em) };
  }
  if (criarVinculo) await eventoApp(tx, { ...base, sessaoId, tipo: 'VINCULO_CRIADO' });
  await eventoApp(tx, { ...base, sessaoId, tipo: 'LINK_ATIVADO', dados: { ativacao: a.ativacoes } });
  return sessao;
}

type Contato = { nome: string; email: string; telefone: string };
const CAMPOS = ['nome', 'email', 'telefone'] as const;
const nomeLimpo = (v: string) => v.trim().replace(/\s+/g, ' ');
function contato(i: Contato): Contato {
  const nome = nomeLimpo(i.nome), email = i.email.trim().toLowerCase(), telefone = somenteDigitos(i.telefone);
  exigir(letras(nome) >= 5 && letras(nome) <= 120 && nome.includes(' '), 'Escreva seu nome completo.', 400);
  exigir(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && email.length >= 6 && email.length <= 254, 'Confira o e-mail.', 400);
  exigir(/^\d{10,13}$/.test(telefone), 'Confira o telefone, com DDD.', 400);
  return { nome, email, telefone };
}

async function criarPessoa(tx: DbExecutor, i: Cadastro, l: Link) {
  const c = contato(i), cpf = somenteDigitos(i.cpf);
  exigir(cpfValido(cpf), 'Confira o CPF.', 400);
  const hoje = (await tx.query<{ hoje: string }>("SELECT to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS hoje")).rows[0].hoje;
  const idade = idadeEm(i.nascimento, hoje);
  exigir(idade !== null && i.nascimento >= '1900-01-01', 'Confira a data de nascimento.', 400);
  exigir(idade >= IDADE_MINIMA_CADASTRO, MSG_MENOR_DE_16, 400);
  let responsavel: { nome: string; telefone: string } | null = null;
  if (idade < MAIORIDADE) {
    const nome = nomeLimpo(i.responsavelNome ?? ''), telefone = somenteDigitos(i.responsavelTelefone);
    exigir(letras(nome) >= 5 && letras(nome) <= 120 && /^\d{10,13}$/.test(telefone) && i.responsavelAutoriza === true, MSG_RESPONSAVEL, 400);
    responsavel = { nome, telefone };
  }
  exigir(i.aceite, 'Para continuar, leia e aceite os termos e o aviso de privacidade.', 400);
  // O aceite vale para o texto que a pessoa viu: tela aberta com versão antiga recarrega antes.
  const privacidade = versaoVigente('PRIVACIDADE').versao;
  exigir(i.termosVersao === TERMOS_APP_VERSAO && i.privacidadeVersao === privacidade, 'Os termos foram atualizados. Recarregue a página e leia de novo.');
  const endereco = await cadastroAppInstalado(tx) ? conferirEndereco(i.endereco) : null;
  const p = (await tx.query<{ id: string }>(`INSERT INTO equipe_pessoas(cpf,nome,email,telefone,nascimento,responsavel_nome,responsavel_telefone,responsavel_autorizou_em,
      privacidade_versao,termos_versao,aceite_em,criado_em,atualizado_em)
    SELECT $1,$2,$3,$4,$5::date,$6::text,$7::text,CASE WHEN $6::text IS NULL THEN NULL ELSE t END,$8,$9,t,t,t FROM (SELECT clock_timestamp() AS t) agora
    ON CONFLICT (cpf) DO NOTHING RETURNING id`,
  [cpf, c.nome, c.email, c.telefone, i.nascimento, responsavel?.nome ?? null, responsavel?.telefone ?? null, privacidade, TERMOS_APP_VERSAO])).rows[0];
  if (!p) return voltar(tx, l, { cpf, nascimento: i.nascimento, privacidade, contato: c, responsavel, endereco });
  if (endereco) await gravarEndereco(tx, p.id, endereco);
  await eventoApp(tx, { tipo: 'CADASTRO_CRIADO', origem: 'POSSE_DO_LINK', empresaId: l.empresa_id, prestadorId: l.prestador_id, pessoaId: p.id, linkId: l.id,
    dados: { menorDeIdade: !!responsavel } });
  return p.id;
}

/**
 * Volta de quem já usou este mesmo cadastro e não tem outro buffet aberto (com outro aberto, a pessoa liga pelo aparelho dela). Vale o
 * que ela acabou de informar: pode ter trocado de celular ou mudado quem é responsável.
 */
async function voltar(tx: DbExecutor, l: Link, i: { cpf: string; nascimento: string; privacidade: string; contato: Contato; responsavel: { nome: string; telefone: string } | null; endereco: Endereco | null }) {
  const p = (await tx.query<Contato & { id: string; responsavel_nome: string | null; responsavel_telefone: string | null }>(`SELECT q.id,q.nome,q.email,q.telefone,q.responsavel_nome,q.responsavel_telefone
    FROM equipe_pessoas q WHERE q.cpf=$1 AND q.nascimento=$2::date AND EXISTS(SELECT 1 FROM equipe_pessoa_vinculos w
      WHERE w.empresa_id=$3::uuid AND w.prestador_id=$4::uuid AND w.pessoa_id=q.id AND w.encerrado_em IS NOT NULL AND w.motivo_fim<>'EXCLUSAO_A_PEDIDO') FOR NO KEY UPDATE`,
  [i.cpf, i.nascimento, l.empresa_id, l.prestador_id])).rows[0];
  exigir(p, MSG_JA_TEM_CONTA);
  // Consulta própria, com a pessoa já presa: vínculo novo de outro buffet espera ou já aparece.
  exigir(!(await tx.query('SELECT 1 FROM equipe_pessoa_vinculos WHERE pessoa_id=$1::uuid AND encerrado_em IS NULL LIMIT 1', [p.id])).rowCount, MSG_JA_TEM_CONTA);
  const c = i.contato, r = i.responsavel;
  await tx.query(`UPDATE equipe_pessoas q SET nome=$2,email=$3,telefone=$4,responsavel_nome=COALESCE($5::text,q.responsavel_nome),responsavel_telefone=COALESCE($6::text,q.responsavel_telefone),
      responsavel_autorizou_em=CASE WHEN $5::text IS NULL THEN q.responsavel_autorizou_em ELSE agora.t END,privacidade_versao=$7,termos_versao=$8,aceite_em=agora.t,atualizado_em=agora.t
    FROM (SELECT clock_timestamp() AS t) agora WHERE q.id=$1::uuid`, [p.id, c.nome, c.email, c.telefone, r?.nome ?? null, r?.telefone ?? null, i.privacidade, TERMOS_APP_VERSAO]);
  const mudouEndereco = i.endereco ? await gravarEndereco(tx, p.id, i.endereco) : false;
  const campos = [...CAMPOS.filter(k => p[k] !== c[k]), ...(mudouEndereco ? ['endereco'] : []), ...(r && (r.nome !== p.responsavel_nome || r.telefone !== p.responsavel_telefone) ? ['responsavel'] : [])];
  if (campos.length) await eventoApp(tx, { tipo: 'DADOS_ATUALIZADOS', origem: 'POSSE_DO_LINK', empresaId: l.empresa_id, prestadorId: l.prestador_id, pessoaId: p.id, linkId: l.id, dados: { campos, volta: true } });
  return p.id;
}

/** ver | entrar | cadastrar. `sessao` só vem quando nasceu um cookie novo. */
export async function entrarNoApp(raw: unknown, token: string | null) {
  const i = entradaSchema.parse(raw);
  return withTransaction(async tx => {
    if (!(await appInstalado(tx))) return { resposta: INDISPONIVEL, sessao: null };
    const l = await linkDoSegredo(tx, i.segredo, i.acao !== 'ver');
    if (!l) return { resposta: INDISPONIVEL, sessao: null };
    const s = await lerSessaoApp(tx, token, { travar: i.acao !== 'ver' });
    const { situacao, pessoaId } = await situacaoDo(tx, l, s);
    // Link já aberto neste aparelho continua servindo de atalho, mesmo vencido ou gasto, enquanto o buffet valer: a sessão é que dá o acesso.
    if (situacao === 'JA_ENTROU' && l.utilizavel) return { resposta: { situacao }, sessao: null };
    if (!l.vale) return { resposta: INDISPONIVEL, sessao: null };
    if (i.acao === 'ver') {
      return { resposta: { situacao, buffet: l.buffet, nome: primeiroNome(l.nome), ...(situacao === 'CADASTRAR' ? { cadastro: { nome: l.nome, telefone: l.telefone ?? '', ...(await cadastroAppInstalado(tx) ? { comEndereco: true as const } : {}) } } : {}) }, sessao: null };
    }
    const esperada = i.acao === 'cadastrar' ? 'CADASTRAR' : i.como;
    if (situacao !== esperada) throw new FestaError('A situação deste link mudou. Abra o link de novo.', 409);
    const pessoa = i.acao === 'cadastrar' ? await criarPessoa(tx, i, l) : pessoaId!;
    const sessao = await ativar(tx, l, pessoa, situacao !== 'ENTRAR', s);
    return { resposta: { situacao: 'PRONTO' as const, buffet: l.buffet }, sessao };
  });
}

/** Sair deste aparelho, ou só dos outros ao alcance dele: aparelho que abre outro buffet não cai por aqui. Sair sem sessão válida também responde ok (o cookie é apagado). */
export async function sairDoApp(raw: unknown, token: string | null) {
  const { outros } = sairSchema.parse(raw);
  return withTransaction(async tx => {
    if (!(await appInstalado(tx))) return { encerradas: 0 };
    const s = outros ? await exigirSessaoApp(tx, token) : await lerSessaoApp(tx, token);
    if (!s) return { encerradas: 0 };
    const fechadas = (await tx.query<{ id: string }>(`UPDATE equipe_app_sessoes x SET encerrada_em=clock_timestamp(),motivo_fim='SAIU'
      WHERE x.pessoa_id=$1::uuid AND x.encerrada_em IS NULL AND (x.id=$2::uuid)<>$3::boolean AND (x.id=$2::uuid OR (x.expira_em>clock_timestamp() AND ${AO_ALCANCE})) RETURNING x.id`, [s.pessoaId, s.id, outros])).rows;
    for (const f of fechadas) await eventoApp(tx, { tipo: 'SESSAO_ENCERRADA', origem: 'SESSAO_APP', pessoaId: s.pessoaId, sessaoId: f.id, dados: { motivo: 'SAIU' } });
    return { encerradas: fechadas.length };
  });
}

/** Aceite dos termos novos por quem já tinha conta: é ele que libera celular e endereço para a Gestão. Só com a conta inteira aberta. */
async function aceitarTermosNovos(i: { termosVersao: string; privacidadeVersao: string }, token: string | null) {
  return withTransaction(async tx => {
    const s = await exigirSessaoApp(tx, token);
    exigir((await tx.query<{ inteira: boolean }>(`SELECT ${CONTA_INTEIRA} AS inteira`, [s.pessoaId, s.id])).rows[0].inteira, MSG_PARCIAL, 403);
    const privacidade = versaoVigente('PRIVACIDADE').versao;
    exigir(i.termosVersao === TERMOS_APP_VERSAO && i.privacidadeVersao === privacidade, 'Os termos foram atualizados. Recarregue a página e leia de novo.');
    const mudou = (await tx.query(`UPDATE equipe_pessoas SET termos_versao=$2,privacidade_versao=$3,aceite_em=agora.t,atualizado_em=agora.t FROM (SELECT clock_timestamp() AS t) agora
      WHERE id=$1::uuid AND (termos_versao,privacidade_versao)<>($2,$3)`, [s.pessoaId, TERMOS_APP_VERSAO, privacidade])).rowCount ?? 0;
    if (mudou) await eventoApp(tx, { tipo: 'DADOS_ATUALIZADOS', origem: 'SESSAO_APP', pessoaId: s.pessoaId, sessaoId: s.id, dados: { campos: ['termos'] } });
    return { alterados: mudou };
  });
}

/** Corrige nome, e-mail e telefone, só com a conta inteira aberta neste aparelho: o link de um buffet não muda o que o outro usa. CPF e nascimento não mudam por aqui. O histórico guarda só quais campos mudaram. */
export async function atualizarDadosDoApp(raw: unknown, token: string | null) {
  const i = dadosSchema.parse(raw);
  if ('aceite' in i) return aceitarTermosNovos(i, token);
  const c = contato(i);
  return withTransaction(async tx => {
    const s = await exigirSessaoApp(tx, token);
    const antes = (await tx.query<Contato & { termos_versao: string; inteira: boolean }>(`SELECT nome,email,telefone,termos_versao,${CONTA_INTEIRA} AS inteira FROM equipe_pessoas WHERE id=$1::uuid`, [s.pessoaId, s.id])).rows[0];
    exigir(antes.inteira, MSG_PARCIAL, 403);
    exigir(!i.endereco || TERMOS_COM_CONTATO.includes(antes.termos_versao), 'Antes de informar o endereço, leia e aceite os termos novos.');
    const campos: string[] = CAMPOS.filter(k => antes[k] !== c[k]);
    if (i.endereco && await cadastroAppInstalado(tx) && await gravarEndereco(tx, s.pessoaId, conferirEndereco(i.endereco))) campos.push('endereco');
    if (campos.length) {
      await tx.query('UPDATE equipe_pessoas SET nome=$2,email=$3,telefone=$4,atualizado_em=clock_timestamp() WHERE id=$1::uuid', [s.pessoaId, c.nome, c.email, c.telefone]);
      await eventoApp(tx, { tipo: 'DADOS_ATUALIZADOS', origem: 'SESSAO_APP', pessoaId: s.pessoaId, sessaoId: s.id, dados: { campos } });
    }
    return { alterados: campos.length };
  });
}
