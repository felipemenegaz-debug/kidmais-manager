import { NextResponse, type NextRequest } from "next/server";
import { classificarHost, criarContagem, grupoDaRota, type ResultadoProxy } from "./lib/enderecos/contagem";
import { decidirEndereco } from "./lib/enderecos/roteamento";
import { rotear } from "./lib/marketing/dominios/hosts";
import { pareceListaDeContratos, urlSemBuscaAntiga } from "./components/admin/contrato-url";
import { DESTINO_INEXISTENTE, equipeDesligadaNoCaminho } from "./lib/equipe/caminho-desligado";
import { CABECALHO_MOLDURA, MOLDURA_CONFERIDA, POLITICA_FECHADA, caminhoEmbutido, codigoDoCaminhoEmbutido, politicaDaMoldura, politicaDaSaida, type SaidaDoProxy } from "./lib/pagina-embutida/moldura";

const PAGINA_NEUTRA = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Endereço em ajuste</title></head><body style="font-family:system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#090D1B;color:#F4F4F8;padding:24px;text-align:center"><p>Estamos ajustando o endereço. Tente de novo em alguns minutos.</p></body></html>';

const contagem = criarContagem(process.env);

function comContagem(resposta: NextResponse, request: NextRequest, host: string | null, resultado: ResultadoProxy) {
  if (!contagem.ligada) return resposta;
  try {
    const classe = classificarHost(host, process.env);
    const grupo = grupoDaRota(request.method, request.nextUrl.pathname);
    const linha = contagem.registrar(`${classe}.${grupo}.${resultado}`, Date.now());
    if (linha) console.log(linha);
  } catch {
    // A contagem é auxiliar e não deve interferir na resposta.
  }
  return resposta;
}

/** Staging não deve aparecer em buscas. Isso trata indexação, não é controle de acesso. */
function comIndexacao<T extends NextResponse>(resposta: T): T {
  if (process.env.KIDMAIS_DEPLOY_ENV === "staging") resposta.headers.set("X-Robots-Tag", "noindex, nofollow");
  return resposta;
}

/**
 * Página embutida (/e/<código>/...): next.config.ts tira o X-Frame-Options desses caminhos e quem diz que sites podem
 * mostrá-la num iframe é esta CSP, posta em toda resposta de /e (a limpeza de /admin/contratos nunca é /e). A lista do
 * buffet só vale nas três telas (codigoDoCaminhoEmbutido); qualquer outro caminho sob /e, inclusive a 404 global com links
 * do painel, sai com 'none'. A lista vem do banco
 * só aqui (import dinâmico: os demais caminhos seguem sem banco), com cache curto e falha fechada ('none').
 */
async function politicaDaPaginaEmbutida(pathname: string) {
  const codigo = codigoDoCaminhoEmbutido(pathname);
  if (!codigo) return POLITICA_FECHADA;
  try {
    const [{ origensDaPaginaEmbutida, lerOrigensDoBanco }, { conexaoDescartavelDoPoolDasOrigens }] = await Promise.all([
      import("./lib/pagina-embutida/origens"),
      import("./lib/db/postgres"),
    ]);
    return politicaDaMoldura(await origensDaPaginaEmbutida(codigo, lerOrigensDoBanco(conexaoDescartavelDoPoolDasOrigens)));
  } catch {
    return POLITICA_FECHADA;
  }
}

function comMoldura<T extends NextResponse>(resposta: T, politica: string | null): T {
  if (politica) resposta.headers.set("Content-Security-Policy", politica);
  return resposta;
}

/**
 * Proxy (Next 16, antigo middleware). Quatro funções (a quarta, a política da página embutida, logo acima):
 *   - Em /admin/contratos, tirar o termo `busca=` de links antigos. Vem primeiro: o termo nunca entra num Location
 *     para outro host. Vale também para o caminho codificado ou com barras a mais, que o Next resolve para a mesma página.
 *   - Troca de host do iA.Fest (lib/enderecos/roteamento.ts): páginas em GET/HEAD recebem 307 sem cache, conforme
 *     ENDERECOS_MODO. APIs nunca são redirecionadas. Sem o modo, só o invariante de demerzellabs.com.br age.
 *   - Domínio personalizado do site público (Marketing):
 *     - Pedido direto a /sd/... (destino interno da reescrita) vira 404 em qualquer Host.
 *     - Com MARKETING_DOMINIOS_PERSONALIZADOS diferente de "true" (padrão), nada mais acontece: o app segue como antes.
 *     - Ligado: Host da plataforma segue igual; outro Host é reescrito para /sd/<host>/..., que só responde se o domínio
 *       estiver ATIVO no banco e o Host recebido for o mesmo do caminho (painel e APIs internas nunca abrem por domínio
 *       de cliente).
 * Sem banco aqui, salvo a lista de origens da página embutida (só em /e/...): o resto decide pelo Host e pelo caminho
 * (testado sem rede).
 */
