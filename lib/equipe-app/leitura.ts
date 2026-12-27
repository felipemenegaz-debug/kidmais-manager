import { withTransacaoLeitura, withTransaction } from '../db/postgres';
import type { DbExecutor } from '../db/contracts';
import { exigir } from '../festas/domain';
import { localSaoPaulo, mudancas, refDoSnapshot } from '../equipe/domain';
import { COLUNAS_VAGA, nomeDe, nomesDasUnidades, refDaVaga, schemaInstalado, type VagaLinha } from '../equipe/service';
import { convitesInstalados } from '../equipe/convites';
import { hashTermos, termosDaVaga } from '../equipe/convites-dominio';
import { grupoDaOferta, grupoNoInstante, vagaLivre } from '../equipe/convites-chamada';
import { vagasNoturnas } from '../equipe/menor-noturno';
import { cadastroAppInstalado, lerEndereco } from './endereco';
import { exclusaoInstalada } from './exclusao';
import { historicoInstalado } from './historico';
import { faixaEm, idadeEm, MAIORIDADE } from './idade';
import { ABERTO_NA_SESSAO, AO_ALCANCE, appInstalado, CONTA_INTEIRA, exigirSessaoApp, lerSessaoApp, VINCULOS_DA_SESSAO, type SessaoApp } from './sessao';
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
/**
 * `cheia` (B2b-3): convite de chamada com as vagas iguais já preenchidas; aceitar leva à lista de espera. `menorNoturno`: 16 ou
 * 17 anos num turno da noite, pela regra do detalhe do convite (a âncora ou a vaga livre que a pessoa ocuparia); não pode aceitar
 * nem entrar na espera, então nunca vem com `cheia` (r2 a r7 do Astra, P3).
 */
export type ConviteDoApp = FestaDoApp & { prazo: string; cheia?: true; menorNoturno?: true };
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
 * a âncora aberta com os mesmos termos e sem remarcação, mesmo já ocupada (aceitar leva à lista de espera), e a situação no grupo
 * da oferta pela regra do link (situacaoDasChamadas).
 * ESPERA (B2b-2): aceitou com as vagas iguais já
 * preenchidas (só convite de chamada, 175); a vaga do convite (a âncora) continua aberta e na fila vale o prazo do convite, como no
 * link. Sai quem já foi escalado numa vaga do grupo da oferta depois do convite, como no link (situacaoDasChamadas; r2 do Astra, P2).
 * Uma instrução só para os dois estados (r1 do Astra, P2): o aceite que manda o convite para a espera entre duas leituras não o
 * devolve nas duas listas. Abertos pelo prazo; a fila na ordem do aceite. A lista é o que mostrar; quem decide é a resposta do
 * convite, ao abrir.
 */
