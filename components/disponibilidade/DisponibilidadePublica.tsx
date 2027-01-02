"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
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
import { convidadosDaUrl, datasProximas, diaVendavel, doMes, estadoDoDia, exemploDeAtendimento, fimDoMesSeguinte, linkContatoBuffet, minimoDoDia, resumoSemanal, whatsappComMensagem } from "./convidados-tela";
import { buscaDaAgenda, diaComInicioPublico, escolhaDaUrl, horariosComPreco, juntarFatos, lotesDeHorarios, type InicioDoPacote } from "./pacotes-da-data";
import PacotesDaData, { type OpcoesDaData } from "./PacotesDaData";
import type { DisponibilidadeDataPublica } from "@/lib/disponibilidade/services/models";
import type { FatosPacote } from "@/components/fechamento/pacotes-tela";
import type { DescontosEmpresaPublicos } from "@/lib/comercial/descontos-dia";
import { avisoDescontoAgenda, descontoDoDia, pixAvistaDoJson, promocoesNaLegenda, seloDoCliente, type PixAvista } from "./desconto-tela";
import { promocoesPublicasDoJson, type PromocoesPublicas } from "@/lib/comercial/promocoes-pacote";
import { agendarConsulta, esperaDaConsulta, mensagemDoServidor, mudaDeMes, type ChaveConsulta } from "./consulta-adiada";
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
    // D-AG-2: só os inícios que pertencem a cada horário configurado; o calendário e os pacotes usam a mesma lista.
    dias: ((Array.isArray(json.data) ? json.data : []) as DisponibilidadeDataPublica[]).map(diaComInicioPublico),
    // Desconto por dia da semana (23/11): as mesmas regras que a cotação cobra; sem o campo, nenhum selo.
    descontos: descontos && typeof descontos === "object" && !Array.isArray(descontos) ? (descontos as DescontosEmpresaPublicos) : null,
    // Promoções de pacote (154): somadas ao desconto do dia; sem o campo, nenhuma.
    promocoes: promocoesPublicasDoJson(json?.comercial?.promocoes),
    // Pix à vista (29/12/2026): entra no selo, na faixa e nos cartões; sem o campo, só os descontos do pacote.
    pix: pixAvistaDoJson(json?.comercial?.pixAvista),
  };
}

/**
 * Pacotes da data com o preço em cada horário. No horário livre o fim depende da duração do pacote: a agenda é lida
 * também em cada duração cadastrada, para não oferecer um início em que aquele pacote não cabe.
 */
async function buscarOpcoesDaData(dia: DisponibilidadeDataPublica, empresa: string | null, convidados: number, signal: AbortSignal): Promise<OpcoesDaData> {
  const ler = async (caminho: string) => {
    const r = await fetch(apiPublica(caminho, empresa), { cache: "no-store", signal });
    if (!r.ok) throw new Error("Falha ao consultar os pacotes da data");
    return r.json();
  };
  const fatos = juntarFatos(await Promise.all(lotesDeHorarios(horariosComPreco(dia)).map(async (ids) => {
    const corpo = await ler(`/api/fechamentos/pacotes?convidados=${convidados}&data=${dia.data}&configuracoes=${ids.join(",")}`);
    if (!Array.isArray(corpo?.pacotes)) throw new Error("Resposta de pacotes inválida");
    return corpo.pacotes as (FatosPacote[string] & { codigo: string })[];
  })));
  const porDuracao: OpcoesDaData["porDuracao"] = {};
  if (dia.periodos.some((p) => p.codigo === "HORARIO_LIVRE" && p.status === "DISPONIVEL")) {
    const duracoes = [...new Set(Object.values(fatos).map((f) => f.duracaoMinutos).filter((d): d is number => d !== null))];
    await Promise.all(duracoes.map(async (d) => {
      porDuracao[d] = diaComInicioPublico((await ler(`/api/disponibilidade?data=${dia.data}&convidados=${convidados}&duracao=${d}`)).data);
    }));
  }
  return { fatos, porDuracao };
}

class AgendaPublicaIndisponivel extends Error {
  readonly mensagem: string | null;
  constructor(mensagem: string | null) {
    super("Falha ao consultar disponibilidade");
    this.mensagem = mensagem;
  }
}

