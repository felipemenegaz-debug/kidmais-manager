import { catalogoBuffetPorEmpresa } from './catalogo-buffet-estrutura.ts';
import type { DbExecutor } from "../db/contracts.ts";
import { ModeloPrecoError } from "./modelo-preco.ts";
import { MOTIVOS_PACOTE, motivoOu } from "./motivos-pacote.ts";
import { duracaoAceita } from "../disponibilidade/services/horario.utils.ts";
import { definirSaloesPacote, saloesDoPacote } from "../agenda/configuracao-unidade.ts";
import { aplicarPrecoDaRevisao, copiarPrecosPacote, gravarFaixasPacote, lerFaixasPacote, type PrecosInformados } from "./pacote-precos.ts";
import {
  PacoteAdminError,
  consultarPacoteAdmin,
  criarPacoteAdmin,
  definirCategoriasPacoteAdmin,
  definirItensEspecificosPacoteAdmin,
  definirDisponibilidadePacoteAdmin,
  duplicarPacoteAdmin,
  editarPacoteNaoUtilizado,
  inserirRevisaoPacoteAdmin,
  promoverRevisaoPacoteAdmin,
  type PacoteAdmin,
} from "./pacotes-admin.ts";

type Contexto = { empresaId: string; usuarioId: string; requestId: string; motivo?: string };

export type SalvarPacoteComercial = {
  id?: string;
  nome: string;
  descricao: string | null;
  duracaoMinutos: number;
  convidadosMinimos: number;
  convidadosMaximos: number;
  disponibilidade: Array<{ dia: number; horarioId: string }>;
  /** Faixas (modelo anterior) ou { pontos } por quantidades cheias (092). null mantém o preço atual. */
  faixas: PrecosInformados | null;
  categorias: Array<{ categoriaId: string; escolhas: number; escolhasMin?: number }>;
  itens?: string[];
  /** 093: salões permitidos (vazio = todos); ausente mantém. */
  saloes?: string[];
};

function recusar(code: string, message: string, status: number): never {
  throw new PacoteAdminError(code, message, status);
}

function capacidade(input: SalvarPacoteComercial) {
  if (input.convidadosMaximos < input.convidadosMinimos) {
    recusar("DADOS_INVALIDOS", "O máximo de convidados não pode ser menor que o mínimo.", 409);
  }
  // Limite único de duração (parecer do Astra, P2-2): o mesmo da agenda.
  if (duracaoAceita(input.duracaoMinutos) === null) recusar("DADOS_INVALIDOS", "Informe uma duração entre 5 min e 23h59.", 409);
}

export async function painelPacoteAdmin(tx: DbExecutor, empresaId: string, id: string) {
  const pacote = await tx.query(
    `SELECT p.id FROM pacotes p WHERE p.id = $1::uuid AND p.empresa_id = $2::uuid`,
    [id, empresaId],
  );
  if (!pacote.rows[0]) return null;
  const atual = await consultarPacoteAdmin(tx, empresaId, id);
  if (!atual) return null;
  // Horário removido da Agenda (ativo = false) não aparece na tela: se viesse aqui, ela o devolveria sem mostrar e o
  // salvamento seria recusado ("Escolha apenas horários que o calendário já usa.").
  const disponibilidade = await tx.query<{ dia_semana: number; configuracao_agenda_id: string }>(
    `SELECT DISTINCT dia_semana, configuracao_agenda_id
       FROM regras_disponibilidade_pacote
      WHERE pacote_id = $1::uuid
        AND ativo
        AND estado = 'DISPONIVEL'
        AND vigencia_inicio <= CURRENT_DATE
        AND (vigencia_fim IS NULL OR vigencia_fim >= CURRENT_DATE)
        AND EXISTS (SELECT 1 FROM configuracao_agenda c WHERE c.id = configuracao_agenda_id AND c.ativo)
      ORDER BY dia_semana, configuracao_agenda_id`,
    [id],
  );
  const porEmpresa = await catalogoBuffetPorEmpresa(tx);
  const categorias = await tx.query<{ categoria_id: string; escolhas_min: number; escolhas_max: number; ativo: boolean; selecionados_ativos: number | null }>(
    `SELECT r.categoria_id, r.escolhas_min, r.escolhas_max, r.ativo,
            CASE WHEN r.modo_itens = 'SELECIONADOS' THEN (
              SELECT COUNT(*)::int FROM pacote_buffet_itens x
              JOIN buffet_itens i ON i.id = x.item_id AND i.categoria_id = x.categoria_id AND i.ativo
             WHERE x.pacote_id = r.pacote_id AND x.categoria_id = r.categoria_id
               ${porEmpresa ? 'AND i.empresa_id = $2::uuid' : ''}
            ) END AS selecionados_ativos
       FROM pacote_buffet_categorias r
      WHERE r.pacote_id = $1::uuid
      ORDER BY r.categoria_id`,
    porEmpresa ? [id, empresaId] : [id],
  );
  const faixas = await lerFaixasPacote(tx, empresaId, id, atual.convidadosMinimos != null && atual.convidadosMaximos != null
    ? { minimo: atual.convidadosMinimos, maximo: atual.convidadosMaximos }
    : undefined);
  const especificos = await tx.query<{ ok: boolean }>(
    `SELECT to_regclass('public.pacote_itens_especificos') IS NOT NULL AS ok`,
  );
  const itens = especificos.rows[0]?.ok
    ? await tx.query<{ item_id: string }>(
      `SELECT item_id FROM pacote_itens_especificos WHERE pacote_id = $1::uuid ORDER BY item_id`,
      [id],
    )
    : { rows: [] as Array<{ item_id: string }> };
  return {
    pacote: atual,
    disponibilidade: disponibilidade.rows.map((linha) => ({
      dia: Number(linha.dia_semana),
      horarioId: linha.configuracao_agenda_id,
    })),
    categorias: categorias.rows.map((linha) => ({
      categoriaId: linha.categoria_id,
      escolhas: Number(linha.escolhas_max),
      escolhasMin: Number(linha.escolhas_min),
      selecionadosAtivos: linha.selecionados_ativos,
      ativo: linha.ativo,
    })),
    faixas,
    itens: itens.rows.map((linha) => linha.item_id),
    saloes: await saloesDoPacote(tx, id),
  };
}

