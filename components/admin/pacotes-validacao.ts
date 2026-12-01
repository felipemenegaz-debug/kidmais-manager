import { juntarDuracao } from '../../lib/comercial/duracao.ts';
import { validarFaixas } from '../../lib/comercial/modelo-preco.ts';

type Form = { nome: string; minimo: string; maximo: string; horas: string; minutos: string };
type Faixa = { convidadosMin: string; convidadosMax: string; valor: string };
export type ErroPacote = { campos: string[]; mensagem: string };

export function validarFormularioPacote(form: Form, faixas: Faixa[], editaveis: boolean, pares: { dia: number; horarioId: string }[]): ErroPacote[] {
  const erros: ErroPacote[] = [];
  const add = (campos: string[], mensagem: string) => erros.push({ campos, mensagem });
  const inteiro = (v: string) => /^\d+$/.test(v.trim()) && Number(v) >= 1 && Number(v) <= 10000;
  if (!form.nome.trim()) add(['pacote-nome'], 'Informe o nome do pacote.');
  if (!inteiro(form.minimo)) add(['pacote-min'], 'Convidados mínimos: informe um número inteiro entre 1 e 10.000.');
  if (!inteiro(form.maximo)) add(['pacote-max'], 'Convidados máximos: informe um número inteiro entre 1 e 10.000.');
  const min = Number(form.minimo), max = Number(form.maximo);
  const limitesValidos = inteiro(form.minimo) && inteiro(form.maximo) && max >= min;
  if (inteiro(form.minimo) && inteiro(form.maximo) && max < min) add(['pacote-min', 'pacote-max'], 'O máximo de convidados deve ser maior ou igual ao mínimo.');
  try {
    if (juntarDuracao(form.horas, form.minutos) === null) throw new Error('Informe a duração da festa.');
  } catch (error) { add(['pacote-duracao-h', 'pacote-duracao-m'], (error as Error).message); }
  for (const par of pares.filter(p => !p.horarioId)) add([`pacote-dia-${par.dia}`], 'Escolha ao menos um horário para este dia marcado.');
  if (!editaveis) return erros;
  const preenchidas = faixas.map((f, i) => ({ ...f, i })).filter(f => f.convidadosMin || f.convidadosMax || f.valor);
  for (const f of preenchidas) {
    const de = `faixa-${f.i}-min`, ate = `faixa-${f.i}-max`, preco = `faixa-${f.i}-valor`;
    const inicio = Number(f.convidadosMin), fim = Number(f.convidadosMax);
    const prefixo = `Faixa ${f.i + 1}: `;
    if (!inteiro(f.convidadosMin)) add([de], prefixo + 'informe “De” com um inteiro entre 1 e 10.000.');
    if (!inteiro(f.convidadosMax)) add([ate], prefixo + 'informe “Até” com um inteiro entre 1 e 10.000.');
    if (inteiro(f.convidadosMin) && inteiro(f.convidadosMax) && fim < inicio) add([de, ate], prefixo + '“Até” não pode ser menor que “De”.');
    if (limitesValidos && inteiro(f.convidadosMin) && inicio < min) add([de, 'pacote-min'], prefixo + `“De” (${inicio}) está abaixo do mínimo do pacote (${min}). Ajuste o início da faixa ou o mínimo do pacote.`);
    if (limitesValidos && inteiro(f.convidadosMax) && fim > max) add([ate, 'pacote-max'], prefixo + `“Até” (${fim}) ultrapassa o máximo do pacote (${max}). Reduza o fim da faixa ou aumente o máximo do pacote.`);
    try { validarFaixas([{ convidadosMin: 1, convidadosMax: 1, valor: f.valor }], { minimo: 1, maximo: 1 }); }
    catch (error) { add([preco], prefixo + (error as Error).message); }
  }
  for (let a = 0; a < preenchidas.length; a++) for (let b = a + 1; b < preenchidas.length; b++) {
    const x = preenchidas[a], y = preenchidas[b];
    if ([x.convidadosMin, x.convidadosMax, y.convidadosMin, y.convidadosMax].every(inteiro)
      && Number(x.convidadosMin) <= Number(y.convidadosMax) && Number(y.convidadosMin) <= Number(x.convidadosMax)) {
      add([`faixa-${x.i}-min`, `faixa-${x.i}-max`, `faixa-${y.i}-min`, `faixa-${y.i}-max`], `As faixas ${x.i + 1} e ${y.i + 1} atendem os mesmos convidados. Ajuste os limites para não haver sobreposição.`);
    }
  }
  return erros;
}
