import { withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { exigir } from '../festas/domain';
import { localSaoPaulo, mudancas, refDoSnapshot } from '../equipe/domain';
import { COLUNAS_VAGA, nomeDe, nomesDasUnidades, refDaVaga, schemaInstalado, type VagaLinha } from '../equipe/service';
import { convitesInstalados } from '../equipe/convites';
import { hashTermos, termosDaVaga } from '../equipe/convites-dominio';
import { cadastroAppInstalado, lerEndereco } from './endereco';
import { exclusaoInstalada } from './exclusao';
import { historicoInstalado } from './historico';
import { idadeEm, MAIORIDADE } from './idade';
import { ABERTO_NA_SESSAO, AO_ALCANCE, CONTA_INTEIRA, exigirSessaoApp, VINCULOS_DA_SESSAO, type SessaoApp } from './sessao';
import { MSG_SESSAO, primeiroNome, TERMOS_APP_VERSAO, TERMOS_COM_CONTATO } from './textos';

/**
 * O que o aplicativo mostra (M02-F5a): convites abertos, convites na lista de espera (B2b-2), festas confirmadas, os próprios dados e os aparelhos com acesso. Só leitura
 * da equipe: nada é aceito, recusado nem marcado como aberto aqui. Toda linha sai pelos vínculos abertos NESTA sessão (sessao.ts), da
 * empresa ativa e do cadastro ativo. CPF e nascimento nunca voltam, nem mascarados: quem gera o link é o buffet, e ele poderia abri-lo.
 * O nome da festa e da família não aparece, como no convite pelo link. Contato, responsável e nome da conta só voltam com a conta inteira aberta neste
 * aparelho, e a lista de aparelhos só traz os que não abrem outro buffet (sessao.ts).
 * Convites e agenda saem inteiros, sem corte: são só os abertos e os futuros de uma pessoa, e um corte antes de descartar os que não
 * valem mais esconderia convite válido.
 */
type Turno = { inicio: string; fim: string };
export type FestaDoApp = Turno & {
  id: string; buffet: string; funcao: string; tarefas: string; local: { estabelecimento: string | null; salao: string | null };
  valorCentavos: number | null; compensacaoCentavos: number | null;
};
/** `cheia` (B2b-3): convite de chamada com as vagas iguais já preenchidas; aceitar leva à lista de espera. */
export type ConviteDoApp = FestaDoApp & { prazo: string; cheia?: true };
export type EscalaDoApp = FestaDoApp & { mudou: boolean };

type Linha = VagaLinha & { linha_id: string; empresa_id: string; buffet: string; valor: number | null; compensacao: number | null;
  festa_snapshot: unknown; festa_estabelecimento_id: string | null; festa_salao_id: string | null };
/**
 * Vaga aberta `v` de festa não removida, com contratação não cancelada, da mesma empresa do vínculo. Traz junto a festa vigente (horário
 * da versão atual e unidade do fechamento, como refDaFesta), para comparar com a vaga sem consulta por item.
 */
const FESTA_VALE = `JOIN festas f ON f.id=v.festa_id AND f.invalidada_em IS NULL
  JOIN contratos co ON co.id=f.contrato_id AND co.status<>'CANCELADO' JOIN fechamentos fe ON fe.id=co.fechamento_id AND fe.empresa_id=w.empresa_id
  JOIN contrato_fluxos cf ON cf.contrato_id=co.id JOIN contrato_versoes cv ON cv.id=cf.versao_vigente_id`;
const COMUNS = `${COLUNAS_VAGA},w.empresa_id,e.nome AS buffet,jsonb_build_object('evento',cv.snapshot->'evento') AS festa_snapshot,
  fe.estabelecimento_id AS festa_estabelecimento_id,fe.salao_id AS festa_salao_id`;

type Unidades = Map<string, Map<string, string>>;
/** Nomes de estabelecimento e salão, uma consulta por empresa. */
async function unidadesDe(tx: DbExecutor, linhas: Linha[]): Promise<Unidades> {
  const r: Unidades = new Map();
  for (const empresa of new Set(linhas.map(l => l.empresa_id))) r.set(empresa, await nomesDasUnidades(tx, empresa, [], linhas.filter(l => l.empresa_id === empresa)));
  return r;
}
function saida(l: Linha, unidades: Unidades): FestaDoApp {
  const u = unidades.get(l.empresa_id) ?? new Map<string, string>();
  return {
    id: l.linha_id, buffet: l.buffet, funcao: l.funcao, tarefas: l.tarefas ?? '', inicio: localSaoPaulo(new Date(l.inicio)), fim: localSaoPaulo(new Date(l.fim)),
    local: { estabelecimento: nomeDe(u, l.ref_estabelecimento_id), salao: nomeDe(u, l.ref_salao_id) }, valorCentavos: l.valor, compensacaoCentavos: l.compensacao,
  };
}
function remarcada(l: Linha) {
  return mudancas(refDaVaga(l), { ...refDoSnapshot(l.festa_snapshot), estabelecimentoId: l.festa_estabelecimento_id, salaoId: l.festa_salao_id }).length > 0;
}

/**
 * ABERTA: convite para responder. O individual, com a vaga na mesma revisão e sem titular. O de chamada (B2b-3), como no link:
 * a âncora aberta com os mesmos termos e sem remarcação, mesmo já ocupada (aceitar leva à lista de espera); sai se a pessoa é ou
 * foi escalada, depois do convite, numa vaga da mesma função e do mesmo turno exato (o link encerra o convite para ela). `cheia` só
 * quando nenhuma vaga aberta da mesma função e do mesmo turno exato está sem titular: esse conjunto contém o grupo do link, então
 * `cheia` aqui nunca promete espera a quem ocuparia vaga (o contrário pode acontecer, por exemplo com vaga guardada para uma
 * reabertura; quem decide é o "ver" do convite, que o detalhe mostra).
 * ESPERA (B2b-2): aceitou com as vagas iguais já
 * preenchidas (só convite de chamada, 175); a vaga do convite (a âncora) continua aberta e na fila vale o prazo do convite, como no
 * link. Sai quem já foi escalado numa vaga da mesma função da festa depois do convite (o link da chamada encerra para ela).
 * Uma instrução só para os dois estados (r1 do Astra, P2): o aceite que manda o convite para a espera entre duas leituras não o
 * devolve nas duas listas. Abertos pelo prazo; a fila na ordem do aceite. A lista é o que mostrar; quem decide é a resposta do
 * convite, ao abrir.
 */
async function convites(tx: DbExecutor, s: SessaoApp): Promise<{ abertos: ConviteDoApp[]; espera: ConviteDoApp[] }> {
  // Convite de chamada sem depender da 175 no texto da consulta: antes dela a coluna não existe e todo convite é individual.
  const CHAMADA = `to_jsonb(o)->>'chamada_id' IS NOT NULL`;
  // Vagas `g` abertas da mesma função da festa da vaga `v`; com `turno`, só as do mesmo turno exato.
  const IGUAIS = (turno: boolean) => `festa_vagas g WHERE g.empresa_id=v.empresa_id AND g.festa_id=v.festa_id AND g.funcao=v.funcao
    ${turno ? 'AND g.encerrada_em IS NULL AND g.inicio=v.inicio AND g.fim=v.fim' : ''}`;
  // A pessoa do convite é titular ou foi escalada depois do convite numa dessas vagas.
  const ESCALADA = (turno: boolean) => `EXISTS(SELECT 1 FROM ${IGUAIS(turno)} AND EXISTS(SELECT 1 FROM festa_designacoes d WHERE d.empresa_id=g.empresa_id
    AND d.vaga_id=g.id AND d.prestador_id=o.prestador_id AND (d.fim_vigencia IS NULL OR d.inicio_vigencia>=o.criado_em)))`;
  const SEM_TITULAR = (vaga: string) => `NOT EXISTS(SELECT 1 FROM festa_designacoes d WHERE d.empresa_id=${vaga}.empresa_id AND d.vaga_id=${vaga}.id AND d.fim_vigencia IS NULL)`;
  const linhas = (await tx.query<Linha & { prazo: Date; termos_hash: string; estado: 'ABERTA' | 'ESPERA'; encerrada_em: Date | null; cheia: boolean }>(`SELECT ${COMUNS},o.id AS linha_id,
      o.valor_centavos::int AS valor,o.compensacao_centavos::int AS compensacao,o.prazo,o.termos_hash,o.estado,o.encerrada_em,
      (o.estado='ABERTA' AND ${CHAMADA} AND NOT EXISTS(SELECT 1 FROM ${IGUAIS(true)} AND ${SEM_TITULAR('g')})) AS cheia
    FROM ${VINCULOS_DA_SESSAO}
    JOIN festa_vaga_ofertas o ON o.empresa_id=w.empresa_id AND o.prestador_id=w.prestador_id AND o.estado IN ('ABERTA','ESPERA') AND o.prazo>clock_timestamp()
    JOIN festa_vagas v ON v.empresa_id=o.empresa_id AND v.id=o.vaga_id AND v.encerrada_em IS NULL ${FESTA_VALE}
    WHERE ${ABERTO_NA_SESSAO} AND (
      (o.estado='ABERTA' AND NOT ${CHAMADA} AND v.revisao=o.vaga_revisao AND ${SEM_TITULAR('v')})
      OR (o.estado='ABERTA' AND ${CHAMADA} AND NOT ${ESCALADA(true)})
      OR (o.estado='ESPERA' AND NOT ${ESCALADA(false)}))
    ORDER BY CASE WHEN o.estado='ABERTA' THEN o.prazo ELSE o.encerrada_em END,o.id`, [s.pessoaId, s.id])).rows;
  // Mesmas conferências do convite pelo link: remarcada ou com termos diferentes, o convite já não vale e não aparece.
  const valem = linhas.filter(l => !remarcada(l) && hashTermos(termosDaVaga(l, l.valor, l.compensacao)) === l.termos_hash);
  const unidades = await unidadesDe(tx, valem);
  const lista = (estado: 'ABERTA' | 'ESPERA'): ConviteDoApp[] => valem.filter(l => l.estado === estado)
    .map(l => ({ ...saida(l, unidades), prazo: localSaoPaulo(new Date(l.prazo)), ...(l.cheia ? { cheia: true as const } : {}) }));
  return { abertos: lista('ABERTA'), espera: lista('ESPERA') };
}

async function agenda(tx: DbExecutor, s: SessaoApp, comConvites: boolean): Promise<EscalaDoApp[]> {
  const linhas = (await tx.query<Linha>(`SELECT ${COMUNS},d.id AS linha_id,CASE WHEN d.valor_a_confirmar THEN NULL ELSE d.valor_centavos::int END AS valor,
      ${comConvites ? '(SELECT a.compensacao_centavos::int FROM festa_vaga_aceites a WHERE a.empresa_id=d.empresa_id AND a.designacao_id=d.id)' : 'NULL::int'} AS compensacao
    FROM ${VINCULOS_DA_SESSAO}
    JOIN festa_designacoes d ON d.empresa_id=w.empresa_id AND d.prestador_id=w.prestador_id AND d.fim_vigencia IS NULL
    JOIN festa_vagas v ON v.empresa_id=d.empresa_id AND v.id=d.vaga_id AND v.encerrada_em IS NULL AND v.fim>clock_timestamp() ${FESTA_VALE}
    WHERE ${ABERTO_NA_SESSAO} ORDER BY v.inicio,d.id`, [s.pessoaId, s.id])).rows;
  const unidades = await unidadesDe(tx, linhas);
  return linhas.map(l => ({ ...saida(l, unidades), mudou: remarcada(l) }));
}

export async function consultarApp(token: string | null) {
  return withTransaction(async tx => {
    const s = await exigirSessaoApp(tx, token, { renovar: true });
    const p = (await tx.query<{ nome: string; email: string | null; telefone: string | null; nascimento: string; responsavel_nome: string | null; termos_versao: string; inteira: boolean; hoje: string }>(
      `SELECT q.nome,CASE WHEN c.inteira THEN q.email END AS email,CASE WHEN c.inteira THEN q.telefone END AS telefone,to_char(q.nascimento,'YYYY-MM-DD') AS nascimento,
        CASE WHEN c.inteira THEN q.responsavel_nome END AS responsavel_nome,q.termos_versao,c.inteira,to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS hoje
       FROM equipe_pessoas q CROSS JOIN (SELECT ${CONTA_INTEIRA} AS inteira) c WHERE q.id=$1::uuid`, [s.pessoaId, s.id])).rows[0];
    const buffets = (await tx.query<{ nome: string; funcoes: string[]; cadastro: string }>(`SELECT e.nome,p.funcoes,p.nome AS cadastro FROM ${VINCULOS_DA_SESSAO} WHERE ${ABERTO_NA_SESSAO} ORDER BY e.nome,w.id`,
      [s.pessoaId, s.id])).rows;
    const aparelhos = (await tx.query<{ desde: Date; este: boolean }>(`SELECT x.criada_em AS desde,x.id=$2::uuid AS este FROM equipe_app_sessoes x
      WHERE x.pessoa_id=$1::uuid AND x.encerrada_em IS NULL AND x.expira_em>clock_timestamp() AND (x.id=$2::uuid OR ${AO_ALCANCE}) ORDER BY este DESC,x.criada_em DESC LIMIT 20`, [s.pessoaId, s.id])).rows;
    const comEquipe = await schemaInstalado(tx), comConvites = comEquipe && await convitesInstalados(tx);
    // Empresa e cadastro não ficam presos: se o último deixou de valer desde a conferência da sessão, a resposta é a mesma.
    exigir(buffets[0], MSG_SESSAO, 401);
    // Com só parte dos buffets, o nome é o do cadastro que este aparelho já abre, nunca o da conta.
    const nome = p.inteira ? p.nome : buffets[0].cadastro;
    const idade = idadeEm(p.nascimento, p.hoje), menorDeIdade = idade !== null && idade < MAIORIDADE;
    const ofertas = comConvites ? await convites(tx, s) : { abertos: [], espera: [] };
    const comEndereco = await cadastroAppInstalado(tx), endereco = comEndereco && p.inteira ? await lerEndereco(tx, s.pessoaId) : null;
    return {
      renovadaAte: s.renovadaAte,
      dados: {
        hoje: p.hoje, primeiroNome: primeiroNome(nome),
        pessoa: { nome, email: p.email, telefone: p.telefone, menorDeIdade, responsavel: menorDeIdade ? p.responsavel_nome : null, parcial: !p.inteira, ...(await exclusaoInstalada(tx) ? { podeExcluir: p.inteira } : {}), ...(comEndereco ? { comEndereco: true as const, endereco, contatoAutorizado: TERMOS_COM_CONTATO.includes(p.termos_versao) } : {}), ...(p.termos_versao === TERMOS_APP_VERSAO ? {} : { aceiteNovo: true as const }) },
        buffets: buffets.map(b => ({ nome: b.nome, funcoes: b.funcoes })), aparelhos: aparelhos.map(a => ({ desde: localSaoPaulo(new Date(a.desde)), este: a.este })),
        comHistorico: comEquipe && await historicoInstalado(tx),
        convites: ofertas.abertos, espera: ofertas.espera, agenda: comEquipe ? await agenda(tx, s, comConvites) : [],
      },
    };
  });
}
export type DadosDoApp = Awaited<ReturnType<typeof consultarApp>>['dados'];
