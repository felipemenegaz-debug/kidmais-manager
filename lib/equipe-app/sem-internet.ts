/**
 * Abrir o aplicativo sem internet: o service worker só entra quando a navegação falha e devolve esta tela, que vai dentro dele.
 * Não usa cache nem armazenamento: nenhum convite, festa ou dado pessoal fica no aparelho. Página, rotas e imagens seguem direto à rede.
 * Só vale para as páginas do aplicativo: o alcance do navegador é por prefixo e pegaria também imagem, rota e outro caminho parecido.
 * A tela mantém o endereço, com o fragmento: o link pessoal aberto sem internet continua valendo no "Tentar de novo".
 */
export const PAGINA_SEM_INTERNET = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#090D1B"><title>Sem conexão | iA.Fest</title>
<style>
body{margin:0;min-height:100vh;background:#090D1B;color:#F5F7FC;color-scheme:dark;font:15px/1.5 system-ui,sans-serif}
main{display:flex;flex-direction:column;gap:14px;max-width:480px;margin:0 auto;box-sizing:border-box;padding:calc(24px + env(safe-area-inset-top)) 16px 24px}
p{margin:0;color:#B8C2D8}.marca{color:#C9B6FF;font-weight:800}
h1{margin:0;font-size:26px;font-weight:900;line-height:1.15}
button{min-height:48px;margin-top:8px;padding:10px 16px;border:0;border-radius:10px;background:linear-gradient(135deg,#2563EB,#7C3AED);color:#fff;font:600 15px/1.25 system-ui,sans-serif;cursor:pointer}
button:focus-visible{outline:2px solid #5DE3B0;outline-offset:3px}
</style></head><body><main>
<p class="marca">iA.Fest</p><h1>Sem conexão</h1>
<p>O aplicativo precisa de internet para mostrar seus convites e suas festas. Confira o Wi-Fi ou os dados do celular.</p>
<p>Quando a conexão voltar, ele abre sozinho.</p>
<button type="button">Tentar de novo</button>
</main><script>
function abrir(){location.reload()}
document.querySelector('button').addEventListener('click',abrir);
addEventListener('online',abrir);
// Qualquer resposta abaixo de 500 diz que o servidor voltou, até a do aplicativo desligado. Com 5xx, continua esperando aqui.
// Wi-Fi ligado sem saída para a internet não gera 'online': pergunta ao servidor em 5, 10, 20, 40 e depois a cada 60 segundos.
function conferir(){
  if(document.visibilityState!=='visible')return Promise.resolve();
  const corte=new AbortController(),relogio=setTimeout(()=>corte.abort(),8000);
  return fetch('/equipe-app/manifest.webmanifest',{cache:'no-store',signal:corte.signal}).then(r=>{if(r.status<500)abrir()}).catch(()=>{}).then(()=>clearTimeout(relogio));
}
function agendar(espera){setTimeout(()=>conferir().then(()=>agendar(Math.min(espera*2,60000))),espera)}
agendar(5000);
document.addEventListener('visibilitychange',conferir);
</script></body></html>`;

const CABECALHOS = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

export const SERVICE_WORKER = `const PAGINA = ${JSON.stringify(PAGINA_SEM_INTERNET)};
const PAGINAS = /^\\/equipe-app(\\/termos)?\\/?$/;
const CABECALHOS = ${JSON.stringify(CABECALHOS)};
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', ev => ev.waitUntil(self.clients.claim()));
self.addEventListener('fetch', ev => {
  if (ev.request.mode !== 'navigate' || ev.request.method !== 'GET' || !PAGINAS.test(new URL(ev.request.url).pathname)) return;
  ev.respondWith(fetch(ev.request).catch(() => new Response(PAGINA, { status: 503, headers: CABECALHOS })));
});
`;
