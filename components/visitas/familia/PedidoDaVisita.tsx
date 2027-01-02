'use client';

import { useEffect, useRef, useState } from 'react';
import type { Horario } from '@/lib/visitas/regras';
import { paginaPublica } from '@/lib/fechamentos/rota-publica';
import { diaBr, horaCurta, semana } from '../textos';
import { chamar, ErroDaVisita, textoDoErro, useFragmento, useVoltouPeloNavegador } from './api';
import { EscolhaDeHorario } from './EscolhaDeHorario';
import { calendario, NOME, situacaoDoPedido, type Pedido } from './textos-familia';
import styles from './familia.module.css';

type Troca = { horarios: Horario[]; duracaoMin: number };
const SEM_REDE = 'Não foi possível confirmar se foi salvo. Confira a conexão e veja a situação do pedido antes de repetir.';

/** A família acompanha, aceita, troca ou cancela pelo link (189, fatia 3). Abrir a página só lê. */
export default function PedidoDaVisita(p: { empresa: string; whatsapp: string | null }) {
  const token = useFragmento();
  // Uma página por link: abrir outro pedido na mesma aba não mostra nem responde com os dados do anterior.
  return token === null ? <p className={styles.carregando} role="status">Abrindo o seu pedido…</p> : <PedidoPeloLink key={token} token={token} {...p} />;
}

