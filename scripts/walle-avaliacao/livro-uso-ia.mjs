// Livro ÚNICO do uso de IA real do Wall-e: avaliadores de qualquer worktree, demonstração e o que vier depois somam no
// MESMO teto diário autorizado (America/Sao_Paulo). Um arquivo JSONL fora das worktrees, só acrescentado, com trava
// exclusiva entre processos para conferir e reservar. Só números e rótulos: nunca prompt, resposta, texto de cliente ou chave.
//
//   saldo-inicial  uso anterior ao livro, semeado uma vez por (dia, origem)
//   reserva/fecha  uma chamada de modelo: reservada ANTES (em andamento conta pelo máximo) e fechada com o uso real
//                  (zero se não chegou ao provedor; uso desconhecido fica pelo máximo). Rodada interrompida: as chamadas
//                  fechadas contam pelo real e a que estava no ar, pelo máximo.
//   cota/fecha-cota  consumidor que mede no próprio banco (demonstração): a cota inteira conta enquanto aberta e, ao
//                  encerrar, fica o uso real lido do banco dela.
//   observado      leitura (só leitura) do consumo de uma demonstração que NÃO usa o livro; vale a última do dia.
//
// Consumo do dia = saldos + observados + fechados (pelo real) + abertos (pelo máximo). Reserva ou cota que passaria do
// teto é recusada. O teto vem do que foi autorizado (TETO) e só pode ser REDUZIDO por quem chama.
//
//   node scripts/walle-avaliacao/livro-uso-ia.mjs estado [--dia AAAA-MM-DD]
//   node scripts/walle-avaliacao/livro-uso-ia.mjs semear --dia D --origem O --tokens N --usd X --nota "..."
//   node scripts/walle-avaliacao/livro-uso-ia.mjs abrir-cota --consumidor C --tokens N --usd X [--descricao "..."]
//   node scripts/walle-avaliacao/livro-uso-ia.mjs fechar-cota --id ID --tokens N --usd X [--nota "..."]
//   node scripts/walle-avaliacao/livro-uso-ia.mjs observar --origem O --tokens N --usd X [--nota "..."]
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

