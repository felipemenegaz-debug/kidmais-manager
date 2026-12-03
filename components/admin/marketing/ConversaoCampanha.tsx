'use client';
import { useEffect, useRef, useState } from 'react';
import OrigemPainel from './OrigemPainel';
import type { BlocoLeitura, DetalheConversao, ItemSemCampanha, LinhaResultado, ResumoConversao } from '@/lib/marketing/conversao-campanha';
import {
  COLUNAS_MOVIMENTO, COLUNAS_SAFRA, SECOES_MOVIMENTO, SECOES_SAFRA, TAXAS_SAFRA, TEXTO_SEM_PERMISSAO, autoriaTexto, canaisTexto, celulaTexto,
  cliquesDoMesmoPeriodo, consultaDosFiltros, devolverFoco, estadoDaCarga, itemTexto, levarAoDetalhe, linksDaTaxa, nomeDaLinhaConversao, semValorTexto, taxaTexto, unidadeTexto, urlConversao, valorComSubtotalTexto, valorTexto,
} from '@/lib/marketing/conversao-ui';
import { dataBr, reais } from '@/lib/marketing/apresentacao';
import { custoEstimadoPorContrato } from '@/lib/marketing/resultados-ui';
import { EstadoCarga, useMarketing } from './comum';
import styles from './marketing.module.css';

type Rotulos = Array<{ codigo: string; rotulo: string }>;
/** Cliques e orçamento da campanha (painel antigo): eventos de divulgação que a conversão não mede. */
export type CliquesCampanha = { chave: string; campanhaId: string | null; nome: string; cliquesLink: number; cliquesWhatsapp: number; orcamentoCentavos: number | null };
type Pedido = { leitura: 'SAFRA' | 'MOVIMENTO'; indicador: string; linha: string; titulo: string };
/** Abre a lista; `origem` é o número clicado, que recebe o foco de volta em "Fechar lista". */
type Abrir = (p: Pedido, origem?: HTMLElement | null) => void;

/**
 * Conversão por campanha (F2): dois blocos lidos do módulo único (mesmo JSON do MCP). A tela não soma nem
 * divide nada; cada número abre a lista que o reproduz.
 */
