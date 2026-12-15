// Ambiente dos processos filhos (`next build` e `next start`) dos roteiros de evidência de observabilidade
// (scripts/evidencia-erros-next-start.cjs e scripts/evidencia-requisicao-next-start.cjs).
//
// O servidor de evidência carrega o instrumentation.ts real. Com o ambiente inteiro do shell, uma flag de job
// (META_CAPI_EMBUTIDO, por exemplo) e um DATABASE_URL herdados ligariam o ciclo real sobre um banco de verdade. Por
// isso o filho recebe só a lista abaixo, do sistema, mais o que o roteiro define. Variável nova entra aqui pelo nome;
// NODE_OPTIONS fica fora de propósito (aceita --require e --env-file).
const VARIAVEIS_DE_SISTEMA = [
  // Executáveis e interpretador de comandos
  "PATH", "PATHEXT", "COMSPEC", "SHELL",
  // Windows: diretórios do sistema (sem SYSTEMROOT, rede e crypto do Node falham)
  "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "PROGRAMDATA", "OS", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE",
  // Pasta do usuário e temporários
  "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR",
  // Idioma e fuso
  "LANG", "LC_ALL", "TZ",
];

/**
 * Só as variáveis de sistema presentes em `pai` (no Windows o nome não distingue maiúsculas: `Path`, `SystemRoot`) e as
 * `proprias` do roteiro, que prevalecem.
 */
function ambienteDoFilho(pai, proprias = {}) {
  const permitidas = new Set(VARIAVEIS_DE_SISTEMA);
  const herdadas = Object.entries(pai).filter(([nome, valor]) => valor !== undefined && permitidas.has(nome.toUpperCase()));
  return { ...Object.fromEntries(herdadas), ...proprias };
}

module.exports = { ambienteDoFilho };
