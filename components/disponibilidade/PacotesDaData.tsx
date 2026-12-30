import { useMemo, useRef, useState } from "react";
import { numeroParaMoeda } from "@/components/fechamento/calculos";
import { PACOTES_FECHAMENTO_V1 } from "@/components/fechamento/data";
import { origemDescontoCartao, pacotesExibidos, type FatosPacote } from "@/components/fechamento/pacotes-tela";
import type { DisponibilidadeDataPublica } from "@/lib/disponibilidade/services/models";
import { ajustesDoInicio, botaoDoInicio, inicioEscolhido, pacotesDaData, pacotesVisiveis, type InicioDoPacote, type PacoteDaData } from "./pacotes-da-data";
import { pacoteNoPix, type PixAvista } from "./desconto-tela";
import { textoPercentual } from "@/lib/comercial/descontos-dia";
import styles from "./DisponibilidadePublica.module.css";

export type OpcoesDaData = { fatos: FatosPacote; porDuracao: Record<number, DisponibilidadeDataPublica> };
type Escolha = { pacote: string; inicio: string; configuracaoId?: string };

/**
 * Pacotes da data com o preço para os convidados e os inícios possíveis (D-AG-1). Um toque no horário escolhe os dois;
 * depois disso, o resumo com o botão acompanha a rolagem. A escolha só vale se a data ainda a oferece (`inicioEscolhido`).
 */
