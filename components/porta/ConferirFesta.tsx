'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { adminFetch } from '@/lib/http/admin-fetch';
import { centavosDigitados } from '@/lib/comercial/precos-faixa-tela';
import { reaisDe } from '@/lib/financeiro/calculos';
import type { DadosDaConferencia } from '@/lib/porta/conferencia';
import type { Detalhe, Regra } from '@/lib/porta/domain';
import { contado, idadeEscrita } from '@/lib/porta/textos';
import ui from './porta.module.css';

/** A resposta em JSON: datas viram texto. */
type EmJson<T> = T extends Date ? string : T extends Array<infer U> ? Array<EmJson<U>> : T extends object ? { [K in keyof T]: EmJson<T[K]> } : T;
export type Conferencia = EmJson<DadosDaConferencia>;
type Decisao = NonNullable<Conferencia['conferencia']>;

const dataBr = (d: string | null) => d ? d.slice(0, 10).split('-').reverse().join('/') : 'sem data';
/** Em pontos de código, como o servidor. */
const motivoCurto = (t: string) => [...t.trim()].length < 3;
const quando = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(',', ' às');

export function resumoParaFamilia(d: Conferencia, c: Decisao) {
  const total = (c.quantidade ?? 0) * (c.valorCentavos ?? 0);
  return [`Festa${d.festa.nome ? ` de ${d.festa.nome}` : ''}, ${dataBr(d.festa.data)}`, `Convidados contratados: ${c.contratados}`, `Convidados na conta: ${c.pagantes}`,
    `Convidados a mais cobrados: ${c.quantidade} x ${reaisDe(c.valorCentavos ?? 0)}`, `Total: ${reaisDe(total)}`, `Vencimento: ${dataBr(c.vencimento)}`].join('\n');
}

export function Contagem({ c, regra }: { c: Detalhe; regra: Regra }) {
  const casaConta = regra.familiaPaga || regra.aniversariantePaga;
  return <ul className={ui.contas}>
    <li><span>Adultos</span><span>{c.adultos - (regra.babaPaga ? 0 : c.babas)}</span></li>
    {c.babas > 0 && !regra.babaPaga && <li><span>Babás<small>Não entram na conta</small></span><span>{c.babas}</span></li>}
    <li><span>Crianças que pagam</span><span>{c.criancas - c.criancasGratis}</span></li>
    <li><span>Crianças que não pagam<small>{regra.criancaGratisMeses === null ? 'Neste buffet, toda criança paga' : `Até ${idadeEscrita(regra.criancaGratisMeses)}. ${c.limiteGratis === null ? 'Sem limite' : `Limite nesta festa: ${c.limiteGratis}`}`}
      {c.criancasGratisMarcadas > c.criancasGratis ? `. ${contado(c.criancasGratisMarcadas - c.criancasGratis, 'passou', 'passaram')} do limite e ${c.criancasGratisMarcadas - c.criancasGratis === 1 ? 'conta' : 'contam'} como pagante` : ''}</small></span><span>{c.criancasGratis}</span></li>
    {c.casa + c.aniversariantes > 0 && <li><span>Aniversariante, pais e irmãos<small>{!casaConta ? 'Não entram na conta' : regra.familiaPaga && regra.aniversariantePaga ? 'Entram na conta' : regra.familiaPaga ? 'Só pais e irmãos entram na conta' : 'Só o aniversariante entra na conta'}</small></span><span>{c.casa + c.aniversariantes}</span></li>}
    <li className={ui.forte}><span>Pagantes</span><span>{c.pagantes}</span></li>
    <li><span>Contratados</span><span>{c.contratados ?? 'Não informado'}</span></li>
    <li className={ui.forte}><span>A mais</span><span>{c.contratados === null ? '–' : c.acima}</span></li>
  </ul>;
}

