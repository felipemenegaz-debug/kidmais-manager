'use client';
import { useState } from 'react';
import { EstadoCarga, enviarMarketing, useMarketing } from '@/components/admin/marketing/comum';
import { DIAS_SEMANA_ISO, NOME_CURTO_DIA, rotuloDias } from '@/lib/comercial/descontos-dia';
import { normalizarDias, somarDescontos, type BasePromocao } from '@/lib/comercial/promocoes-pacote';
import type { CamposPromocao, EstadoPromocoes, PromocaoAdmin, SituacaoPromocao } from '@/lib/comercial/promocoes-pagamento-admin';
import styles from './descontos-pagamento.module.css';

const URL_API = '/api/admin/configuracoes/descontos/promocoes';
/** Mesmos limites do servidor (TETO_PROMOCAO_PERCENTUAL e MAX_DIAS_PROMOCAO em lib/comercial/promocoes-pagamento-admin.ts). */
export const TETO_PROMOCAO = 50;
export const MAX_DIAS = 366;

type Instalada = Extract<EstadoPromocoes, { instalada: true }>;
type Aviso = { tipo: 'ok' | 'erro'; texto: string };
export type RascunhoPromocao = { nome: string; inicio: string; fim: string; pacote: string; dias: number[]; base: BasePromocao };
type Chave = 'nome' | 'inicio' | 'fim' | 'pacote';

const ROTULO_SITUACAO: Record<SituacaoPromocao, string> = { AGENDADA: 'Agendada', VIGENTE: 'Valendo hoje', ENCERRADA: 'Encerrada', DESATIVADA: 'Desativada' };
const dataBr = (iso: string) => iso.split('-').reverse().join('/');
const diasEntre = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export function rascunhoVazio(hoje: string): RascunhoPromocao {
  return { nome: '', inicio: hoje, fim: hoje, pacote: '10', dias: [], base: 'festa' };
}
const rascunhoDa = (p: PromocaoAdmin): RascunhoPromocao => ({
  nome: p.nome, inicio: p.inicio, fim: p.fim, pacote: String(p.pacotePercentual), dias: p.diasSemana, base: p.base,
});

/**
 * Mesmas regras do servidor (validarPedidoPromocao e salvarPromocaoAdmin); o servidor continua sendo quem decide.
 * `inicioTravado`: promoção que já começou mantém o início.
 */
export function conferirPromocao(r: RascunhoPromocao, hoje: string, inicioTravado: string | null): { campos: CamposPromocao | null; erros: Partial<Record<Chave, string>> } {
  const erros: Partial<Record<Chave, string>> = {};
  const nome = r.nome.replace(/\s+/g, ' ').trim();
  // Pontos de código, como o servidor e o char_length do banco (Astra r1 P3: "🎉A" tem 2 caracteres, não 3).
  if ([...nome].length < 3 || [...nome].length > 80) erros.nome = 'Dê um nome de 3 a 80 letras (ex.: Natal Kids).';
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!iso.test(r.inicio)) erros.inicio = 'Informe a data de início.';
  else if (inicioTravado !== null && r.inicio !== inicioTravado) erros.inicio = 'A promoção já começou: a data de início não muda.';
  else if (inicioTravado === null && r.inicio < hoje) erros.inicio = 'A promoção não pode começar antes de hoje.';
  if (!iso.test(r.fim)) erros.fim = 'Informe a data de fim.';
  else if (r.fim < hoje) erros.fim = 'O fim não pode ser antes de hoje.';
  else if (iso.test(r.inicio) && r.fim < r.inicio) erros.fim = 'O fim não pode ser antes do início.';
  else if (iso.test(r.inicio) && diasEntre(r.inicio, r.fim) + 1 > MAX_DIAS) erros.fim = `A promoção pode durar no máximo ${MAX_DIAS} dias.`;
  const t = r.pacote.trim();
  const pct = Number(t);
  if (t === '' || !Number.isFinite(pct)) erros.pacote = `Informe o desconto (1 a ${TETO_PROMOCAO}).`;
  else if (!Number.isInteger(pct)) erros.pacote = 'Use número inteiro, sem casas decimais.';
  else if (pct < 1) erros.pacote = 'O desconto precisa ser de pelo menos 1%.';
  else if (pct > TETO_PROMOCAO) erros.pacote = `Passa do limite de ${TETO_PROMOCAO}%. Confira se não houve erro de digitação.`;
  return {
    campos: Object.keys(erros).length ? null : { nome, inicio: r.inicio, fim: r.fim, pacotePercentual: pct, diasSemana: normalizarDias(r.dias), base: r.base },
    erros,
  };
}

/**
 * Trocar o início leva o fim junto quando ele ficaria antes do início ou ainda era a mesma data (promoção de um dia só).
 * Um fim escolhido depois do início continua como está.
 */
export function comInicio(r: RascunhoPromocao, inicio: string): RascunhoPromocao {
  return { ...r, inicio, fim: inicio && (r.fim < inicio || r.fim === r.inicio) ? inicio : r.fim };
}