export async function proxy(request: NextRequest) {
  const host = request.headers.get("host");
  const embutida = caminhoEmbutido(request.nextUrl.pathname);
  // O aviso "política posta" só pode vir daqui: o do cliente sai sempre, em qualquer caminho.
  const cabecalhos = new Headers(request.headers);
  cabecalhos.delete(CABECALHO_MOLDURA);
  // Observabilidade 6b-1: id da requisição num cabeçalho de PEDIDO (nunca na resposta), sempre gerado aqui e sobrescrevendo
  // o valor do cliente. Chega à rota (lib/log/rota.ts) e ao onRequestError em toda saída que entrega o pedido (passar e
  // reescrita). O nome é o CABECALHO_REQUISICAO de lib/log/contexto.ts (conferido em lib/log/registro.test.ts).
  cabecalhos.set("x-kidmais-requisicao", crypto.randomUUID());
  // A lista do buffet só é consultada na saída que entrega a página /e (ou o 307 para ela); as outras saem com 'none'.
  const politicaPara = (saida: SaidaDoProxy) => politicaDaSaida(saida, embutida, () => politicaDaPaginaEmbutida(request.nextUrl.pathname));
  // Link antigo da lista de contratos: o termo pode ser o nome de uma pessoa. Sai antes de a aplicação ser entregue, porque
  // a página não consegue responder 307: o AdminShell só monta a tela depois da sessão, e a resposta já saiu como 200.
  // O destino é sempre o caminho canônico: uma variante como `//admin/contratos` nunca vira Location para outro host.
  const limpa = pareceListaDeContratos(request.nextUrl.pathname) ? urlSemBuscaAntiga("/admin/contratos", request.nextUrl.searchParams) : null;
  if (limpa) {
    return comContagem(NextResponse.redirect(new URL(limpa, request.url), { status: 307, headers: { "Cache-Control": "no-store" } }), request, host, "limpeza");
  }
  const endereco = decidirEndereco({ metodo: request.method, host, pathname: request.nextUrl.pathname, search: request.nextUrl.search }, process.env);
  if (endereco.tipo === "REDIRECIONAR") {
    return comContagem(comMoldura(comIndexacao(new NextResponse(null, { status: 307, headers: { Location: endereco.destino, "Cache-Control": "no-store" } })), await politicaPara("redirecionar")), request, host, "redirecionar");
  }
  if (endereco.tipo === "NEUTRA") {
    const resposta = new NextResponse(PAGINA_NEUTRA, {
      status: 503,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "300", "X-Robots-Tag": "noindex" },
    });
    // O HTML "Endereço em ajuste" não é uma das telas do buffet: sempre 'none'.
    return comContagem(comMoldura(resposta, await politicaPara("neutra")), request, host, "neutra");
  }
  const rota = rotear(host, request.nextUrl.pathname, process.env);
  if (rota.tipo !== "DOMINIO") {
    // Só aqui a página /e/ chega a ser montada: o aviso vai junto com a política já posta na resposta.
    const politica = await politicaPara("passar");
    if (embutida && politica) cabecalhos.set(CABECALHO_MOLDURA, MOLDURA_CONFERIDA);
    // Equipe com a chave desligada (C9): no lugar de entregar, reescrita para um caminho privado; o Next responde a mesma
    // 404 de rota inexistente. Fica AQUI, na saída em que uma rota inexistente seria entregue, para sair pelos mesmos
    // passos (endereço, X-Robots-Tag de staging, moldura e contagem) e com os mesmos cabeçalhos dela; num domínio
    // personalizado a rota inexistente e a desligada já caem juntas na reescrita do domínio, logo abaixo.
    // Limite conhecido (N3 do QA r3): fora do domínio personalizado, a resposta da desligada leva x-middleware-rewrite com
    // o destino privado (o roteador do Next 16 copia esse cabeçalho para a resposta, resolve-routes.js), e a inexistente
    // não. Não há forma documentada de suprimi-lo numa reescrita do proxy; ver lib/equipe/caminho-desligado.ts.
    const passar = equipeDesligadaNoCaminho(request.nextUrl.pathname, process.env)
      ? NextResponse.rewrite(new URL(DESTINO_INEXISTENTE, request.url), { request: { headers: cabecalhos } })
      : NextResponse.next({ request: { headers: cabecalhos } });
    return comContagem(comMoldura(comIndexacao(passar), politica), request, host, "passar");
  }
  // Reescrita interna (mesma origem do servidor). Atenção local: com `next dev --hostname 127.0.0.1` o Next troca
  // 127.0.0.1 por localhost na URL e passa a tratar toda reescrita do proxy como externa; use --hostname localhost.
  const destino = new URL(`${rota.destino}${request.nextUrl.search}`, request.url);
  const reescrita = NextResponse.rewrite(destino, { request: { headers: cabecalhos } });
  // /e num domínio personalizado é reescrito para outra página (ex.: a 404 global com links do painel): sempre 'none'.
  return comContagem(comMoldura(comIndexacao(reescrita), await politicaPara("dominio")), request, host, "dominio");
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