export default function PacotesDaData({ dia, opcoes, porData, kidmais, convidados, hoje, escolha, onEscolher, onIrParaData, formatarData, contato, pix = null, indo, comSaloes, onContinuar }: {
  dia: DisponibilidadeDataPublica;
  opcoes: OpcoesDaData;
  porData: Record<string, DisponibilidadeDataPublica>;
  kidmais: boolean;
  convidados: number;
  hoje: string;
  escolha: Escolha | null;
  onEscolher: (escolha: Escolha) => void;
  onIrParaData: (data: string) => void;
  formatarData: (data: string) => string;
  contato: string | null | undefined;
  /** Desconto do Pix à vista da empresa: cada cartão mostra o valor com ele. */
  pix?: PixAvista | null;
  indo: boolean;
  /** Endereço de buffet: a tela de salões pode vir antes dos extras. */
  comSaloes: boolean;
  onContinuar: (pacote: string, inicio: InicioDoPacote) => void;
}) {
  const [verTodos, setVerTodos] = useState(false);
  const lista = useRef<HTMLUListElement>(null);
  const { atendem, naoAtendem, diaDoPacote } = useMemo(() => {
    const diaDoPacote = (codigo: string) => opcoes.porDuracao[opcoes.fatos[codigo]?.duracaoMinutos ?? 0] ?? dia;
    const exibidos = pacotesExibidos(kidmais, PACOTES_FECHAMENTO_V1, opcoes.fatos) ?? [];
    return { ...pacotesDaData({ exibidos, fatos: opcoes.fatos, dia, diaDoPacote, porData, kidmais, convidados, hoje }), diaDoPacote };
  }, [opcoes, dia, porData, kidmais, convidados, hoje]);

  const pacote = atendem.find((p) => p.codigo === escolha?.pacote);
  const inicio = escolha ? inicioEscolhido(pacote && diaDoPacote(pacote.codigo), pacote, escolha) : null;
  const visiveis = pacotesVisiveis(atendem, verTodos, inicio ? pacote?.codigo : undefined);
  const escolher = (p: PacoteDaData, i: InicioDoPacote) => onEscolher({ pacote: p.codigo, inicio: i.inicio, configuracaoId: i.configuracaoId });
  // O botão "Ver mais" some ao ser tocado: o foco segue para o primeiro pacote revelado.
  const mostrarTodos = () => {
    const jaVisiveis = new Set(visiveis.map((p) => p.codigo));
    const posicao = atendem.findIndex((p) => !jaVisiveis.has(p.codigo));
    setVerTodos(true);
    requestAnimationFrame(() => lista.current?.children[posicao]?.querySelector("h3")?.focus());
  };

  const cartao = (p: PacoteDaData) => {
    const selecionado = inicio && p.codigo === pacote?.codigo ? inicio : null;
    const preco = (selecionado ?? p.inicios.find((i) => i.preco.liquido === p.menorPreco)!).preco;
    const noPix = pacoteNoPix(preco, pix);
    const ajustes = selecionado ? ajustesDoInicio(diaDoPacote(p.codigo), p.codigo, selecionado, p.inicios) : [];
    return (
      <li key={p.codigo} className={`${styles.packageOption} ${selecionado ? styles.packageOptionSelected : ""}`}>
        <div className={styles.packageHead}>
          <div>
            <h3 tabIndex={-1}>{p.nome}</h3>
            {p.destaque ? <span className={styles.packageTag}>{p.destaque}</span> : null}
          </div>
          <div className={styles.packagePrice}>
            {preco.percentual > 0 ? <s><span className={styles.srOnly}>Valor de tabela: </span>{numeroParaMoeda(preco.base)}</s> : null}
            <strong>{!selecionado && p.precoVaria ? <small>a partir de </small> : null}{numeroParaMoeda(preco.liquido)}</strong>
          </div>
        </div>
        <p className={styles.packageNote}>
          {preco.faturados > convidados ? `Cobrança mínima de ${preco.faturados} convidados` : `Para ${preco.faturados} convidados`}
          {preco.percentual > 0 ? ` · ${origemDescontoCartao(preco)}` : ""}
        </p>
        {noPix ? <p className={styles.packagePix}>À vista no Pix: <strong>{!selecionado && p.precoVaria ? "a partir de " : ""}{numeroParaMoeda(noPix.valor)}</strong> ({textoPercentual(noPix.pontos)}% de desconto)</p> : null}
        {p.descricao ? <p className={styles.packageDescription}>{p.descricao}</p> : null}
        {p.livre ? (
          <label className={styles.freeStart}>
            <span>Hora de início</span>
            <select
              value={selecionado?.inicio ?? ""}
              onChange={(e) => { const i = p.inicios.find((x) => x.inicio === e.target.value); if (i) escolher(p, i); }}
            >
              <option value="" disabled>Escolha a hora</option>
              {p.inicios.map((i) => <option key={i.inicio} value={i.inicio}>{i.inicio}</option>)}
            </select>
          </label>
        ) : (
          <div className={styles.startList} role="group" aria-label={`Horários de início, ${p.nome}`}>
            {p.inicios.map((padrao) => {
              // Com o início ajustado, o botão mostra a hora que vale.
              const marcado = selecionado !== null && botaoDoInicio(p.inicios, selecionado) === padrao;
              const i = marcado ? selecionado! : padrao;
              return (
                <button
                  type="button"
                  key={padrao.inicio}
                  className={styles.startButton}
                  aria-pressed={marcado}
                  aria-label={`${p.nome}, início às ${i.inicio}, ${numeroParaMoeda(i.preco.liquido)}`}
                  onClick={() => escolher(p, i)}
                >
                  {i.inicio}
                  {p.precoVaria ? <small>{numeroParaMoeda(i.preco.liquido)}</small> : null}
                </button>
              );
            })}
          </div>
        )}
        {ajustes.length ? (
          <div className={styles.adjust} role="group" aria-label="Ajustar o início em até 30 minutos">
            <span>Prefere um pouco antes ou depois?</span>
            <div>
              {ajustes.map((i) => (
                <button type="button" key={i.inicio} aria-pressed={i.inicio === selecionado?.inicio} onClick={() => escolher(p, i)}>{i.inicio}</button>
              ))}
            </div>
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <section className={styles.selectionStep} aria-labelledby="pacotes-titulo">
      <div className={styles.stepHeading}>
        <span>3</span>
        <div>
          <h2 id="pacotes-titulo">Escolha o pacote e o horário</h2>
          <small role="status">{atendem.length === 1 ? "1 pacote disponível" : `${atendem.length} pacotes disponíveis`} nesta data para {convidados} convidados.</small>
        </div>
      </div>

      {atendem.length ? <ul className={styles.packageList} ref={lista}>{visiveis.map(cartao)}</ul> : (
        <div className={styles.noFit}>
          <strong>Nenhum pacote com preço publicado nesta data. Escolha outra data ou fale com o buffet.</strong>
          {contato ? <a href={contato} target="_blank" rel="noreferrer">Falar com o buffet</a> : null}
        </div>
      )}

      {visiveis.length < atendem.length ? (
        <button type="button" className={styles.moreButton} onClick={mostrarTodos}>
          {atendem.length - visiveis.length === 1 ? "Ver mais 1 pacote" : `Ver mais ${atendem.length - visiveis.length} pacotes`}
        </button>
      ) : null}

      {naoAtendem.length ? (
        <details className={styles.otherPackages}>
          <summary>{naoAtendem.length === 1 ? "1 pacote fora desta data" : `${naoAtendem.length} pacotes fora desta data`}</summary>
          <ul>
            {naoAtendem.map((p) => (
              <li key={p.codigo}>
                <strong>{p.nome}</strong>
                <span>{p.motivo}</span>
                {p.proximaData ? <button type="button" onClick={() => onIrParaData(p.proximaData!)}>Ver {formatarData(p.proximaData)}</button> : null}
                {p.sobConsulta && contato ? <a href={contato} target="_blank" rel="noreferrer">Falar com o buffet</a> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {atendem.length ? <div className={`${styles.bookingBar} ${inicio ? styles.bookingBarReady : ""}`}>
        <div aria-live="polite">
          {inicio && pacote ? <>
            <strong>{pacote.nome} · {numeroParaMoeda(inicio.preco.liquido)}</strong>
            <span>{inicio.inicio} às {inicio.fim}</span>
          </> : <span>Toque em um horário para escolher o pacote.</span>}
        </div>
        <button
          type="button"
          className={styles.continueButton}
          disabled={!inicio || !pacote || indo}
          aria-busy={indo || undefined}
          onClick={() => { if (inicio && pacote) onContinuar(pacote.codigo, inicio); }}
        >
          {indo ? "Abrindo…" : comSaloes ? "Continuar →" : "Continuar para extras →"}
        </button>
      </div> : null}
      <p className={styles.reservationNote}>A data só fica reservada depois da contratação.</p>
    </section>
  );
}
