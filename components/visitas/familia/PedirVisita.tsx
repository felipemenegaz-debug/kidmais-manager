'use client';

import { useEffect, useRef, useState } from 'react';
import type { Horario } from '@/lib/visitas/regras';
import { paginaPublica } from '@/lib/fechamentos/rota-publica';
import { diaCurto, horaCurta } from '../textos';
import { chamar, ErroDaVisita, textoDoErro, useFragmento, useVoltouPeloNavegador } from './api';
import { EscolhaDeHorario } from './EscolhaDeHorario';
import { NOME } from './textos-familia';
import styles from './familia.module.css';

export type Livres = { unidades: Array<{ id: string | null; nome: string }>; unidadeId: string | null; hoje: string | null; duracaoMin: number; horarios: Horario[] };
const VAZIO = { nome: '', telefone: '', pessoas: '2', festaData: '', festaConvidados: '', autoriza: false, website: '' };

/** O que ainda falta no formulário, na ordem da tela; a conferência que vale é a do servidor. */
export function faltaNoPedido(f: typeof VAZIO): string | null {
  const digitos = f.telefone.replace(/\D/g, '').length;
  if (f.nome.trim().length < 2) return 'Informe o seu nome.';
  if (digitos < 10 || digitos > 15) return 'Informe o WhatsApp com DDD.';
  if (f.festaConvidados && !(Number.isInteger(Number(f.festaConvidados)) && Number(f.festaConvidados) >= 1 && Number(f.festaConvidados) <= 5000)) return 'Confira o número de convidados.';
  return null;
}

/** A família escolhe um horário e pede a visita (189, fatia 3). Com `#convite=…`, é a degustação da unidade que convidou. */
export default function PedirVisita(p: { empresa: string; whatsapp: string | null }) {
  const fragmento = useFragmento();
  // Uma página por endereço: abrir um convite na mesma aba, ou voltar dele pelo histórico, começa do zero, sem escolha guardada.
  return fragmento === null ? <p className={styles.carregando} role="status">Buscando os horários…</p> : <PedirPeloEndereco key={fragmento} fragmento={fragmento} {...p} />;
}

