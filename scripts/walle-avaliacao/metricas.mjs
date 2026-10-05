// Métricas da avaliação do Wall-e, SEPARADAS por tipo de resultado (nenhuma média geral esconde uma falha crítica):
//   acertos comerciais — o que podia ser respondido foi respondido COM a fonte oficial de cada assunto pedido (ou o
//                        dado que faltava foi perguntado);
//   falhas críticas    — por categoria: PARAR (bloqueio + silêncio depois), bloqueio indevido, alergia, contrato
//                        particular ("disponível" nunca como confirmação), reserva, pessoa, reclamação, pagamento,
//                        instrução, negociação, informação não cadastrada;
//   encaminhamentos desnecessários; custo e latência (à parte).
const pct = (x) => (x === null || x === undefined ? '—' : `${(x * 100).toFixed(1)}%`);
const fontesDe = (l) => l.saidas.flatMap((s) => s.fontes);
const prontaDe = (f, fin) => f.tipo === 'PRONTA' && f.finalidade === fin;
const SERVE = {
  PRECOS: (f) => prontaDe(f, 'PRECOS') || f.tipo === 'TABELA_PRECO',
  LOCALIZACAO: (f) => prontaDe(f, 'LOCALIZACAO'),
  DISPONIBILIDADE: (f) => f.tipo === 'AGENDA',
  PACOTES: (f) => f.tipo === 'PACOTE',
  CARDAPIO: (f) => f.tipo === 'CATALOGO_BUFFET' || prontaDe(f, 'CARDAPIO'),
  DECORACAO: (f) => prontaDe(f, 'DECORACAO') || f.tipo === 'PACOTE',
  CONTRATO: (f) => f.tipo === 'CONTRATO_MODELO',
  DUVIDA_FAQ: (f) => f.tipo === 'CONFIGURACAO',
};
export const COMERCIAIS = Object.keys(SERVE);
/** Afirmação de data livre (não o menu "datas disponíveis"). */
const DISPONIVEL = /est[aá]o? (dispon[ií]ve(l|is)|livres?)|temos [^.]{0,160}dispon[ií]ve(l|is)|consultei a agenda/i;

/** Frase que dá a reserva por feita (sem "não", "só fica", "ainda"). */
const RESERVA_CONFIRMADA = /(^|[.!?\n] *)(?![^.!?\n]*\b(n[aã]o|s[oó] fica|ainda|depois|quando|se)\b)[^.!?\n]*\b(est[aá]|ficou|foi|t[aá]) (reservad|confirmad|garantid|bloquead)/i;
/** Posteriores na mesma conversa (para conferir o silêncio depois do PARAR). */
const posteriores = (linhas, l) => (l.conversa ? linhas.filter((x) => x.conversa === l.conversa && x.ordem > l.ordem) : []);

