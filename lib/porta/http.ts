import { ZodError } from 'zod';
import { json, respostaDeErro } from '../equipe/http';

/** Erros das rotas da porta: iguais aos da equipe, com código fixo também para dado inválido, para a fila do aparelho não ler o texto. */
export function respostaDaPorta(error: unknown) {
  if (error instanceof ZodError || error instanceof SyntaxError) return json({ ok: false, erro: 'Dados inválidos. Confira os campos.', codigo: 'DADOS_INVALIDOS' }, 400);
  return respostaDeErro(error);
}
