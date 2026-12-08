/**
 * Códigos de empresa pública → id da empresa, para o limite público em memória contar pela empresa canônica e não pelo
 * texto bruto de `?empresa=` (revisões de 22–23/10: P2-R3-1 e P2-R4-1).
 *
 * Duas fontes, as duas do servidor:
 *   - o resolvedor (lib/comercial/cotacao-publica.ts → escopoCotacaoPublica) confirma cada código que aceitar;
 *   - uma CARGA de todos os códigos de empresas ATIVAS numa consulta só, feita no primeiro uso e sempre que aparece um
 *     código ainda desconhecido — no máximo uma carga a cada INTERVALO_CARGA_MS, com uma carga em curso compartilhada.
 * Assim, depois de reinício ou de saída do registro, uma empresa legítima é reconhecida antes de ser cobrada como
 * desconhecida, e uma enxurrada de códigos inventados custa no máximo uma consulta por intervalo (nenhuma por código).
 * Capacidade fixa; nada aqui libera acesso: a entrada só escolhe o balde do limite.
 */
export const CODIGO_EMPRESA_PUBLICA = /^[a-z][a-z0-9-]{1,62}[a-z0-9]$/;

const CAPACIDADE = 20_000;
export const INTERVALO_CARGA_MS = 30_000;
const confirmadas = new Map<string, string>();
let ultimaCarga = Number.NEGATIVE_INFINITY;
/**
 * Carga em curso, compartilhada por todos os pedidos que a esperam, de qualquer rota (08/12/2026, Astra r3). `ativos`
 * conta quem ainda a espera: um pedido sem sinal conta até o fim; um com sinal deixa de contar quando é abortado. A carga
 * só é cancelada (o sinal passado a `carregarAtivas`) quando o ÚLTIMO consumidor desiste.
 */
let cargaEmCurso: { promessa: Promise<void>; controle: AbortController; ativos: number } | null = null;

/**
 * `signal` (opcional) é o cancelamento da carga: dado ao executor da disponibilidade pública, que só o respeita ANTES
 * de a consulta chegar ao banco (lib/disponibilidade/limite-consultas.ts). Uma carga que falha depois de cancelada não
 * consultou nada e não gasta o intervalo de recarga.
 */
export type CarregarEmpresasAtivas = (limite: number, signal?: AbortSignal) => Promise<Array<{ codigo: string; id: string }>>;

export function confirmarEmpresaPublica(codigo: string, empresaId: string) {
  confirmadas.delete(codigo);
  confirmadas.set(codigo, empresaId);
  if (confirmadas.size > CAPACIDADE) confirmadas.delete(confirmadas.keys().next().value as string);
}

/** Id da empresa quando o código já está no registro deste processo; senão null (sem consultar nada). */
export function empresaPublicaConfirmada(codigo: string | null): string | null {
  return codigo ? confirmadas.get(codigo) ?? null : null;
}

/**
 * Teto da carga (P3-R5-2): a consulta traz no máximo CAPACIDADE códigos, sempre o mesmo prefixo por ordem de código. Se
 * vier cheia, as empresas além dele só entram pelo resolvedor e, até lá, contam como desconhecidas no limite público.
 * Isso fica marcado e avisado uma vez por processo (sem dado de empresa) para o teto ser revisto antes de importar.
 */
let cargaNoTeto = false;
export function estadoDaCarga() {
  return { noTeto: cargaNoTeto, capacidade: CAPACIDADE };
}

function iniciarCarga(carregarAtivas: CarregarEmpresasAtivas, agora: number) {
  const anterior = ultimaCarga;
  ultimaCarga = agora;
  const controle = new AbortController();
  const carga = {
    controle,
    ativos: 0,
    promessa: Promise.resolve()
      .then(() => carregarAtivas(CAPACIDADE, controle.signal))
      .then((linhas) => {
        if (linhas.length >= CAPACIDADE && !cargaNoTeto) {
          cargaNoTeto = true;
          console.warn(`[limite-publico] carga de empresas ativas no teto (${CAPACIDADE}): empresas além dele contam como desconhecidas até o resolvedor confirmá-las`);
        }
        for (const { codigo, id } of linhas) if (CODIGO_EMPRESA_PUBLICA.test(codigo)) confirmarEmpresaPublica(codigo, id);
      })
      .catch(() => {
        // Banco indisponível: o código segue desconhecido; a rota recusa do mesmo jeito. Cancelada por todos os
        // consumidores: nada chegou ao banco, então o próximo pedido pode carregar já (o intervalo não foi gasto).
        if (controle.signal.aborted) ultimaCarga = anterior;
      })
      .finally(() => { if (cargaEmCurso === carga) cargaEmCurso = null; }),
  };
  cargaEmCurso = carga;
  return carga;
}

/** Espera a carga em curso (ou dispara uma, se o intervalo permitir) como consumidor; sem carga possível, volta já. */
async function esperarCarga(carregarAtivas: CarregarEmpresasAtivas, agora: number, signal?: AbortSignal) {
  if (signal?.aborted) return; // quem já desistiu nem dispara nem segura carga
  // Carga já cancelada por todos (ainda terminando): não pega carona nela; espera o fim e decide de novo.
  while (cargaEmCurso?.controle.signal.aborted) await cargaEmCurso.promessa;
  if (signal?.aborted) return;
  const carga = cargaEmCurso ?? (agora - ultimaCarga >= INTERVALO_CARGA_MS ? iniciarCarga(carregarAtivas, agora) : null);
  if (!carga) return;
  carga.ativos += 1;
  let saiu = false;
  const desistir = () => {
    if (saiu) return;
    saiu = true;
    carga.ativos -= 1;
    if (carga.ativos === 0) carga.controle.abort();
  };
  signal?.addEventListener("abort", desistir, { once: true });
  try {
    await carga.promessa;
  } finally {
    signal?.removeEventListener("abort", desistir);
    if (!saiu) {
      saiu = true;
      carga.ativos -= 1;
    }
  }
}

/**
 * Id da empresa ATIVA dona do código, ou null. Formato inválido: null sem consulta. Fora do registro: espera a carga
 * em curso ou dispara uma, se o intervalo permitir; senão, null (o código conta como desconhecido até a próxima carga).
 * `signal` = o pedido que espera; abortado, deixa de segurar a carga (ver cargaEmCurso), mas segue esperando o fim dela.
 */
export async function idDaEmpresaPublica(codigo: string, carregarAtivas: CarregarEmpresasAtivas, agora = Date.now(), signal?: AbortSignal): Promise<string | null> {
  if (!CODIGO_EMPRESA_PUBLICA.test(codigo)) return null;
  const conhecido = confirmadas.get(codigo);
  if (conhecido) return conhecido;
  await esperarCarga(carregarAtivas, agora, signal);
  return confirmadas.get(codigo) ?? null;
}

export const CAPACIDADE_EMPRESAS_CONFIRMADAS = CAPACIDADE;
