'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { dialogo } from '@/components/JanelaConfirmacao';
import type { consultarHorarios } from '@/lib/visitas/service';
import { RECADO_HORARIOS_MAX, type TipoVisita } from '@/lib/visitas/regras';
import { enviarMarketing, useMarketing } from '../admin/marketing/comum';
import { useProtecaoDeSaida } from '../admin/marketing/protecao-saida';
import { API_VISITAS } from './usar-visitas';
import { NOMES, diaBr, diaCurto, horaCurta, porDia, semana } from './textos';
import styles from './visitas.module.css';

/** Horários de visita e de degustação (189, fatia 2). Só a Gestão muda; os próximos livres vêm do servidor. */
type Dados = Awaited<ReturnType<typeof consultarHorarios>> & { gestao: boolean };
type Config = Dados['lista'][number]['configuracao'];
type Periodo = Config['periodos'][number];
const API = `${API_VISITAS}/horarios`;
const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const TITULO_DESCARTAR = 'Descartar alterações?';
/** Os valores da tela, mais o que já estiver salvo fora deles. */
const com = (opcoes: number[], atual: number) => (opcoes.includes(atual) ? opcoes : [...opcoes, atual].sort((a, b) => a - b));
const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

/** Só o que a pessoa consegue corrigir na hora; a regra completa é do servidor. */
export function erroDosHorarios(c: Pick<Config, 'ativa' | 'duracaoMin' | 'antecedenciaDias' | 'janelaDias'> & { periodos: readonly Periodo[] }): string {
  for (const dia of [1, 2, 3, 4, 5, 6, 0]) {
    const doDia = c.periodos.filter((p) => p.dia === dia).sort((a, b) => a.inicio.localeCompare(b.inicio));
    if (doDia.some((p) => !p.inicio || !p.fim)) return `${DIAS[dia]}: preencha o começo e o fim do período.`;
    if (doDia.some((p) => minutos(p.fim) - minutos(p.inicio) < c.duracaoMin)) return `${DIAS[dia]}: o período precisa caber uma visita de ${c.duracaoMin} minutos.`;
    if (doDia.some((p, i) => i > 0 && p.inicio < doDia[i - 1].fim)) return `${DIAS[dia]}: um período não pode entrar no outro.`;
  }
  if (c.ativa && !c.periodos.length) return 'Marque pelo menos um dia para receber pedidos.';
  return c.antecedenciaDias > c.janelaDias ? 'Os dias à frente precisam passar da antecedência.' : '';
}

