'use client';
import FilaComercial from './FilaComercial';
import Link from 'next/link';
import RelatorioFunil from '../oportunidades/RelatorioFunil';
import {finsDeSemanaLivres} from '@/lib/marketing/resultados-ui';
import ConversaoCampanha from './ConversaoCampanha';
import FunilPaginasPublicas from './FunilPaginasPublicas';
import { useState } from 'react';
import type { PainelMarketing, LinhaPainel } from '@/lib/marketing/metricas';
import type { OpcaoOrigem } from '@/lib/marketing/origens';
import type { SugestaoDatas } from '@/lib/marketing/sugestoes';
import { dataBr } from '@/lib/marketing/apresentacao';
import { AtribuicaoExplicada } from './AtribuicaoExplicada';
import { CabecalhoMarketing, EstadoCarga, useMarketing } from './comum';
import { useRecarregarComAtribuicao } from './atribuicao-alterada';
import { ORIGEM_ANUNCIO_META, ROTULO_ANUNCIO_META } from '@/lib/marketing/origem-anuncio';
import styles from './marketing.module.css';

type Dados = {
  hoje: string; painel: PainelMarketing; unidades: Array<{ id: string; nome: string }>; origens: OpcaoOrigem[];
  campanhas: Array<{ id: string; nome: string; status: string }>; sugestoes: SugestaoDatas; capacidades: string[];
};

const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

function nomeDaLinha(l: LinhaPainel, origens: OpcaoOrigem[]) {
  if (l.campanhaId) return l.campanhaNome ?? 'Campanha';
  if (l.origemCodigo === 'SEM_REGISTRO') return 'Origem não registrada';
  if (l.origemCodigo === 'DESCONHECIDA') return 'Desconhecida (sem evidência)';
  if (l.origemCodigo === ORIGEM_ANUNCIO_META) return ROTULO_ANUNCIO_META;
  return origens.find((o) => o.codigo === l.origemCodigo)?.rotulo ?? l.origemCodigo ?? '—';
}

export default function MarketingVisao() {
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const [unidadeId, setUnidadeId] = useState('');
  const consulta = new URLSearchParams({ ...(de ? { de } : {}), ...(ate ? { ate } : {}), ...(unidadeId ? { unidadeId } : {}) }).toString();
  const urlResumo = `/api/admin/marketing/resumo${consulta ? `?${consulta}` : ''}`;
  const { dados, dadosDe, falha, carregando, recarregar } = useMarketing<Dados>(urlResumo);
  // Origem ou campanha salva na fila ou na conversão: o resumo (cliques e orçamento por campanha) relê junto.
  useRecarregarComAtribuicao(recarregar);
  const p = dados?.painel;
  return <main className={styles.pagina}>
    <CabecalhoMarketing titulo="Resultados" descricao="Veja de onde vieram os contatos e o que cada campanha rendeu." acao={<Link className={styles.secundario} href="/admin/marketing/campanhas">Campanhas</Link>} />
    <form className={styles.filtros} onSubmit={(e) => e.preventDefault()} aria-label="Filtros do período">
      <label>De<input type="date" value={de || p?.periodo.de || ''} onChange={(e) => setDe(e.target.value)} /></label>
      <label>Até<input type="date" value={ate || p?.periodo.ate || ''} onChange={(e) => setAte(e.target.value)} /></label>
      {dados && dados.unidades.length > 0 && <label>Unidade<select value={unidadeId} onChange={(e) => setUnidadeId(e.target.value)}>
        <option value="">Todas</option>{dados.unidades.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
      </select></label>}
    </form>
    <EstadoCarga carregando={carregando && !dados} falha={falha} aoTentar={recarregar} />
    {dados && p && <>
      <ConversaoCampanha consulta={consulta} origens={dados.origens} periodoDosCliques={dadosDe === urlResumo ? p.periodo : null} cliques={p.linhas.map((l) => ({ chave: l.chave, campanhaId: l.campanhaId, nome: nomeDaLinha(l, dados.origens), cliquesLink: l.cliquesLink, cliquesWhatsapp: l.cliquesWhatsapp, orcamentoCentavos: l.orcamentoCentavos }))}
        editarOrigemContato={dados.capacidades.includes('MARKETING_CAMPANHAS_EDITAR')} />
    </>}
    <FilaComercial recolhivel />
    {dados && p && <>
      <section className={styles.cartao} aria-label="Atribuição"><AtribuicaoExplicada /></section>
      <RelatorioFunil consulta={consulta} origens={dados.origens}/>
      <FunilPaginasPublicas de={de} ate={ate} comUnidade={Boolean(unidadeId)}/>
      <section className={styles.cartao} aria-labelledby="t-datas">
        <h2 id="t-datas">Datas vagas para divulgar <span className={styles.selo}>sugestão</span></h2>
        <p className={styles.muted}>Lido da agenda atual{dados.sugestoes.escopo === 'EMPRESA' && unidadeId ? ' (agenda da empresa: esta unidade não tem agenda própria)' : ''}. Nada é reservado, bloqueado ou precificado por aqui.</p>
        {!dados.sugestoes.disponivel ? <p className={styles.vazio}>{dados.sugestoes.motivo}</p>
          : dados.sugestoes.datas.length === 0 ? <p className={styles.vazio}>{dados.sugestoes.motivo ?? 'Nenhuma data livre nos próximos dias.'}</p>
            : <ul className={styles.datas}>{finsDeSemanaLivres(dados.sugestoes.datas).map(fds=><li key={fds[0].data} data-fds="true">{fds.map(d=>DIAS[d.diaSemana]+' '+dataBr(d.data)).join(' · ')} <Link href={'/admin/marketing/campanhas?data='+fds[0].data}>Divulgar esta data</Link></li>)}</ul>}

      </section>
    </>}
  </main>;
}

