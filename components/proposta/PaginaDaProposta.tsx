import type { ReactNode } from "react";
import FundoFesta from "@/components/site/FundoFesta";
import { PausaGlobal } from "@/components/site/PausaGlobal";
import { fonteTexto, fonteTitulo } from "@/components/site/fonte";
import type { MarcaDoTopo } from "@/lib/convites/marca-do-topo";
import styles from "./PropostaCliente.module.css";

/**
 * Moldura da página da proposta no visual da iA.Fest, igual à do fechamento público: fundo animado, topo com a logo do
 * buffet e a pausa única. Sem marca (empresa não lida), o topo fica neutro e a página abre do mesmo jeito.
 */
export default function PaginaDaProposta({ marca, assinatura = "Proposta", children }: { marca: MarcaDoTopo | null; assinatura?: string; children: ReactNode }) {
  return (
    <main className={`${styles.pagina} ${fonteTexto.variable} ${fonteTitulo.variable}`} data-site-venda>
      <FundoFesta />
      <div className={styles.casca}>
        <header className={styles.topo}>
          <div className={styles.buffet}>
            {/* data: URL do logo do buffet (lib/convites/logo-buffet), sem otimização do next/image. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {marca?.logo ? <img className={styles.logo} src={marca.logo} alt="" /> : null}
            <div className={styles.nomes}>
              {marca ? <strong className={styles.nomeBuffet}>{marca.nome}</strong> : null}
              <span className={styles.assinatura}>{assinatura} · iA.Fest</span>
            </div>
          </div>
          <PausaGlobal classe={styles.pausa} classeTexto={styles.pausaTexto} />
        </header>
        {children}
      </div>
    </main>
  );
}