export async function salvarPacoteComercial(
  tx: DbExecutor,
  input: SalvarPacoteComercial,
  ctx: Contexto,
): Promise<{ pacote: PacoteAdmin; avisoPrecos: string | null }> {
  capacidade(input);
  const motivo = motivoOu(ctx.motivo, input.id ? MOTIVOS_PACOTE.editado : "Criação administrativa");
  const contexto = { ...ctx, motivo };
  let pacote: PacoteAdmin;
  let revisao: { origem: PacoteAdmin; novaId: string } | null = null;
  const dados = {
    nome: input.nome,
    descricao: input.descricao,
    duracaoMinutos: input.duracaoMinutos,
    convidadosMinimos: input.convidadosMinimos,
    convidadosMaximos: input.convidadosMaximos,
  };
  try {
    if (!input.id) {
      pacote = await criarPacoteAdmin(tx, { empresaId: ctx.empresaId, ...dados }, contexto);
    } else {
      const atual = await consultarPacoteAdmin(tx, ctx.empresaId, input.id);
      if (!atual) recusar("NAO_ENCONTRADO", "Pacote não encontrado nesta empresa.", 404);
      if (atual.arquivadoEm) recusar("ARQUIVADO", "Pacote arquivado não é editado por esta ação.", 409);
      if (atual.utilizado) {
        revisao = await inserirRevisaoPacoteAdmin(tx, input.id, dados, contexto);
        pacote = { ...revisao.origem, id: revisao.novaId, nome: input.nome, vigente: false, revisaoAnteriorId: input.id, utilizado: false };
      } else {
        // Salões informados entram antes da edição: corrigir um pacote antigo sem salão funciona no mesmo salvar.
        if (input.saloes !== undefined) await definirSaloesPacote(tx, ctx.empresaId, input.id, input.saloes);
        pacote = await editarPacoteNaoUtilizado(tx, input.id, dados, contexto);
      }
    }
  } catch (error) {
    if (error instanceof ModeloPrecoError) recusar("DADOS_INVALIDOS", error.message, 409);
    throw error;
  }
  await definirDisponibilidadePacoteAdmin(tx, pacote.id, { disponibilidade: input.disponibilidade }, contexto);
  const comCategorias = await definirCategoriasPacoteAdmin(
    tx,
    pacote.id,
    input.categorias,
    { ...contexto, motivo: MOTIVOS_PACOTE.composicao },
  );
  await definirItensEspecificosPacoteAdmin(tx, comCategorias.id, input.itens ?? [], contexto.empresaId);
  let avisoPrecos: string | null = null;
  try {
    if (revisao && input.id) {
      const precos = await aplicarPrecoDaRevisao(
        tx,
        ctx.empresaId,
        input.id,
        revisao.novaId,
        input.faixas,
        { minimo: input.convidadosMinimos, maximo: input.convidadosMaximos },
        contexto,
      );
      avisoPrecos = precos.aviso;
      pacote = await promoverRevisaoPacoteAdmin(tx, input.id, revisao.novaId, dados, contexto, { origem: revisao.origem });
    } else {
      const precos = await gravarFaixasPacote(
        tx,
        ctx.empresaId,
        comCategorias.id,
        input.faixas,
        { minimo: input.convidadosMinimos, maximo: input.convidadosMaximos },
        contexto,
      );
      avisoPrecos = precos.aviso;
      pacote = comCategorias;
    }
  } catch (error) {
    if (error instanceof ModeloPrecoError) recusar("DADOS_INVALIDOS", error.message, 409);
    throw error;
  }
  // Parecer do Astra (25/10/2026, P2): pacote NOVO sem salões informados (IA, API) conta como nenhum salão escolhido — na
  // agenda por salão é recusado. Na edição, campo omitido preserva os salões (a revisão os copia em clonarAgregadoPacote).
  await definirSaloesPacote(tx, ctx.empresaId, pacote.id, input.saloes ?? (input.id ? undefined : []));
  return { pacote, avisoPrecos };
}

export async function duplicarPacoteComercial(tx: DbExecutor, origemId: string, ctx: Contexto) {
  const contexto = { ...ctx, motivo: motivoOu(ctx.motivo, MOTIVOS_PACOTE.duplicado) };
  const copia = await duplicarPacoteAdmin(tx, origemId, undefined, contexto);
  await copiarPrecosPacote(tx, ctx.empresaId, origemId, copia.id, contexto);
  return { pacote: copia, avisoPrecos: null as string | null };
}
