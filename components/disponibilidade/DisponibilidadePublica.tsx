"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { MarcaPublicaCabecalho, useMarcaPublica, usePaginaEmbutida, useTrocaDeTela } from "@/components/fechamento/MarcaPublica";
import { navegacaoPublica } from "@/lib/pagina-embutida/navegacao";
import PacotesPdf from "@/components/fechamento/PacotesPdf";
import { apiPublica, paginaPublica } from "@/lib/fechamentos/rota-publica";
import FundoFesta from "@/components/site/FundoFesta";
import { PausaGlobal } from "@/components/site/PausaGlobal";
import { fonteTexto, fonteTitulo } from "@/components/site/fonte";
import { horarioLegadoDoCodigo } from "@/components/fechamento/periodos";
import { ATALHOS_CONVIDADOS, erroConvidadosEmpresa, erroConvidadosFechamento } from "@/lib/fechamentos/convidados";
import { CONTATO_KIDMAIS } from "@/components/fechamento/data";
import { legendaMinimo, minimoDoDia, convidadosDaUrl, datasProximas, doMes, estadoDoDia, exemploDeAtendimento, resumoSemanal, fimDoMesSeguinte, linkContatoBuffet, textoCapacidade, whatsappComMensagem, type EstadoDia } from "./convidados-tela";
import type {
  DisponibilidadeDataPublica,
  HorarioCandidatoPublico,
  PeriodoDisponibilidadePublica,
} from "@/lib/disponibilidade/services/models";
import type { DescontosEmpresaPublicos } from "@/lib/comercial/descontos-dia";
import { avisoDescontoAgenda, descontoDoDia, promocoesNaLegenda } from "./desconto-tela";
import { agendarConsulta, esperaDaConsulta, mensagemDoServidor, mudaDeMes, type ChaveConsulta } from "./consulta-adiada";
import { promocoesPublicasDoJson, type PromocoesPublicas } from "@/lib/comercial/promocoes-pacote";
import styles from "./DisponibilidadePublica.module.css";
import UmamiPublico from "@/components/analytics/UmamiPublico";
import { registrarEventoPublico, EMPRESA_GLOBAL } from "@/lib/analytics/umami-publico";

const MESES = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
];

const DIAS = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"];