export function PedirPeloEndereco({ empresa, whatsapp, fragmento }: { empresa: string; whatsapp: string | null; fragmento: string }) {
  const convite = /^convite=([A-Za-z0-9_-]{22})$/.exec(fragmento)?.[1], comConvite = fragmento.startsWith('convite=');
  const tipo = comConvite ? 'DEGUSTACAO' : 'VISITA', nome = NOME[tipo];
  // Cada busca tem um número que não se repete. A lista e a escolha só valem na busca em que nasceram, mesmo voltando à mesma unidade.
  const [busca, setBusca] = useState<{ n: number; unidade: string | null | undefined }>({ n: 0, unidade: undefined }), { unidade } = busca;
  const [lido, setLido] = useState<{ n: number; livres: Livres | null } | null>(null);
  const [marcado, setMarcado] = useState<{ n: number; horario: Horario } | null>(null), [f, setF] = useState(VAZIO);
  // `tomado`: o aviso de que o horário foi ocupado fica até a pessoa escolher outro.
  const [enviando, setEnviando] = useState(false), [erro, setErro] = useState(''), [tomado, setTomado] = useState('');
  const envio = useRef<{ pedido: string; chave: string } | null>(null), naTela = useRef(false);
  const buscar = (outra?: { unidade: string | null }) => { setBusca((b) => ({ n: b.n + 1, unidade: outra ? outra.unidade : b.unidade })); setMarcado(null); };

  useEffect(() => { naTela.current = true; return () => { naTela.current = false; }; }, []);
  useVoltouPeloNavegador(() => { buscar(); setEnviando(false); setErro(''); });
  useEffect(() => {
    let ativo = true;
    // Convite cortado ao copiar: não há o que perguntar.
    const pedir = comConvite && !convite ? Promise.resolve<Livres>({ unidades: [], unidadeId: null, hoje: null, duracaoMin: 0, horarios: [] })
      : chamar<Livres>('horarios', empresa, { tipo, codigo: convite, unidadeId: unidade });
    pedir.then((livres) => { if (ativo) setLido({ n: busca.n, livres }); })
      .catch((e: unknown) => { if (ativo) setLido({ n: busca.n, livres: e instanceof ErroDaVisita && e.codigo === 'VISITA_INDISPONIVEL' ? { unidades: [], unidadeId: null, hoje: null, duracaoMin: 0, horarios: [] } : null }); });
    return () => { ativo = false; };
  }, [busca, empresa, tipo, convite, comConvite, unidade]);

  const carregando = !lido || lido.n !== busca.n, livres = lido?.livres ?? null;
  // Mudou a unidade: os horários antigos saem da tela até os novos chegarem. Só releu: o calendário fica, no dia em que estava.
  const trocando = carregando && !!livres && unidade !== undefined && livres.unidadeId !== unidade, atual = trocando ? unidade : livres?.unidadeId;
  const escolhido = marcado && !carregando && marcado.n === busca.n ? marcado.horario : null;
  const escolher = (horario: Horario | null) => { if (carregando) return; setMarcado(horario && { n: busca.n, horario }); setErro(''); if (horario) setTomado(''); };
  const mudar = (m: Partial<typeof VAZIO>) => { setF((a) => ({ ...a, ...m })); setErro(''); };

  async function enviar() {
    if (enviando || !escolhido || !livres) return;
    const falta = faltaNoPedido(f);
    if (falta) { setErro(falta); return; }
    const pedido = { unidadeId: livres.unidadeId, tipo, codigo: convite, data: escolhido.data, inicio: escolhido.inicio, nome: f.nome.trim(), telefone: f.telefone, pessoas: Number(f.pessoas),
      festaData: f.festaData || undefined, festaConvidados: f.festaConvidados ? Number(f.festaConvidados) : undefined, autorizaWhatsapp: f.autoriza || undefined };
    // A mesma chave enquanto o pedido é o mesmo: tocar de novo depois de uma queda não cria outro.
    const texto = JSON.stringify(pedido);
    if (envio.current?.pedido !== texto) envio.current = { pedido: texto, chave: crypto.randomUUID() };
    setEnviando(true); setErro('');
    try {
      const { token } = await chamar<{ token: string }>('pedir', empresa, { ...pedido, chave: envio.current.chave, website: f.website });
      // A família abriu outro convite enquanto este era enviado: o pedido está com o buffet, e a página nova não é trocada.
      if (!naTela.current) return;
      // Carga inteira de propósito: a página do pedido lê o link depois do # ao abrir, e o router só troca o endereço depois de desenhar.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`${paginaPublica('/visita', empresa)}/pedido#${token}`);
    } catch (e) {
      setEnviando(false);
      if (e instanceof ErroDaVisita && e.codigo === 'HORARIO_OCUPADO') { setTomado(e.message); buscar(); }
      else setErro(textoDoErro(e, 'Não foi possível confirmar se o pedido chegou. Confira a conexão e toque de novo: ele não vai se repetir.'));
    }
  }

  const semHorario = livres && !livres.horarios.length;
  return <>
    <section className={styles.abertura}><p className={styles.olho}>Venha conhecer</p>
      <h1>{comConvite ? 'Escolha o dia da sua degustação.' : 'Conheça o espaço antes de decidir a festa.'}</h1><p>Escolha um dia e um horário. O buffet confere e responde o seu pedido.</p></section>
    {livres && livres.unidades.length > 1 && <div className={styles.unidades} role="group" aria-label="Unidade">{livres.unidades.map((u) =>
      <button key={u.id ?? ''} type="button" aria-pressed={u.id === atual} disabled={enviando} onClick={() => { if (u.id !== atual) { buscar({ unidade: u.id }); setErro(''); } }}>{u.nome}</button>)}</div>}
    {(tomado || erro) && !escolhido && <p className={styles.erro} role="alert">{tomado || erro}</p>}
    {/* Sempre montado: o leitor de tela só anuncia o que muda dentro dele. */}
    <p className={styles.carregando} role="status">{!lido || trocando ? 'Buscando os horários…' : carregando && livres ? 'Atualizando os horários…' : ''}</p>
    {lido && !livres && <section className={styles.cartao}><h2>Não foi possível carregar os horários</h2><p>Confira a conexão e tente de novo.</p><button type="button" className={styles.primario} disabled={carregando} onClick={() => buscar()}>Tentar de novo</button></section>}
    {semHorario && !trocando && <section className={styles.cartao}><h2>Nenhum horário aberto agora</h2><p>Fale com o buffet para combinar a sua {nome}.</p>
      {whatsapp && <a className={styles.secundario} href={whatsapp} target="_blank" rel="noopener noreferrer">Falar com o buffet no WhatsApp</a>}</section>}
    {livres && !semHorario && !trocando && <EscolhaDeHorario key={livres.unidadeId ?? ''} horarios={livres.horarios} duracaoMin={livres.duracaoMin} nome={nome} escolhido={escolhido} aoEscolher={escolher} relendo={carregando}>
      <form className={styles.form} noValidate onSubmit={(e) => { e.preventDefault(); void enviar(); }}>
        <div className={styles.passo}><span aria-hidden="true">3</span><div><h2>Seus dados</h2></div></div>
        <label>Seu nome<input name="nome" autoComplete="name" maxLength={120} required value={f.nome} onChange={(e) => mudar({ nome: e.target.value })} /></label>
        <label>WhatsApp com DDD<input name="tel" type="tel" inputMode="tel" autoComplete="tel" maxLength={30} required placeholder="(00) 00000-0000" value={f.telefone} onChange={(e) => mudar({ telefone: e.target.value })} /></label>
        <label>Quantas pessoas vão<select name="pessoas" value={f.pessoas} onChange={(e) => mudar({ pessoas: e.target.value })}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        <div className={styles.par}>
          <label>Data da festa (opcional)<input name="festa" type="date" min={livres.hoje ?? undefined} value={f.festaData} onChange={(e) => mudar({ festaData: e.target.value })} /></label>
          <label>Convidados (opcional)<input name="convidados" type="number" inputMode="numeric" min={1} max={5000} value={f.festaConvidados} onChange={(e) => mudar({ festaConvidados: e.target.value })} /></label>
        </div>
        <label className={styles.linha}><input type="checkbox" name="aceita" checked={f.autoriza} onChange={(e) => mudar({ autoriza: e.target.checked })} />Quero receber mensagens do buffet pelo WhatsApp</label>
        <div className={styles.armadilha} aria-hidden="true"><label>Site<input name="website" tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => mudar({ website: e.target.value })} /></label></div>
        {erro && <p className={styles.erro} role="alert">{erro}</p>}
        <button type="submit" className={styles.primario} disabled={enviando}>{enviando ? 'Enviando…' : `Pedir ${nome}: ${escolhido ? `${diaCurto(escolhido.data)}, ${horaCurta(escolhido.inicio)}` : ''}`}</button>
        <p className={styles.miudo}>A {nome} só vale depois que o buffet confirmar. Usamos seus dados para responder este pedido e falar da sua festa.</p>
      </form>
    </EscolhaDeHorario>}
  </>;
}
