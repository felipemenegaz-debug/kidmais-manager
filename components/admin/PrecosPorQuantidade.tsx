'use client';

import { useState, type KeyboardEvent } from 'react';
import { centavosPorPontos, MAXIMO_PONTOS, ModeloPrecoError, normalizarValorInformado, validarPontos, type PontoPreco } from '@/lib/comercial/modelo-preco';
import { PreencherPrecos } from './PreencherPrecos';
import styles from './precos-quantidade.module.css';
import ws from './workspace.module.css';

/** Linha da tela: texto como digitado; o servidor valida de novo (validarPontos). */
export type PontoForm = { convidados: string; valor: string };

const reais = (centavos: number) => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const numero = (texto: string) => Number(texto.trim());
const centavos = (texto: string) => {
  const valor = Number(normalizarValorInformado(texto));
  return Number.isFinite(valor) && texto.trim() ? Math.round(valor * 100) : null;
};
export const valorDigitado = (valor: string) => Number(valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function pontosDaTela(pontos: PontoForm[]): PontoPreco[] {
  return pontos
    .filter((ponto) => ponto.convidados.trim() || ponto.valor.trim())
    .map((ponto) => ({ convidados: numero(ponto.convidados), valor: normalizarValorInformado(ponto.valor) }));
}

/** Mesma regra do servidor: primeira = mínimo, última = máximo, preço igual ou maior que o anterior. */
export function erroDosPontos(pontos: PontoForm[], minimo: number, maximo: number): string | null {
  const prontos = pontosDaTela(pontos);
  if (prontos.length === 0) return null;
  try {
    validarPontos(prontos, { minimo, maximo });
    return null;
  } catch (error) {
    return error instanceof ModeloPrecoError ? error.message : 'Confira as quantidades e os preços.';
  }
}

const paraTexto = (centavosValor: number) => (centavosValor / 100).toFixed(2).replace('.', ',');

/**
 * Acréscimo sugerido para "Preencher preços automaticamente": o ritmo das duas últimas quantidades com preço (diferença por
 * convidado), levado ao intervalo da tela. Sem duas quantidades com preço, ou com preço caindo, não há sugestão.
 */
export function acrescimoSugerido(pontos: PontoForm[], intervalo: number): number | null {
  const comPreco = pontos
    .map((p) => ({ q: numero(p.convidados), c: centavos(p.valor) }))
    .filter((p): p is { q: number; c: number } => Number.isInteger(p.q) && p.c != null)
    .sort((a, b) => a.q - b.q);
  if (comPreco.length < 2 || !(intervalo > 0)) return null;
  const [a, b] = comPreco.slice(-2);
  if (b.q <= a.q || b.c < a.c) return null;
  return Math.round(((b.c - a.c) / (b.q - a.q)) * intervalo);
}

/**
 * Preenche SÓ os preços vazios: cada um parte do último preço DIGITADO acima dele (na ordem de convidados) e soma
 * `acrescimo` a cada `intervalo` convidados. Preço digitado nunca muda; texto inválido ("abc") também não — fica para
 * o operador corrigir (parecer do Astra, 23/10, P2). A âncora é sempre o digitado, nunca um valor já preenchido, para o
 * arredondamento não se acumular linha a linha (P3). Quantidade sem preço digitado acima dela fica vazia.
 */
export function completarPrecos(pontos: PontoForm[], acrescimo: number, intervalo: number): PontoForm[] {
  if (!(acrescimo >= 0) || !(intervalo > 0)) return pontos;
  const porConvidado = acrescimo / intervalo;
  const ordem = pontos.map((ponto, indice) => ({ ponto, indice })).sort((x, y) => numero(x.ponto.convidados) - numero(y.ponto.convidados));
  const novos = [...pontos];
  let ancora: { q: number; c: number } | null = null;
  for (const { ponto, indice } of ordem) {
    const q = numero(ponto.convidados);
    if (!Number.isInteger(q)) continue;
    if (ponto.valor.trim()) {
      const c = centavos(ponto.valor);
      if (c != null) ancora = { q, c };
      continue;
    }
    if (!ancora) continue;
    novos[indice] = { ...ponto, valor: paraTexto(Math.round(ancora.c + (q - ancora.q) * porConvidado)) };
  }
  return novos;
}

/** Refaz todos os preços a partir do da menor quantidade. Sem preço legível nela, nada muda. */
export function recalcularPrecos(pontos: PontoForm[], acrescimo: number, intervalo: number): PontoForm[] {
  const quantidades = pontos.map((p) => p.convidados.trim() ? numero(p.convidados) : NaN);
  const menor = Math.min(...quantidades.filter(Number.isInteger));
  const primeiro = quantidades.indexOf(menor);
  if (primeiro < 0 || !centavos(pontos[primeiro].valor)) return pontos;
  return completarPrecos(pontos.map((p, i) => i === primeiro || !Number.isInteger(quantidades[i]) ? p : { ...p, valor: '' }), acrescimo, intervalo);
}

/** Do mínimo ao máximo, de `intervalo` em `intervalo`; o máximo sempre entra. Vazia quando passaria do limite de linhas. */
function quantidadesDoPacote(minimo: number, maximo: number, intervalo: number): number[] {
  if (Math.ceil((maximo - minimo) / intervalo) + 1 > MAXIMO_PONTOS) return [];
  const lista: number[] = [];
  for (let q = minimo; q < maximo; q += intervalo) lista.push(q);
  return [...lista, maximo];
}

/**
 * Junta à lista as quantidades que faltam entre o mínimo e o máximo, sem preço, na ordem (Felipe, 30/12/2026: o quadro
 * cria o que falta conforme a configuração, não só preenche o que já existe). Linha existente nunca sai nem muda.
 * null quando a lista passaria do limite de linhas do servidor.
 */
export function juntarFaltantes(pontos: PontoForm[], minimo: number, maximo: number, intervalo: number): PontoForm[] | null {
  const existentes = new Set(pontos.filter((p) => p.convidados.trim()).map((p) => numero(p.convidados)));
  const todas = quantidadesDoPacote(minimo, maximo, intervalo);
  const novas = todas.filter((q) => !existentes.has(q));
  if (todas.length === 0 || (novas.length > 0 && pontos.filter((p) => p.convidados.trim() || p.valor.trim()).length + novas.length > MAXIMO_PONTOS)) return null;
  if (novas.length === 0) return pontos;
  const posicao = (p: PontoForm) => p.convidados.trim() && Number.isFinite(numero(p.convidados)) ? numero(p.convidados) : Number.MAX_SAFE_INTEGER;
  return [...pontos, ...novas.map((q) => ({ convidados: String(q), valor: '' }))].sort((a, b) => posicao(a) - posicao(b));
}

/** Intervalo que o pacote salvo já usa (a última diferença pode ser menor); sem um padrão claro, 10. */
export function intervaloDaLista(pontos: PontoForm[]): number {
  const quantidades = pontos.map((p) => numero(p.convidados)).sort((a, b) => a - b);
  const diferencas = quantidades.slice(1).map((q, i) => q - quantidades[i]);
  const [primeira] = diferencas;
  const regular = diferencas.length >= 2 && primeira > 0 && diferencas.slice(0, -1).every((d) => d === primeira) && diferencas[diferencas.length - 1] <= primeira;
  return regular ? primeira : 10;
}

export function PrecosPorQuantidade({ pontos, onChange, limites, onLimites }: {
  pontos: PontoForm[];
  onChange: (pontos: PontoForm[]) => void;
  /** Convidados mínimos e máximos como digitados na seção 1: aqui são os mesmos campos (Felipe, 29/12/2026). */
  limites: { minimo: string; maximo: string };
  onLimites: (limites: { minimo?: string; maximo?: string }) => void;
}) {
  const minimo = numero(limites.minimo);
  const maximo = numero(limites.maximo);
  const [passo, setPasso] = useState(() => String(intervaloDaLista(pontos)));
  const [simular, setSimular] = useState('');
  /** null = o operador não mexeu: vale a sugestão pelo ritmo dos preços digitados. */
  const [acrescimo, setAcrescimo] = useState<string | null>(null);
  const limitesOk = Number.isInteger(minimo) && Number.isInteger(maximo) && minimo >= 1 && maximo >= minimo;
  const intervaloTela = Math.max(1, Math.round(numero(passo) || 10));
  const sugestao = acrescimoSugerido(pontos, intervaloTela);
  const acrescimoTexto = acrescimo ?? (sugestao != null ? paraTexto(sugestao) : '');
  const acrescimoCentavos = centavos(acrescimoTexto);
  const vazios = pontos.filter((p) => p.convidados.trim() && !p.valor.trim()).length;
  const comFaltantes = limitesOk ? juntarFaltantes(pontos, minimo, maximo, intervaloTela) : pontos;
  const base = comFaltantes ?? pontos;
  const faltam = base.length - pontos.length;
  const somarOk = acrescimoCentavos != null && acrescimoCentavos >= 0;
  const completados = somarOk ? completarPrecos(base, acrescimoCentavos, intervaloTela) : base;
  const recalculados = somarOk ? recalcularPrecos(base, acrescimoCentavos, intervaloTela) : base;
  const aCompletar = completados.filter((p, i) => p.valor !== base[i].valor).length;
  const aRecalcular = recalculados.filter((p, i) => centavos(p.valor) !== centavos(base[i].valor)).length;
  /** Só enquanto a lista é a que o quadro preencheu: qualquer mudança depois disso tira o Desfazer. */
  const [preenchido, setPreenchido] = useState<{ antes: PontoForm[]; depois: PontoForm[] } | null>(null);

  function preencher(depois: PontoForm[]) {
    setPreenchido({ antes: pontos, depois });
    onChange(depois);
  }

  function criarQuantidades() {
    if (!limitesOk) return;
    const intervalo = Math.max(1, Math.round(numero(passo) || 10));
    const anteriores = new Map(pontos.map((ponto) => [numero(ponto.convidados), ponto.valor]));
    const novos: PontoForm[] = [];
    for (let q = minimo; q < maximo && novos.length < 39; q += intervalo) novos.push({ convidados: String(q), valor: anteriores.get(q) ?? '' });
    novos.push({ convidados: String(maximo), valor: anteriores.get(maximo) ?? '' });
    onChange(novos);
  }

  function adicionar() {
    const ultimo = pontos[pontos.length - 1];
    const intervalo = Math.max(1, Math.round(numero(passo) || 10));
    const base = ultimo && ultimo.convidados.trim() ? numero(ultimo.convidados) : minimo - intervalo;
    onChange([...pontos, { convidados: String(Math.min(maximo, base + intervalo)), valor: ultimo?.valor ?? '' }]);
  }

  function alterar(indice: number, campo: keyof PontoForm, valor: string) {
    onChange(pontos.map((ponto, i) => i === indice ? { ...ponto, [campo]: valor } : ponto));
  }

  function enterNoPreco(evento: KeyboardEvent<HTMLInputElement>, indice: number) {
    if (evento.key !== 'Enter') return;
    evento.preventDefault();
    if (indice === pontos.length - 1) adicionar();
  }

  const ordem = pontos.map((ponto, indice) => ({ ponto, indice })).sort((a, b) => numero(a.ponto.convidados) - numero(b.ponto.convidados));
  const prontos = pontosDaTela(pontos).filter((p) => Number.isInteger(p.convidados) && centavos(p.valor) != null);
  const primeiro = prontos.length ? Math.min(...prontos.map((p) => p.convidados)) : null;
  const ultimo = prontos.length ? Math.max(...prontos.map((p) => p.convidados)) : null;
  const cobre = primeiro === minimo && ultimo === maximo;
  const n = Math.round(numero(simular));
  const calculo = simular.trim() && prontos.length ? centavosPorPontos(prontos, n) : null;

  return <div data-precos-quantidade>
    <p className={ws.intro}>Informe o preço só nas quantidades cheias. Para quantidades quebradas, o sistema calcula o valor de cada convidado pela diferença até a próxima quantidade.</p>
    <div className={styles.gerador}>
      <strong>Criar as quantidades</strong>
      <p>De
        <input className={styles.inline} type="number" min={1} max={10000} step={1} aria-label="Mínimo de convidados do pacote" value={limites.minimo} onChange={(e) => onLimites({ minimo: e.target.value })} />
        a
        <input className={styles.inline} type="number" min={1} max={10000} step={1} aria-label="Máximo de convidados do pacote" value={limites.maximo} onChange={(e) => onLimites({ maximo: e.target.value })} />
        convidados, de
        <input className={styles.inline} inputMode="numeric" aria-label="Intervalo entre as quantidades" value={passo} onChange={(e) => setPasso(e.target.value)} />
        em <b>{intervaloTela}</b>.</p>
      <button type="button" onClick={criarQuantidades} disabled={!limitesOk}>Criar quantidades</button>
      <p className={styles.fraco}>{limitesOk ? 'O mínimo e o máximo são os mesmos da seção 1.'
        : !limites.minimo.trim() || !limites.maximo.trim() ? 'Informe o mínimo e o máximo de convidados do pacote. São os mesmos da seção 1.'
          : [minimo, maximo].every((n) => Number.isInteger(n) && n >= 1) ? 'O máximo precisa ser igual ou maior que o mínimo.'
            : 'Use números inteiros a partir de 1.'}</p>
    </div>
    {pontos.length > 0 && <PreencherPrecos somar={acrescimoTexto} onSomar={setAcrescimo} cada={<>a cada <b>{intervaloTela}</b> convidados</>}
      vazios={aCompletar} criar={somarOk ? faltam : 0} aRecalcular={aRecalcular} recalcular="Recalcular todos"
      dica={!somarOk ? 'Informe quanto somar.' : !comFaltantes ? `De ${intervaloTela} em ${intervaloTela} seriam mais de ${MAXIMO_PONTOS} quantidades. Para criar outras, aumente o intervalo.`
        : faltam > 0 ? `Para ir de ${minimo} a ${maximo}, de ${intervaloTela} em ${intervaloTela}, ${faltam === 1 ? 'entra mais 1 quantidade' : `entram mais ${faltam} quantidades`} na lista.` : aCompletar + aRecalcular > 0 ? null
        : centavos(ordem[0].ponto.valor) ? 'Os preços já seguem esta conta.' : `Digite o preço de ${ordem[0].ponto.convidados || minimo} convidados na lista para começar.`}
      onPreencher={() => preencher(completados)} onRecalcular={() => preencher(recalculados)}
      pendente={vazios > 0 ? `Digite o preço de ${ordem[0].ponto.convidados || minimo} convidados na lista e preencha de novo.` : null}
      onDesfazer={preenchido?.depois === pontos ? () => onChange(preenchido.antes) : null} />}
    {pontos.length > 0 && <div className={styles.lista} role="table" aria-label="Preço por quantidade de convidados">
      <div className={`${styles.linha} ${styles.cabecalho}`} role="row"><span role="columnheader">Convidados</span><span role="columnheader">Preço</span><span role="columnheader">Cada convidado a mais até a próxima</span><span /></div>
      {ordem.map(({ ponto, indice }, posicao) => {
        const proximo = ordem[posicao + 1]?.ponto;
        const anterior = ordem[posicao - 1]?.ponto;
        const atual = centavos(ponto.valor);
        const antes = anterior ? centavos(anterior.valor) : null;
        const menor = atual != null && antes != null && atual < antes;
        const depois = proximo ? centavos(proximo.valor) : null;
        const passos = proximo ? numero(proximo.convidados) - numero(ponto.convidados) : 0;
        const porConvidado = atual != null && depois != null && passos > 0 ? Math.round((depois - atual) / passos) : null;
        return <div key={indice} role="rowgroup">
          <div className={styles.linha} role="row">
            <label><span className={ws.srOnly}>Convidados</span><input inputMode="numeric" value={ponto.convidados} onChange={(e) => alterar(indice, 'convidados', e.target.value)} /></label>
            <label><span className={ws.srOnly}>Preço de {ponto.convidados || 'esta quantidade'} convidados</span><input inputMode="decimal" placeholder="0,00" className={menor ? styles.invalido : undefined} aria-invalid={menor || undefined} value={ponto.valor} onChange={(e) => alterar(indice, 'valor', e.target.value)} onKeyDown={(e) => enterNoPreco(e, indice)} /></label>
            <span>{proximo
              ? porConvidado != null && porConvidado >= 0 ? <><span className={styles.porConvidado}>{reais(porConvidado)}</span> <span className={styles.fraco}>({numero(ponto.convidados) + 1} a {numero(proximo.convidados) - 1})</span></> : <span className={styles.fraco}>—</span>
              : <span className={styles.fraco}>máximo do pacote</span>}</span>
            <button type="button" aria-label={`Excluir a quantidade ${ponto.convidados}`} onClick={() => onChange(pontos.filter((_, i) => i !== indice))}>×</button>
          </div>
          {menor && anterior && antes != null && <p className={styles.erroLinha} role="alert">Este preço precisa ser igual ou maior que o de {anterior.convidados} convidados ({reais(antes)}).</p>}
        </div>;
      })}
    </div>}
    <div className={styles.acoes}>
      <button type="button" onClick={adicionar} disabled={!limitesOk}>+ Adicionar quantidade</button>
      {prontos.length > 0 && limitesOk && <span className={`${styles.selo} ${cobre && vazios === 0 ? '' : styles.seloAviso}`}>{vazios > 0
        ? `Faltam ${vazios} ${vazios === 1 ? 'preço' : 'preços'}`
        : cobre ? `Cobre ${minimo} a ${maximo} convidados` : `A primeira deve ser ${minimo} e a última ${maximo}`}</span>}
    </div>
    {prontos.length > 0 && <div className={styles.simulador}>
      <label htmlFor="simular-convidados" style={{ margin: 0 }}>Simular para</label>
      <input id="simular-convidados" inputMode="numeric" placeholder="53" value={simular} onChange={(e) => setSimular(e.target.value)} />
      <span className={styles.fraco}>convidados</span>
      <output htmlFor="simular-convidados">{calculo ? reais(calculo.centavos) : simular.trim() ? 'fora do pacote' : ''}</output>
      {calculo && calculo.inferior.convidados !== n && <p className={styles.conta}>
        {reais(centavos(calculo.inferior.valor) ?? 0)} ({calculo.inferior.convidados} convidados) + {n - calculo.inferior.convidados} × {reais(((centavos(calculo.superior.valor) ?? 0) - (centavos(calculo.inferior.valor) ?? 0)) / (calculo.superior.convidados - calculo.inferior.convidados))}, a diferença até {calculo.superior.convidados} dividida por {calculo.superior.convidados - calculo.inferior.convidados}.
      </p>}
    </div>}
  </div>;
}
