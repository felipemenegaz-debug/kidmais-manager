'use client';
import { useState } from 'react';
import { calcularTotalPagamento, numeroParaMoeda } from '@/components/fechamento/calculos';
import { EstadoCarga, enviarMarketing, useMarketing } from '@/components/admin/marketing/comum';
import type { RegrasPagamento } from '@/lib/comercial/regras-pagamento';
import type { CamposPromocao, EstadoPromocoes, PromocaoAdmin, SituacaoPromocao } from '@/lib/comercial/promocoes-pagamento-admin';
import styles from './descontos-pagamento.module.css';

const URL_API = '/api/admin/configuracoes/descontos/promocoes';
/** Mesmos limites do servidor (TETO_PROMOCAO_PERCENTUAL e MAX_DIAS_PROMOCAO em lib/comercial/promocoes-pagamento-admin.ts). */
export const TETO_PROMOCAO = 50;
export const MAX_DIAS = 366;
const EXEMPLO = 5000;

type Instalada = Extract<EstadoPromocoes, { instalada: true }>;
type Aviso = { tipo: 'ok' | 'erro'; texto: string };
export type RascunhoPromocao = { nome: string; inicio: string; fim: string; pixAvista: string; pixParcelado: string; cartao: string };
type Chave = keyof RascunhoPromocao;

const ROTULO_SITUACAO: Record<SituacaoPromocao, string> = { AGENDADA: 'Agendada', VIGENTE: 'Valendo hoje', ENCERRADA: 'Encerrada', DESATIVADA: 'Desativada' };
const dataBr = (iso: string) => iso.split('-').reverse().join('/');
const diasEntre = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export function rascunhoVazio(hoje: string, normais: RegrasPagamento): RascunhoPromocao {
  return { nome: '', inicio: hoje, fim: hoje, pixAvista: String(normais.pixAvistaPercentual), pixParcelado: String(normais.pixParceladoPercentual), cartao: String(normais.cartaoPercentual ?? 0) };
}
const rascunhoDa = (p: PromocaoAdmin): RascunhoPromocao => ({
  nome: p.nome, inicio: p.inicio, fim: p.fim, pixAvista: String(p.pixAvistaPercentual), pixParcelado: String(p.pixParceladoPercentual), cartao: String(p.cartaoPercentual),
});

/**
 * Mesmas regras do servidor (validarPedidoPromocao e salvarPromocaoAdmin); o servidor continua sendo quem decide.
 * `inicioTravado`: promoção que já começou mantém o início.
 */
export function conferirPromocao(r: RascunhoPromocao, hoje: string, inicioTravado: string | null): { campos: CamposPromocao | null; erros: Partial<Record<Chave, string>> } {
  const erros: Partial<Record<Chave, string>> = {};
  const pct = (v: string, chave: Chave) => {
    const t = v.trim();
    const n = Number(t);
    if (t === '' || !Number.isFinite(n)) erros[chave] = `Informe o desconto (0 a ${TETO_PROMOCAO}).`;
    else if (!Number.isInteger(n)) erros[chave] = 'Use número inteiro, sem casas decimais.';
    else if (n < 0) erros[chave] = 'O desconto não pode ser negativo.';
    else if (n > TETO_PROMOCAO) erros[chave] = `Passa do limite de ${TETO_PROMOCAO}%. Confira se não houve erro de digitação.`;
    return n;
  };
  const nome = r.nome.replace(/\s+/g, ' ').trim();
  // Pontos de código, como o servidor e o char_length do banco (Astra r1 P3: "🎉A" tem 2 caracteres, não 3).
  if ([...nome].length < 3 || [...nome].length > 80) erros.nome = 'Dê um nome de 3 a 80 letras (ex.: Black Friday).';
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!iso.test(r.inicio)) erros.inicio = 'Informe a data de início.';
  else if (inicioTravado !== null && r.inicio !== inicioTravado) erros.inicio = 'A promoção já começou: a data de início não muda.';
  else if (inicioTravado === null && r.inicio < hoje) erros.inicio = 'A promoção não pode começar antes de hoje.';
  if (!iso.test(r.fim)) erros.fim = 'Informe a data de fim.';
  else if (r.fim < hoje) erros.fim = 'O fim não pode ser antes de hoje.';
  else if (iso.test(r.inicio) && r.fim < r.inicio) erros.fim = 'O fim não pode ser antes do início.';
  else if (iso.test(r.inicio) && diasEntre(r.inicio, r.fim) + 1 > MAX_DIAS) erros.fim = `A promoção pode durar no máximo ${MAX_DIAS} dias.`;
  const pixAvistaPercentual = pct(r.pixAvista, 'pixAvista');
  const pixParceladoPercentual = pct(r.pixParcelado, 'pixParcelado');
  const cartaoPercentual = pct(r.cartao, 'cartao');
  if (!erros.pixAvista && !erros.pixParcelado && !erros.cartao && pixAvistaPercentual + pixParceladoPercentual + cartaoPercentual === 0)
    erros.cartao = 'A promoção precisa de desconto em pelo menos uma forma de pagamento.';
  return {
    campos: Object.keys(erros).length ? null : { nome, inicio: r.inicio, fim: r.fim, pixAvistaPercentual, pixParceladoPercentual, cartaoPercentual },
    erros,
  };
}

