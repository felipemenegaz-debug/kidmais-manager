import * as nodeCrypto from "node:crypto";
import { randomBytes } from "node:crypto";
import { conectarDescartavel } from "../../comercial/postgres-descartavel.ts";
import type { DbExecutor } from "../../db/contracts.ts";
import { executarNoTenant, type SessaoParaTenant } from "../../saas/provar-tenant.ts";
import { carregarComponente } from "../../../components/admin/teste-componente.ts";
import * as core from "./core.ts";
import { entendimentoSoRegras as modoRegrasReal } from "./configuracao.ts";
import * as prontas from "./prontas.ts";
import * as prontasLink from "./prontas-link.ts";
import * as caminhoCardapio from "../../comercial/caminho-cardapio.ts";
import * as cardapioPublico from "../../comercial/cardapio-publico.ts";
import * as nomePublico from "../../perfil/nome-publico.ts";
import * as transporte from "./transporte.ts";
import * as midiaMeta from "./midia-meta.ts";
import * as arquivos from "./arquivos.ts";
import * as reautenticacao from "../../perfil/reautenticacao.ts";
import * as entendimento from "./walle/entendimento.ts";
// Wall-e 1a (132): captura do funil e anonimização REAIS no worker e na privacidade (sem a 132, nada fazem).
import * as oportunidade from "./walle/oportunidade.ts";
import * as campanhaWallE from "./walle/campanha.ts";
import * as perguntaOrigem from "./walle/pergunta-origem.ts";
import * as origemChegada from "./origem-chegada.ts";
import * as protocoloWhatsapp from "../../marketing/protocolo-whatsapp.ts";
import * as motivoFalha from "./motivo-falha.ts";
// Pesquisa de satisfação (110): módulos REAIS; sem a tabela da 110 no modelo, PARAR não suprime nada.
import * as supressao from "../../satisfacao/supressao.ts";
import * as preferencias from "../../marketing/automacoes/preferencias.ts";
import * as multiempresa from "./multiempresa.ts";
import * as avisoEquipe from "./aviso-equipe.ts";
import * as tetoMensal from "./teto-mensal.ts";
import * as mappers from "../../clientes/repositories/mappers.ts";
import * as normalizers from "../../clientes/repositories/normalizers.ts";
import * as cnpj from "../../cadastro/cnpj.ts";
import { listarContratacoes } from "../../fechamentos/contratacoes.ts";

/**
 * Apoio das suítes PostgreSQL do atendimento (080 e concorrência do encerramento). Só usado por *.postgres.test.ts,
 * que rodam pelo check:v1:postgres no cluster descartável com opt-in e autorização explícita. Dados sintéticos.
 * Serviço, worker, biblioteca e o repositório REAL de clientes rodam com uma conexão por transação (como o pool),
 * para corridas e travas de verdade. Modelo e Gupshup são portas simuladas: nenhuma chamada de rede.
 * As fixtures que criam identidades ficam nas próprias suítes (*.postgres.test.ts): fora de teste, só
 * lib/autenticacao/usuarios.ts cria usuário (invariante de lib/autenticacao/plataforma.test.ts).
 */
export const cod = (p: string) => `${p}${randomBytes(4).toString("hex")}`;
/** Transporte real só para montar o conteúdo da linha (081); o envio de rede fica bloqueado (a porta `enviar` é simulada). */
/** Wall-e A1: download do áudio bloqueado por padrão; as suítes do áudio injetam baixarAudio nas dependências do worker. */
export const midiaMetaSemRede = { ...midiaMeta, baixarAudioDaEmpresa: async () => { throw new midiaMeta.AudioIndisponivel("REDE_PROIBIDA_NO_HARNESS"); } };
export const transporteSemRede = { ...transporte, enviarMensagem: async () => { throw new Error("rede proibida no harness"); } };

/**
 * Wall-e 1a r8 (P3): a suíte pode observar o PID de cada transação aberta pelo harness enquanto o observador estiver
 * ligado (lido DENTRO da transação, logo após o BEGIN). Desligado (padrão), nada muda.
 */
let observadorDeTransacao: ((pid: number) => void) | null = null;
export function observarTransacoes(observador: ((pid: number) => void) | null) { observadorDeTransacao = observador; }

