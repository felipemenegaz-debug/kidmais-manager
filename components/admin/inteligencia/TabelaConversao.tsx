'use client';
import { useState } from 'react';
import { paginar, perguntaDetalheConversao, type TabelaConversaoUI } from './cliente-inteligencia';
import styles from './inteligencia.module.css';

const n = (v: number | null) => (v === null ? '—' : String(v));

/**
 * Tabela da conversão por campanha no Copiloto (rodada 5): TODAS as linhas que vieram em `conversao`, em páginas.
 * Cada linha pede a própria lista pelo mesmo canal da conversa (texto com a chave pública da linha); nada é calculado aqui.
 */
export default function TabelaConversao({ tabela, aoPerguntar }: { tabela: TabelaConversaoUI; aoPerguntar?: (texto: string) => void }) {
  const [pagina, setPagina] = useState(1);
  const pag = paginar(tabela.linhas, pagina);
  return <div className={styles.tabelaConversao} aria-label="Linhas da conversão por campanha">
    <ul className={styles.itens}>
      {pag.itens.map((l) => <li key={l.chave} className={styles.item} data-chave={l.chave}>
        <span className={styles.itemTexto}>
          <strong>{l.rotulo}</strong>
          <small>{l.temSafra ? `Safra: ${n(l.contatos)} contatos, ${n(l.assinaram)} assinaram` : 'Safra: nenhum contato no período'} · Movimento: {n(l.contratosMovimento ?? 0)} contratos</small>
        </span>
        {aoPerguntar && <span className={styles.acoesLinha}>
          {l.temSafra && <button type="button" className={styles.sugestaoCurta} onClick={() => aoPerguntar(perguntaDetalheConversao(l.chave, 'safra', 'contatos', tabela.de, tabela.ate))}>Ver contatos</button>}
          {l.temMovimento && <button type="button" className={styles.sugestaoCurta} onClick={() => aoPerguntar(perguntaDetalheConversao(l.chave, 'movimento', 'contratos', tabela.de, tabela.ate))}>Ver contratos</button>}
        </span>}
      </li>)}
    </ul>
    {pag.paginas > 1 && <nav className={styles.paginacao} aria-label="Páginas da tabela">
      <button type="button" className={styles.botaoDiscreto} disabled={pag.pagina <= 1} onClick={() => setPagina(pag.pagina - 1)}>Anterior</button>
      <span role="status">Página {pag.pagina} de {pag.paginas} · {tabela.linhas.length} linhas</span>
      <button type="button" className={styles.botaoDiscreto} disabled={pag.pagina >= pag.paginas} onClick={() => setPagina(pag.pagina + 1)}>Próxima</button>
    </nav>}
  </div>;
}
