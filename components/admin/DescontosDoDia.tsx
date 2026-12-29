import type { VendaDoDia } from "@/lib/comercial/oferta-intervalo";
import { descontoDoPacote, vendeNoPeriodo, type DescontoDoDia, type PartesDoDesconto } from "@/components/disponibilidade/desconto-tela";
import { descontoTotalComPix } from "@/lib/comercial/condicao-pagamento";
import { textoPercentual, type DescontosEmpresaPublicos } from "@/lib/comercial/descontos-dia";
import { promocaoDoDia, type PromocoesPublicas } from "@/lib/comercial/promocoes-pacote";
import styles from "./AdminDisponibilidade.module.css";

/** Desconto do Pix à vista da empresa; `somaDia` = soma com os outros descontos em vez de entrar depois deles. */
export type PixAvista = { percentual: number; somaDia: boolean };
export type LinhaDesconto = { rotulo: string; valor: string; total?: true };

const pct = (pontos: number) => `${textoPercentual(pontos)}%`;

/** Uma linha por origem do desconto e o total com o Pix à vista. Sem desconto nenhum, lista vazia. */
function linhas(partes: PartesDoDesconto | null, pontos: number, pix: PixAvista | null, ate: boolean, nomes: { promocao: string; total: string }): LinhaDesconto[] {
  const percentualPix = pix?.percentual ?? 0;
  const itens: LinhaDesconto[] = [];
  if (partes?.dia) itens.push({ rotulo: "Dia da semana", valor: pct(partes.dia) });
  if (partes?.data) itens.push({ rotulo: "Desta data", valor: pct(partes.data) });
  if (partes?.promocao) itens.push({ rotulo: nomes.promocao, valor: pct(partes.promocao) });
  if (percentualPix > 0) itens.push({ rotulo: "Pix à vista", valor: pct(percentualPix) });
  if (!itens.length) return [];
  return [...itens, { rotulo: nomes.total, valor: `${ate ? "até " : ""}${pct(descontoTotalComPix(pontos, percentualPix, pix?.somaDia === true))}`, total: true }];
}

/** O que aparece dentro de cada dia do calendário: a composição do maior desconto, o mesmo do selo. */
export function linhasDoDia(desconto: DescontoDoDia | null, pix: PixAvista | null): LinhaDesconto[] {
  return linhas(desconto?.partes ?? null, desconto?.pontos ?? 0, pix, desconto?.ate ?? false, { promocao: "Promoção", total: "Total" });
}

type Props = {
  data: string; configuracaoId: string; horarioNome: string; pacoteId: string; pacotes: readonly { id: string; nome: string }[];
  descontos: DescontosEmpresaPublicos; promocoes?: PromocoesPublicas | null; pix: PixAvista | null;
  venda: VendaDoDia | undefined;
};

/** Painel da data: os descontos do pacote escolhido, um por linha, e o total de cada um dos outros pacotes. */
export function DescontosDoDia({ data, configuracaoId, horarioNome, pacoteId, pacotes, descontos, promocoes, pix, venda }: Props) {
  const periodo = venda?.periodos.find((p) => p.configuracaoId === configuracaoId);
  const aVenda = (id: string) => !periodo || (periodo.status === "DISPONIVEL" && vendeNoPeriodo(periodo)(id));
  const promocao = promocoes ? promocaoDoDia(promocoes.lista, data, promocoes.hoje) : null;
  const doPacote = (id: string) => descontoDoPacote(descontos[id] ?? [], data, configuracaoId, promocao);
  const percentualPix = pix?.percentual ?? 0;
  const atual = doPacote(pacoteId);
  const itens = linhas(atual.partes, atual.pontos, pix, false, { promocao: `Promoção ${promocao?.nome ?? ""}`.trim(), total: percentualPix > 0 ? "Total pagando à vista no Pix" : "Total" });
  const outros = pacotes.filter((p) => p.id !== pacoteId).map((p) => ({ ...p, pontos: doPacote(p.id).pontos }));
  const total = (pontos: number) => descontoTotalComPix(pontos, percentualPix, pix?.somaDia === true);
  // O Pix só tem o que explicar quando há outro desconto junto.
  const pixDepois = percentualPix > 0 && atual.pontos > 0 && !pix!.somaDia;
  const limitado = atual.partes.limitado || (!!pix?.somaDia && atual.pontos > 0 && total(atual.pontos) < atual.pontos + percentualPix);
  const avisoLimite = percentualPix > 0 && pix!.somaDia
    ? atual.pontos > 50 ? "O Pix não soma: o desconto deste pacote já passa de 50%." : "Os descontos somados no pacote chegam no máximo a 50%. O que passaria disso não entra."
    : "O desconto do dia da semana somado com a promoção chega no máximo a 50%.";
  return (
    <section className={styles.descontosDoDia} aria-labelledby="descontos-do-dia-titulo">
      <h3 id="descontos-do-dia-titulo">Descontos nesta data</h3>
      <p className={styles.helpText}>{pacotes.find((p) => p.id === pacoteId)?.nome ?? "Pacote escolhido"}, {horarioNome}</p>
      {!aVenda(pacoteId) && <p className={styles.helpText}>O cliente não vê este pacote à venda neste horário. Os descontos abaixo só valem se ele for liberado.</p>}
      {itens.length === 0
        ? <p className={styles.helpText}>Sem desconto neste pacote.</p>
        : <dl>{itens.map((l) => <div key={l.rotulo} className={l.total ? styles.descontosTotal : undefined}><dt>{l.rotulo}</dt><dd>{l.valor}</dd></div>)}</dl>}
      {pixDepois && <p className={styles.helpText}>O desconto do Pix é calculado sobre o valor que já tem os outros descontos.</p>}
      {limitado && <p className={styles.helpText}>{avisoLimite}</p>}
      {atual.partes.data > 0 && promocao && <p className={styles.helpText}>A promoção {promocao.nome} não soma com o desconto colocado nesta data.</p>}
      {outros.length > 0 && <>
        <h4>Outros pacotes neste horário</h4>
        <dl>{outros.map((p) => <div key={p.id}><dt>{p.nome}</dt>{aVenda(p.id)
          ? <dd>{p.pontos > 0 ? pct(p.pontos) : "Sem desconto"}{percentualPix > 0 && <small>{pct(total(p.pontos))} à vista</small>}</dd>
          : <dd><small>Fora de venda neste horário</small></dd>}</div>)}</dl>
      </>}
    </section>
  );
}
