import { followupNoTenant } from '@/lib/integracoes/mcp/followup-tenant';
import { conversaoNoTenant } from '@/lib/integracoes/mcp/conversao-tenant';
import { decidirPaywall } from "@/lib/assinatura/paywall";
import { lerEstadoComercial } from "@/lib/assinatura/estado";
import { carregarCorpusAprovado } from "@/lib/conhecimento/carregar";
import { contratosAguardandoAssinatura } from "@/lib/contratos/services/leitura-tenant";
import { escopoEUnidadesDaEmpresa } from "@/lib/disponibilidade/escopo";
import { consultarDisponibilidadePeriodo } from "@/lib/disponibilidade/services/availability.service";
import { AvailabilityServiceError } from "@/lib/disponibilidade/services/errors";
import type { DbExecutor } from "@/lib/db/contracts";
import { conexaoDescartavelDoPool } from "@/lib/db/postgres";
import { transacaoComPrazo, type AbrirConexao } from "@/lib/db/transacao-com-prazo";
import { CanalOcupado, Vagas } from "@/lib/integracoes/mcp/admissao";
import { agendaDoTenant, festasDoTenant } from "@/lib/festas/leitura-tenant";
import { contarRecebiveis, listarRecebiveis, listarRecebiveisDoContrato } from "@/lib/financeiro/servico";
import { festasPorNome, membershipPodeConsultarFestas, resumoOperacionalDaFesta } from "@/lib/festas/resumo-tenant";
import type { AlcanceDisponibilidade, DependenciasFerramentasMcp } from "@/lib/integracoes/mcp/ferramentas";
import { LimitadorMcp } from "@/lib/integracoes/mcp/limites";
import { criarTransporteMcp } from "@/lib/integracoes/mcp/servidor";
import { buscaHttpsFixada } from "@/lib/integracoes/oauth/cimd";
import { LimitadorPublicoOAuth, type DependenciasRotasOAuth } from "@/lib/integracoes/oauth/rotas";
import { chaveDaOrigem, origemConfiavel } from "@/lib/http/origem-cliente";
import { registrar } from "@/lib/log/registro";
import { concessaoVigentePostgres, criarRepositorioOAuthPostgres } from "@/lib/integracoes/oauth/postgres";
import type { RepositorioOAuth } from "@/lib/integracoes/oauth/repositorio";
import type { DependenciasConsentimento, DependenciasOAuth } from "@/lib/integracoes/oauth/servico";
import { executarNoTenant, type SessaoParaTenant, type TenantComprovado } from "@/lib/saas/provar-tenant";

/**
 * Composition root do canal MCP externo. Só serviços determinísticos: nenhum roteador de modelos, provedor, JEV,
 * planejador, copiloto ou conversa é importado aqui (teste estático em lib/integracoes/mcp/mcp-arquitetura.test.ts).
 * Persistência só PostgreSQL (105); sem schema, as rotas respondem indisponível.
 */
type GlobalMcp = typeof globalThis & { __kidmaisMcpLimitador?: LimitadorMcp; __kidmaisMcpLimitadorPublico?: LimitadorPublicoOAuth };

/**
 * Vagas de banco do CANAL INTEIRO por instância (rodada 4, achado 1): OAuth, verificação de token, ferramentas e consentimento
 * disputam no máximo VAGAS_BANCO_CANAL conexões do pool compartilhado (30). Sem vaga ⇒ CanalOcupado (503) sem pedir conexão.
 * A vaga só volta quando a obtenção da conexão TAMBÉM terminou: uma `pool.connect()` abandonada pelo prazo continua contando
 * até ser entregue (e descartada) ou falhar, então trabalho órfão nunca passa do teto.
 */
