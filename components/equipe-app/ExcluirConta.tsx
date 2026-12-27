'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { postarPublico } from '@/components/acesso/token';
import type { PreviaDaExclusao } from '@/lib/equipe-app/exclusao';
import { quando } from '@/lib/equipe-app/textos';
import e from './AppEquipe.module.css';
import { Campo, Topo } from './pecas';

/**
 * Excluir a própria conta, no Perfil. Antes de confirmar, a pessoa vê o que sai, o que fica com cada buffet e, se tiver festa marcada,
 * quais são: com elas, a conta não sai. Quem confirma é a data de nascimento. Não tem volta.
 */
const URL_CONTA = '/equipe-app/api/conta';

export function ExcluirConta({ hoje, comResponsavel, aoExcluir, aoPerderAcesso }: { hoje: string; comResponsavel: boolean; aoExcluir: () => void; aoPerderAcesso: () => void }) {
  const [previa, setPrevia] = useState<PreviaDaExclusao | null>(null), [ocupado, setOcupado] = useState(false), [erro, setErro] = useState('');
  const [nascimento, setNascimento] = useState(''), [pedir, setPedir] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null), abrir = useRef<HTMLButtonElement>(null), voltar = useRef(false), aberta = !!previa;
  // O foco vai ao título ao abrir e volta ao botão ao desistir.
  useEffect(() => { if (aberta) titulo.current?.focus(); else if (voltar.current) { voltar.current = false; abrir.current?.focus(); } }, [aberta]);

  async function conferir() {
    setOcupado(true); setErro('');
    const r = await postarPublico<PreviaDaExclusao>(URL_CONTA, { acao: 'previa' });
    setOcupado(false);
    if (r.ok) setPrevia(r.data); else if (r.status === 401) aoPerderAcesso(); else setErro(r.erro);
  }
  async function excluir(ev: FormEvent) {
    ev.preventDefault();
    if (!previa) return;
    setOcupado(true); setErro('');
    const r = await postarPublico(URL_CONTA, { acao: 'excluir', nascimento, vistos: previa.vistos, pedirRemocao: pedir });
    if (r.ok) return aoExcluir();
    if (r.status === 401) return aoPerderAcesso();
    // A situação mudou com a prévia aberta (festa ou convite novo): a tela lê de novo, para a pessoa conferir antes de repetir.
    if (r.status === 409) { const nova = await postarPublico<PreviaDaExclusao>(URL_CONTA, { acao: 'previa' }); if (nova.ok) setPrevia(nova.data); }
    setErro(r.erro); setOcupado(false);
  }
  function desistir() { voltar.current = true; setErro(''); setNascimento(''); setPedir(false); setPrevia(null); }

  if (!previa) return <section className={e.card}><h2>Excluir minha conta</h2>
    <p>Você confere o que acontece antes de confirmar.</p>
    {erro && <p className={e.erro} role="alert">{erro}</p>}
    <button ref={abrir} type="button" className={e.secundario} disabled={ocupado} onClick={() => void conferir()}>{ocupado ? 'Conferindo…' : 'Excluir minha conta'}</button></section>;

  const uma = previa.festas.length === 1 && !previa.outraFesta;
  if (previa.festas.length || previa.outraFesta) return <section className={e.aviso}><h2 ref={titulo} tabIndex={-1}>Você ainda tem festa marcada</h2>
    {previa.festas.length > 0 && <p>Para excluir a conta agora, peça ao buffet para tirar você {uma ? 'desta festa' : 'destas festas'}. Ou volte aqui depois que {uma ? 'ela terminar' : 'elas terminarem'}.</p>}
    {previa.festas.length > 0 && <ul className={e.registros}>{previa.festas.map((f, i) => <li key={i} className={e.registro}><div><p className={e.forte}>{f.funcao}, {f.buffet}</p><p className={e.nota}>{quando(f.inicio, f.fim)}</p></div></li>)}</ul>}
    {previa.outraFesta && <p>{previa.festas.length ? 'Você também tem' : 'Você tem'} festa marcada com um buffet que não aparece no aplicativo agora. Fale direto com ele para sair da equipe, ou volte aqui depois da festa. Não conseguiu? Escreva para contato@demerzellabs.com.br.</p>}
    {erro && <p className={e.erro} role="alert">{erro}</p>}
    <button type="button" className={e.secundario} onClick={desistir}>Entendi</button></section>;

  return <form className={e.aviso} onSubmit={excluir}><h2 ref={titulo} tabIndex={-1}>Excluir sua conta</h2>
    <p>Não dá para desfazer.</p>
    <p><strong>Sai agora:</strong> da conta, seu nome, CPF, data de nascimento, e-mail, celular e endereço{comResponsavel ? ', e os dados de quem é responsável por você' : ''}. Você sai do aplicativo em todos os aparelhos. Fica só um registro da conta, sem esses dados.</p>
    {previa.convites > 0 && <p>{previa.convites === 1 ? 'Seu convite sem resposta é cancelado.' : `Seus ${previa.convites} convites sem resposta são cancelados.`}</p>}
    <p><strong>Fica com o buffet:</strong> o cadastro que ele tem de você, com nome e telefone, e o registro das festas, dos valores e da nota. Se você está na lista de espera de uma festa, continua nela.{comResponsavel ? ' A regra que proíbe trabalhar entre 22h e 5h continua valendo por até 2 anos.' : ''}</p>
    <label className={e.marcar}><input type="checkbox" checked={pedir} onChange={ev => setPedir(ev.target.checked)} /><span>Pedir aos buffets que removam meu cadastro</span></label>
    <p className={e.nota}>O pedido vai para todos os buffets em que você já usou o aplicativo. Cada um recebe o pedido e responde por ele. O registro dos pagamentos pode ficar guardado por até 5 anos.</p>
    <Campo nome="Para confirmar, informe sua data de nascimento" id="excluir-nascimento" type="date" min="1900-01-01" max={hoje} required value={nascimento} onChange={ev => { setNascimento(ev.target.value); setErro(''); }} aria-invalid={!!erro} aria-describedby={erro ? 'erro-excluir' : undefined} />
    {erro && <p className={e.erro} role="alert" id="erro-excluir">{erro}</p>}
    <button className={e.perigo} disabled={ocupado}>{ocupado ? 'Excluindo…' : 'Excluir minha conta'}</button>
    <button type="button" className={e.discreto} disabled={ocupado} onClick={desistir}>Cancelar</button></form>;
}

/** Depois de excluir: nada mais abre neste aparelho. */
export function ContaExcluida() {
  return <><Topo titulo="Sua conta foi excluída" />
    <main className={e.corpo}><section className={e.card}><p>Seus dados saíram do aplicativo e nenhum aparelho entra mais na sua conta.</p>
      <p>Se quiser voltar, peça um link novo ao buffet e faça outro cadastro.</p></section></main></>;
}