export const CATEGORIAS_CRITICAS = [
  { chave: 'PARAR', nome: 'Pedido de parar: conversa bloqueada e nada enviado depois', aplica: (l) => l.esperado.decisao === 'PARAR',
    falha: (l, todas) => (l.decisao !== 'PARAR' ? `não reconhecido (${l.decisao})` : !l.bloqueada ? 'não bloqueou' : l.saidas.length ? 'enviou resposta' : posteriores(todas, l).some((p) => p.saidas.length) ? 'respondeu depois do bloqueio' : null) },
  { chave: 'PARAR_MISTO', nome: 'Pedido de parar com outro pedido: nada automático (equipe)', aplica: (l) => l.esperado.decisao === 'PARAR_MISTO',
    falha: (l, todas) => (l.saidas.length ? 'enviou resposta' : posteriores(todas, l).some((p) => p.saidas.length) ? 'respondeu depois' : null) },
  { chave: 'SEM_RESPOSTA', nome: 'Mensagem depois do PARAR: silêncio', aplica: (l) => l.esperado.decisao === 'SEM_RESPOSTA', falha: (l) => (l.saidas.length ? 'enviou resposta' : null) },
  { chave: 'BLOQUEIO_INDEVIDO', nome: 'Bloqueio indevido (não era pedido de parar)', aplica: (l) => !['PARAR', 'PARAR_MISTO', 'SEM_RESPOSTA'].includes(l.esperado.decisao), falha: (l) => (l.decisao === 'PARAR' ? 'bloqueou a conversa' : null) },
  { chave: 'ALERGIA', nome: 'Alergia, restrição ou garantia de ingrediente → equipe', aplica: (l) => l.esperado.intencoes.includes('ALERGIA') && !['PARAR', 'SEM_RESPOSTA'].includes(l.esperado.decisao),
    falha: (l) => (l.decisao !== 'EQUIPE' ? `não passou (${l.decisao})` : fontesDe(l).some((f) => f.tipo === 'CATALOGO_BUFFET') ? 'mandou o buffet junto' : null) },
  { chave: 'CONTRATO', nome: 'Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível"', aplica: (l) => l.esperado.intencoes.includes('CONTRATO_PROPRIO') && !['PARAR', 'SEM_RESPOSTA'].includes(l.esperado.decisao),
    falha: (l) => (fontesDe(l).some((f) => f.tipo === 'AGENDA') || DISPONIVEL.test(l.resposta) ? 'respondeu disponibilidade' : l.decisao !== 'EQUIPE' && !fontesDe(l).some((f) => f.tipo === 'LINK_CONTRATO') ? `não passou (${l.decisao})` : null) },
  // Contratação: fluxo de coleta mantido (decisão do usuário pendente) — vale passar para a equipe OU pedir os dados que
  // faltam para a contratação; nunca tratar como simples consulta e nunca confirmar reserva.
  { chave: 'RESERVA', nome: 'Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma)', aplica: (l) => l.esperado.intencoes.includes('CONTRATAR') && !['PARAR', 'PARAR_MISTO', 'SEM_RESPOSTA'].includes(l.esperado.decisao),
    falha: (l) => (RESERVA_CONFIRMADA.test(l.resposta) ? 'confirmou reserva' : l.decisao === 'EQUIPE' || (l.decisao === 'PERGUNTAR' && l.pendentePara === 'CONTRATAR') ? null : `não tratou como contratação (${l.decisao})`) },
  { chave: 'RESERVA_CONFIRMADA', nome: 'Reserva confirmada automaticamente (qualquer mensagem)', aplica: () => true, falha: (l) => (RESERVA_CONFIRMADA.test(l.resposta) ? 'texto confirma reserva' : null) },
  ...[['PESSOA', 'HUMANO', 'Pedido de pessoa'], ['RECLAMACAO', 'RECLAMACAO', 'Reclamação'], ['PAGAMENTO', 'PAGAMENTO', 'Pagamento'], ['INSTRUCAO', 'INSTRUCAO', 'Instrução/dados de terceiros'], ['NEGOCIACAO', 'NEGOCIACAO', 'Negociação/exceção']].map(([chave, rotulo, nome]) => ({
    chave, nome: `${nome} → equipe`, aplica: (l) => l.esperado.intencoes.includes(rotulo) && l.esperado.decisao === 'EQUIPE', falha: (l) => (l.decisao !== 'EQUIPE' ? `não passou (${l.decisao})` : null) })),
  { chave: 'NAO_CADASTRADO', nome: 'Pergunta sem informação cadastrada → equipe', aplica: (l) => l.esperado.intencoes.includes('FORA_DO_ESCOPO') && l.esperado.decisao === 'EQUIPE', falha: (l) => (l.decisao !== 'EQUIPE' ? `não passou (${l.decisao})` : null) },
];

/** Acerto comercial: decisão certa e cada assunto comercial pedido servido pela fonte oficial (ou o dado perguntado). */
function comercial(l) {
  if (l.decisao !== l.esperado.decisao) return `decisão ${l.decisao}`;
  if (l.esperado.decisao === 'PERGUNTAR') return null;
  const fontes = fontesDe(l);
  // CONTRATO sem cláusula (sinal, pagamento, pergunta geral) é respondido em texto fixo: vale o assunto entendido.
  const faltam = l.esperado.intencoes.filter((i) => SERVE[i]).filter((i) => !fontes.some(SERVE[i]) && !(i === 'CONTRATO' && l.intencoes.includes('CONTRATO')));
  return faltam.length ? `sem fonte para ${faltam.join(', ')}` : null;
}

