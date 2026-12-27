'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { postarPublico } from '@/components/acesso/token';
import { codigoDoTexto } from '@/lib/equipe-app/codigo';
import { idadeEm } from '@/lib/equipe-app/idade';
import { MSG_MENOR_DE_16 } from '@/lib/equipe-app/textos';
import e from './AppEquipe.module.css';
import { CampoData } from './CampoData';
import { Campo, Topo } from './pecas';

/** Cadastro pelo aplicativo (M02-F5b): a pessoa usa o código do buffet e manda o pedido. A entrada continua pelo link pessoal, depois da aprovação. */
const PEDIDO = '/equipe-app/api/pedido';

export function QueroMeCadastrar({ aoAbrir }: { aoAbrir: (codigo: string) => void }) {
  const [texto, setTexto] = useState(''), [erro, setErro] = useState('');
  function continuar(ev: FormEvent) {
    ev.preventDefault();
    const c = codigoDoTexto(texto);
    if (c) aoAbrir(c); else setErro('O código tem 6 letras e números. Confira com o buffet.');
  }
  return <form className={e.card} onSubmit={continuar}>
    <h2>Quero me cadastrar</h2>
    <p>Use o código do buffet em que você quer trabalhar. Ele está no link ou no QR que o buffet divulga.</p>
    <Campo nome="Código do buffet" id="codigo" value={texto} onChange={ev => { setTexto(ev.target.value); setErro(''); }} autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-invalid={!!erro} aria-describedby={erro ? 'erro-codigo' : undefined} />
    {erro && <p className={e.erro} role="alert" id="erro-codigo">{erro}</p>}
    <button className={e.botao} disabled={!texto.trim()}>Continuar</button>
  </form>;
}

type Lido = { codigo: string; vez: number; buffet?: string; erro?: string };
export function PedirCadastro({ codigo, hoje, privacidadeVersao, aoVoltar }: { codigo: string; hoje: string; privacidadeVersao: string; aoVoltar: () => void }) {
  const [vez, setVez] = useState(0), [lido, setLido] = useState<Lido | null>(null), [enviado, setEnviado] = useState(false);
  const [f, setF] = useState({ nome: '', telefone: '', nascimento: '', funcoes: '' }), [ciente, setCiente] = useState(false), [enviando, setEnviando] = useState(false), [erro, setErro] = useState('');
  useEffect(() => {
    let vale = true;
    void postarPublico<{ buffet: string }>(PEDIDO, { acao: 'ver', codigo }).then(r => { if (vale) setLido({ codigo, vez, ...(r.ok ? { buffet: r.data.buffet } : { erro: r.erro }) }); });
    return () => { vale = false; };
  }, [codigo, vez]);
  const b = lido?.codigo === codigo && lido.vez === vez ? lido : null;
  if (!b) return <><Topo titulo="Abrindo…" /><main className={e.corpo} aria-busy="true"><p className={e.sub}>Só um instante.</p></main></>;
  if (!b.buffet) return <><Topo titulo="Não deu para abrir" voltar={aoVoltar} /><main className={e.corpo}><p className={e.erro} role="alert">{b.erro}</p><button type="button" className={e.botao} onClick={() => setVez(vez + 1)}>Tentar de novo</button></main></>;
  if (enviado) return <><Topo titulo="Pedido enviado" sub={b.buffet} /><main className={e.corpo}><section className={e.card}><h2>Agora é com o buffet</h2>
    <p>{b.buffet} vai olhar seu cadastro. Se aprovar, manda para o seu celular um link pessoal para você entrar.</p><p className={e.nota}>Quem decide é o buffet. Se demorar, fale direto com ele.</p>
    <button type="button" className={e.secundario} onClick={aoVoltar}>Voltar ao início</button></section></main></>;
  const idade = idadeEm(f.nascimento, hoje), pequena = idade !== null && idade < 16;
  const campo = (k: keyof typeof f) => ({ id: k, value: f[k], required: true, onChange: (ev: React.ChangeEvent<HTMLInputElement>) => { setF({ ...f, [k]: ev.target.value }); setErro(''); } });
  async function enviar(ev: FormEvent) {
    ev.preventDefault(); setEnviando(true); setErro('');
    const r = await postarPublico(PEDIDO, { acao: 'enviar', codigo, nome: f.nome, telefone: f.telefone, nascimento: f.nascimento, funcoes: f.funcoes.split(',').map(x => x.trim()).filter(Boolean), ciente, privacidadeVersao });
    setEnviando(false);
    if (r.ok) { setEnviado(true); window.scrollTo(0, 0); } else setErro(r.erro);
  }
  return <><Topo titulo={'Trabalhar com ' + b.buffet} sub="Conte quem você é. O buffet analisa e responde." voltar={aoVoltar} />
    <main className={e.corpo}><form className={e.card} onSubmit={enviar}>
      <Campo nome="Nome completo" autoComplete="name" {...campo('nome')} />
      <Campo nome="Celular com WhatsApp, com DDD" type="tel" autoComplete="tel" {...campo('telefone')} />
      <CampoData nome="Data de nascimento" id="nascimento" autoComplete="bday" hoje={hoje} valor={f.nascimento} aoMudar={v => { setF(x => ({ ...x, nascimento: v })); setErro(''); }} />
      <Campo nome="O que você faz (separe por vírgula)" placeholder="Monitor, garçom" autoComplete="off" {...campo('funcoes')} />
      {pequena && <p className={e.erro} role="alert">{MSG_MENOR_DE_16}</p>}
      <p className={e.nota}>O buffet vê seu nome, seu celular, o que você faz e se você tem menos de 18 anos. Se ele recusar, seus dados são apagados do pedido. Enquanto ele não responde, o pedido fica guardado. Desistiu? Peça ao buffet para recusar.</p>
      <label className={e.marcar}><input type="checkbox" required checked={ciente} onChange={ev => setCiente(ev.target.checked)} /><span>Li o <a href="/privacidade" target="_blank" rel="noopener">aviso de privacidade</a>.</span></label>
      {erro && <p className={e.erro} role="alert">{erro}</p>}
      <button className={e.botao} disabled={enviando || pequena}>{enviando ? 'Enviando…' : 'Enviar meu cadastro'}</button>
    </form></main></>;
}
