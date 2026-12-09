import type { ReactNode } from "react";
import { PaginaEmbutidaProvider } from "@/components/fechamento/MarcaPublica";
import styles from "./pagina-embutida.module.css";

/**
 * Página embutida (D-IF-4): a mesma tela do buffet, sem nada do painel, e um rodapé discreto do iA.Fest. Os links do
 * rodapé abrem em aba própria, nunca dentro do site do buffet.
 */
export default function PaginaEmbutidaLayout({ children }: { children: ReactNode }) {
  return (
    <PaginaEmbutidaProvider>
      {children}
      <footer className={styles.rodape}>
        <a href="/conheca" target="_blank" rel="noopener">Agenda online por iA.Fest</a>
      </footer>
    </PaginaEmbutidaProvider>
  );
}