export default function ConferirFesta({ festaId }: { festaId: string }) {
  const [d, setD] = useState<Conferencia | null>(null), [erro, setErro] = useState(''), [aviso, setAviso] = useState(''), [enviando, setEnviando] = useState(false);
  const [certas, setCertas] = useState<readonly string[]>([]), [qtd, setQtd] = useState<number | null>(null), [valor, setValor] = useState(''), [venc, setVenc] = useState(''), [motivo, setMotivo] = useState('');
  const [pergunta, setPergunta] = useState<'nao_cobrar' | 'cancelar' | null>(null), [porque, setPorque] = useState('');
  // Um id por pedido: tentar de novo o MESMO pedido repete o id e não cria outra cobrança.
  const pedido = useRef({ corpo: '', id: '' }), titulo = useRef<HTMLHeadingElement>(null);
  const api = `/api/admin/festas/${festaId}/porta`;

  const pedir = useCallback(async <T,>(caminho: string, corpo?: object) => {
    const r = await adminFetch(caminho, corpo ? { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) } : { cache: 'no-store' });
    const j = await r.json().catch(() => null) as { ok?: boolean; data?: T; erro?: string } | null;
    if (!r.ok || !j?.ok || !j.data) throw new Error(j?.erro ?? 'Não foi possível concluir. Tente de novo.');
    return j.data;
  }, []);
  const mostrar = useCallback((x: Conferencia) => {
    setD(x); setErro(''); setQtd(null); setMotivo(''); setPergunta(null); setPorque('');
    setValor(x.valorContratoCentavos === null ? '' : reaisDe(x.valorContratoCentavos).replace('R$ ', '')); setVenc(x.vencimentoSugerido);
    setCertas(antes => antes.filter(c => x.repetidas.some(r => r.chave === c)));
  }, []);
  const falhou = (e: unknown) => setErro(e instanceof Error && e.message ? e.message : 'Sem conexão. Tente de novo.');
  useEffect(() => {
    let vivo = true;
    pedir<Conferencia>(`${api}/conferencia`).then(x => { if (vivo) mostrar(x); }, e => { if (vivo) falhou(e); });
    return () => { vivo = false; };
  }, [api, pedir, mostrar]);

  const recarregar = () => { setErro(''); setAviso(''); return pedir<Conferencia>(`${api}/conferencia`).then(mostrar, falhou); };
  async function enviar(caminho: string, corpo: (id: string) => object, feito: string) {
    if (enviando) return;
    const igual = JSON.stringify(corpo('')); if (pedido.current.corpo !== igual) pedido.current = { corpo: igual, id: crypto.randomUUID() };
    setEnviando(true); setErro(''); setAviso('');
    try {
      await pedir(caminho, corpo(pedido.current.id)); pedido.current = { corpo: '', id: '' };
      await pedir<Conferencia>(`${api}/conferencia`).then(mostrar);
      setAviso(feito); titulo.current?.focus();
    } catch (e) { falhou(e); } finally { setEnviando(false); }
  }

  if (!d) return <main className={`${ui.base} ${ui.pagina}`}><Link href={`/admin/festas/${festaId}`}>Voltar à festa</Link><h1>Conferir a contagem</h1>
    {erro ? <div role="alert" className={ui.aviso}><p>{erro}</p><button type="button" onClick={() => void recarregar()}>Tentar de novo</button></div> : <p role="status">Carregando a contagem…</p>}</main>;

  const c = d.contagem, feita = d.conferencia, abertas = d.repetidas.filter(r => !certas.includes(r.chave)), centavos = centavosDigitados(valor);
  const quantos = Math.min(qtd ?? c.acima, c.acima), mudou = quantos !== c.acima || (d.valorContratoCentavos !== null && centavos !== d.valorContratoCentavos);
  const pode = d.podeConferir && d.aberta && !d.cancelada && d.chegadas > 0, sobra = c.acima > 0 || c.contratados === null;
  const visto = { pagantes: c.pagantes, contratados: c.contratados, marcacoes: d.marcacoes, assinatura: d.assinatura }, base = (id: string) => ({ id, visto, repetidasCertas: d.repetidas.filter(r => certas.includes(r.chave)).map(r => r.chave) });
  const impede = !centavos ? 'Informe o valor por pessoa.' : !quantos ? 'Escolha quantas pessoas cobrar, ou use “Não cobrar”.' : !venc ? 'Informe o vencimento.' : venc < d.hoje ? 'O vencimento não pode ser no passado.' : mudou && motivoCurto(motivo) ? 'Escreva o motivo da diferença.' : '';
  const cobrar = () => { if (centavos) void enviar(`${api}/conferencia`, id => ({ acao: 'cobrar', ...base(id), quantidade: quantos, valorCentavos: centavos, vencimento: venc, motivo: mudou ? motivo.trim() : null }), 'Cobrança criada em Contas a receber. Nada foi enviado para a família.'); };
  const fechar = (m: string | null) => void enviar(`${api}/conferencia`, id => ({ acao: 'fechar_sem_cobrar', ...base(id), motivo: m }), 'Contagem fechada sem cobrança.');
  const cancelar = (x: Decisao) => void enviar(`${api}/conferencia`, () => ({ acao: 'cancelar', conferenciaId: x.id, motivo: porque.trim() }), x.decisao === 'COBRAR' ? 'Cobrança cancelada. A festa voltou a ficar por conferir.' : 'A festa voltou a ficar por conferir.');
  const tirar = (id: string) => void enviar(api, novo => ({ acao: 'desfazer', id: novo, aparelho: novo, haSegundos: 0, chegadaId: id, motivo: 'MARCACAO_REPETIDA' }), 'Marcação repetida tirada da conta.');
  async function copiar(x: Decisao) { try { await navigator.clipboard.writeText(resumoParaFamilia(d!, x)); setErro(''); setAviso('Resumo copiado.'); } catch { setErro('Não foi possível copiar neste navegador.'); } }

  return <main className={`${ui.base} ${ui.pagina} ${ui.imprime}`} aria-busy={enviando}>
    <Link href={`/admin/festas/${festaId}`}>Voltar à festa</Link>
    <h1 ref={titulo} tabIndex={-1}>{feita ? 'Contagem fechada' : 'Conferir a contagem'}</h1>
    <p className={ui.intro}>Festa{d.festa.nome ? ` de ${d.festa.nome}` : ''}, {dataBr(d.festa.data)}{d.festa.inicio && d.festa.fim ? `, ${d.festa.inicio} às ${d.festa.fim}` : ''}.<span className={ui.soTela}> Só a Gestão vê esta tela.</span></p>
    {erro && <div role="alert" className={`${ui.aviso} ${ui.soTela}`}><p>{erro}</p><button type="button" disabled={enviando} onClick={() => void recarregar()}>Ver a contagem atual</button></div>}
    <p role="status" className={`${ui.bom} ${ui.soTela}`}>{aviso}</p>
    {d.cancelada && <p className={ui.aviso}>O contrato desta festa foi cancelado.</p>}

    {feita && <div className={ui.duas}><div className={ui.pilha}>
      {feita.mudou && <p className={`${ui.aviso} ${ui.soTela}`}><b>A contagem mudou depois da conferência.</b> Agora são {contado(c.pagantes, 'pagante', 'pagantes')}; na conferência eram {feita.pagantes}. A decisão continua a mesma. Para mudar, cancele e confira de novo.</p>}
      <section className={ui.card}><h2>{feita.decisao === 'COBRAR' ? 'Convidados a mais' : 'Decisão'}</h2>
        {feita.decisao === 'COBRAR' ? <ul className={ui.contas}><li><span>{contado(feita.quantidade ?? 0, 'pessoa', 'pessoas')} x {reaisDe(feita.valorCentavos ?? 0)}<small>Vence em {dataBr(feita.vencimento)}</small></span>
          <span><b>{reaisDe((feita.quantidade ?? 0) * (feita.valorCentavos ?? 0))}</b><small>{feita.recebidoCentavos ? `Recebido ${reaisDe(feita.recebidoCentavos)}` : 'A receber'}</small></span></li></ul>
          : <p>{feita.decisao === 'NAO_COBRAR' ? 'Fechada sem cobrança.' : 'Ninguém a mais. Não havia o que cobrar.'}</p>}
        {feita.motivo && <p className={`${ui.ajuda} ${ui.soTela}`}>Motivo (só a equipe vê): {feita.motivo}</p>}
        <p className={ui.ajuda}>Conferida por {feita.por}, {quando(feita.em)}.</p>
        <div className={ui.acoes}>
          {feita.decisao === 'COBRAR' && <><Link className={ui.mini} href="/admin/financeiro/contas-receber">Registrar em Contas a receber</Link><button type="button" onClick={() => void copiar(feita)}>Copiar resumo para a família</button></>}
          <button type="button" onClick={() => window.print()}>Imprimir</button>
          {d.podeConferir && !feita.recebidoCentavos && <button type="button" className={ui.leve} aria-expanded={pergunta === 'cancelar'} onClick={() => { setPergunta(pergunta === 'cancelar' ? null : 'cancelar'); setPorque(''); }}>{feita.decisao === 'COBRAR' ? 'Cancelar cobrança' : 'Conferir de novo'}</button>}
        </div>
        {pergunta === 'cancelar' && <form onSubmit={e => { e.preventDefault(); if (!motivoCurto(porque)) cancelar(feita); }}><label>{feita.decisao === 'COBRAR' ? 'Por que cancelar?' : 'Por que conferir de novo?'}<input autoFocus maxLength={200} value={porque} onChange={e => setPorque(e.target.value)} placeholder="Fica no histórico da festa" /></label>
          <div className={ui.acoes}><button type="submit" disabled={enviando || motivoCurto(porque)}>{feita.decisao === 'COBRAR' ? 'Confirmar cancelamento' : 'Reabrir a conferência'}</button><button type="button" className={ui.leve} onClick={() => setPergunta(null)}>Voltar</button></div></form>}
      </section>
      <section className={ui.card}><h2>Quem chegou, na conferência</h2><Contagem c={feita.contagem as Detalhe} regra={(feita.contagem as { regra: Regra }).regra} /></section>
    </div><OQueNaoMuda /></div>}

    {!feita && <div className={ui.duas}><div className={ui.pilha}>
      {!d.instalada && <p className={ui.aviso}>Você já pode ver a conta. Fechar e cobrar ainda não está disponível.</p>}
      {d.instalada && !d.podeConferir && !d.cancelada && <p className={ui.aviso}>Fechar e cobrar não está disponível com o acesso atual do buffet.</p>}
      {!d.cancelada && !d.aberta && <p className={ui.aviso}>{d.desde ? 'A festa ainda não acabou. Confira depois do fim, com todas as chegadas marcadas.' : 'A festa está sem data no contrato.'}</p>}
      {d.repetidas.length > 0 && <section className={ui.card}><h2>Confira antes de fechar</h2>{d.repetidas.map(r => { const n = r.marcacoes.reduce((s, m) => s + m.adultos + m.criancas, 0), certa = certas.includes(r.chave); return <div key={r.chave} className={ui.dobrada}>
        <p><b>{r.nome}</b>: {contado(n, 'chegou', 'chegaram')} e {r.confirmados ? `${contado(r.confirmados, 'tinha', 'tinham')} confirmado` : 'ninguém tinha confirmado'}. A chegada foi marcada em dois aparelhos.</p>
        {certa ? <p className={ui.bom}>Está certo, veio mais gente. <button type="button" className={ui.leve} onClick={() => setCertas(certas.filter(x => x !== r.chave))}>Mudar</button></p>
          : <><ul className={ui.marcas}>{r.marcacoes.map(m => <li key={m.id}><span>{contado(m.adultos + m.criancas, 'pessoa', 'pessoas')}<small>Marcada em {quando(m.marcadoEm)}</small></span>{d.podeConferir && !d.cancelada && <button type="button" disabled={enviando} aria-label={`Tirar a marcação de ${contado(m.adultos + m.criancas, 'pessoa', 'pessoas')} de ${r.nome}`} onClick={() => tirar(m.id)}>Foi repetida, tirar esta</button>}</li>)}</ul>
            <button type="button" className={ui.leve} onClick={() => setCertas([...certas, r.chave])}>Está certo, veio mais gente</button></>}
      </div>; })}</section>}
      <section className={ui.card}><h2>Quem chegou</h2>{d.chegadas ? <Contagem c={c} regra={d.regra.regra} /> : <p>Nenhuma chegada foi marcada na porta desta festa.</p>}
        {c.semConvite > 0 && <p className={ui.ajuda}>{contado(c.semConvite, 'pessoa chegou', 'pessoas chegaram')} sem convite. {c.semConvite === 1 ? 'Já está' : 'Já estão'} na conta.</p>}</section>
      {pode && (sobra ? <section className={ui.card}><h2>{c.contratados === null ? 'Fechar a contagem' : 'Convidados a mais'}</h2>
        {c.contratados === null ? <p className={ui.ajuda}>O contrato não informa quantos convidados foram contratados. Não dá para calcular quem passou.</p> : <><p className={ui.ajuda}>Nada é cobrado até você criar a cobrança.</p>
          <div className={ui.campos}>
            <div><p className={ui.ajuda} id="pessoas-a-cobrar">Pessoas a cobrar</p><div className={ui.passo} role="group" aria-labelledby="pessoas-a-cobrar"><button type="button" aria-label="Diminuir" disabled={quantos <= 0} onClick={() => setQtd(quantos - 1)}>−</button><output aria-live="polite">{quantos}</output><button type="button" aria-label="Aumentar" disabled={quantos >= c.acima} onClick={() => setQtd(quantos + 1)}>+</button></div></div>
            <label>Valor por pessoa (R$)<input inputMode="decimal" value={valor} aria-invalid={valor !== '' && !centavos} onChange={e => setValor(e.target.value)} /><small>{d.valorContratoCentavos === null ? 'O contrato não traz esse valor. Digite o combinado.' : `Cláusula 3 do contrato: ${reaisDe(d.valorContratoCentavos)}`}</small></label>
            <label>Vencimento<input type="date" min={d.hoje} value={venc} onChange={e => setVenc(e.target.value)} /></label>
            {mudou && <label>Motivo da diferença (só a equipe vê)<input maxLength={200} value={motivo} placeholder="Exemplo: combinado com a família" onChange={e => setMotivo(e.target.value)} /></label>}
          </div></>}
        {abertas.length > 0 ? <p className={ui.aviso}>Confira {abertas.length === 1 ? 'a família marcada' : 'as famílias marcadas'} em dois aparelhos antes de fechar.</p> : c.contratados !== null && impede && <p className={ui.ajuda}>{impede}</p>}
        <div className={ui.acoes}>{c.contratados !== null && <button type="button" className={ui.principal} disabled={enviando || abertas.length > 0 || !!impede} onClick={cobrar}>{enviando ? 'Salvando…' : `Criar cobrança de ${reaisDe(quantos * (centavos ?? 0))}`}</button>}
          <button type="button" disabled={enviando || abertas.length > 0} aria-expanded={pergunta === 'nao_cobrar'} onClick={() => { setPergunta(pergunta === 'nao_cobrar' ? null : 'nao_cobrar'); setPorque(''); }}>Não cobrar</button></div>
        {pergunta === 'nao_cobrar' && abertas.length === 0 && <form onSubmit={e => { e.preventDefault(); if (!motivoCurto(porque)) fechar(porque.trim()); }}><label>Por que não cobrar?<input autoFocus maxLength={200} value={porque} onChange={e => setPorque(e.target.value)} placeholder="Fica no histórico da festa" /></label>
          <div className={ui.acoes}><button type="submit" disabled={enviando || motivoCurto(porque)}>Fechar sem cobrar</button></div></form>}
      </section> : <section className={ui.card}><h2>Convidados a mais</h2><p>Ninguém a mais. Não há o que cobrar.</p>
        {abertas.length > 0 && <p className={ui.aviso}>Confira as famílias marcadas em dois aparelhos antes de fechar.</p>}
        <div className={ui.acoes}><button type="button" className={ui.principal} disabled={enviando || abertas.length > 0} onClick={() => fechar(null)}>{enviando ? 'Salvando…' : 'Fechar a contagem'}</button></div></section>)}
    </div><OQueNaoMuda /></div>}

    {d.anteriores.length > 0 && <details className={ui.antes}><summary>Conferências canceladas ({d.anteriores.length})</summary><ul className={ui.marcas}>{d.anteriores.map(x => <li key={x.id}><span>{x.decisao === 'COBRAR' ? `Cobrança de ${reaisDe((x.quantidade ?? 0) * (x.valorCentavos ?? 0))}` : x.decisao === 'NAO_COBRAR' ? 'Fechada sem cobrança' : 'Ninguém a mais'}, {quando(x.em)}
      <small>Cancelada em {quando(x.cancelada!.em)}: {x.cancelada!.motivo}</small></span></li>)}</ul></details>}
  </main>;
}
const OQueNaoMuda = () => <aside className={`${ui.card} ${ui.soTela}`}><h2>O que não muda</h2><ul className={ui.quieto}><li>O contrato assinado e o valor dele.</li><li>As parcelas que já existem.</li><li>Se vier menos gente, o contratado continua valendo.</li><li>A família não recebe mensagem do sistema.</li></ul></aside>;
