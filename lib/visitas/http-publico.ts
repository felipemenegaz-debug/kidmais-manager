import { randomBytes } from 'node:crypto';
import { z, ZodError } from 'zod';
import type { NextRequest } from 'next/server';
import type { DbExecutor } from '../db/contracts.ts';
import { withTransacaoLeitura, withTransaction } from '../db/postgres.ts';
import { apiErrorResponse, jsonNoStore } from '../http/api-response.ts';
import { limitarPublico, limitarVisita } from '../http/limite-publico.ts';

import { codigoDaPropostaNoPedido, empresaDaPropostaParaEscrita, empresaDaPropostaPublica } from '../fechamentos/propostas/empresa-publica.ts';
import { PropostaError } from '../fechamentos/propostas/erros.ts';
import type { MotivoAviso } from './aviso-equipe.ts';
import { tipoVisita } from './esquemas.ts';
import { recusar } from './leitura.ts';
import { visitasLigadas } from './ligada.ts';
import { comandarPelaFamilia, consultarPedido, horariosParaFamilia, horariosParaTrocar, pedirVisita, unidadesParaFamilia } from './service.ts';

/**
 * APIs públicas da visita (189, fatia 3). Ordem: chave desligada = 404 → limite → corpo → empresa pelo código do endereço → serviço.
 * O link da família e o convite da degustação chegam só no corpo, nunca na URL.
 */
type Avisar = (empresaId: string, motivo: MotivoAviso) => void;

async function empresaDaPagina(tx: DbExecutor, request: NextRequest, escrita: boolean) {
  const codigo = codigoDaPropostaNoPedido(request.url);
  try { return await (escrita ? empresaDaPropostaParaEscrita(tx, codigo) : empresaDaPropostaPublica(tx, codigo)); }
  catch (erro) { if (erro instanceof PropostaError) return recusar('VISITA_INDISPONIVEL', 'As visitas não estão disponíveis.', 404); throw erro; }
}

const CORPO_MAXIMO = 4_000;
/** Corpo JSON com os bytes contados enquanto chegam: acima do limite, para de receber, com ou sem Content-Length. */
async function lerCorpo(request: Pick<Request, 'body'>): Promise<unknown> {
  const leitor = request.body?.getReader(), partes: Uint8Array[] = [];
  for (let total = 0; leitor;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.byteLength;
    if (total > CORPO_MAXIMO) { await leitor.cancel().catch(() => undefined); recusar('CORPO_GRANDE', 'Conteúdo grande demais.', 413); }
    partes.push(value);
  }
  const texto = new TextDecoder().decode(Buffer.concat(partes)); // Como request.text(): tira o BOM.
  return texto ? JSON.parse(texto) : {};
}

async function responder<T>(request: NextRequest, limite: 'LEITURA' | 'PEDIDO' | 'RESPOSTA', executar: (corpo: unknown) => Promise<T>) {
  if (!visitasLigadas()) return jsonNoStore({ ok: false, erro: 'Página não encontrada.', codigo: 'NAO_ENCONTRADO' }, { status: 404 });
  const barrado = limite === 'LEITURA' ? await limitarPublico(request, 'LEITURA') : await limitarVisita(request, limite);
  if (barrado) return barrado;
  try {
    return jsonNoStore({ ok: true, data: await executar(await lerCorpo(request)) });
  } catch (erro) {
    // Só mensagem escrita por nós; as do zod são em inglês e falam do formato.
    const nossa = erro instanceof ZodError ? erro.issues.find(i => /^(Informe|Use) /.test(i.message))?.message : null;
    return nossa ? jsonNoStore({ ok: false, erro: nossa, codigo: 'DADOS_INVALIDOS' }, { status: 400 }) : apiErrorResponse(erro);
  }
}

const codigoConvite = z.string().regex(/^[A-Za-z0-9_-]{22}$/).optional();
const token = z.string().max(100);
const verHorarios = z.object({ tipo: tipoVisita, codigo: codigoConvite, unidadeId: z.string().uuid().nullable().optional() }).strict();

/** Horários para escolher. Sem unidade aberta: lista vazia, sem dizer se está desligada, fora do plano ou se o convite não vale. */
export const responderHorarios = (request: NextRequest) => responder(request, 'LEITURA', async corpo => {
  const p = verHorarios.parse(corpo);
  return withTransacaoLeitura(async tx => {
    const empresaId = await empresaDaPagina(tx, request, false), unidades = await unidadesParaFamilia(tx, empresaId, p);
    if (!unidades.length) return { unidades, unidadeId: null, hoje: null, duracaoMin: 0, horarios: [] };
    const unidadeId = unidades.some(u => u.id === p.unidadeId) ? p.unidadeId! : unidades[0].id;
    return { unidades, unidadeId, ...await horariosParaFamilia(tx, empresaId, { ...p, unidadeId }) };
  });
});

/** Pedido novo. `website` é a armadilha para robôs: preenchido, a resposta é igual e nada é gravado. */
export const responderPedir = (request: NextRequest, avisar: Avisar) => responder(request, 'PEDIDO', async corpo => {
  const { website, ...pedido } = z.looseObject({ website: z.string().optional() }).parse(corpo);
  if (website) return { token: randomBytes(32).toString('base64url') };
  const r = await withTransaction(async tx => { const empresaId = await empresaDaPagina(tx, request, true); return { empresaId, ...await pedirVisita(tx, empresaId, pedido) }; });
  if (!r.repetido) avisar(r.empresaId, 'PEDIDO');
  return { token: r.token };
});

/** Só lê: abrir o link não muda nada. `horarios`: os livres para trocar. */
export const responderPedido = (request: NextRequest) => responder(request, 'LEITURA', async corpo => {
  const p = z.object({ token, horarios: z.literal(true).optional() }).strict().parse(corpo);
  return withTransacaoLeitura(async tx => {
    const empresaId = await empresaDaPagina(tx, request, false);
    return p.horarios ? { horarios: await horariosParaTrocar(tx, empresaId, p.token) } : { pedido: await consultarPedido(tx, empresaId, p.token) };
  });
});

/** Aceitar, trocar ou cancelar pelo link. Só a troca pede resposta do buffet. */
export const responderComando = (request: NextRequest, avisar: Avisar) => responder(request, 'RESPOSTA', async corpo => {
  const { token: link, ...comando } = z.looseObject({ token, acao: z.string() }).parse(corpo);
  const r = await withTransaction(async tx => { const empresaId = await empresaDaPagina(tx, request, true); return { empresaId, pedido: await comandarPelaFamilia(tx, empresaId, link, comando) }; });
  if (comando.acao === 'trocar') avisar(r.empresaId, 'TROCA');
  return { pedido: r.pedido };
});
