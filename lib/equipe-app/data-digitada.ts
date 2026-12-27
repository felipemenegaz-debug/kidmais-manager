/** Data digitada em dia/mês/ano no aplicativo. A tela mostra 05/09/1998; o servidor continua recebendo 1998-09-05. */
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

export function dataParaTela(iso: string) {
  const m = ISO.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** Coloca as barras enquanto a pessoa digita. "5/9/1998" vira 05/09/1998; a data em ISO (preenchimento do navegador) também entra. */
export function comBarras(texto: string) {
  const pronta = dataParaTela(texto.trim());
  if (pronta) return pronta;
  const d = texto.trim()
    .replace(/^(\d)[^\d]/, (_t, dia: string) => `0${dia}/`)
    .replace(/^(\d\d)[^\d](\d)[^\d]/, (_t, dia: string, mes: string) => `${dia}/0${mes}/`)
    .replace(/\D/g, '').slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/');
}

/**
 * Cada tecla. Escrevendo ou apagando no fim, as barras entram sozinhas. Corrigindo um número no meio, o texto fica como a pessoa
 * deixou: completar com zero ali trocaria a data (15/09 sem o 5 viraria 01/09). Ao sair do campo, `comBarras` arruma o resto.
 */
export function aoDigitar(texto: string, anterior: string) {
  const noFim = texto.startsWith(anterior) || anterior.startsWith(texto);
  if (noFim || !texto.includes('/')) return comBarras(texto);
  return texto.replace(/[^\d/]/g, '').slice(0, 10);
}

/** A data em ISO, ou '' enquanto estiver incompleta, não existir no calendário ou ficar fora de 1900 até hoje. */
export function dataDigitada(texto: string, hoje: string) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto);
  if (!m) return '';
  const iso = `${m[3]}-${m[2]}-${m[1]}`, d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return '';
  return iso >= '1900-01-01' && iso <= hoje ? iso : '';
}