export default function ConversaoCampanha({ consulta, origens, cliques = [], periodoDosCliques = null }: {
  consulta: string; origens: Rotulos; cliques?: CliquesCampanha[]; periodoDosCliques?: { de: string; ate: string; unidadeId: string | null } | null;
}) {
  const url = urlConversao(consulta);
  const { dados, dadosDe, falha, carregando, recarregar } = useMarketing<ResumoConversao>(url);
  // Rodada 2 (classe 6): a lista aberta pertence a UMA leitura do resumo (URL + lidoEm). Resumo recarregado (filtro
  // trocado ou origem corrigida) ⇒ a lista antiga deixa de valer e some, em vez de ficar com números de outra leitura.
  const [aberto, setAberto] = useState<{ pedido: Pedido; leituraDoResumo: string } | null>(null);
  const origemDaLista = useRef<HTMLElement | null>(null);
  const estado = estadoDaCarga({ url, dadosDe, temDados: dados !== null, falha, carregando });
  if (estado !== 'PRONTO' || !dados) return <EstadoCarga carregando={estado === 'CARREGANDO'} falha={falha} aoTentar={recarregar} />;
  const r = dados;
  const leituraDoResumo = `${dadosDe}|${r.lidoEm}`;
  const abrir: Abrir = (p, origem) => { origemDaLista.current = origem ?? null; setAberto({ pedido: p, leituraDoResumo }); };
  const fechar = () => { setAberto(null); devolverFoco(origemDaLista.current); };
  const pedido = aberto && aberto.leituraDoResumo === leituraDoResumo ? aberto.pedido : null;
  return <>
    <section className={styles.cartao} aria-labelledby="t-conversao">
      <h2 id="t-conversao">Conversão por campanha</h2>
      <p className={styles.muted}>
        Universo: {r.universo}. {r.medidoDesde ? `Medido desde ${dataBr(r.medidoDesde)}.` : ''} Situação de hoje ({dataBr(r.filtros.referencia)}): os números refletem o estado atual dos registros.
      </p>
      {!r.medidoDesde && <p className={styles.aviso} role="note"><strong>Medição ausente.</strong> Ainda não há contato registrado: não há início de medição e negociações sem origem ficam em “origem não registrada”.</p>}
      <div className={styles.aviso} role="note"><strong>Cobertura sempre parcial.</strong> Estes números contam só o que foi registrado no sistema; o que ficou fora está abaixo.<ul>
        {r.cobertura.motivos.filter((m) => m.quantidade === null || m.quantidade > 0).map((m) => <li key={m.codigo}>{m.quantidade === null ? '' : `${m.quantidade} · `}{m.descricao}</li>)}
      </ul></div>
      {!r.permissoes.valores && <p className={styles.aviso} role="note">Valores em reais ocultos: seu acesso nesta empresa não inclui o Financeiro. As contagens continuam completas.</p>}
    </section>
    <Bloco titulo="Contatos que entraram no período" id="t-safra" descricao="Pessoas cujo contato foi registrado no período, acompanhadas até hoje." bloco={r.safra} origens={origens} abrir={abrir} />
    <Bloco titulo="O que aconteceu no período" id="t-movimento" descricao="Fatos com data no período, de contatos de qualquer época." bloco={r.movimento} origens={origens} abrir={abrir} />
    {pedido && <Detalhe key={`${leituraDoResumo}|${pedido.leitura}|${pedido.indicador}|${pedido.linha}`} consulta={consultaDosFiltros(r.filtros)} pedido={pedido} fechar={fechar} />}
    <Lacunas resumo={r} aoSalvar={recarregar} />
    {cliquesDoMesmoPeriodo(periodoDosCliques, r.filtros) && <Cliques cliques={cliques} movimento={r.movimento} />}
    {r.correcoesDepoisDoPeriodo.quantidade > 0 && <section className={styles.cartao} aria-labelledby="t-correcoes">
      <h2 id="t-correcoes">Atribuições corrigidas depois do período</h2>
      <p className={styles.aviso} role="note">{r.correcoesDepoisDoPeriodo.quantidade} correção(ões) registrada(s) depois de {dataBr(r.filtros.ate)}. Os números acima já usam a atribuição corrigida.</p>
      <p className={styles.muted}>{r.correcoesDepoisDoPeriodo.observacao}</p>
      <ul>{r.correcoesDepoisDoPeriodo.itens.map((c) => <li key={c.id}>{dataBr(c.data)}: {c.anterior.campanhaNome ?? c.anterior.origemCodigo} → {c.nova.campanhaNome ?? c.nova.origemCodigo}{c.motivo ? ` (${c.motivo})` : ''} · por {autoriaTexto(c)}</li>)}</ul>
    </section>}
    <section className={styles.cartao} aria-labelledby="t-contagem">
      <details className={styles.definicoes}>
        <summary id="t-contagem">Como estes números são contados</summary>
        <dl>
          <dt>Estado atual</dt><dd>Os números refletem o estado atual dos registros; reler um período passado mostra os fatos daquele período como estão registrados hoje (valor vigente do contrato, atribuição vigente, pessoa identificada hoje).</dd>
          <dt>Como conheceu</dt><dd>A origem registrada no contato ou na negociação (indicação, Instagram, Google…). “Desconhecida” é só quando não há evidência; nada é estimado.</dd>
          <dt>Por onde chegou</dt><dd>O canal de atendimento por onde o contato falou com o buffet (site, WhatsApp…). Aparece abaixo do nome da linha e não muda a atribuição.</dd>
          <dt>Campanha</dt><dd>A divulgação vinculada ao contato. Quem tem campanha conta na linha da campanha; sem campanha, conta pela origem.</dd>
          <dt>Contatos que entraram</dt><dd>Cada pessoa com contato registrado no período, acompanhada até hoje (proposta, contrato, cancelamento, perda). Uma pessoa em aberto tem alguma oportunidade ainda aberta.</dd>
          <dt>O que aconteceu</dt><dd>Propostas, contratos assinados, cancelamentos e recebimentos com data no período, de contatos de qualquer época.</dd>
          <dt>Taxas</dt><dd>Com menos de 10 na base, só a contagem aparece (por exemplo “2 de 3”).</dd>
          <dt>Atribuição</dt><dd>Toque único: cada oportunidade conta para uma só linha, pela atribuição vigente hoje. Registra de onde o contato veio; não prova que a campanha causou a venda.</dd>
          <dt>Cliques</dt><dd>Clique no link da campanha e no botão de WhatsApp são eventos separados. Clique não é contato nem conversa.</dd>
        </dl>
        <ul>{r.notas.map((n) => <li key={n}>{n}</li>)}</ul>
        <p>Definições: {r.versaoDefinicoes}.</p>
      </details>
    </section>
  </>;
}