export async function withTransaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
  const c = await conectarDescartavel({ travar: false });
  try {
    await c.query("BEGIN");
    if (observadorDeTransacao) observadorDeTransacao(Number((await c.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid));
    const r = await fn(c as unknown as DbExecutor);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}
export const db = () => ({ query: async (sql: string, v?: unknown[]) => { const c = await conectarDescartavel({ travar: false }); try { return await c.query(sql, v); } finally { await c.end(); } } });

/**
 * `trocasWorker`: substitui dependências do worker (ex.: 3b injeta falha transitória na leitura do teto mensal).
 * `teto`: módulo do teto mensal para o serviço e o worker (3b r3: a piloto fica fora do teto; a suíte do teto passa um
 * módulo em que a piloto, para o teto, é OUTRA empresa, para exercitar a reserva real no modo piloto do harness).
 */
export function carregarAtendimento(empresaPiloto: string, ambiente = "staging", trocasWorker: Record<string, unknown> = {}, teto: Record<string, unknown> = tetoMensal,
  // Ecos (R1-5): troca opcional da transação (ex.: relógio fixo na decisão do eco). Padrão: a conexão do harness.
  postgres: { withTransaction: typeof withTransaction; db: typeof db } = { withTransaction, db }) {
  const configuracao ={ audioAtivo: (env = process.env) => env.WHATSAPP_ATENDIMENTO_AUDIO === "true", ecosMetaAtivos: (env = process.env) => env.WHATSAPP_ATENDIMENTO_ECOS_META === "true", entendimentoSoRegras: () => modoRegrasReal(process.env), origemMidia: () => "https://midia.kidmais.example", ambienteAtendimento: () => ambiente, empresaPiloto: () => empresaPiloto, atendimentoAtivo: () => true, recepcaoAtiva: () => true, receptorDoNumero: () => true, contatoPermitido: (contato: string) => contato.startsWith("55619") };
  const tenant = { withTenantTransaction: (s: SessaoParaTenant, e: string, w: Parameters<typeof executarNoTenant>[3]) => withTransaction((tx) => executarNoTenant(tx, s, e, w)) };
  const servico = carregarComponente("lib/whatsapp/atendimento/service.ts", {
    "node:crypto": nodeCrypto, "../../db/postgres.ts": postgres, "../../saas/provar-tenant.ts": tenant, "./configuracao.ts": configuracao, "./core.ts": core, "./arquivos.ts": arquivos, "./walle/entendimento.ts": entendimento, "./multiempresa.ts": multiempresa, "./aviso-equipe.ts": avisoEquipe, "./teto-mensal.ts": teto,
    "../../satisfacao/supressao.ts": supressao, "../../marketing/automacoes/preferencias.ts": preferencias, "./origem-chegada.ts": origemChegada, "../../marketing/protocolo-whatsapp.ts": protocoloWhatsapp,
  }).modulo as typeof import("./service.ts");
  // D2/D3: módulo de privacidade REAL, com a mesma conexão por transação e o serviço do harness.
  // 12/10: a privacidade comprova a empresa ATIVA da sessão (não a piloto) pelo mesmo Tenant Context, na conexão do harness.
  const privacidade = carregarComponente("lib/whatsapp/atendimento/privacidade.ts", {
    "node:crypto": nodeCrypto, "../../db/postgres.ts": postgres, "../../saas/provar-tenant.ts": tenant, "../../perfil/reautenticacao.ts": reautenticacao,
    "./configuracao.ts": configuracao, "./core.ts": core, "./arquivos.ts": arquivos, "./walle/oportunidade.ts": oportunidade, "./aviso-equipe.ts": avisoEquipe, "../../marketing/protocolo-whatsapp.ts": protocoloWhatsapp,
  }).modulo as typeof import("./privacidade.ts");
  const worker = carregarComponente("lib/whatsapp/atendimento/worker.ts", {
    "../../db/postgres.ts": postgres, "./configuracao.ts": configuracao, "./core.ts": core, "./service.ts": servico, "./transporte.ts": transporteSemRede, "./arquivos.ts": arquivos, "./multiempresa.ts": multiempresa, "./aviso-equipe.ts": avisoEquipe, "./walle/oportunidade.ts": oportunidade, "./walle/pergunta-origem.ts": perguntaOrigem, "./walle/campanha.ts": campanhaWallE, "./motivo-falha.ts": motivoFalha, "./midia-meta.ts": midiaMetaSemRede,
    // 3b: ./teto-mensal.ts (e trocas do worker para injetar falhas nos testes).
    "./teto-mensal.ts": teto, ...trocasWorker,
  }).modulo as typeof import("./worker.ts");
  // Repositório REAL de clientes (mesma consulta da aplicação), com a conexão da transação.
  const clientes = carregarComponente("lib/clientes/repositories/cliente.repository.ts", {
    "../../db/postgres": postgres, "./mappers": mappers, "./normalizers": normalizers, "../../cadastro/cnpj.ts": cnpj,
  }).modulo as typeof import("../../clientes/repositories/cliente.repository.ts");
  const biblioteca = carregarComponente("lib/whatsapp/atendimento/prontas-servico.ts", {
    "../../comercial/caminho-cardapio.ts": caminhoCardapio,
    "../../comercial/cardapio-publico.ts": cardapioPublico,
    "../../perfil/nome-publico.ts": nomePublico,
    "../../clientes/repositories/cliente.repository.ts": clientes, "../../fechamentos/contratacoes.ts": { listarContratacoes },
    "./configuracao.ts": configuracao, "./service.ts": servico, "./prontas.ts": prontas, "./prontas-link.ts": prontasLink, "./arquivos.ts": arquivos, "node:crypto": nodeCrypto,
  }).modulo as typeof import("./prontas-servico.ts");
  return { servico, worker, biblioteca, privacidade };
}

export const adiado = <T = void>() => { let liberar!: (v: T) => void; const p = new Promise<T>((r) => { liberar = r; }); return { p, liberar }; };
/** Promessa que falha se não terminar no prazo: prova "não bloqueou" sem depender de timeout do teste inteiro. */
export async function noPrazo<T>(p: Promise<T>, ms: number, oque: string): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  try { return await Promise.race([p, new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error(`${oque}: não terminou em ${ms} ms (bloqueado?)`)), ms); })]); }
  finally { clearTimeout(t); }
}