export default function DisponibilidadePublica({ empresa = null, base, visita = null }: { empresa?: string | null; base?: string | null; visita?: string | null } = {}) {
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
  const [pix, setPix] = useState<PixAvista | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [dataSelecionada, setDataSelecionada] = useState("");
  // Pacote e início juntos (D-AG-1). É só o pedido: vale enquanto a data ainda o oferece (conferido em PacotesDaData).
  const [escolha, setEscolha] = useState<{ pacote: string; inicio: string; configuracaoId?: string } | null>(null);
  const [opcoes, setOpcoes] = useState<{ chave: string; dados: OpcoesDaData | null } | null>(null);
  const [tentativaOpcoes, setTentativaOpcoes] = useState(0);
  const painel = useRef<HTMLElement>(null);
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
    const volta = n ? escolhaDaUrl(window.location.search, hojeIso()) : null;
    if (n) void Promise.resolve().then(() => {
      setConvidados(n);
      setConvidadosTexto(String(n));
      if (!volta) return;
      const [a, m] = volta.data.split("-").map(Number);
      setAno(a);
      setMes(m - 1);
      setDataSelecionada(volta.data);
      if (volta.pacote) setEscolha({ pacote: volta.pacote, inicio: volta.inicio });
    });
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
      aoResultado: ({ dias, descontos: regras, promocoes: promos, pix: pixDaEmpresa }) => {
        setPorData(Object.fromEntries(dias.map((item) => [item.data, item])));
        setDescontos(regras);
        setPromocoes(promos);
        setPix(pixDaEmpresa);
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
    setConvidados(quantidade);
  }

  function alterarConvidados() {
    setConvidadosTexto(convidados ? String(convidados) : "");
    // A data e o pacote continuam escolhidos: com o número novo, valem se ainda forem oferecidos.
    setConvidados(null);
    setPorData({});
  }

  function mudarMes(delta: number) {
    setCarregando(true);
    setErro("");
    const proximo = new Date(Date.UTC(ano, mes + delta, 1));
    setAno(proximo.getUTCFullYear());
    setMes(proximo.getUTCMonth());
    setDataSelecionada("");
    setEscolha(null);
  }

  function selecionarData(data: string) {
    if (data < hojeIso()) return;
    setDataSelecionada(data);
    // No celular os pacotes ficam abaixo do calendário: leva até eles.
    if (window.matchMedia("(max-width: 860px)").matches) requestAnimationFrame(() =>
      painel.current?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
  }

  function irParaData(data: string) {
    const [a, m] = data.split("-").map(Number);
    if (mudaDeMes({ ano, mes }, { ano: a, mes: m - 1 })) setCarregando(true);
    setAno(a);
    setMes(m - 1);
    selecionarData(data);
    // O botão tocado some com o painel antigo: o foco vai para o painel da data nova.
    requestAnimationFrame(() => painel.current?.focus({ preventScroll: true }));
  }

  const dataInfo = dataSelecionada ? porData[dataSelecionada] : undefined;
  // S-C: dia sem encaixe — datas próximas já carregadas e o contato do buffet.
  const semEncaixe = Boolean(dataInfo && !diaVendavel(dataInfo));
  const bloqueados = dataInfo?.periodos.filter(p => p.motivoComercial) ?? [];
  const proximas = semEncaixe ? datasProximas(porData, dataSelecionada, bloqueados.length ? dataSelecionada : hojeIso(), 3) : [];
  const exemplo = semEncaixe && bloqueados.length
    ? resumoSemanal(Object.values(porData).filter(d => d.data >= hojeIso()), convidados) || exemploDeAtendimento(porData[proximas[0]], convidados) : null;
  const minimoPublicado = Math.min(...Object.values(porData).map(d => d.minimoFaturavel ?? Infinity));
  const minimoSelecionado = minimoDoDia(dataInfo);
  const alternativasSemMinimo = minimoSelecionado ? datasProximas(porData, dataSelecionada, hojeIso(), 3, undefined, true) : [];
  const avisoDesconto = avisoDescontoAgenda(descontos, hojeIso(), promocoes, pix);
  const seloDoDia = (d: DisponibilidadeDataPublica | undefined) => seloDoCliente(descontoDoDia(descontos, d, promocoes), Boolean(d) && diaVendavel(d), pix);
  const descontosDoMes = doMes(porData, ano, mes).filter((d) => d.data >= hojeIso()).map(seloDoDia).filter((d) => d !== null);
  const seloLegenda = (pix ? [...descontosDoMes].sort((a, b) => b.pontos - a.pontos)[0] : descontosDoMes.find((d) => !d.ate) ?? descontosDoMes[0])?.selo ?? null;
  const promocoesDoMes = promocoesNaLegenda(descontosDoMes);

  const chaveOpcoes = dataInfo && convidados && !semEncaixe ? [empresa, dataSelecionada, convidados, horariosComPreco(dataInfo).join(","), tentativaOpcoes].join("|") : null;
  const consultarOpcoes = useEffectEvent((signal: AbortSignal) => buscarOpcoesDaData(dataInfo!, empresa, convidados!, signal));
  useEffect(() => {
    if (!chaveOpcoes) return;
    const controller = new AbortController();
    void consultarOpcoes(controller.signal)
      .then((dados) => { if (!controller.signal.aborted) setOpcoes({ chave: chaveOpcoes, dados }); })
      .catch(() => { if (!controller.signal.aborted) setOpcoes({ chave: chaveOpcoes, dados: null }); });
    return () => controller.abort();
  }, [chaveOpcoes]);
  const opcoesAtuais = opcoes && opcoes.chave === chaveOpcoes ? opcoes : null;

  async function continuar(pacote: string, inicio: InicioDoPacote) {
    if (!dataSelecionada || !convidados || !iniciarTroca()) return;

    const params = new URLSearchParams({
      origem: "DISPONIBILIDADE",
      convidados: String(convidados),
      data: dataSelecionada,
      codigoPeriodo: inicio.codigoPeriodo,
      configuracaoId: inicio.configuracaoId,
      inicio: inicio.inicio,
      fim: inicio.fim,
      ajuste: String(inicio.ajusteMinutos),
      pacote,
    });
    // Legado almoco/noite só existe para TURNO_1/TURNO_2; os demais horários seguem só pelo configuracaoId.
    const legado = horarioLegadoDoCodigo(inicio.codigoPeriodo);
    if (legado) params.set("periodo", legado);
    // O botão voltar do navegador reabre a agenda com a mesma escolha.
    window.history.replaceState(null, "", buscaDaAgenda({ convidados, data: dataSelecionada, pacote, inicio: inicio.inicio }));

    // S-D: com a etapa publicada (flag, agenda por salão, 2 ou mais salões prontos que recebem o pacote), o cliente
    // conhece os salões antes dos extras; sem ela (404 igual) ou em falha, segue direto para o orçamento.
    if (empresa && convidados) {
      const consulta = new URLSearchParams({ data: dataSelecionada, configuracaoId: inicio.configuracaoId,
        inicio: inicio.inicio, fim: inicio.fim, convidados: String(convidados), pacote });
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
          <h1>Escolha a data, o pacote e o horário da sua festa.</h1>
          <p>Diga quantos convidados e escolha a data. Os pacotes aparecem com preço e horários.</p>
        </section>

        {/* Visita ao buffet (189): só quando o servidor diz que há unidade recebendo pedidos. Na página embutida, abre em aba própria. */}
        {visita && <section className={`${styles.guestCard} ${styles.visitCard}`} aria-labelledby="visita-titulo">
          <div><h2 id="visita-titulo">Quer conhecer o espaço antes?</h2><p>Escolha um dia e um horário para visitar o buffet.</p></div>
          <a href={visita} {...(embutida ? { target: "_blank", rel: "noopener noreferrer" } : {})}>Marcar uma visita</a>
        </section>}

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
                  setEscolha(null);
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
                  <small>{pix ? "O selo mostra o maior desconto no pacote em cada data, já com o Pix à vista." : "As datas com o selo de desconto têm desconto no valor do pacote."} Adicionais são calculados à parte.</small>
                </div>
              </div>
            ) : null}
            <div className={styles.legend}>
              <span><i className={styles.legendAvailable} /> Disponível</span>
              <span><i className={styles.legendUnavailable} /> Indisponível</span>
              {seloLegenda ? <span><b aria-hidden="true" className={styles.discountChip}>{seloLegenda}</b> {pix ? "Desconto no pacote, à vista no Pix" : "Desconto no pacote"}</span> : null}
              {promocoesDoMes.length ? <span><b aria-hidden="true" className={styles.promoLegend}>★</b> Com promoção: {promocoesDoMes.join(", ")}</span> : null}
            </div>

            {erro ? <div className={styles.errorBox} role="alert">{erro}</div> : null}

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
                const livre = Boolean(info) && diaVendavel(info);
                const desconto = passado ? null : seloDoDia(info);
                const situacao = passado || !info ? "" : livre ? ", disponível" : estadoDoDia(info) === "SEM_SALAO" ? `, sem salão para ${convidados} convidados` : ", indisponível";
                const textoDesconto = desconto ? `, ${desconto.titulo.toLowerCase()}${desconto.promocao ? `, promoção ${desconto.promocao.nome}` : ""}` : "";

                return (
                  <button
                    key={data}
                    type="button"
                    aria-label={`${formatarData(data)}${situacao}${textoDesconto}`}
                    aria-pressed={dataSelecionada === data}
                    disabled={passado || carregando || !info}
                    onClick={() => selecionarData(data)}
                    className={`${styles.day} ${!info || passado ? styles.dayNeutral : livre ? styles.dayAvailable : styles.dayUnavailable} ${passado ? styles.dayPast : ""} ${desconto ? styles.dayDiscount : ""} ${dataSelecionada === data ? styles.daySelected : ""}`}
                  >
                    <strong>{dia}</strong>
                    {desconto ? <em className={`${styles.discountBadge} ${desconto.selo.length > 7 ? styles.discountBadgeLong : ""}`} aria-hidden="true">{desconto.selo}</em> : null}
                    {desconto?.promocao ? <i className={styles.promoStar} aria-hidden="true">★</i> : null}
                    {!passado && info ? <small aria-hidden="true">{livre ? "✓" : "×"}</small> : null}
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.sideColumn}>
          <aside className={styles.selectionPanel} ref={painel} tabIndex={-1} aria-label="Pacotes e horários da data">
            {!dataSelecionada ? (
              <div className={styles.emptySelection}>
                <span>2</span>
                <h2>Escolha uma data</h2>
                <p>Os pacotes e os horários desse dia aparecem aqui, já com o preço.</p>
              </div>
            ) : (
              <>
                <div className={styles.selectedDate}>
                  <span>Sua data</span>
                  <strong>{formatarData(dataSelecionada)}</strong>
                </div>

                {semEncaixe ? (
                  <div className={styles.noFit} role="status">
                    <strong>
                      {exemplo ?? bloqueados[0]?.motivoComercial ?? (dataInfo?.motivoDia?.motivo === "CAPACIDADE"
                        ? `Nenhum salão livre comporta ${convidados} convidados nesta data.`
                        : "Esta data não tem horários livres.")}
                    </strong>
                    {proximas.length ? (
                      <>
                        <span>Datas próximas com espaço para {convidados}:</span>
                        <div className={styles.noFitDates}>
                          {proximas.map((data) => (
                            <button type="button" key={data} onClick={() => irParaData(data)}>{formatarData(data)}</button>
                          ))}
                        </div>
                      </>
                    ) : <span>Não há outras datas com essa disponibilidade até o fim do mês seguinte. Veja outros meses no calendário.</span>}
                    {contatoBuffet ? <a href={contatoBuffet} target="_blank" rel="noreferrer">Falar com o buffet</a> : null}
                  </div>
                ) : (
                  <>
                    {minimoSelecionado !== null ? (
                      <div className={styles.noFit} role="status">
                        <strong>Nesta data, a cobrança começa em {minimoSelecionado} convidados.</strong>
                        {alternativasSemMinimo.length ? <>
                          <span>Datas próximas sem cobrança mínima para {convidados} convidados:</span>
                          <div className={styles.noFitDates}>{alternativasSemMinimo.map((data) =>
                            <button type="button" key={data} onClick={() => irParaData(data)}>{formatarData(data)}</button>
                          )}</div>
                        </> : null}
                      </div>
                    ) : null}
                    {erro ? null : dataInfo && convidados && opcoesAtuais?.dados ? (
                      <PacotesDaData
                        key={`${dataSelecionada}|${convidados}`}
                        dia={dataInfo}
                        opcoes={opcoesAtuais.dados}
                        porData={porData}
                        kidmais={marca.kidmais}
                        convidados={convidados}
                        hoje={hojeIso()}
                        escolha={escolha}
                        onEscolher={setEscolha}
                        onIrParaData={irParaData}
                        formatarData={formatarData}
                        contato={contatoBuffet}
                        pix={pix}
                        indo={indo}
                        comSaloes={Boolean(empresa)}
                        onContinuar={(pacote, inicio) => { void continuar(pacote, inicio); }}
                      />
                    ) : opcoesAtuais ? (
                      <div className={styles.errorBox} role="alert">
                        Não foi possível carregar os pacotes desta data.{" "}
                        <button type="button" className={styles.retry} onClick={() => setTentativaOpcoes((n) => n + 1)}>Tentar novamente</button>
                      </div>
                    ) : dataInfo || carregando ? <p className={styles.loadingPackages} role="status">Carregando os pacotes desta data…</p>
                      : <p className={styles.loadingPackages} role="status">Não há informação para esta data. Escolha outra no calendário.</p>}
                  </>
                )}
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
