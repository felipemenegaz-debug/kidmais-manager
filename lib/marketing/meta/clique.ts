const FBCLID = /^[A-Za-z0-9_-]{1,500}$/;
export const FORMATO_FBC = /^fb\.1\.\d{10,16}\.[A-Za-z0-9_-]{1,500}$/;
const CHAVE = 'kidmais.meta.clique';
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

export function guardarClique(storage: StorageClique, busca: string, agora: number) {
  try {
    const fbclid = new URLSearchParams(busca).get('fbclid');
    const anterior = lerClique(storage.getItem(CHAVE));
    if (fbclid && FBCLID.test(fbclid) && anterior?.fbclid !== fbclid) {
      storage.setItem(CHAVE, JSON.stringify({ fbclid, primeiroEm: agora }));
    } else if (anterior && agora - anterior.primeiroEm > DURACAO_MS) {
      storage.removeItem(CHAVE);
    }
  } catch {
    // O navegador pode bloquear o armazenamento.
  }
}

export function lerFbc(storage: StorageClique, agora: number): string | undefined {
  try {
    const clique = lerClique(storage.getItem(CHAVE));
    if (!clique) return;
    const idade = agora - clique.primeiroEm;
    if (idade > DURACAO_MS) storage.removeItem(CHAVE);
    if (idade >= 0 && idade <= DURACAO_MS) return montarFbc(clique);
  } catch {
    // O navegador pode bloquear o armazenamento.
  }
}
