/**
 * Cadastro dos sites em que o buffet mostra a agenda dele (E2, D-E2-1..3 de 09/12/2026): a lista de
 * pagina_embutida_origens (migration 155), até 3 por empresa, que o proxy lê para montar o frame-ancestors de /e/<código>.
 *
 * A lista vale para a empresa inteira (todas as unidades). Salvar troca a lista inteira de uma vez, dentro da transação
 * do tenant e com trava por empresa; quem salvou com a lista antiga na tela recebe conflito em vez de apagar o que outra
 * pessoa acabou de pôr. O proxy guarda a lista por até 1 minuto (CACHE_MS): a mudança vale em até 1 minuto.
 * Sem a 155 no banco, a leitura devolve "indisponível" e salvar recusa com mensagem clara.
 */
import { z } from "zod";
import type { DbExecutor } from "../db/contracts.ts";
import { MarketingError, conflito } from "../marketing/erros.ts";
import { dominioDaKidmais, hostDaPlataforma, hostReservado, type AmbienteDominios } from "../marketing/dominios/hosts.ts";
import { MAXIMO_ORIGENS, ORIGEM_PERMITIDA } from "./moldura.ts";

const MENSAGEM_FORMATO = "Escreva só o endereço do site, sem página. Exemplo: www.seusite.com.br";

function recusar(mensagem: string): never {
  throw new MarketingError("DADOS_INVALIDOS", mensagem, 400);
}

/**
 * Transforma o que o buffet digitou numa origem da 155 (https://host[:porta], minúsculas, sem barra).
 * Aceita "www.site.com.br", "https://www.site.com.br/" e acentos (vira o endereço técnico do navegador). Recusa http,
 * página, busca, usuário, IP, localhost e endereços do próprio iA.Fest. Os domínios do site da Kidmais Festas só passam
 * para a empresa do endereço antigo (AGENDA_PUBLICA_EMPRESA_ID), que é a própria Kidmais (10/12/2026).
 */
export function normalizarOrigem(digitado: string, env: AmbienteDominios = process.env, empresaId?: string): string {
  let texto = digitado.trim().toLowerCase();
  if (!texto) recusar("Escreva o endereço do site.");
  if (texto.length > 300) recusar(MENSAGEM_FORMATO);
  if (texto.startsWith("http://")) recusar("Use o endereço com https. Sites sem https não podem mostrar a agenda.");
  if (texto.startsWith("https://")) texto = texto.slice("https://".length);
  else if (texto.includes("://")) recusar(MENSAGEM_FORMATO);
  if (texto.endsWith("/")) texto = texto.slice(0, -1);
  if (!texto || /[/?#@\\\s]/.test(texto)) recusar(MENSAGEM_FORMATO);
  let host: string;
  try {
    const url = new URL(`https://${texto}`);
    if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) recusar(MENSAGEM_FORMATO);
    host = url.host; // minúsculas, acentos em punycode, sem a porta 443
  } catch (erro) {
    if (erro instanceof MarketingError) throw erro;
    recusar(MENSAGEM_FORMATO);
  }
  const origem = `https://${host}`;
  if (!ORIGEM_PERMITIDA.test(origem) || origem.length > 270) recusar("Esse endereço não parece um site. Confira e tente de novo.");
  const nome = host.replace(/:\d+$/, "");
  if (hostReservado(nome, env) && !siteDaPropriaKidmais(nome, env, empresaId)) recusar("Esse endereço é do iA.Fest. Cadastre o endereço do site do seu buffet.");
  return origem;
}

function siteDaPropriaKidmais(host: string, env: AmbienteDominios, empresaId?: string) {
  const idDaKidmais = env.AGENDA_PUBLICA_EMPRESA_ID?.trim().toLowerCase();
  return Boolean(empresaId && idDaKidmais && empresaId.toLowerCase() === idDaKidmais)
    && dominioDaKidmais(host) && !hostDaPlataforma(host, env);
}

export type CadastroPaginaEmbutida = {
  /** false quando a 155 ainda não existe neste banco. */
  disponivel: boolean;
  origens: string[];
  codigo: string;
};

async function tabelaExiste(tx: DbExecutor) {
  const r = await tx.query<{ existe: boolean }>("SELECT to_regclass('public.pagina_embutida_origens') IS NOT NULL AS existe");
  return Boolean(r.rows[0]?.existe);
}

async function codigoDaEmpresa(tx: DbExecutor, empresaId: string) {
  const r = await tx.query<{ codigo: string }>("SELECT codigo FROM public.empresas WHERE id = $1::uuid", [empresaId]);
  return r.rows[0]?.codigo ?? "";
}

async function origensDaEmpresa(tx: DbExecutor, empresaId: string) {
  const r = await tx.query<{ origem: string }>(
    "SELECT origem FROM public.pagina_embutida_origens WHERE empresa_id = $1::uuid ORDER BY posicao", [empresaId]);
  return r.rows.map((l) => l.origem);
}

export async function lerCadastro(tx: DbExecutor, empresaId: string): Promise<CadastroPaginaEmbutida> {
  const codigo = await codigoDaEmpresa(tx, empresaId);
  if (!(await tabelaExiste(tx))) return { disponivel: false, origens: [], codigo };
  return { disponivel: true, origens: await origensDaEmpresa(tx, empresaId), codigo };
}

const origemGuardada = z.string().max(270);
export const esquemaSalvarOrigens = z.object({
  /** A lista que estava na tela quando a pessoa editou (para não apagar a mudança de outra pessoa). */
  anteriores: z.array(origemGuardada).max(MAXIMO_ORIGENS),
  origens: z.array(z.string().max(300)).max(MAXIMO_ORIGENS + 5),
}).strict();
export type SalvarOrigens = z.infer<typeof esquemaSalvarOrigens>;

export async function salvarCadastro(tx: DbExecutor, empresaId: string, pedido: SalvarOrigens, env: AmbienteDominios = process.env) {
  const novas = [...new Set(pedido.origens.map((o) => normalizarOrigem(o, env, empresaId)))];
  if (novas.length > MAXIMO_ORIGENS) recusar(`Cadastre até ${MAXIMO_ORIGENS} sites.`);
  if (!(await tabelaExiste(tx))) {
    throw new MarketingError("PAGINA_EMBUTIDA_INDISPONIVEL", "Esta função ainda não está disponível. Tente de novo mais tarde.", 409);
  }
  // Uma gravação por empresa por vez; a segunda espera e então confere a lista que encontrou.
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('kidmais:pagina-embutida-origens:' || $1::text, 0))", [empresaId]);
  const atuais = await origensDaEmpresa(tx, empresaId);
  if (atuais.length !== pedido.anteriores.length || atuais.some((o, i) => o !== pedido.anteriores[i])) {
    conflito("Outra pessoa mudou a lista de sites. Recarregue a página antes de salvar.");
  }
  await tx.query("DELETE FROM public.pagina_embutida_origens WHERE empresa_id = $1::uuid", [empresaId]);
  for (const [i, origem] of novas.entries()) {
    await tx.query(
      "INSERT INTO public.pagina_embutida_origens (empresa_id, posicao, origem) VALUES ($1::uuid, $2, $3)", [empresaId, i + 1, origem]);
  }
  return lerCadastro(tx, empresaId);
}
