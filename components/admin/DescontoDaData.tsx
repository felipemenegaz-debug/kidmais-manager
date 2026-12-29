'use client';
import Link from 'next/link';
import { useState } from 'react';
import { enviarMarketing, useMarketing } from '@/components/admin/marketing/comum';
import { TETO_DESCONTO_DIA, textoPercentual } from '@/lib/comercial/descontos-dia';
import type { DescontoDeData, EstadoDescontosData } from '@/lib/comercial/descontos-data-admin';
import { PACOTES_CONTRATAVEIS_V1 } from '@/lib/comercial/pacotes-v1';
import styles from './AdminDisponibilidade.module.css';

export const URL_DESCONTO_DATA = '/api/admin/configuracoes/descontos/data';
const dataBr = (iso: string) => iso.split('-').reverse().join('/');
/** Id do pacote na Agenda → código do banco: a dona usa os ids antigos ("essencial"); os demais já são o código. */
const codigoDoPacote = (id: string) => PACOTES_CONTRATAVEIS_V1.find((p) => p.id === id)?.codigo ?? id;

type Alvo = { data: string; pacote: string; pacoteNome: string; configuracaoId: string; horarioNome: string; unidadeId: string };

/**
 * "Desconto desta data" na Agenda (28/12/2026): o percentual TOTAL do pacote naquela data e horário. É a mesma regra que
 * aparece em Configurações › Descontos e formas de pagamento e que a cotação cobra. Só a Gestão lê e grava (servidor).
 */
export default function DescontoDaData({ alvo, aoMudar }: { alvo: Alvo; aoMudar: () => Promise<unknown> | void }) {
  const { dados, falha, carregando, recarregar, setDados } = useMarketing<EstadoDescontosData>(URL_DESCONTO_DATA);
  const [aviso, setAviso] = useState<{ de: string; tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const chave = `${alvo.data}|${alvo.pacote}|${alvo.configuracaoId}`;
  if (dados && alvo.data < dados.hoje) return null;
  // Quem não é da Gestão não define desconto (403): nada aparece, nem durante a carga. A data continua mostrando o que vale.
  if (!dados && (carregando || falha?.status === 403)) return null;
  const codigo = codigoDoPacote(alvo.pacote);
  const atual = dados?.descontos.find((d) => d.data === alvo.data && d.configuracaoId === alvo.configuracaoId && d.pacoteCodigo === codigo) ?? null;
  return <section className={styles.descontoData} aria-labelledby="desconto-data-titulo">
    <h3 id="desconto-data-titulo">Desconto desta data</h3>
    {!dados && falha && <p className={styles.helpText} role="alert">{falha.mensagem} <button type="button" className={styles.descontoDataLink} onClick={recarregar}>Tentar de novo</button></p>}
    {dados && <Formulario key={`${chave}|${atual?.id ?? ''}`} alvo={alvo} codigo={codigo} atual={atual} limparAviso={() => setAviso(null)}
      aoFalhar={(texto) => setAviso({ de: chave, tipo: 'erro', texto })}
      aoSalvar={async (novo, texto) => { setDados(novo); setAviso({ de: chave, tipo: 'ok', texto }); await aoMudar(); }} />}
    <div aria-live="polite">{aviso?.de === chave && <p className={aviso.tipo === 'ok' ? styles.descontoDataOk : styles.descontoDataErro} role={aviso.tipo === 'erro' ? 'alert' : undefined}>{aviso.texto}</p>}</div>
    <p className={styles.helpText}>Veja todos em <Link className={styles.descontoDataLink} href="/admin/configuracoes/descontos">Descontos e formas de pagamento</Link>.</p>
  </section>;
}

function Formulario({ alvo, codigo, atual, aoSalvar, aoFalhar, limparAviso }: {
  alvo: Alvo; codigo: string; atual: DescontoDeData | null; aoSalvar: (e: EstadoDescontosData, texto: string) => Promise<void>;
  aoFalhar: (texto: string) => void; limparAviso: () => void;
}) {
  const [percentual, setPercentual] = useState(atual ? String(atual.percentual) : '');
  // O texto automático cita o percentual: fica fora do campo, para não continuar dizendo o valor antigo.
  const [titulo, setTitulo] = useState(atual && atual.titulo !== `${atual.percentual}% de desconto nesta data` ? atual.titulo ?? '' : '');
  const [enviando, setEnviando] = useState(false);
  const n = Number(percentual);
  const valido = percentual.trim() !== '' && Number.isInteger(n) && n >= 1 && n <= TETO_DESCONTO_DIA;
  const onde = `${alvo.pacoteNome}, ${dataBr(alvo.data)}, ${alvo.horarioNome}`;

  async function enviar(corpo: Record<string, unknown>, texto: string) {
    if (enviando) return;
    setEnviando(true);
    limparAviso();
    try {
      await aoSalvar(await enviarMarketing<EstadoDescontosData>(URL_DESCONTO_DATA, corpo), texto);
    } catch (e) {
      aoFalhar(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setEnviando(false);
    }
  }
  const salvar = () => valido && enviar({
    acao: 'salvar', data: alvo.data, pacoteCodigo: codigo, configuracaoId: alvo.configuracaoId, unidadeId: alvo.unidadeId || null, percentual: n,
    titulo: titulo.trim() || null,
  }, `${n}% de desconto salvo para ${onde}.`);

  return <form onSubmit={(e) => { e.preventDefault(); void salvar(); }} noValidate aria-busy={enviando}>
    <label className={styles.discountField} htmlFor="desconto-data-pct">
      <span>Desconto total no pacote</span>
      <div>
        <input id="desconto-data-pct" type="number" inputMode="numeric" min={1} max={TETO_DESCONTO_DIA} step={1} placeholder="Ex.: 20" value={percentual} readOnly={enviando}
          aria-invalid={percentual !== '' && !valido ? true : undefined} aria-describedby="desconto-data-ajuda"
          onChange={(e) => { setPercentual(e.target.value); limparAviso(); }} />
        <b>%</b>
      </div>
    </label>
    <label className={styles.motivo} htmlFor="desconto-data-titulo-cliente">
      <span>Texto para o cliente (opcional)</span>
      <input id="desconto-data-titulo-cliente" maxLength={80} placeholder="Ex.: Data especial" value={titulo} readOnly={enviando} onChange={(e) => { setTitulo(e.target.value); limparAviso(); }} />
    </label>
    <p id="desconto-data-ajuda" className={percentual !== '' && !valido ? styles.descontoDataErro : styles.helpText}>
      {percentual !== '' && !valido ? `Use um número inteiro de 1 a ${TETO_DESCONTO_DIA}.`
        : <>{valido ? <>O pacote sai com <b>{textoPercentual(n)}%</b> de desconto. </> : null}Vale só para {onde}. Fica no lugar do desconto do dia da semana e das promoções, sem somar. O desconto do Pix continua valendo à parte.</>}
    </p>
    <button type="submit" className={styles.descontoDataSalvar} disabled={!valido || enviando}>{enviando ? 'Salvando…' : atual ? 'Salvar novo desconto' : 'Aplicar desconto nesta data'}</button>
    {atual && <button type="button" className={styles.descontoDataRemover} disabled={enviando}
      onClick={() => void enviar({ acao: 'remover', id: atual.id }, 'Desconto desta data removido. Voltam a valer o desconto do dia da semana e as promoções.')}>Remover desconto desta data</button>}
  </form>;
}
