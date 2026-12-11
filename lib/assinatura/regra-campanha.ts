// Regra da campanha Fundador, usada também pelos textos que a tela (componente client) mostra. Fica fora de
// campanha.ts para o navegador não puxar o leitor de flags (lib/config/ler.ts) nem o registro.
/** Regra decidida por Felipe em 22/10/2026 (D1, D2, D3). O banco fixa D1 e D3; D2 é fixada aqui, na ativação. */
export const REGRA_APROVADA = Object.freeze({ elegibilidade: 'OFERTA_PERSISTIDA', contagem: 'CALENDARIO_LOCAL', validadeDias: 7, decididaEm: '2026-10-22' } as const);