function iso(ano: number, mesZero: number, dia: number) {
  return `${ano}-${String(mesZero + 1).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

function hojeIso() {
  const hoje = new Date();
  return iso(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
}

function formatarData(dataIso: string) {
  const [ano, mes, dia] = dataIso.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(ano, mes - 1, dia)));
}



async function buscarDisponibilidadeMes(ano: number, mes: number, empresa: string | null, convidados: number, signal?: AbortSignal) {
  const inicio = iso(ano, mes, 1);
  // P3-R2 (Astra): até o fim do mês SEGUINTE (no máximo 62 dias, o limite da API), só para as datas próximas sugeridas
  // quando o dia escolhido não tem encaixe; o calendário continua mostrando só o mês visível.
  const { ano: anoFim, mes: mesFim, dia: diaFim } = fimDoMesSeguinte(ano, mes);
  const fim = iso(anoFim, mesFim, diaFim);
  // S-C: com os convidados, o servidor só conta salão que comporta e diz o motivo (só contagens, nunca salões).
  const resposta = await fetch(apiPublica(`/api/disponibilidade?inicio=${inicio}&fim=${fim}&convidados=${convidados}`, empresa), {
    cache: "no-store",
    signal,
  });

  const json = await resposta.json().catch(() => null);
  // Agenda pública sem contexto configurado no servidor (062): mensagem do servidor, sem horário de ninguém.
  // Agenda ocupada (503 do limite de consultas, 08/12/2026): a mensagem do servidor pede para tentar de novo.
  if (!resposta.ok) throw new AgendaPublicaIndisponivel(mensagemDoServidor(json?.codigo, json?.erro));
  const descontos = json?.comercial?.descontosEmpresa;
  return {
    dias: (Array.isArray(json.data) ? json.data : []) as DisponibilidadeDataPublica[],
    // Desconto por dia da semana (23/11): as mesmas regras que a cotação cobra; sem o campo, nenhum selo.
    descontos: descontos && typeof descontos === "object" && !Array.isArray(descontos) ? (descontos as DescontosEmpresaPublicos) : null,
    // Promoções de pacote (154): somadas ao desconto do dia; sem o campo, nenhuma.
    promocoes: promocoesPublicasDoJson(json?.comercial?.promocoes),
  };
}

class AgendaPublicaIndisponivel extends Error {
  readonly mensagem: string | null;
  constructor(mensagem: string | null) {
    super("Falha ao consultar disponibilidade");
    this.mensagem = mensagem;
  }
}

export default function DisponibilidadePublica({ empresa = null, base }: { empresa?: string | null; base?: string | null } = {}) {
  const marca = useMarcaPublica();
  const embutida = usePaginaEmbutida();
  const router = useRouter();
  const [indo, iniciarTroca] = useTrocaDeTela();
  const navegar = useMemo(() => navegacaoPublica(embutida, router), [embutida, router]);
  const agora = new Date();
  const [mes, setMes] = useState(agora.getMonth());
  const [ano, setAno] = useState(agora.getFullYear());
  const [porData, setPorData] = useState<Record<string, DisponibilidadeDataPublica>>({});
  const [descontos, setDescontos] = useState<DescontosEmpresaPublicos | null>(null);
  const [promocoes, setPromocoes] = useState<PromocoesPublicas | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [dataSelecionada, setDataSelecionada] = useState("");
  const [periodoCodigo, setPeriodoCodigo] = useState("");
  const [horarioSelecionado, setHorarioSelecionado] = useState<HorarioCandidatoPublico | null>(null);
  // S-C: convidados primeiro — o calendário só aparece depois do número (vale também para um salão: filtra os pacotes).
  const [convidados, setConvidados] = useState<number | null>(null);
  const [convidadosTexto, setConvidadosTexto] = useState("");
  const [erroConvidados, setErroConvidados] = useState("");
  const ultimaConsulta = useRef<ChaveConsulta | null>(null);
  // Código público do buffet para o Umami; no endereço global, o rótulo EMPRESA_GLOBAL.
  const empresaEvento = empresa ?? base ?? (marca.kidmais ? EMPRESA_GLOBAL : null);
  const whats = marca.kidmais ? CONTATO_KIDMAIS.whatsappUrl : marca.contato?.whatsapp?.url;
  const contatoBuffet = whats
    ? whatsappComMensagem(whats, dataSelecionada && convidados ? `Olá! Gostaria de consultar a data ${formatarData(dataSelecionada)} para ${convidados} convidados.` : undefined)
    : linkContatoBuffet(marca.contato);
  useEffect(() => {
    const n = convidadosDaUrl(new URLSearchParams(window.location.search).get("convidados"));
    if (n) void Promise.resolve().then(() => { setConvidados(n); setConvidadosTexto(String(n)); });
  }, []);

  const diasMes = useMemo(() => {
    const primeiro = new Date(Date.UTC(ano, mes, 1)).getUTCDay();
    const total = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
    return { primeiro, total };
  }, [ano, mes]);

  useEffect(() => {
    if (!convidados) return;
    // Troca de mês (setas, "voltar ao mês atual", datas próximas) espera 300 ms: cliques seguidos viram uma consulta só.
    // A primeira carga sai na hora. A troca seguinte (ou sair da tela) cancela o pedido anterior.
    const atual: ChaveConsulta = { ano, mes, empresa, convidados };
    const esperaMs = esperaDaConsulta(ultimaConsulta.current, atual);
    ultimaConsulta.current = atual;
    return agendarConsulta((signal) => buscarDisponibilidadeMes(ano, mes, empresa, convidados, signal), {
      esperaMs,
      aoResultado: ({ dias, descontos: regras, promocoes: promos }) => {
        setPorData(Object.fromEntries(dias.map((item) => [item.data, item])));
        setDescontos(regras);
        setPromocoes(promos);
        setErro("");
      },
      aoErro: (falha) => {
        setPorData({});
        setErro((falha instanceof AgendaPublicaIndisponivel && falha.mensagem) || "Não foi possível consultar a disponibilidade agora. Tente novamente.");
      },
      aoFim: () => setCarregando(false),
    });
  }, [ano, mes, empresa, convidados]);

  function confirmarConvidados(quantidade: number) {
    const mensagem = marca.kidmais ? erroConvidadosFechamento(quantidade) : erroConvidadosEmpresa(quantidade);
    if (mensagem) {
      setErroConvidados(mensagem);
      return;
    }
    setErroConvidados("");
    setConvidadosTexto(String(quantidade));
    if (quantidade === convidados) return;
    setCarregando(true);
    setErro("");
    setPeriodoCodigo("");
    setHorarioSelecionado(null);
    setConvidados(quantidade);
  }

  function alterarConvidados() {
    setConvidadosTexto(convidados ? String(convidados) : "");
    setConvidados(null);
    setPorData({});
    setDataSelecionada("");
    setPeriodoCodigo("");
    setHorarioSelecionado(null);
  }

  function mudarMes(delta: number) {
    setCarregando(true);
    setErro("");
    const proximo = new Date(Date.UTC(ano, mes + delta, 1));
    setAno(proximo.getUTCFullYear());
    setMes(proximo.getUTCMonth());
    setDataSelecionada("");
    setPeriodoCodigo("");
    setHorarioSelecionado(null);
  }

  function selecionarData(data: string) {
    if (data < hojeIso()) return;
    setDataSelecionada(data);
    setPeriodoCodigo("");
    setHorarioSelecionado(null);
  }

  const dataInfo = dataSelecionada ? porData[dataSelecionada] : undefined;
  const periodoSelecionado = dataInfo?.periodos.find((item) => item.codigo === periodoCodigo);
  // S-C: dia sem encaixe — datas próximas já carregadas e o contato do buffet.
  const semEncaixe = Boolean(dataInfo && !dataInfo.periodos.some((p) => p.status === "DISPONIVEL"));
  const bloqueados = dataInfo?.periodos.filter(p => p.motivoComercial) ?? [];
  const parcial = !semEncaixe && bloqueados.length > 0;
  const nomesBloqueados = bloqueados.map(p => p.nome).join(", ");
  const proximas = dataSelecionada ? datasProximas(porData, dataSelecionada, bloqueados.length ? dataSelecionada : hojeIso(), 3, parcial ? bloqueados.map(p => p.codigo) : undefined) : [];
  const exemplo = (!parcial && resumoSemanal(Object.values(porData).filter(d => d.data >= hojeIso()), convidados)) || exemploDeAtendimento(porData[proximas[0]], convidados, parcial ? bloqueados.map(p => p.codigo) : undefined);
  const minimoPublicado = Math.min(...Object.values(porData).map(d => d.minimoFaturavel ?? Infinity));
  const minimoSelecionado = minimoDoDia(dataInfo);
  const legendaCobranca = legendaMinimo(doMes(porData, ano, mes).filter(d => d.data >= hojeIso()), convidados);
  const alternativasSemMinimo = minimoSelecionado ? datasProximas(porData, dataSelecionada, hojeIso(), 3, undefined, true) : [];
  const algumSemSalao = doMes(porData, ano, mes).some((d) => estadoDoDia(d) === "SEM_SALAO");
  const avisoDesconto = avisoDescontoAgenda(descontos, hojeIso(), promocoes);
  const descontoSelecionado = dataSelecionada ? descontoDoDia(descontos, dataInfo, promocoes) : null;
  const descontosDoMes = doMes(porData, ano, mes).filter((d) => d.data >= hojeIso()).map((d) => descontoDoDia(descontos, d, promocoes)).filter((d) => d !== null);
  const seloLegenda = (descontosDoMes.find((d) => !d.ate) ?? descontosDoMes[0])?.selo ?? null;
  const promocoesDoMes = promocoesNaLegenda(descontosDoMes);
  const classeDoDia: Record<EstadoDia, string> = {
    MINIMO: styles.dayMinimum,
    NEUTRO: styles.dayNeutral,
    DISPONIVEL: styles.dayAvailable,
    PARCIAL: styles.dayPartial,
    INDISPONIVEL: styles.dayUnavailable,
    SEM_PACOTE: styles.dayNoPackage,
    SEM_SALAO: styles.dayNoRoom,
  };

  function selecionarPeriodo(periodo: PeriodoDisponibilidadePublica) {
    if (periodo.status !== "DISPONIVEL") return;
    setPeriodoCodigo(periodo.codigo);
    setHorarioSelecionado(null);
  }

  async function continuar() {
    if (!dataSelecionada || !periodoSelecionado || !horarioSelecionado) return;
    if (!iniciarTroca()) return;

    const params = new URLSearchParams({
      origem: "DISPONIBILIDADE",
      ...(convidados ? { convidados: String(convidados) } : {}),
      data: dataSelecionada,
      codigoPeriodo: periodoSelecionado.codigo,
      configuracaoId: periodoSelecionado.configuracaoId,
      inicio: horarioSelecionado.inicio,
      fim: horarioSelecionado.fim,
      ajuste: String(horarioSelecionado.ajusteMinutos),
    });
    // Legado almoco/noite só existe para TURNO_1/TURNO_2; os demais horários seguem só pelo configuracaoId.
    const legado = horarioLegadoDoCodigo(periodoSelecionado.codigo);
    if (legado) params.set("periodo", legado);

    // S-D: com a etapa publicada (flag, agenda por salão, 2 ou mais salões prontos), o cliente conhece os salões antes
    // do pacote; sem ela (404 igual) ou em falha, segue direto para o fechamento, como depois da S-C.
    if (empresa && convidados) {
      const consulta = new URLSearchParams({ data: dataSelecionada, configuracaoId: periodoSelecionado.configuracaoId,
        inicio: horarioSelecionado.inicio, fim: horarioSelecionado.fim, convidados: String(convidados) });
      const temSaloes = await fetch(apiPublica(`/api/publico/saloes?${consulta}`, empresa), { cache: "no-store" })
        .then((r) => r.ok).catch(() => false);
      if (temSaloes) {
        registrarEventoPublico("data-escolhida", { empresa: empresaEvento, seguinte: "saloes" });
        navegar.push(`${paginaPublica("/saloes", empresa, base, embutida)}?${params.toString()}`);
        return;
      }
    }
    registrarEventoPublico("data-escolhida", { empresa: empresaEvento, seguinte: "orcamento" });
    navegar.push(`${paginaPublica("/orcamento", empresa, base, embutida)}?${params.toString()}`);
  }

  return (
    <main className={`${styles.page} ${fonteTexto.variable} ${fonteTitulo.variable}`} data-site-venda>
      <UmamiPublico rota="/disponibilidade" empresa={empresaEvento} />
      <FundoFesta />

      <div className={styles.shell}>
        <header className={styles.header}>
          <MarcaPublicaCabecalho subtitle="Consulte sua data" />
          <PausaGlobal classe={styles.pause} />
        </header>

        <section className={styles.hero}>
          <p className={styles.eyebrow}>Planeje sua comemoração</p>
          <h1>Escolha a melhor data e horário para sua festa.</h1>
          <p>
            Consulte a agenda {marca.da} em tempo real. Primeiro diga quantos convidados,
            depois escolha a data, o período e o horário exato de início.
          </p>
        </section>

        <section className={styles.guestCard} aria-labelledby="convidados-titulo">
          {convidados ? (
            <div className={styles.guestSummary}>
              <span>Convidados</span>
              <strong>{convidados} convidados pagantes</strong>
              <button type="button" onClick={alterarConvidados}>Alterar</button>
            </div>
          ) : (
            <form
              className={styles.guestForm}
              onSubmit={(evento) => { evento.preventDefault(); confirmarConvidados(Number(convidadosTexto)); }}
            >
              <div className={styles.stepHeading}>
                <span>1</span>
                <div>
                  <strong id="convidados-titulo">Quantos convidados pagantes?</strong>
                  <small>Crianças e adultos. Mostramos só as datas e os pacotes que comportam a sua festa.</small>
                </div>
              </div>
              <div className={styles.guestShortcuts}>
                {ATALHOS_CONVIDADOS.map((qtd) => (
                  <button type="button" key={qtd} onClick={() => confirmarConvidados(qtd)}>{qtd}</button>
                ))}
              </div>
              <div className={styles.guestInputRow}>
                <input
                  type="number"
                  min={1}
                  max={150}
                  inputMode="numeric"
                  placeholder="Ou digite, ex.: 75"
                  aria-label="Quantidade de convidados pagantes"
                  value={convidadosTexto}
                  onChange={(e) => { setConvidadosTexto(e.target.value); setErroConvidados(""); }}
                  aria-invalid={Boolean(erroConvidados)}
                />
                <button type="submit" className={styles.continueButton}>Ver datas →</button>
              </div>
              {erroConvidados ? (
                <div className={styles.errorBox} role="alert">
                  {erroConvidados}
                  {contatoBuffet ? <> <a href={contatoBuffet} target="_blank" rel="noreferrer">Falar com o buffet</a></> : null}
                </div>
              ) : null}
            </form>
          )}
        </section>

        {/* Pacotes e preços desde a abertura: antes dos convidados fica sob este cartão; depois, ao lado da agenda. */}
        {!convidados && !empresa ? <div className={styles.pacotesAntes}><PacotesPdf /></div> : null}

        {convidados ? (
        <section className={styles.card}>
          <div className={styles.calendarColumn}>
            <div className={styles.calendarToolbar}>
              <button type="button" onClick={() => mudarMes(-1)} aria-label="Mês anterior">←</button>
              <strong>{MESES[mes]} de {ano}</strong>
              <div className={styles.toolbarActions}>
                <button type="button" onClick={() => {
                  const hoje = new Date();
                  // Já no mês atual não há consulta nova: ligar o "carregando" aqui prendia a tela.
                  if (mudaDeMes({ ano, mes }, { ano: hoje.getFullYear(), mes: hoje.getMonth() })) {
                    setCarregando(true);
                    setErro("");
                  }
                  setAno(hoje.getFullYear());
                  setMes(hoje.getMonth());
                  setDataSelecionada("");
                  setPeriodoCodigo("");
                  setHorarioSelecionado(null);
                }} aria-label="Voltar ao mês atual">↻</button>
                <button type="button" onClick={() => mudarMes(1)} aria-label="Próximo mês">→</button>
              </div>
            </div>

            {Number.isFinite(minimoPublicado) && convidados < minimoPublicado && <p role="status">Nossos pacotes começam em {minimoPublicado} convidados. Com {convidados} presentes, vale o mínimo faturado do pacote escolhido.</p>}
            {avisoDesconto ? (
              <div className={styles.discountBanner} role="note">
                <span className={styles.discountIcon} aria-hidden="true">%</span>
                <div>
                  <strong>{avisoDesconto}</strong>
                  <small>As datas com o selo de desconto têm desconto no valor do pacote. Adicionais são calculados à parte.</small>
                </div>
              </div>
            ) : null}
            <div className={styles.legend}>
              <span><i className={styles.legendAvailable} /> Disponível</span>
              {seloLegenda ? <span><b aria-hidden="true" className={styles.discountChip}>{seloLegenda}</b> Desconto no pacote</span> : null}
              {promocoesDoMes.length ? <span><b aria-hidden="true" className={styles.promoLegend}>★</b> Com promoção: {promocoesDoMes.join(", ")}</span> : null}
              {legendaCobranca && <span><b aria-hidden="true" className={styles.minimumSymbol}>≥</b> {legendaCobranca}</span>}
              <span><i className={styles.legendPartial} /> Parcial</span>
              <span><i className={styles.legendUnavailable} /> Sem horários</span>
              {doMes(porData, ano, mes).some(d => estadoDoDia(d) === "SEM_PACOTE") && <span>◇ Sem pacote para {convidados} convidados</span>}
              {algumSemSalao ? <span><i className={styles.legendNoRoom} /> Sem salão para {convidados}</span> : null}
            </div>

            {erro ? <div className={styles.errorBox}>{erro}</div> : null}

            <div className={styles.weekHeader}>
              {DIAS.map((dia) => <span key={dia}>{dia}</span>)}
            </div>

            <div className={styles.calendarGrid} aria-busy={carregando}>
              {Array.from({ length: diasMes.primeiro }).map((_, index) => (
                <span className={styles.emptyDay} key={`empty-${index}`} />
              ))}

              {Array.from({ length: diasMes.total }, (_, index) => index + 1).map((dia) => {
                const data = iso(ano, mes, dia);
                const info = porData[data];
                const passado = data < hojeIso();
                const estado = estadoDoDia(info);
                const classeStatus = classeDoDia[estado];
                const desconto = passado ? null : descontoDoDia(descontos, info, promocoes);
                const rotulo = !passado && estado === "MINIMO" ? `${formatarData(data)}, mínimo de ${minimoDoDia(info)} convidados` : undefined;

                return (
                  <button
                    key={data}
                    type="button"
                    aria-label={desconto ? `${rotulo ?? formatarData(data)}, ${desconto.titulo.toLowerCase()}${desconto.promocao ? `, promoção ${desconto.promocao.nome}` : ""}` : rotulo}
                    disabled={passado || carregando || !info}
                    onClick={() => selecionarData(data)}
                    className={`${styles.day} ${classeStatus} ${passado ? styles.dayPast : ""} ${desconto ? styles.dayDiscount : ""} ${dataSelecionada === data ? styles.daySelected : ""}`}
                  >
                    <strong>{dia}</strong>
                    {desconto ? <em className={styles.discountBadge} aria-hidden="true">{desconto.selo}</em> : null}
                    {desconto?.promocao ? <i className={styles.promoStar} aria-hidden="true">★</i> : null}
                    {!passado && info ? (
                      <small aria-label={estado === "PARCIAL" ? "Disponibilidade parcial" : estado === "SEM_PACOTE" ? `Sem pacote para ${convidados} convidados` : estado === "SEM_SALAO" ? `Sem salão para ${convidados}` : undefined}>
                        {estado === "MINIMO" ? "≥" : estado === "SEM_PACOTE" ? "◇" : estado === "SEM_SALAO" ? "↔" : estado === "INDISPONIVEL" ? "×" : estado === "PARCIAL" ? "◐" : "✓"}
                      </small>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.sideColumn}>
          <aside className={styles.selectionPanel}>
            {!dataSelecionada ? (
              <div className={styles.emptySelection}>
                <span>2</span>
                <h2>Escolha uma data</h2>
                <p>Depois você verá os períodos disponíveis para esse dia.</p>
                {avisoDesconto ? (
                  <div className={styles.discountInfo}>
                    <span className={styles.discountChip} aria-hidden="true">%</span>
                    <div>
                      <strong>{avisoDesconto}</strong>
                      <small>O valor final aparece na escolha do pacote.</small>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <>
                <div className={styles.selectedDate}>
                  <span>Data selecionada</span>
                  <strong>{formatarData(dataSelecionada)}</strong>
                </div>

                {descontoSelecionado ? (
                  <div className={styles.discountInfo} role="status">
                    <span className={styles.discountChip} aria-hidden="true">{descontoSelecionado.selo}</span>
                    <div>
                      <span>Desconto nesta data</span>
                      <strong>{descontoSelecionado.titulo}</strong>
                      {descontoSelecionado.origens.length > 1
                        ? <ul className={styles.discountOrigins}>{descontoSelecionado.origens.map((o) => <li key={o}>{o}</li>)}</ul>
                        : null}
                      <small>{descontoSelecionado.origens.length === 1 ? `${descontoSelecionado.origens[0]}. ` : ""}O valor final aparece na escolha do pacote.</small>
                    </div>
                  </div>
                ) : avisoDesconto && !semEncaixe ? (
                  <div className={`${styles.discountInfo} ${styles.discountInfoNeutral}`}>
                    <div>
                      <span>Sem desconto nesta data</span>
                      <small>{avisoDesconto}</small>
                    </div>
                  </div>
                ) : null}

                <section className={styles.selectionStep}>
                  <div className={styles.stepHeading}>
                    <span>3</span>
                    <div>
                      <strong>Escolha o período</strong>
                      <small>Os períodos indisponíveis ficam bloqueados.</small>
                    </div>
                  </div>

                  {minimoSelecionado !== null && <div className={styles.noFit} role="status">
                    <strong>Nesta data, a cobrança começa em {minimoSelecionado} convidados.</strong>
                    {alternativasSemMinimo.length ? <>
                      <span>Datas próximas com período sem cobrança mínima para {convidados} convidados</span>
                      <div className={styles.noFitDates}>{alternativasSemMinimo.map(data =>
                        <button type="button" key={data} onClick={() => { const [a, m] = data.split("-").map(Number); setAno(a); setMes(m - 1); selecionarData(data); }}>{formatarData(data)}</button>
                      )}</div>
                    </> : <span>Nenhuma data próxima no intervalo consultado permite pagar apenas pelos {convidados} convidados.</span>}
                  </div>}
                  <div className={styles.periodGrid}>
                    {(dataInfo?.periodos ?? []).map((periodo) => (
                      <button
                        type="button"
                        key={periodo.codigo}
                        disabled={periodo.status !== "DISPONIVEL"}
                        onClick={() => selecionarPeriodo(periodo)}
                        className={`${styles.periodCard} ${periodoCodigo === periodo.codigo ? styles.periodSelected : ""}`}
                      >
                        <span>{periodo.codigo === "TURNO_1" ? "☀" : "✦"}</span>
                        <div>
                          <strong>{periodo.nome}</strong>
                          {/* 2d: horário livre — o cliente escolhe a hora de início (sem faixa fixa). */}
                          <small>{periodo.codigo === "HORARIO_LIVRE" ? "Você escolhe a hora de início" : `${periodo.horarioInicioPadrao}–${periodo.horarioFimPadrao}`}</small>
                          {periodo.avisoMinimoFaturavel && <small>{periodo.avisoMinimoFaturavel}</small>}
                          <b>{(periodo.motivoComercial && exemplo) ?? periodo.motivoComercial ?? textoCapacidade(periodo.capacidade, convidados) ?? (periodo.status === "DISPONIVEL" ? "Disponível" : "Indisponível")}</b>
                        </div>
                      </button>
                    ))}
                  </div>
                </section>

                {semEncaixe || parcial ? (
                  <div className={styles.noFit} role="status">
                    <strong>
                      {parcial ? `Sem pacote para ${convidados} convidados em ${nomesBloqueados}. ${exemplo ?? "Os demais períodos disponíveis podem ser escolhidos acima."}` : (bloqueados.length ? exemplo : null) ?? bloqueados[0]?.motivoComercial ?? (dataInfo?.motivoDia?.motivo === "CAPACIDADE"
                        ? `Nenhum salão livre comporta ${convidados} convidados nesta data.`
                        : "Esta data não tem horários livres.")}
                    </strong>
                    {proximas.length ? (
                      <>
                        <span>Datas próximas com espaço para {convidados}{parcial ? ` em ${nomesBloqueados}` : ""}:</span>
                        <div className={styles.noFitDates}>
                          {proximas.map((data) => (
                            <button type="button" key={data} onClick={() => { const [a, m] = data.split("-").map(Number); setAno(a); setMes(m - 1); selecionarData(data); }}>{formatarData(data)}</button>
                          ))}
                        </div>
                      </>
                    ) : <span>Não há outras datas com essa disponibilidade até o fim do mês seguinte. Veja outros meses no calendário.</span>}
                    {contatoBuffet ? <a href={contatoBuffet} target="_blank" rel="noreferrer">Falar com o buffet</a> : null}
                  </div>
                ) : null}

                {periodoSelecionado ? (
                  <section className={styles.selectionStep}>
                    <div className={styles.stepHeading}>
                      <span>4</span>
                      <div>
                        <strong>{periodoSelecionado.codigo === "HORARIO_LIVRE" ? "Escolha a hora de início" : "Escolha o horário exato"}</strong>
                        <small>{periodoSelecionado.codigo === "HORARIO_LIVRE" ? "Aparecem só os inícios livres nesse dia." : "O horário padrão aparece no centro das opções."}</small>
                      </div>
                    </div>

                    <div className={styles.timeList}>
                      {periodoSelecionado.horarios
                        .filter((horario) => periodoSelecionado.codigo !== "HORARIO_LIVRE" || horario.status === "DISPONIVEL")
                        .map((horario) => {
                        const indisponivel = horario.status !== "DISPONIVEL";
                        const selecionado = horarioSelecionado?.inicio === horario.inicio && horarioSelecionado?.fim === horario.fim;
                        return (
                          <button
                            type="button"
                            key={`${horario.inicio}-${horario.fim}`}
                            disabled={indisponivel}
                            onClick={() => setHorarioSelecionado(horario)}
                            className={`${styles.timeButton} ${selecionado ? styles.timeSelected : ""}`}
                          >
                            <span>
                              <strong>{horario.inicio}–{horario.fim}</strong>
                              {horario.ajusteMinutos === 0 ? <small>Horário padrão</small> : null}
                            </span>
                            <b>{indisponivel ? (horario.capacidade?.motivo === "CAPACIDADE" ? `Sem salão para ${convidados}` : "Indisponível") : selecionado ? "Selecionado" : "Escolher"}</b>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ) : null}

                {horarioSelecionado && periodoSelecionado ? (
                  <div className={styles.summary}>
                    <span>Seu horário</span>
                    <strong>{horarioSelecionado.inicio} às {horarioSelecionado.fim}</strong>
                    <small>{formatarData(dataSelecionada)}</small>
                  </div>
                ) : null}

                <button
                  type="button"
                  className={styles.continueButton}
                  disabled={!horarioSelecionado || indo}
                  aria-busy={indo || undefined}
                  onClick={() => { void continuar(); }}
                >
                  {indo ? "Abrindo…" : "Continuar para escolher o pacote →"}
                </button>

                <p className={styles.reservationNote}>
                  A escolha deste horário não garante a reserva da data. A confirmação
                  acontece somente durante a contratação, após as etapas previstas {marca.pela}.
                </p>
              </>
            )}
          </aside>
          {!empresa && <PacotesPdf />}
          </div>
        </section>
        ) : null}
      </div>
    </main>
  );
}