const resumo = (p: { pixAvistaPercentual: number; pixParceladoPercentual: number; cartaoPercentual: number }) =>
  `Pix à vista ${p.pixAvistaPercentual}% · Pix parcelado ${p.pixParceladoPercentual}% · cartão ${p.cartaoPercentual}%`;

/** Seção "Promoções" (migration 153): cadastro com período; no período, o percentual da promoção substitui o normal. */
export default function PromocoesPagamento({ numero, aoMudar }: { numero: number; aoMudar?: () => void }) {
  const { dados, falha, carregando, recarregar, setDados } = useMarketing<EstadoPromocoes>(URL_API);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  // null = criando; id = editando essa promoção. A chave do formulário recria o rascunho ao trocar.
  const [editando, setEditando] = useState<string | null>(null);
  const [desativando, setDesativando] = useState<string | null>(null);
  return <section className={styles.cartao} aria-labelledby="desc-promo">
    <h2 id="desc-promo">{numero}. Promoções</h2>
    <EstadoCarga carregando={carregando && !dados} falha={falha} aoTentar={recarregar} />
    {dados && !dados.instalada && <p className={styles.muted} role="status">As promoções dependem de uma atualização do sistema que ainda não foi instalada aqui. Nada pode ser salvo por enquanto.</p>}
    {dados && dados.instalada && <>
      <p className={styles.muted}>
        Uma promoção tem começo e fim. Nesses dias, o desconto dela <b>substitui</b> o desconto normal da forma de pagamento (não soma).
        Vale a data em que o cliente fecha, não a data da festa. O desconto por dia da semana continua valendo antes, sobre o pacote.
      </p>
      <Lista estado={dados} editando={editando} desativando={desativando}
        aoEditar={(id) => { setEditando(id); setAviso(null); }}
        aoDesativar={async (p) => {
          if (desativando) return;
          setDesativando(p.id);
          setAviso(null);
          try {
            setDados(await enviarMarketing<EstadoPromocoes>(URL_API, { acao: 'desativar', id: p.id, versao: p.versao }));
            if (editando === p.id) setEditando(null);
            aoMudar?.();
            setAviso({ tipo: 'ok', texto: `“${p.nome}” desativada. Fechamentos novos voltam ao desconto normal; os já feitos não mudam.` });
          } catch (e) {
            setAviso({ tipo: 'erro', texto: e instanceof Error ? e.message : 'Não foi possível desativar.' });
          } finally {
            setDesativando(null);
          }
        }} />
      <FormularioPromocao key={`${editando ?? 'nova'}-${dados.promocoes.find((p) => p.id === editando)?.versao ?? ''}`} estado={dados}
        promocao={dados.promocoes.find((p) => p.id === editando) ?? null}
        aoCancelar={() => { setEditando(null); setAviso(null); }}
        aoSalvar={(novo, texto) => { setDados(novo); setEditando(null); setAviso({ tipo: 'ok', texto }); aoMudar?.(); }}
        aoFalhar={(texto) => setAviso({ tipo: 'erro', texto })} limparAviso={() => setAviso(null)} />
      <div aria-live="polite">{aviso && <p className={aviso.tipo === 'ok' ? styles.ok : styles.erro} role={aviso.tipo === 'erro' ? 'alert' : undefined}>{aviso.texto}</p>}</div>
    </>}
  </section>;
}

function Lista({ estado, editando, desativando, aoEditar, aoDesativar }: {
  estado: Instalada; editando: string | null; desativando: string | null; aoEditar: (id: string) => void; aoDesativar: (p: PromocaoAdmin) => void;
}) {
  if (estado.promocoes.length === 0) return <p className={styles.muted}>Nenhuma promoção cadastrada.</p>;
  return <ul className={styles.lista} aria-label="Promoções cadastradas">
    {estado.promocoes.map((p) => {
      const mutavel = p.situacao === 'AGENDADA' || p.situacao === 'VIGENTE';
      return <li key={p.id}>
        <span><b>{p.nome}</b> · {dataBr(p.inicio)} a {dataBr(p.fim)} · <small>{ROTULO_SITUACAO[p.situacao]}</small></span>
        <span>
          {resumo(p)}
          {mutavel && <>
            {' '}<button type="button" className={styles.chip} disabled={editando === p.id || desativando !== null} onClick={() => aoEditar(p.id)}>Editar</button>
            {' '}<button type="button" className={styles.chip} disabled={desativando !== null} onClick={() => aoDesativar(p)}>{desativando === p.id ? 'Desativando…' : 'Desativar'}</button>
          </>}
        </span>
      </li>;
    })}
  </ul>;
}

