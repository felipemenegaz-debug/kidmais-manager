import type { ReactNode } from "react";
import { PaginaEmbutidaProvider } from "@/components/fechamento/MarcaPublica";
import AlturaParaOSite from "./AlturaParaOSite";
import styles from "./pagina-embutida.module.css";

const CONTEUDO = "iafest-embutida";

/**
 * Página embutida (D-IF-4): a mesma tela do buffet, sem nada do painel, e um rodapé discreto do iA.Fest. Os links do
 * rodapé abrem em aba própria, nunca dentro do site do buffet.
 * O bloco do conteúdo não estica até o fim da janela: a altura dele é a que o site do buffet dá ao iframe (E2). A classe
 * global iafest-embutida tira a altura de tela cheia das três telas.
 */
export default function PaginaEmbutidaLayout({ children }: { children: ReactNode }) {
  return (
    <PaginaEmbutidaProvider>
      <div id={CONTEUDO} className={`${styles.conteudo} ${CONTEUDO}`}>
        {children}
        <footer className={styles.rodape}>
          <a href="/conheca" target="_blank" rel="noopener">Agenda online por iA.Fest</a>
        </footer>
      </div>
      <AlturaParaOSite alvo={CONTEUDO} />
    </PaginaEmbutidaProvider>
  );
}