function Bloco({ titulo, id, descricao, bloco, origens, abrir }: { titulo: string; id: string; descricao: string; bloco: BlocoLeitura; origens: Rotulos; abrir: Abrir }) {
  const safra = bloco.leitura === 'SAFRA';
  const colunas = safra ? COLUNAS_SAFRA : COLUNAS_MOVIMENTO;
  const linhas: LinhaResultado[] = [...bloco.linhas, bloco.total];
  return <section className={styles.cartao} aria-labelledby={id}>
    <h2 id={id}>{titulo}</h2>
    <p className={styles.muted}>{descricao}</p>
    {bloco.linhas.length === 0 ? <p className={styles.vazio}>Sem dados no período.</p> : <div className={styles.tabelaWrap}><table className={styles.tabela}>
      <thead><tr><th>Campanha ou origem</th>{colunas.map((c) => <th key={c.indicador} className={styles.num}>{c.rotulo}</th>)}
        {safra && TAXAS_SAFRA.map((t) => <th key={t.taxa} className={styles.num}>{t.rotulo}</th>)}</tr></thead>
      <tbody>{linhas.map((l) => {
        const nome = nomeDaLinhaConversao(l, origens);
        return <tr key={l.chave}>
          <td><strong>{nome}</strong>{l.porOndeChegou.length > 0 && <small className={styles.muted}><br />chegou por {canaisTexto(l.porOndeChegou)}</small>}</td>
          {colunas.map((c) => {
            const t = celulaTexto(l.indicadores[c.indicador]);
            return <td key={c.indicador} className={styles.num}>
              <button type="button" className={styles.numero} aria-label={`${c.rotulo} · ${nome}: ${t.quantidade}. Ver lista`}
                onClick={(e) => abrir({ leitura: bloco.leitura, indicador: c.indicador, linha: l.chave, titulo: `${c.rotulo} · ${nome}` }, e.currentTarget)}>{t.quantidade}</button>
              {t.valor && <small className={t.valor === TEXTO_SEM_PERMISSAO ? styles.indisponivel : styles.muted}><br />{t.valor}</small>}
              {t.semValor && <small className={styles.muted}><br />{t.semValor}</small>}
            </td>;
          })}
          {safra && TAXAS_SAFRA.map((t) => {
            // Taxa clicável: dois links curtos com a contagem ("ver os 3" e "ver os 4") abrem a lista do numerador e a do
            // denominador (os mesmos indicadores da tabela); o nome acessível diz qual é qual.
            const links = linksDaTaxa(l.taxas?.[t.taxa], t.taxa, nome);
            return <td key={t.taxa} className={styles.num}>{taxaTexto(l.taxas?.[t.taxa])}{links.length > 0 && <small className={styles.muted}><br />
              {links.map((k, i) => <span key={k.papel}>{i > 0 ? ' · ' : ''}<button type="button" className={styles.numero} aria-label={k.rotuloAcessivel}
                onClick={(e) => abrir({ leitura: bloco.leitura, indicador: k.indicador, linha: l.chave, titulo: `${t.rotulo} (${k.papel}) · ${nome}` }, e.currentTarget)}>{k.texto}</button></span>)}
            </small>}</td>;
          })}
        </tr>;
      })}</tbody>
    </table></div>}
    {bloco.linhas.length > 0 && (safra ? SECOES_SAFRA : SECOES_MOVIMENTO).map((sec) => <Secao key={sec.indicador} rotulo={sec.rotulo} leitura={bloco.leitura} indicador={sec.indicador} bloco={bloco} origens={origens} abrir={abrir} />)}
  </section>;
}

