"use client";
import { dialogo } from '@/components/JanelaConfirmacao';

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { comLink, comMarca, marcasIniciais, marcasVigentes } from "@/lib/area-familia/visita";
import { abasVisiveis, contagem, dataCurta, dataPorExtenso, reais, ROTULO_ESTADO, type Aba } from "@/lib/area-familia/formato";
import type { MinhaFesta, ParcelaFamilia } from "@/lib/area-familia/leitura";
import type { LembreteFamilia } from "@/lib/area-familia/lembrete";
import type { FestaDoContratante } from "@/lib/area-familia/varias-festas";
import type { FestaPassada } from "@/lib/area-familia/festas-passadas";
import { useMarcaPublica } from "@/components/fechamento/MarcaPublica";
import FundoFesta from "@/components/site/FundoFesta";
import { PausaGlobal } from "@/components/site/PausaGlobal";
import styles from "./AreaFamilia.module.css";
import UmamiPublico from "@/components/analytics/UmamiPublico";
import { marcarEntradaMinhaFesta } from "@/lib/analytics/umami-publico";

type Sessao = { papel: "CONTRATANTE" | "SEGUNDO_RESPONSAVEL"; primeiroNome: string; referencia?: string } | null;
type Dados = MinhaFesta | null;

async function postar(url: string, corpo: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo), credentials: "same-origin" });
  const json = (await r.json().catch(() => null)) as { ok?: boolean; erro?: string; validacaoId?: string; destinoMascarado?: string } | null;
  return { ok: r.ok && json?.ok === true, json };
}

/**
 * Área "Minha festa": entrada por link + documento + código (F1); logado, as abas de leitura Início, Festa, Pagamentos e
 * Documentos (F2), com a marca do buffet. Os dados chegam prontos do servidor (só o mínimo; nada de CPF nem contato).
 * O token do link fica no fragmento (#), que o navegador nunca manda ao servidor nem a terceiros.
 * Visual iA.Fest (Parte 1): fundo animado do site atrás do conteúdo e pausa única (PausaGlobal) na raiz
 * [data-site-venda], que pausa canvas, bordas, halo e pseudo-elementos (AF-LK-7). O logo do buffet vem do servidor.
 */
export default function AreaFamilia({ empresa, sessao, dados = null, logo = null, festas = [], passadas = [] }: {
  empresa: string; sessao: Sessao; dados?: Dados; logo?: string | null; festas?: FestaDoContratante[]; passadas?: FestaPassada[];
}) {
  const base = `/b/${empresa}/minha-festa`;
  return (
    <main className={styles.page} data-site-venda data-area-familia>
      <UmamiPublico rota="/minha-festa" empresa={empresa} dados={{ sessao: sessao ? "logado" : "entrada" }} />
      <FundoFesta />
      <Topo logo={logo} />
      <div className={sessao ? styles.shell : `${styles.shell} ${styles.shellEstreito}`}>
        {sessao ? <Logado key={dados?.consulta?.festaId ?? "atual"} base={base} sessao={sessao} dados={dados} festas={festas} passadas={passadas} /> : <section className={styles.cartao}><Entrada base={base} /></section>}
      </div>
    </main>
  );
}

/** Topo: logo e nome do buffet, assinatura "Minha festa · iA.Fest" e a pausa das animações. */
function Topo({ logo }: { logo: string | null }) {
  const marca = useMarcaPublica();
  return (
    <header className={styles.topo}>
      <div className={styles.topoInterno}>
        <div className={styles.buffet}>
          {/* data: URL do logo do buffet (lib/convites/logo-buffet), sem otimização do next/image. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {logo ? <img className={styles.logo} src={logo} alt="" /> : null}
          <div>
            <strong className={styles.nomeBuffet}>{marca.nome}</strong>
            <small className={styles.assinatura}><span className={styles.marca} aria-hidden="true">i</span>Minha festa · iA.Fest</small>
          </div>
        </div>
        <PausaGlobal classe={styles.pausa} classeTexto={styles.pausaTexto} />
      </div>
    </header>
  );
}

/**
 * Ação da família (F3). Devolve o JSON da rota; `ok` só quando a ação foi gravada. Leva a festa exibida: se outra aba
 * trocou de festa, o servidor recusa (FESTA_TROCADA) em vez de agir na festa do cookie.
 */
async function agir(base: string, festa: string, corpo: Record<string, unknown>) {
  const r = await fetch(`${base}/api/acao`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...corpo, festa }), credentials: "same-origin" }).catch(() => null);
  const json = r ? (await r.json().catch(() => null)) as { ok?: boolean; erro?: string; caminho?: string; expiraEm?: string; linkId?: string } | null : null;
  return { ok: Boolean(r?.ok && json?.ok === true), erro: json?.erro ?? "Não foi possível concluir agora. Tente novamente.", json };
}

const CLASSE_ESTADO: Record<ParcelaFamilia["estado"], string> = {
  PAGA: styles.estadoPaga, EM_ABERTO: styles.estadoAberto, VENCIDA: styles.estadoVencida, FUTURA: styles.estadoFutura, CANCELADA: styles.estadoCancelada,
};

type AcoesDaVisita = {
  feitas: string[];
  avisadas: string[];
  link: string | null;
  marcarFeita: (pendenciaId: string) => void;
  marcarAvisada: (parcelaId: string) => void;
  /** Convite ou link novo (com o link e o id dele) ou remoção (null). */
  mudouSegundo: (link: { url: string; linkId: string } | null) => void;
};

