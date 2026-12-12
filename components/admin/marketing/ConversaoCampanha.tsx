'use client';
import { useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import OrigemPainel from './OrigemPainel';
import type { BlocoLeitura, DetalheConversao, Indicador, ItemSemCampanha, LinhaResultado, ResumoConversao } from '@/lib/marketing/conversao-campanha';
import {
  COLUNAS_MOVIMENTO, COLUNAS_SAFRA, DETALHES_MOVIMENTO, DETALHES_SAFRA, NOTA_SOMA_DAS_LINHAS, TAXA_PRINCIPAL, TAXAS_DETALHE, autoriaTexto, canaisTexto,
  cliquesDoMesmoPeriodo, consultaDosFiltros, devolverFoco, estadoDaCarga, itemTexto, levarAoDetalhe, linksDaTaxa, motivoTexto, nomeDaLinhaConversao, nomeDaOrigemCorrigida,
  partesDaTaxa, semOcorrenciasTexto, semValorTexto, separarPorOcorrencia, somaDasLinhasPassaDoTotal, unidadeTexto, urlConversao, valorComSubtotalTexto, valorDaCelula, valorTexto,
} from '@/lib/marketing/conversao-ui';
import type { TipoColuna } from '@/lib/marketing/conversao-ui';
import { dataBr, reais } from '@/lib/marketing/apresentacao';
import { custoEstimadoPorContrato } from '@/lib/marketing/resultados-ui';
import { EstadoCarga, useMarketing } from './comum';
import { useRecarregarComAtribuicao } from './atribuicao-alterada';
import styles from './marketing.module.css';

type Rotulos = Array<{ codigo: string; rotulo: string }>;
/** Cliques e orçamento da campanha (painel antigo): eventos de divulgação que a conversão não mede. */
export type CliquesCampanha = { chave: string; campanhaId: string | null; nome: string; cliquesLink: number; cliquesWhatsapp: number; orcamentoCentavos: number | null };
type Pedido = { leitura: 'SAFRA' | 'MOVIMENTO'; indicador: string; linha: string; titulo: string };
/** Abre a lista; `origem` é o número clicado, que recebe o foco de volta em "Fechar lista". */
type Abrir = (p: Pedido, origem?: HTMLElement | null) => void;
/** Clique num número: abre a lista do indicador na linha, com o título "rótulo · linha". */
type AoAbrir = (e: MouseEvent<HTMLButtonElement>) => void;

/**
 * Conversão por campanha (F2): dois blocos lidos do módulo único (mesmo JSON do MCP). A tela não soma nem
 * divide nada; cada número abre a lista que o reproduz.
 */
export const AVISO_CONFLITO_CONVERSAO = 'Outra pessoa acabou de registrar a origem. Os números foram atualizados.';

export default function ConversaoCampanha({ consulta, origens, cliques = [], periodoDosCliques = null, editarOrigemContato = false }: {
  consulta: string; origens: Rotulos; cliques?: CliquesCampanha[]; periodoDosCliques?: { de: string; ate: string; unidadeId: string | null } | null;
  /** MARKETING_CAMPANHAS_EDITAR: a origem de CONTATO captado só é gravada com ela (a de negociação é recurso básico do CRM). */
  editarOrigemContato?: boolean;
}) {
  const url = urlConversao(consulta);
  const { dados, dadosDe, falha, carregando, recarregar } = useMarketing<ResumoConversao>(url);
  // Origem corrigida aqui (Para completar os números) ou na fila: a conversão relê a atribuição.
  useRecarregarComAtribuicao(recarregar);
  // A lista aberta pertence a UMA leitura do resumo (URL + lidoEm): resumo recarregado ⇒ a lista antiga some.
  const [aberto, setAberto] = useState<{ pedido: Pedido; leituraDoResumo: string } | null>(null);
  const origemDaLista = useRef<HTMLElement | null>(null);
  // Fable r9: releitura da MESMA consulta (origem salva, Atualizar) mantém os números na tela, marcados como ocupados;
  // a tela de carregamento fica só para a primeira carga e a troca de filtro (outra URL).
  const recarregando = carregando && !falha && dados !== null && dadosDe === url;
  const estado = recarregando ? 'PRONTO' : estadoDaCarga({ url, dadosDe, temDados: dados !== null, falha, carregando });
  // Origem salva em "Para completar os números": anúncio em role="status" e, terminada a releitura, o foco volta ao
  // título da seção (o item corrigido costuma sair da lista e o botão focado some com ele).
  // Conflito (outra pessoa registrou antes) também é anunciado aqui: o item sai da lista e o aviso do painel sumiria com ele.
  const [avisoOrigem, setAvisoOrigem] = useState('');
  const focarLacunas = useRef(false);
  const aoSalvarOrigem = () => { focarLacunas.current = true; setAvisoOrigem('Origem salva.'); };
  const aoConflitoOrigem = () => { focarLacunas.current = true; setAvisoOrigem(AVISO_CONFLITO_CONVERSAO); };
  useEffect(() => {
    if (!focarLacunas.current || carregando || dadosDe !== url) return;
    focarLacunas.current = false;
    (document.getElementById('t-lacunas') ?? document.getElementById('t-conversao'))?.focus();
  }, [carregando, dadosDe, url]);
  if (estado !== 'PRONTO' || !dados) return <EstadoCarga carregando={estado === 'CARREGANDO'} falha={falha} aoTentar={recarregar} />;
  const r = dados;
  const leituraDoResumo = `${dadosDe}|${r.lidoEm}`;
  const abrir: Abrir = (p, origem) => { origemDaLista.current = origem ?? null; setAberto({ pedido: p, leituraDoResumo }); };
  const fechar = () => { setAberto(null); devolverFoco(origemDaLista.current); };
  const pedido = aberto && aberto.leituraDoResumo === leituraDoResumo ? aberto.pedido : null;
  const motivos = r.cobertura.motivos.filter((m) => m.quantidade === null || m.quantidade > 0);
  const ocupado = recarregando || undefined;
  return <>
    <p className={styles.srOnly} role="status">{recarregando ? 'Atualizando os números…' : avisoOrigem}</p>
    <section className={styles.cartao} aria-labelledby="t-conversao" aria-busy={ocupado}>
      <h2 id="t-conversao" tabIndex={-1}>Conversão por campanha</h2>
      <p className={styles.muted}>{r.medidoDesde ? `Medido desde ${dataBr(r.medidoDesde)} · números de hoje` : 'Números de hoje'}, {dataBr(r.filtros.referencia)}</p>
      {!r.medidoDesde && <p className={styles.aviso} role="note"><strong>Medição ausente.</strong> Ainda não há contato registrado, então não há data de início da medição.</p>}
      <div className={styles.info} role="note">
        <p className={styles.semMargem}>Conta só o que foi registrado no sistema.</p>
        {motivos.length > 0 && <details className={styles.definicoes}>
          <summary>O que fica de fora</summary>
          <ul>{motivos.map((m) => <li key={m.codigo}>{motivoTexto(m)}</li>)}</ul>
        </details>}
      </div>
      {!r.permissoes.valores && <p className={styles.aviso} role="note">Valores em reais ocultos: seu acesso nesta empresa não inclui o Financeiro. As contagens continuam completas.</p>}
    </section>
    <Bloco titulo="Quem entrou em contato no período" id="t-safra" descricao="E o que aconteceu com essas pessoas até hoje." bloco={r.safra} origens={origens} abrir={abrir} ocupado={ocupado} />
    <Bloco titulo="Fechado e recebido no período" id="t-movimento" descricao="Contratos e pagamentos com data no período, de contatos de qualquer época." bloco={r.movimento} origens={origens} abrir={abrir} ocupado={ocupado} />
    {pedido && <Detalhe key={`${leituraDoResumo}|${pedido.leitura}|${pedido.indicador}|${pedido.linha}`} consulta={consultaDosFiltros(r.filtros)} pedido={pedido} fechar={fechar} />}
    <Lacunas resumo={r} editarOrigemContato={editarOrigemContato} ocupado={ocupado} aoSalvarOrigem={aoSalvarOrigem} aoConflitoOrigem={aoConflitoOrigem} />
    {cliquesDoMesmoPeriodo(periodoDosCliques, r.filtros) && <Cliques cliques={cliques} movimento={r.movimento} valores={r.permissoes.valores} />}
    {r.correcoesDepoisDoPeriodo.quantidade > 0 && <section className={styles.cartao} aria-labelledby="t-correcoes">
      <h2 id="t-correcoes">Origens corrigidas depois do período</h2>
      <p className={styles.aviso} role="note">{r.correcoesDepoisDoPeriodo.quantidade} correção(ões) registrada(s) depois de {dataBr(r.filtros.ate)}. Os números acima já usam a atribuição corrigida.</p>
      <p className={styles.muted}>{r.correcoesDepoisDoPeriodo.observacao}</p>
      <ul>{r.correcoesDepoisDoPeriodo.itens.map((c) => <li key={c.id}>{dataBr(c.data)}: {nomeDaOrigemCorrigida(c.anterior, origens)} → {nomeDaOrigemCorrigida(c.nova, origens)}{c.motivo ? ` (${c.motivo})` : ''} · por {autoriaTexto(c)}</li>)}</ul>
    </section>}
    <section className={styles.cartao} aria-labelledby="t-contagem">
      <details className={styles.definicoes}>
        <summary id="t-contagem">Como estes números são contados</summary>
        <dl>
          <dt>Contatos</dt><dd>Cada pessoa que entrou em contato no período, acompanhada até hoje: proposta, contrato, cancelamento ou perda.</dd>
          <dt>De onde veio</dt><dd>A campanha ligada ao contato; sem campanha, a origem informada (indicação, Instagram, Google…). “Origem desconhecida” é quando não há como saber: nada é estimado. “Chegou por” é o canal da conversa (site, WhatsApp…) e não muda de onde a pessoa veio.</dd>
          <dt>Fechado e recebido</dt><dd>Propostas, contratos e pagamentos com data no período, de contatos de qualquer época. “Recebido” já desconta estornos e devoluções.</dd>
          <dt>Conversão</dt><dd>Com menos de 10 pessoas na base, só a contagem (“2 de 3”). Cada negociação conta numa linha só; a linha mostra de onde o contato veio, não prova que a campanha causou a venda.</dd>
          <dt>Números de hoje</dt><dd>Os números mostram os registros como estão hoje: ao rever um período passado, valem o valor do contrato e a origem de hoje.</dd>
          <dt>Cliques</dt><dd>Clique no link da campanha e no botão de WhatsApp são contados à parte. Clique não é contato nem conversa.</dd>
        </dl>
        <div className={styles.rodape}>
          <ul>{r.notas.map((n) => <li key={n}>{n}</li>)}</ul>
          <p>Definições: {r.versaoDefinicoes}.</p>
        </div>
      </details>
    </section>
  </>;
}

/** Contagem clicável: só o número; a unidade vai no nome acessível. Zero continua clicável, mais discreto. */
function Numero({ ind, rotulo, nome, aoAbrir }: { ind: Indicador | undefined; rotulo: string; nome: string; aoAbrir: AoAbrir }) {
  if (!ind) return <span className={styles.muted}>sem dados</span>;
  return <button type="button" className={ind.quantidade === 0 ? `${styles.numero} ${styles.zero}` : styles.numero}
    aria-label={`${rotulo} · ${nome}: ${unidadeTexto(ind.unidade, ind.quantidade)}. Ver lista`} onClick={aoAbrir}>{ind.quantidade}</button>;
}

/**
 * Valor em reais clicável (abre a mesma lista da contagem). Quantidade zero: "—", nunca "R$ 0,00". Sem valor conhecido,
 * o botão mostra a contagem e a nota diz por quê. `abaixo`: vai sob uma contagem que já é botão.
 */
function Valor({ ind, rotulo, nome, aoAbrir, abaixo = false }: { ind: Indicador | undefined; rotulo: string; nome: string; aoAbrir: AoAbrir; abaixo?: boolean }) {
  const v = valorDaCelula(ind);
  if (!v) return abaixo ? null : <span className={styles.muted}>—</span>;
  const nota = [abaixo ? null : v.quantidade, v.nota].filter(Boolean).join(' · ');
  const botao = (texto: string) => <button type="button" className={styles.numero} aria-label={`${rotulo} · ${nome}: ${texto}${v.reais ? `, ${v.quantidade}` : ''}. Ver lista`} onClick={aoAbrir}>{texto}</button>;
  return <>
    {abaixo && <br />}
    {v.reais ? botao(v.reais) : !abaixo && botao(v.quantidade)}
    {nota && <small className={styles.muted}><br />{nota}</small>}
  </>;
}

function Celula({ tipo, ind, rotulo, nome, aoAbrir }: { tipo: TipoColuna; ind: Indicador | undefined; rotulo: string; nome: string; aoAbrir: AoAbrir }) {
  if (tipo === 'VALOR') return <Valor ind={ind} rotulo={rotulo} nome={nome} aoAbrir={aoAbrir} />;
  return <>
    <Numero ind={ind} rotulo={rotulo} nome={nome} aoAbrir={aoAbrir} />
    {tipo === 'QUANTIDADE_E_VALOR' && <Valor ind={ind} rotulo={`Valor de ${rotulo.toLowerCase()}`} nome={nome} aoAbrir={aoAbrir} abaixo />}
  </>;
}

function Bloco({ titulo, id, descricao, bloco, origens, abrir, ocupado }: { titulo: string; id: string; descricao: string; bloco: BlocoLeitura; origens: Rotulos; abrir: Abrir; ocupado?: true }) {
  const safra = bloco.leitura === 'SAFRA';
  const colunas = safra ? COLUNAS_SAFRA : COLUNAS_MOVIMENTO;
  const linhas: LinhaResultado[] = [...bloco.linhas, bloco.total];
  const pedir = (indicador: string, l: LinhaResultado, rotulo: string): AoAbrir => (e) =>
    abrir({ leitura: bloco.leitura, indicador, linha: l.chave, titulo: `${rotulo} · ${nomeDaLinhaConversao(l, origens)}` }, e.currentTarget);
  return <section className={styles.cartao} aria-labelledby={id} aria-busy={ocupado}>
    <h2 id={id}>{titulo}</h2>
    <p className={styles.muted}>{descricao}</p>
    {bloco.linhas.length === 0 ? <p className={styles.vazio}>Sem dados no período.</p> : <>
      {safra && <ResumoTotal total={bloco.total} pedir={pedir} />}
      <div className={styles.tabelaWrap}><table className={`${styles.tabela} ${styles.tabelaConversao}`}>
        <thead><tr><th>De onde veio</th>{colunas.map((c) => <th key={c.indicador} className={styles.num}>{c.rotulo}</th>)}
          {safra && <th className={styles.num}>{TAXA_PRINCIPAL.rotulo}</th>}</tr></thead>
        <tbody>{linhas.map((l) => {
          const nome = nomeDaLinhaConversao(l, origens);
          const total = l.tipo === 'TOTAL';
          return <tr key={l.chave} className={total ? styles.linhaTotal : undefined}>
            <td><strong>{nome}</strong>{!total && l.porOndeChegou.length > 0 && <small className={styles.muted}><br />chegou por {canaisTexto(l.porOndeChegou)}</small>}</td>
            {colunas.map((c) => <td key={c.indicador} className={styles.num}>
              <Celula tipo={c.tipo} ind={l.indicadores[c.indicador]} rotulo={c.rotulo} nome={nome} aoAbrir={pedir(c.indicador, l, c.rotulo)} />
            </td>)}
            {safra && <td className={styles.num}><TaxaClicavel taxa={TAXA_PRINCIPAL.taxa} rotulo={TAXA_PRINCIPAL.rotulo} l={l} nome={nome} pedir={pedir} /></td>}
          </tr>;
        })}</tbody>
      </table></div>
      {somaDasLinhasPassaDoTotal(bloco, colunas) && <p className={styles.muted}>{NOTA_SOMA_DAS_LINHAS}</p>}
      <MaisDetalhes bloco={bloco} origens={origens} pedir={pedir} />
    </>}
  </section>;
}

/** Resumo do Total antes da tabela: os mesmos números (e botões) da linha Total. */
function ResumoTotal({ total, pedir }: { total: LinhaResultado; pedir: (indicador: string, l: LinhaResultado, rotulo: string) => AoAbrir }) {
  const ind = total.indicadores;
  return <div className={styles.kpis}>
    <div className={styles.kpi}><span>Contatos</span><strong><Numero ind={ind.contatos} rotulo="Contatos" nome="Total" aoAbrir={pedir('contatos', total, 'Contatos')} /></strong></div>
    <div className={styles.kpi}><span>Com proposta</span><strong><Numero ind={ind.proposta} rotulo="Com proposta" nome="Total" aoAbrir={pedir('proposta', total, 'Com proposta')} /></strong></div>
    <div className={styles.kpi}><span>Fecharam contrato</span><strong><Numero ind={ind.assinaram} rotulo="Fecharam" nome="Total" aoAbrir={pedir('assinaram', total, 'Fecharam')} /></strong>
      <small><Valor ind={ind.contratos} rotulo="Valor dos contratos" nome="Total" aoAbrir={pedir('contratos', total, 'Valor dos contratos')} abaixo /></small></div>
    <div className={styles.kpi}><span>Conversão</span><strong><TaxaClicavel taxa={TAXA_PRINCIPAL.taxa} rotulo={TAXA_PRINCIPAL.rotulo} l={total} nome="Total" pedir={pedir} /></strong><small>de contato a contrato</small></div>
  </div>;
}

type Pedir = (indicador: string, l: LinhaResultado, rotulo: string) => AoAbrir;

/** Valor em reais depois da contagem (" · R$ 800,00"), abrindo a mesma lista; oculto ou ausente continua só texto. */
function ValorEmLinha({ ind, rotulo, nome, aoAbrir }: { ind: Indicador | undefined; rotulo: string; nome: string; aoAbrir: AoAbrir }) {
  const texto = valorComSubtotalTexto(ind);
  if (!texto) return null;
  if (!ind || typeof ind.valorCentavos !== 'number') return <>{` · ${texto}`}</>;
  const valor = reais(ind.valorCentavos);
  const sem = semValorTexto(ind.semValor);
  return <>{` · ${sem ? 'subtotal ' : ''}`}<button type="button" className={styles.numero}
    aria-label={`Valor de ${rotulo.toLowerCase()} · ${nome}: ${valor}${sem ? ' (subtotal)' : ''}, ${unidadeTexto(ind.unidade, ind.quantidade)}. Ver lista`} onClick={aoAbrir}>{valor}</button>{sem ? ` · ${sem}` : ''}</>;
}

/** Taxa como "[2] de [3]": o numerador e o denominador abrem a lista de cada um, na mesma linha. Sem base, "sem dados". */
function TaxaClicavel({ taxa, rotulo, l, nome, pedir }: { taxa: Parameters<typeof linksDaTaxa>[1]; rotulo: string; l: LinhaResultado; nome: string; pedir: Pedir }) {
  const p = partesDaTaxa(l.taxas?.[taxa]);
  if (!p) return <>sem dados</>;
  const [num, den] = linksDaTaxa(l.taxas?.[taxa], taxa, nome);
  const botao = (k: typeof num, n: number) => <button type="button" className={styles.numero} aria-label={k.rotuloAcessivel}
    onClick={(e) => pedir(k.indicador, l, `${rotulo} (${k.papel})`)(e)}>{n}</button>;
  return <>{p.porcentagem ? `${p.porcentagem} (` : ''}{botao(num, p.numerador)} de {botao(den, p.denominador)}{p.porcentagem ? ')' : ''}</>;
}

/**
 * Tudo o que não está na tabela, recolhido. Cada indicador: Total e as linhas com ocorrência, cada número abrindo a
 * sua lista; indicador com total zero entra só na linha "Sem ocorrências".
 */
function MaisDetalhes({ bloco, origens, pedir }: { bloco: BlocoLeitura; origens: Rotulos; pedir: (indicador: string, l: LinhaResultado, rotulo: string) => AoAbrir }) {
  const safra = bloco.leitura === 'SAFRA';
  const itens: ReadonlyArray<{ indicador: string; rotulo: string }> = safra ? DETALHES_SAFRA : DETALHES_MOVIMENTO;
  const { com, sem } = separarPorOcorrencia(itens, bloco.total.indicadores);
  const linhas = [bloco.total, ...bloco.linhas];
  const semTexto = semOcorrenciasTexto(sem);
  return <details className={`${styles.definicoes} ${styles.maisDetalhes}`}>
    <summary>Mais detalhes</summary>
    <ul>
      {com.map((it) => <li key={it.indicador}><strong>{it.rotulo}</strong>
        {linhas.filter((l) => l.tipo === 'TOTAL' || (l.indicadores[it.indicador]?.quantidade ?? 0) > 0).map((l) => {
          const nome = nomeDaLinhaConversao(l, origens);
          const ind = l.indicadores[it.indicador];
          const aoAbrir = pedir(it.indicador, l, it.rotulo);
          return <span key={l.chave} className={styles.itemDetalhe}>{nome}:{' '}
            <Numero ind={ind} rotulo={it.rotulo} nome={nome} aoAbrir={aoAbrir} /><ValorEmLinha ind={ind} rotulo={it.rotulo} nome={nome} aoAbrir={aoAbrir} /></span>;
        })}
      </li>)}
      {safra && TAXAS_DETALHE.map((t) => <li key={t.taxa}><strong>{t.rotulo}</strong>
        {linhas.map((l) => {
          const nome = nomeDaLinhaConversao(l, origens);
          if (!partesDaTaxa(l.taxas?.[t.taxa]) && l.tipo !== 'TOTAL') return null;
          return <span key={l.chave} className={styles.itemDetalhe}>{nome}:{' '}
            <TaxaClicavel taxa={t.taxa} rotulo={t.rotulo} l={l} nome={nome} pedir={pedir} /></span>;
        })}
      </li>)}
    </ul>
    {semTexto && <p>{semTexto}</p>}
  </details>;
}

export function Detalhe({ consulta, pedido, fechar }: { consulta: string; pedido: Pedido; fechar: () => void }) {
  const url = urlConversao(consulta, pedido);
  const { dados, dadosDe, falha, carregando, recarregar } = useMarketing<DetalheConversao>(url);
  // A lista só aparece quando é a resposta da URL pedida agora (indicador trocado ⇒ carregando ou falha).
  const estado = estadoDaCarga({ url, dadosDe, temDados: dados !== null, falha, carregando });
  // A lista fica longe do número clicado: ao montar (abrir ou trocar de indicador, pela `key`), rola o título para a
  // área visível e leva o foco a ele. O estado da carga é anunciado numa região educada.
  const titulo = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => { levarAoDetalhe(titulo.current); }, []);
  const anuncio = estado === 'CARREGANDO' ? 'Carregando a lista…' : estado === 'FALHA' || !dados ? 'Não foi possível carregar a lista.' : `Lista carregada: ${unidadeTexto(dados.unidade, dados.quantidade)}.`;
  return <section className={styles.cartao} aria-labelledby="t-detalhe">
    <div className={styles.acoes}><h2 id="t-detalhe" ref={titulo} tabIndex={-1} className={styles.tituloDetalhe}>{pedido.titulo}</h2><button type="button" className={styles.secundario} onClick={fechar}>Fechar lista</button></div>
    <p className={styles.srOnly} aria-live="polite">{anuncio}</p>
    {estado !== 'PRONTO' || !dados ? <EstadoCarga carregando={estado === 'CARREGANDO'} falha={falha} aoTentar={recarregar} /> : <>
      <p className={styles.muted}>{unidadeTexto(dados.unidade, dados.quantidade)}{dados.valorCentavos !== undefined ? ` · ${valorTexto(dados.valorCentavos)}` : ''}{semValorTexto(dados.semValor) ? ` · ${semValorTexto(dados.semValor)}` : ''}</p>
      {dados.itens.length === 0 ? <p className={styles.vazio}>Sem dados.</p> : <ul>{dados.itens.map((i) => <li key={`${i.tipo}:${i.id}`}>{itemTexto(i, dataBr)}</li>)}</ul>}
    </>}
  </section>;
}