const VAGAS_BANCO_CANAL = new Vagas(12);
/** Reserva própria para a pessoa VER e DESCONECTAR as conexões: a revogação não disputa vaga com o tráfego externo. */
const VAGAS_BANCO_PESSOA = new Vagas(2);
/** As falhas da tela são opcionais e podem ser caras: vaga própria, para nunca tirar a de ver e desconectar. */
const VAGAS_BANCO_FALHAS = new Vagas(1);
/**
 * A identidade (quem está autorizando) também é opcional na tela: vaga própria e prazo curto (9º parecer, P2). Leituras de
 * identidade presas nunca ocupam as vagas de VER e DESCONECTAR; sem vaga, a tela sai com identidade nula.
 */
const VAGAS_BANCO_IDENTIDADE = new Vagas(1);

/**
 * Transação do canal: vaga + prazo do lado da aplicação (conexão descartada ao vencer) + statement_timeout/lock_timeout no
 * servidor (rodada 3, achado 1). Nenhuma espera infinita por trava ou consulta segura o pedido nem a conexão.
 */
async function transacaoDoCanal<T>(prazoMs: number, statementMs: number, lockMs: number, work: (tx: DbExecutor) => Promise<T>, vagas: Vagas = VAGAS_BANCO_CANAL): Promise<T> {
  if (!vagas.iniciar()) throw new CanalOcupado();
  let obtencao: Promise<unknown> = Promise.resolve();
  const abrir: AbrirConexao = (registrar) => {
    const p = conexaoDescartavelDoPool(registrar);
    obtencao = p;
    return p;
  };
  try {
    return await transacaoComPrazo(abrir, prazoMs)(async (tx) => {
      await tx.query(`SET LOCAL statement_timeout = '${statementMs}ms'`);
      await tx.query(`SET LOCAL lock_timeout = '${lockMs}ms'`);
      return work(tx);
    });
  } finally {
    obtencao.then(() => undefined, () => undefined).finally(() => vagas.terminar());
  }
}

const PRAZO_OAUTH_MS = 3000;
function transacaoOAuth<T>(work: (tx: DbExecutor) => Promise<T>): Promise<T> {
  return transacaoDoCanal(PRAZO_OAUTH_MS, 2500, 1000, work);
}
const executorOAuth: DbExecutor = {
  query: ((sql: string, valores?: readonly unknown[]) => transacaoOAuth((tx) => tx.query(sql, valores))) as DbExecutor["query"],
};

function repositorio(): RepositorioOAuth {
  return criarRepositorioOAuthPostgres(() => executorOAuth, transacaoOAuth);
}

/**
 * A ajuda e documentação aprovada carrega agora? Mesmo leitor da execução (`corpus` abaixo): a tela não oferece a pergunta
 * pronta quando a busca responderia INDISPONIVEL (12º parecer, P2). Só informativo; a execução confere de novo.
 */
export function ajudaDisponivel(): boolean {
  return carregarCorpusAprovado() !== null;
}

export function transacaoDaPessoa<T>(work: (tx: DbExecutor) => Promise<T>): Promise<T> {
  return transacaoDoCanal(PRAZO_OAUTH_MS, 2500, 1000, work, VAGAS_BANCO_PESSOA);
}
/** Só para identidadeOuNulo na tela de conexões: vaga própria (VAGAS_BANCO_IDENTIDADE) e prazo curto. */
export function transacaoDaIdentidade<T>(work: (tx: DbExecutor) => Promise<T>): Promise<T> {
  return transacaoDoCanal(1500, 1200, 500, work, VAGAS_BANCO_IDENTIDADE);
}
const executorDaPessoa: DbExecutor = {
  query: ((sql: string, valores?: readonly unknown[]) => transacaoDaPessoa((tx) => tx.query(sql, valores))) as DbExecutor["query"],
};

const executorDeFalhas: DbExecutor = {
  query: ((sql: string, valores?: readonly unknown[]) => transacaoDoCanal(1500, 1200, 500, (tx) => tx.query(sql, valores), VAGAS_BANCO_FALHAS)) as DbExecutor["query"],
};