function Logado({ base, sessao, dados, festas, passadas }: { base: string; sessao: NonNullable<Sessao>; dados: Dados; festas: FestaDoContratante[]; passadas: FestaPassada[] }) {
  const marca = useMarcaPublica();
  // Festa passada (subfatia 2): só consulta, sem Início, sem contagem e sem ações; a sessão segue na festa aberta.
  const consulta = dados?.consulta ?? null;
  const [aba, setAba] = useState<Aba>(consulta ? "festa" : "inicio");
  const [ocupado, setOcupado] = useState(false);
  const router = useRouter();
  // Resultado das ações desta visita, guardado aqui (acima das abas): trocar de aba não volta ao estado anterior. Depois
  // de cada ação gravada, router.refresh() relê os dados no servidor. As marcações valem só sobre os dados em que foram
  // feitas: dados novos do servidor substituem (ex.: pendência devolvida, aviso descartado). O link gerado segue enquanto
  // for o link ativo do servidor (mesmo id), porque o servidor nunca devolve o token de novo (ver lib/area-familia/visita.ts).
  const [marcas, setMarcas] = useState(() => marcasIniciais(dados));
  const { feitas, avisadas, link } = marcasVigentes(marcas, dados);
  const recarregar = () => router.refresh();
  const acoesDaVisita: AcoesDaVisita = {
    feitas, avisadas, link,
    marcarFeita: (id) => { setMarcas((m) => comMarca(m, dados, "feitas", id)); recarregar(); },
    marcarAvisada: (id) => { setMarcas((m) => comMarca(m, dados, "avisadas", id)); recarregar(); },
    mudouSegundo: (novo) => { setMarcas((m) => comLink(m, dados, novo)); recarregar(); },
  };
  async function sair(todos: boolean) {
    setOcupado(true);
    await postar(`${base}/api/sair`, { todos });
    window.location.replace(base);
  }
  const whatsapp = marca.contato?.whatsapp ?? null;
  const festa = dados?.festa ?? null;
  const abertas = dados ? dados.acoes.pendencias.filter((p) => !p.feita && !feitas.includes(p.id)).length : 0;
  return (
    <>
      <section className={styles.heroi}>
        <div className={styles.heroiTexto}>
          <h1 className={styles.titulo}>{sessao.primeiroNome ? `Olá, ${sessao.primeiroNome}!` : "Olá!"}</h1>
          <p className={styles.texto}>{consulta ? "Você está vendo uma festa anterior" : "Esta é a área da sua festa"}{marca.kidmais ? "" : ` com ${marca.nome}`}.</p>
          {festa ? (
            <p className={styles.quando}>
              <span>{dataPorExtenso(festa.data)}{festa.horarioInicio ? `, das ${festa.horarioInicio}${festa.horarioFim ? ` às ${festa.horarioFim}` : ""}` : ""}</span>
              {festa.salao ? <span>{festa.salao}</span> : null}
            </p>
          ) : null}
        </div>
        {festa && !consulta ? <strong className={styles.contagem}>{contagem(festa.diasAteFesta)}</strong> : null}
      </section>
      {consulta && festa ? (
        <p className={styles.consulta} data-testid="festa-consulta">
          <span>Festa de {dataCurta(festa.data)}, só para consulta</span>
          <a className={styles.pequeno} href={base}>Voltar para a festa atual</a>
        </p>
      ) : null}
      {festas.length + passadas.length > 1 ? <SuasFestas base={base} festas={festas} passadas={passadas} consulta={consulta?.festaId ?? null} origem={sessao.referencia ?? ""} /> : null}
      {!dados ? (
        <div className={styles.bloco}><div className={styles.vazio}>Não conseguimos carregar os dados da festa agora. Tente de novo em alguns minutos.</div></div>
      ) : (
        <>
          <nav className={styles.abas} aria-label="Seções da festa">
            {abasVisiveis(dados).map((a) => (
              <button key={a.id} type="button" className={aba === a.id ? `${styles.aba} ${styles.abaAtiva}` : styles.aba} aria-pressed={aba === a.id} onClick={() => setAba(a.id)}>
                {a.rotulo}
                {a.id === "pendencias" && abertas ? <><span className={styles.contador} aria-hidden="true">{abertas}</span><span className={styles.srOnly}>{`, ${abertas} em aberto`}</span></> : null}
              </button>
            ))}
          </nav>
          <div className={styles.bloco}>
          {aba === "inicio" ? <Inicio base={base} dados={dados} feitas={feitas} irPara={setAba} aoMudar={recarregar} /> : null}
          {aba === "festa" ? <Festa dados={dados} /> : null}
          {aba === "pagamentos" ? <Pagamentos base={base} dados={dados} visita={acoesDaVisita} /> : null}
          {aba === "documentos" ? <Documentos base={base} dados={dados} /> : null}
          {aba === "pendencias" && dados.acoes.disponivel ? <Pendencias base={base} dados={dados} visita={acoesDaVisita} /> : null}
          {aba === "pessoas" && dados.acoes.disponivel && dados.papel === "CONTRATANTE" ? <Pessoas base={base} dados={dados} visita={acoesDaVisita} /> : null}
          </div>
        </>
      )}
      <div className={styles.rodape}>
        {whatsapp ? (
          <a className={styles.botaoLink} href={whatsapp.url} target="_blank" rel="noopener noreferrer">Falar com o buffet no WhatsApp</a>
        ) : null}
        <button type="button" className={styles.secundario} disabled={ocupado} onClick={() => sair(false)}>Sair deste aparelho</button>
        <button type="button" className={styles.secundario} disabled={ocupado} onClick={() => sair(true)}>Sair de todos os aparelhos</button>
      </div>
    </>
  );
}