async function convites(tx: DbExecutor, s: SessaoApp, agora: string, nascimento: string | null): Promise<{ abertos: ConviteDoApp[]; espera: ConviteDoApp[] }> {
  // Convite de chamada sem depender da 175 no texto da consulta: antes dela a coluna não existe e todo convite é individual.
  const CHAMADA = `to_jsonb(o)->>'chamada_id' IS NOT NULL`;
  // Vagas `g` da mesma função da festa da vaga `v` em que a pessoa do convite é titular ou foi escalada depois do convite (a regra
  // de afastadaSql); o grupo da oferta é conferido depois, em situacaoDasChamadas.
  const DESIGNADAS = `ARRAY(SELECT d.vaga_id::text FROM festa_vagas g JOIN festa_designacoes d ON d.empresa_id=g.empresa_id AND d.vaga_id=g.id
    WHERE g.empresa_id=v.empresa_id AND g.festa_id=v.festa_id AND g.funcao=v.funcao AND d.prestador_id=o.prestador_id
    AND (d.fim_vigencia IS NULL OR d.inicio_vigencia>=o.criado_em))`;
  const SEM_TITULAR = (vaga: string) => `NOT EXISTS(SELECT 1 FROM festa_designacoes d WHERE d.empresa_id=${vaga}.empresa_id AND d.vaga_id=${vaga}.id AND d.fim_vigencia IS NULL)`;
  const linhas = (await tx.query<LinhaDeConvite>(`SELECT ${COMUNS},o.id AS linha_id,
      o.valor_centavos::int AS valor,o.compensacao_centavos::int AS compensacao,o.prazo,o.termos_hash,o.estado,o.encerrada_em,o.prestador_id::text AS prestador_id,
      (v.inicio AT TIME ZONE 'America/Sao_Paulo')::date::text AS data_turno,(${CHAMADA}) AS chamada,CASE WHEN ${CHAMADA} THEN ${DESIGNADAS} END AS designadas
    FROM ${VINCULOS_DA_SESSAO}
    JOIN festa_vaga_ofertas o ON o.empresa_id=w.empresa_id AND o.prestador_id=w.prestador_id AND o.estado IN ('ABERTA','ESPERA') AND o.prazo>$3::timestamptz
    JOIN festa_vagas v ON v.empresa_id=o.empresa_id AND v.id=o.vaga_id AND v.encerrada_em IS NULL ${FESTA_VALE}
    WHERE ${ABERTO_NA_SESSAO} AND (
      (o.estado='ABERTA' AND NOT ${CHAMADA} AND v.revisao=o.vaga_revisao AND ${SEM_TITULAR('v')})
      OR (o.estado='ABERTA' AND ${CHAMADA})
      OR (o.estado='ESPERA' AND ${CHAMADA}))
    ORDER BY CASE WHEN o.estado='ABERTA' THEN o.prazo ELSE o.encerrada_em END,o.id`, [s.pessoaId, s.id, agora])).rows;
  // Mesmas conferências do convite pelo link: remarcada ou com termos diferentes, o convite já não vale e não aparece.
  const termosValem = linhas.filter(l => !remarcada(l) && hashTermos(termosDaVaga(l, l.valor, l.compensacao)) === l.termos_hash);
  const situacao = await situacaoDasChamadas(tx, termosValem.filter(l => l.chamada), agora);
  const valem = termosValem.filter(l => situacao.get(l.linha_id)?.s !== 'encerrado');
  // Menor no turno da noite, pela regra do detalhe (menorNoTurnoNoturno): a vaga do convite ou, na chamada com vaga livre, a que a
  // pessoa ocuparia. Sem uma consulta por convite (r10 e r11 do Astra, P3): o turno da noite é decidido no banco, em lote, uma
  // consulta por empresa (vagasNoturnas); a idade é medida na data local em que o turno começa (data_turno, do banco) com o
  // nascimento da pessoa da sessão. Todo convite da lista é de um vínculo aberto desta pessoa (ABERTO_NA_SESSAO), e com vínculo
  // aberto faixaDeIdadeDoProfissional lê exatamente esse nascimento.
  const menores = new Set<string>();
  const candidatas = valem.filter(x => x.estado === 'ABERTA' && faixaEm(nascimento, x.data_turno) === 'MENOR_16_17').map(l => {
    const sit = situacao.get(l.linha_id), outra = sit?.s === 'livre' && sit.vaga && sit.vaga !== l.id ? [sit.vaga] : [];
    return { l, vagas: [l.id, ...outra] };
  });
  const porEmpresa = new Map<string, Set<string>>();
  for (const { l, vagas } of candidatas) {
    let ids = porEmpresa.get(l.empresa_id);
    if (!ids) porEmpresa.set(l.empresa_id, ids = new Set());
    for (const id of vagas) ids.add(id);
  }
  const daNoite = new Set<string>();
  for (const [empresaId, ids] of porEmpresa) for (const id of await vagasNoturnas(tx, empresaId, [...ids])) daNoite.add(empresaId + '|' + id);
  for (const { l, vagas } of candidatas) if (vagas.some(id => daNoite.has(l.empresa_id + '|' + id))) menores.add(l.linha_id);
  const unidades = await unidadesDe(tx, valem);
  const lista = (estado: 'ABERTA' | 'ESPERA'): ConviteDoApp[] => valem.filter(l => l.estado === estado)
    .map(l => ({ ...saida(l, unidades), prazo: localSaoPaulo(new Date(l.prazo)),
      ...(menores.has(l.linha_id) ? { menorNoturno: true as const } : situacao.get(l.linha_id)?.s === 'cheia' ? { cheia: true as const } : {}) }));
  return { abertos: lista('ABERTA'), espera: lista('ESPERA') };
}

type LinhaDeConvite = Linha & { data_turno: string; prazo: Date; termos_hash: string; estado: 'ABERTA' | 'ESPERA'; encerrada_em: Date | null; chamada: boolean; designadas: string[] | null; prestador_id: string };

