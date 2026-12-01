import type { AgendaEscopo } from "../../lib/agenda/configuracao-unidade.ts";

/**
 * Réplica CONGELADA do envio da tela da H-1 (components/admin/AssistenteAgenda.tsx em 524029e9, formDaAgenda +
 * corpoSalvar), para provar pela rota real o que um navegador com a tela antiga aberta manda depois que a 143 entra
 * (Astra r1, P2). Só o necessário para FIXO / POR_HORARIO e POR_SALAO; o ajuste é exatamente o da H-1: o formulário lê
 * `ajusteInicioMinutos ?? 0` do GET e devolve `ajusteInicioMinutos` (nunca o par). Não acompanhe mudanças da tela nova:
 * esta cópia é o cliente antigo.
 * `ajustes` troca o valor do ajuste de horários pelo nome, como o seletor da H-1 faria.
 */
export function corpoDaTelaH1(agenda: AgendaEscopo, estabelecimentoId: string | null, origem: "ASSISTENTE" | "CONFIGURACOES",
  ajustes: Record<string, number> = {}) {
  const c = agenda.config;
  const nomeDoSalao = new Map([...agenda.saloes, ...(agenda.combinados ?? [])].map((s) => [s.id, s.nome]));
  const form = {
    modo: c?.modo ?? "FIXO",
    capacidadeTipo: c?.capacidadeTipo ?? (agenda.saloes.length > 1 ? "POR_SALAO" : "POR_HORARIO"),
    limite: c?.limiteFestasDia == null ? "" : String(c.limiteFestasDia),
    intervalo: String(c?.intervaloMinimoMinutos ?? 60),
    saloes: agenda.saloes.map((s) => ({ id: s.id, nome: s.nome, capacidade: s.capacidadeConvidados == null ? "" : String(s.capacidadeConvidados) })),
    horarios: agenda.horarios.map((h) => ({
      id: h.id, nome: h.nome, inicio: h.inicio.slice(0, 5), fim: h.fim.slice(0, 5), dias: [...h.dias].sort((a, b) => a - b),
      saloes: h.saloes.map((id) => nomeDoSalao.get(id) ?? id), ajuste: Object.hasOwn(ajustes, h.nome) ? ajustes[h.nome]! : h.ajusteInicioMinutos ?? 0,
    })),
    combinados: (agenda.combinados ?? []).map((x) => x.nome),
    versaoBase: agenda.versaoAgenda,
  };
  const saloes = form.saloes.filter((s) => s.nome.trim());
  const existentes = new Set([...saloes.map((s) => s.nome.trim()), ...form.combinados]);
  return {
    acao: "salvar",
    origem,
    versaoAgenda: form.versaoBase,
    estabelecimentoId,
    modo: form.modo,
    capacidadeTipo: form.capacidadeTipo,
    limiteFestasDia: form.limite.trim() ? Number(form.limite) : null,
    intervaloMinimoMinutos: Number(form.intervalo) || 0,
    saloes: saloes.map((s) => ({ ...(s.id ? { id: s.id } : {}), nome: s.nome.trim(), capacidadeConvidados: s.capacidade.trim() ? Number(s.capacidade) : null })),
    horarios: form.modo === "LIVRE" ? [] : form.horarios.map((h) => {
      const doHorario = form.capacidadeTipo === "POR_SALAO" ? h.saloes.filter((s) => existentes.has(s)) : [];
      return {
        ...(h.id ? { id: h.id } : {}),
        nome: h.nome.trim(),
        inicio: h.inicio,
        fim: h.fim,
        dias: [...h.dias].sort((a, b) => a - b),
        capacidade: form.capacidadeTipo === "POR_SALAO" ? Math.min(20, Math.max(1, doHorario.length)) : 1,
        saloes: doHorario,
        ajusteInicioMinutos: h.ajuste,
      };
    }),
  };
}
