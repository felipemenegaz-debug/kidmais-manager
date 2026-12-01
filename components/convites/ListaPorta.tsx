'use client';
// Lista da porta (F0 do plano "Conferência de convidados na entrada", 01/12/2026): só leitura. Mostra as famílias do
// convite e os totais contra o contratado, com busca e impressão. Nada fica guardado no aparelho: os dados vivem só na
// memória desta aba e somem ao fechar.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { filtrarPorta, type FiltroPorta, type ListaPorta as Lista, type SituacaoPorta } from '@/lib/convites/lista-porta';
import ui from './lista-porta.module.css';

type Dados = Lista & { festaId: string | null; festa: { nome: string; data: string; horario: string }; publicado: boolean };

const FILTROS: [FiltroPorta, string][] = [['VEM', 'Vêm'], ['CONFIRMADA', 'Confirmadas'], ['SEM_RESPOSTA', 'Sem resposta'], ['NAO_VAI', 'Não vão'], ['TODAS', 'Todas']];
const SITUACAO: Record<SituacaoPorta, string> = { CONFIRMADA: 'Confirmada', SEM_RESPOSTA: 'Sem resposta (previsto)', NAO_VAI: 'Não vai' };
const pessoas = (n: number) => `${n} ${n === 1 ? 'pessoa' : 'pessoas'}`;
const dataBr = (iso: string) => /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split('-').reverse().join('/') : '';
const hora = (d: Date) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

