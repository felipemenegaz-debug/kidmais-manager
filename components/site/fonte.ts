import localFont from 'next/font/local';

// Fontes do site servidas do próprio repositório (components/fontes), sem buscar nada no Google Fonts durante o build.
// São os mesmos arquivos latin que o next/font/google baixava: Bricolage Grotesque variável (eixos opsz e wght) e
// Figtree variável, declarada nos pesos 400, 500 e 600 como antes. Licença OFL ao lado de cada arquivo.
// As fontes de reserva, com as medidas de antes, ficam em components/fontes/fallbacks.css (importado em app/layout.tsx).
// O next/font exige valores literais aqui: não trocar por constantes nem por map().
export const fonteTitulo = localFont({
    src: [{ path: '../fontes/bricolage-grotesque/BricolageGrotesque-latin.woff2', weight: '200 800', style: 'normal' }],
    variable: '--font-site-display',
    display: 'swap',
    declarations: [{ prop: 'font-stretch', value: '100%' }],
    adjustFontFallback: false,
    fallback: ['Bricolage Grotesque Fallback'],
});
export const fonteTexto = localFont({
    src: [
        { path: '../fontes/figtree/Figtree-latin.woff2', weight: '400', style: 'normal' },
        { path: '../fontes/figtree/Figtree-latin.woff2', weight: '500', style: 'normal' },
        { path: '../fontes/figtree/Figtree-latin.woff2', weight: '600', style: 'normal' },
    ],
    variable: '--font-site-body',
    display: 'swap',
    adjustFontFallback: false,
    fallback: ['Figtree Fallback'],
});
