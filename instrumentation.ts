/** Uma linha ao iniciar o processo com o estado da troca de host (plano D4), sem o valor de nenhuma variável. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { linhaDeLogDoEndereco } = await import('./lib/enderecos/diagnostico');
  console.info(linhaDeLogDoEndereco(process.env));
  // Com NEXT_MANUAL_SIG_HANDLE, o desligamento espera as gerações de convite em curso (lib/convites/desligamento.ts).
  const { identificarProcesso, instalarDesligamento } = await import('./lib/convites/desligamento');
  if (instalarDesligamento()) console.info(`[convites] Desligamento espera gerações em curso (${identificarProcesso()}).`);
  // Avisos do comprovante do sinal no próprio web (só com PRE_RESERVA_COMPROVANTE e PRE_RESERVA_COMPROVANTE_AVISOS_EMBUTIDO).
  const { avisosEmbutidosLigados, iniciarAvisosEmbutidos } = await import('./lib/pre-reserva/comprovante-avisos-embutido');
  if (avisosEmbutidosLigados(process.env)) {
    const [{ withTransaction }, { criarEnviarEmail, origemPublica }, { processarAvisosComprovantes }] = await Promise.all([
      import('./lib/db/postgres'), import('./lib/acessos/email'), import('./lib/pre-reserva/comprovante-avisos'),
    ]);
    iniciarAvisosEmbutidos(process.env, {
      processar: () => processarAvisosComprovantes({ transacao: withTransaction, enviar: criarEnviarEmail(), env: process.env, origem: origemPublica() }),
      agendar: (fn, ms) => setTimeout(fn, ms),
      log: (m) => console.info(m),
    });
  }
}
