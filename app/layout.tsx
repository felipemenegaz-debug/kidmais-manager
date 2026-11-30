import type { Metadata } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import "./globals.css";
import "@/components/fontes/fallbacks.css";
import "@/components/site/tokens-publicos.css";
import InstalarGuardiaoHistorico from "@/components/InstalarGuardiaoHistorico";
import ObservadorDeRota from "@/components/ObservadorDeRota";

// Geist e Geist Mono variáveis (latin) servidas do próprio repositório, sem buscar nada no Google Fonts durante o build.
// As fontes de reserva, com as medidas de antes, ficam em components/fontes/fallbacks.css.
const geistSans = localFont({
  src: [{ path: "../components/fontes/geist/Geist-latin.woff2", weight: "100 900", style: "normal" }],
  variable: "--font-geist-sans",
  display: "swap",
  adjustFontFallback: false,
  fallback: ["Geist Fallback"],
});

const geistMono = localFont({
  src: [{ path: "../components/fontes/geist-mono/GeistMono-latin.woff2", weight: "100 900", style: "normal" }],
  variable: "--font-geist-mono",
  display: "swap",
  adjustFontFallback: false,
  fallback: ["Geist Mono Fallback"],
});

export const metadata: Metadata = {
  title: "Kidmais Manager",
  description: "Gestão de clientes, festas e disponibilidade da Kidmais.",
  // Mesmo <link rel="icon" href="/favicon.ico" sizes="any"> de antes (arquivo agora em public/), declarado aqui para
  // que os endereços públicos de outras empresas (/b/<código>) possam substituí-lo por um ícone neutro.
  icons: { icon: [{ url: "/favicon.ico", sizes: "any" }] },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="pt-BR"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col"><InstalarGuardiaoHistorico /><ObservadorDeRota />{children}</body>
    </html>
  );
}
