/*
 * iA.Fest — agenda do buffet no site dele (E2).
 * Uso: <script src="https://<endereço do iA.Fest>/embed.js" data-buffet="<código>" data-pagina="disponibilidade"></script>
 * Cria, logo depois desta tag, um iframe com /e/<código>/<página> e ajusta a altura dele pelo aviso que a página manda.
 * Só aceita o aviso vindo do próprio iframe e do endereço deste arquivo, e só um número dentro de limites.
 * Regras iguais às de lib/pagina-embutida/altura.ts e lib/http/empresas-publicas.ts (conferidas por teste).
 */
(function () {
  "use strict";
  var script = document.currentScript;
  if (!script || !script.src) return;
  var base;
  try { base = new URL(script.src).origin; } catch { return; }
  var codigo = script.getAttribute("data-buffet") || "";
  if (!/^[a-z][a-z0-9-]{1,62}[a-z0-9]$/.test(codigo)) return;
  var pagina = script.getAttribute("data-pagina") === "saloes" ? "saloes" : "disponibilidade";
  var iframe = document.createElement("iframe");
  iframe.src = base + "/e/" + codigo + "/" + pagina;
  iframe.title = pagina === "saloes" ? "Salões do buffet" : "Datas livres do buffet";
  iframe.setAttribute("loading", "lazy");
  iframe.style.display = "block";
  iframe.style.width = "100%";
  iframe.style.border = "0";
  iframe.style.height = "720px";
  script.parentNode.insertBefore(iframe, script.nextSibling);
  window.addEventListener("message", function (evento) {
    if (evento.origin !== base || evento.source !== iframe.contentWindow) return;
    var dados = evento.data;
    if (!dados || dados.tipo !== "iafest-altura" || typeof dados.altura !== "number" || !isFinite(dados.altura)) return;
    var altura = Math.round(Math.min(Math.max(dados.altura, 320), 20000));
    iframe.style.height = altura + "px";
  });
})();