/** Só para lerUltimasFalhas: prazo curto e vaga própria. Vencido o prazo, a tela sai sem as falhas e avisa. */
export function leitorDeFalhasDaPessoa(): Pick<RepositorioOAuth, "lerUltimasFalhas"> {
  return criarRepositorioOAuthPostgres(() => executorDeFalhas, transacaoDaPessoa);
}

/** Repositório da tela da própria pessoa (listar e desconectar), com reserva de vagas separada do tráfego externo. */
export function repositorioDaPessoa(): RepositorioOAuth {
  return criarRepositorioOAuthPostgres(() => executorDaPessoa, transacaoDaPessoa);
}

/** Mesma decisão do paywall para leitura (GET): COMPLETO e SOMENTE_LEITURA leem; BLOQUEADO não. */
async function leituraComercialPermitida(tx: DbExecutor, empresaId: string) {
  const estado = await lerEstadoComercial(tx, empresaId);
  return decidirPaywall(estado.acesso, "GET", "/api/mcp").permitido;
}

export function dependenciasOAuth(): DependenciasOAuth {
  return { env: process.env, repo: repositorio(), buscarCimd: buscaHttpsFixada(), agora: () => new Date() };
}

/** Rodada 4, achado 5: o consentimento usa a transação de tenant COM prazo e vaga do canal (não a transação comum). */
export function dependenciasConsentimento(): DependenciasConsentimento {
  return { ...dependenciasOAuth(), withTenantTransaction: tenantComPrazo, leituraComercialPermitida };
}

/**
 * Revisão P2-6: transação das FERRAMENTAS com prazo real. transacaoComPrazo descarta a conexão (nunca volta ao pool) se o
 * prazo vencer em qualquer etapa (obter conexão, BEGIN, tenant, travas, leitura, COMMIT); no servidor, statement_timeout e
 * lock_timeout encerram a consulta e a espera por trava. Prazo total do pedido: LIMITES_MCP.prazoFerramentaMs (5 s).
 */
const PRAZO_TRANSACAO_FERRAMENTA_MS = 5000;
function tenantComPrazo<T>(sessao: SessaoParaTenant, empresa: string, work: (tx: DbExecutor, tenant: TenantComprovado) => Promise<T>): Promise<T> {
  return transacaoDoCanal(PRAZO_TRANSACAO_FERRAMENTA_MS, 4500, 2000, (tx) => executarNoTenant(tx, sessao, empresa, work));
}

