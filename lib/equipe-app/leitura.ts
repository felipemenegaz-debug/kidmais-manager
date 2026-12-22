import { withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { contrato as contratoDaFesta } from '../festas/repository';
import { localSaoPaulo, mudancas } from '../equipe/domain';
import { COLUNAS_VAGA, nomeDe, nomesDasUnidades, refDaFesta, refDaVaga, schemaInstalado, type VagaLinha } from '../equipe/service';
import { convitesInstalados } from '../equipe/convites';
import { hashTermos, termosDaVaga } from '../equipe/convites-dominio';
import { idadeEm, MAIORIDADE } from './idade';
import { ABERTO_NA_SESSAO, AO_ALCANCE, CONTA_INTEIRA, exigirSessaoApp, VINCULOS_DA_SESSAO, type SessaoApp } from './sessao';
import { primeiroNome } from './textos';

/**
 * O que o aplicativo mostra (M02-F5a): convites abertos, festas confirmadas, os próprios dados e os aparelhos com acesso. Só leitura
 * da equipe: nada é aceito, recusado nem marcado como aberto aqui. Toda linha sai pelos vínculos abertos NESTA sessão (sessao.ts), da
 * empresa ativa e do cadastro ativo. CPF e nascimento nunca voltam, nem mascarados: quem gera o link é o buffet, e ele poderia abri-lo.
 * O nome da festa e da família não aparece, como no convite pelo link. Contato e responsável só voltam com a conta inteira aberta neste
 * aparelho, e a lista de aparelhos só traz os que não abrem outro buffet (sessao.ts).
 * Convites e agenda saem inteiros, sem corte: são só os abertos e os futuros de uma pessoa, e um corte antes de descartar os que não
 * valem mais esconderia convite válido.
 */
type Turno = { inicio: string; fim: string };
export type FestaDoApp = Turno & {
  id: string; buffet: string; funcao: string; tarefas: string; local: { estabelecimento: string | null; salao: string | null };
  valorCentavos: number | null; compensacaoCentavos: number | null;
};
export type ConviteDoApp = FestaDoApp & { prazo: string };
export type EscalaDoApp = FestaDoApp & { mudou: boolean };

type Linha = VagaLinha & { linha_id: string; empresa_id: string; buffet: string; contrato_id: string; valor: number | null; compensacao: number | null };
/** Vaga aberta `v` de festa não removida, com contratação não cancelada, da mesma empresa do vínculo. */
const FESTA_VALE = `JOIN festas f ON f.id=v.festa_id AND f.invalidada_em IS NULL
  JOIN contratos co ON co.id=f.contrato_id AND co.status<>'CANCELADO' JOIN fechamentos fe ON fe.id=co.fechamento_id AND fe.empresa_id=w.empresa_id`;
const COMUNS = `${COLUNAS_VAGA},w.empresa_id,e.nome AS buffet,f.contrato_id`;

async function saida(tx: DbExecutor, l: Linha): Promise<FestaDoApp> {
  const u = await nomesDasUnidades(tx, l.empresa_id, [l.ref_estabelecimento_id, l.ref_salao_id]);
  return {
    id: l.linha_id, buffet: l.buffet, funcao: l.funcao, tarefas: l.tarefas ?? '', inicio: localSaoPaulo(new Date(l.inicio)), fim: localSaoPaulo(new Date(l.fim)),
    local: { estabelecimento: nomeDe(u, l.ref_estabelecimento_id), salao: nomeDe(u, l.ref_salao_id) }, valorCentavos: l.valor, compensacaoCentavos: l.compensacao,
  };
}
async function remarcada(tx: DbExecutor, l: Linha) { return mudancas(refDaVaga(l), await refDaFesta(tx, await contratoDaFesta(tx, l.contrato_id))).length > 0; }

async function convites(tx: DbExecutor, s: SessaoApp): Promise<ConviteDoApp[]> {
  const linhas = (await tx.query<Linha & { prazo: Date; termos_hash: string }>(`SELECT ${COMUNS},o.id AS linha_id,o.valor_centavos::int AS valor,o.compensacao_centavos::int AS compensacao,o.prazo,o.termos_hash
    FROM ${VINCULOS_DA_SESSAO}
    JOIN festa_vaga_ofertas o ON o.empresa_id=w.empresa_id AND o.prestador_id=w.prestador_id AND o.estado='ABERTA' AND o.prazo>clock_timestamp()
    JOIN festa_vagas v ON v.empresa_id=o.empresa_id AND v.id=o.vaga_id AND v.encerrada_em IS NULL AND v.revisao=o.vaga_revisao ${FESTA_VALE}
    WHERE ${ABERTO_NA_SESSAO} AND NOT EXISTS(SELECT 1 FROM festa_designacoes d WHERE d.empresa_id=v.empresa_id AND d.vaga_id=v.id AND d.fim_vigencia IS NULL)
    ORDER BY o.prazo,o.id`, [s.pessoaId, s.id])).rows;
  const r: ConviteDoApp[] = [];
  for (const l of linhas) {
    // Mesmas conferências do convite pelo link: remarcada ou com termos diferentes, o convite já não vale e não aparece.
    if (await remarcada(tx, l) || hashTermos(termosDaVaga(l, l.valor, l.compensacao)) !== l.termos_hash) continue;
    r.push({ ...await saida(tx, l), prazo: localSaoPaulo(new Date(l.prazo)) });
  }
  return r;
}

async function agenda(tx: DbExecutor, s: SessaoApp, comConvites: boolean): Promise<EscalaDoApp[]> {
  const linhas = (await tx.query<Linha>(`SELECT ${COMUNS},d.id AS linha_id,CASE WHEN d.valor_a_confirmar THEN NULL ELSE d.valor_centavos::int END AS valor,
      ${comConvites ? '(SELECT a.compensacao_centavos::int FROM festa_vaga_aceites a WHERE a.empresa_id=d.empresa_id AND a.designacao_id=d.id)' : 'NULL::int'} AS compensacao
    FROM ${VINCULOS_DA_SESSAO}
    JOIN festa_designacoes d ON d.empresa_id=w.empresa_id AND d.prestador_id=w.prestador_id AND d.fim_vigencia IS NULL
    JOIN festa_vagas v ON v.empresa_id=d.empresa_id AND v.id=d.vaga_id AND v.encerrada_em IS NULL AND v.fim>clock_timestamp() ${FESTA_VALE}
    WHERE ${ABERTO_NA_SESSAO} ORDER BY v.inicio,d.id`, [s.pessoaId, s.id])).rows;
  const r: EscalaDoApp[] = [];
  for (const l of linhas) r.push({ ...await saida(tx, l), mudou: await remarcada(tx, l) });
  return r;
}

export async function consultarApp(token: string | null) {
  return withTransaction(async tx => {
    const s = await exigirSessaoApp(tx, token, { renovar: true });
    const p = (await tx.query<{ nome: string; email: string | null; telefone: string | null; nascimento: string; responsavel_nome: string | null; inteira: boolean; hoje: string }>(
      `SELECT q.nome,CASE WHEN c.inteira THEN q.email END AS email,CASE WHEN c.inteira THEN q.telefone END AS telefone,to_char(q.nascimento,'YYYY-MM-DD') AS nascimento,
        CASE WHEN c.inteira THEN q.responsavel_nome END AS responsavel_nome,c.inteira,to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS hoje
       FROM equipe_pessoas q CROSS JOIN (SELECT ${CONTA_INTEIRA} AS inteira) c WHERE q.id=$1::uuid`, [s.pessoaId, s.id])).rows[0];
    const buffets = (await tx.query<{ nome: string; funcoes: string[] }>(`SELECT e.nome,p.funcoes FROM ${VINCULOS_DA_SESSAO} WHERE ${ABERTO_NA_SESSAO} ORDER BY e.nome,w.id`,
      [s.pessoaId, s.id])).rows;
    const aparelhos = (await tx.query<{ desde: Date; este: boolean }>(`SELECT x.criada_em AS desde,x.id=$2::uuid AS este FROM equipe_app_sessoes x
      WHERE x.pessoa_id=$1::uuid AND x.encerrada_em IS NULL AND x.expira_em>clock_timestamp() AND (x.id=$2::uuid OR ${AO_ALCANCE}) ORDER BY este DESC,x.criada_em DESC LIMIT 20`, [s.pessoaId, s.id])).rows;
    const comEquipe = await schemaInstalado(tx), comConvites = comEquipe && await convitesInstalados(tx);
    const idade = idadeEm(p.nascimento, p.hoje);
    return {
      renovadaAte: s.renovadaAte,
      dados: {
        hoje: p.hoje, primeiroNome: primeiroNome(p.nome),
        pessoa: { nome: p.nome, email: p.email, telefone: p.telefone, menorDeIdade: idade !== null && idade < MAIORIDADE, responsavel: p.responsavel_nome, parcial: !p.inteira },
        buffets, aparelhos: aparelhos.map(a => ({ desde: localSaoPaulo(new Date(a.desde)), este: a.este })),
        convites: comConvites ? await convites(tx, s) : [], agenda: comEquipe ? await agenda(tx, s, comConvites) : [],
      },
    };
  });
}
export type DadosDoApp = Awaited<ReturnType<typeof consultarApp>>['dados'];