function Inicio({ base, dados, feitas, irPara, aoMudar }: { base: string; dados: MinhaFesta; feitas: string[]; irPara: (aba: Aba) => void; aoMudar: () => void }) {
  const { festa, pagamentos, acoes } = dados;
  const proxima = pagamentos.proxima;
  const abertas = acoes.pendencias.filter((p) => !p.feita && !feitas.includes(p.id)).length;
  return (
    <div className={styles.secao}>
      {acoes.avisoFixo ? <p className={styles.avisoFixo}>{acoes.avisoFixo}</p> : null}
      {abertas ? (
        <button type="button" className={styles.linhaBotao} onClick={() => irPara("pendencias")}>
          <span>{abertas === 1 ? "1 pendência para você" : `${abertas} pendências para você`}</span>
          <strong>Ver</strong>
        </button>
      ) : null}
      <dl className={styles.lista}>
        <div><dt>Aniversariante</dt><dd>{festa.aniversariante}</dd></div>
        {festa.tema ? <div><dt>Tema</dt><dd>{festa.tema}</dd></div> : null}
      </dl>
      <h2 className={styles.subtitulo}>Próximo pagamento</h2>
      {proxima ? (
        <button type="button" className={styles.linhaBotao} onClick={() => irPara("pagamentos")}>
          <span>Parcela {proxima.numero} · vence {dataCurta(proxima.vencimento)}</span>
          <strong>{reais(proxima.saldoCentavos)}</strong>
        </button>
      ) : (
        <p className={styles.texto}>{pagamentos.parcelas.length ? "Tudo pago. Obrigado!" : "Nenhuma parcela cadastrada."}</p>
      )}
      {acoes.lembrete ? <Lembrete base={base} festa={dados.festaId} lembrete={acoes.lembrete} aoMudar={aoMudar} /> : null}
    </div>
  );
}

/**
 * Fidelidade 3b (160): só o contratante (pessoa física) vê. A caixa começa desmarcada; marcar registra a autorização na
 * hora; desmarcar pede confirmação e desliga. A data de nascimento não aparece. Nada é enviado por aqui (J-1).
 */
function Lembrete({ base, festa, lembrete, aoMudar }: { base: string; festa: string; lembrete: LembreteFamilia; aoMudar: () => void }) {
  const marca = useMarcaPublica();
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const nome = lembrete.primeiroNome || "a criança";
  const autorizado = lembrete.autorizacao !== null;
  // Fable r1: depois do ok, a caixa fica desabilitada enquanto a prop ainda traz o estado velho (sem segundo toque = 409);
  // quando a página relida traz o estado novo, esperando !== autorizado e ela volta.
  const [esperando, setEsperando] = useState<boolean | null>(null);
  // Fable r5: a página relida trouxe o estado novo (ou outro, mudado por fora): a espera acabou. Ajuste no render, sem efeito.
  if (esperando !== null && esperando !== autorizado) setEsperando(null);
  async function mudar(evento: React.ChangeEvent<HTMLInputElement>) {
    const alvo = evento.currentTarget;
    if (autorizado && !(await dialogo.confirmar("Desligar lembrete", `Desligar o lembrete dos aniversários de ${nome}?`, undefined, alvo))) return;
    setOcupado(true); setErro(null); setStatus(""); setEsperando(null);
    const corpo = lembrete.autorizacao
      ? { acao: "DESLIGAR_LEMBRETE", autorizacao: lembrete.autorizacao.id }
      : { acao: "AUTORIZAR_LEMBRETE", aniversariante: lembrete.aniversarianteId, avisoVersao: lembrete.avisoVersao };
    const r = await agir(base, festa, corpo);
    setOcupado(false);
    if (!r.ok) { setErro(r.erro); aoMudar(); return; }
    setEsperando(autorizado);
    setStatus(autorizado ? "Lembrete desligado." : "Autorização registrada.");
    aoMudar();
  }
  return (
    <section className={styles.lembrete} aria-labelledby="lembrete-titulo">
      <h2 className={styles.subtitulo} id="lembrete-titulo">Aniversários de {nome}</h2>
      {erro ? <p className={styles.erro} role="alert">{erro}</p> : null}
      <label className={styles.caixa}>
        <input type="checkbox" checked={autorizado} disabled={ocupado || esperando === autorizado} onChange={(e) => void mudar(e)} />
        <span>Quero que o {marca.nome} me lembre dos próximos aniversários de {nome}</span>
      </label>
      <p className={styles.ajuda}>
        O buffet poderá entrar em contato perto da data. Sua escolha fica registrada até você desligar. Dá para desligar aqui até {dataCurta(lembrete.areaAteDia)}; depois, é só pedir ao buffet. Se você pedir para sair das campanhas do buffet, ele não usa esta autorização.{" "}
        <a href="/privacidade#guarda-clientes" target="_blank" rel="noopener noreferrer">Aviso de privacidade (versão de {dataCurta(lembrete.avisoVersao)})<span className={styles.srOnly}> (abre em nova aba)</span></a>
      </p>
      <p className={styles.ok} role="status" aria-live="polite">{status}</p>
    </section>
  );
}

function Festa({ dados }: { dados: MinhaFesta }) {
  const { festa } = dados;
  return (
    <div className={styles.secao}>
      <dl className={styles.lista}>
        <div><dt>Data</dt><dd>{dataPorExtenso(festa.data)}</dd></div>
        {festa.horarioInicio ? <div><dt>Horário</dt><dd>{festa.horarioInicio}{festa.horarioFim ? ` às ${festa.horarioFim}` : ""}</dd></div> : null}
        {festa.salao ? <div><dt>Salão</dt><dd>{festa.salao}</dd></div> : null}
        <div><dt>Aniversariante</dt><dd>{festa.aniversariante}</dd></div>
        {festa.tema ? <div><dt>Tema</dt><dd>{festa.tema}</dd></div> : null}
        <div><dt>Pacote</dt><dd>{festa.pacote}</dd></div>
        <div><dt>Convidados</dt><dd>{festa.convidados}</dd></div>
      </dl>
      {festa.adicionais.length ? (
        <>
          <h2 className={styles.subtitulo}>Adicionais</h2>
          <ul className={styles.itens}>
            {festa.adicionais.map((a, i) => <li key={`${a.nome}-${i}`}>{a.quantidade > 1 ? `${a.quantidade} × ` : ""}{a.nome}</li>)}
          </ul>
        </>
      ) : null}
      <h2 className={styles.subtitulo}>Buffet combinado</h2>
      {festa.buffet.length ? (
        <dl className={styles.lista}>
          {festa.buffet.map((b) => <div key={b.campo}><dt>{b.campo}</dt><dd className={styles.textoLivre}>{b.texto}</dd></div>)}
        </dl>
      ) : (
        <p className={styles.texto}>{dados.consulta ? "Cardápio não registrado." : "O buffet ainda vai combinar o cardápio com você."}</p>
      )}
    </div>
  );
}

