"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import KidmaisBrand from "@/components/layout/KidmaisBrand";
import { MARCA_KIDMAIS, textosMarca, type ContatoPublico, type MarcaPublica } from "@/lib/fechamentos/marca-publica";
import type { RegrasPagamento } from "@/lib/comercial/regras-pagamento";
import styles from "./MarcaPublica.module.css";

const Contexto = createContext<MarcaPublica>(MARCA_KIDMAIS);
const Embutida = createContext(false);

/** Páginas /e/<código>: a navegação entre as telas fica dentro do iframe (/e/...); o resto abre em aba própria. */
export function PaginaEmbutidaProvider({ children }: { children: ReactNode }) {
  return <Embutida.Provider value={true}>{children}</Embutida.Provider>;
}

export function usePaginaEmbutida() {
  return useContext(Embutida);
}

/** Só os endereços /b/<código> usam o provedor; sem ele, as telas continuam com a marca Kidmais. */
export function MarcaPublicaProvider({ nome, pagamento, contato = null, children }: { nome: string; pagamento: RegrasPagamento; contato?: ContatoPublico | null; children: ReactNode }) {
  const valor = useMemo<MarcaPublica>(() => ({ kidmais: false, nome, pagamento, contato }), [nome, pagamento, contato]);
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useMarcaPublica() {
  const marca = useContext(Contexto);
  return useMemo(() => textosMarca(marca), [marca]);
}

/** Cabeçalho do cliente: logo Kidmais no endereço atual; nome da empresa e logo quando disponível nos demais. */
export function MarcaPublicaCabecalho({ subtitle, logo }: { subtitle?: string; logo?: string | null }) {
  const marca = useMarcaPublica();
  if (marca.kidmais) return <KidmaisBrand context="customer" subtitle={subtitle} />;
  return (
    <div className={logo ? styles.comLogo : styles.marca} aria-label={marca.nome}>
      {/* O perfil fornece a imagem como data URL, tal como no cabeçalho da família. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {logo && <img className={styles.logo} src={logo} alt="" />}
      <strong className={styles.nome}>{marca.nome}</strong>
      {subtitle ? <span className={styles.subtitulo}>{subtitle}</span> : null}
    </div>
  );
}
