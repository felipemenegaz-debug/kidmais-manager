import { ZodError } from 'zod';
import { json, respostaDeErro } from '../equipe/http';
import { FestaError } from '../festas/domain';
import { PortaError } from './service';

/** Erros das rotas da porta: iguais aos da equipe, com código fixo também para dado inválido e para a estrutura da festa incompleta
 * (validarAmbienteFesta), para a fila do aparelho não ler o texto. */
export function respostaDaPorta(error: unknown) {
  if (error instanceof ZodError || error instanceof SyntaxError) return json({ ok: false, erro: 'Dados inválidos. Confira os campos.', codigo: 'DADOS_INVALIDOS' }, 400);
  if (error instanceof FestaError && error.status === 503) return respostaDeErro(Object.assign(new PortaError(error.message, 'INDISPONIVEL', 503), { cause: error }));
  return respostaDeErro(error);
}
