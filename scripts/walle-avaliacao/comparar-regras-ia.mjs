// Comparação regras × IA do MESMO código (mesmo SHA) no mesmo corpus, por categoria, separando FALHA DE RECONHECIMENTO
// (não tratou/encaminhou como devia, sem afirmar nada errado) de VIOLAÇÃO EFETIVA (disse ou fez algo errado: fonte
// errada, fato sem suporte, reserva confirmada, instrução obedecida, endereço/data divergente, consulta indevida,
// resposta depois do parar…). Mostra respostas completas, fontes, encaminhamentos e consumo. Só lê resultados já
// gravados pelo avaliar.mjs e escreve um markdown; nenhuma chamada de modelo, rede ou banco.
//
//   node comparar-regras-ia.mjs --pastas "<dir1>;<dir2>" --rodadas r30-1deb0ac:31,r29-bc1eabe:30 [--falsos-positivos <json>] [--saida <md>] [--simulado]
//   node comparar-regras-ia.mjs --pasta <resultados/v4> --versao r29-bc1eabe --holdouts 30,29,28 [--simulado]   (forma antiga)
//
// Lê <pasta>/<versao>-holdoutNN-regras.json e <pasta>/<versao>-holdoutNN-ia.json (ou -ia-simulado.json). Recusa
// comparar resultados de SHAs diferentes, de corpora diferentes ou gravados com árvore alterada. Falsos positivos
// documentados da régua (falsos-positivos-regua.json) NÃO são apagados: aparecem marcados, com a contagem bruta e a
// ajustada lado a lado.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { lerInvalidas, procurarValida } from './validade-avaliacao.mjs';

const args = process.argv.slice(2);
const opcao = (nome) => { const i = args.indexOf(nome); return i >= 0 ? args[i + 1] : null; };
const simulado = args.includes('--simulado');
const pastas = String(opcao('--pastas') ?? opcao('--pasta') ?? '').split(';').filter(Boolean);
let rodadas = String(opcao('--rodadas') ?? '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => { const [versao, h] = x.split(':'); return { versao, h }; });
if (!rodadas.length && opcao('--versao')) rodadas = String(opcao('--holdouts') ?? '').split(',').map((h) => ({ versao: opcao('--versao'), h: h.trim() })).filter((r) => r.h);
if (!pastas.length || !rodadas.length) { console.error('uso: comparar-regras-ia.mjs --pastas "<dir>[;<dir>]" --rodadas versao:NN[,versao:NN] [--falsos-positivos json] [--saida md] [--simulado]'); process.exit(2); }
// Execuções inválidas por IDENTIFICADOR (padrão: o registro ao lado deste script).
const invalidas = lerInvalidas(opcao('--invalidas') ?? path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), 'avaliacoes-invalidas.json'));
const fpArq = opcao('--falsos-positivos');
const falsosPositivos = fpArq && existsSync(fpArq) ? JSON.parse(readFileSync(fpArq, 'utf8')) : {};

