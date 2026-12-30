'use client';

import { useId, useState } from 'react';
import { MAXIMO_FAIXAS, type CategoriaPreco } from '@/lib/comercial/modelo-preco';
import { blocosDaTela, centavosDigitados, gradesMudaram, NOME_HORARIO, precoAnterior, precoInvalido, preencherFaixas, reajustarGrades, sugestaoPorFaixa, textoPreco, valorDoReajuste, type Arredondamento, type FaixaForm, type GradeForm } from '@/lib/comercial/precos-faixa-tela';
import { PreencherPrecos } from './PreencherPrecos';
import styles from './precos-faixa.module.css';
import ws from './workspace.module.css';

const textoFaixa = (f: FaixaForm) => !f.max ? `A partir de ${f.min}` : f.min === f.max ? f.min : `${f.min} a ${f.max}`;

/**
 * Preços por faixa de convidados, com uma coluna por horário (Felipe, 28/12/2026): o documento só serve para importar
 * na primeira vez; depois o preço se muda aqui. A cobrança continua por faixa. Nada vale até salvar o pacote.
 */
export function PrecosPorFaixa({ grades, originais, onChange, maximo }: {
  grades: GradeForm[];
  originais: GradeForm[];
  onChange: (grades: GradeForm[]) => void;
  maximo: number;
}) {
  const [editandoFaixas, setEditandoFaixas] = useState(false);
  const [tipo, setTipo] = useState<'%' | 'R$'>('%');
  const [valor, setValor] = useState('');
  const [horario, setHorario] = useState<CategoriaPreco | 'TODOS'>('TODOS');
  const [arredondamento, setArredondamento] = useState<Arredondamento>('nenhum');
  const [mensagem, setMensagem] = useState('');
  const [conferirValor, setConferirValor] = useState(false);
  const idErro = useId();
  const [coluna, setColuna] = useState<CategoriaPreco | null>(null);
  /** null = ninguém mexeu: vale a sugestão pelo ritmo dos preços da coluna. */
  const [somar, setSomar] = useState<string | null>(null);
  const [preenchido, setPreenchido] = useState<{ antes: GradeForm[]; depois: GradeForm[] } | null>(null);
  const alvo = grades.find((g) => g.categoria === coluna) ?? grades[0];
  const sugestao = alvo ? sugestaoPorFaixa(alvo.faixas) : null;
  const somarTexto = somar ?? (sugestao != null ? textoPreco(sugestao) : '');
  const somarCentavos = centavosDigitados(somarTexto);
  const contas = [false, true].map((todos) => somarCentavos == null || !alvo ? grades : preencherFaixas(grades, { horario: alvo.categoria, somar: somarCentavos, todos }));
  const [vazios, aRecalcular] = contas.map((novas) => (novas?.find((g) => g.categoria === alvo?.categoria)?.faixas ?? [])
    .filter((f, i) => centavosDigitados(f.valor) !== centavosDigitados(alvo.faixas[i].valor)).length);
  const [altoPreencher, altoRecalcular] = contas.map((novas) => !novas);
  const mudou = gradesMudaram(grades, originais);
  const quanto = valorDoReajuste(valor, tipo);
  const valorRuim = conferirValor && Boolean(valor.trim()) && quanto == null;

  function alterar(indices: number[], linha: number, mudanca: Partial<FaixaForm>) {
    setMensagem('');
    onChange(grades.map((g, i) => !indices.includes(i) ? g : { ...g, faixas: g.faixas.map((f, l) => l === linha ? { ...f, ...mudanca } : f) }));
  }

  function adicionar(indices: number[]) {
    onChange(grades.map((g, i) => {
      if (!indices.includes(i)) return g;
      const ultimo = Number(g.faixas[g.faixas.length - 1]?.max) || 0;
      return { ...g, faixas: [...g.faixas, { min: ultimo ? String(ultimo + 1) : '', max: maximo > ultimo ? String(maximo) : '', valor: '' }] };
    }));
  }

  function preencher(novas: GradeForm[] | null) {
    if (!novas) return;
    setMensagem('');
    setPreenchido({ antes: grades, depois: novas });
    onChange(novas);
  }

  function excluir(indices: number[], linha: number) {
    onChange(grades.map((g, i) => indices.includes(i) ? { ...g, faixas: g.faixas.filter((_, l) => l !== linha) } : g));
  }

  function reajustar() {
    setConferirValor(true);
    if (!quanto) return;
    const invalido = precoInvalido(grades, horario);
    if (invalido) { setMensagem(`${invalido} Nada mudou.`); return; }
    const novas = reajustarGrades(grades, { tipo, valor: quanto, horario, arredondamento });
    if (!novas) { setMensagem('Com este reajuste algum preço ficaria zerado ou alto demais. Nada mudou.'); return; }
    onChange(novas);
    setValor('');
    setMensagem('Reajuste aplicado na tabela. Confira e salve o pacote para valer.');
  }

  return <div data-precos-faixa>
    <p className={ws.intro}>Clique no preço para mudar. Os preços novos valem para orçamentos novos; festas já fechadas não mudam.</p>
    {alvo && <PreencherPrecos somar={somarTexto} onSomar={setSomar} cada="a cada faixa de convidados" vazios={vazios} aRecalcular={aRecalcular}
      escolha={grades.length > 1 && <select aria-label="Horário a preencher" value={alvo.categoria} onChange={(e) => { setColuna(e.target.value as CategoriaPreco); setSomar(null); }}>
        {grades.map((g) => <option key={g.categoria} value={g.categoria}>{NOME_HORARIO[g.categoria]}</option>)}
      </select>}
      recalcular={grades.length > 1 ? 'Recalcular este horário' : 'Recalcular todos'}
      dica={somarCentavos == null ? 'Informe quanto somar.' : altoPreencher ? 'Com este valor algum preço ficaria alto demais.' : altoRecalcular ? 'Recalcular com este valor deixaria algum preço alto demais.' : vazios + aRecalcular > 0 ? null
        : alvo.faixas.every((f) => centavosDigitados(f.valor)) ? 'Os preços já seguem esta conta.' : 'Digite o preço da primeira faixa na tabela para começar.'}
      onPreencher={() => preencher(contas[0])} onRecalcular={() => preencher(contas[1])}
      onDesfazer={preenchido?.depois === grades ? () => onChange(preenchido.antes) : null} />}
    {blocosDaTela(grades).map((indices) => {
      const colunas = indices.map((i) => grades[i]);
      const linhas = colunas[0]?.faixas ?? [];
      return <div key={colunas.map((g) => g.categoria).join()} className={styles.caixa}>
        <table className={styles.tabela}>
          <caption className={ws.srOnly}>Preço por quantidade de convidados: {colunas.map((g) => NOME_HORARIO[g.categoria]).join(' e ')}</caption>
          <thead><tr><th scope="col">Convidados</th>{colunas.map((g) => <th key={g.categoria} scope="col">{NOME_HORARIO[g.categoria]}</th>)}{editandoFaixas && <th><span className={ws.srOnly}>Excluir</span></th>}</tr></thead>
          <tbody>{linhas.map((faixa, linha) => <tr key={linha}>
            <th scope="row">{editandoFaixas
              ? <span className={styles.limites}>
                <input inputMode="numeric" aria-label={`Início da faixa ${linha + 1}`} value={faixa.min} onChange={(e) => alterar(indices, linha, { min: e.target.value })} />
                <span>a</span>
                <input inputMode="numeric" aria-label={`Fim da faixa ${linha + 1}`} value={faixa.max} onChange={(e) => alterar(indices, linha, { max: e.target.value })} />
              </span>
              : textoFaixa(faixa)}</th>
            {indices.map((i) => {
              const atual = grades[i].faixas[linha];
              const centavos = centavosDigitados(atual.valor);
              const antes = precoAnterior(originais.find((g) => g.categoria === grades[i].categoria), atual);
              const anterior = linha > 0 ? centavosDigitados(grades[i].faixas[linha - 1].valor) : null;
              return <td key={grades[i].categoria}>
                <span className={styles.campo}><span aria-hidden="true">R$</span>
                  <input inputMode="decimal" placeholder="0,00" value={atual.valor}
                    aria-label={`${NOME_HORARIO[grades[i].categoria]}, ${textoFaixa(atual)} convidados`}
                    aria-invalid={!centavos || undefined}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => alterar([i], linha, { valor: e.target.value })}
                    onBlur={() => { if (centavos != null && textoPreco(centavos) !== atual.valor) onChange(grades.map((g, gi) => gi === i ? { ...g, faixas: g.faixas.map((f, l) => l === linha ? { ...f, valor: textoPreco(centavos) } : f) } : g)); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
                </span>
                {antes != null && centavos !== antes && <small className={styles.antes}>antes R$ {textoPreco(antes)}</small>}
                {centavos != null && anterior != null && centavos < anterior && <small className={styles.atencao}>Menor que a faixa anterior. Confira.</small>}
              </td>;
            })}
            {editandoFaixas && <td><button type="button" aria-label={`Excluir a faixa ${textoFaixa(faixa)}`} disabled={linhas.length === 1} onClick={() => excluir(indices, linha)}>×</button></td>}
          </tr>)}</tbody>
        </table>
        {editandoFaixas && (linhas.length < MAXIMO_FAIXAS
          ? <button type="button" onClick={() => adicionar(indices)}>+ Adicionar faixa</button>
          : <p className={ws.muted}>Este pacote já tem o máximo de {MAXIMO_FAIXAS} faixas.</p>)}
      </div>;
    })}
    <div className={styles.acoes}>
      <button type="button" aria-expanded={editandoFaixas} onClick={() => setEditandoFaixas(!editandoFaixas)}>{editandoFaixas ? 'Concluir faixas' : 'Mudar faixas de convidados'}</button>
      {mudou && <button type="button" onClick={() => { onChange(originais); setMensagem(''); }}>Desfazer mudanças nos preços</button>}
    </div>
    <details className={styles.reajuste}>
      <summary>Reajustar todos de uma vez</summary>
      <div className={styles.campos}>
        <label>Reajuste<input inputMode="decimal" placeholder={tipo === '%' ? '5' : '200,00'} value={valor} aria-invalid={valorRuim || undefined} aria-describedby={valorRuim ? idErro : undefined}
          onChange={(e) => { setValor(e.target.value); setConferirValor(false); }} onBlur={() => setConferirValor(true)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); reajustar(); } }} /></label>
        <label>Em<select value={tipo} onChange={(e) => setTipo(e.target.value as '%' | 'R$')}><option value="%">%</option><option value="R$">R$</option></select></label>
        {grades.length > 1 && <label>Horário<select value={horario} onChange={(e) => setHorario(e.target.value as CategoriaPreco | 'TODOS')}><option value="TODOS">Todos</option>{grades.map((g) => <option key={g.categoria} value={g.categoria}>{NOME_HORARIO[g.categoria]}</option>)}</select></label>}
        <label>Arredondar<select value={arredondamento} onChange={(e) => setArredondamento(e.target.value as Arredondamento)}><option value="nenhum">Não arredondar</option><option value="10">Para R$ 10</option><option value="final90">Terminar em 90</option></select></label>
      </div>
      <p className={ws.muted}>Para diminuir, use o sinal de menos (por exemplo, -5).</p>
      {valorRuim && <p id={idErro} role="status" className={ws.muted}>{tipo === '%' ? 'Confira a porcentagem. Exemplo: 5 ou 2,5.' : 'Confira o valor. Exemplo: 200 ou 200,00.'}</p>}
      <button type="button" disabled={!quanto} onClick={reajustar}>Aplicar na tabela</button>
    </details>
    {mensagem && <p role="status" className={ws.muted}>{mensagem}</p>}
  </div>;
}
