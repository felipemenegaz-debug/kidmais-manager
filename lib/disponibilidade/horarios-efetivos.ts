import type { DbExecutor } from "../db/contracts.ts";
import type { EscopoAgenda } from "./escopo.ts";
import { lerRegraCapacidadeAgenda, listarConfiguracoesAgendaAtivas } from "./repositories/disponibilidade.repository.ts";
import { horarioValeNaData } from "./services/availability.service.ts";

/**
 * Ids dos horários que a agenda do endereço usa na data, pelo mesmo critério de `consultarDisponibilidadePeriodo`: no modo
 * livre, só o horário técnico; no fixo, os da unidade, senão os da empresa, senão os modelos globais, no dia da semana.
 * Um horário substituído (o global de um buffet que passou a ter os próprios) fica de fora, mesmo com regra e preço.
 */
export async function horariosEfetivosDaData(db: DbExecutor, escopo: EscopoAgenda, data: string): Promise<Set<string>> {
  const regra = await lerRegraCapacidadeAgenda(db, escopo);
  const livre = regra?.modo === "LIVRE" ? regra.horarioLivre : null;
  if (livre) return new Set([livre.id.toLowerCase()]);
  return new Set((await listarConfiguracoesAgendaAtivas(db, escopo)).filter((c) => horarioValeNaData(c, data)).map((c) => c.id.toLowerCase()));
}