function FormularioPromocao({ estado, promocao, aoCancelar, aoSalvar, aoFalhar, limparAviso }: {
  estado: Instalada; promocao: PromocaoAdmin | null; aoCancelar: () => void; aoSalvar: (e: EstadoPromocoes, texto: string) => void;
  aoFalhar: (texto: string) => void; limparAviso: () => void;
}) {
  const inicioTravado = promocao && promocao.inicio <= estado.hoje ? promocao.inicio : null;
  const [r, setR] = useState<RascunhoPromocao>(() => (promocao ? rascunhoDa(promocao) : rascunhoVazio(estado.hoje, estado.normais)));
  const [enviando, setEnviando] = useState(false);
  const { campos, erros } = conferirPromocao(r, estado.hoje, inicioTravado);
  const n = estado.normais;

  async function salvar() {
    if (!campos || enviando) return;
    setEnviando(true);
    limparAviso();
    try {
      const corpo = promocao ? { acao: 'editar', id: promocao.id, versao: promocao.versao, ...campos } : { acao: 'criar', ...campos };
      const novo = await enviarMarketing<EstadoPromocoes>(URL_API, corpo);
      aoSalvar(novo, `“${campos.nome}” salva. Vale para fechamentos de ${dataBr(campos.inicio)} a ${dataBr(campos.fim)}; os já feitos não mudam.`);
    } catch (e) {
      aoFalhar(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setEnviando(false);
    }
  }

  const campo = (chave: Chave, rotulo: string, tipo: 'pct' | 'data' | 'texto', extra: { min?: string; readOnly?: boolean } = {}) => <label className={styles.campo} htmlFor={`promo-${chave}`}>
    {rotulo}
    <input id={`promo-${chave}`}
      {...(tipo === 'pct' ? { type: 'number', inputMode: 'numeric' as const, min: 0, max: TETO_PROMOCAO, step: 1 } : tipo === 'data' ? { type: 'date', min: extra.min } : { type: 'text', maxLength: 160 })}
      readOnly={enviando || extra.readOnly} value={r[chave]} aria-invalid={erros[chave] ? true : undefined} aria-describedby={erros[chave] ? `promo-${chave}-erro` : undefined}
      onChange={(e) => { setR((a) => ({ ...a, [chave]: e.target.value })); limparAviso(); }} />
    {erros[chave] && <span className={styles.erroCampo} id={`promo-${chave}-erro`}>{erros[chave]}</span>}
  </label>;

  const previa = (titulo: string, forma: 'pix_avista' | 'pix_parcelado' | 'cartao_cielo', normal: number, promo: number | null) => {
    const comPromo: RegrasPagamento = { ...n, pixAvistaPercentual: promo ?? 0, pixParceladoPercentual: promo ?? 0, cartaoPercentual: promo ?? 0 };
    return <li className={styles.forma}>
      <strong>{titulo}</strong>
      <span>normal {normal}% → promoção {promo === null ? '—' : `${promo}%`}</span>
      <b>{promo === null ? '—' : numeroParaMoeda(calcularTotalPagamento(EXEMPLO, forma, comPromo).total)}</b>
    </li>;
  };

  return <form onSubmit={(e) => { e.preventDefault(); void salvar(); }} noValidate aria-busy={enviando}>
    <h3 className={styles.subtitulo}>{promocao ? `Editar “${promocao.nome}”` : 'Nova promoção'}</h3>
    <div className={styles.campos}>
      {campo('nome', 'Nome que o cliente vê', 'texto')}
      {campo('inicio', 'Começa em', 'data', { min: estado.hoje, readOnly: inicioTravado !== null })}
      {campo('fim', 'Termina em (inclusive)', 'data', { min: estado.hoje })}
    </div>
    <div className={styles.campos}>
      {campo('pixAvista', 'Pix à vista (%)', 'pct')}
      {campo('pixParcelado', 'Pix parcelado (%)', 'pct')}
      {campo('cartao', `${n.cartaoRotulo} (%)`, 'pct')}
    </div>
    <p className={styles.muted}>Exemplo com uma festa de <b>{numeroParaMoeda(EXEMPLO)}</b>, durante a promoção:</p>
    <ul className={styles.formas}>
      {previa('Pix à vista', 'pix_avista', n.pixAvistaPercentual, erros.pixAvista ? null : Number(r.pixAvista))}
      {previa('Pix parcelado', 'pix_parcelado', n.pixParceladoPercentual, erros.pixParcelado ? null : Number(r.pixParcelado))}
      {previa(n.cartaoRotulo, 'cartao_cielo', n.cartaoPercentual ?? 0, erros.cartao ? null : Number(r.cartao))}
    </ul>
    <p className={styles.muted}>O limite é {TETO_PROMOCAO}% por forma. Só uma promoção por vez: os períodos não podem se cruzar.</p>
    <div className={styles.acoes}>
      <button type="submit" className={styles.primario} disabled={!campos || enviando}>{enviando ? 'Salvando…' : promocao ? 'Salvar promoção' : 'Criar promoção'}</button>
      {promocao && <button type="button" className={styles.chip} disabled={enviando} onClick={aoCancelar}>Cancelar</button>}
      <small>Vale para fechamentos novos. Os já feitos não mudam.</small>
    </div>
  </form>;
}
