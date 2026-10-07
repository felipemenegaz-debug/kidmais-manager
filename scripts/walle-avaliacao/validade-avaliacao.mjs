// Validade de um resultado do avaliar.mjs como AVALIAÇÃO REAL CONCLUÍDA (rodada 30, pedido do Felipe em 07/10):
// ensaio simulado e execução sem chamadas bem-sucedidas NÃO contam. Só lê o JSON; nenhuma rede, modelo ou banco.
//
//   node validade-avaliacao.mjs <resultado.json> <sha esperado> [invalidas.json]
//   → imprime uma linha JSON { valida, motivo, chamadas, sucesso, falhas } e sai com 0 (válida) ou 1 (inválida/ausente).
//
// Válida somente se: modo "ia" (não "ia-simulado"), execução real registrada, git.sha igual ao esperado, árvore limpa,
// pelo menos 1 chamada bem-sucedida, nenhuma falha HTTP_4XX/SEM_CHAVE/SEM_MODELO (recusa do provedor = infraestrutura),
// taxa de sucesso >= 90% das chamadas e o resultado não marcado em invalidas.json.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const SUCESSO_MINIMO = 0.9;
export const FALHAS_DE_INFRAESTRUTURA = ['HTTP_4XX', 'SEM_CHAVE', 'SEM_MODELO'];

export function validade(j, shaEsperado, invalidas = {}, nomeArquivo = '') {
  if (!j) return { valida: false, motivo: 'resultado ausente' };
  const m = j.metricas?.modelo ?? {};
  const base = { chamadas: m.chamadas ?? 0, sucesso: m.sucesso ?? 0, falhas: m.falhas ?? [] };
  const marcada = invalidas[nomeArquivo];
  if (marcada) return { ...base, valida: false, motivo: `marcada como inválida: ${marcada.motivo}` };
  if (j.modo !== 'ia') return { ...base, valida: false, motivo: `modo ${j.modo ?? '?'} (ensaio simulado ou regras não contam)` };
  if (!j.execucao) return { ...base, valida: false, motivo: 'sem execução real registrada' };
  if (j.git?.sha !== shaEsperado) return { ...base, valida: false, motivo: `SHA ${j.git?.sha ?? 'ausente'} diferente do esperado` };
  if (j.git?.alterada) return { ...base, valida: false, motivo: 'árvore alterada' };
  if (!base.sucesso) return { ...base, valida: false, motivo: 'nenhuma chamada bem-sucedida' };
  const infra = base.falhas.filter((f) => FALHAS_DE_INFRAESTRUTURA.includes(f));
  if (infra.length) return { ...base, valida: false, motivo: `recusa do provedor (${[...new Set(infra)].join(', ')}): falha de infraestrutura` };
  if (base.sucesso / Math.max(1, base.chamadas) < SUCESSO_MINIMO) return { ...base, valida: false, motivo: `só ${base.sucesso}/${base.chamadas} chamadas bem-sucedidas (< ${SUCESSO_MINIMO * 100}%)` };
  return { ...base, valida: true, motivo: base.falhas.length ? `válida, com ${base.falhas.length} falha(s) tratadas (${[...new Set(base.falhas)].join(', ')})` : 'válida' };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'))) {
  const [arquivo, sha, invalidasArq] = process.argv.slice(2);
  const j = arquivo && existsSync(arquivo) ? JSON.parse(readFileSync(arquivo, 'utf8')) : null;
  const invalidas = invalidasArq && existsSync(invalidasArq) ? JSON.parse(readFileSync(invalidasArq, 'utf8')).resultados ?? {} : {};
  const r = validade(j, sha, invalidas, arquivo ? path.basename(arquivo) : '');
  console.log(JSON.stringify(r));
  process.exit(r.valida ? 0 : 1);
}
