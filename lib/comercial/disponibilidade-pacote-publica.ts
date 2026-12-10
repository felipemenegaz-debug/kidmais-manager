import type { HorarioBase } from "../../components/fechamento/types.ts";
import type { RegraPacoteEmpresa } from "../agenda/disponibilidade.ts";
import type { DbExecutor } from "../db/contracts.ts";
import { pacoteExtraDaDona } from "./pacotes-v1.ts";

type Linha = {
  dia_semana: number;
  codigo: string;
  configuracao_id?: string;
  estado: RegraPacoteEmpresa["estado"];
  vigencia_inicio: string;
  vigencia_fim: string | null;
};

const PERIODO: Record<string, HorarioBase> = { TURNO_1: "almoco", TURNO_2: "noite" };

/**
 * Converte as linhas. Com o id do horário configurado, qualquer código vale (TURNO_1/TURNO_2/HORARIO_n) e a tela
 * casa pelo `configuracaoId`; sem id, só TURNO_1/TURNO_2 (legado almoco/noite) — o resto fica de fora (sem regra =
 * indisponível).
 */
export function regrasPublicasDoPacote(linhas: readonly Linha[]): RegraPacoteEmpresa[] {
  return linhas.flatMap((linha) => {
    const horario = PERIODO[linha.codigo] ?? "";
    if (!horario && !linha.configuracao_id) return [];
    return [{
      dia: Number(linha.dia_semana),
      horario,
      ...(linha.configuracao_id ? { configuracaoId: linha.configuracao_id } : {}),
      estado: linha.estado,
      vigenciaInicio: linha.vigencia_inicio,
      vigenciaFim: linha.vigencia_fim,
    }];
  });
}

/**
 * Regras semanais ativas do pacote (regras_disponibilidade_pacote), ainda vigentes ou futuras, com a vigência:
 * a tela da empresa escolhe a regra da data como o servidor faz na cotação. Sem dado pessoal; só o pacote pedido.
 */
export async function lerRegrasDisponibilidadePacote(tx: DbExecutor, pacoteId: string): Promise<RegraPacoteEmpresa[]> {
  const r = await tx.query<Linha>(
    `SELECT r.dia_semana, c.codigo, c.id::text AS configuracao_id, r.estado, r.vigencia_inicio::text AS vigencia_inicio, r.vigencia_fim::text AS vigencia_fim
       FROM regras_disponibilidade_pacote r
       JOIN configuracao_agenda c ON c.id = r.configuracao_agenda_id
      WHERE r.pacote_id = $1::uuid
        AND r.ativo
        AND (r.vigencia_fim IS NULL OR r.vigencia_fim >= CURRENT_DATE)
      ORDER BY r.dia_semana, c.codigo, r.vigencia_inicio`,
    [pacoteId],
  );
  return regrasPublicasDoPacote(r.rows);
}

/**
 * As mesmas regras de `lerRegrasDisponibilidadePacote` (mesmo filtro e mesma ordem dentro de cada pacote) para vários
 * pacotes numa única ida ao banco, em vez de uma por pacote (Agenda lenta F2, 23/11/2026). Pacote sem regra = [].
 */
export async function lerRegrasDisponibilidadeDosPacotes(tx: DbExecutor, pacoteIds: readonly string[]): Promise<Map<string, RegraPacoteEmpresa[]>> {
  const porPacote = new Map<string, RegraPacoteEmpresa[]>();
  if (pacoteIds.length === 0) return porPacote;
  const r = await tx.query<Linha & { pacote_id: string }>(
    `SELECT r.pacote_id::text AS pacote_id, r.dia_semana, c.codigo, c.id::text AS configuracao_id, r.estado, r.vigencia_inicio::text AS vigencia_inicio, r.vigencia_fim::text AS vigencia_fim
       FROM regras_disponibilidade_pacote r
       JOIN configuracao_agenda c ON c.id = r.configuracao_agenda_id
      WHERE r.pacote_id = ANY($1::uuid[])
        AND r.ativo
        AND (r.vigencia_fim IS NULL OR r.vigencia_fim >= CURRENT_DATE)
      ORDER BY r.pacote_id, r.dia_semana, c.codigo, r.vigencia_inicio`,
    [[...new Set(pacoteIds)]],
  );
  const linhas = new Map<string, Linha[]>();
  for (const { pacote_id, ...linha } of r.rows) {
    const id = pacote_id.toLowerCase();
    (linhas.get(id) ?? linhas.set(id, []).get(id)!).push(linha);
  }
  for (const id of pacoteIds) porPacote.set(id, regrasPublicasDoPacote(linhas.get(id.toLowerCase()) ?? []));
  return porPacote;
}

