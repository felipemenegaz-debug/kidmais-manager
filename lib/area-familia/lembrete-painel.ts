import type { DbExecutor } from "../db/contracts.ts";
import { registrarAuditoria } from "../clientes/repositories/auditoria.repository.ts";
import { auditoriaActor, type ClienteServiceContext } from "../clientes/services/context.ts";
import { primeiroNome } from "./formato.ts";
import { lembreteInstalado } from "./lembrete.ts";

/**
 * Fidelidade 3b (160), painel: a ficha do cliente mostra as autorizações do lembrete de aniversário do grupo de cadastro
 * inteiro (mescla incluída, crianças inativas ou sem data também) e registra o pedido da família para parar (G-4: o
 * mesmo acesso de quem edita o cliente, na transação do tenant comprovado, com auditoria na mesma transação).
 * Nada aqui usa a autorização para contato (J-1).
 */
export type MotivoEncerramentoLembrete = "FAMILIA" | "EQUIPE_A_PEDIDO" | "VINCULO_ROMPIDO" | "DATA_APAGADA";
export type LembreteDoCliente = {
  id: string;
  crianca: string;
  autorizadaEm: string;
  encerradaEm: string | null;
  motivo: MotivoEncerramentoLembrete | null;
};
export type LembretesDoCliente = { instalado: boolean; lembretes: LembreteDoCliente[] };

type Linha = { id: string; nome: string | null; autorizada_em: Date; encerrada_em: Date | null; motivo_encerramento: MotivoEncerramentoLembrete | null };

const DO_GRUPO = `public.kidmais160_principal_final($1::uuid, l.cliente_id) = public.kidmais160_principal_final($1::uuid, $2::uuid)
               OR public.kidmais160_principal_final($1::uuid, l.aniversariante_cliente_id) = public.kidmais160_principal_final($1::uuid, $2::uuid)`;

async function clienteDaEmpresa(tx: DbExecutor, empresaId: string, clienteId: string) {
  return (await tx.query("SELECT 1 FROM clientes WHERE id = $1::uuid AND empresa_id = $2::uuid", [clienteId, empresaId])).rowCount === 1;
}

/** Null = cliente fora da empresa comprovada (404 igual a inexistente). Sem a 160, lista vazia e instalado=false. */
export async function lerLembretesDoCliente(tx: DbExecutor, empresaId: string, clienteId: string): Promise<LembretesDoCliente | null> {
  if (!(await clienteDaEmpresa(tx, empresaId, clienteId))) return null;
  if (!(await lembreteInstalado(tx))) return { instalado: false, lembretes: [] };
  const linhas = (await tx.query<Linha>(
    `SELECT l.id::text, a.nome, l.autorizada_em, l.encerrada_em, l.motivo_encerramento
       FROM aniversario_lembrete_autorizacoes l
       JOIN aniversariantes a ON a.id = l.aniversariante_id
      WHERE l.empresa_id = $1::uuid AND (${DO_GRUPO})
      ORDER BY (l.encerrada_em IS NULL) DESC, COALESCE(l.encerrada_em, l.autorizada_em) DESC, l.id
      LIMIT 50`,
    [empresaId, clienteId],
  )).rows;
  return {
    instalado: true,
    lembretes: linhas.map((l) => ({
      id: l.id,
      crianca: primeiroNome(l.nome),
      autorizadaEm: new Date(l.autorizada_em).toISOString(),
      encerradaEm: l.encerrada_em ? new Date(l.encerrada_em).toISOString() : null,
      motivo: l.motivo_encerramento,
    })),
  };
}

export type ResultadoPedidoParar = "OK" | "NAO_ENCONTRADO" | "JA_ENCERRADO" | "INDISPONIVEL";

/** Registra o pedido da família feito à equipe. A autorização tem de estar aberta e ser do grupo deste cliente. */
export async function registrarPedidoParar(
  tx: DbExecutor, empresaId: string, clienteId: string, autorizacaoId: string, contexto: ClienteServiceContext,
): Promise<ResultadoPedidoParar> {
  if (!(await clienteDaEmpresa(tx, empresaId, clienteId))) return "NAO_ENCONTRADO";
  if (!(await lembreteInstalado(tx))) return "INDISPONIVEL";
  const ator = auditoriaActor(contexto);
  if (!ator.usuarioId) return "NAO_ENCONTRADO";
  const alvo = (await tx.query<{ encerrada_em: Date | null; aniversariante_id: string }>(
    `SELECT l.encerrada_em, l.aniversariante_id::text FROM aniversario_lembrete_autorizacoes l
      WHERE l.id = $3::uuid AND l.empresa_id = $1::uuid AND (${DO_GRUPO})
      FOR UPDATE OF l`,
    [empresaId, clienteId, autorizacaoId],
  )).rows[0];
  if (!alvo) return "NAO_ENCONTRADO";
  if (alvo.encerrada_em) return "JA_ENCERRADO";
  // O gatilho fixa encerrada_em no instante do banco e confere o vínculo ativo do usuário com a empresa.
  await tx.query(
    `UPDATE aniversario_lembrete_autorizacoes
        SET encerrada_em = clock_timestamp(), motivo_encerramento = 'EQUIPE_A_PEDIDO', encerrada_por_usuario_id = $2::uuid
      WHERE id = $1::uuid AND encerrada_em IS NULL`,
    [autorizacaoId, ator.usuarioId],
  );
  await registrarAuditoria({
    clienteId,
    ...ator,
    acao: "LEMBRETE_ANIVERSARIO_PEDIDO_PARAR",
    entidadeTipo: "aniversario_lembrete_autorizacao",
    entidadeId: autorizacaoId,
    dadosAntes: { aberta: true },
    dadosDepois: { motivo: "EQUIPE_A_PEDIDO" },
    origem: contexto.origem,
    requestId: contexto.requestId ?? null,
    ip: contexto.ip ?? null,
    userAgent: contexto.userAgent ?? null,
  }, tx);
  return "OK";
}
