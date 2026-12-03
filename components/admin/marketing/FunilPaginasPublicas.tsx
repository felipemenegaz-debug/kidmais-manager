'use client';
import type { RespostaFunilPublico } from '@/lib/marketing/funil-publico';
import { larguraBarra, referenciaDasBarras } from '@/lib/marketing/funil-publico-barras';
import { dataBr } from '@/lib/marketing/apresentacao';
import { useMarketing } from './comum';
import { useReconsultaVisitas } from './useReconsultaVisitas';
import styles from './marketing.module.css';

const SELO = { OK: styles.seloAtivo, PARCIAL: styles.seloAlerta, INDISPONIVEL: styles.selo } as const;
const SITUACAO = { OK: 'site medido', PARCIAL: 'site parcial', INDISPONIVEL: 'site indisponível' } as const;
const numero = (n: number | null) => (n === null ? '—' : n.toLocaleString('pt-BR'));

/**
 * Funil das páginas públicas (Umami + banco). Em Resultados, os números do banco também aparecem no restante da tela.
 */
export default function FunilPaginasPublicas({ de, ate, comUnidade, noPainelVisitas = false }: {
  de: string; ate: string; comUnidade: boolean; noPainelVisitas?: boolean;
}) {
  const consulta = new URLSearchParams({ ...(de ? { de } : {}), ...(ate ? { ate } : {}) }).toString();
  const { dados, carregando, falha, recarregar } = useMarketing<RespostaFunilPublico>(`/api/admin/marketing/funil-publico${consulta ? `?${consulta}` : ''}`);
  // A rota do funil agrupa falhas de leitura no mesmo aviso. Limita as tentativas extras ao painel de visitas.
  const leituraFalhou = dados?.ligado && dados.site.aviso === 'Os números do site não puderam ser lidos agora.';
  useReconsultaVisitas(noPainelVisitas && leituraFalhou && !carregando && !falha ? dados : null, recarregar, 2);
  if (noPainelVisitas && !carregando && (falha || dados?.ligado === false)) return <section className={styles.cartao} aria-labelledby="t-funil-publico" data-testid="funil-paginas-publicas">
    <h2 id="t-funil-publico">Funil das páginas públicas</h2>
    <p>—</p>
    <p className={styles.aviso}>{falha ? 'O funil das páginas públicas está indisponível no momento.' : 'A medição do funil das páginas públicas está desligada.'}</p>
  </section>;
  if (!dados || !dados.ligado) return null;
  const referencia = referenciaDasBarras(dados.etapas);
  return <section className={styles.cartao} aria-labelledby="t-funil-publico" data-testid="funil-paginas-publicas">
    <h2 id="t-funil-publico">Funil das páginas públicas <span className={SELO[dados.site.situacao]}>{SITUACAO[dados.site.situacao]}</span></h2>
    <p className={styles.muted}>
      De {dataBr(dados.periodo.de)} a {dataBr(dados.periodo.ate)}{dados.site.desde && dados.site.desde > dados.periodo.de ? ` · site medido desde ${dataBr(dados.site.desde)}` : ''}.
      {comUnidade ? ' Mostra a empresa toda: o site não separa por unidade.' : ''}
    </p>
    {dados.site.aviso && <p className={styles.aviso}>{dados.site.aviso}</p>}
    <ol className={styles.funilPublico}>
      {dados.etapas.map((e) => {
        const site = larguraBarra(e.site, referencia);
        const banco = larguraBarra(e.banco, referencia);
        return <li key={e.etapa}>
          <span className={styles.funilRotulo}>{e.rotulo}</span>
          <span className={styles.funilBarras} aria-hidden="true">
            <span className={styles.funilTrilho}>{site !== null && <span className={styles.funilBarraSite} style={{ width: `${site}%` }} />}</span>
            {e.temBanco && <span className={styles.funilTrilho}>{banco !== null && <span className={styles.funilBarraBanco} style={{ width: `${banco}%` }} />}</span>}
          </span>
          <span className={styles.funilNumeros}>
            <span>Site <strong>{numero(e.site)}</strong></span>
            {e.temBanco && <span>{e.rotuloBanco ?? 'Sistema'} <strong>{numero(e.banco)}</strong></span>}
          </span>
        </li>;
      })}
    </ol>
    <details className={styles.definicoes}>
      <summary>Como estes números são contados</summary>
      <dl>
        <dt>Site</dt><dd>Eventos registrados nas páginas públicas deste buffet. São eventos, não pessoas: duas visitas da mesma família contam duas vezes.</dd>
        <dt>Sistema</dt><dd>O que o sistema registrou: pedidos enviados pela página pública, primeiro aceite da pré-reserva e pedidos com o primeiro comprovante enviado. Quando o site mostra menos que o sistema, vale o sistema (bloqueador de anúncios ou navegador sem script não aparecem no site).</dd>
        <dt>Período</dt><dd>Cada etapa conta pela própria data: um aceite de hoje pode ser de um pedido enviado em outro mês. Por isso as etapas não são uma taxa de conversão.</dd>
        <dt>Comprovantes</dt><dd>O site conta cada envio; o sistema conta cada pedido uma vez, na data do primeiro comprovante.</dd>
        <dt>Sem número</dt><dd>“—” quando a etapa não pôde ser lida ou ainda não existe neste sistema. Nunca é zero.</dd>
      </dl>
    </details>
  </section>;
}
