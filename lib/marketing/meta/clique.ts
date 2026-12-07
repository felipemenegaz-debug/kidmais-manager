const FBCLID = /^[A-Za-z0-9_-]{1,500}$/;
export const FORMATO_FBC = /^fb\.1\.\d{10,16}\.[A-Za-z0-9_-]{1,500}$/;
const PREFIXO_CHAVE = 'kidmais.meta.clique.';
const DURACAO_MS = 90 * 24 * 60 * 60 * 1000;

type Clique = { fbclid: string; primeiroEm: number };
type StorageClique = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function lerClique(valor: string | null): Clique | undefined {
  if (!valor) return;
  try {
    const clique: Clique | null = JSON.parse(valor);
    if (typeof clique?.fbclid === 'string' && FBCLID.test(clique.fbclid) &&
        Number.isSafeInteger(clique.primeiroEm) && FORMATO_FBC.test(montarFbc(clique))) return clique;
  } catch {
    // Entrada local corrompida.
  }
}

function montarFbc({ fbclid, primeiroEm }: Clique): string {
  return `fb.1.${primeiroEm}.${fbclid}`;
}

export function fbclidValido(valor: string | null | undefined): valor is string {
  return Boolean(valor && FBCLID.test(valor));
}

export function guardarClique(storage: StorageClique, empresaId: string, busca: URLSearchParams, agora: number) {
  const chave = PREFIXO_CHAVE + empresaId;
  try {
    const fbclid = busca.get('fbclid');
    const anterior = lerClique(storage.getItem(chave));
    const expirou = anterior !== undefined && agora - anterior.primeiroEm > DURACAO_MS;
    if (fbclidValido(fbclid) && (expirou || anterior?.fbclid !== fbclid)) {
      storage.setItem(chave, JSON.stringify({ fbclid, primeiroEm: agora }));
    } else if (expirou) {
      storage.removeItem(chave);
    }
  } catch {
    // O navegador pode bloquear o armazenamento.
  }
}

export function lerFbc(storage: StorageClique, empresaId: string, agora: number): string | undefined {
  const chave = PREFIXO_CHAVE + empresaId;
  try {
    const clique = lerClique(storage.getItem(chave));
    if (!clique) return;
    const idade = agora - clique.primeiroEm;
    if (idade > DURACAO_MS) storage.removeItem(chave);
    if (idade >= 0 && idade <= DURACAO_MS) return montarFbc(clique);
  } catch {
    // O navegador pode bloquear o armazenamento.
  }
}
