// Regra pura dos escopos da conexão, usada também pela tela (componente client). Fica fora de config.ts para o
// navegador não puxar o leitor de flags (lib/config/ler.ts) nem o registro.
/**
 * `oportunidades:write` só funciona junto com `oportunidades:read` (registrarFollowup exige as duas). A escrita sozinha
 * criaria uma conexão com uma permissão que não serve para nada: a tela e o servidor recusam essa combinação.
 */
export function escritaSemLeitura(escopos: readonly string[]) {
  return escopos.includes("oportunidades:write") && !escopos.includes("oportunidades:read");
}
