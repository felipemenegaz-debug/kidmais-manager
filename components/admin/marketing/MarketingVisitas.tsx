'use client';

import { useState, type FormEvent } from 'react';
import type { RespostaVisitas } from '@/lib/marketing/visitas-publico';
import { dataBr } from '@/lib/marketing/apresentacao';
import FunilPaginasPublicas from './FunilPaginasPublicas';
import { CabecalhoMarketing, EstadoCarga, useMarketing } from './comum';
import { useReconsultaVisitas } from './useReconsultaVisitas';
import styles from './marketing.module.css';
import visitas from './visitas.module.css';

type Blocos = Extract<RespostaVisitas, { ligado: true }>['blocos'];
const numero = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const comSinal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const INDICADORES = [
  { id: 'visitantes', rotulo: 'Visitantes', escala: 1, unidade: '', unidadeVariacao: '' },
  { id: 'visitas', rotulo: 'Visitas', escala: 1, unidade: '', unidadeVariacao: '' },
  { id: 'rejeicao', rotulo: 'Taxa de rejeição', escala: 100, unidade: '%', unidadeVariacao: ' p.p.' },
  { id: 'tempoMedio', rotulo: 'Tempo médio', escala: 1, unidade: ' s', unidadeVariacao: ' s' },
] as const;

function Resumo({ bloco }: { bloco: Blocos['resumo'] }) {
  return <section className={styles.cartao}>
    <h2>Resumo</h2>
    <div className={styles.kpis}>
      {INDICADORES.map(({ id, rotulo, escala, unidade, unidadeVariacao }) => {
        const valor = bloco.dados?.atual[id] ?? null;
        const delta = bloco.dados?.variacao?.[id] ?? null;
        return <div className={styles.kpi} key={id}>
          <span>{rotulo}</span>
          <strong>{valor === null ? '—' : numero.format(valor * escala) + unidade}</strong>
          {delta !== null && <small>{comSinal.format(delta * escala)}{unidadeVariacao} em relação ao período anterior</small>}
        </div>;
      })}
    </div>
    {bloco.aviso && <p className={styles.aviso}>{bloco.aviso}</p>}
  </section>;
}

function VisitasPorDia({ bloco }: { bloco: Blocos['porDia'] }) {
  const dias = bloco.dados;
  const maximo = Math.max(1, ...(dias ?? []).map((dia) => dia.visitas));
  return <section className={styles.cartao}>
    <h2>Visitas por dia</h2>
    {dias === null ? <p>—</p> : <div className={visitas.grafico}>
      <ol className={visitas.dias}>
        {dias.map(({ data, visitas: total }) => {
          const rotulo = dataBr(data);
          return <li key={data} title={rotulo + ' · ' + numero.format(total) + ' visitas'}>
            <span className={styles.srOnly}>{rotulo} — {numero.format(total)} visitas</span>
            <strong aria-hidden="true">{numero.format(total)}</strong>
            <div className={visitas.trilho} aria-hidden="true"><div className={visitas.barra} style={{ height: (100 * total / maximo) + '%' }} /></div>
            <span aria-hidden="true">{rotulo.slice(0, 5)}</span>
          </li>;
        })}
      </ol>
    </div>}
    {bloco.aviso && <p className={styles.aviso}>{bloco.aviso}</p>}
  </section>;
}

function Ranking({ titulo, bloco }: { titulo: string; bloco: Blocos['paginas'] }) {
  return <section className={styles.cartao}>
    <h2>{titulo}</h2>
    {bloco.dados === null ? <p>—</p> : bloco.dados.length === 0 ? <p className={styles.muted}>Sem registros no período.</p>
      : <ul className={visitas.ranking}>{bloco.dados.map(({ rotulo, total }) =>
        <li key={rotulo}><span>{rotulo}</span><strong>{numero.format(total)}</strong></li>,
      )}</ul>}
    {bloco.aviso && <p className={styles.aviso}>{bloco.aviso}</p>}
  </section>;
}

export default function MarketingVisitas({ avisoDesligado }: { avisoDesligado: string }) {
  const [modo, setModo] = useState('30');
  const [consulta, setConsulta] = useState('dias=30');
  const [versaoFunil, setVersaoFunil] = useState(0);
  const url = '/api/admin/marketing/visitas?' + consulta;
  const { dados, dadosDe, falha, carregando, recarregar } = useMarketing<RespostaVisitas>(url);
  const painel = dados?.ligado ? dados : null;
  const atual = dadosDe === url && !falha ? painel : null;
  useReconsultaVisitas(atual?.aguardaCota && !carregando ? atual : null, recarregar);

  function atualizar() {
    setVersaoFunil((versao) => versao + 1);
    recarregar();
  }

  function aplicar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const campos = new FormData(e.currentTarget);
    const parametros = modo === 'customizado'
      ? new URLSearchParams({ de: String(campos.get('de')), ate: String(campos.get('ate')) })
      : new URLSearchParams({ dias: modo });
    setConsulta(parametros.toString());
  }

  if (dados?.ligado === false && dadosDe === url && !falha) {
    return <main className={styles.pagina}><p className={styles.muted}>{avisoDesligado}</p></main>;
  }
  return <main className={styles.pagina}>
    <CabecalhoMarketing titulo="Site e visitas" descricao="Veja como as pessoas chegam ao site público e quais páginas acessam."
      acao={atual && <button type="button" className={styles.secundario} disabled={carregando} onClick={atualizar}>Atualizar dados</button>} />
    <form className={styles.filtros} onSubmit={aplicar}>
      <label>Período
        <select value={modo} onChange={(e) => setModo(e.target.value)}>
          <option value="7">Últimos 7 dias</option>
          <option value="30">Últimos 30 dias</option>
          <option value="90">Últimos 90 dias</option>
          <option value="customizado">Personalizado</option>
        </select>
      </label>
      {modo === 'customizado' && <>
        <label>De<input type="date" name="de" required defaultValue={painel?.periodo.de} /></label>
        <label>Até<input type="date" name="ate" required defaultValue={painel?.periodo.ate} /></label>
      </>}
      <button type="submit" className={styles.secundario}>Aplicar</button>
    </form>
    <EstadoCarga carregando={carregando} falha={falha} aoTentar={recarregar} />
    {atual && <>
      <p className={styles.muted}>O site público é medido desde {dataBr(atual.medicaoDesde)}.</p>
      {atual.aviso && <p className={styles.info}>{atual.aviso}</p>}
      <Resumo bloco={atual.blocos.resumo} />
      <VisitasPorDia bloco={atual.blocos.porDia} />
      <div className={styles.grade2}>
        <Ranking titulo="Páginas mais vistas" bloco={atual.blocos.paginas} />
        <Ranking titulo="De onde vieram" bloco={atual.blocos.origens} />
        <Ranking titulo="Aparelho" bloco={atual.blocos.aparelhos} />
        <Ranking titulo="Cidades" bloco={atual.blocos.cidades} />
      </div>
      {atual.desde && <FunilPaginasPublicas key={`${consulta}:${atual.desde}:${atual.periodo.ate}:${versaoFunil}`} de={atual.desde} ate={atual.periodo.ate} comUnidade={false} noPainelVisitas />}
    </>}
  </main>;
}
