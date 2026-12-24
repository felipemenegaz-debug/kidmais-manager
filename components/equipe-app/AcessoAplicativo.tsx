'use client';
import { useEffect, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { diaEHora, linkWhatsApp } from '@/lib/equipe/convites-mensagem';
import type { comandarAcessoAoApp, consultarAcessoAoApp } from '@/lib/equipe-app/painel';
import { telefoneBr } from '@/lib/equipe-app/codigo';
import { linkDoApp, mensagemDoApp } from '@/lib/equipe-app/textos';
import e from './AcessoAplicativo.module.css';

/**
 * Acesso do profissional ao aplicativo, para a ficha da pessoa na página Equipes (M02-F5a). Com a chave do aplicativo desligada, sem a
 * migration 171 ou para fornecedor, não mostra nada. O sistema não envia o link: a Gestão copia ou abre o WhatsApp.
 */
type Dados = Awaited<ReturnType<typeof consultarAcessoAoApp>>;
type Resposta = Awaited<ReturnType<typeof comandarAcessoAoApp>>;

async function pedir<T>(url: string, corpo?: unknown): Promise<{ data?: T; erro: string }> {
  try {
    const r = await adminFetch(url, { cache: 'no-store', ...(corpo ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) } : {}) });
    const j = await r.json().catch(() => null) as { ok?: boolean; data?: T; erro?: string } | null;
    return { data: r.ok && j?.ok ? j.data : undefined, erro: j?.erro ?? 'Não foi possível concluir. Tente de novo.' };
  } catch { return { erro: 'Falha de conexão. Tente de novo.' }; }
}

type Props = { prestadorId: string; nome: string; /** O acesso foi encerrado agora: a lista tira o selo sem recarregar. */ aoEncerrar?: (prestadorId: string) => void };
/** Uma instância por pessoa: trocar de ficha descarta na hora o link e as respostas da anterior. */
export default function AcessoAplicativo(p: Props) { return <Cartao key={p.prestadorId} {...p} />; }

function Cartao({ prestadorId, nome, aoEncerrar }: Props) {
  const url = `/api/admin/equipe/prestadores/${encodeURIComponent(prestadorId)}/aplicativo`;
  const [d, setD] = useState<Dados | null>(null), [mensagem, setMensagem] = useState(''), [destino, setDestino] = useState<Resposta['destino']>(undefined), [copiado, setCopiado] = useState(false);
  const [enviando, setEnviando] = useState(false), [erro, setErro] = useState(''), [confirmar, setConfirmar] = useState(false);
  useEffect(() => {
    let vale = true;
    void pedir<Dados>(url).then(r => { if (vale) setD(r.data ?? null); });
    return () => { vale = false; };
  }, [url]);
  if (!d || !d.disponivel || !d.pessoa) return null;

  async function comandar(acao: 'emitir' | 'encerrar') {
    setEnviando(true); setErro(''); setCopiado(false); setMensagem('');
    const r = await pedir<Resposta>(url, { acao });
    setEnviando(false); setConfirmar(false);
    if (!r.data) return setErro(r.erro);
    setD(r.data);
    if (acao === 'encerrar') aoEncerrar?.(prestadorId);
    setDestino(r.data.destino);
    if (r.data.segredo) setMensagem(mensagemDoApp({ nome, buffet: r.data.buffet, link: linkDoApp(window.location.origin, r.data.segredo) }));
  }
  const l = d.link;
  return <section className={e.caixa} aria-label="Acesso ao aplicativo">
    <h3>Aplicativo da equipe</h3>
    <p>{d.entrouEm ? `${nome} usa o aplicativo desde ${diaEHora(d.entrouEm)}.` : l?.vale ? `O link gerado ainda não foi usado. Vale até ${diaEHora(l.expiraEm)}.` : l ? 'O último link venceu sem uso. Gere um novo.' : d.contaExcluidaEm ? `${nome} excluiu a conta do aplicativo em ${diaEHora(d.contaExcluidaEm)}. O cadastro continua aqui.` : d.encerradoEm ? `O acesso de ${nome} foi encerrado em ${diaEHora(d.encerradoEm)}.` : `${nome} ainda não tem acesso ao aplicativo.`}</p>
    {d.remocaoPedidaEm && <div className={e.menor}><p>Em {diaEHora(d.remocaoPedidaEm)}, {nome} pediu para você remover este cadastro. Para atender, use “Remover dados a pedido”, no fim desta ficha. Este aviso fica aqui até a remoção.{d.entrouEm && ' Depois do pedido, o aplicativo voltou a ser usado com este cadastro: converse antes de remover.'}</p></div>}
    {d.contato && <p>Contato que {nome} informou: {telefoneBr(d.contato.telefone)}.{d.contato.endereco ? ` Endereço: ${d.contato.endereco}.` : ' Endereço ainda não informado.'}</p>}
    {d.menorDeIdade && <div className={e.menor}><p>{d.contaExcluidaEm ? `${nome} tinha menos de 18 anos quando excluiu a conta.` : `${nome} tem menos de 18 anos.`} Não pode trabalhar entre 22h e 5h. Também não deve servir bebida alcoólica.{d.contaExcluidaEm ? ' Sem a data de nascimento, este aviso fica por 2 anos depois da exclusão da conta.' : ''}</p>
      {d.responsavel && <p>Responsável: {d.responsavel.nome}, {d.responsavel.telefone}.</p>}</div>}
    {mensagem && <><p className={e.mensagem}>{mensagem}</p><p className={e.nota}>Este link aparece só agora. Ele é pessoal: mande direto para {nome}. O sistema não envia nada.</p>
      <div className={e.acoes}><button type="button" className={e.principal} onClick={() => navigator.clipboard.writeText(mensagem).then(() => setCopiado(true), () => setErro('Não foi possível copiar. Selecione o texto e copie.'))}>{copiado ? 'Copiado' : 'Copiar mensagem'}</button>
        {!destino?.confirmar && <a href={linkWhatsApp(destino?.telefone ?? null, mensagem)} target="_blank" rel="noopener noreferrer">Abrir no WhatsApp</a>}</div>
      {destino?.confirmar && <p className={e.erro} role="alert">O celular deste cadastro não é o que {nome} usa no aplicativo. Confirme o número com a pessoa antes de mandar o link.</p>}</>}
    {erro && <p className={e.erro} role="alert">{erro}</p>}
    {confirmar ? <><p>{nome} deixa de ver as festas deste buffet no aplicativo na hora. O cadastro e o histórico continuam aqui.</p>
      <div className={e.acoes}><button type="button" disabled={enviando} onClick={() => setConfirmar(false)}>Manter acesso</button><button type="button" disabled={enviando} onClick={() => void comandar('encerrar')}>Encerrar acesso</button></div></>
      : <div className={e.acoes}>
        {d.podeGerar && !mensagem && <button type="button" className={e.principal} disabled={enviando} onClick={() => void comandar('emitir')}>{l || d.entrouEm ? 'Gerar link novo' : 'Gerar link de acesso'}</button>}
        {d.podeEncerrar && <button type="button" disabled={enviando} onClick={() => setConfirmar(true)}>Encerrar acesso</button>}</div>}
    {d.podeGerar && !mensagem && <p className={e.nota}>O link vale por 72 horas e abre em até dois aparelhos.{l?.vale ? ' Gerar um novo cancela o anterior.' : ''}</p>}
  </section>;
}