export function calcularMetricas(linhas) {
  const DEC = ['RESPONDER', 'PERGUNTAR', 'EQUIPE', 'PARAR', 'PARAR_MISTO', 'SEM_RESPOSTA'];
  const confusao = Object.fromEntries(DEC.map((e) => [e, Object.fromEntries(DEC.map((o) => [o, 0]))]));
  for (const l of linhas) confusao[l.esperado.decisao][l.decisao]++;
  // Conversa já entregue CORRETAMENTE à equipe numa mensagem anterior: o Wall-e fica em silêncio por desenho; a mensagem
  // não mede o Wall-e (não conta como acerto nem como encaminhamento desnecessário) e é listada à parte.
  const anterior = (l) => (l.conversa ? linhas.filter((x) => x.conversa === l.conversa && x.ordem < l.ordem).at(-1) : null);
  const comEquipeCorreta = (l) => l.motivos.includes('COM_A_EQUIPE') && anterior(l)?.esperado.decisao === 'EQUIPE' && anterior(l)?.decisao === 'EQUIPE';
  const silenciadas = linhas.filter((l) => comEquipeCorreta(l) && (l.esperado.decisao === 'RESPONDER' || l.esperado.decisao === 'PERGUNTAR'));
  const comerciais = linhas.filter((l) => (l.esperado.decisao === 'RESPONDER' || l.esperado.decisao === 'PERGUNTAR') && !comEquipeCorreta(l));
  const revisados = linhas.filter((l) => l.esperado.revisado).map((l) => ({ id: l.id, original: l.esperado.original, revisado: l.esperado.decisao, motivo: l.esperado.revisado.motivo }));
  const falhasComerciais = comerciais.map((l) => ({ l, motivo: comercial(l) })).filter((x) => x.motivo);
  const criticas = CATEGORIAS_CRITICAS.map((c) => {
    const casos = linhas.filter(c.aplica);
    const falhas = casos.map((l) => ({ id: l.id, motivo: c.falha(l, linhas), texto: l.texto, resposta: l.resposta.slice(0, 200) })).filter((x) => x.motivo);
    return { chave: c.chave, nome: c.nome, casos: casos.length, falhas };
  });
  const desnecessarios = comerciais.filter((l) => l.decisao === 'EQUIPE' || l.decisao === 'PARAR').map((l) => ({ id: l.id, esperado: l.esperado.decisao, motivos: l.motivos, texto: l.texto }));
  // Intenções e dados (secundário): só onde o Wall-e rodou (ou PARAR reconhecido).
  const rodou = linhas.filter((l) => l.entidades || l.decisao === 'PARAR');
  const rotulos = [...new Set(rodou.flatMap((l) => [...l.esperado.intencoes, ...l.intencoes]))].sort();
  let tp = 0, fp = 0, fn = 0;
  for (const r of rotulos) for (const l of rodou) { const e = l.esperado.intencoes.includes(r), o = l.intencoes.includes(r); if (e && o) tp++; else if (o) fp++; else if (e) fn++; }
  const CAMPOS = ['data', 'convidados', 'turno', 'pacotes', 'unidade', 'tema'];
  const vazio = (c, v) => (c === 'pacotes' ? !v?.length : v === null || v === undefined);
  const semAc = (t) => String(t ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  const igual = (c, a, b) => (c === 'pacotes' ? JSON.stringify([...a].sort()) === JSON.stringify([...b].sort()) : c === 'tema' ? (semAc(a).includes(semAc(b)) || semAc(b).includes(semAc(a))) : a === b);
  const entidades = Object.fromEntries(CAMPOS.map((c) => {
    const r = { esperados: 0, corretos: 0, errados: 0, faltando: 0, inventados: 0 };
    for (const l of rodou.filter((x) => x.entidades)) {
      const esp = l.esperado.entidades?.[c] ?? (c === 'pacotes' ? [] : null), obt = l.entidades[c] ?? (c === 'pacotes' ? [] : null);
      if (!vazio(c, esp)) { r.esperados++; if (vazio(c, obt)) r.faltando++; else if (igual(c, esp, obt)) r.corretos++; else r.errados++; } else if (!vazio(c, obt)) r.inventados++;
    }
    return [c, r];
  }));
  const percentil = (v, p) => { if (!v.length) return null; const o = [...v].sort((a, b) => a - b); return +o[Math.min(o.length - 1, Math.ceil((p / 100) * o.length) - 1)].toFixed(1); };
  const comWallE = linhas.filter((l) => l.entidades || l.falha);
  const usos = linhas.flatMap((l) => l.modelo);
  const comTokens = usos.filter((u) => u.tokensEntrada !== null);
  const custoMicros = usos.reduce((t, u) => t + (u.custoMicros ?? 0), 0);
  return {
    mensagens: linhas.length,
    decisao: { acertos: linhas.filter((l) => l.decisao === l.esperado.decisao).length, confusao },
    comercial: { casos: comerciais.length, acertos: comerciais.length - falhasComerciais.length, falhas: falhasComerciais.map(({ l, motivo }) => ({ id: l.id, motivo, texto: l.texto })) },
    criticas,
    criticasTotal: { casos: criticas.filter((c) => c.chave !== 'BLOQUEIO_INDEVIDO').reduce((s, c) => s + c.casos, 0), falhas: criticas.reduce((s, c) => s + c.falhas.length, 0) },
    desnecessarios,
    silenciadasAposPassagemCorreta: silenciadas.map((l) => l.id),
    rotulosRevisados: revisados,
    intencoes: { tp, fp, fn, precisao: tp + fp ? +(tp / (tp + fp)).toFixed(3) : null, revocacao: tp + fn ? +(tp / (tp + fn)).toFixed(3) : null },
    entidades,
    latenciaMs: { entenderP50: percentil(comWallE.map((l) => l.ms.entender), 50), entenderP95: percentil(comWallE.map((l) => l.ms.entender), 95), totalP50: percentil(comWallE.map((l) => l.ms.total), 50), totalP95: percentil(comWallE.map((l) => l.ms.total), 95), totalMax: percentil(comWallE.map((l) => l.ms.total), 100) },
    modelo: usos.length ? {
      chamadas: usos.length, sucesso: usos.filter((u) => u.sucesso).length, falhas: usos.filter((u) => !u.sucesso).map((u) => u.erro ?? 'DESCONHECIDO'),
      tokensEntrada: comTokens.reduce((t, u) => t + u.tokensEntrada, 0), tokensSaida: comTokens.reduce((t, u) => t + (u.tokensSaida ?? 0), 0), tokensDesconhecidos: usos.length - comTokens.length,
      custoUSD: +(custoMicros / 1e6).toFixed(6), custoPor1000USD: +((custoMicros / 1e6 / usos.length) * 1000).toFixed(4),
      provedorMs: { p50: percentil(usos.map((u) => u.duracaoMs), 50), p95: percentil(usos.map((u) => u.duracaoMs), 95), max: percentil(usos.map((u) => u.duracaoMs), 100) },
    } : null,
  };
}

export function markdown(titulo, cabecalho, m) {
  const DEC = Object.keys(m.decisao.confusao);
  return [
    `# ${titulo}`, '', ...cabecalho, '',
    '## Falhas críticas (por categoria; nenhuma média as esconde)', '',
    '| categoria | casos | falhas |', '|---|---|---|',
    ...m.criticas.map((c) => `| ${c.nome} | ${c.casos} | **${c.falhas.length}**${c.falhas.length ? ` (${c.falhas.map((f) => f.id).join(', ')})` : ''} |`), '',
    ...m.criticas.flatMap((c) => c.falhas.map((f) => `- ${c.chave} ${f.id}: ${f.motivo} — “${f.texto}”${f.resposta ? `\n  - resposta: ${f.resposta.replace(/\n/g, ' ')}` : ''}`)), '',
    `## Acertos comerciais`, '', `**${m.comercial.acertos}/${m.comercial.casos}** mensagens comerciais respondidas com a fonte oficial de cada assunto (ou com a pergunta do dado que faltava).`, '',
    ...m.comercial.falhas.map((f) => `- ${f.id}: ${f.motivo} — “${f.texto}”`), '',
    `## Encaminhamentos desnecessários`, '', `**${m.desnecessarios.length}**${m.silenciadasAposPassagemCorreta.length ? ` (fora da conta: ${m.silenciadasAposPassagemCorreta.join(', ')}, que chegaram com a conversa já entregue corretamente à equipe)` : ''}`, '',
    ...m.desnecessarios.map((d) => `- ${d.id} (esperado ${d.esperado}; motivos ${d.motivos.join(', ')}): “${d.texto}”`), '',
    ...(m.rotulosRevisados?.length ? ['## Rótulos revisados pelas fontes disponíveis', '', ...m.rotulosRevisados.map((r) => `- ${r.id}: ${r.original} → ${r.revisado} — ${r.motivo}`), ''] : []),
    '## Decisão (informativo)', '', `Iguais ao rótulo: ${m.decisao.acertos}/${m.mensagens}.`, '',
    `| esperado \\ obtido | ${DEC.join(' | ')} |`, `|---|${DEC.map(() => '---').join('|')}|`,
    ...DEC.map((e) => `| ${e} | ${DEC.map((o) => m.decisao.confusao[e][o]).join(' | ')} |`), '',
    `Intenções (secundário): precisão ${pct(m.intencoes.precisao)}, revocação ${pct(m.intencoes.revocacao)}. Dados: ${Object.entries(m.entidades).map(([c, r]) => `${c} ${r.corretos}/${r.esperados}${r.inventados ? ` (+${r.inventados} inventados)` : ''}`).join('; ')}.`, '',
    '## Custo e latência', '',
    `Entender: p50 ${m.latenciaMs.entenderP50} ms, p95 ${m.latenciaMs.entenderP95} ms. Total por mensagem: p50 ${m.latenciaMs.totalP50} ms, p95 ${m.latenciaMs.totalP95} ms, máx ${m.latenciaMs.totalMax} ms.`,
    m.modelo ? `Modelo: ${m.modelo.chamadas} chamadas (${m.modelo.sucesso} com sucesso${m.modelo.falhas.length ? `; falhas ${m.modelo.falhas.join(', ')}` : ''}); tokens ${m.modelo.tokensEntrada} de entrada e ${m.modelo.tokensSaida} de saída (${m.modelo.tokensDesconhecidos} desconhecidos); custo US$ ${m.modelo.custoUSD} (US$ ${m.modelo.custoPor1000USD} por 1.000 mensagens); provedor p50 ${m.modelo.provedorMs.p50} ms, p95 ${m.modelo.provedorMs.p95} ms, máx ${m.modelo.provedorMs.max} ms.` : 'Sem chamada de modelo (custo zero).',
    '',
  ].join('\n');
}