/**
 * Seção expansível com a sua própria lista (rodada 1 do Astra, P2-b): a contagem de cada linha vem do módulo e cada uma
 * abre a lista que a reproduz (o mesmo detalhe dos números da tabela).
 */
function Secao({ rotulo, leitura, indicador, bloco, origens, abrir }: { rotulo: string; leitura: 'SAFRA' | 'MOVIMENTO'; indicador: string; bloco: BlocoLeitura; origens: Rotulos; abrir: Abrir }) {
  const total = celulaTexto(bloco.total.indicadores[indicador]);
  const valorTotal = valorComSubtotalTexto(bloco.total.indicadores[indicador]);
  return <details className={styles.definicoes}>
    <summary>{rotulo}: {total.quantidade}{valorTotal ? ` · ${valorTotal}` : ''}</summary>
    <ul>{[...bloco.linhas, bloco.total].map((l) => {
      const nome = nomeDaLinhaConversao(l, origens);
      const t = celulaTexto(l.indicadores[indicador]);
      // Rodada 3: por linha, o valor com subtotal e a contagem sem valor (antes só o valor, sem dizer que era parcial).
      const valor = valorComSubtotalTexto(l.indicadores[indicador]);
      return <li key={l.chave}>{nome}:{' '}
        <button type="button" className={styles.numero} aria-label={`${rotulo} · ${nome}: ${t.quantidade}. Ver lista`}
          onClick={(e) => abrir({ leitura, indicador, linha: l.chave, titulo: `${rotulo} · ${nome}` }, e.currentTarget)}>{t.quantidade}</button>{valor ? ` · ${valor}` : ''}
      </li>;
    })}</ul>
  </details>;
}

export function Detalhe({ consulta, pedido, fechar }: { consulta: string; pedido: Pedido; fechar: () => void }) {
  const url = urlConversao(consulta, pedido);
  const { dados, dadosDe, falha, carregando, recarregar } = useMarketing<DetalheConversao>(url);
  // Rodada 2 (classe 6): a lista só aparece quando é a resposta da URL pedida agora (indicador trocado ⇒ carregando ou falha).
  const estado = estadoDaCarga({ url, dadosDe, temDados: dados !== null, falha, carregando });
  // Homologação visual (03/12): a lista fica longe do número clicado; ao montar (abrir ou trocar de indicador, pela `key`),
  // rola o título para a área visível e leva o foco a ele. O estado da carga é anunciado numa região educada.
  const titulo = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => { levarAoDetalhe(titulo.current); }, []);
  const anuncio = estado === 'CARREGANDO' ? 'Carregando a lista…' : estado === 'FALHA' || !dados ? 'Não foi possível carregar a lista.' : `Lista carregada: ${unidadeTexto(dados.unidade, dados.quantidade)}.`;
  return <section className={styles.cartao} aria-labelledby="t-detalhe">
    <div className={styles.acoes}><h2 id="t-detalhe" ref={titulo} tabIndex={-1}>{pedido.titulo}</h2><button type="button" className={styles.secundario} onClick={fechar}>Fechar lista</button></div>
    <p className={styles.srOnly} aria-live="polite">{anuncio}</p>
    {estado !== 'PRONTO' || !dados ? <EstadoCarga carregando={estado === 'CARREGANDO'} falha={falha} aoTentar={recarregar} /> : <>
      <p className={styles.muted}>{unidadeTexto(dados.unidade, dados.quantidade)}{dados.valorCentavos !== undefined ? ` · ${valorTexto(dados.valorCentavos)}` : ''}{semValorTexto(dados.semValor) ? ` · ${semValorTexto(dados.semValor)}` : ''}</p>
      {dados.itens.length === 0 ? <p className={styles.vazio}>Sem dados.</p> : <ul>{dados.itens.map((i) => <li key={`${i.tipo}:${i.id}`}>{itemTexto(i, dataBr)}</li>)}</ul>}
    </>}
  </section>;
}