/** Teto AUTORIZADO por dia para todo o uso real do Wall-e (empresa sintética, capacidade whatsapp_atendimento). */
export const TETO = Object.freeze({ tokens: 300000, usd: 0.20 });
export const diaOperacao = (d = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(d);
/** Fora de qualquer worktree; KIDMAIS_WALLE_LIVRO_USO só para teste. */
export function caminhoLivro() {
  return process.env.KIDMAIS_WALLE_LIVRO_USO || path.join(homedir(), 'AppData', 'Local', 'kidmais-walle', 'uso-ia', 'livro.jsonl');
}
const usd6 = (x) => Math.round(x * 1e6) / 1e6;

function ler(arquivo = caminhoLivro()) {
  if (!existsSync(arquivo)) return [];
  const linhas = [];
  for (const l of readFileSync(arquivo, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    try { linhas.push(JSON.parse(l)); } catch { /* linha final incompleta (escrita em andamento): ignorada */ }
  }
  return linhas;
}

const esperar = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Trava exclusiva entre processos (arquivo criado com O_EXCL). Trava abandonada há mais de 30 s é desfeita. */
function comTrava(trabalho, arquivo = caminhoLivro()) {
  mkdirSync(path.dirname(arquivo), { recursive: true });
  const trava = `${arquivo}.trava`;
  const limite = Date.now() + 15000;
  let fd = null;
  while (fd === null) {
    try { fd = openSync(trava, 'wx'); }
    catch (erro) {
      // Ocupada: existe (EEXIST) ou está sendo apagada por outro processo (no Windows, EPERM/EACCES/EBUSY).
      if (!['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(erro.code)) throw erro;
      let idade = 0;
      try { idade = Date.now() - statSync(trava).mtimeMs; } catch { /* sumiu ou está sumindo: tenta de novo */ }
      if (idade > 30000) { try { unlinkSync(trava); } catch { /* outro processo já desfez */ } continue; }
      if (Date.now() > limite) throw new Error('LIVRO_USO_TRAVADO');
      esperar(5 + Math.floor(Math.random() * 20));
    }
  }
  try { writeSync(fd, `${process.pid} ${new Date().toISOString()}`); return trabalho(); }
  finally { closeSync(fd); try { unlinkSync(trava); } catch { /* já removida */ } }
}
function acrescentar(linha, arquivo = caminhoLivro()) {
  appendFileSync(arquivo, JSON.stringify({ em: new Date().toISOString(), ...linha }) + '\n');
}

/** Consumo do dia pelo livro: o que já foi (real), o que está no ar (máximo) e o que veio de fora (observado). */
export function consumoDoDia(dia = diaOperacao(), linhas = ler()) {
  const doDia = linhas.filter((l) => l.dia === dia || (l.evento === 'fecha' || l.evento === 'fecha-cota'));
  const abertas = new Map();
  const fechadas = new Map();
  const observados = new Map();
  let tokens = 0, usd = 0;
  for (const l of doDia) {
    if (l.evento === 'saldo-inicial' && l.dia === dia) { tokens += l.tokens; usd += l.usd; }
    else if (l.evento === 'observado' && l.dia === dia) observados.set(l.origem, l);
    else if ((l.evento === 'reserva' || l.evento === 'cota') && l.dia === dia) abertas.set(l.id, l);
    else if (l.evento === 'fecha' || l.evento === 'fecha-cota') fechadas.set(l.id, l);
  }
  const emAberto = [];
  for (const [id, r] of abertas) {
    const f = fechadas.get(id);
    if (f) { tokens += f.tokens; usd += f.usd; } else { tokens += r.tokens; usd += r.usd; emAberto.push(r); }
  }
  for (const o of observados.values()) { tokens += o.tokens; usd += o.usd; }
  return { dia, tokens, usd: usd6(usd), emAberto, observados: [...observados.values()] };
}

function cabe(consumo, pedido, teto) {
  return consumo.tokens + pedido.tokens <= teto.tokens && usd6(consumo.usd + pedido.usd) <= teto.usd;
}
const tetoValido = (teto) => ({ tokens: Math.min(TETO.tokens, teto?.tokens ?? TETO.tokens), usd: Math.min(TETO.usd, teto?.usd ?? TETO.usd) });

/** Reserva de UMA chamada (antes de chamar o provedor). Recusada se o dia passaria do teto. */
export function reservar({ id = randomUUID(), consumidor, execucao = null, tokens, usd, teto, dia = diaOperacao() }) {
  return comTrava(() => {
    const consumo = consumoDoDia(dia);
    if (!cabe(consumo, { tokens, usd }, tetoValido(teto))) return { ok: false, id, consumo };
    acrescentar({ evento: 'reserva', id, dia, consumidor, execucao, tokens, usd: usd6(usd), pid: process.pid });
    return { ok: true, id, consumo };
  });
}
/** Fecha a chamada com o uso real (tokens/usd conhecidos) ou pelo máximo reservado (desconhecido). */
export function fechar(id, { tokens, usd }) {
  comTrava(() => acrescentar({ evento: 'fecha', id, tokens, usd: usd6(usd) }));
}
export function abrirCota({ consumidor, descricao = null, tokens, usd, teto, dia = diaOperacao() }) {
  return comTrava(() => {
    const consumo = consumoDoDia(dia);
    const id = `cota-${consumidor}-${Date.now().toString(36)}`;
    if (!cabe(consumo, { tokens, usd }, tetoValido(teto))) return { ok: false, id: null, consumo };
    acrescentar({ evento: 'cota', id, dia, consumidor, descricao, tokens, usd: usd6(usd), pid: process.pid });
    return { ok: true, id, consumo };
  });
}
export function fecharCota(id, { tokens, usd, nota = null }) {
  return comTrava(() => {
    const linhas = ler();
    const cota = linhas.find((l) => l.evento === 'cota' && l.id === id);
    if (!cota) throw new Error('COTA_INEXISTENTE');
    if (linhas.some((l) => l.evento === 'fecha-cota' && l.id === id)) throw new Error('COTA_JA_FECHADA');
    // Uso acima da cota não deveria acontecer (o teto da demonstração é a própria cota); se acontecer, fica o real.
    acrescentar({ evento: 'fecha-cota', id, tokens, usd: usd6(usd), nota });
    return { cota, tokens, usd };
  });
}
/** Saldo de antes do livro, uma vez por (dia, origem): repetir não soma de novo. */
export function semear({ dia, origem, tokens, usd, nota = null }) {
  return comTrava(() => {
    if (ler().some((l) => l.evento === 'saldo-inicial' && l.dia === dia && l.origem === origem)) return false;
    acrescentar({ evento: 'saldo-inicial', dia, origem, tokens, usd: usd6(usd), nota });
    return true;
  });
}
/** Consumo lido de uma demonstração que não usa o livro (só leitura); a última leitura do dia vale. */
export function observar({ origem, tokens, usd, nota = null, dia = diaOperacao() }) {
  comTrava(() => acrescentar({ evento: 'observado', dia, origem, tokens, usd: usd6(usd), nota }));
}

/**
 * Registro de uso do roteador (o mesmo do avaliador, em memória) que também reserva e fecha CADA chamada no livro:
 * o teto vale entre processos e worktrees, e uma rodada interrompida deixa no livro tudo o que gastou.
 */
export function registroComLivro(interno, { consumidor, execucao, teto }) {
  const reservas = new Map();
  const fecharNoLivro = (id, uso) => {
    const r = reservas.get(id);
    if (!r) return;
    reservas.delete(id);
    const conhecido = uso && uso.tokensEntrada !== null && uso.tokensSaida !== null;
    fechar(id, conhecido ? { tokens: uso.tokensEntrada + uso.tokensSaida, usd: (uso.custoEstimadoMicros ?? r.custoMicros ?? 0) / 1e6 } : { tokens: r.tokens, usd: (r.custoMicros ?? 0) / 1e6 });
  };
  return Object.assign(Object.create(interno), {
    async reservar(pedido) {
      const usd = (pedido.custoMicros ?? 0) / 1e6;
      const r = reservar({ id: pedido.id, consumidor, execucao, tokens: pedido.tokens, usd, teto });
      if (!r.ok) return { ok: false, motivo: 'ORCAMENTO', recusa: { motivo: 'TETO_TOKENS', escopo: 'EMPRESA', periodo: 'DIA' } };
      const interna = await interno.reservar(pedido);
      if (!interna.ok) fechar(pedido.id, { tokens: 0, usd: 0 });
      else reservas.set(pedido.id, { tokens: pedido.tokens, custoMicros: pedido.custoMicros });
      return interna;
    },
    async reconciliar(id, uso) { try { return await interno.reconciliar(id, uso); } finally { fecharNoLivro(id, uso); } },
    async liberar(id, uso) { try { return await interno.liberar(id, uso); } finally { fecharNoLivro(id, { ...uso, tokensEntrada: 0, tokensSaida: 0, custoEstimadoMicros: 0 }); } },
    async registrar(uso) {
      // Sem reserva (não acontece com orçamento configurado): entra como chamada já fechada, pelo real ou pelo máximo.
      const id = randomUUID();
      const conhecido = uso.tokensEntrada !== null && uso.tokensSaida !== null;
      comTrava(() => {
        acrescentar({ evento: 'reserva', id, dia: diaOperacao(), consumidor, execucao, tokens: conhecido ? 0 : 1500, usd: conhecido ? 0 : 0.0003, pid: process.pid });
        acrescentar({ evento: 'fecha', id, tokens: conhecido ? uso.tokensEntrada + uso.tokensSaida : 1500, usd: conhecido ? (uso.custoEstimadoMicros ?? 0) / 1e6 : 0.0003 });
      });
      return interno.registrar(uso);
    },
    get usos() { return interno.usos; },
  });
}

// ---------------------------------------------------------------- linha de comando
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...resto] = process.argv.slice(2);
  const op = (nome, padrao = null) => { const i = resto.indexOf(nome); return i >= 0 ? resto[i + 1] : padrao; };
  const num = (nome) => { const v = Number(op(nome)); if (!Number.isFinite(v) || v < 0) { console.error(`${nome} inválido`); process.exit(2); } return v; };
  if (cmd === 'estado') {
    const c = consumoDoDia(op('--dia', diaOperacao()));
    console.log(`Livro: ${caminhoLivro()}`);
    console.log(`Dia ${c.dia}: ${c.tokens} tokens e US$ ${c.usd.toFixed(6)} de ${TETO.tokens} tokens e US$ ${TETO.usd.toFixed(2)} (restam ${Math.max(0, TETO.tokens - c.tokens)} tokens e US$ ${Math.max(0, TETO.usd - c.usd).toFixed(6)}).`);
    for (const o of c.observados) console.log(`  observado ${o.origem}: ${o.tokens} tokens, US$ ${o.usd} (${o.em})`);
    for (const a of c.emAberto) console.log(`  em aberto ${a.evento} ${a.id} (${a.consumidor}): ${a.tokens} tokens, US$ ${a.usd}, desde ${a.em}, pid ${a.pid}`);
  } else if (cmd === 'semear') {
    console.log(semear({ dia: op('--dia'), origem: op('--origem'), tokens: num('--tokens'), usd: num('--usd'), nota: op('--nota') }) ? 'semeado' : 'já existia (nada somado)');
  } else if (cmd === 'abrir-cota') {
    const r = abrirCota({ consumidor: op('--consumidor'), descricao: op('--descricao'), tokens: num('--tokens'), usd: num('--usd') });
    if (!r.ok) { console.error(`Recusado: a cota não cabe no teto de hoje (usado: ${r.consumo.tokens} tokens, US$ ${r.consumo.usd}).`); process.exit(3); }
    console.log(r.id);
  } else if (cmd === 'fechar-cota') {
    const r = fecharCota(op('--id'), { tokens: num('--tokens'), usd: num('--usd'), nota: op('--nota') });
    console.log(`cota ${r.cota.id} fechada: ${r.tokens} tokens, US$ ${r.usd} (cota ${r.cota.tokens} tokens, US$ ${r.cota.usd})`);
  } else if (cmd === 'observar') {
    observar({ origem: op('--origem'), tokens: num('--tokens'), usd: num('--usd'), nota: op('--nota') });
    console.log('observado');
  } else { console.error('uso: livro-uso-ia.mjs estado|semear|abrir-cota|fechar-cota|observar ...'); process.exit(2); }
}
