import { randomInt } from 'node:crypto';
import { withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { exigir } from '../festas/domain';
import { versaoVigente } from '../cadastro/documentos-legais';
import { revalidarTenant } from '../saas/provar-tenant';
import { abrir, autorizar, type Contexto } from '../equipe/service';
import { localSaoPaulo, veValores } from '../equipe/domain';
import { idadeEm, IDADE_MINIMA_CADASTRO, MAIORIDADE } from './idade';
import { cadastroAppInstalado } from './endereco';
import { criarCodigosAtivos } from './codigos-ativos';
import { LETRAS_CODIGO, semDdi } from './codigo';
import { donoPreso, emitirLink } from './painel';
import { cadastrosSchema, pedidoSchema } from './schema';
import { letras, MSG_MENOR_DE_16 } from './textos';

/**
 * Cadastro pelo aplicativo (M02-F5b): a pessoa usa o código do buffet, manda o pedido e a Gestão aprova ou recusa.
 * - O pedido não cria conta nem acesso. A entrada continua sendo o link pessoal da F5a, que nasce na aprovação.
 * - A resposta de "enviar" é a mesma para pedido novo e repetido: não diz se aquele telefone já é conhecido do buffet.
 * - Aprovar com telefone já cadastrado no buffet exige dizer qual cadastro usar: nada é juntado sozinho.
 * - Cadastro inativo só é usado com `reativar`: volta a ativo na mesma transação da aprovação, com o evento no histórico.
 * - Decidido o pedido, os dados pessoais saem dele (o cadastro do profissional passa a valer; recusado, não fica nada). Só o nascimento
 *   aprovado espera a pessoa entrar: quem foi aprovado com 17 anos não cria conta de adulto.
 * Travas: empresa/sessão (abrir) → profissional → pedido → link.
 */
const MSG_CODIGO = 'Não encontramos esse código. Confira com o buffet.';
const MAXIMO_PENDENTES = 200;
/** O mesmo que semDdi (codigo.ts), no banco. */
const TELEFONE_SEM_DDI = "regexp_replace(telefone,'^55([0-9]{10,11})$','\\1')";
const limpo = (v: string) => v.trim().replace(/\s+/g, ' ');

async function buffetDoCodigo(tx: DbExecutor, codigo: string, travar = false) {
  // Empresa antes do código, como em abrir e pausar: na ordem inversa, envio e pausa juntos se travariam.
  if (travar) await tx.query('SELECT 1 FROM empresas WHERE id=(SELECT empresa_id FROM equipe_cadastro_codigos WHERE codigo=$1) FOR SHARE', [codigo]);
  return (await tx.query<{ id: string; nome: string }>(`SELECT e.id,e.nome FROM equipe_cadastro_codigos c JOIN empresas e ON e.id=c.empresa_id AND e.status='ATIVA'
    WHERE c.codigo=$1 AND c.ativo${travar ? ' FOR UPDATE OF c' : ''}`, [codigo])).rows[0] ?? null;
}

const codigosAtivos = criarCodigosAtivos(limite => withTransaction(async tx => await cadastroAppInstalado(tx)
  ? (await tx.query<{ codigo: string; empresa_id: string }>("SELECT c.codigo,c.empresa_id FROM equipe_cadastro_codigos c JOIN empresas e ON e.id=c.empresa_id AND e.status='ATIVA' WHERE c.ativo ORDER BY c.codigo LIMIT $1", [limite])).rows : []));
/** De quem é a cota deste pedido, sem consultar o banco a cada tentativa. Null: código desconhecido até a próxima carga. */
export async function cotaDoPedido(raw: unknown) { return codigosAtivos.empresaDo(pedidoSchema.parse(raw).codigo); }

/** Empresa do código, para a rota cobrar o limite por buffet. Null: código que não vale, e a rota para ali. */
export async function empresaDoPedido(raw: unknown) {
  const i = pedidoSchema.parse(raw);
  return withTransaction(async tx => (await cadastroAppInstalado(tx) ? await buffetDoCodigo(tx, i.codigo) : null)?.id ?? null);
}

export function codigoVale(empresaId: string | null): asserts empresaId is string { exigir(empresaId, MSG_CODIGO, 404); }

export async function pedirCadastro(raw: unknown) {
  const i = pedidoSchema.parse(raw);
  return withTransaction(async tx => {
    const b = await cadastroAppInstalado(tx) ? await buffetDoCodigo(tx, i.codigo, i.acao === 'enviar') : null; // no envio, um por vez em cada buffet: o teto de pendentes vale
    exigir(b, MSG_CODIGO, 404);
    if (i.acao === 'ver') return { buffet: b.nome };
    const nome = limpo(i.nome), telefone = semDdi(i.telefone), funcoes = [...new Set(i.funcoes.map(limpo).filter(Boolean))];
    exigir(letras(nome) >= 5 && letras(nome) <= 120 && nome.includes(' '), 'Escreva seu nome completo.', 400);
    exigir(/^\d{10,11}$/.test(telefone), 'Confira o telefone, com DDD.', 400);
    exigir(funcoes.length >= 1 && funcoes.length <= 12 && funcoes.every(f => f.length <= 60), 'Conte o que você faz. Exemplo: monitor, garçom.', 400);
    exigir(Buffer.byteLength(funcoes.join(',')) <= 2000, 'A lista do que você faz ficou comprida. Escreva menos.', 400);
    const hoje = (await tx.query<{ hoje: string }>("SELECT to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS hoje")).rows[0].hoje;
    const idade = idadeEm(i.nascimento, hoje);
    exigir(idade !== null && i.nascimento >= '1900-01-01', 'Confira a data de nascimento.', 400);
    exigir(idade >= IDADE_MINIMA_CADASTRO, MSG_MENOR_DE_16, 400);
    const privacidade = versaoVigente('PRIVACIDADE').versao;
    exigir(i.ciente && i.privacidadeVersao === privacidade, 'Leia o aviso de privacidade antes de enviar.', 400);
    const n = (await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM equipe_cadastro_pedidos WHERE empresa_id=$1::uuid AND estado='PENDENTE'", [b.id])).rows[0].n;
    exigir(n < MAXIMO_PENDENTES, 'O buffet está com muitos pedidos agora. Tente de novo em alguns dias.', 429);
    await tx.query(`INSERT INTO equipe_cadastro_pedidos(empresa_id,nome,telefone,nascimento,funcoes,privacidade_versao) VALUES($1,$2,$3,$4::date,$5::text[],$6)
      ON CONFLICT (empresa_id,telefone) WHERE estado='PENDENTE' DO NOTHING`, [b.id, nome, telefone, i.nascimento, funcoes, privacidade]);
    return { buffet: b.nome, enviado: true };
  });
}

type Pedido = { id: string; nome: string; telefone: string; nascimento: string; hoje: string; funcoes: string[]; criado_em: Date };
async function situacao(tx: DbExecutor, empresaId: string) {
  const c = (await tx.query<{ codigo: string; ativo: boolean }>('SELECT codigo,ativo FROM equipe_cadastro_codigos WHERE empresa_id=$1::uuid', [empresaId])).rows[0];
  const pedidos = (await tx.query<Pedido>(`SELECT id,nome,telefone,to_char(nascimento,'YYYY-MM-DD') AS nascimento,to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS hoje,funcoes,criado_em
    FROM equipe_cadastro_pedidos WHERE empresa_id=$1::uuid AND estado='PENDENTE' ORDER BY criado_em,id LIMIT ${MAXIMO_PENDENTES}`, [empresaId])).rows;
  const iguais = pedidos.length ? (await tx.query<{ id: string; nome: string; telefone: string; ativo: boolean }>(`SELECT id,nome,telefone,ativo FROM prestadores
    WHERE empresa_id=$1::uuid AND tipo='PESSOA' AND ${TELEFONE_SEM_DDI}=ANY($2::text[]) ORDER BY ativo DESC,nome,id`, [empresaId, pedidos.map(p => p.telefone)])).rows : [];
  const usam = (await tx.query<{ id: string }>('SELECT prestador_id AS id FROM equipe_pessoa_vinculos WHERE empresa_id=$1::uuid AND encerrado_em IS NULL', [empresaId])).rows;
  return {
    disponivel: true as const, codigo: c?.ativo ? c.codigo : null, usamOAplicativo: usam.map(u => u.id),
    pedidos: pedidos.map(p => ({ id: p.id, nome: p.nome, telefone: p.telefone, funcoes: p.funcoes, enviadoEm: localSaoPaulo(new Date(p.criado_em)),
      menorDeIdade: (idadeEm(p.nascimento, p.hoje) ?? 0) < MAIORIDADE, cadastros: iguais.filter(x => semDdi(x.telefone) === p.telefone).map(x => ({ id: x.id, nome: x.nome, ativo: x.ativo })) })),
  };
}
export type CadastrosDoApp = Awaited<ReturnType<typeof situacao>>;

export async function consultarCadastros(ctx: Contexto) {
  return withTransaction(async tx => {
    const { tenant } = await abrir(tx, ctx, false);
    await autorizar(tx, tenant, 'FESTA_CONSULTAR');
    const r = veValores(tenant.papelAtual) && await cadastroAppInstalado(tx) ? await situacao(tx, tenant.empresaComprovada) : { disponivel: false as const };
    await revalidarTenant(tx, tenant);
    return r;
  });
}

async function abrirCodigo(tx: DbExecutor, empresaId: string, usuarioId: string) {
  // Reabrir mantém o código já divulgado. Colisão entre empresas é rara: tenta outro.
  const volta = await tx.query('UPDATE equipe_cadastro_codigos SET ativo=true,atualizado_por=$2::uuid,atualizado_em=clock_timestamp() WHERE empresa_id=$1::uuid RETURNING 1', [empresaId, usuarioId]);
  for (let n = 0; !volta.rowCount && n < 5; n += 1) {
    const codigo = Array.from({ length: 6 }, () => LETRAS_CODIGO[randomInt(LETRAS_CODIGO.length)]).join('');
    if ((await tx.query('INSERT INTO equipe_cadastro_codigos(empresa_id,codigo,atualizado_por) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1', [empresaId, codigo, usuarioId])).rowCount) return;
    if ((await tx.query('SELECT 1 FROM equipe_cadastro_codigos WHERE empresa_id=$1::uuid', [empresaId])).rowCount) return;
  }
  exigir(volta.rowCount, 'Não foi possível criar o código agora. Tente de novo.', 503);
}

export async function comandarCadastros(raw: unknown, ctx: Contexto) {
  const i = cadastrosSchema.parse(raw);
  const { empresaId, resposta } = await withTransaction(async tx => {
    const { s, tenant } = await abrir(tx, ctx, true);
    await autorizar(tx, tenant, 'FESTA_OPERAR');
    exigir(veValores(tenant.papelAtual), 'Somente a Gestão cuida dos pedidos de cadastro.', 403);
    exigir(await cadastroAppInstalado(tx), 'O cadastro pelo aplicativo ainda não está disponível.', 503);
    const empresaId = tenant.empresaComprovada, usuarioId = s.usuario_id;
    let aprovado: null | { prestadorId: string; nome: string; telefone: string; segredo: string; buffet: string } = null, jaUsa = false;
    if (i.acao === 'abrir') await abrirCodigo(tx, empresaId, usuarioId);
    else if (i.acao === 'pausar') await tx.query('UPDATE equipe_cadastro_codigos SET ativo=false,atualizado_por=$2::uuid,atualizado_em=clock_timestamp() WHERE empresa_id=$1::uuid', [empresaId, usuarioId]);
    else {
      let usado = i.acao === 'aprovar' && i.cadastroId ? (await tx.query<{ id: string; nome: string; telefone: string | null; ativo: boolean }>(
        "SELECT id,nome,telefone,ativo FROM prestadores WHERE id=$1::uuid AND empresa_id=$2::uuid AND tipo='PESSOA' FOR UPDATE", [i.cadastroId, empresaId])).rows[0] : null;
      const p = (await tx.query<Omit<Pedido, 'criado_em' | 'hoje'> & { estado: string }>(`SELECT id,nome,telefone,to_char(nascimento,'YYYY-MM-DD') AS nascimento,funcoes,estado
        FROM equipe_cadastro_pedidos WHERE id=$1::uuid AND empresa_id=$2::uuid FOR UPDATE`, [i.pedidoId, empresaId])).rows[0];
      exigir(p, 'Pedido não encontrado.', 404);
      exigir(p.estado === 'PENDENTE', 'Este pedido já foi respondido.');
      if (i.acao === 'aprovar') {
        if (i.cadastroId) {
          exigir(usado && semDdi(usado.telefone) === p.telefone, 'O cadastro escolhido mudou. Confira de novo.');
          exigir(usado.ativo || i.reativar, 'Este cadastro está inativo. Confira de novo e use Reativar e aprovar.');
          // Quem já usa o aplicativo: o link abre a conta dela, então o pedido só vale com o celular e o nascimento que a conta tem hoje.
          const dono = await donoPreso(tx, empresaId, usado.id);
          exigir(!dono || (semDdi(dono.telefone) === p.telefone && dono.nascimento === p.nascimento),
            'Este cadastro já usa o aplicativo com outros dados. Confirme com a pessoa e gere o link pela ficha dela. Depois recuse este pedido.');
          jaUsa = !!dono;
          if (!usado.ativo) {
            const r = (await tx.query<{ revisao: number }>('UPDATE prestadores SET ativo=true,revisao=revisao+1,atualizado_em=clock_timestamp() WHERE id=$1::uuid AND empresa_id=$2::uuid RETURNING revisao', [usado.id, empresaId])).rows[0];
            await tx.query(`INSERT INTO festa_equipe_eventos(empresa_id,prestador_id,tipo,usuario_id,dados) VALUES($1,$2,'PRESTADOR_ATUALIZADO',$3,$4::jsonb)`,
              [empresaId, usado.id, usuarioId, JSON.stringify({ antes: { ativo: false }, depois: { ativo: true }, origem: 'PEDIDO_DO_APLICATIVO', resultado: { prestadorId: usado.id, revisao: r.revisao } })]);
          }
        } else {
          const igual = (await tx.query("SELECT 1 FROM prestadores WHERE empresa_id=$1::uuid AND tipo='PESSOA' AND " + TELEFONE_SEM_DDI + "=$2 LIMIT 1", [empresaId, p.telefone])).rowCount;
          exigir(!igual || i.criarOutro, 'Já existe um cadastro com este telefone. Escolha qual usar.');
          usado = (await tx.query<{ id: string; nome: string; telefone: string; ativo: boolean }>(`INSERT INTO prestadores(empresa_id,tipo,nome,telefone,funcoes,ativo,criado_por)
            VALUES($1,'PESSOA',$2,$3,$4::text[],true,$5) RETURNING id,nome,telefone,ativo`, [empresaId, p.nome, p.telefone, p.funcoes, usuarioId])).rows[0];
          await tx.query(`INSERT INTO festa_equipe_eventos(empresa_id,prestador_id,tipo,usuario_id,dados) VALUES($1,$2,'PRESTADOR_CRIADO',$3,$4::jsonb)`,
            [empresaId, usado.id, usuarioId, JSON.stringify({ nome: p.nome, tipo: 'PESSOA', funcoes: p.funcoes, ativo: true, origem: 'PEDIDO_DO_APLICATIVO' })]);
        }
      }
      // O nascimento aprovado espera a pessoa entrar (conta.ts confere e apaga). Um pedido novo do mesmo cadastro substitui o anterior.
      if (usado) await tx.query('UPDATE equipe_cadastro_pedidos SET nascimento=NULL WHERE empresa_id=$1::uuid AND prestador_id=$2::uuid AND nascimento IS NOT NULL', [empresaId, usado.id]);
      await tx.query(`UPDATE equipe_cadastro_pedidos SET estado=$3,prestador_id=$4::uuid,decidido_em=clock_timestamp(),decidido_por=$5::uuid,nome=NULL,telefone=NULL,nascimento=CASE WHEN $6::boolean THEN nascimento END,funcoes=NULL
        WHERE id=$1::uuid AND empresa_id=$2::uuid`, [p.id, empresaId, i.acao === 'aprovar' ? 'APROVADO' : 'RECUSADO', usado?.id ?? null, usuarioId, !!usado && !jaUsa]);
      if (usado) {
        const segredo = await emitirLink(tx, { empresaId, prestadorId: usado.id, usuarioId });
        const buffet = (await tx.query<{ nome: string }>('SELECT nome FROM empresas WHERE id=$1::uuid', [empresaId])).rows[0].nome;
        aprovado = { prestadorId: usado.id, nome: usado.nome, telefone: p.telefone, segredo, buffet };
      }
    }
    const atual = await situacao(tx, empresaId);
    await revalidarTenant(tx, tenant);
    return { empresaId, resposta: { ...atual, ...(aprovado ? { aprovado } : {}) } };
  });
  // Depois do commit: a cota por buffet acompanha o abrir e o pausar sem esperar a próxima carga.
  if (i.acao === 'abrir' || i.acao === 'pausar') codigosAtivos.anotar(empresaId, resposta.codigo);
  return resposta;
}