/** Lista dos pacotes contratáveis da empresa — a mesma da cotação pública e do servidor (injetada para teste). */
export type ListarPacotesDaEmpresa = (empresaId: string, tx: DbExecutor) => Promise<Array<{
  id: string; codigo: string; nome?: string; convidadosMinimos?: number | null; convidadosMaximos?: number | null;
}>>;

export type PacotesDaAgendaDaEmpresa = {
  /** Só os pacotes que a empresa realmente tem (vigentes e ativos), na ordem da tela de Pacotes; empresa nova = []. */
  pacotes: Array<{ id: string; nome: string; convidadosMinimos: number | null; convidadosMaximos: number | null }>;
  regras: Record<string, RegraPacoteEmpresa[]>;
};

/**
 * Pacotes contratáveis da empresa e as regras de disponibilidade de cada um, pelo CÓDIGO do pacote no banco (POCKET,
 * P_9F…), que é o id da tela fora da dona da agenda pública — inclusive os criados por "Novo pacote". Mesma leitura
 * de `/api/fechamentos/pacotes?empresa=`: administração e cotação pública decidem com os mesmos dados.
 * Só a empresa informada (comprovada pela sessão).
 */
export async function pacotesDaAgendaDaEmpresa(
  tx: DbExecutor,
  empresaId: string,
  listarPacotes: ListarPacotesDaEmpresa,
): Promise<PacotesDaAgendaDaEmpresa> {
  const pacotes: PacotesDaAgendaDaEmpresa["pacotes"] = [];
  const regras: Record<string, RegraPacoteEmpresa[]> = {};
  const lista = await listarPacotes(empresaId, tx);
  const porPacote = await lerRegrasDisponibilidadeDosPacotes(tx, lista.map((pacote) => pacote.id));
  for (const pacote of lista) {
    regras[pacote.codigo] = porPacote.get(pacote.id) ?? [];
    pacotes.push({
      id: pacote.codigo, nome: pacote.nome?.trim() || pacote.codigo,
      convidadosMinimos: pacote.convidadosMinimos ?? null, convidadosMaximos: pacote.convidadosMaximos ?? null,
    });
  }
  return { pacotes, regras };
}

/**
 * F1 (09/12/2026): só os pacotes extras da dona da agenda pública (P_…, fora dos sete V1), com as regras de cada um. Os
 * sete V1 continuam na tela pelo catálogo e pela regra legada da Kidmais; um pacote V1 importado com o código (POCKET…)
 * nunca entra aqui, para não aparecer duas vezes nem fugir das regras da Kidmais.
 */
export function extrasDaDona(lido: PacotesDaAgendaDaEmpresa): PacotesDaAgendaDaEmpresa {
  const pacotes = lido.pacotes.filter((pacote) => pacoteExtraDaDona(pacote.id));
  return { pacotes, regras: Object.fromEntries(pacotes.map((pacote) => [pacote.id, lido.regras[pacote.id] ?? []])) };
}

/** Regras de disponibilidade de TODOS os pacotes contratáveis da empresa, por código (ver `pacotesDaAgendaDaEmpresa`). */
export async function regrasDosPacotesDaEmpresa(
  tx: DbExecutor,
  empresaId: string,
  listarPacotes: ListarPacotesDaEmpresa,
): Promise<Record<string, RegraPacoteEmpresa[]>> {
  return (await pacotesDaAgendaDaEmpresa(tx, empresaId, listarPacotes)).regras;
}
