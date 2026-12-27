import { UFS, type Endereco } from './endereco-texto.ts';

/** Endereço pelo CEP no aplicativo: usa a mesma consulta do fechamento (/api/endereco/consultar-cep). Só o CEP é enviado. */
export type AchadoPeloCep = Pick<Endereco, 'cep' | 'logradouro' | 'bairro' | 'cidade' | 'uf'>;
const CAMPOS = ['logradouro', 'bairro', 'cidade', 'uf'] as const;

export const cepSoNumeros = (cep: string) => cep.replace(/\D/g, '');
/** Com números a mais, fica como veio: cortar daria o endereço de outro CEP. */
export function cepNaTela(cep: string) {
  const d = cepSoNumeros(cep);
  return d.length > 8 ? cep : d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

/** Cada mudança: no fim, o hífen entra sozinho; no meio, o texto fica como a pessoa deixou, para o cursor não pular. */
export function cepAoDigitar(texto: string, anterior: string) {
  const n = cepSoNumeros(texto).length;
  if (n > 8) return texto.replace(/[^\d-]/g, '').slice(0, 20);
  return n === 8 || texto.startsWith(anterior) || anterior.startsWith(texto) ? cepNaTela(texto) : texto.replace(/[^\d-]/g, '');
}

/** O mesmo CEP digitado de novo: volta só o que ficou vazio. */
export function reporVazios(atual: Endereco, achado: AchadoPeloCep): Endereco {
  const r = { ...atual };
  for (const k of CAMPOS) if (!r[k].trim()) r[k] = achado[k];
  return r;
}

/** Tira da tela a rua, o bairro, a cidade e o estado do CEP anterior, também o que a pessoa escreveu com ele. */
export const semEndereco = (atual: Endereco): Endereco => ({ ...atual, logradouro: '', bairro: '', cidade: '', uf: '' });

/** Junta o que a consulta trouxe. Fica como está o campo em que a pessoa mexeu com este CEP na tela (`mexidos`) e o que a consulta não trouxe. */
export function completarPeloCep(atual: Endereco, mexidos: ReadonlySet<keyof Endereco>, achado: AchadoPeloCep): Endereco {
  if (cepSoNumeros(atual.cep) !== achado.cep) return atual;
  const r = { ...atual };
  for (const k of CAMPOS) if (!mexidos.has(k) && achado[k]) r[k] = achado[k];
  return r;
}

/** null quando o CEP não existe; exceção quando não deu para consultar. */
export async function consultarCep(cep: string): Promise<AchadoPeloCep | null> {
  const r = await fetch('/api/endereco/consultar-cep', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cep }), cache: 'no-store' });
  if (r.status === 404) return null;
  const j = await r.json() as Partial<AchadoPeloCep>;
  if (!r.ok) throw new Error('consulta de CEP');
  const uf = (UFS as readonly string[]).includes(j.uf ?? '') ? j.uf! : '';
  return { cep, logradouro: j.logradouro ?? '', bairro: j.bairro ?? '', cidade: j.cidade ?? '', uf };
}
