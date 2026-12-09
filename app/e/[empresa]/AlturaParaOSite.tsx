"use client";

import { useEffect } from "react";
import { mensagemDeAltura } from "@/lib/pagina-embutida/altura";

/**
 * Dentro de um iframe, avisa o site de fora sempre que a altura do conteúdo muda (o public/embed.js ajusta o iframe).
 * O destino é "*" porque a página não sabe em qual dos sites liberados está; a mensagem é só um número.
 * Fora de um iframe não faz nada.
 */
export default function AlturaParaOSite({ alvo }: { alvo: string }) {
  useEffect(() => {
    if (window.parent === window) return;
    const elemento = document.getElementById(alvo);
    if (!elemento) return;
    let ultima = 0;
    const enviar = () => {
      const mensagem = mensagemDeAltura(elemento.getBoundingClientRect().height);
      if (!mensagem || mensagem.altura === ultima) return;
      ultima = mensagem.altura;
      window.parent.postMessage(mensagem, "*");
    };
    const observador = new ResizeObserver(enviar);
    observador.observe(elemento);
    enviar();
    return () => observador.disconnect();
  }, [alvo]);
  return null;
}
