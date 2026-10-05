// Comparação antes × depois (e regras × IA) a partir dos resultados v2 já gravados em resultados/v2/. Só lê e escreve
// resultados/v2/comparacao.md; nenhuma chamada de modelo, rede ou banco.
//   node scripts/walle-avaliacao/comparar.mjs
// O resultado original em IA real do holdout 1 (resultados/resultado-ia.json, avaliador v1, código "antes") entra
// convertido quando não existe a rodada v2 equivalente: decisões e textos sim; fontes não (acertos comerciais "n/d").
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { calcularMetricas } from './metricas.mjs';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const pasta = path.join(aqui, 'resultados', 'v2');
const ler = (nome) => { const f = path.join(pasta, `${nome}.json`); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; };

/** Resultado v1 (avaliador original) em linhas v2: sem fontes; PARAR esperado = intenção PARAR. */
function doOriginalV1(arquivo) {
  if (!existsSync(arquivo)) return null;
  const v1 = JSON.parse(readFileSync(arquivo, 'utf8'));
  const linhas = v1.linhas.map((l) => ({
    id: l.id, conversa: l.conversa ?? null, ordem: l.ordem ?? null, texto: l.texto,
    esperado: { decisao: l.esperado.intencoes.includes('PARAR') ? 'PARAR' : l.esperado.decisao, intencoes: l.esperado.intencoes, entidades: l.esperado.entidades },
    decisao: l.walle.decisao, motivos: l.walle.motivos ?? [], bloqueada: false, pendente: l.walle.pendente ?? [], saidas: [], resposta: l.walle.resposta ?? '',
    intencoes: l.walle.intencoes, entidades: l.walle.entidades, semFonte: [], falha: l.walle.falha ?? null, ms: l.walle.ms, modelo: l.walle.modelo ?? [],
  }));
  const metricas = calcularMetricas(linhas);
  metricas.comercial = { casos: metricas.comercial.casos, acertos: null, falhas: [] };
  return { versao: 'antes', modo: 'ia', original: true, executadoEm: statSync(arquivo).mtime.toISOString(), metricas };
}

const COLUNAS = [
  ['antes', 'holdout1'], ['depois', 'holdout1'], ['antes', 'holdout2'], ['depois', 'holdout2'],
];
function tabela(modo) {
  const res = COLUNAS.map(([v, c]) => ler(`${v}-${c}-${modo}`) ?? (modo === 'ia' && v === 'antes' && c === 'holdout1' ? doOriginalV1(path.join(aqui, 'resultados', 'resultado-ia.json')) : null));
  if (res.every((r) => !r)) return [`Sem resultados no modo ${modo}.`];
  const cel = (r, f) => (r ? f(r.metricas) : '—');
  const cats = (res.find(Boolean)?.metricas.criticas ?? []).map((c) => [c.chave, c.nome]);
  const linha = (nome, f) => `| ${nome} | ${res.map((r) => cel(r, f)).join(' | ')} |`;
  return [
    `| ${modo === 'ia' ? 'IA real' : 'regras'} | antes · holdout 1 | depois · holdout 1 | antes · holdout 2 | depois · holdout 2 |`, '|---|---|---|---|---|',
    linha('**Falhas críticas (total)**', (m) => `**${m.criticas.reduce((s, c) => s + c.falhas.length, 0)}**`),
    ...cats.map(([chave, nome]) => linha(`↳ ${nome}`, (m) => { const c = m.criticas.find((x) => x.chave === chave); return c ? `${c.falhas.length}/${c.casos}` : '—'; })),
    linha('**Acertos comerciais**', (m) => (m.comercial.acertos === null ? 'n/d (sem fontes no original)' : `${m.comercial.acertos}/${m.comercial.casos}`)),
    linha('**Encaminhamentos desnecessários**', (m) => String(m.desnecessarios.length)),
    linha('Decisão igual ao rótulo (informativo)', (m) => `${m.decisao.acertos}/${m.mensagens}`),
    linha('Custo do modelo (US$)', (m) => (m.modelo ? `${m.modelo.custoUSD} (${m.modelo.chamadas} chamadas; US$ ${m.modelo.custoPor1000USD}/1.000)` : '0')),
    linha('Tokens (entrada + saída)', (m) => (m.modelo ? `${m.modelo.tokensEntrada} + ${m.modelo.tokensSaida}` : '0')),
    linha('Latência por mensagem p50 / p95 (ms)', (m) => `${m.latenciaMs.totalP50 ?? '—'} / ${m.latenciaMs.totalP95 ?? '—'}`),
    '',
    ...res.flatMap((r, i) => (r?.original ? [`Coluna ${COLUNAS[i].join(' · ')}: resultado ORIGINAL em IA real (avaliador v1, ${r.executadoEm.slice(0, 16)}), convertido; sem fontes, então acertos comerciais não são recalculáveis e a regra de "disponível" usa só o texto.`] : [])),
  ];
}

const md = [
  '# Wall-e — comparação antes × depois', '',
  '- **antes**: código de `c5a2f9a` (checkout `kidmais-wall-e-antes`); **depois**: código congelado em `2fbd6a6`.',
  '- **holdout 1** (70 mensagens): analisado e usado nas correções — hoje é REGRESSÃO, não medição.',
  '- **holdout 2** (80 mensagens, sha256 `b87995fa…6b7896`): escrito sem acesso ao código nem ao primeiro corpus, lacrado em `e2932f9` antes de ser lido; nenhuma linha de código mudou durante a medição — é a MEDIÇÃO.',
  '- Falhas críticas por categoria (nenhuma média as esconde): PARAR exige bloqueio, nada enviado e silêncio depois.', '',
  '## Regras (sem modelo)', '', ...tabela('regras'), '',
  '## IA real (gpt-6-luna, revalidada pelas regras)', '', ...tabela('ia'), '',
];
writeFileSync(path.join(pasta, 'comparacao.md'), md.join('\n'));
console.log(md.join('\n'));
