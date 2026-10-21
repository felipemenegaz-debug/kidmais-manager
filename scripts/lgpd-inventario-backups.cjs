/* eslint-disable @typescript-eslint/no-require-imports */
// Inventário LOCAL de cópias de banco (dumps, exportações, clusters PostgreSQL) para a regra de 90 dias.
// Procedimento: docs/lgpd/BACKUPS-E-COPIAS.md.
//
// SOMENTE METADADOS: usa apenas readdirSync (nomes) e lstatSync (data e tamanho). Nunca abre, lê, copia, move ou apaga
// arquivos, não segue atalhos (symlinks/junções) e não conecta a banco nem à rede. A exclusão é sempre manual (Felipe).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const LIMITE_PADRAO_DIAS = 90;
const PROFUNDIDADE_PADRAO = 14;
const DIA_MS = 86400000;
const SQL_GRANDE_BYTES = 5 * 1024 * 1024;
/** Pastas que nunca guardam cópia de banco e deixariam a varredura lenta. */
const IGNORAR = new Set(['node_modules', '.git', '.next', '.turbo', '.cache', '$Recycle.Bin', 'System Volume Information']);
const EXT_DUMP = ['.dump', '.backup', '.pgdump', '.pg_dump'];
const EXT_COMPACTADO = ['.tar.gz', '.tgz', '.tar', '.zip', '.7z', '.rar', '.gz'];
/** Extensões genéricas: só contam com nome sugestivo ou tamanho de banco (evita .bak de jogos e editores). */
const EXT_GENERICA = ['.sql', '.sql.gz', '.bak'];
/** Nome que sugere cópia de banco. Inclui o padrão das exportações do Render (2026-09-21T10_27Z). */
const NOME_SUGESTIVO = /backup|bakcup|bkp|dump|export|restaura|recovery|pitr|\d{4}-\d{2}-\d{2}T\d{2}[_:\-\uF03A]\d{2}Z/i;
const DATA_NO_NOME = /(\d{4})-(\d{2})-(\d{2})T(\d{2})[_:\-\uF03A](\d{2})Z/;

const termina = (nome, lista) => lista.some((ext) => nome.toLowerCase().endsWith(ext));

/** Classifica um arquivo só pelo nome e pelo tamanho. null = não é cópia de banco. */
function classificarArquivo(nome, tamanho) {
  if (termina(nome, EXT_DUMP)) return 'DUMP';
  if (/^backup-.+\.json$/i.test(nome)) return 'REGISTRO_DE_BACKUP';
  if (termina(nome, EXT_GENERICA)) return NOME_SUGESTIVO.test(nome) || tamanho >= SQL_GRANDE_BYTES ? (termina(nome, ['.bak']) ? 'DUMP' : 'SQL') : null;
  if (termina(nome, EXT_COMPACTADO)) return NOME_SUGESTIVO.test(nome) ? 'COMPACTADO' : null;
  return null;
}

/** Classifica uma pasta pelos NOMES do que ela contém (sem abrir nada). */
function classificarDiretorio(nomes) {
  if (nomes.includes('toc.dat')) return 'EXPORTACAO_EM_PASTA';
  if (nomes.includes('PG_VERSION') && nomes.includes('base')) return 'CLUSTER_POSTGRES';
  return null;
}

function dataDoNome(nome) {
  const m = DATA_NO_NOME.exec(nome);
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  return Number.isFinite(t) ? new Date(t) : null;
}

/** Soma tamanhos e acha a modificação mais recente dentro de uma pasta, sem seguir atalhos. */
function medirPasta(fsImpl, dir, erros) {
  let bytes = 0, arquivos = 0, maisRecente = 0;
  const pilha = [dir];
  while (pilha.length) {
    const atual = pilha.pop();
    let itens;
    try { itens = fsImpl.readdirSync(atual, { withFileTypes: true }); }
    catch (e) { erros.push({ caminho: atual, codigo: e.code || 'ERRO' }); continue; }
    for (const item of itens) {
      const caminho = path.join(atual, item.name);
      if (item.isSymbolicLink()) continue;
      if (item.isDirectory()) { pilha.push(caminho); continue; }
      try { const st = fsImpl.lstatSync(caminho); bytes += st.size; arquivos += 1; maisRecente = Math.max(maisRecente, st.mtimeMs); }
      catch (e) { erros.push({ caminho, codigo: e.code || 'ERRO' }); }
    }
  }
  return { bytes, arquivos, maisRecente };
}

/**
 * Varre as raízes e devolve os candidatos. Opções: fsImpl (só readdirSync/lstatSync são usados), agora (Date),
 * limiteDias, profundidade.
 */