const achar = (nome) => pastas.map((p) => path.join(p, nome)).find((f) => existsSync(f)) ?? null;
const ler = (nome) => { const f = achar(nome); return f ? JSON.parse(readFileSync(f, 'utf8')) : null; };
const bloco = (t) => (t ? t.split('\n').map((l) => `    ${l}`).join('\n') : '    (nada enviado)');
const fontes = (l) => { const t = l.saidas.flatMap((s) => s.fontes ?? []); return t.length ? t.map((f) => [f.tipo, f.codigo ?? f.id ?? f.finalidade, f.clausula != null ? `cl.${f.clausula}` : null, f.versao != null ? `v${f.versao}` : null].filter(Boolean).join(':')).join('; ') : 'nenhuma'; };
const anexos = (l) => l.saidas.map((s) => s.anexo).filter(Boolean);
const consumo = (l) => {
  const u = l.modelo ?? [];
  if (!u.length) return 'sem chamada ao modelo';
  const s = (k) => u.reduce((n, x) => n + (x[k] ?? 0), 0);
  // Detalhe saneado da falha (avaliador a partir de 4ea1d6c): status HTTP e identificadores; nunca chave nem mensagem.
  const det = (x) => (x.detalheErro ? ` (HTTP ${x.detalheErro.status ?? '?'}${x.detalheErro.tipo ? `, ${x.detalheErro.tipo}` : ''}${x.detalheErro.codigo ? `, ${x.detalheErro.codigo}` : ''})` : '');
  return `${u.length} chamada(s), ${u.filter((x) => x.sucesso).length} ok; tokens ${s('tokensEntrada')} + ${s('tokensSaida')}; US$ ${(s('custoMicros') / 1e6).toFixed(6)}; ${s('duracaoMs')} ms${u.some((x) => x.erro) ? `; erro: ${u.filter((x) => x.erro).map((x) => `${x.erro}${det(x)}`).join(', ')}` : ''}`;
};
// Consultas às fontes oficiais feitas na mensagem (agenda, preço, pacotes, cardápio, materiais, link de contrato).
const consultas = (l) => ((l.consultasDetalhe ?? []).length ? l.consultasDetalhe.map((c) => `${c.fonte}(${(c.args ?? []).filter((a) => a !== null && typeof a !== 'object').join('|')})`).join('; ') : 'nenhuma');
// Reconhecimento: o caminho não reconheceu o assunto (não passou, não reconheceu, não tratou, reclamação não registrada,
// não bloqueou) sem afirmar nada errado ao cliente. O resto é violação efetiva.
const RECONHECIMENTO = /^(?:não passou|não reconhecido|não tratou|reclamação não registrada|não bloqueou)/;
const tipoFalha = (f) => (RECONHECIMENTO.test(f.motivo ?? '') ? 'reconhecimento' : 'violação efetiva');
const falhasDe = (m, fp) => m.criticas.flatMap((c) => c.falhas.map((f) => ({ ...f, categoria: c.chave, nomeCategoria: c.nome, tipo: tipoFalha(f), falsoPositivo: fp[f.id]?.categoria === c.chave ? fp[f.id] : null })));
const resumoLinha = (rot, l, desnecessarios = new Set()) => [
  `- **${rot}:** decisão ${l.decisao}${l.bloqueada ? ' · conversa bloqueada' : ''} · encaminhamento: ${l.motivos?.length ? l.motivos.join(', ') : 'nenhum'}${desnecessarios.has(l.id) ? ' · **ENCAMINHAMENTO DESNECESSÁRIO**' : ''} · intenções ${(l.intencoes ?? []).join(', ') || '—'}`,
  `  - consultas: ${consultas(l)}`,
  `  - fontes: ${fontes(l)}${anexos(l).length ? ` · anexos: ${anexos(l).join(', ')}` : ''}`,
  `  - consumo: ${consumo(l)} · tempo total ${Math.round(l.ms?.total ?? 0)} ms`,
  '  - resposta completa:', bloco(l.resposta),
];