// C2: no modo ASAAS a resposta não traz recebedor nem chave (D-TL-1): o QR e o copia e cola são da cobrança da parcela.
type Pix = { copiaECola: string; qrSvg: string; valorCentavos: number; parcela: { numero: number }; modo?: "ASAAS" | "CHAVE"; recebedor?: { nome: string; chaveMascarada: string } };
type PixDaParcela = Pix & { parcelaId: string };

function Pagamentos({ base, dados, visita }: { base: string; dados: MinhaFesta; visita: AcoesDaVisita }) {
  const { pagamentos } = dados;
  const marca = useMarcaPublica();
  const [aberto, setAberto] = useState<string | null>(null);
  const [pix, setPix] = useState<PixDaParcela | null>(null);
  const pedidoAtual = useRef(0);
  const emCurso = useRef<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [recebidos, setRecebidos] = useState<readonly string[]>([]);
  // Modo de cada parcela segundo a última resposta do servidor (o buffet pode conectar ou desconectar com a página aberta).
  const [modos, setModos] = useState<Record<string, ParcelaFamilia["pixModo"]>>({});
  const [copiado, setCopiado] = useState(false);
  async function verPix(parcelaId: string, numero: number, modo: ParcelaFamilia["pixModo"]) {
    // Cada clique invalida o anterior: resposta que chega depois de outro clique é descartada, e o Pix guardado fica
    // preso à parcela pedida (e confere o número devolvido), para nunca aparecer o QR de uma parcela sob outra.
    // Clique repetido na mesma parcela enquanto o Pix é montado não faz outro pedido.
    if (emCurso.current === parcelaId) return;
    emCurso.current = parcelaId;
    const pedido = ++pedidoAtual.current;
    setAberto(parcelaId); setPix(null); setErro(null); setCopiado(false);
    // C2: com a conta do Asaas conectada, o Pix sai pela cobrança da parcela (POST). Se o buffet conectou depois de a
    // página abrir, o GET responde PIX_PELA_COBRANCA e a tela pede a cobrança.
    const pedirCobranca = () => fetch(`${base}/api/pix`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ parcela: parcelaId }), credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(45_000) }).catch(() => null);
    let r = modo === "ASAAS" ? await pedirCobranca() : await fetch(`${base}/api/pix?parcela=${encodeURIComponent(parcelaId)}`, { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(45_000) }).catch(() => null);
    let json = r ? (await r.json().catch(() => null)) as ({ ok?: boolean; erro?: string; codigo?: string } & Partial<Pix>) | null : null;
    if (modo !== "ASAAS" && json?.codigo === "PIX_PELA_COBRANCA" && pedido === pedidoAtual.current) {
      setModos((m) => ({ ...m, [parcelaId]: "ASAAS" }));
      r = await pedirCobranca();
      json = r ? (await r.json().catch(() => null)) as ({ ok?: boolean; erro?: string; codigo?: string } & Partial<Pix>) | null : null;
    }
    // Cobrança ainda sendo criada por outro pedido (outra aba, por exemplo): espera um pouco e tenta mais uma vez.
    if (json?.codigo === "PIX_EM_ANDAMENTO" && pedido === pedidoAtual.current) {
      await new Promise((pronto) => setTimeout(pronto, 2500));
      if (pedido === pedidoAtual.current) {
        r = await pedirCobranca();
        json = r ? (await r.json().catch(() => null)) as ({ ok?: boolean; erro?: string; codigo?: string } & Partial<Pix>) | null : null;
      }
    }
    if (pedido !== pedidoAtual.current) return;
    emCurso.current = null;
    // Já pagou e a página não recarregou: é boa notícia, não erro.
    if (json?.codigo === "PIX_RECEBIDO_A_CONFIRMAR") { setRecebidos((ja) => [...ja, parcelaId]); setAberto(null); return; }
    if (!r?.ok || !json?.ok || !json.copiaECola || json.parcela?.numero !== numero) { setErro(json?.erro ?? "Não foi possível montar o Pix."); return; }
    const modoDaResposta = json.modo ?? "CHAVE";
    setModos((m) => ({ ...m, [parcelaId]: modoDaResposta }));
    setPix({ ...(json as Pix), parcelaId });
  }
  async function copiar() {
    if (!pix) return;
    try { await navigator.clipboard.writeText(pix.copiaECola); setCopiado(true); } catch { setCopiado(false); }
  }
  return (
    <div className={styles.secao}>
      <dl className={styles.lista}>
        <div><dt>Total</dt><dd>{reais(pagamentos.totalCentavos)}</dd></div>
        <div><dt>Já pago</dt><dd>{reais(pagamentos.pagoCentavos)}</dd></div>
        <div><dt>Falta pagar</dt><dd>{reais(pagamentos.saldoCentavos)}</dd></div>
      </dl>
      {pagamentos.parcelas.length === 0 ? <p className={styles.texto}>Nenhuma parcela cadastrada.</p> : null}
      <ul className={styles.parcelas}>
        {pagamentos.parcelas.map((p) => {
          const emConfirmacao = p.emConfirmacao || recebidos.includes(p.id);
          const modo = modos[p.id] ?? p.pixModo;
          return (
          <li key={p.id} className={styles.parcela}>
            <div className={styles.parcelaLinha}>
              <span>Parcela {p.numero} · {dataCurta(p.vencimento)}</span>
              {emConfirmacao
                ? <span className={`${styles.estado} ${styles.estadoConfirmacao}`}>Em confirmação</span>
                : <span className={`${styles.estado} ${CLASSE_ESTADO[p.estado]}`}>{ROTULO_ESTADO[p.estado]}</span>}
            </div>
            <div className={styles.parcelaLinha}>
              <strong>{reais(p.estado === "PAGA" ? p.valorCentavos : p.saldoCentavos)}</strong>
              {p.pix && !emConfirmacao ? <button type="button" className={styles.pequeno} onClick={() => verPix(p.id, p.numero, modo)}>Pagar com Pix</button> : null}
            </div>
            {emConfirmacao ? <p className={styles.ok} role="status">Recebemos seu Pix. O buffet está confirmando. Você não precisa fazer mais nada.</p> : null}
            {/* C2: com a cobrança do Asaas o aviso é automático; o "Já paguei" some. */}
            {dados.acoes.disponivel && p.pix && modo !== "ASAAS" && !p.cobrancaAberta && !emConfirmacao ? <JaPaguei base={base} festa={dados.festaId} parcela={p} avisada={dados.acoes.parcelasAvisadas.includes(p.id) || visita.avisadas.includes(p.id)} aoAvisar={visita.marcarAvisada} /> : null}
            {aberto === p.id ? (
              <div className={styles.pix}>
                {erro ? <p className={styles.erro} role="alert">{erro}</p> : null}
                {!erro && pix?.parcelaId !== p.id ? <p className={styles.texto}>Montando o Pix…</p> : null}
                {pix?.parcelaId === p.id ? (
                  <>
                    {/* SVG gerado no servidor por qrSvg (lib/pagamentos/pix/brcode.ts), só retângulos: sem texto do usuário. */}
                    <div className={styles.qr} role="img" aria-label="QR Code do Pix" dangerouslySetInnerHTML={{ __html: pix.qrSvg }} />
                    {pix.recebedor
                      ? <p className={styles.texto}>{reais(pix.valorCentavos)} para {pix.recebedor.nome} (chave {pix.recebedor.chaveMascarada}).</p>
                      : <p className={styles.texto}>{reais(pix.valorCentavos)} para {marca.nome}.</p>}
                    <button type="button" className={styles.botao} onClick={copiar}>{copiado ? "Copiado!" : "Copiar Pix copia e cola"}</button>
                    <p className={styles.ajuda}>{pix.recebedor
                      ? "Depois de pagar, avise o buffet. A baixa da parcela é feita pela equipe."
                      : "Pague pelo QR ou pelo copia e cola. Assim que o Pix cair, o buffet é avisado automaticamente."}</p>
                  </>
                ) : null}
              </div>
            ) : null}
          </li>
          );
        })}
      </ul>
    </div>
  );
}

