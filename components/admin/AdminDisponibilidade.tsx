"use client";
import { dialogo } from '@/components/JanelaConfirmacao';
import { adminFetch } from "@/lib/http/admin-fetch";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SaloesDoDia } from "./SaloesDoDia";
import { CausasDetalhadas, resumoDasCausas, useCausasDoDia } from "./CausasDaIndisponibilidade";
import { blocoPropostasDaData, enderecoNovoNegociado, usePropostasDaData } from "./fechamentos-negociados/PropostasDaData";
import { formatarInstanteSP, type OcupacaoPreReserva } from "@/lib/pre-reserva/apresentacao-admin";
import { PACOTES } from "@/components/fechamento/data";
import { HorarioBase, PacoteId } from "@/components/fechamento/types";
import { horarioLegadoDoCodigo, rotuloPeriodo } from "@/components/fechamento/periodos";
import {
  CONFIG_SEM_RESPOSTA,
  DisponibilidadeConfig,
  type RegraPacoteEmpresa,
  statusDataPacote,
  statusLabel,
} from "@/lib/agenda/disponibilidade";
import {
  avisoDescontoDoPacote,
  descontoEfetivo,
  descontoPersonalizadoDaData,
  pacoteTemDescontoDiaUtil,
} from "@/lib/comercial/descontos";
import type { BloqueioAgendaRecord } from "@/lib/disponibilidade/repositories";
import type { UnidadeAgendaGestao } from "@/lib/disponibilidade/unidades-agenda";
import type {
  DisponibilidadeDataPublica,
  PeriodoDisponibilidadePublica,
} from "@/lib/disponibilidade/services/models";
import { textoPercentual } from "@/lib/comercial/descontos-dia";
import { campoPromocoes } from "@/lib/comercial/promocoes-pacote";
import styles from "./AdminDisponibilidade.module.css";

const MESES = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];
const DIAS = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"];