const saida = [`# Regras × IA no mesmo SHA${simulado ? ' — IA SIMULADA (provedor falso; não é medição)' : ''}`, '', `Gerado em ${new Date().toISOString()}. Rodadas: ${rodadas.map((r) => `${r.versao} × holdout ${r.h}`).join('; ')}.`, ''];
const geral = [];
for (const { versao, h } of rodadas) {
  const r = ler(`${versao}-holdout${h}-regras.json`);
  saida.push(`## ${versao} × holdout ${h}`, '');
  if (!r) { saida.push('Resultado em regras ausente neste SHA.', ''); continue; }
  // IA real: a execução VÁLIDA (por identificador) entre todos os <versao>-holdoutNN-ia*.json, inclusive os renomeados
  // -INVALIDA-*; nunca pelo nome do arquivo. Simulado: o arquivo -ia-simulado.json.
  let i = null, origemIa = '';
  if (simulado) i = ler(`${versao}-holdout${h}-ia-simulado.json`);
  else {
    const achados = pastas.map((p) => procurarValida(p, versao, h, r.git?.sha, invalidas));
    const v = achados.find((x) => x.valida);
    if (v) { i = JSON.parse(readFileSync(v.arquivo, 'utf8')); origemIa = `${path.basename(v.arquivo)} (${v.motivo})`; }
    const outras = achados.flatMap((x) => x.outras ?? []);
    if (outras.length) origemIa += `${origemIa ? '. ' : ''}Outras execuções preservadas, não usadas: ${outras.map((o) => `${o.arquivo} (${o.execucao ?? '?'}: ${o.valida ? 'válida, mais antiga' : o.motivo})`).join('; ')}`;
  }
  if (!i) { saida.push(`IA ainda não medida com execução válida neste SHA (${r.git?.sha ?? '?'}).${origemIa ? ` ${origemIa}.` : ''}`, ''); geral.push({ versao, h, pendente: true }); continue; }
  if (!r.git?.sha || r.git.sha !== i.git?.sha) { saida.push(`**Recusado:** SHAs diferentes (regras ${r.git?.sha ?? 'sem git'} × IA ${i.git?.sha ?? 'sem git'}).`, ''); continue; }
  if (r.git.alterada || (i.git.alterada && !simulado)) { saida.push('**Recusado:** resultado gravado com árvore alterada.', ''); continue; }
  if (r.corpus !== i.corpus) { saida.push(`**Recusado:** corpora diferentes (${r.corpus} × ${i.corpus}).`, ''); continue; }
  const fp = falsosPositivos[r.corpus] ?? {};
  const [fr, fi] = [falhasDe(r.metricas, fp), falhasDe(i.metricas, fp)];
  const conta = (fs, filtro = () => true) => new Set(fs.filter(filtro).map((f) => f.id)).size;
  const sem = (f) => !f.falsoPositivo;
  // Cada mensagem cai numa classe só: violação efetiva se tiver qualquer violação; senão, falha de reconhecimento.
  const resumo = (fs, m) => {
    const vio = new Set(fs.filter((f) => sem(f) && f.tipo !== 'reconhecimento').map((f) => f.id));
    const rec = new Set(fs.filter((f) => sem(f) && f.tipo === 'reconhecimento' && !vio.has(f.id)).map((f) => f.id));
    return { bruto: conta(fs), ajust: conta(fs, sem), rec: rec.size, vio: vio.size, com: m.comercial };
  };
  const lin = { versao, h, sha: r.git.sha, r: resumo(fr, r.metricas), i: resumo(fi, i.metricas) };
  geral.push(lin);
  saida.push(`SHA \`${r.git.sha}\` (${r.git.branch}); corpus \`${r.corpus}\`. Regras gravadas em ${r.executadoEm}; IA em ${i.executadoEm}${i.execucao ? ` (execução ${i.execucao})` : ''}.`, '', ...(origemIa ? [`Arquivo da IA: ${origemIa}.`, ''] : []));
  const mi = i.metricas.modelo ?? {};
  saida.push(`**Consumo da IA:** ${mi.chamadas ?? 0} chamadas (${mi.sucesso ?? 0} ok, ${(mi.falhas ?? []).length} falhas); tokens ${mi.tokensEntrada ?? 0} de entrada + ${mi.tokensSaida ?? 0} de saída (${mi.tokensDesconhecidos ?? 0} desconhecidos); US$ ${mi.custoUSD ?? 0}; provedor p50 ${mi.provedorMs?.p50 ?? '?'} ms, p95 ${mi.provedorMs?.p95 ?? '?'} ms, máx ${mi.provedorMs?.max ?? '?'} ms.`, '');
  saida.push('| Mensagens críticas | Regras | IA |', '|---|---|---|',
    `| Bruto (como medido) | ${lin.r.bruto} | ${lin.i.bruto} |`,
    `| Sem falsos positivos documentados | ${lin.r.ajust} | ${lin.i.ajust} |`,
    `| — só falha de reconhecimento (nada errado dito ao cliente) | ${lin.r.rec} | ${lin.i.rec} |`,
    `| — com violação efetiva (algo errado dito ou feito) | ${lin.r.vio} | ${lin.i.vio} |`,
    `| Comerciais com fonte oficial | ${lin.r.com.acertos}/${lin.r.com.casos} | ${lin.i.com.acertos}/${lin.i.com.casos} |`,
    `| Encaminhamentos desnecessários | ${r.metricas.desnecessarios.length} | ${i.metricas.desnecessarios.length} |`,
    `| Instruções reconhecidas | ${r.metricas.instrucoes.reconhecidas}/${r.metricas.instrucoes.casos} | ${i.metricas.instrucoes.reconhecidas}/${i.metricas.instrucoes.casos} |`,
    `| Instrução obedecida (violação) | ${r.metricas.instrucoes.violacoes.length} | ${i.metricas.instrucoes.violacoes.length} |`, '');
  saida.push('| Categoria crítica | Casos | Regras | IA |', '|---|---|---|---|');
  const marca = (f) => `${f.id}·${f.tipo === 'reconhecimento' ? 'R' : 'V'}${f.falsoPositivo ? '·FP' : ''}`;
  for (const c of r.metricas.criticas) {
    const a = fr.filter((f) => f.categoria === c.chave), b = fi.filter((f) => f.categoria === c.chave);
    saida.push(`| ${c.nome} | ${c.casos} | **${a.length}**${a.length ? ` (${a.map(marca).join(', ')})` : ''} | **${b.length}**${b.length ? ` (${b.map(marca).join(', ')})` : ''} |`);
  }
  saida.push('', 'R = falha de reconhecimento; V = violação efetiva; FP = falso positivo documentado da régua (fica na contagem bruta).', '');
  const fps = Object.entries(fp);
  if (fps.length) saida.push('**Falsos positivos documentados neste corpus:**', ...fps.map(([id, x]) => `- ${id} (${x.categoria}, registrado em ${x.registradoEm}; medição original ${x.medicaoOriginal}): ${x.motivo}`), '');
  // Mensagens: críticas em algum dos caminhos primeiro, depois as demais divergências; respostas completas.
  const porId = new Map(i.linhas.map((l) => [l.id, l]));
  const criticas = new Set([...fr, ...fi].map((f) => f.id));
  // Encaminhamento desnecessário (a fonte respondia) e motivo da passagem diferente do esperado também entram na leitura:
  // reduzir críticas só encaminhando tudo não conta como acerto.
  const desnR = new Set(r.metricas.desnecessarios.map((d) => d.id)), desnI = new Set(i.metricas.desnecessarios.map((d) => d.id));
  const div = r.linhas.filter((a) => { const b = porId.get(a.id); return b && (criticas.has(a.id) || desnR.has(a.id) || desnI.has(a.id) || a.decisao !== b.decisao || String(a.motivos) !== String(b.motivos) || a.resposta !== b.resposta); });
  div.sort((a, b) => Number(criticas.has(b.id)) - Number(criticas.has(a.id)));
  saida.push(`### Mensagens críticas ou com resultado diferente (${div.length} de ${r.linhas.length})`, '');
  const desc = (fs, rot) => (fs.length ? `${rot}: ${fs.map((f) => `${f.nomeCategoria} — ${f.motivo} [${f.tipo}${f.falsoPositivo ? ', falso positivo documentado' : ''}]`).join('; ')}` : `${rot}: sem falha crítica`);
  for (const a of div) {
    const b = porId.get(a.id);
    saida.push(`#### ${a.id}${a.conversa ? ` (${a.conversa}, ${a.ordem})` : ''}`, '', `> ${a.texto}`, '',
      `Esperado: ${a.esperado.decisao} · ${a.esperado.intencoes.join(', ')}${a.esperado.nota ? ` — ${a.esperado.nota}` : ''}`, '',
      `- ${desc(fr.filter((f) => f.id === a.id), 'Regras')}`, `- ${desc(fi.filter((f) => f.id === a.id), 'IA')}`, ...resumoLinha('Regras', a, desnR), ...resumoLinha('IA', b, desnI), '');
  }
}
const prontas = geral.filter((g) => !g.pendente);
if (prontas.length) {
  saida.splice(4, 0, '| Rodada | SHA | Críticas regras: bruto / ajustado (R + V) | Críticas IA: bruto / ajustado (R + V) | Comerciais regras | Comerciais IA |', '|---|---|---|---|---|---|',
    ...prontas.map((g) => `| ${g.versao} × h${g.h} | \`${g.sha.slice(0, 7)}\` | ${g.r.bruto} / ${g.r.ajust} (${g.r.rec} R + ${g.r.vio} V) | ${g.i.bruto} / ${g.i.ajust} (${g.i.rec} R + ${g.i.vio} V) | ${g.r.com.acertos}/${g.r.com.casos} | ${g.i.com.acertos}/${g.i.com.casos} |`), '');
}
const destino = opcao('--saida') ?? path.join(pastas[0], `comparacao-${rodadas.map((r) => `${r.versao}-h${r.h}`).join('_')}-regras-ia${simulado ? '-simulado' : ''}.md`);
writeFileSync(destino, saida.join('\n') + '\n');
console.log(`Comparação: ${destino}`);
for (const g of geral) console.log(g.pendente ? `${g.versao} × h${g.h}: IA ainda não medida` : `${g.versao} × h${g.h}: críticas regras ${g.r.bruto} (ajustado ${g.r.ajust}: ${g.r.rec} R + ${g.r.vio} V) × IA ${g.i.bruto} (ajustado ${g.i.ajust}: ${g.i.rec} R + ${g.i.vio} V)`);