/** "10% no pacote · festas de 01/12/2026 a 31/12/2026 · quinta a sábado". */
export function resumoPromocao(p: Pick<CamposPromocao, 'inicio' | 'fim' | 'pacotePercentual' | 'diasSemana' | 'base'>): string {
  const periodo = p.base === 'festa' ? `festas de ${dataBr(p.inicio)} a ${dataBr(p.fim)}` : `fechando de ${dataBr(p.inicio)} a ${dataBr(p.fim)}`;
  return `${p.pacotePercentual}% no pacote · ${periodo} · ${p.diasSemana.length ? rotuloDias(p.diasSemana) : 'todos os dias'}`;
}

/** Seção "Promoções" (migrations 153 e 154): desconto no pacote por período, somado ao desconto do dia da semana. */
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
        Uma promoção dá desconto no <b>pacote</b> e <b>soma</b> com o desconto do dia da semana (ex.: 15% + 10% = 25%, até {TETO_PROMOCAO}%).
        Ela aparece no calendário de datas para o cliente. O desconto do Pix continua valendo depois, sobre o valor já com desconto.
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
            setAviso({ tipo: 'ok', texto: `“${p.nome}” desativada. Cotações novas ficam sem ela; os fechamentos já feitos não mudam.` });
          } catch (e) {
            setAviso({ tipo: 'erro', texto: e instanceof Error ? e.message : 'Não foi possível desativar.' });
          } finally {
            setDesativando(null);
          }
        }} />
      <FormularioPromocao key={`${editando ?? 'nova'}-${dados.promocoes.find((p) => p.id === editando)?.versao ?? dados.promocoes.length}`} estado={dados}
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
  // As que valem ou vão valer primeiro, com destaque; encerradas e desativadas ficam como histórico, sem botão.
  const aberta = (p: PromocaoAdmin) => p.situacao === 'AGENDADA' || p.situacao === 'VIGENTE';
  const abertas = estado.promocoes.filter(aberta);
  const passadas = estado.promocoes.filter((p) => !aberta(p));
  const item = (p: PromocaoAdmin) => <li key={p.id} className={`${aberta(p) ? '' : styles.inativa} ${editando === p.id ? styles.editando : ''}`.trim() || undefined}>
    <b className={styles.promocaoPct}>{p.modeloAntigo ? '–' : `${p.pacotePercentual}%`}</b>
    <div className={styles.promocaoTexto}>
      <strong>{p.nome}<small className={`${styles.situacao} ${aberta(p) && !p.modeloAntigo ? styles.situacaoAtiva : ''}`}>{p.modeloAntigo && aberta(p) ? 'Modelo antigo: sem efeito' : ROTULO_SITUACAO[p.situacao]}</small></strong>
      <span>{p.modeloAntigo ? `Pix e cartão, ${dataBr(p.inicio)} a ${dataBr(p.fim)}${aberta(p) ? ' (não vale mais; desative e crie uma nova)' : ''}` : resumoPromocao(p)}</span>
    </div>
    {aberta(p) && <div className={styles.promocaoAcoes}>
      {!p.modeloAntigo && <button type="button" className={styles.botao} aria-label={`Editar a promoção ${p.nome}`} disabled={editando === p.id || desativando !== null} onClick={() => aoEditar(p.id)}>{editando === p.id ? 'Editando' : 'Editar'}</button>}
      <button type="button" className={styles.botaoPerigo} aria-label={`Desativar a promoção ${p.nome}`} disabled={desativando !== null} onClick={() => aoDesativar(p)}>{desativando === p.id ? 'Desativando…' : 'Desativar'}</button>
    </div>}
  </li>;
  return <>
    <h3 className={styles.subtitulo}>Promoções criadas</h3>
    {abertas.length ? <ul className={styles.promocoes} aria-label="Promoções criadas">{abertas.map(item)}</ul> : <p className={styles.muted}>Nenhuma promoção valendo ou agendada.</p>}
    {passadas.length > 0 && <details className={styles.muted}><summary>Encerradas e desativadas ({passadas.length})</summary><ul className={styles.promocoes} aria-label="Promoções encerradas e desativadas">{passadas.map(item)}</ul></details>}
  </>;
}