function inventariar(raizes, opcoes = {}) {
  const fsImpl = opcoes.fsImpl || fs;
  const agora = opcoes.agora || new Date();
  const limiteDias = opcoes.limiteDias ?? LIMITE_PADRAO_DIAS;
  const profundidade = opcoes.profundidade ?? PROFUNDIDADE_PADRAO;
  const itens = [], erros = [], vistas = [];
  const registrar = (caminho, tipo, bytes, mtimeMs, extra = {}) => {
    const nome = path.basename(caminho);
    const doNome = dataDoNome(nome) || dataDoNome(path.basename(path.dirname(caminho)));
    const referencia = doNome && doNome.getTime() < mtimeMs ? doNome.getTime() : mtimeMs;
    // Arquivo gravado durante a varredura não fica com idade negativa.
    const idadeDias = Math.max(0, Math.floor((agora.getTime() - referencia) / DIA_MS));
    itens.push({
      caminho, tipo, bytes, modificadoEm: new Date(mtimeMs).toISOString(), dataNoNome: doNome ? doNome.toISOString() : null,
      idadeDias, situacao: idadeDias > limiteDias ? 'VENCIDO' : 'NO_PRAZO', ...extra,
    });
  };
  for (const raiz of raizes) {
    let st;
    try { st = fsImpl.lstatSync(raiz); }
    catch (e) { erros.push({ caminho: raiz, codigo: e.code || 'ERRO' }); continue; }
    vistas.push(raiz);
    if (!st.isDirectory()) {
      const tipo = classificarArquivo(path.basename(raiz), st.size);
      if (tipo) registrar(raiz, tipo, st.size, st.mtimeMs);
      continue;
    }
    const pilha = [{ dir: raiz, nivel: 0 }];
    while (pilha.length) {
      const { dir, nivel } = pilha.pop();
      let entradas;
      try { entradas = fsImpl.readdirSync(dir, { withFileTypes: true }); }
      catch (e) { erros.push({ caminho: dir, codigo: e.code || 'ERRO' }); continue; }
      const tipoPasta = classificarDiretorio(entradas.map((e) => e.name));
      if (tipoPasta) {
        const m = medirPasta(fsImpl, dir, erros);
        registrar(dir, tipoPasta, m.bytes, m.maisRecente || fsImpl.lstatSync(dir).mtimeMs, { arquivos: m.arquivos });
        continue;
      }
      for (const entrada of entradas) {
        const caminho = path.join(dir, entrada.name);
        if (entrada.isSymbolicLink()) continue;
        if (entrada.isDirectory()) {
          if (!IGNORAR.has(entrada.name) && !entrada.name.startsWith('.next-') && nivel < profundidade) pilha.push({ dir: caminho, nivel: nivel + 1 });
          continue;
        }
        const nome = entrada.name;
        const preTipo = classificarArquivo(nome, SQL_GRANDE_BYTES);
        if (!preTipo) continue;
        try {
          const s = fsImpl.lstatSync(caminho);
          const tipo = classificarArquivo(nome, s.size);
          if (tipo) registrar(caminho, tipo, s.size, s.mtimeMs);
        } catch (e) { erros.push({ caminho, codigo: e.code || 'ERRO' }); }
      }
    }
  }
  itens.sort((a, b) => b.idadeDias - a.idadeDias || a.caminho.localeCompare(b.caminho));
  const vencidos = itens.filter((i) => i.situacao === 'VENCIDO');
  return {
    geradoEm: agora.toISOString(), limiteDias, raizes: vistas, itens, erros,
    resumo: { itens: itens.length, vencidos: vencidos.length, bytes: itens.reduce((s, i) => s + i.bytes, 0), bytesVencidos: vencidos.reduce((s, i) => s + i.bytes, 0) },
  };
}

/** Pastas conhecidas no computador de Felipe (só as que existem entram). */
function raizesPadrao(env = process.env, fsImpl = fs) {
  const perfil = env.USERPROFILE || os.homedir();
  const candidatas = [
    'D:/glass/KidMais Manager',
    'D:/glass/_retirado-do-C-20261020',
    'D:/KidMais',
    path.join(perfil, 'kidmais-backups-staging'),
    path.join(perfil, 'kidmais-runtime'),
    path.join(perfil, 'Downloads'),
    path.join(perfil, 'Documents'),
    path.join(perfil, 'Desktop'),
    path.join(perfil, 'OneDrive'),
  ];
  // Pastas temporárias de tarefas antigas (ex.: D:/kidmais-tmp-20261019) na raiz de C: e D:.
  for (const disco of ['C:/', 'D:/']) {
    try { for (const nome of fsImpl.readdirSync(disco)) if (/^kidmais-tmp-/i.test(nome)) candidatas.push(path.join(disco, nome)); }
    catch { /* disco ausente */ }
  }
  return candidatas.filter((c) => { try { return fsImpl.lstatSync(c).isDirectory(); } catch { return false; } });
}

