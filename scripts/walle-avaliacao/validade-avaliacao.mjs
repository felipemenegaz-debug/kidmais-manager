// Validade de um resultado do avaliar.mjs como AVALIAÇÃO REAL CONCLUÍDA (rodada 30, pedido do Felipe em 07/10):
// ensaio simulado e execução sem chamadas bem-sucedidas NÃO contam. Só lê o JSON; nenhuma rede, modelo ou banco.
//
//   node validade-avaliacao.mjs <resultado.json> <sha esperado> [invalidas.json]
//   → imprime uma linha JSON { valida, motivo, execucao, chamadas, sucesso, falhas } e sai com 0 (válida) ou 1.
//   node validade-avaliacao.mjs --procurar <pasta> <versao> <NN> <sha esperado> [invalidas.json]
//   → procura, entre TODOS os arquivos <versao>-holdoutNN-ia*.json da pasta (inclusive os renomeados -INVALIDA-*), uma
//     execução válida; imprime { valida, motivo, execucao, arquivo, ... } da válida mais recente (ou o motivo da última).
//
// Válida somente se: modo "ia" (não "ia-simulado"), execução real registrada, git.sha igual ao esperado, árvore limpa,
// pelo menos 1 chamada bem-sucedida, nenhuma falha HTTP_4XX/SEM_CHAVE/SEM_MODELO (recusa do provedor = infraestrutura),
// taxa de sucesso >= 90% das chamadas e a EXECUÇÃO não marcada em invalidas.json.
// A marca de invalidez é do IDENTIFICADOR DA EXECUÇÃO (j.execucao), nunca do nome do arquivo: até 977300c era pelo nome,
// e a execução nova e válida da r29 × h30 (muy6vc62) herdou a marca da antiga (muy39q5g) e foi renomeada.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const SUCESSO_MINIMO = 0.9;
export const FALHAS_DE_INFRAESTRUTURA = ['HTTP_4XX', 'SEM_CHAVE', 'SEM_MODELO'];

// invalidas.json: { execucoes: { "<execucao>": { motivo } } }. Formato antigo (resultados por nome de arquivo) é recusado
// em vez de aplicado, para não voltar a marcar uma execução nova pelo nome.
export function lerInvalidas(arquivo) {
  if (!arquivo || !existsSync(arquivo)) return {};
  const j = JSON.parse(readFileSync(arquivo, 'utf8'));
  if (j.resultados && !j.execucoes) throw new Error(`${arquivo}: registro por nome de arquivo (formato antigo); use "execucoes" por identificador de execução`);
  return j.execucoes ?? {};
}

export function validade(j, shaEsperado, invalidasPorExecucao = {}) {
  if (!j) return { valida: false, motivo: 'resultado ausente', execucao: null };
  const m = j.metricas?.modelo ?? {};
  const base = { execucao: j.execucao ?? null, chamadas: m.chamadas ?? 0, sucesso: m.sucesso ?? 0, falhas: m.falhas ?? [] };
  const marcada = j.execucao ? invalidasPorExecucao[j.execucao] : null;
  if (marcada) return { ...base, valida: false, motivo: `execução marcada como inválida: ${marcada.motivo}` };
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

const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Todos os resultados de IA real de <versao> × holdout NN na pasta: o nome canônico e os preservados (-INVALIDA-<id>).
// Ensaios simulados (-ia-simulado*) e os .md não entram.
export function resultadosIa(pasta, versao, n) {
  if (!pasta || !existsSync(pasta)) return [];
  const re = new RegExp(`^${escapar(versao)}-holdout${escapar(String(n))}-ia(?:-INVALIDA-[a-z0-9]+)?\\.json$`, 'i');
  return readdirSync(pasta).filter((f) => re.test(f)).map((f) => path.join(pasta, f));
}

// Execução válida mais recente (executadoEm) entre os resultados; senão, o motivo de cada uma.
export function procurarValida(pasta, versao, n, shaEsperado, invalidasPorExecucao = {}) {
  const avaliados = resultadosIa(pasta, versao, n).map((arquivo) => {
    const j = JSON.parse(readFileSync(arquivo, 'utf8'));
    return { ...validade(j, shaEsperado, invalidasPorExecucao), arquivo, executadoEm: j.executadoEm ?? '' };
  });
  const validas = avaliados.filter((a) => a.valida).sort((a, b) => String(b.executadoEm).localeCompare(String(a.executadoEm)));
  if (validas.length) return { ...validas[0], outras: avaliados.filter((a) => a !== validas[0]).map(({ arquivo, execucao, valida, motivo }) => ({ arquivo: path.basename(arquivo), execucao, valida, motivo })) };
  return { valida: false, execucao: null, arquivo: null, motivo: avaliados.length ? `nenhuma execução válida (${avaliados.map((a) => `${a.execucao ?? path.basename(a.arquivo)}: ${a.motivo}`).join('; ')})` : 'nenhum resultado de IA real', outras: avaliados.map(({ arquivo, execucao, valida, motivo }) => ({ arquivo: path.basename(arquivo), execucao, valida, motivo })) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'))) {
  const a = process.argv.slice(2);
  let r;
  if (a[0] === '--procurar') {
    const [, pasta, versao, n, sha, invalidasArq] = a;
    r = procurarValida(pasta, versao, n, sha, lerInvalidas(invalidasArq));
    if (r.arquivo) r.arquivo = path.basename(r.arquivo);
  } else {
    const [arquivo, sha, invalidasArq] = a;
    const j = arquivo && existsSync(arquivo) ? JSON.parse(readFileSync(arquivo, 'utf8')) : null;
    r = validade(j, sha, lerInvalidas(invalidasArq));
  }
  console.log(JSON.stringify(r));
  process.exit(r.valida ? 0 : 1);
}