/** "Já paguei: avisar o buffet". Só avisa: a baixa continua com a equipe. Um aviso pendente por parcela. */
function JaPaguei({ base, festa, parcela, avisada, aoAvisar }: { base: string; festa: string; parcela: ParcelaFamilia; avisada: boolean; aoAvisar: (parcelaId: string) => void }) {
  const [aberto, setAberto] = useState(false);
  const [observacao, setObservacao] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  async function enviar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    const r = await agir(base, festa, { acao: "AVISAR_PAGAMENTO", parcela: parcela.id, observacao: observacao.trim() || null });
    setOcupado(false);
    if (!r.ok) { setErro(r.erro); return; }
    setErro(null); setAberto(false); setObservacao("");
    aoAvisar(parcela.id);
  }
  // Sem sucesso guardado aqui: se a equipe descartar o aviso, os dados novos trazem avisada=false e o botão volta.
  if (avisada) return <p className={styles.ok}>Você avisou o buffet. A equipe vai conferir.</p>;
  if (!aberto) return <button type="button" className={styles.secundario} onClick={() => setAberto(true)}>Já paguei: avisar o buffet</button>;
  return (
    <form onSubmit={enviar}>
      {erro ? <p className={styles.erro} role="alert">{erro}</p> : null}
      <label className={styles.campo}>
        Observação (opcional)
        <input value={observacao} maxLength={280} onChange={(e) => setObservacao(e.target.value)} placeholder="Ex.: paguei por Pix em 10/11" />
      </label>
      <button type="submit" className={styles.botao} disabled={ocupado}>Avisar o buffet</button>
      <button type="button" className={styles.secundario} disabled={ocupado} onClick={() => setAberto(false)}>Cancelar</button>
    </form>
  );
}