export default function ListaPorta({ festaId }: { festaId: string }) {
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState(''), [semConvite, setSemConvite] = useState(false);
  const [carregando, setCarregando] = useState(true), [lidoEm, setLidoEm] = useState<Date | null>(null);
  const [busca, setBusca] = useState(''), [filtro, setFiltro] = useState<FiltroPorta>('VEM');
  const pedido = useRef<AbortController | null>(null);
  // Horário do papel: o da impressão (botão ou Ctrl+P), não o do último desenho da tela.
  const [impressaEm, setImpressaEm] = useState(() => new Date());
  useEffect(() => { const antes = () => setImpressaEm(new Date()); window.addEventListener('beforeprint', antes); return () => window.removeEventListener('beforeprint', antes); }, []);

  const carregar = useCallback(async () => {
    pedido.current?.abort();
    const controle = new AbortController(); pedido.current = controle;
    // Estado só muda depois da resposta (a primeira carga roda num efeito); o botão marca "atualizando" antes.
    try {
      const r = await adminFetch(`/api/admin/convites?festaId=${encodeURIComponent(festaId)}&visao=porta`, { cache: 'no-store', signal: controle.signal });
      const j = await r.json().catch(() => null) as { ok?: boolean; data?: Dados; erro?: string } | null;
      if (controle.signal.aborted) return;
      if (!r.ok || !j?.ok || !j.data) {
        setSemConvite(r.status === 404 && j?.erro === 'Crie o convite para começar.');
        setErro(j?.erro || 'Não foi possível carregar a lista. Tente de novo.');
        return;
      }
      setSemConvite(false); setErro(''); setDados(j.data); setLidoEm(new Date());
    } catch (e) {
      if (!controle.signal.aborted) setErro(e instanceof Error && e.message ? e.message : 'Sem conexão. Tente de novo.');
    } finally {
      if (pedido.current === controle) setCarregando(false);
    }
  }, [festaId]);
  const atualizar = () => { setCarregando(true); setErro(''); void carregar(); };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- leitura externa inicial; o estado só muda depois da resposta
    void carregar();
    return () => pedido.current?.abort();
  }, [carregar]);

  const lista = dados ? filtrarPorta(dados.itens, busca, filtro) : [];
  const t = dados?.totais;
  const rotuloFiltro = FILTROS.find(([id]) => id === filtro)?.[1] ?? '';

  return <main className={ui.page}>
    <nav className={ui.topo}><Link href={`/admin/festas/${festaId}`}>← Voltar à festa</Link></nav>
    <header className={ui.cabecalho}>
      <p className={ui.sobretitulo}>CONFERÊNCIA NA ENTRADA</p>
      <h1>Lista da porta{dados?.festa.nome ? ` · ${dados.festa.nome}` : ''}</h1>
      {dados && <p>{[dataBr(dados.festa.data), dados.festa.horario].filter(Boolean).join(' às ') || 'Data não informada'}</p>}
    </header>

    {erro && <div role="alert" className={ui.aviso}>
      <p>{erro}</p>
      {semConvite ? <Link href={`/admin/festas/${festaId}/convite`}>Abrir o convite desta festa</Link> : <button type="button" onClick={atualizar}>Tentar de novo</button>}
      {dados && !semConvite && <p>Mostrando a última lista carregada{lidoEm ? `, das ${hora(lidoEm)}` : ''}.</p>}
    </div>}
    {!dados && carregando && <p role="status">Carregando a lista…</p>}

    {dados && t && <>
      {!dados.publicado && <p className={ui.aviso}>O convite ainda não foi publicado. A lista mostra as famílias cadastradas e as respostas que já existem.</p>}
      <section className={ui.indicadores} aria-label="Totais">
        <div><strong>{t.total}</strong><span>Pessoas confirmadas ({t.adultos} adultos, {t.criancas} crianças)</span></div>
        <div><strong>{t.familiasConfirmadas}</strong><span>Famílias confirmadas</span></div>
        <div><strong>{t.semResposta}</strong><span>Famílias sem resposta ({pessoas(t.previstosSemResposta)} previstas)</span></div>
        <div><strong>{t.contratados ?? '—'}</strong><span>Convidados no contrato{t.diferenca == null ? '' : t.diferenca === 0 ? ' · confirmações iguais ao contrato' : t.diferenca > 0 ? ` · ${pessoas(t.diferenca)} acima` : ` · ${pessoas(-t.diferenca)} abaixo`}</span></div>
      </section>

      <div className={ui.ferramentas}>
        <label className={ui.busca}>Buscar família<input type="search" maxLength={100} value={busca} onChange={e => setBusca(e.target.value)} placeholder="Digite parte do nome" autoComplete="off" /></label>
        <div className={ui.filtros} role="group" aria-label="Mostrar">
          {FILTROS.map(([id, nome]) => <button type="button" key={id} aria-pressed={filtro === id} onClick={() => setFiltro(id)}>{nome}</button>)}
        </div>
        <div className={ui.acoes}>
          <button type="button" disabled={carregando} onClick={atualizar}>{carregando ? 'Atualizando…' : 'Atualizar'}</button>
          <button type="button" disabled={!lista.length} onClick={() => { setImpressaEm(new Date()); setTimeout(() => window.print(), 0); }}>Imprimir lista</button>
        </div>
        <p className={ui.dica}>Imprima antes da festa para não depender da internet na entrada. A impressão sai com o filtro e a busca atuais e tem a coluna “Chegou” para marcar à mão.</p>
      </div>

      <p className={ui.contagem}>{lista.length} de {dados.itens.length} {dados.itens.length === 1 ? 'família' : 'famílias'} · {rotuloFiltro}{lidoEm ? ` · atualizada às ${hora(lidoEm)}` : ''}</p>
      <p className={ui.soImpressao}>Impressa em {impressaEm.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} · mostrando: {rotuloFiltro}{busca.trim() ? ` · busca “${busca.trim()}”` : ''} · {t.total} pessoas confirmadas de {t.contratados ?? '—'} contratadas · {t.semResposta} {t.semResposta === 1 ? 'família' : 'famílias'} sem resposta</p>

      {lista.length ? <div className={ui.tabela}><table>
        <thead><tr><th scope="col">Família</th><th scope="col">Situação</th><th scope="col" className={ui.numero}>Adultos</th><th scope="col" className={ui.numero}>Crianças</th><th scope="col" className={ui.numero}>Total</th><th scope="col" className={ui.soImpressao}>Chegou</th></tr></thead>
        <tbody>{lista.map(i => <tr key={i.chave} data-situacao={i.situacao}>
          <td>{i.nome}{!i.linkIndividual && <small className={ui.origem}> · link geral</small>}</td>
          <td>{SITUACAO[i.situacao]}</td>
          <td className={ui.numero}>{i.adultos}</td><td className={ui.numero}>{i.criancas}</td><td className={ui.numero}>{i.adultos + i.criancas}</td>
          <td className={ui.soImpressao}><span className={ui.caixa} aria-hidden="true" /></td>
        </tr>)}</tbody>
      </table></div> : <p className={ui.vazio}>{dados.itens.length ? 'Nenhuma família corresponde à busca ou ao filtro.' : 'Ainda não há famílias nem respostas neste convite. Cadastre as famílias ou compartilhe o convite.'}</p>}
      <small className={ui.nota}>Família sem resposta aparece com a quantidade prevista no cadastro; quem confirmou, com a quantidade confirmada. Famílias arquivadas não aparecem. A lista não grava chegadas: é só para consulta.</small>
    </>}
  </main>;
}
