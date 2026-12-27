/** Data digitada em dia/mês/ano no aplicativo. A tela mostra 05/09/1998; o servidor continua recebendo 1998-09-05. */
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

export function dataParaTela(iso: string) {
  const m = ISO.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/**
 * Coloca as barras enquanto a pessoa digita. "5/9/1998" vira 05/09/1998; a data em ISO (preenchimento do navegador) também entra.
 * Só números: divide por posição. Já com separador: respeita os grupos, e só o último, ainda sendo escrito, passa do tamanho.
 * Grupo malformado ("011/2/2000") fica como veio, para a data não virar outra.
 */
export function comBarras(texto: string) {
  const pronta = dataParaTela(texto.trim());
  if (pronta) return pronta;
  if (!/\d/.test(texto)) return '';
  const partes = texto.trim().split(/\D+/), fechada = partes.at(-1) === '';
  if (fechada) partes.pop();
  const inteira = (i: number) => fechada || i < partes.length - 1;
  if (partes.length > 3 || partes.some((p, i) => !p || (i < 2 && inteira(i) && p.length > 2)) || (partes[2] ?? '').length > 4) return partes.join('/') + (fechada ? '/' : '');
  const d = partes.map((p, i) => (i < 2 && inteira(i) ? p.padStart(2, '0') : p)).join('').slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/');
}

/**
 * Cada tecla. Escrevendo ou apagando no fim, as barras entram sozinhas. Corrigindo um número no meio, o texto fica como a pessoa
 * deixou: completar com zero ali trocaria a data (15/09 sem o 5 viraria 01/09). O campo avisa para conferir.
 */
export function aoDigitar(texto: string, anterior: string) {
  const noFim = texto.startsWith(anterior) || anterior.startsWith(texto);
  if (noFim || !texto.includes('/')) return comBarras(texto);
  return texto.replace(/[^\d/]/g, '');
}

/** A data em ISO, ou '' enquanto estiver incompleta, não existir no calendário ou ficar fora de 1900 até hoje. */
export function dataDigitada(texto: string, hoje: string) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto);
  if (!m) return '';
  const iso = `${m[3]}-${m[2]}-${m[1]}`, d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return '';
  return iso >= '1900-01-01' && iso <= hoje ? iso : '';
}