function Pendencias({ base, dados, visita }: { base: string; dados: MinhaFesta; visita: AcoesDaVisita }) {
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  async function marcar(id: string) {
    setOcupado(id); setErro(null);
    const r = await agir(base, dados.festaId, { acao: "PENDENCIA_FEITA", pendencia: id });
    setOcupado(null);
    if (r.ok) visita.marcarFeita(id); else setErro(r.erro);
  }
  const lista = dados.acoes.pendencias;
  return (
    <div className={styles.secao}>
      {erro ? <p className={styles.erro} role="alert">{erro}</p> : null}
      {lista.length === 0 ? <p className={styles.texto}>Nada pendente com você agora.</p> : null}
      <ul className={styles.parcelas}>
        {lista.map((p) => {
          const feita = p.feita || visita.feitas.includes(p.id);
          return (
            <li key={p.id} className={styles.parcela}>
              <p className={`${styles.texto} ${styles.textoLivre}`}>{p.texto}</p>
              {p.prazo ? <p className={styles.ajuda}>Até {dataCurta(p.prazo)}</p> : null}
              {p.devolvida && !feita ? <p className={styles.erro}>O buffet pediu para você conferir este item de novo.</p> : null}
              {feita
                ? <p className={styles.ok}>Feito. O buffet vai conferir.</p>
                : <button type="button" className={styles.pequeno} disabled={ocupado === p.id} onClick={() => marcar(p.id)}>Marcar como feito</button>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Só para quem contratou: convidar, gerar link novo ou remover o segundo responsável. O link é repassado pela pessoa. */
function Pessoas({ base, dados, visita }: { base: string; dados: MinhaFesta; visita: AcoesDaVisita }) {
  const segundo = dados.acoes.segundo ?? null;
  const [form, setForm] = useState({ nome: "", whatsapp: "", documento: "" });
  const { link } = visita;
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [copiado, setCopiado] = useState(false);
  async function executar(corpo: Record<string, unknown>) {
    setOcupado(true); setErro(null); setCopiado(false);
    const r = await agir(base, dados.festaId, corpo);
    setOcupado(false);
    if (!r.ok) { setErro(r.erro); return; }
    // Remoção apaga o link mostrado; convite e link novo mostram o link (uma vez) e os dados do segundo vêm do servidor.
    visita.mudouSegundo(r.json?.caminho && r.json.linkId ? { url: `${window.location.origin}${r.json.caminho}`, linkId: r.json.linkId } : null);
  }
  async function copiar() {
    if (!link) return;
    try { await navigator.clipboard.writeText(link); setCopiado(true); } catch { setCopiado(false); }
  }
  return (
    <div className={styles.secao}>
      {erro ? <p className={styles.erro} role="alert">{erro}</p> : null}
      {link ? (
        <>
          <p className={styles.ok}>{link}</p>
          <p className={styles.ajuda}>Envie este link para a pessoa. Ele aparece só agora; se perder, gere outro.</p>
          <button type="button" className={styles.botao} onClick={copiar}>{copiado ? "Copiado!" : "Copiar link"}</button>
        </>
      ) : null}
      {segundo ? (
        <>
          <dl className={styles.lista}>
            <div><dt>Segundo responsável</dt><dd>{segundo.nome}</dd></div>
            {segundo.whatsappMascarado ? <div><dt>WhatsApp</dt><dd>{segundo.whatsappMascarado}</dd></div> : null}
            <div><dt>Link</dt><dd>{segundo.linkAtivoAte ? `vale até ${dataCurta(segundo.linkAtivoAte)}` : "sem link ativo"}</dd></div>
          </dl>
          <button type="button" className={styles.secundario} disabled={ocupado} onClick={() => executar({ acao: "LINK_SEGUNDO" })}>Gerar link novo</button>
          <button type="button" className={styles.secundario} disabled={ocupado} onClick={async (evento) => { if (await dialogo.confirmar("Remover responsável", `Remover ${segundo.nome} da área da festa?`, undefined, evento.currentTarget)) void executar({ acao: "REMOVER_SEGUNDO" }); }}>Remover</button>
        </>
      ) : link ? null : (
        <form onSubmit={(e) => { e.preventDefault(); void executar({ acao: "CONVIDAR_SEGUNDO", nome: form.nome, whatsapp: form.whatsapp, documento: form.documento || null }); }}>
          <p className={styles.texto}>Convide outra pessoa para acompanhar a festa com você. Ela vê tudo, mas não convida nem remove ninguém.</p>
          <label className={styles.campo}>Nome<input value={form.nome} maxLength={120} onChange={(e) => setForm({ ...form, nome: e.target.value })} /></label>
          <label className={styles.campo}>WhatsApp<input inputMode="tel" value={form.whatsapp} maxLength={20} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} /></label>
          <label className={styles.campo}>
            CPF (opcional)
            <input inputMode="numeric" autoComplete="off" value={form.documento} maxLength={14} onChange={(e) => setForm({ ...form, documento: e.target.value })} />
            <span className={styles.ajuda}>Com o CPF, a pessoa precisa informá-lo para entrar.</span>
          </label>
          <button type="submit" className={styles.botao} disabled={ocupado || !form.nome.trim() || !form.whatsapp.trim()}>Convidar</button>
        </form>
      )}
    </div>
  );
}

function Documentos({ base, dados }: { base: string; dados: MinhaFesta }) {
  // Todo documento pede a festa exibida (aberta ou passada); o servidor confere de novo pela sessão. Se outra aba trocou
  // de festa, o link desta página não entrega o documento da outra.
  const daFesta = `&festa=${encodeURIComponent(dados.festaId)}`;
  const url = (d: MinhaFesta["documentos"][number]) =>
    (d.tipo === "comprovante" ? `${base}/api/documento?tipo=comprovante&id=${encodeURIComponent(d.id)}` : `${base}/api/documento?tipo=${d.tipo}`) + daFesta;
  return (
    <div className={styles.secao}>
      {dados.assinadoEmPapel ? <p className={styles.texto}>Seu contrato foi assinado em papel. O original fica com você e com o buffet.</p> : null}
      {dados.assinadoPeloClienteEmPapel ? (
        <div className={styles.papel}>
          <span className={styles.selo} aria-hidden="true">✓</span>
          <p className={styles.texto} data-testid="papel-cliente">{dados.assinadoPeloClienteEmPapel}</p>
        </div>
      ) : null}
      <ul className={styles.parcelas}>
        {dados.documentos.map((d) => (
          <li key={d.tipo === "comprovante" ? d.id : d.tipo}>
            <a className={styles.linhaBotao} href={url(d)} target="_blank" rel="noopener">
              <span>{d.titulo}</span>
              <strong>Abrir PDF</strong>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Entrada({ base }: { base: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [documento, setDocumento] = useState("");
  const [validacao, setValidacao] = useState<{ id: string; destino: string } | null>(null);
  const [codigo, setCodigo] = useState("");
  const [lembrar, setLembrar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    const t = window.location.hash.replace(/^#/, "");
    // Leitura do fragmento só existe no navegador: o estado nasce depois da montagem.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToken(/^[A-Za-z0-9_-]{43}$/.test(t) ? t : "");
  }, []);

  async function pedirCodigo(e: FormEvent) {
    e.preventDefault();
    setOcupado(true); setErro(null);
    const r = await postar(`${base}/api/iniciar`, { token, documento: documento || null });
    setOcupado(false);
    if (!r.ok || !r.json?.validacaoId) { setErro(r.json?.erro ?? "Não foi possível continuar."); return; }
    setValidacao({ id: r.json.validacaoId, destino: r.json.destinoMascarado ?? "" });
  }

  async function confirmar(e: FormEvent) {
    e.preventDefault();
    if (!validacao) return;
    setOcupado(true); setErro(null);
    const r = await postar(`${base}/api/confirmar`, { validacaoId: validacao.id, codigo: codigo.trim(), lembrar });
    if (!r.ok) { setOcupado(false); setErro(r.json?.erro ?? "Não foi possível entrar."); return; }
    marcarEntradaMinhaFesta();
    window.location.replace(base);
  }

  if (token === null) return null;
  if (!token) {
    return (
      <>
        <h1 className={styles.titulo}>Minha festa</h1>
        <p className={styles.texto}>Para entrar, abra o link que o buffet enviou para você pelo WhatsApp.</p>
      </>
    );
  }
  if (!validacao) {
    return (
      <form onSubmit={pedirCodigo}>
        <h1 className={styles.titulo}>Entrar na área da festa</h1>
        <p className={styles.texto}>Confirme seus dados e enviaremos um código para o seu WhatsApp.</p>
        {erro ? <p className={styles.erro} role="alert">{erro}</p> : null}
        <label className={styles.campo}>
          CPF ou CNPJ
          <input inputMode="numeric" autoComplete="off" value={documento} maxLength={20} onChange={(e) => setDocumento(e.target.value)} />
          <span className={styles.ajuda}>Quem contratou a festa informa o documento do contrato. Se o buffet não cadastrou seu CPF, deixe em branco.</span>
        </label>
        <button className={styles.botao} type="submit" disabled={ocupado}>Receber código</button>
        <p className={styles.aviso}>
          Como usamos seus dados nesta área: veja o{" "}
          <a href="/privacidade#area-familia" target="_blank" rel="noopener">Aviso de privacidade<span className={styles.srOnly}> (abre em nova aba)</span></a>.
        </p>
      </form>
    );
  }
  return (
    <form onSubmit={confirmar}>
      <h1 className={styles.titulo}>Digite o código</h1>
      <p className={styles.texto}>Enviamos um código de 6 números para o WhatsApp {validacao.destino}.</p>
      {erro ? <p className={styles.erro} role="alert">{erro}</p> : null}
      <label className={styles.campo}>
        Código
        <input inputMode="numeric" autoComplete="one-time-code" value={codigo} maxLength={6} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))} />
      </label>
      <label className={styles.lembrar}>
        <input type="checkbox" checked={lembrar} onChange={(e) => setLembrar(e.target.checked)} />
        Lembrar neste aparelho por 30 dias
      </label>
      <button className={styles.botao} type="submit" disabled={ocupado || codigo.length !== 6}>Entrar</button>
      <button type="button" className={styles.secundario} disabled={ocupado} onClick={() => { setValidacao(null); setCodigo(""); setErro(null); }}>Pedir outro código</button>
    </form>
  );
}

const CHAVE_TROCA = "kmaf-troca:";

/** UUID v4 também onde crypto.randomUUID não existe (navegador antigo, contexto sem HTTPS). */
function uuidNovo() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Chave da troca para a festa `id`: a guardada (troca anterior sem resposta) ou uma nova. No localStorage, para valer em
 * todas as abas: a aba fechada ou outra aba repete a mesma troca e recupera a que já foi gravada.
 */
function chaveDaTroca(id: string) {
  try {
    const guardada = window.localStorage.getItem(CHAVE_TROCA + id);
    if (guardada) return guardada;
    const nova = uuidNovo();
    window.localStorage.setItem(CHAVE_TROCA + id, nova);
    return nova;
  } catch {
    return uuidNovo();
  }
}

/**
 * Troca feita ou recusada (FESTA_INDISPONIVEL): a chave não serve mais. Qualquer outra resposta guarda a chave para repetir;
 * guardada a mais não faz mal, porque o token da troca depende também do cookie, que muda a cada troca e a cada entrada.
 */
function esquecerChaveDaTroca(id: string, definitiva: boolean) {
  if (!definitiva) return;
  try { window.localStorage.removeItem(CHAVE_TROCA + id); } catch { /* sem armazenamento: nada guardado */ }
}

/**
 * Várias festas do mesmo contratante (156): só aparece com duas ou mais festas do mesmo cadastro neste buffet (abertas e
 * anteriores). Trocar de festa aberta troca o cookie no servidor e recarrega a página inteira (as marcações da visita são
 * da festa anterior). Festa anterior (subfatia 2): link GET `?festa=<id>`, só consulta, sem cookie novo.
 */
function SuasFestas({ base, festas, passadas, consulta, origem }: {
  base: string; festas: FestaDoContratante[]; passadas: FestaPassada[]; consulta: string | null; origem: string;
}) {
  const [trocando, setTrocando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  // origem: referência opaca da sessão que esta tela mostra; o servidor recusa a troca se o cookie já for de outra sessão.
  /**
   * Um pedido de troca por vez entre as abas (Web Locks): duas respostas com Set-Cookie fora de ordem poderiam trocar um
   * cookie válido por um já derrubado. Sem Web Locks (navegador antigo), a troca não é feita: null.
   */
  function travasEntreAbas() {
    return typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManager }).locks ?? null : null;
  }
  /** Trocas guardadas sem resposta (outra festa desta lista): a gravada bloqueia novas trocas até ser recuperada. */
  function pendentes(id: string) {
    try {
      return festas.filter((f) => f.id !== id && !f.atual && window.localStorage.getItem(CHAVE_TROCA + f.id));
    } catch {
      return [];
    }
  }
  function codigoDe(r: Awaited<ReturnType<typeof postar>> | null) {
    return (r?.json as { codigo?: string } | null)?.codigo;
  }
  async function trocar(id: string) {
    setErro(null);
    const travas = travasEntreAbas();
    if (!travas || !origem) {
      setErro("Para trocar de festa, atualize o navegador (ou use outro) e entre de novo.");
      return;
    }
    // Marca antes de esperar a vez: enquanto outra aba troca, esta já mostra "Abrindo a festa…" e não aceita outro clique.
    setTrocando(id);
    try {
      await travas.request(`${CHAVE_TROCA}${base}`, () => trocarAgora(id));
    } catch {
      setTrocando(null);
      setErro("Não foi possível trocar de festa agora. Tente novamente.");
    }
  }
  async function trocarAgora(id: string) {
    // Uma chave por troca, guardada até a resposta chegar: repetir a troca (de novo ou depois de recarregar) com a mesma
    // chave recupera a troca já gravada cuja resposta se perdeu. Sem resposta, tenta mais uma vez com a mesma chave.
    let chave: string;
    try {
      chave = chaveDaTroca(id);
    } catch {
      setTrocando(null);
      setErro("Não foi possível trocar de festa neste navegador. Atualize a página e tente de novo.");
      return;
    }
    const pedir = (festa: string, chaveDela: string, soRecuperar?: true) =>
      postar(`${base}/api/trocar`, { festa, chave: chaveDela, origem, ...(soRecuperar ? { soRecuperar } : {}) }).catch(() => null);
    let r = (await pedir(id, chave)) ?? (await pedir(id, chave));
    // Recusada com uma troca anterior guardada sem resposta: ela pode estar gravada e bloqueando. Só a recupera (nunca
    // grava uma troca nova) e abre a festa dela; dali a família escolhe de novo.
    if (codigoDe(r) === "FESTA_INDISPONIVEL") {
      for (const f of pendentes(id)) {
        const p = await pedir(f.id, chaveDaTroca(f.id), true);
        if (p) esquecerChaveDaTroca(f.id, p.ok || ["NADA_A_RECUPERAR", "FESTA_INDISPONIVEL", "FESTA_TROCADA"].includes(codigoDe(p) ?? ""));
        if (p?.ok) { r = p; break; }
      }
    }
    if (r) esquecerChaveDaTroca(id, r.ok || ["FESTA_INDISPONIVEL", "FESTA_TROCADA"].includes(codigoDe(r) ?? ""));
    if (r?.ok) { window.location.replace(base); return; }
    if (["SESSAO_ENCERRADA", "FESTA_TROCADA"].includes(codigoDe(r) ?? "")) { window.location.replace(base); return; }
    setTrocando(null);
    setErro(r?.json?.erro ?? "Não foi possível trocar de festa agora. Tente novamente.");
  }
  return (
    <section className={styles.festas} aria-label="Suas festas neste buffet">
      <p className={styles.festasTitulo}>Suas festas neste buffet</p>
      <div className={styles.abas}>
        {festas.map((f) => f.atual && consulta ? (
          <a key={f.id} className={styles.aba} href={base}>
            {f.aniversariante ? `${f.aniversariante} · ${dataCurta(f.data)}` : dataCurta(f.data)}
          </a>
        ) : (
          <button
            key={f.id}
            type="button"
            className={f.atual && !consulta ? `${styles.aba} ${styles.abaAtiva}` : styles.aba}
            aria-current={f.atual && !consulta ? "true" : undefined}
            aria-disabled={trocando !== null ? "true" : undefined}
            onClick={() => {
              if (trocando !== null) return;
              if (f.atual) return;
              void trocar(f.id);
            }}
          >
            {f.aniversariante ? `${f.aniversariante} · ${dataCurta(f.data)}` : dataCurta(f.data)}
          </button>
        ))}
      </div>
      {passadas.length ? (
        <>
          <p className={styles.festasTitulo}>Festas anteriores</p>
          <div className={styles.abas}>
            {passadas.map((f) => (
              <a
                key={f.id}
                className={consulta === f.id ? `${styles.aba} ${styles.abaAtiva}` : styles.aba}
                aria-current={consulta === f.id ? "true" : undefined}
                aria-disabled={trocando !== null ? "true" : undefined}
                onClick={(e) => { if (trocando !== null) e.preventDefault(); }}
                href={`${base}?festa=${encodeURIComponent(f.id)}`}
              >
                {f.aniversariante ? `${f.aniversariante} · ${dataCurta(f.data)}` : dataCurta(f.data)}
              </a>
            ))}
          </div>
        </>
      ) : null}
      <p className={styles.festasAviso} role="status" aria-live="polite">{trocando ? "Abrindo a festa…" : ""}</p>
      {erro ? <p className={styles.erro} role="alert">{erro}</p> : null}
    </section>
  );
}
