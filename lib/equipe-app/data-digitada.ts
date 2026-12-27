/** Data digitada em dia/mês/ano no aplicativo. A tela mostra 05/09/1998; o servidor continua recebendo 1998-09-05. */
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

export function dataParaTela(iso: string) {
  const m = ISO.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

const NORMAL = /^(\d{0,2}|\d\d\/\d{1,2}|\d\d\/\d\d\/\d{1,4})$/;
const porPosicao = (d: string) => [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/');

/** Texto que chega inteiro (colado ou preenchido pelo navegador). O que não for uma data clara fica como veio: nada é cortado nem completado. */
export function dataInteira(texto: string, completar = true) {
  const t = texto.trim(), pronta = dataParaTela(t);
  if (pronta) return pronta;
  if (/^\d{1,8}$/.test(t)) return porPosicao(t);
  const m = /^(\d{1,2})\s*[/.\-\s]\s*(\d{1,2})\s*[/.\-\s]\s*(\d{4})$/.exec(t);
  if (m && (completar || m[1].length + m[2].length === 4)) return `${m[1].padStart(2, '0')}/${m[2].padStart(2, '0')}/${m[3]}`;
  return t.length > 1 && /\d/.test(t) ? t.slice(0, 20) : semLetras(t);
}
const ESTRANHO = /[^\d/.-]/;
const semLetras = (t: string) => (/\d/.test(t) ? t.replace(/[^\d/.-]/g, '').slice(0, 20) : '');

/**
 * O texto do campo depois de cada mudança. As barras entram sozinhas só quando a pessoa escreve ou apaga no fim de uma data na forma
 * normal ("5/" vira 05/). Um número a mais aparece e invalida a data. Em qualquer correção no meio, o texto fica como ela deixou: completar ali trocaria a data.
 */
export function aoDigitar(texto: string, anterior: string, inteira = false) {
  // Data completa posta por cima de outra (preenchimento do navegador): mais de um caractere de diferença ou em ISO não é uma tecla.
  if (inteira || !anterior || dataParaTela(texto) || Math.abs(texto.length - anterior.length) > 1) return dataInteira(texto, NORMAL.test(anterior));
  const noFim = NORMAL.test(anterior) && (anterior.slice(0, -1) === texto || texto.slice(0, -1) === anterior);
  // Texto torto colado continua como está até a pessoa corrigir: tirar as letras dele formaria uma data que ninguém escreveu.
  if (!noFim) return ESTRANHO.test(anterior) ? texto.slice(0, 20) : semLetras(texto);
  if (texto.length > 10) return /\d$/.test(texto) ? texto : anterior;
  return porPosicao(texto.replace(/^(\d)\D$/, (_t, dia: string) => `0${dia}/`).replace(/^(\d\d\/)(\d)\D$/, (_t, dia: string, mes: string) => `${dia}0${mes}/`).replace(/\D/g, ''));
}

/** A data em ISO, ou '' enquanto estiver incompleta, não existir no calendário ou ficar fora de 1900 até hoje. */
export function dataDigitada(texto: string, hoje: string) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto);
  if (!m) return '';
  const iso = `${m[3]}-${m[2]}-${m[1]}`, d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return '';
  return iso >= '1900-01-01' && iso <= hoje ? iso : '';
}