function Lacunas({ resumo, aoSalvar }: { resumo: ResumoConversao; aoSalvar: () => void }) {
  const [aberto, setAberto] = useState<string | null>(null);
  const { semDataDeAssinatura: semData, semCampanha } = resumo.lacunas;
  if (semData.quantidade === 0 && semCampanha.quantidade === 0) return null;
  return <section className={styles.cartao} aria-labelledby="t-lacunas">
    <h2 id="t-lacunas">O que falta para os números ficarem completos</h2>
    {semData.quantidade > 0 && <>
      <h3>Sem data de assinatura ({unidadeTexto('CONTRATO', semData.quantidade)}{semData.valorCentavos !== undefined ? ` · ${valorTexto(semData.valorCentavos)}` : ''}{semValorTexto(semData.semValor) ? ` · ${semValorTexto(semData.semValor)}` : ''})</h3>
      <p className={styles.muted}>Contratos importados sem data de assinatura confiável ficam fora de todo período.</p>
      <ul>{semData.itens.map((i) => <li key={i.id}>{i.nome}{i.valorCentavos !== undefined ? ` · ${valorTexto(i.valorCentavos)}` : ''}</li>)}</ul>
    </>}
    {semCampanha.quantidade > 0 && <>
      <h3>Sem campanha nem origem ({semCampanha.quantidade})</h3>
      <p className={styles.muted}>Informe a origem e, se houver, a campanha. A correção vale na próxima leitura, inclusive para períodos passados.</p>
      <ul>{semCampanha.itens.map((i: ItemSemCampanha) => <li key={i.id}>
        {i.nome} · {dataBr(i.data)}{' '}
        {/* Rodada 2 (classe 1): cartão anonimizado conta, mas não abre editor nem histórico de origem. */}
        {i.anonimizado ? <small className={styles.muted}>contato anonimizado a pedido do titular: sem edição de origem</small> : <>
          <button type="button" className={styles.secundario} onClick={() => setAberto(aberto === i.id ? null : i.id)}>{aberto === i.id ? 'Fechar' : 'Informar origem e campanha'}</button>
          {aberto === i.id && <OrigemPainel alvoTipo={i.alvoTipo} alvoId={i.id} aoSalvar={aoSalvar} />}
        </>}
      </li>)}</ul>
    </>}
  </section>;
}

/** Cliques e custo estimado: o divisor é a MESMA contagem de contratos assinados do bloco "O que aconteceu no período". */
function Cliques({ cliques, movimento }: { cliques: CliquesCampanha[]; movimento: BlocoLeitura }) {
  const linhas = cliques.filter((c) => c.cliquesLink > 0 || c.cliquesWhatsapp > 0 || c.orcamentoCentavos !== null);
  if (linhas.length === 0) return null;
  const contratos = (c: CliquesCampanha) => (c.campanhaId ? movimento.linhas.find((l) => l.campanhaId === c.campanhaId)?.indicadores.contratos?.quantidade ?? 0 : 0);
  return <section className={styles.cartao} aria-labelledby="t-cliques">
    <details className={styles.definicoes}>
      <summary id="t-cliques">Cliques e custo estimado</summary>
      <ul>{linhas.map((c) => {
        const custo = c.orcamentoCentavos === null ? null : custoEstimadoPorContrato({ orcamentoCentavos: c.orcamentoCentavos, contratos: contratos(c) });
        return <li key={c.chave}><strong>{c.nome}</strong>: {c.cliquesLink} cliques no link · {c.cliquesWhatsapp} cliques no WhatsApp{c.orcamentoCentavos !== null ? ` · custo por contrato*: ${custo === null ? "—" : reais(custo)}` : ""}</li>;
      })}</ul>
      <p>* Estimativa: orçamento total da campanha dividido pelos contratos assinados no período (bloco “O que aconteceu no período”). Não representa gasto realizado.</p>
    </details>
  </section>;
}