function dependenciasFerramentas(repo: RepositorioOAuth): DependenciasFerramentasMcp {
  return {
    env: process.env,
    agora: () => new Date(),
    withTenantTransaction: tenantComPrazo,
    followup: followupNoTenant,
    conversao: conversaoNoTenant,
    concessaoVigente: concessaoVigentePostgres,
    leituraComercialPermitida,
    agenda: (tx, empresaId, dia, limite) => agendaDoTenant(tx, empresaId, dia, dia, limite),
    contarRecebiveis: (tx, empresaId, teto) => contarRecebiveis(tx, empresaId, teto),
    recebiveis: (tx, empresaId, hoje) => listarRecebiveis(tx, empresaId, hoje),
    // r1 P2-3: canceladas saem no banco, antes do LIMIT (fonte das relações de festas, ASC e desempate por festa).
    agendaPeriodo: (tx, empresaId, inicio, fim, limite) => festasDoTenant(tx, empresaId, { ordem: "ASC", inicio, fim, limite, incluirCanceladas: false }),
    // Etapa 0a: mesma leitura do painel (app/api/admin/disponibilidade): escopo da empresa COMPROVADA (nunca undefined),
    // sem pacote escolhido (duração = a padrão da fonte, como no painel sem `?pacote=`) e salões combinados.
    // Agenda sem horários ⇒ { configurada: false } (INDISPONIVEL), com o alcance consultado.
    async disponibilidade(tx, empresaId, inicio, fim, convidados) {
      // U2r passo 7a: as mesmas consultas de escopoDaEmpresa, que já leem o regime (nenhuma ida nova, nem no regime).
      const { escopo, emRegime } = await escopoEUnidadesDaEmpresa(tx, empresaId);
      // r1 P2-2: com uma única unidade elegível o escopo é dela; a saída declara isso em vez de dizer "empresa inteira".
      // No regime da 139, unidade nula é a principal (só ela é lida): PRINCIPAL, sem nome nenhum.
      const alcance: AlcanceDisponibilidade = emRegime && escopo.estabelecimentoId === null
        ? "PRINCIPAL"
        : escopo.estabelecimentoId ? "UNIDADE_UNICA" : "EMPRESA";
      try {
        const dias = await consultarDisponibilidadePeriodo(inicio, fim, tx, undefined, escopo, { duracaoMinutos: null, convidados, incluirCombinados: true });
        return { configurada: true as const, alcance, dias };
      } catch (error) {
        if (error instanceof AvailabilityServiceError && error.code === "AGENDA_NAO_CONFIGURADA") return { configurada: false as const, alcance };
        throw error;
      }
    },
    contratosPendentes: (tx, empresaId, limite, hoje) => contratosAguardandoAssinatura(tx, empresaId, limite, { proximasDe: hoje }),
    // Etapa 0b: leitores com nomes. Empresa e membership SEMPRE as do tenant comprovado (passadas pelo executor).
    podeConsultarFestas: (tx, empresaId, membershipId) => membershipPodeConsultarFestas(tx, empresaId, membershipId),
    festasPorNome: (tx, empresaId, nome, data, hoje, limite) => festasPorNome(tx, empresaId, nome, data, hoje, limite),
    resumoFesta: (tx, empresaId, festaId, hoje) => resumoOperacionalDaFesta(tx, empresaId, festaId, hoje),
    recebiveisDoContrato: (tx, empresaId, contratoId, hoje) => listarRecebiveisDoContrato(tx, empresaId, contratoId, hoje),
    corpus: () => carregarCorpusAprovado(),
    registrar(evento) {
      repo.auditar({ evento: "FERRAMENTA", ...evento })
        .then(() => (evento.resultado === "OK" || evento.resultado === "SEM_DADOS" ? repo.marcarUso(evento.concessaoId, true) : undefined))
        .catch(() => registrar("[Kidmais MCP]", "auditoria não gravada", { motivo: evento.capacidade, codigo: evento.codigo }, "erro"));
    },
  };
}

export function transporteMcp() {
  const g = globalThis as GlobalMcp;
  const limitador = g.__kidmaisMcpLimitador ?? (g.__kidmaisMcpLimitador = new LimitadorMcp());
  const oauth = dependenciasOAuth();
  return criarTransporteMcp({ oauth, ferramentas: dependenciasFerramentas(oauth.repo), limitador, origem: origemDaBorda });
}

/** IP confiável da borda confirmada (nunca cabeçalho livre); null quando não comprovado. */
function origemDaBorda(request: Request) {
  const ip = origemConfiavel(request);
  return ip ? chaveDaOrigem(ip) : null;
}

/** Bordas públicas do OAuth: limitador em processo (singleton) e origem só pelo IP confiável da borda confirmada. */
export function dependenciasRotasOAuth(): DependenciasRotasOAuth {
  const g = globalThis as GlobalMcp;
  let limites = g.__kidmaisMcpLimitadorPublico;
  if (!limites) {
    const novo = new LimitadorPublicoOAuth();
    // A10: o agregado de recusas anônimas sai a cada minuto mesmo sem novo tráfego (unref: não segura o processo).
    setInterval(() => novo.descarregar(), 60_000).unref();
    limites = g.__kidmaisMcpLimitadorPublico = novo;
  }
  return {
    oauth: dependenciasOAuth(),
    limites,
    origem: origemDaBorda,
  };
}
