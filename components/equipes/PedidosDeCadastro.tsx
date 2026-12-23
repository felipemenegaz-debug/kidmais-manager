'use client';

import { useEffect, useState } from 'react';
import qrcode from 'qrcode-generator';
import { dialogo } from '@/components/JanelaConfirmacao';
import { adminFetch } from '@/lib/http/admin-fetch';
import { linkDeCadastro, telefoneBr } from '@/lib/equipe-app/codigo';
import type { CadastrosDoApp } from '@/lib/equipe-app/pedidos';
import { linkDoApp, mensagemDoApp } from '@/lib/equipe-app/textos';
import { linkWhatsApp } from '@/lib/equipe/convites-mensagem';
import { erroHumano } from '@/lib/festas/ux';
import base from '@/components/festas/festa.module.css';
import styles from './profissionais.module.css';

/** Cadastro pelo aplicativo (M02-F5b): código para divulgar e pedidos para a Gestão aprovar ou recusar. Sem a chave, sem a 178 ou para quem não é Gestão, não mostra nada. */
type Aprovado = { nome: string; telefone: string; segredo: string; buffet: string };
type Resposta = CadastrosDoApp & { aprovado?: Aprovado };
const ROTA = '/api/admin/equipe/cadastros';

async function pedir(corpo?: unknown): Promise<{ data: Resposta | null; erro: string }> {
  try {
    const r = await adminFetch(ROTA, corpo ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) } : { cache: 'no-store' });
    if (!corpo && r.status === 404) return { data: null, erro: '' }; // chave desligada: nada a mostrar
    const j = await r.json().catch(() => null);
    return r.ok && j?.ok ? { data: j.data as Resposta, erro: '' } : { data: null, erro: erroHumano(j?.erro ?? (corpo ? 'Não foi possível salvar.' : 'Tente de novo em instantes.')) };
  } catch { return { data: null, erro: 'Não foi possível falar com o servidor. Confira a conexão e tente de novo.' }; }
}
function Qr({ texto }: { texto: string }) {
  const q = qrcode(0, 'M'); q.addData(texto); q.make();
  const n = q.getModuleCount(), d: string[] = [];
  for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) if (q.isDark(y, x)) d.push(`M${x + 4} ${y + 4}h1v1h-1z`);
  return <svg className={styles.qr} viewBox={`0 0 ${n + 8} ${n + 8}`} role="img" aria-label="QR do cadastro pelo aplicativo" shapeRendering="crispEdges"><rect width="100%" height="100%" fill="#fff" /><path d={d.join('')} fill="#000" /></svg>;
}

