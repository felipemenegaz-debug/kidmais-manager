'use client';
import { useState, type ReactNode } from 'react';
import { dataApresentacao } from './financeiro-apresentacao';
import styles from './financeiro.module.css';

export type OrigemEstorno = { id: string; recebimento_id: string; parcela_id: string; disponivel_centavos: string; valor_bruto?: string; recebido_em?: string; meio_pagamento?: string };
export type PedidoEstorno = { origem: OrigemEstorno; valorCentavos: string; motivo: string; /** Só quando o servidor pede: vencimento da parcela que recebe o valor reaberto. */ vencimento?: string };

const MEIOS: Record<string, string> = { PIX: 'por Pix', CARTAO: 'no cartão', TRANSFERENCIA: 'por transferência', DINHEIRO: 'em dinheiro' };
const moeda = (v: string) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v) / 100);
/** Dia do recebimento em Brasília; o banco manda o horário com o fuso dele ("2026-12-23 01:30:00+00"). */
function diaRecebido(o: OrigemEstorno) {
  const instante = /[+-]\d{2}(:?\d{2})?$/.test(o.recebido_em ?? '') ? new Date(o.recebido_em!.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')) : null;
  return instante && !Number.isNaN(instante.getTime()) ? instante.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : dataApresentacao(o.recebido_em);
}
const descricao = (o: OrigemEstorno) => `Recebido em ${diaRecebido(o)}${MEIOS[o.meio_pagamento ?? ''] ? ` ${MEIOS[o.meio_pagamento!]}` : ''}`;

/**
 * Estorno em um clique com confirmação (pedido de Felipe, 23/12/2026): o valor e a descrição já vêm prontos. Com um só
 * recebimento, vai direto à confirmação; com vários, escolhe-se qual. Valor parcial e observação ficam em "Outras opções".
 * O vencimento só é perguntado quando o servidor recusa por o valor voltar fora das parcelas atuais (nada foi gravado).
 */
export default function EstornoRecebimento({ origens, ocupado, cobrancaUnica, vencimentoInicial, lerValor, aoEstornar, aoFechar, avisoVencimento }: {
  origens: OrigemEstorno[];
  ocupado: boolean;
  /** Pix à vista: o saldo inteiro fica numa cobrança só, com o vencimento confirmado. */
  cobrancaUnica: boolean;
  vencimentoInicial: string;
  /** Reais digitados para centavos; lança com a mensagem para a equipe. */
  lerValor: (texto: string) => string;
  /** true = o servidor exige um vencimento para o valor reaberto. Erro já aparece na tela de quem chama. */
  aoEstornar: (pedido: PedidoEstorno) => Promise<boolean>;
  aoFechar: () => void;
  avisoVencimento: (vencimento: string) => ReactNode;
}) {
  const disponiveis = origens.filter((o) => BigInt(o.disponivel_centavos) > 0n);
  const [escolhida, setEscolhida] = useState('');
  const [parcial, setParcial] = useState(''), [observacao, setObservacao] = useState('');
  const [pedeVencimento, setPedeVencimento] = useState(false), [vencimento, setVencimento] = useState(vencimentoInicial);
  const [erro, setErro] = useState('');
  const origem = disponiveis.length === 1 ? disponiveis[0] : disponiveis.find((o) => o.id === escolhida);

  if (!disponiveis.length) return <fieldset><legend>Estornar recebimento</legend><p>Não há recebimento para estornar neste contrato.</p><div className={styles.actions}><button type="button" onClick={aoFechar}>Fechar</button></div></fieldset>;
  if (!origem) return <fieldset disabled={ocupado}><legend>Qual recebimento você quer estornar?</legend>
    <ul>{disponiveis.map((o) => <li key={o.id}><strong>{moeda(o.disponivel_centavos)}</strong> · {descricao(o)}{o.valor_bruto && disponiveis.filter((x) => x.recebimento_id === o.recebimento_id).length > 1 ? ` · parte de um recebimento de ${moeda(String(Math.round(Number(o.valor_bruto) * 100)))}` : ''}<div className={styles.actions}><button type="button" data-origem={`${o.recebimento_id}:${o.parcela_id}`} onClick={() => setEscolhida(o.id)}>Estornar {moeda(o.disponivel_centavos)}</button></div></li>)}</ul>
    <div className={styles.actions}><button type="button" onClick={aoFechar}>Fechar</button></div></fieldset>;

  let valorCentavos = origem.disponivel_centavos, valorInvalido = '';
  if (parcial.trim()) try {
    valorCentavos = lerValor(parcial);
    if (BigInt(valorCentavos) <= 0n || BigInt(valorCentavos) > BigInt(origem.disponivel_centavos)) valorInvalido = `Informe um valor entre R$ 0,01 e ${moeda(origem.disponivel_centavos)}.`;
  } catch (e) { valorInvalido = e instanceof Error ? e.message : 'Valor inválido.'; }

  async function confirmar() {
    if (valorInvalido) { setErro(valorInvalido); return; }
    if (pedeVencimento && !vencimento) { setErro('Escolha o vencimento da nova parcela.'); return; }
    setErro('');
    const motivo = observacao.trim() || `Estorno do recebimento de ${diaRecebido(origem!)}`;
    if (await aoEstornar({ origem: origem!, valorCentavos, motivo, ...(pedeVencimento ? { vencimento } : {}) })) setPedeVencimento(true);
  }

  return <fieldset disabled={ocupado}><legend>{valorInvalido ? 'Estornar recebimento' : `Estornar ${moeda(valorCentavos)}?`}</legend>
    <p>{descricao(origem)}. O valor deixa de contar como recebido neste contrato.</p>
    <p>Isto só registra o estorno aqui. Para devolver o dinheiro ao cliente, use o Asaas ou o seu banco.</p>
    {pedeVencimento && <><p role="status">Nada foi registrado ainda. {cobrancaUnica ? 'No Pix à vista, tudo o que falta pagar fica numa cobrança só. Confira o vencimento dela.' : 'Este valor não cabe nas parcelas atuais e precisa de um vencimento para voltar a ser cobrado. As outras parcelas não mudam.'}</p>
      <label>{cobrancaUnica ? 'Vencimento da cobrança única' : 'Vencimento do valor estornado'}<input type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} /></label>{avisoVencimento(vencimento)}</>}
    <details><summary>Outras opções</summary>
      <label>Estornar só uma parte (em reais)<input inputMode="decimal" placeholder="Ex.: 200,50" value={parcial} onChange={(e) => { setParcial(e.target.value); setPedeVencimento(false); setErro(''); }} /></label>
      <label>Observação (opcional)<input maxLength={1000} value={observacao} onChange={(e) => setObservacao(e.target.value)} /></label></details>
    {erro && <p role="alert" className={styles.error}>{erro}</p>}
    <div className={styles.actions}><button type="button" onClick={() => void confirmar()}>{valorInvalido ? 'Estornar' : `Estornar ${moeda(valorCentavos)}`}</button>
      <button type="button" onClick={() => { if (escolhida) { setEscolhida(''); setParcial(''); setPedeVencimento(false); setErro(''); } else aoFechar(); }}>Voltar</button></div>
  </fieldset>;
}