function iso(ano: number, mesZero: number, dia: number) {
  return `${ano}-${String(mesZero + 1).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

function horaCurta(hora: string | null) {
  return hora ? hora.slice(0, 5) : "";
}

function horaParaMinutos(hora: string) {
  const [h, m] = hora.slice(0, 5).split(":").map(Number);
  return h * 60 + m;
}

function intervalosSobrepoem(
  inicioA: string,
  fimA: string,
  inicioB: string,
  fimB: string,
) {
  return (
    horaParaMinutos(inicioA) < horaParaMinutos(fimB) &&
    horaParaMinutos(fimA) > horaParaMinutos(inicioB)
  );
}

type AdminPayload = DisponibilidadeConfig & {
  preReservas?: OcupacaoPreReserva[];
  bloqueios?: BloqueioAgendaRecord[];
  dias?: DisponibilidadeDataPublica[] | null;
  agendaPorEscopo?: boolean;
  podeResolverLegado?: boolean;
  /** E2: regras e descontos do arquivo da instalação só para a empresa dona da agenda pública. */
  configuracaoComercial?: boolean;
  /** Regras dos pacotes da empresa ativa (id da tela → regras); null/ausente = dona da agenda pública (regra legada). */
  regrasPacotes?: Record<string, RegraPacoteEmpresa[]> | null;
  /** Pacotes que a empresa ativa realmente tem (empresa nova = []); null/ausente = dona da agenda pública (catálogo legado). */
  pacotes?: Array<{ id: string; nome: string }> | null;
  /** F1 (09/12/2026): só na dona, os pacotes extras dela (P_…) depois dos sete V1, cada um com as regras da tela de Pacotes. */
  pacotesExtras?: Array<{ id: string; nome: string }>;
  regrasExtras?: Record<string, RegraPacoteEmpresa[]>;
  /** Endereço público da empresa ativa ("Ver tela do cliente"); null = sem endereço público. */
  telaDoCliente?: string | null;
  unidades?: Array<{ id: string; nome: string }>;
  unidadeId?: string | null;
  /** D1 P2: no regime de várias unidades, o nome da principal; fora dele, null. */
  regime?: { principalNome: string } | null;
};

function chaveConsulta({ ano, mes, unidadeId }: { ano: number; mes: number; unidadeId: string }) {
  return `${iso(ano, mes, 1)}:${unidadeId}`;
}

export default function AdminDisponibilidade({ fechamentoNegociado = false }: { fechamentoNegociado?: boolean } = {}) {
  const [preReservas, setPreReservas] = useState<{ unidade: string; ocupacoes: OcupacaoPreReserva[] } | null>(null);
  const [revisaoSaloes, setRevisaoSaloes] = useState(0);
  const hoje = new Date();
  const hojeIso = iso(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  const [pacote, setPacote] = useState<PacoteId>("pocket");
  // Horário configurado em foco (configuracao_agenda.id); "" = o primeiro horário da agenda carregada.
  const [configuracaoId, setConfiguracaoId] = useState("");
  // "" consulta a única unidade ou a empresa inteira.
  const [consulta, setConsulta] = useState({ ano: hoje.getFullYear(), mes: hoje.getMonth(), unidadeId: "" });
  const { ano, mes, unidadeId } = consulta;
  const consultaVigente = useRef(consulta);
  const geracaoConsulta = useRef(0);
  const [config, setConfig] = useState<DisponibilidadeConfig>(CONFIG_SEM_RESPOSTA);
  const [bloqueios, setBloqueios] = useState<BloqueioAgendaRecord[]>([]);
  const [operacionalPorData, setOperacionalPorData] = useState<
    Record<string, DisponibilidadeDataPublica>
  >({});
  const [carregando, setCarregando] = useState(true);
  const [selecionada, setSelecionada] = useState("");
  const [motivo, setMotivo] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState("");
  const [descontoPercentual, setDescontoPercentual] = useState("");
  const [descontoTitulo, setDescontoTitulo] = useState("");
  // "dia_inteiro", "personalizado" ou o configuracaoId de um horário da data; "" = o horário em foco.
  const [escopoBloqueio, setEscopoBloqueio] = useState("");
  const [inicioBloqueio, setInicioBloqueio] = useState("15:00");
  const [fimBloqueio, setFimBloqueio] = useState("16:00");
  const [motivoBloqueio, setMotivoBloqueio] = useState("");
  const [observacoesBloqueio, setObservacoesBloqueio] = useState("");
  // O formulário de bloqueio físico fica recolhido até a pessoa pedir ("Bloquear esta data").
  const [bloqueioAberto, setBloqueioAberto] = useState(false);
  const [unidades, setUnidades] = useState<Array<{ id: string; nome: string }>>([]);
  const [agendaPorEscopo, setAgendaPorEscopo] = useState(false);
  const [podeResolverLegado, setPodeResolverLegado] = useState(false);
  const [configuracaoComercial, setConfiguracaoComercial] = useState(true);
  const [regrasPacotes, setRegrasPacotes] = useState<Record<string, RegraPacoteEmpresa[]> | null>(null);
  const [pacotesEmpresa, setPacotesEmpresa] = useState<Array<{ id: string; nome: string }> | null>(null);
  const [extrasDona, setExtrasDona] = useState<{ pacotes: Array<{ id: string; nome: string }>; regras: Record<string, RegraPacoteEmpresa[]> }>({ pacotes: [], regras: {} });
  // Só depois da carga: antes dela o link não aponta para o endereço de outra empresa (nem para o da Kidmais).
  const [telaDoCliente, setTelaDoCliente] = useState<string | null>(null);
  // D6 (opção A): unidades da empresa e a habilitação explícita para agenda (Representante autorizado, com motivo).
  const [gestaoUnidades, setGestaoUnidades] = useState<UnidadeAgendaGestao[]>([]);
  const [motivoUnidade, setMotivoUnidade] = useState("");
  const [mensagemUnidade, setMensagemUnidade] = useState("");
  // Regime de várias unidades (undefined = ainda não lido): decide o escopo das propostas da data.
  const [regime, setRegime] = useState<{ principalNome: string } | null | undefined>(undefined);
  // Fechamento negociado (etapa 3): propostas da data vista, qualquer pacote; só com a chave ligada. No regime, a vista
  // sem unidade é a da principal: consulta PRINCIPAL (omitir seria "todas", trazendo as filiais). r2, Astra r1 P2.
  const escopoPropostas = regime && unidadeId === "" ? "PRINCIPAL" : unidadeId;
  const propostasDaData = usePropostasDaData(fechamentoNegociado && regime !== undefined, selecionada || null, escopoPropostas);

  // Horários configurados que aparecem na agenda carregada (qualquer quantidade), sem repetir.
  const periodosDoMes = useMemo(() => {
    const vistos = new Map<string, PeriodoDisponibilidadePublica>();
    for (const dia of Object.values(operacionalPorData)) {
      for (const periodo of dia.periodos) {
        if (!vistos.has(periodo.configuracaoId)) vistos.set(periodo.configuracaoId, periodo);
      }
    }
    return [...vistos.values()];
  }, [operacionalPorData]);
  const idHorario = periodosDoMes.some((p) => p.configuracaoId === configuracaoId)
    ? configuracaoId
    : (periodosDoMes[0]?.configuracaoId ?? "");
  const periodoEmFoco = periodosDoMes.find((p) => p.configuracaoId === idHorario);
  // Legado almoco/noite (regras manuais e descontos por data em JSON): só TURNO_1/TURNO_2; "" nos demais horários.
  const horario: HorarioBase | "" = horarioLegadoDoCodigo(periodoEmFoco?.codigo);
  const formularioDesconto = useRef({ pacote, selecionada, horario });
  useLayoutEffect(() => {
    formularioDesconto.current = { pacote, selecionada, horario };
  }, [pacote, selecionada, horario]);

  async function carregarGestaoUnidades(vigente: () => boolean) {
    try {
      const r = await adminFetch("/api/admin/disponibilidade/unidades", { cache: "no-store" });
      const json = await r.json().catch(() => null);
      if (vigente()) setGestaoUnidades(r.ok && Array.isArray(json?.unidades) ? json.unidades : []);
    } catch {
      if (vigente()) setGestaoUnidades([]);
    }
  }

  async function decidirUnidade(acao: "habilitar" | "revogar", unidade: UnidadeAgendaGestao) {
    setMensagemUnidade("");
    if (motivoUnidade.trim().length < 5) {
      setMensagemUnidade("Informe o motivo (pelo menos 5 caracteres).");
      return;
    }
    setSalvando(true);
    try {
      const r = await adminFetch("/api/admin/disponibilidade/unidades", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acao, unidadeId: unidade.id, motivo: motivoUnidade.trim() }),
      });
      const json = await r.json().catch(() => null);
      if (!r.ok) {
        setMensagemUnidade(json?.erro || "Não foi possível salvar.");
        return;
      }
      setMotivoUnidade("");
      setMensagemUnidade(acao === "habilitar"
        ? `${unidade.nome} habilitada para a agenda.`
        : `${unidade.nome} revogada. ${json?.data?.reservasFuturasPreservadas ?? 0} reserva(s) futura(s) mantida(s); novas contratações e remarcações nela ficam bloqueadas.`);
      await carregar();
    } catch {
      setMensagemUnidade("Não foi possível salvar.");
    } finally {
      setSalvando(false);
    }
  }

  async function buscarDadosMes(anoAlvo: number, mesAlvo: number, unidadeAlvo: string) {
    const inicio = iso(anoAlvo, mesAlvo, 1);
    const ultimoDia = new Date(Date.UTC(anoAlvo, mesAlvo + 1, 0)).getUTCDate();
    const fim = iso(anoAlvo, mesAlvo, ultimoDia);
    const parametros = new URLSearchParams({ inicio, fim, preReservas: "1" });
    if (unidadeAlvo) parametros.set("unidadeId", unidadeAlvo);

    // Agenda da empresa comprovada pela sessão (não a API pública, que não conhece o tenant).
    const adminResponse = await adminFetch(`/api/admin/disponibilidade?${parametros}`, { cache: "no-store" });
    if (!adminResponse.ok) {
      throw new Error("Falha ao carregar disponibilidade.");
    }

    const admin = (await adminResponse.json()) as AdminPayload;
    const dias: DisponibilidadeDataPublica[] = admin.dias ?? [];

    return {
      preReservas: { unidade: unidadeAlvo, ocupacoes: admin.preReservas ?? [] },
      unidades: admin.unidades ?? [],
      regime: admin.regime && typeof admin.regime.principalNome === "string" ? admin.regime : null,
      agendaPorEscopo: admin.agendaPorEscopo === true,
      podeResolverLegado: admin.podeResolverLegado === true,
      configuracaoComercial: admin.configuracaoComercial !== false,
      regrasPacotes: admin.regrasPacotes ?? null,
      pacotes: admin.regrasPacotes ? (admin.pacotes ?? []) : null,
      extrasDona: admin.regrasPacotes ? { pacotes: [], regras: {} } : { pacotes: admin.pacotesExtras ?? [], regras: admin.regrasExtras ?? {} },
      telaDoCliente: admin.telaDoCliente ?? null,
      config: {
        agenda: [],
        pacoteOverrides: admin.pacoteOverrides ?? [],
        descontos: admin.descontos ?? [],
        // Regras de desconto por dia da empresa (as que a cotação cobra). Presente = sem 15% fixo nem desconto por data.
        ...(admin.descontosEmpresa ? { descontosEmpresa: admin.descontosEmpresa } : {}),
        ...campoPromocoes(admin.promocoes),
      } satisfies DisponibilidadeConfig,
      bloqueios: admin.bloqueios ?? [],
      operacionalPorData: Object.fromEntries(
        dias.map((item) => [item.data, item]),
      ) as Record<string, DisponibilidadeDataPublica>,
    };
  }

  function sincronizarDescontoFormulario(
    configAlvo: DisponibilidadeConfig,
    pacoteAlvo: PacoteId,
    dataAlvo: string,
    horarioAlvo: HorarioBase | "",
  ) {
    if (!dataAlvo) {
      setDescontoPercentual("");
      setDescontoTitulo("");
      return;
    }

    const manual = descontoPersonalizadoDaData(
      configAlvo,
      pacoteAlvo,
      dataAlvo,
      horarioAlvo,
    );
    setDescontoPercentual(manual ? String(manual.percentual) : "");
    setDescontoTitulo(manual?.titulo || "");
  }

  // Empresa que não é a dona da agenda pública vê só os pacotes que criou; se o escolhido não existe nela, vai para o primeiro.
  function aplicarPacotesEmpresa(lista: Array<{ id: string; nome: string }> | null) {
    setPacotesEmpresa(lista);
    if (lista && lista.length > 0) {
      setPacote((atual) => (lista.some((p) => p.id === atual) ? atual : (lista[0].id as PacoteId)));
    }
  }

  async function carregar(atualizacao = true) {
    const alvo = consultaVigente.current;
    const chave = chaveConsulta(alvo);
    const geracao = ++geracaoConsulta.current;
    const vigente = () => chave === chaveConsulta(consultaVigente.current) && geracao === geracaoConsulta.current;
    if (atualizacao) setCarregando(true);
    try {
      const dados = await buscarDadosMes(alvo.ano, alvo.mes, alvo.unidadeId);
      if (!vigente()) return;
      setConfig(dados.config);
      setPreReservas(dados.preReservas);
      setBloqueios(dados.bloqueios);
      setOperacionalPorData(dados.operacionalPorData);
      setUnidades(dados.unidades);
      setRegime(dados.regime);
      setAgendaPorEscopo(dados.agendaPorEscopo);
      setPodeResolverLegado(dados.podeResolverLegado);
      setConfiguracaoComercial(dados.configuracaoComercial);
      setRegrasPacotes(dados.regrasPacotes);
      aplicarPacotesEmpresa(dados.pacotes);
      setExtrasDona(dados.extrasDona);
      // Na dona, um extra escolhido que deixou de existir (desligado, arquivado) volta para o primeiro dos sete.
      if (!dados.pacotes) {
        const validos = new Set<string>([...PACOTES, ...dados.extrasDona.pacotes].map((p) => p.id));
        setPacote((atual) => (validos.has(atual) || !PACOTES[0] ? atual : (PACOTES[0].id as PacoteId)));
      }
      setTelaDoCliente(dados.telaDoCliente);
      if (atualizacao) {
        setRevisaoSaloes((anterior) => anterior + 1);
        const { pacote, selecionada, horario } = formularioDesconto.current;
        sincronizarDescontoFormulario(dados.config, pacote, selecionada, horario);
      }
      if (dados.agendaPorEscopo) void carregarGestaoUnidades(vigente);
    } catch {
      if (!vigente()) return;
      setConfig(CONFIG_SEM_RESPOSTA);
      setPreReservas(null);
      setBloqueios([]);
      setOperacionalPorData({});
      setMensagem("Não foi possível carregar a disponibilidade agora.");
    } finally {
      if (vigente()) setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar(false);
    return () => {
      geracaoConsulta.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ano, mes, unidadeId]);

  const diasMes = useMemo(() => {
    const primeiro = new Date(Date.UTC(ano, mes, 1)).getUTCDay();
    const total = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
    return { primeiro, total };
  }, [ano, mes]);

  function mudarConsulta(proxima: typeof consulta) {
    // Invalida a carga já no clique, antes de o efeito iniciar a nova consulta.
    geracaoConsulta.current += 1;
    consultaVigente.current = proxima;
    setConsulta(proxima);
    setCarregando(true);
    setSelecionada("");
    setMensagem("");
  }

  function mudarMes(delta: number) {
    const d = new Date(Date.UTC(ano, mes + delta, 1));
    mudarConsulta({ ano: d.getUTCFullYear(), mes: d.getUTCMonth(), unidadeId });
  }

  function periodoOperacional(
    data: string,
    id: string = idHorario,
  ): PeriodoDisponibilidadePublica | undefined {
    return operacionalPorData[data]?.periodos.find(
      (item) => item.configuracaoId === id,
    );
  }

  function horarioPadraoOperacional(data: string) {
    return periodoOperacional(data)?.horarios.find(
      (item) => item.ajusteMinutos === 0,
    );
  }

  function bloqueiosDoTurno(data: string) {
    const turno = periodoOperacional(data);
    if (!turno) return [];

    return bloqueios.filter((bloqueio) => {
      if (bloqueio.data !== data) return false;
      if (bloqueio.diaInteiro) return true;
      if (!bloqueio.horarioInicio || !bloqueio.horarioFim) return true;

      return turno.horarios.some((candidato) =>
        intervalosSobrepoem(
          candidato.inicio,
          candidato.fim,
          bloqueio.horarioInicio!,
          bloqueio.horarioFim!,
        ),
      );
    });
  }

  async function enviar(payload: unknown): Promise<boolean> {
    if (!selecionada) return false;
    setSalvando(true);
    setMensagem("");

    try {
      const r = await adminFetch("/api/admin/disponibilidade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(unidadeId ? { ...(payload as object), unidadeId } : payload),
      });

      if (!r.ok) {
        const json = await r.json().catch(() => null);
        setMensagem(json?.erro || "Não foi possível salvar.");
        return false;
      }

      await carregar();
      setMensagem("Alteração salva.");
      return true;
    } catch {
      setMensagem("Não foi possível salvar.");
      return false;
    } finally {
      setSalvando(false);
    }
  }

  async function criarBloqueioFisico() {
    if (!selecionada) return;

    const motivoLimpo = motivoBloqueio.trim();
    if (!motivoLimpo) {
      setMensagem("Informe o motivo do bloqueio físico.");
      return;
    }

    if (escopoBloqueioEfetivo === "personalizado") {
      if (!inicioBloqueio || !fimBloqueio) {
        setMensagem("Informe o horário inicial e final do bloqueio.");
        return;
      }

      if (horaParaMinutos(fimBloqueio) <= horaParaMinutos(inicioBloqueio)) {
        setMensagem("O horário final deve ser posterior ao horário inicial.");
        return;
      }
    }

    // Um horário configurado vai como escopo "horario" + configuracaoId (qualquer código, não só TURNO_1/TURNO_2).
    const porHorario = escopoBloqueioEfetivo !== "dia_inteiro" && escopoBloqueioEfetivo !== "personalizado";
    const salvo = await enviar({
      tipo: "criar_bloqueio",
      data: selecionada,
      escopo: porHorario ? "horario" : escopoBloqueioEfetivo,
      configuracaoId: porHorario ? escopoBloqueioEfetivo : undefined,
      horarioInicio: escopoBloqueioEfetivo === "personalizado" ? inicioBloqueio : undefined,
      horarioFim: escopoBloqueioEfetivo === "personalizado" ? fimBloqueio : undefined,
      motivo: motivoLimpo,
      observacoes: observacoesBloqueio.trim() || undefined,
    });

    if (salvo) {
      setMotivoBloqueio("");
      setObservacoesBloqueio("");
      setBloqueioAberto(false);
    }
  }

  // Empresa ativa que não é a dona da agenda pública: as regras do pacote configuradas por ela (mesma decisão da
  // cotação em /b/<código>); dona: regra legada (null).
  // Dona com pacote extra (P_…): as regras dele, como nas demais empresas; os sete V1 seguem a regra legada (null).
  const extraDaDona = !regrasPacotes && extrasDona.pacotes.some((p) => p.id === pacote);
  const regrasDoPacote = regrasPacotes ? (regrasPacotes[pacote] ?? []) : extraDaDona ? (extrasDona.regras[pacote] ?? []) : null;
  const opcoesPacote = pacotesEmpresa ?? [...PACOTES, ...extrasDona.pacotes];
  // Buffet novo, sem pacote criado: nada comercial para mostrar; o calendário fica só com a ocupação física.
  const semPacotes = opcoesPacote.length === 0;
  const infoComercialSelecionada = selecionada && !semPacotes
    ? statusDataPacote(config, pacote, selecionada, horario, regrasDoPacote, idHorario)
    : null;

  const turnoSelecionado = selecionada
    ? periodoOperacional(selecionada)
    : undefined;

  const horarioPadraoSelecionado = selecionada
    ? horarioPadraoOperacional(selecionada)
    : undefined;

  // Etapa A: o motivo de cada horário indisponível (só o painel; dados pessoais só da própria empresa e unidade).
  const causasDoHorario = useCausasDoDia(selecionada, unidadeId, revisaoSaloes);
  const causasDoPadrao = horarioPadraoSelecionado?.status === "INDISPONIVEL"
    ? causasDoHorario(turnoSelecionado?.configuracaoId, horarioPadraoSelecionado.inicio, horarioPadraoSelecionado.fim)
    : null;

  const bloqueiosSelecionados = selecionada
    ? bloqueiosDoTurno(selecionada)
    : [];

  const descontoSelecionado = selecionada && !semPacotes
    ? descontoEfetivo(config, pacote, selecionada, horario, true, idHorario)
    : null;

  // Selo da legenda: com regras da empresa, o percentual delas (null = este pacote não tem desconto por dia).
  const avisoDia = config.descontosEmpresa ? avisoDescontoDoPacote(config, pacote, true, hojeIso) : null;

  const descontoManualSelecionado = selecionada
    ? descontoPersonalizadoDaData(
        config,
        pacote,
        selecionada,
        horario,
      )
    : null;

  // Horários configurados da data selecionada (ou, sem data, os da agenda carregada).
  const periodosDaData = selecionada && operacionalPorData[selecionada]
    ? operacionalPorData[selecionada].periodos
    : periodosDoMes;
  const escopoBloqueioEfetivo = escopoBloqueio || idHorario || "dia_inteiro";

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <header className={styles.header}>
          <div>
            <h1>Disponibilidade e regras comerciais</h1>
            <span>
              Consulte a ocupação física da agenda e gerencie, separadamente,
              as regras comerciais de cada pacote.
            </span>
          </div>
          {telaDoCliente ? <div className={styles.contentActions}><a className={styles.clientView} href={telaDoCliente}>Ver tela do cliente →</a></div> : null}
        </header>

        <section className={styles.filters}>
          <label>
            <span>Pacote</span>
            <select
              value={semPacotes ? "" : pacote}
              disabled={semPacotes}
              onChange={(e) => {
                const novoPacote = e.target.value as PacoteId;
                setPacote(novoPacote);
                sincronizarDescontoFormulario(config, novoPacote, selecionada, horario);
              }}
            >
              {semPacotes
                ? <option value="">Nenhum pacote criado</option>
                : opcoesPacote.map((p) => <option value={p.id} key={p.id}>{p.nome}</option>)}
            </select>
          </label>

          <label>
            <span>Horário padrão</span>
            <select
              value={idHorario}
              disabled={periodosDaData.length === 0}
              onChange={(e) => {
                const novo = periodosDoMes.find((p) => p.configuracaoId === e.target.value);
                setConfiguracaoId(e.target.value);
                setEscopoBloqueio("");
                sincronizarDescontoFormulario(config, pacote, selecionada, horarioLegadoDoCodigo(novo?.codigo));
              }}
            >
              {periodosDaData.length === 0 && <option value="">Nenhum horário configurado</option>}
              {periodosDaData.map((p) => (
                <option value={p.configuracaoId} key={p.configuracaoId}>{rotuloPeriodo(p)}</option>
              ))}
            </select>
          </label>

          {unidades.length > 1 && (
            <label>
              <span>Unidade</span>
              <select
                value={unidadeId}
                onChange={(e) => mudarConsulta({ ano, mes, unidadeId: e.target.value })}
              >
                <option value="">Todas as unidades da empresa</option>
                {unidades.map((u) => <option value={u.id} key={u.id}>{u.nome}</option>)}
              </select>
            </label>
          )}
        </section>

        {agendaPorEscopo && gestaoUnidades.length > 0 && (
          <section className={styles.blockList}>
            <h3>Unidades na agenda</h3>
            <p className={styles.helpText}>
              Só unidades habilitadas recebem contratações próprias. Revogar mantém as reservas já feitas e bloqueia novas
              contratações e remarcações na unidade. Somente o representante autorizado pode alterar.
            </p>
            <label className={styles.blockField}>
              <span>Motivo</span>
              <input value={motivoUnidade} maxLength={1000} onChange={(e) => setMotivoUnidade(e.target.value)} />
            </label>
            {gestaoUnidades.map((unidade) => (
              <div className={styles.blockItem} key={unidade.id}>
                <div>
                  <strong>{unidade.nome}</strong>
                  <span>{unidade.habilitada ? "Habilitada" : "Não habilitada"}</span>
                  {unidade.reservasFuturas > 0 && <small>{unidade.reservasFuturas} reserva(s) futura(s)</small>}
                </div>
                <button type="button" disabled={salvando} onClick={() => decidirUnidade(unidade.habilitada ? "revogar" : "habilitar", unidade)}>
                  {unidade.habilitada ? "Revogar" : "Habilitar"}
                </button>
              </div>
            ))}
            {mensagemUnidade && <small>{mensagemUnidade}</small>}
          </section>
        )}

        {semPacotes && (
          <p className={styles.helpText}>
            Nenhum pacote criado ainda. Cadastre seus pacotes em{" "}
            <a href="/admin/configuracoes/pacotes">Configurações → Pacotes</a> para ver e ajustar a disponibilidade de cada um.
            O calendário abaixo mostra só a ocupação física da agenda.
          </p>
        )}

        {!telaDoCliente && !carregando && (
            <p className={styles.helpText}>
              A tela do cliente desta empresa ainda não está disponível. Ela abre quando o orçamento online estiver ativo
              para a empresa.
            </p>
          )}

        <section className={styles.layout}>
          <div className={styles.calendarPanel}>
            <div className={styles.toolbar}>
              <button type="button" onClick={() => mudarMes(-1)}>←</button>
              <strong>{MESES[mes]} de {ano}</strong>
              <div className={styles.toolbarActions}>
                <button type="button" onClick={() => carregar()} disabled={carregando}>
                  {carregando ? "…" : "↻"}
                </button>
                <button type="button" onClick={() => mudarMes(1)}>→</button>
              </div>
            </div>

            <div className={styles.legend}>
              <span><i className={`${styles.ponto} ${styles.pontoDisponivel}`} />Disponível</span>
              <span><i className={`${styles.ponto} ${styles.pontoConsulta}`} />Consulta</span>
              <span><i className={`${styles.ponto} ${styles.pontoExcecao}`} />Exceção</span>
              <span><i className={`${styles.ponto} ${styles.pontoIndisponivel}`} />Indisponível</span>
              {!semPacotes && (config.descontosEmpresa
                ? avisoDia && <span className={styles.orange}>{avisoDia.selo.startsWith("-") ? `${avisoDia.selo} por dia da semana` : "Desconto por dia da semana"}</span>
                : pacoteTemDescontoDiaUtil(pacote) && <span className={styles.orange}>-15% Dia útil</span>)}
            </div>

            <div className={styles.week}>
              {DIAS.map((d) => <span key={d}>{d}</span>)}
            </div>

            <div className={styles.grid}>
              {Array.from({ length: diasMes.primeiro }).map((_, i) => (
                <span key={`e-${i}`} />
              ))}
              {Array.from({ length: diasMes.total }).map((_, i) => {
                const data = iso(ano, mes, i + 1);
                const passado = data < hojeIso;
                const padrao = horarioPadraoOperacional(data);
                // Sem dados = dia não carregado; horário que não acontece neste dia aparece como indisponível.
                const semDados = !operacionalPorData[data] || !idHorario;
                const comercial = semPacotes
                  ? { status: "disponivel" as const, origem: "agenda" as const }
                  : statusDataPacote(config, pacote, data, horario, regrasDoPacote, idHorario);
                const info = !padrao
                  ? {
                      status: "indisponivel" as const,
                      origem: "agenda" as const,
                      motivo: "Este horário não acontece neste dia.",
                    }
                  : padrao.status === "INDISPONIVEL"
                    ? {
                        status: "indisponivel" as const,
                        origem: "agenda" as const,
                        motivo: "O horário padrão está fisicamente indisponível.",
                      }
                    : comercial;

                const desconto =
                  !semDados && !semPacotes && info.status !== "indisponivel"
                    ? descontoEfetivo(config, pacote, data, horario, true, idHorario)
                    : {
                        ativo: false,
                        percentual: 0,
                        origem: "nenhum" as const,
                        titulo: "",
                      };

                const cls = semDados
                  ? styles.loadingDay
                  : passado
                  ? styles.pastDay
                  : info.status === "disponivel"
                    ? styles.available
                    : info.status === "consulta"
                      ? styles.consult
                      : info.status === "excecao"
                        ? styles.exception
                        : styles.unavailable;

                return (
                  <button
                    type="button"
                    key={data}
                    className={`${styles.day} ${cls} ${
                      selecionada === data ? styles.selected : ""
                    }`}
                    onClick={() => {
                      setSelecionada(data);
                      sincronizarDescontoFormulario(config, pacote, data, horario);
                      setMensagem("");
                      setBloqueioAberto(false);
                    }}
                    disabled={semDados}
                  >
                    <div className={styles.dayTop}>
                      <span>{i + 1}</span>
                      {desconto.ativo && (
                        <em>-{textoPercentual(desconto.percentual * 100)}%</em>
                      )}
                    </div>
                    {semDados
                      ? <small>…</small>
                      : !passado && (
                        <small className={styles.statusDia}>
                          <i className={`${styles.ponto} ${
                            info.status === "disponivel"
                              ? styles.pontoDisponivel
                              : info.status === "consulta"
                                ? styles.pontoConsulta
                                : info.status === "excecao"
                                  ? styles.pontoExcecao
                                  : styles.pontoIndisponivel}`} aria-hidden="true" />
                          <span className={styles.leitor}>{statusLabel(info.status, regrasDoPacote === null)}</span>
                        </small>
                      )}
                  </button>
                );
              })}
            </div>
          </div>

          <aside className={styles.editor}>
            {!selecionada ? (
              <div className={styles.empty}>
                <strong>Selecione uma data</strong>
                <p>Você verá separadamente a agenda física e a regra comercial do pacote.</p>
              </div>
            ) : (
              <>
                <p className={styles.kicker}>Data selecionada</p>
                <h2>{new Date(`${selecionada}T12:00:00`).toLocaleDateString("pt-BR")}</h2>
              </>
            )}
            {/* Fechamento negociado (etapa 3): o MESMO lugar antes e depois de escolher a data (logo abaixo do card ou do
                cabeçalho da data, acima de "Disponibilidade física"). Com a chave desligada, nada aparece. */}
            {fechamentoNegociado && (
              <div className={styles.acaoNegociado}>
                <a className={styles.clientView} href={enderecoNovoNegociado({ unidadeId, data: selecionada, pacote, configuracaoId: idHorario })} data-criar-negociado="">
                  Criar fechamento negociado
                </a>
              </div>
            )}
            {selecionada && (
              <>
                <section className={styles.physicalSection}>
                  <div className={`${styles.physicalStatus} ${
                    horarioPadraoSelecionado?.status === "DISPONIVEL"
                      ? styles.physicalAvailable
                      : styles.physicalUnavailable
                  }`}>
                    <span>Disponibilidade física</span>
                    <strong>
                      {!horarioPadraoSelecionado
                        ? "Não carregada"
                        : horarioPadraoSelecionado.status === "DISPONIVEL"
                          ? "Disponível"
                          : "Indisponível"}
                    </strong>
                    <small>
                      Horário padrão: {horarioPadraoSelecionado
                        ? `${horarioPadraoSelecionado.inicio}–${horarioPadraoSelecionado.fim}`
                        : periodoEmFoco
                          ? `${periodoEmFoco.horarioInicioPadrao}–${periodoEmFoco.horarioFimPadrao} (não acontece neste dia)`
                          : "-"}
                    </small>
                    {causasDoPadrao && causasDoPadrao.length > 0 && <CausasDetalhadas causas={causasDoPadrao} />}
                  </div>

                  {turnoSelecionado && turnoSelecionado.horarios.length > 1 && (
                    <div className={styles.candidatePanel}>
                      <h3>Alternativas deste período</h3>
                      <div className={styles.candidateList}>
                        {turnoSelecionado.horarios.map((candidato) => {
                          const causas = candidato.status === "DISPONIVEL"
                            ? null
                            : causasDoHorario(turnoSelecionado.configuracaoId, candidato.inicio, candidato.fim);
                          return (
                          <div
                            key={`${candidato.inicio}-${candidato.fim}`}
                            className={candidato.status === "DISPONIVEL"
                              ? styles.candidateAvailable
                              : styles.candidateUnavailable}
                          >
                            <span>{candidato.inicio}–{candidato.fim}</span>
                            <b>{candidato.status === "DISPONIVEL"
                              ? "✓ Disponível"
                              : causas && causas.length > 0
                                ? `× Indisponível: ${resumoDasCausas(causas)}`
                                : "× Indisponível"}</b>
                          </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {preReservas?.unidade === unidadeId && <div className={styles.candidateList}>
                    {preReservas.ocupacoes.filter((item) => item.data === selecionada).map((item, indice) => {
                      const rotulo = `Pré-reserva garantida até ${formatarInstanteSP(item.garantiaAte)}`;
                      return <div key={item.fechamentoId ?? indice} className={styles.preReserva}>
                        <span>{item.inicio}–{item.fim}{item.salao && ` · ${item.salao}`}</span>
                        <b>{item.fechamentoId
                          ? <a href={`/admin/fechamentos/${encodeURIComponent(item.fechamentoId)}/revisao`}>{rotulo}</a>
                          : rotulo}</b>
                      </div>;
                    })}
                  </div>}

                  {blocoPropostasDaData(propostasDaData, {
                    painel: styles.candidatePanel, lista: styles.candidateList, linha: styles.preReserva,
                  })}

                  <SaloesDoDia key={revisaoSaloes} data={selecionada} unidadeId={unidadeId} classes={{
                    painel: styles.candidatePanel, lista: styles.candidateList,
                    livre: styles.candidateAvailable, ocupado: styles.candidateUnavailable,
                  }} />

                  {bloqueiosSelecionados.length > 0 && (
                    <div className={styles.blockList}>
                      <h3>Bloqueios físicos que afetam este período</h3>
                      {bloqueiosSelecionados.map((bloqueio) => (
                        <div className={styles.blockItem} key={bloqueio.id}>
                          <div>
                            <strong>
                              {bloqueio.diaInteiro
                                ? "Dia inteiro"
                                : `${horaCurta(bloqueio.horarioInicio)}–${horaCurta(bloqueio.horarioFim)}`}
                            </strong>
                            <span>{bloqueio.motivo}</span>
                            {bloqueio.observacoes && <small>{bloqueio.observacoes}</small>}
                            {agendaPorEscopo && bloqueio.alcance === "GLOBAL" && (
                              <small>Bloqueio anterior à separação da agenda por empresa. Ao liberar, ele passa a pertencer a esta empresa e fica inativo; o registro e o motivo são preservados.</small>
                            )}
                          </div>
                          {agendaPorEscopo && bloqueio.alcance === "GLOBAL" && (
                            <button type="button" disabled={salvando} onClick={async ({ currentTarget: gatilho }) => {
                              const justificativa = await dialogo.perguntar(
                                "Informar motivo",
                                "Motivo da liberação deste horário (mínimo 5 caracteres):",
                                "Liberado pela empresa no painel da agenda.",
                                gatilho,
                              );
                              if (justificativa === null) return;
                              if (justificativa.trim().length < 5) {
                                setMensagem("Informe o motivo da liberação (mínimo 5 caracteres).");
                                return;
                              }
                              if (!await dialogo.confirmar("Liberar horário", "Liberar este horário? O bloqueio antigo passa a pertencer a esta empresa e fica inativo. Reservas de contratos não são afetadas.", undefined, gatilho)) return;
                              void enviar({ tipo: "desativar_bloqueio", bloqueioId: bloqueio.id, motivo: justificativa.trim() });
                            }}>Liberar horário</button>
                          )}
                          {agendaPorEscopo && bloqueio.alcance === "GLOBAL" && podeResolverLegado && (
                            <button type="button" disabled={salvando} onClick={async ({ currentTarget: gatilho }) => {
                              const justificativa = await dialogo.perguntar("Informar justificativa", "Confirme que este bloqueio pertence à empresa e unidade selecionadas. Informe o motivo da atribuição e desativação (mínimo 5 caracteres):", '', gatilho);
                              if (!justificativa) return;
                              if (!await dialogo.confirmar("Atribuir e desativar", "Atribuir este bloqueio antigo à empresa/unidade selecionadas e desativá-lo? A data poderá ficar disponível. O registro e o motivo serão preservados.", undefined, gatilho)) return;
                              void enviar({ tipo: "resolver_bloqueio_legado", bloqueioId: bloqueio.id, motivo: justificativa });
                            }}>Atribuir pela plataforma</button>
                          )}
                          {!(agendaPorEscopo && bloqueio.alcance === "GLOBAL") && (
                            <button
                              type="button"
                              disabled={salvando}
                              onClick={() => enviar({
                                tipo: "desativar_bloqueio",
                                bloqueioId: bloqueio.id,
                              })}
                            >
                              Desativar
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {!bloqueioAberto ? (
                  <button type="button" className={styles.blockOpen} onClick={() => setBloqueioAberto(true)}>
                    ⊘ Bloquear esta data
                  </button>
                ) : (
                <div className={`${styles.actionGroup} ${styles.physicalBlockForm}`}>
                  <h3>Criar bloqueio físico</h3>
                  <p className={styles.helpText}>
                    {agendaPorEscopo
                      ? unidadeId || unidades.length <= 1
                        ? "O bloqueio vale para esta unidade, independentemente do pacote."
                        : "Sem unidade escolhida, o bloqueio vale para todas as unidades da empresa."
                      : "O bloqueio vale para toda a agenda, independentemente do pacote."}
                    O motivo é obrigatório e fica visível apenas para a equipe.
                  </p>

                  <label className={styles.blockField}>
                    <span>Tipo de bloqueio</span>
                    <select
                      value={escopoBloqueioEfetivo}
                      onChange={(e) => setEscopoBloqueio(e.target.value)}
                    >
                      <option value="dia_inteiro">Dia inteiro</option>
                      {periodosDaData.map((p) => (
                        <option value={p.configuracaoId} key={p.configuracaoId}>{rotuloPeriodo(p)}</option>
                      ))}
                      <option value="personalizado">Intervalo personalizado</option>
                    </select>
                  </label>

                  {escopoBloqueioEfetivo === "personalizado" && (
                    <div className={styles.blockTimeGrid}>
                      <label className={styles.blockField}>
                        <span>Início</span>
                        <input
                          type="time"
                          value={inicioBloqueio}
                          onChange={(e) => setInicioBloqueio(e.target.value)}
                        />
                      </label>
                      <label className={styles.blockField}>
                        <span>Fim</span>
                        <input
                          type="time"
                          value={fimBloqueio}
                          onChange={(e) => setFimBloqueio(e.target.value)}
                        />
                      </label>
                    </div>
                  )}

                  <label className={styles.blockField}>
                    <span>Motivo obrigatório</span>
                    <input
                      value={motivoBloqueio}
                      onChange={(e) => setMotivoBloqueio(e.target.value)}
                      maxLength={200}
                      placeholder="Ex.: manutenção, evento interno, casa indisponível"
                    />
                  </label>

                  <label className={styles.blockField}>
                    <span>Observação interna opcional</span>
                    <textarea
                      value={observacoesBloqueio}
                      onChange={(e) => setObservacoesBloqueio(e.target.value)}
                      maxLength={500}
                      rows={3}
                      placeholder="Detalhes úteis para a equipe"
                    />
                  </label>

                  <button
                    className={styles.danger}
                    disabled={salvando || !motivoBloqueio.trim()}
                    onClick={() => void criarBloqueioFisico()}
                  >
                    Criar bloqueio físico
                  </button>
                  <button type="button" className={styles.ghost} disabled={salvando} onClick={() => setBloqueioAberto(false)}>
                    Cancelar
                  </button>
                </div>
                )}

                {descontoSelecionado?.ativo && (
                  <div className={styles.discountAdminNotice}>
                    <strong>
                      {textoPercentual(descontoSelecionado.percentual * 100)}% de
                      desconto nesta data
                    </strong>
                    <span>
                      {descontoSelecionado.titulo}
                      {descontoSelecionado.origem === "promocao"
                        ? " • promoção"
                        : descontoSelecionado.comPromocao
                          ? " • desconto do dia + promoção"
                          : descontoSelecionado.origem === "personalizado"
                            ? " • desconto personalizado"
                            : descontoSelecionado.origem === "empresa"
                              ? " • desconto por dia da semana"
                              : descontoSelecionado.origem === "dia_util"
                                ? " • regra automática de segunda a quinta"
                                : ""}
                    </span>
                  </div>
                )}

                {!semPacotes && (<div className={styles.currentStatus}>
                  <span>Status comercial do pacote</span>
                  <strong>{infoComercialSelecionada ? statusLabel(infoComercialSelecionada.status, regrasDoPacote === null) : "-"}</strong>
                  <small>
                    {infoComercialSelecionada?.origem === "override"
                      ? "Definido manualmente para este pacote"
                      : regrasDoPacote
                        ? "Dias e períodos configurados no pacote"
                        : "Regra padrão do pacote"}
                  </small>
                </div>)}

                {configuracaoComercial && !extraDaDona ? (<>
                {!horario ? (
                  <p className={styles.helpText}>
                    {config.descontosEmpresa
                      ? "Regras comerciais por data existem só para o primeiro e o segundo horário (legado)."
                      : "Regras comerciais e descontos manuais por data existem só para o primeiro e o segundo horário (legado)."}
                    {" "}Para este horário, use os dias e horários configurados no pacote.
                  </p>
                ) : (<>
                <label className={styles.motivo}>
                  <span>Observação interna opcional</span>
                  <input
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                    placeholder="Ex.: liberar para preencher data fraca"
                  />
                </label>

                <div className={styles.actionGroup}>
                  <h3>Disponibilidade comercial do pacote</h3>
                  <p className={styles.helpText}>
                    Estas ações alteram apenas a regra comercial. Elas nunca removem
                    nem ignoram um bloqueio físico da agenda.
                  </p>
                  <button disabled={salvando} onClick={() => enviar({
                    tipo: "pacote", data: selecionada, horario, pacote, status: "liberado", motivo
                  })}>✓ Liberar para este pacote</button>
                  <button disabled={salvando} onClick={() => enviar({
                    tipo: "pacote", data: selecionada, horario, pacote, status: "consulta", motivo
                  })}>? Deixar para consulta</button>
                  <button disabled={salvando} onClick={() => enviar({
                    tipo: "pacote", data: selecionada, horario, pacote, status: "excecao", motivo
                  })}>! Marcar como exceção</button>
                  <button disabled={salvando} onClick={() => enviar({
                    tipo: "pacote", data: selecionada, horario, pacote, status: "bloqueado", motivo
                  })}>× Bloquear para este pacote</button>
                  <button className={styles.ghost} disabled={salvando} onClick={() => enviar({
                    tipo: "pacote", data: selecionada, horario, pacote, status: "padrao"
                  })}>Usar regra padrão</button>
                </div>

                {config.descontosEmpresa ? (
                <div className={styles.actionGroup}>
                  <h3>Desconto desta data</h3>
                  <p className={styles.helpText}>
                    O desconto por dia da semana é configurado em Configurações › Descontos e formas de pagamento e vale
                    para o calendário do cliente e para o valor cobrado. Desconto especial por data não é usado.
                  </p>
                </div>
                ) : (
                <div className={styles.actionGroup}>
                  <h3>Desconto especial desta data</h3>

                  <label className={styles.discountField}>
                    <span>Percentual de desconto</span>
                    <div>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="1"
                        value={descontoPercentual}
                        onChange={(e) => setDescontoPercentual(e.target.value)}
                        placeholder="Ex.: 10"
                      />
                      <b>%</b>
                    </div>
                  </label>

                  <label className={styles.motivo}>
                    <span>Título opcional para o cliente</span>
                    <input
                      value={descontoTitulo}
                      onChange={(e) => setDescontoTitulo(e.target.value)}
                      placeholder="Ex.: Sexta especial"
                    />
                  </label>

                  <button
                    disabled={
                      salvando ||
                      descontoPercentual === "" ||
                      Number(descontoPercentual) < 0 ||
                      Number(descontoPercentual) > 100
                    }
                    onClick={() =>
                      enviar({
                        tipo: "desconto",
                        data: selecionada,
                        horario,
                        pacote,
                        percentual: Number(descontoPercentual),
                        titulo: descontoTitulo,
                      })
                    }
                  >
                    % Salvar desconto personalizado
                  </button>

                  {descontoManualSelecionado && (
                    <button
                      className={styles.ghost}
                      disabled={salvando}
                      onClick={() =>
                        enviar({
                          tipo: "remover_desconto",
                          data: selecionada,
                          horario,
                          pacote,
                        })
                      }
                    >
                      Remover desconto personalizado
                    </button>
                  )}

                  <p className={styles.helpText}>
                    O desconto manual substitui o desconto automático de 15%
                    naquela combinação de pacote, data e horário. Ao remover,
                    a regra automática volta a valer.
                  </p>
                </div>
                )}
                </>)}

                </>) : extraDaDona ? (
                  <p className={styles.helpText}>
                    Este pacote segue os dias e horários configurados em Configurações › Pacotes. Liberação manual e
                    desconto especial por data valem só para os pacotes padrão. Os bloqueios físicos continuam funcionando.
                  </p>
                ) : (
                  <p className={styles.helpText}>
                    Regras comerciais e descontos por data desta agenda valem para a agenda pública da instalação
                    e não estão disponíveis para esta empresa. Os bloqueios físicos continuam funcionando.
                  </p>
                )}
                {mensagem && <p className={styles.message}>{mensagem}</p>}
              </>
            )}
          </aside>
        </section>
      </div>
    </main>
  );
}