export default function HorariosVisita() {
  const router = useRouter();
  const { dados, falha, recarregar, setDados } = useMarketing<Dados>(API);
  const [tipo, setTipo] = useState<TipoVisita>('VISITA'), [unidade, setUnidade] = useState<string | null>(null);
  const [edicao, setEdicao] = useState<Config | null>(null), [novoDia, setNovoDia] = useState(''), [copia, setCopia] = useState('');
  const [salvando, setSalvando] = useState(false), [aviso, setAviso] = useState<{ texto: string; falhou: boolean } | null>(null);
  const escolhida = unidade ?? dados?.lista[0]?.unidade.id ?? '';
  const item = dados?.lista.find((l) => l.tipo === tipo && (l.unidade.id ?? '') === escolhida);
  const c = edicao ?? item?.configuracao, alterado = !!edicao && JSON.stringify(edicao) !== JSON.stringify(item?.configuracao);
  const travado = !dados?.gestao || salvando;
  // O link vale para o que está salvo: com os pedidos desligados, a página abriria sem horário.
  const salvo = item?.configuracao, linkDaFamilia = !dados?.pagina || !salvo?.ativa ? null : tipo === 'VISITA' ? dados.pagina : salvo.codigoConvite ? `${dados.pagina}#convite=${salvo.codigoConvite}` : null;
  async function copiarLink() {
    try { await navigator.clipboard.writeText(linkDaFamilia!); setCopia('Link copiado.'); } catch { setCopia(`Não foi possível copiar. O link é ${linkDaFamilia}`); }
  }
  const unidades = dados?.lista.filter((l) => l.tipo === 'VISITA').map((l) => l.unidade) ?? [];

  const protecao = useProtecaoDeSaida(alterado, (href, substituir) => (substituir ? router.replace(href) : router.push(href)));
  const saida = useRef(protecao), perguntando = useRef(false);
  useEffect(() => { saida.current = protecao; });
  const pendente = protecao.pendente;
  useEffect(() => {
    if (!pendente || perguntando.current) return;
    perguntando.current = true;
    void dialogo.confirmar(TITULO_DESCARTAR, 'Os horários mudados ainda não foram salvos. Sair sem salvar?').then((sair) => {
      perguntando.current = false;
      if (sair) saida.current.sair(); else saida.current.permanecer();
    });
  }, [pendente]);

  const mudar = (m: Partial<Config>) => { if (c) { setEdicao({ ...c, ...m }); setAviso(null); } };
  const mudarPeriodo = (p: Periodo, m: Partial<Periodo> | null) => mudar({ periodos: c!.periodos.flatMap((x) => (x === p ? (m ? [{ ...x, ...m }] : []) : [x])) });
  async function trocar(aplicar: () => void, gatilho: HTMLElement) {
    if (alterado && !(await dialogo.confirmar(TITULO_DESCARTAR, 'Os horários mudados ainda não foram salvos. Trocar sem salvar?', undefined, gatilho))) return;
    setEdicao(null); setAviso(null); setCopia(''); setNovoDia(''); aplicar();
  }
  async function salvar() {
    if (!c || travado) return;
    const erro = erroDosHorarios(c);
    if (erro) { setAviso({ texto: erro, falhou: true }); return; }
    setSalvando(true); setAviso(null);
    try {
      const { codigoConvite: _codigo, ...campos } = c; void _codigo;
      const salva = await enviarMarketing<Config>(API, campos);
      // Sem edição pendente, a tela mostra o que foi salvo; os próximos horários chegam na releitura.
      setDados((d) => ({ ...d, lista: d.lista.map((l) => (l.tipo === tipo && (l.unidade.id ?? '') === escolhida ? { ...l, configuracao: salva } : l)) }));
      setEdicao(null); setAviso({ texto: 'Horários salvos.', falhou: false });
      recarregar();
    } catch (e) {
      setAviso({ texto: e instanceof TypeError ? 'Não foi possível confirmar se foi salvo. Confira a conexão e tente de novo.' : e instanceof Error ? e.message : 'Não foi possível salvar.', falhou: true });
    } finally { setSalvando(false); }
  }

  const numero = (rotulo: string, campo: 'duracaoMin' | 'folgaMin' | 'vagas' | 'antecedenciaDias' | 'janelaDias' | 'margemFestaMin', opcoes: number[], texto: (n: number) => string) =>
    <label>{rotulo}<select value={c![campo]} onChange={(e) => mudar({ [campo]: Number(e.target.value) })}>{com(opcoes, c![campo]).map((n) => <option key={n} value={n}>{texto(n)}</option>)}</select></label>;
  const minutosTexto = (n: number) => `${n} minutos`;

  return <main className={styles.pagina}>
    <div className={styles.topo}><div><h1>Horários de visita</h1><p className={styles.intro}>Defina quando o buffet recebe as famílias. Cada pedido espera a sua resposta.</p></div><Link href="/admin/visitas">Ver visitas</Link></div>
    {!dados && !falha && <p className={styles.vazio} role="status">Carregando os horários…</p>}
    {falha && <div className={`${styles.aviso} ${styles.faixaAviso}`} role="alert"><p>{dados ? 'Não foi possível atualizar os horários.' : falha.status === 403 ? 'Você não tem acesso aos horários desta empresa. Peça ajuda à Gestão.' : falha.codigo === 'VISITAS_INDISPONIVEIS' ? 'As visitas ainda não estão disponíveis neste ambiente.' : 'Não foi possível carregar os horários.'}</p>
      {falha.status !== 403 && falha.codigo !== 'VISITAS_INDISPONIVEIS' && <button type="button" onClick={recarregar}>Tentar de novo</button>}</div>}
    <div role="status">{aviso && !aviso.falhou && <p className={styles.bom}>{aviso.texto}</p>}</div>
    {dados && c && item && <>
      {!dados.gestao && <p className={`${styles.ajuda} ${styles.faixaAviso}`}>Só a Gestão muda os horários. Você pode conferir como estão.</p>}
      <div className={styles.abas} role="group" aria-label="Tipo">{Object.entries(NOMES).map(([t, r]) =>
        <button key={t} type="button" aria-pressed={t === tipo} disabled={salvando} onClick={(e) => { if (t !== tipo) void trocar(() => setTipo(t as TipoVisita), e.currentTarget); }}>{r}</button>)}</div>
      <div className={styles.layout}>
        <form noValidate onSubmit={(e) => { e.preventDefault(); void salvar(); }}>
          <section className={styles.card}><h2>{tipo === 'VISITA' ? 'Visita ao espaço' : 'Degustação'}</h2>
            <p className={styles.ajuda}>{tipo === 'VISITA' ? 'A família pede pela página do buffet, e você confirma.' : 'Só para quem você convidar: mande o link da degustação. Ela não aparece na página do buffet.'}</p>
            <div className={styles.campos}>
              {unidades.length > 1 && <label>Unidade<select value={escolhida} disabled={salvando} onChange={(e) => { const v = e.target.value; void trocar(() => setUnidade(v), e.currentTarget); }}>{unidades.map((u) => <option key={u.id ?? ''} value={u.id ?? ''}>{u.nome}</option>)}</select></label>}
              <label className={styles.linha}><input type="checkbox" checked={c.ativa} disabled={travado} onChange={(e) => mudar({ ativa: e.target.checked })} />{unidades.length > 1 ? 'Receber pedidos nesta unidade' : 'Receber pedidos'}</label>
            </div>
            {linkDaFamilia && <div className={styles.acoes}><button type="button" onClick={() => void copiarLink()}>{tipo === 'VISITA' ? 'Copiar link da visita' : 'Copiar link da degustação'}</button>
              <a href={linkDaFamilia} target="_blank" rel="noopener noreferrer">Ver como a família vê</a></div>}
            <p className={styles.ajuda} role="status">{copia}</p></section>
          <fieldset className={styles.regras} disabled={travado}>
            <section className={styles.card}><h2>Dias e horários</h2><p className={styles.ajuda}>Marque os dias. Um dia pode ter até três períodos.</p>
              {[1, 2, 3, 4, 5, 6, 0].map((dia) => {
                const doDia = c.periodos.filter((p) => p.dia === dia), nome = DIAS[dia];
                return <div key={dia} className={styles.dia}>
                  <label className={styles.linha}><input type="checkbox" checked={doDia.length > 0} onChange={(e) => mudar({ periodos: e.target.checked ? [...c.periodos, { dia, inicio: '14:00', fim: '18:00' }] : c.periodos.filter((p) => p.dia !== dia) })} />{nome}</label>
                  {doDia.length ? <div className={styles.periodos}>{doDia.map((p, i) => <div key={i} className={styles.periodo}>
                    <input type="time" required aria-label={`${nome}, período ${i + 1}, começo`} value={p.inicio} onChange={(e) => mudarPeriodo(p, { inicio: e.target.value })} /><span>às</span>
                    <input type="time" required aria-label={`${nome}, período ${i + 1}, fim`} value={p.fim} onChange={(e) => mudarPeriodo(p, { fim: e.target.value })} />
                    {doDia.length > 1 && <button type="button" className={styles.texto} aria-label={`Retirar período ${i + 1} de ${nome}`} onClick={() => mudarPeriodo(p, null)}>Retirar</button>}
                    {i === doDia.length - 1 && i < 2 && <button type="button" className={styles.texto} aria-label={`Adicionar período em ${nome}`} onClick={() => mudar({ periodos: [...c.periodos, { dia, inicio: '', fim: '' }] })}>+ Período</button>}
                  </div>)}</div> : <span className={styles.sem}>Sem visita</span>}
                </div>;
              })}</section>
            <section className={styles.card}><h2>Como funciona cada visita</h2><div className={styles.campos}>
              {numero('Duração', 'duracaoMin', [30, 45, 60, 90], minutosTexto)}
              {numero('Folga entre uma e outra', 'folgaMin', [0, 15, 30], (n) => (n ? minutosTexto(n) : 'Sem folga'))}
              {numero('Famílias no mesmo horário', 'vagas', [1, 2, 3, 4, 5], String)}
              {numero('Pedir com antecedência de', 'antecedenciaDias', [0, 1, 2, 3], (n) => (n ? `${n} ${n > 1 ? 'dias' : 'dia'}` : 'No mesmo dia'))}
              {numero('Mostrar horários de', 'janelaDias', [15, 30, 60], (n) => `próximos ${n} dias`)}
            </div></section>
            <section className={styles.card}><h2>Festas e dias sem visita</h2><div className={styles.campos}>
              <label className={`${styles.linha} ${styles.cheio}`}><input type="checkbox" checked={!c.festaImpede} onChange={(e) => mudar({ festaImpede: !e.target.checked })} />Receber visita também durante uma festa</label>
              {c.festaImpede ? numero('Sem visita antes e depois da festa', 'margemFestaMin', [30, 60, 90, 120], minutosTexto)
                : <p className={`${styles.aviso} ${styles.cheio}`}>Uma família de fora vai ver os convidados e as crianças da festa. Combine antes com quem contratou.</p>}
              <div className={styles.cheio}><p className={styles.ajuda}>Dias sem visita, como feriado e férias. Festa continua podendo ser vendida.</p>
                {c.diasFechados.map((d) => <div key={d} className={styles.periodo}><span>{semana(d)}, {diaBr(d)}</span><button type="button" className={styles.texto} aria-label={`Retirar ${diaBr(d)}`} onClick={() => mudar({ diasFechados: c.diasFechados.filter((x) => x !== d) })}>Retirar</button></div>)}
                <div className={styles.periodo}><input type="date" aria-label="Novo dia sem visita" min={dados.hoje} value={novoDia} onChange={(e) => setNovoDia(e.target.value)} />
                  <button type="button" disabled={!novoDia || novoDia < dados.hoje || c.diasFechados.includes(novoDia)} onClick={() => { mudar({ diasFechados: [...c.diasFechados, novoDia].sort() }); setNovoDia(''); }}>Adicionar dia</button></div></div>
              <label className={styles.cheio}>Recado para a família (opcional)<textarea rows={2} maxLength={RECADO_HORARIOS_MAX} value={c.recado ?? ''} aria-describedby="ajuda-recado" onChange={(e) => mudar({ recado: e.target.value.trim() ? e.target.value : null })} /></label>
              <p id="ajuda-recado" className={`${styles.ajuda} ${styles.cheio}`}>Um aviso igual para todas, como estacionamento ou entrada. A família vê na página do pedido.</p>
            </div></section>
          </fieldset>
          {aviso?.falhou && <p className={styles.aviso} role="alert">{aviso.texto}</p>}
          {dados.gestao && <div className={styles.acoes}><button type="submit" className={styles.principal} disabled={travado || !alterado}>{salvando ? 'Salvando…' : 'Salvar horários'}</button></div>}
        </form>
        <aside className={`${styles.card} ${styles.lado}`}><h2>Próximos horários</h2>
          <p className={styles.ajuda}>{alterado ? 'Salve para ver os horários com as mudanças. Abaixo, como está hoje.' : 'Já sem festas, visitas e dias retirados.'}</p>
          {!item.configuracao.ativa ? <p className={styles.vazio}>{unidades.length > 1 ? 'Esta unidade não recebe pedidos agora.' : 'O buffet não recebe pedidos agora.'}</p>
            : item.livres.length ? <ul>{porDia(item.livres).slice(0, 4).map(([d, horas]) => <li key={d}><b>{semana(d)}, {diaCurto(d)}</b><span>{horas.map((h) => horaCurta(h.inicio)).join(' · ')}</span></li>)}</ul>
              : <p className={styles.aviso}>Nenhum horário livre. Abra mais dias ou horários.</p>}
        </aside>
      </div>
    </>}
  </main>;
}
