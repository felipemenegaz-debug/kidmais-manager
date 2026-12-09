import styles from "./pagina-embutida.module.css";

/**
 * 404 da página embutida: o buffet recusado, o aviso do proxy ausente ou a empresa legada caem aqui, dentro das três
 * telas. Diferente da 404 global, não tem nenhum link (nem do painel, nem de navegação do App Router): uma navegação
 * cliente a partir daqui manteria a permissão de iframe do documento e levaria o painel para dentro do site de outro.
 */
export default function NaoEncontradaEmbutida() {
  return (
    <main className={styles.naoEncontrada}>
      <h1>Página indisponível</h1>
      <p>Esta agenda não está disponível agora.</p>
    </main>
  );
}
