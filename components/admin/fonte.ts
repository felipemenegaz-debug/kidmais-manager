import localFont from 'next/font/local';

// Inter variável (latin) servida do próprio repositório, sem buscar nada no Google Fonts durante o build.
// A fonte de reserva, com as medidas de antes, fica em components/fontes/fallbacks.css (importado em app/layout.tsx).
export const fonteAdmin = localFont({
    src: [{ path: '../fontes/inter/Inter-latin.woff2', weight: '100 900', style: 'normal' }],
    variable: '--font-admin-inter', display: 'swap',
    adjustFontFallback: false,
    fallback: ['Inter Fallback'],
});