function Lacunas({ resumo, editarOrigemContato, ocupado, aoSalvarOrigem, aoConflitoOrigem }: { resumo: ResumoConversao; editarOrigemContato: boolean; ocupado?: true; aoSalvarOrigem: () => void; aoConflitoOrigem: () => void }) {
  const [aberto, setAberto] = useState<string | null>(null);
  const { semDataDeAssinatura: semData, semCampanha } = resumo.lacunas;
  if (semData.quantidade === 0 && semCampanha.quantidade === 0) return null;
  return <section className={styles.cartao} aria-labelledby="t-lacunas" aria-busy={ocupado}>
    <h2 id="t-lacunas" tabIndex={-1}>Para completar os números</h2>
    {semData.quantidade > 0 && <>
      <h3>Sem data de assinatura ({unidadeTexto('CONTRATO', semData.quantidade)}{semData.valorCentavos !== undefined ? ` · ${valorTexto(semData.valorCentavos)}` : ''}{semValorTexto(semData.semValor) ? ` · ${semValorTexto(semData.semValor)}` : ''})</h3>
      <p className={styles.muted}>Contratos importados sem data de assinatura não entram em nenhum período.</p>
      <ul>{semData.itens.map((i) => <li key={i.id}>{i.nome}{i.valorCentavos !== undefined ? ` · ${valorTexto(i.valorCentavos)}` : ''}</li>)}</ul>
    </>}
    {semCampanha.quantidade > 0 && <>
      <h3>Sem origem informada ({semCampanha.quantidade})</h3>
      <p className={styles.muted}>Informe a origem e, se houver, a campanha. A correção vale na próxima leitura, inclusive para períodos passados.</p>
      <ul>{semCampanha.itens.map((i: ItemSemCampanha) => <li key={i.id}>
        {i.nome} · {dataBr(i.data)}{' '}
        {/* Cartão anonimizado conta, mas não abre editor nem histórico de origem. */}
        {/* Rodada 3 do Astra (P3): o botão segue o que o servidor aceita. Origem de CONTATO pede MARKETING_CAMPANHAS_EDITAR;
            a de negociação (FECHAMENTO) é recurso básico do CRM e continua aberta a qualquer membership. */}
        {i.anonimizado ? <small className={styles.muted}>contato anonimizado a pedido do titular: sem edição de origem</small>
          : i.alvoTipo === 'CONTATO' && !editarOrigemContato ? <small className={styles.muted}>a origem do contato é informada por quem edita campanhas</small> : <>
          <button type="button" className={styles.secundario} onClick={() => setAberto(aberto === i.id ? null : i.id)}>{aberto === i.id ? 'Fechar' : 'Informar origem e campanha'}</button>
          {aberto === i.id && <OrigemPainel alvoTipo={i.alvoTipo} alvoId={i.id} aoSalvar={aoSalvarOrigem} aoConflito={aoConflitoOrigem} />}
        </>}
      </li>)}</ul>
    </>}
  </section>;
}

