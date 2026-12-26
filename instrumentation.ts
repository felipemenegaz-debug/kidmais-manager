import type { Instrumentation } from 'next';
import { instalarErrosDoProcesso } from './lib/http/erros-do-processo.ts';
import { instalarRegistroDeRejeicoes, registrarErroDaRequisicao } from './lib/http/erros-do-servidor.ts';

/** Uma linha ao iniciar o processo com o estado da troca de host (plano D4), sem o valor de nenhuma variável. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  // Rejeição não tratada: linha sanitizada além da do Next; só registra se o Next já tem ouvinte (não muda vida/morte do processo).
  instalarRegistroDeRejeicoes(process);
  // 6a-2, só em produção (NODE_ENV): formatador de Error por lista de permissão, para a linha crua do próprio Next não
  // levar detail/mensagem de um Error (lib/http/erros-do-processo.ts). Não toca em ouvintes de processo; nunca lança.
  instalarErrosDoProcesso(process.env);
  // Flags com valor fora da convenção (lib/config/flags.ts): só avisa, com nome e motivo, nunca o valor; nunca derruba.
  try {
    const { conferirFlagsNaSubida, linhasDaConferencia } = await import('./lib/config/subida');
    const conferencia = conferirFlagsNaSubida(process.env);
    const avisar = conferencia.foraDaConvencao.length > 0;
    for (const linha of linhasDaConferencia(conferencia)) (avisar ? console.warn : console.info)(linha);
  } catch {
    console.warn('[flags] conferência das flags na subida falhou; a subida continua.');
  }
  // 6c-1: consulta lenta do banco (lib/log/consulta-lenta.ts): só registra a partir de 500 ms, nunca cancela nem muda a
  // consulta. Falha ao carregar não impede a subida; sem o observador, lib/db segue igual.
  try {
    const { instalarObservadorDeConsultaLenta } = await import('./lib/log/consulta-lenta');
    instalarObservadorDeConsultaLenta();
  } catch {
    // Sem a medição; a subida continua.
  }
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
  // Fila da Conversions API da Meta (147) no próprio web: só com META_CAPI_EMBUTIDO=on; envio real só com META_CAPI_ENVIO=real.
  const { cicloMetaLigado, iniciarCicloMeta } = await import('./lib/marketing/meta/ciclo-embutido');
  if (cicloMetaLigado(process.env)) {
    const [{ withTransaction }, { processarCiclo }, { dependenciasGraph }] = await Promise.all([
      import('./lib/db/postgres'), import('./lib/marketing/meta/fila'), import('./lib/marketing/meta/graph'),
    ]);
    iniciarCicloMeta(process.env, {
      processar: () => processarCiclo({ transacao: withTransaction, graph: dependenciasGraph(process.env), env: process.env }),
      agendar: (fn, ms) => setTimeout(fn, ms),
      log: (m) => console.info(m),
    });
  }
  // Conciliação do Pix das parcelas pela conta do buffet (166): sempre ligada. Sem a 166 instalada cada rodada não faz
  // nada; sem a chave de cifra, segue "sem provedor" (SEM_CONCLUSAO em 24 h). PIX_PARCELA_PROVEDOR_ENABLED desliga só a emissão.
  const { ligarCicloPixParcelas } = await import('./lib/pagamentos/pix/parcela/ciclo-embutido');
  ligarCicloPixParcelas(process.env);
  // Retenção de 30 dias da importação por IA (157) no próprio web: só com IMPORTACAO_RETENCAO_EMBUTIDA=on.
  const { retencaoLigada, iniciarRetencao } = await import('./lib/importacao-contrato/retencao-embutida');
  if (retencaoLigada(process.env)) {
    const [{ withTransaction }, { processarRetencao }] = await Promise.all([
      import('./lib/db/postgres'), import('./lib/importacao-contrato/eliminacao'),
    ]);
    iniciarRetencao(process.env, {
      processar: (inicio) => processarRetencao({ transacao: withTransaction, inicio }),
      agendar: (fn, ms) => setTimeout(fn, ms),
      log: (m) => console.info(m),
    });
  }
  // Limpeza por prazo dos profissionais da Equipe (D-EF-8): só com EQUIPE_LIMPEZA_PRAZO ("contar" só conta; "apagar" remove).
  const { modoDaLimpeza, iniciarLimpeza } = await import('./lib/equipe/limpeza-prazo-embutida');
  if (modoDaLimpeza(process.env)) {
    const [{ withTransaction, withTransacaoLeitura }, { processarLimpeza }] = await Promise.all([
      import('./lib/db/postgres'), import('./lib/equipe/limpeza-prazo'),
    ]);
    iniciarLimpeza(process.env, {
      processar: (modo, inicio) => processarLimpeza({ modo, inicio, transacao: withTransaction, leitura: withTransacaoLeitura }),
      agendar: (fn, ms) => setTimeout(fn, ms),
    });
  }
}

/** Erro que escapou de página, rota, ação ou proxy: uma linha sanitizada (lib/http/erros-do-servidor.ts), sem query nem objeto cru. */
export const onRequestError: Instrumentation.onRequestError = (erro, pedido, contexto) => {
  registrarErroDaRequisicao(erro, pedido, contexto);
};