/**
 * Convites de chamada, abertos ou na espera (B2b-3, r1 e r2 do Astra, P2): a regra do link (conferirVagasDaChamada), lida sem
 * trava. O grupo é o da oferta (grupoDaOferta: mesma função, mesmo turno exato, mesmos termos com tarefas, sem remarcação).
 * Escalada numa vaga do grupo (titular ou designada depois do convite): encerrado, sai da lista. `cheia` (só importa no aberto)
 * quando as livres do grupo, menos as guardadas para reaberturas de outras pessoas no grupo (livresParaAceite), acabam; titulares
 * e reaberturas vêm de uma instrução só com as vagas, no mesmo instantâneo (grupoNoInstante; r6 do Astra, P2). A pessoa que aparece como titular no grupo nesse instantâneo também
 * sai, mesmo que a escala tenha chegado depois da leitura da lista (r3 do Astra, P2): nunca vira um aviso de espera falso. A âncora
 * fora do grupo nesse instantâneo (encerrada ou remarcada depois da leitura da lista) também sai: o link já encerra o convite (r4 e
 * r5 do Astra, P2). Uma consulta por festa e função com convite de chamada. A lista
 * só mostra; quem decide é a resposta do convite, com as vagas travadas.
 */
type Situacao = { s: 'encerrado' | 'cheia' } | { s: 'livre'; vaga: string | null };
async function situacaoDasChamadas(tx: DbExecutor, linhas: LinhaDeConvite[], agora: string): Promise<Map<string, Situacao>> {
  const r = new Map<string, Situacao>();
  const grupos = new Map<string, LinhaDeConvite[]>();
  for (const l of linhas) { const k = `${l.empresa_id}|${l.festa_id}|${l.funcao}`; grupos.set(k, [...(grupos.get(k) ?? []), l]); }
  for (const doGrupo of grupos.values()) {
    const [p] = doGrupo;
    const ref = { ...refDoSnapshot(p.festa_snapshot), estabelecimentoId: p.festa_estabelecimento_id, salaoId: p.festa_salao_id };
    const { vagas, titulares, reabertas } = await grupoNoInstante(tx, p.empresa_id, p.festa_id, p.funcao, ref, agora);
    for (const l of doGrupo) {
      const grupo = grupoDaOferta(vagas, ref, { vaga_id: l.id, termos_hash: l.termos_hash, valor_centavos: l.valor, compensacao_centavos: l.compensacao });
      const ids = new Set(grupo.map(v => v.id));
      if (!ids.has(l.id) || (l.designadas ?? []).some(id => ids.has(id)) || grupo.some(v => titulares.get(v.id) === l.prestador_id)) { r.set(l.linha_id, { s: 'encerrado' }); continue; }
      const guardadas = reabertas.filter(x => x.id !== l.linha_id && ids.has(x.vaga_id)).length;
      r.set(l.linha_id, grupo.filter(v => !titulares.has(v.id)).length - guardadas > 0 ? { s: 'livre', vaga: vagaLivre(grupo, titulares, l.id)?.id ?? null } : { s: 'cheia' });
    }
  }
  return r;
}

async function agenda(tx: DbExecutor, s: SessaoApp, comConvites: boolean, agora: string): Promise<EscalaDoApp[]> {
  const linhas = (await tx.query<Linha>(`SELECT ${COMUNS},d.id AS linha_id,CASE WHEN d.valor_a_confirmar THEN NULL ELSE d.valor_centavos::int END AS valor,
      ${comConvites ? '(SELECT a.compensacao_centavos::int FROM festa_vaga_aceites a WHERE a.empresa_id=d.empresa_id AND a.designacao_id=d.id)' : 'NULL::int'} AS compensacao
    FROM ${VINCULOS_DA_SESSAO}
    JOIN festa_designacoes d ON d.empresa_id=w.empresa_id AND d.prestador_id=w.prestador_id AND d.fim_vigencia IS NULL
    JOIN festa_vagas v ON v.empresa_id=d.empresa_id AND v.id=d.vaga_id AND v.encerrada_em IS NULL AND v.fim>$3::timestamptz ${FESTA_VALE}
    WHERE ${ABERTO_NA_SESSAO} ORDER BY v.inicio,d.id`, [s.pessoaId, s.id, agora])).rows;
  const unidades = await unidadesDe(tx, linhas);
  return linhas.map(l => ({ ...saida(l, unidades), mudou: remarcada(l) }));
}

/**
 * Duas transações (B2b-3, r3 a r8 do Astra): a primeira só confere e renova a sessão, com trava (é a única gravação). A segunda,
 * só de leitura (REPEATABLE READ READ ONLY), relê a sessão sem trava e lê tudo o que a tela mostra (pessoa, buffets, aparelhos,
 * agenda, convites e espera) no mesmo instante, com o mesmo relógio: `agora`, o clock_timestamp() lido na primeira instrução,
 * a que fixa o instantâneo (r9 do Astra, P2; transaction_timestamp() é o do BEGIN, antes do instantâneo). Nenhuma combinação de leituras de
 * instantes diferentes vira um aviso de espera que não existiu, uma festa sumida ou um convite de quem já perdeu o acesso. Sessão
 * encerrada ou vencida entre as duas: 401.
 */