export function PedidoPeloLink({ empresa, whatsapp, token }: { empresa: string; whatsapp: string | null; token: string }) {
  const [versao, setVersao] = useState(0), [lido, setLido] = useState<{ de: string; pedido: Pedido | null; erro: { texto: string; invalido: boolean } | null } | null>(null);
  const [troca, setTroca] = useState<Troca | null>(null), [novo, setNovo] = useState<Horario | null>(null);
  const [ocupado, setOcupado] = useState(false), [erro, setErro] = useState(''), [feito, setFeito] = useState('');
  const confirma = useRef<HTMLDialogElement>(null), titulo = useRef<HTMLHeadingElement>(null);
  const consulta = `${versao}:${token}`;

  useVoltouPeloNavegador(() => { setTroca(null); setNovo(null); setErro(''); setFeito(''); setOcupado(false); confirma.current?.close(); setVersao((v) => v + 1); });
  useEffect(() => {
    let ativo = true;
    chamar<{ pedido: Pedido }>('pedido', empresa, { token }).then(({ pedido }) => { if (ativo) setLido({ de: consulta, pedido, erro: null }); })
      .catch((e: unknown) => { if (ativo) setLido({ de: consulta, pedido: null, erro: { texto: textoDoErro(e, 'Confira a conexão e tente de novo.'), invalido: e instanceof ErroDaVisita && ['VISITA_LINK_INVALIDO', 'VISITA_INDISPONIVEL'].includes(e.codigo ?? '') } }); });
    return () => { ativo = false; };
  }, [consulta, empresa, token]);

  const carregando = !lido || lido.de !== consulta, p = lido?.pedido ?? null;
  const falarCom = whatsapp && <a className={styles.secundario} href={whatsapp} target="_blank" rel="noopener noreferrer">Falar com o buffet no WhatsApp</a>;

  async function responder(comando: { acao: 'aceitar' | 'cancelar' } | { acao: 'trocar'; data: string; inicio: string }, aviso: string) {
    if (ocupado || !p) return;
    setOcupado(true); setErro(''); setFeito('');
    try {
      const r = await chamar<{ pedido: Pedido }>('responder', empresa, { token, revisao: p.revisao, ...comando });
      setLido((l) => (l ? { ...l, pedido: r.pedido } : l)); setTroca(null); setNovo(null); setFeito(aviso);
      requestAnimationFrame(() => titulo.current?.focus());
    } catch (e) {
      setErro(textoDoErro(e, SEM_REDE));
      const codigo = e instanceof ErroDaVisita ? e.codigo : null;
      // Outra pessoa respondeu, ou não se sabe se gravou: volta para a situação de agora.
      if (codigo === 'HORARIO_OCUPADO' && comando.acao === 'trocar') { setNovo(null); await verHorarios(true); }
      else if (codigo !== 'LIMITE_REQUISICOES') { setTroca(null); setNovo(null); setVersao((v) => v + 1); }
    } finally { setOcupado(false); }
  }
  async function verHorarios(manterErro = false) {
    setOcupado(true); if (!manterErro) setErro(''); setFeito('');
    try { setTroca((await chamar<{ horarios: Troca }>('pedido', empresa, { token, horarios: true })).horarios); }
    catch (e) { setErro(textoDoErro(e, 'Não foi possível buscar os horários. Confira a conexão e tente de novo.')); }
    finally { setOcupado(false); }
  }
  function baixar() {
    const url = URL.createObjectURL(new Blob([calendario(p!)], { type: 'text/calendar;charset=utf-8' })), a = document.createElement('a');
    a.href = url; a.download = `${NOME[p!.tipo] === 'visita' ? 'visita' : 'degustacao'}-${p!.data}.ics`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  if (!lido) return <p className={styles.carregando} role="status">Abrindo o seu pedido…</p>;
  if (!p) return <div className={styles.uma}><section className={styles.cartao}><h1>{lido.erro?.invalido ? 'Este link não está mais disponível.' : 'Não foi possível abrir o pedido.'}</h1>
    <p role="alert">{lido.erro?.invalido ? 'Confira se o link está completo ou fale com o buffet.' : lido.erro?.texto}</p>
    <div className={styles.pilha}>{lido.erro?.invalido ? <><a className={styles.primario} href={paginaPublica('/visita', empresa)}>Marcar uma visita</a>{falarCom}</>
      : <button type="button" className={styles.primario} disabled={carregando} onClick={() => setVersao((v) => v + 1)}>Tentar de novo</button>}</div></section></div>;

  const nome = NOME[p.tipo], s = situacaoDoPedido(p), h = p.situacao === 'OUTRO_HORARIO' ? p.novoHorario! : p;
  if (troca) return <>
    <section className={styles.abertura}><p className={styles.olho}>Outro horário</p><h1>Escolha outro horário para a sua {nome}.</h1>
      <p>{p.valeOAtual ? 'Seu horário de agora continua valendo até o buffet responder.' : 'O novo horário entra no lugar do seu pedido, e o buffet confere e responde.'}</p></section>
    {erro && <p className={styles.erro} role="alert">{erro}</p>}
    {troca.horarios.length ? <EscolhaDeHorario horarios={troca.horarios} duracaoMin={troca.duracaoMin} nome={nome} escolhido={novo} aoEscolher={setNovo}>
      <div className={styles.form}><button type="button" className={styles.primario} disabled={ocupado} onClick={() => { if (novo) void responder({ acao: 'trocar', data: novo.data, inicio: novo.inicio }, 'Pedido enviado. O buffet vai responder.'); }}>{ocupado ? 'Enviando…' : 'Pedir este horário'}</button></div>
    </EscolhaDeHorario> : <section className={styles.cartao}><h2>Nenhum horário aberto agora</h2><p>Fale com o buffet para combinar a sua {nome}.</p>{falarCom}</section>}
    <button type="button" className={styles.voltar} disabled={ocupado} onClick={() => { setTroca(null); setNovo(null); setErro(''); }}>Voltar</button>
  </>;

  const viva = ['AGUARDANDO', 'CONFIRMADA', 'TROCA_PEDIDA', 'OUTRO_HORARIO'].includes(p.situacao), semSaida = !viva && p.situacao !== 'REALIZADA', marcada = p.situacao === 'CONFIRMADA' || p.situacao === 'TROCA_PEDIDA';
  return <div className={styles.uma}>
    <section className={styles.cartao}>
      <span className={`${styles.selo} ${styles[s.tom]}`}>{s.selo}</span>
      <h1 ref={titulo} tabIndex={-1}>{s.titulo}</h1><p>{s.texto}</p>
      {p.recado && <p className={styles.recado}><b>Recado do buffet</b>{p.recado}</p>}
      <div role="status">{feito && <p className={styles.feito}>{feito}</p>}</div>
      <dl className={styles.lista}>
        <div><dt>Dia</dt><dd>{semana(h.data)}, {diaBr(h.data)}</dd></div><div><dt>Horário</dt><dd>{horaCurta(h.inicio)}</dd></div>
        {(p.unidade || p.endereco || p.buffet) && <div><dt>Onde</dt><dd>{p.unidade || p.buffet}{p.endereco && <><br />{p.endereco}</>}</dd></div>}
        <div><dt>Pessoas</dt><dd>{p.pessoas}</dd></div>
      </dl>
      {p.recadoDosHorarios && <p className={styles.miudo}>{p.recadoDosHorarios}</p>}
      {erro && <p className={styles.erro} role="alert">{erro}</p>}
      <div className={styles.pilha}>
        {marcada && !p.jaPassou && <button type="button" className={styles.primario} onClick={baixar}>Salvar no calendário</button>}
        {p.pode.aceitar && <button type="button" className={styles.primario} disabled={ocupado || carregando} onClick={() => void responder({ acao: 'aceitar' }, 'Horário confirmado.')}>{ocupado ? 'Salvando…' : 'Confirmar este horário'}</button>}
        {p.pode.trocar && <button type="button" className={viva ? styles.secundario : styles.primario} disabled={ocupado || carregando} onClick={() => void verHorarios()}>{viva && !p.pode.aceitar ? 'Pedir outro horário' : 'Escolher outro horário'}</button>}
        {!p.pode.trocar && semSaida && p.tipo === 'VISITA' && <a className={styles.primario} href={paginaPublica('/visita', empresa)}>Escolher outro horário</a>}
        {p.situacao === 'REALIZADA' && <a className={styles.primario} href={paginaPublica('/disponibilidade', empresa)}>Ver datas de festa</a>}
        {p.pode.cancelar && <button type="button" className={styles.secundario} disabled={ocupado || carregando} onClick={() => confirma.current?.showModal()}>{p.valeOAtual ? `Cancelar ${nome}` : 'Cancelar pedido'}</button>}
        {(!viva || p.jaPassou) && falarCom}
      </div>
    </section>
    <p className={styles.miudo}>Guarde este link: ele mostra a situação do pedido. Quem tiver o link pode mudar ou cancelar a {nome}.</p>
    <dialog ref={confirma} className={styles.janela} aria-labelledby="visita-cancelar"><h2 id="visita-cancelar">Cancelar mesmo?</h2><p>O horário volta a ficar livre para outra família.</p>
      <div className={styles.pilha}><button type="button" className={styles.primario} onClick={() => { confirma.current?.close(); void responder({ acao: 'cancelar' }, 'Cancelamento salvo.'); }}>Cancelar {p.valeOAtual ? nome : 'pedido'}</button>
        <button type="button" className={styles.secundario} onClick={() => confirma.current?.close()}>Voltar</button></div></dialog>
  </div>;
}