function FormularioPromocao({ estado, promocao, aoCancelar, aoSalvar, aoFalhar, limparAviso }: {
  estado: Instalada; promocao: PromocaoAdmin | null; aoCancelar: () => void; aoSalvar: (e: EstadoPromocoes, texto: string) => void;
  aoFalhar: (texto: string) => void; limparAviso: () => void;
}) {
  const inicioTravado = promocao && promocao.inicio <= estado.hoje ? promocao.inicio : null;
  const [r, setR] = useState<RascunhoPromocao>(() => (promocao ? rascunhoDa(promocao) : rascunhoVazio(estado.hoje)));
  const [enviando, setEnviando] = useState(false);
  const { campos, erros } = conferirPromocao(r, estado.hoje, inicioTravado);
  const mudar = (parte: Partial<RascunhoPromocao>) => { setR((a) => ({ ...a, ...parte })); limparAviso(); };

  async function salvar() {
    if (!campos || enviando) return;
    setEnviando(true);
    limparAviso();
    try {
      const corpo = promocao ? { acao: 'editar', id: promocao.id, versao: promocao.versao, ...campos } : { acao: 'criar', ...campos };
      const novo = await enviarMarketing<EstadoPromocoes>(URL_API, corpo);
      aoSalvar(novo, `“${campos.nome}” salva: ${resumoPromocao(campos)}. Vale para cotações novas; os fechamentos já feitos não mudam.`);
    } catch (e) {
      aoFalhar(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setEnviando(false);
    }
  }

  const campo = (chave: Chave, rotulo: string, tipo: 'pct' | 'data' | 'texto', extra: { min?: string; readOnly?: boolean } = {}) => <label className={styles.campo} htmlFor={`promo-${chave}`}>
    {rotulo}
    <input id={`promo-${chave}`}
      {...(tipo === 'pct' ? { type: 'number', inputMode: 'numeric' as const, min: 1, max: TETO_PROMOCAO, step: 1 } : tipo === 'data' ? { type: 'date', min: extra.min } : { type: 'text', maxLength: 160 })}
      readOnly={enviando || extra.readOnly} value={r[chave]} aria-invalid={erros[chave] ? true : undefined} aria-describedby={erros[chave] ? `promo-${chave}-erro` : undefined}
      autoFocus={chave === 'nome' && promocao !== null}
      onChange={(e) => (chave === 'inicio' ? mudar(comInicio(r, e.target.value)) : mudar({ [chave]: e.target.value }))} />
    {erros[chave] && <span className={styles.erroCampo} id={`promo-${chave}-erro`}>{erros[chave]}</span>}
  </label>;

  const dia = estado.maiorDescontoDia;
  const pct = erros.pacote ? null : Number(r.pacote);

  return <form onSubmit={(e) => { e.preventDefault(); void salvar(); }} noValidate aria-busy={enviando}>
    <h3 className={styles.subtitulo}>{promocao ? `Editar “${promocao.nome}”` : 'Nova promoção'}</h3>
    <div className={styles.campos}>
      {campo('nome', 'Nome que o cliente vê', 'texto')}
      {campo('pacote', 'Desconto no pacote (%)', 'pct')}
    </div>
    <fieldset className={styles.grupo} disabled={enviando}>
      <legend>O período vale pela</legend>
      <div className={styles.chips}>
        {([['festa', 'Data da festa'], ['fechamento', 'Data do fechamento']] as const).map(([valor, rotulo]) => <label key={valor} className={styles.chip}>
          <input type="radio" name="promo-base" checked={r.base === valor} onChange={() => mudar({ base: valor })} />
          <span>{rotulo}</span>
        </label>)}
      </div>
    </fieldset>
    <div className={styles.campos}>
      {campo('inicio', r.base === 'festa' ? 'Festas a partir de' : 'Fechando a partir de', 'data', { min: estado.hoje, readOnly: inicioTravado !== null })}
      {campo('fim', r.base === 'festa' ? 'Festas até (inclusive)' : 'Fechando até (inclusive)', 'data', { min: r.inicio > estado.hoje ? r.inicio : estado.hoje })}
    </div>
    <fieldset className={styles.grupo} disabled={enviando}>
      <legend>Dias da semana da festa (nenhum = todos)</legend>
      <div className={styles.chips}>
        {DIAS_SEMANA_ISO.map((d) => <label key={d} className={styles.chip}>
          <input type="checkbox" checked={r.dias.includes(d)}
            onChange={() => mudar({ dias: (r.dias.includes(d) ? r.dias.filter((x) => x !== d) : [...r.dias, d]).sort((a, b) => a - b) })} />
          <span>{NOME_CURTO_DIA[d]}</span>
        </label>)}
      </div>
    </fieldset>
    <p className={styles.muted} role="note">
      {pct === null ? 'Informe o desconto para ver o exemplo.'
        : dia ? <>Exemplo: numa data com {dia}% do dia da semana, o cliente vê <b>{somarDescontos(dia, pct)}% no pacote</b> ({dia}% + {pct}%{dia + pct > TETO_PROMOCAO ? `, limitado a ${TETO_PROMOCAO}%` : ''}). Nas outras datas da promoção, {pct}%.</>
        : <>O cliente vê <b>{pct}% no pacote</b> nas datas da promoção.</>}
      {' '}Se duas promoções valerem para a mesma festa (uma pela data da festa e outra pela do fechamento), vale só a maior.
    </p>
    <div className={styles.acoes}>
      <button type="submit" className={styles.primario} disabled={!campos || enviando}>{enviando ? 'Salvando…' : promocao ? 'Salvar promoção' : 'Criar promoção'}</button>
      {promocao && <button type="button" className={styles.botao} disabled={enviando} onClick={aoCancelar}>Cancelar</button>}
      <small>Vale para cotações novas. Os fechamentos já feitos não mudam.</small>
    </div>
  </form>;
}