export async function consultarApp(token: string | null) {
  const { renovadaAte, id } = await withTransaction(tx => exigirSessaoApp(tx, token, { renovar: true }));
  return withTransacaoLeitura(async tx => {
    // Primeira instrução: fixa o instantâneo e o relógio de todos os prazos desta leitura, com microssegundos.
    const { agora } = (await tx.query<{ agora: string }>('SELECT clock_timestamp()::text AS agora')).rows[0];
    const lida = await appInstalado(tx) ? await lerSessaoApp(tx, token, { comBuffet: true }) : null;
    const s = lida?.id === id ? lida : null;
    exigir(s, MSG_SESSAO, 401);
    const p = (await tx.query<{ nome: string; email: string | null; telefone: string | null; nascimento: string | null; responsavel_nome: string | null; termos_versao: string; inteira: boolean; hoje: string }>(
      `SELECT q.nome,CASE WHEN c.inteira THEN q.email END AS email,CASE WHEN c.inteira THEN q.telefone END AS telefone,to_char(q.nascimento,'YYYY-MM-DD') AS nascimento,
        CASE WHEN c.inteira THEN q.responsavel_nome END AS responsavel_nome,q.termos_versao,c.inteira,to_char($3::timestamptz AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS hoje
       FROM equipe_pessoas q CROSS JOIN (SELECT ${CONTA_INTEIRA} AS inteira) c WHERE q.id=$1::uuid`, [s.pessoaId, s.id, agora])).rows[0];
    const buffets = (await tx.query<{ nome: string; funcoes: string[]; cadastro: string }>(`SELECT e.nome,p.funcoes,p.nome AS cadastro FROM ${VINCULOS_DA_SESSAO} WHERE ${ABERTO_NA_SESSAO} ORDER BY e.nome,w.id`,
      [s.pessoaId, s.id])).rows;
    const aparelhos = (await tx.query<{ desde: Date; este: boolean }>(`SELECT x.criada_em AS desde,x.id=$2::uuid AS este FROM equipe_app_sessoes x
      WHERE x.pessoa_id=$1::uuid AND x.encerrada_em IS NULL AND x.expira_em>$3::timestamptz AND (x.id=$2::uuid OR ${AO_ALCANCE}) ORDER BY este DESC,x.criada_em DESC LIMIT 20`, [s.pessoaId, s.id, agora])).rows;
    const comEquipe = await schemaInstalado(tx), comConvites = comEquipe && await convitesInstalados(tx);
    // Empresa e cadastro não ficam presos: se o último deixou de valer desde a conferência da sessão, a resposta é a mesma.
    exigir(buffets[0], MSG_SESSAO, 401);
    // Com só parte dos buffets, o nome é o do cadastro que este aparelho já abre, nunca o da conta.
    const nome = p.inteira ? p.nome : buffets[0].cadastro;
    const idade = idadeEm(p.nascimento, p.hoje), menorDeIdade = idade !== null && idade < MAIORIDADE;
    const comEndereco = await cadastroAppInstalado(tx), endereco = comEndereco && p.inteira ? await lerEndereco(tx, s.pessoaId) : null;
    const ofertas = comConvites ? await convites(tx, s, agora, p.nascimento) : { abertos: [], espera: [] };
    return {
      renovadaAte,
      dados: {
        hoje: p.hoje, primeiroNome: primeiroNome(nome),
        pessoa: { nome, email: p.email, telefone: p.telefone, menorDeIdade, responsavel: menorDeIdade ? p.responsavel_nome : null, parcial: !p.inteira, ...(await exclusaoInstalada(tx) ? { podeExcluir: p.inteira } : {}), ...(comEndereco ? { comEndereco: true as const, endereco, contatoAutorizado: TERMOS_COM_CONTATO.includes(p.termos_versao) } : {}), ...(p.termos_versao === TERMOS_APP_VERSAO ? {} : { aceiteNovo: true as const }) },
        buffets: buffets.map(b => ({ nome: b.nome, funcoes: b.funcoes })), aparelhos: aparelhos.map(a => ({ desde: localSaoPaulo(new Date(a.desde)), este: a.este })),
        comHistorico: comEquipe && await historicoInstalado(tx),
        convites: ofertas.abertos, espera: ofertas.espera, agenda: comEquipe ? await agenda(tx, s, comConvites, agora) : [],
      },
    };
  });
}
export type DadosDoApp = Awaited<ReturnType<typeof consultarApp>>['dados'];