export default function PedidosDeCadastro({ aoMudar, aoLer }: { aoMudar: () => void; aoLer: (usam: string[]) => void }) {
  const [d, setD] = useState<Resposta | null>(null), [enviando, setEnviando] = useState(false), [erro, setErro] = useState(''), [verQr, setVerQr] = useState(false), [copiado, setCopiado] = useState('');
  const [aprovado, setAprovado] = useState<Aprovado | null>(null), [vez, setVez] = useState(0);
  useEffect(() => { let vale = true; void pedir().then(r => { if (!vale) return; setD(r.data); setErro(r.erro); if (r.data?.disponivel) aoLer(r.data.usamOAplicativo); }); return () => { vale = false; }; }, [aoLer, vez]);
  if (!d && erro) return <section className={base.card}><h2>Cadastro pelo aplicativo</h2><p className={styles.erro} role="alert">Não foi possível ler os pedidos de cadastro. {erro}</p>
    <div className={styles.acoes}><button type="button" onClick={() => setVez(vez + 1)}>Tentar de novo</button></div></section>;
  if (!d?.disponivel) return null;

  async function mandar(corpo: Record<string, unknown>) {
    setEnviando(true); setErro('');
    const r = await pedir(corpo);
    setEnviando(false);
    if (!r.data) { setErro(r.erro); const novo = await pedir(); if (novo.data) setD(novo.data); return; }
    setD(r.data);
    if (corpo.acao === 'aprovar') { setAprovado(r.data.aprovado ?? null); aoMudar(); }
  }
  async function recusar(id: string, nome: string) {
    if (await dialogo.confirmar('Recusar pedido', `Os dados de ${nome} saem deste pedido. O sistema não avisa a pessoa.`)) void mandar({ acao: 'recusar', pedidoId: id });
  }
  async function pausar() {
    if (await dialogo.confirmar('Pausar cadastros', 'O código e o QR param de funcionar até você ligar de novo. Os pedidos já enviados continuam aqui.')) { setVerQr(false); void mandar({ acao: 'pausar' }); }
  }
  const copiar = (qual: string, texto: string) => navigator.clipboard.writeText(texto).then(() => setCopiado(qual), () => setErro('Não foi possível copiar. Selecione o texto e copie.'));
  const link = d.codigo ? linkDeCadastro(window.location.origin, d.codigo) : '';
  const mensagem = aprovado ? mensagemDoApp({ nome: aprovado.nome, buffet: aprovado.buffet, link: linkDoApp(window.location.origin, aprovado.segredo) }) : '';
  return <>
    {aprovado && <section className={`${base.card} ${styles.pronto}`} role="status"><h2>Pedido de {aprovado.nome} aprovado</h2>
      <p className={styles.mensagem}>{mensagem}</p><p className={styles.detalhe}>Este link aparece só agora e é pessoal. Mande direto para {aprovado.nome}. O sistema não envia nada.</p>
      <div className={styles.acoes}><a className={styles.principal} href={linkWhatsApp(aprovado.telefone, mensagem)} target="_blank" rel="noopener noreferrer">Abrir no WhatsApp</a>
        <button type="button" className={styles.leve} onClick={() => void copiar('mensagem', mensagem)}>{copiado === 'mensagem' ? 'Copiado' : 'Copiar mensagem'}</button>
        <button type="button" className={styles.leve} onClick={() => setAprovado(null)}>Fechar</button></div></section>}
    {erro && <p className={styles.erro} role="alert">{erro}</p>}
    {d.pedidos.length > 0 && <section className={base.card}><h2>{d.pedidos.length === 1 ? '1 pedido para analisar' : `${d.pedidos.length} pedidos para analisar`}</h2>
      {aprovado && <p className={styles.detalhe}>Mande o link de {aprovado.nome} e toque em Fechar para analisar o próximo.</p>}
      <ul className={styles.lista}>{d.pedidos.map(p => <li key={p.id} className={styles.pedido}>
        <div><span className={styles.nome}>{p.nome}</span><span className={styles.detalhe}>{p.funcoes.join(', ')}</span><span className={styles.detalhe}>{telefoneBr(p.telefone)}</span>
          {p.menorDeIdade && <span className={styles.alerta}>Tem 16 ou 17 anos. Não pode trabalhar entre 22h e 5h.</span>}
          {p.cadastros.length > 0 && <span className={styles.alerta}>Este telefone já está em {p.cadastros.map(c => c.nome + (c.ativo ? '' : ' (inativo)')).join(' e ')}.</span>}</div>
        <div className={styles.acoes}>
          {p.cadastros.filter(c => c.ativo).map(c => <button key={c.id} type="button" className={base.destaque} disabled={enviando || !!aprovado} onClick={() => void mandar({ acao: 'aprovar', pedidoId: p.id, cadastroId: c.id })}>Aprovar em {c.nome}</button>)}
          {p.cadastros.filter(c => !c.ativo).map((c, k) => <button key={c.id} type="button" className={k > 0 || p.cadastros.some(x => x.ativo) ? styles.leve : base.destaque} disabled={enviando || !!aprovado} onClick={() => void mandar({ acao: 'aprovar', pedidoId: p.id, cadastroId: c.id, reativar: true })}>Reativar {c.nome} e aprovar</button>)}
          <button type="button" className={p.cadastros.length ? styles.leve : base.destaque} disabled={enviando || !!aprovado} onClick={() => void mandar({ acao: 'aprovar', pedidoId: p.id, ...(p.cadastros.length ? { criarOutro: true } : {}) })}>{p.cadastros.length ? 'Aprovar como novo' : 'Aprovar e gerar link'}</button>
          <button type="button" className={styles.leve} disabled={enviando || !!aprovado} onClick={() => void recusar(p.id, p.nome)}>Recusar</button></div></li>)}</ul></section>}
    <section className={base.card}><h2>Cadastro pelo aplicativo</h2>
      {d.codigo ? <><p>Divulgue o link ou o QR para quem quer trabalhar com você. Código: <strong className={styles.codigo}>{d.codigo}</strong></p>
        <div className={styles.acoes}><button type="button" onClick={() => void copiar('link', link)}>{copiado === 'link' ? 'Link copiado' : 'Copiar link'}</button>
          <button type="button" className={styles.leve} aria-expanded={verQr} onClick={() => setVerQr(!verQr)}>{verQr ? 'Esconder QR' : 'Ver QR'}</button>
          <button type="button" className={styles.leve} disabled={enviando} onClick={() => void pausar()}>Pausar</button></div>{verQr && <Qr texto={link} />}</>
        : <><p>Quem quer trabalhar com você se cadastra pelo aplicativo e o pedido aparece aqui para você aprovar.</p><button type="button" disabled={enviando} onClick={() => void mandar({ acao: 'abrir' })}>Ligar cadastros</button></>}
    </section>
  </>;
}
