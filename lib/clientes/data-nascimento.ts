/**
 * Data de nascimento do aniversariante na contratação (site e proposta) e a idade que vale para a festa.
 * Regras puras, sem imports: as telas e o servidor usam o mesmo código. Datas em ISO (aaaa-mm-dd), sem fuso.
 */
const DATA = /^(\d{4})-(\d{2})-(\d{2})$/;
const IDADE_MAXIMA = 120;
/** Festa até este número de dias antes do aniversário comemora a idade que a pessoa vai fazer (D-PF-4). */
const DIAS_ANTES_DO_ANIVERSARIO = 60;

export const ERRO_NASCIMENTO = {
  incompleta: "Confira a data: dia, mês e ano, como 05/09/2021.",
  inexistente: "Essa data não existe. Confira o dia e o mês.",
  futura: "A data de nascimento não pode ser no futuro.",
  antiga: "Confira o ano de nascimento.",
} as const;

const dias = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
function existe(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`);
  return DATA.test(iso) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

/** Recusa da data, ou null quando serve: quem já passou do dia dos 120 anos na festa é recusado. `dataFesta` vazia usa o dia de hoje. */
export function erroNascimento(iso: string, dataFesta: string, hoje: string): string | null {
  if (!DATA.test(iso)) return ERRO_NASCIMENTO.incompleta;
  if (!existe(iso)) return ERRO_NASCIMENTO.inexistente;
  if (iso > hoje || (dataFesta && iso > dataFesta)) return ERRO_NASCIMENTO.futura;
  return aniversarioEm(iso, Number(iso.slice(0, 4)) + IDADE_MAXIMA) < (dataFesta || hoje) ? ERRO_NASCIMENTO.antiga : null;
}

/** Há data de calendário no pedido? Com ela a idade digitada não conta, e por isso também não pode recusar o pedido. */
export const temNascimento = (valor: unknown) => typeof valor === "string" && existe(valor);

/** O texto digitado (dd/mm/aaaa): em branco não é erro, porque a data é opcional. */
export function lerNascimento(texto: string, dataFesta: string, hoje: string): { iso: string | null; erro: string | null } {
  if (!texto.trim()) return { iso: null, erro: null };
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto.trim());
  const iso = m ? `${m[3]}-${m[2]}-${m[1]}` : "";
  const erro = erroNascimento(iso, dataFesta, hoje);
  return erro ? { iso: null, erro } : { iso, erro: null };
}

/** Quem nasceu em 29/02 faz aniversário em 28/02 nos anos comuns. */
function aniversarioEm(nascimento: string, ano: number) {
  const dia = `${String(ano).padStart(4, "0")}${nascimento.slice(4)}`;
  return existe(dia) ? dia : `${dia.slice(0, 8)}28`;
}

export type IdadeDaFesta = { idade: number; /** Dia em que completa essa idade, quando o aniversário ainda vem depois da festa. */ fazEm: string | null };

/** Idade que a festa comemora. Null quando a data guardada não permite a conta (a tela e o servidor voltam à idade informada). */
export function idadeDaFesta(nascimento: string | null | undefined, dataFesta: string): IdadeDaFesta | null {
  if (!nascimento || !existe(nascimento) || !existe(dataFesta) || nascimento > dataFesta) return null;
  const ano = Number(dataFesta.slice(0, 4));
  const passou = aniversarioEm(nascimento, ano) <= dataFesta;
  const proximo = aniversarioEm(nascimento, passou ? ano + 1 : ano);
  const vaiFazer = dias(proximo) - dias(dataFesta) <= DIAS_ANTES_DO_ANIVERSARIO;
  const idade = ano - Number(nascimento.slice(0, 4)) - (passou ? 0 : 1) + (vaiFazer ? 1 : 0);
  return idade > IDADE_MAXIMA ? null : { idade, fazEm: vaiFazer ? proximo : null };
}

/** "6 anos", "1 ano", "Menos de 1 ano" ou "6 anos, que faz em 20/05". */
export function textoIdadeDaFesta({ idade, fazEm }: IdadeDaFesta) {
  const anos = idade < 1 ? "Menos de 1 ano" : idade === 1 ? "1 ano" : `${idade} anos`;
  return fazEm ? `${anos}, que faz em ${fazEm.slice(8)}/${fazEm.slice(5, 7)}` : anos;
}