/** Cliques e custo estimado: o divisor é a MESMA contagem de contratos assinados do bloco "Fechado e recebido no período". */
function Cliques({ cliques, movimento, valores }: { cliques: CliquesCampanha[]; movimento: BlocoLeitura; valores: boolean }) {
  // Sem o Financeiro não há estimativa em reais, mesmo que o orçamento chegue por outra leitura.
  const orcamento = (c: CliquesCampanha) => (valores ? c.orcamentoCentavos : null);
  const linhas = cliques.filter((c) => c.cliquesLink > 0 || c.cliquesWhatsapp > 0 || orcamento(c) !== null);
  if (linhas.length === 0) return null;
  const contratos = (c: CliquesCampanha) => (c.campanhaId ? movimento.linhas.find((l) => l.campanhaId === c.campanhaId)?.indicadores.contratos?.quantidade ?? 0 : 0);
  return <section className={styles.cartao} aria-labelledby="t-cliques">
    <details className={styles.definicoes}>
      <summary id="t-cliques">{valores ? "Cliques e custo estimado" : "Cliques"}</summary>
      <ul>{linhas.map((c) => {
        const o = orcamento(c);
        const custo = o === null ? null : custoEstimadoPorContrato({ orcamentoCentavos: o, contratos: contratos(c) });
        return <li key={c.chave}><strong>{c.nome}</strong>: {c.cliquesLink} cliques no link · {c.cliquesWhatsapp} cliques no WhatsApp{o !== null ? ` · custo por contrato*: ${custo === null ? "—" : reais(custo)}` : ""}</li>;
      })}</ul>
      {valores && <p>* Estimativa: orçamento total da campanha dividido pelos contratos assinados no período (bloco “Fechado e recebido no período”). Não representa gasto realizado.</p>}
    </details>
  </section>;
}