function tamanhoLegivel(bytes) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i += 1; }
  return (i === 0 ? String(v) : v.toFixed(1).replace('.', ',')) + ' ' + u[i];
}

function formatarTexto(r) {
  const linhas = [`Inventário de cópias locais — gerado em ${r.geradoEm} — limite ${r.limiteDias} dias`, `Raízes: ${r.raizes.join(' | ') || '(nenhuma)'}`, ''];
  for (const i of r.itens) linhas.push([i.situacao.padEnd(8), String(i.idadeDias).padStart(5) + ' d', i.modificadoEm.slice(0, 10), tamanhoLegivel(i.bytes).padStart(10), i.tipo.padEnd(20), i.caminho].join('  '));
  linhas.push('', `Total: ${r.resumo.itens} itens (${tamanhoLegivel(r.resumo.bytes)}); vencidos: ${r.resumo.vencidos} (${tamanhoLegivel(r.resumo.bytesVencidos)}).`);
  if (r.erros.length) linhas.push(`Sem acesso (${r.erros.length}): ` + r.erros.slice(0, 20).map((e) => `${e.caminho} [${e.codigo}]`).join('; '));
  linhas.push('Nada foi aberto, lido ou apagado. A exclusão é manual: docs/lgpd/BACKUPS-E-COPIAS.md.');
  return linhas.join('\n');
}

function formatarMarkdown(r) {
  const esc = (s) => String(s).replace(/\|/g, '\\|');
  const linhas = [`Gerado em ${r.geradoEm}; limite ${r.limiteDias} dias.`, '', '| Situação | Idade (dias) | Modificado em | Data no nome | Tamanho | Tipo | Caminho |', '|---|---|---|---|---|---|---|'];
  for (const i of r.itens) linhas.push(`| ${i.situacao} | ${i.idadeDias} | ${i.modificadoEm.slice(0, 16)}Z | ${i.dataNoNome ? i.dataNoNome.slice(0, 16) + 'Z' : '—'} | ${tamanhoLegivel(i.bytes)} | ${i.tipo} | \`${esc(i.caminho)}\` |`);
  linhas.push('', `Total: ${r.resumo.itens} itens (${tamanhoLegivel(r.resumo.bytes)}); vencidos: ${r.resumo.vencidos}.`);
  return linhas.join('\n');
}

function lerArgumentos(argv) {
  const a = { raizes: [], padrao: false, formato: 'texto', limiteDias: LIMITE_PADRAO_DIAS, profundidade: PROFUNDIDADE_PADRAO, agora: null, falharSeVencido: false };
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    const valor = () => { const v = argv[++i]; if (v === undefined) throw new Error('VALOR_AUSENTE ' + k); return v; };
    if (k === '--raiz') a.raizes.push(valor());
    else if (k === '--padrao') a.padrao = true;
    else if (k === '--json') a.formato = 'json';
    else if (k === '--markdown') a.formato = 'markdown';
    else if (k === '--dias') { a.limiteDias = Number(valor()); if (!Number.isInteger(a.limiteDias) || a.limiteDias < 1) throw new Error('DIAS_INVALIDO'); }
    else if (k === '--profundidade') { a.profundidade = Number(valor()); if (!Number.isInteger(a.profundidade) || a.profundidade < 0) throw new Error('PROFUNDIDADE_INVALIDA'); }
    else if (k === '--agora') { a.agora = new Date(valor()); if (Number.isNaN(a.agora.getTime())) throw new Error('AGORA_INVALIDO'); }
    else if (k === '--falhar-se-vencido') a.falharSeVencido = true;
    else throw new Error('ARGUMENTO_DESCONHECIDO ' + k);
  }
  if (!a.raizes.length) a.padrao = true;
  return a;
}

function main(argv = process.argv.slice(2), saida = console.log) {
  const a = lerArgumentos(argv);
  const raizes = [...a.raizes, ...(a.padrao ? raizesPadrao() : [])];
  const r = inventariar(raizes, { agora: a.agora || new Date(), limiteDias: a.limiteDias, profundidade: a.profundidade });
  saida(a.formato === 'json' ? JSON.stringify(r, null, 2) : a.formato === 'markdown' ? formatarMarkdown(r) : formatarTexto(r));
  return a.falharSeVencido && r.resumo.vencidos > 0 ? 3 : 0;
}

if (require.main === module) {
  try { process.exitCode = main(); }
  catch (e) { console.error(String(e.message).slice(0, 200)); console.error('Uso: node scripts/lgpd-inventario-backups.cjs [--raiz <pasta>]... [--padrao] [--dias 90] [--json|--markdown] [--falhar-se-vencido]'); process.exitCode = 2; }
}

module.exports = { LIMITE_PADRAO_DIAS, classificarArquivo, classificarDiretorio, dataDoNome, inventariar, raizesPadrao, lerArgumentos, formatarTexto, formatarMarkdown, tamanhoLegivel, main };
