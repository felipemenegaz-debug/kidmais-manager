'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { adminFetch } from '@/lib/http/admin-fetch';
import { daEmpresa, diasDeSilencio, DIAS_SILENCIO, DIAS_SILENCIO_PADRAO, LIMITE_PERGUNTAS_APROVADAS, type ConfiguracaoAtendimento as Configuracao } from '@/lib/whatsapp/atendimento/core';
import { perguntaComDadoPessoal } from '@/lib/whatsapp/atendimento/sem-fonte-texto';
import PerguntasSemFonte from './PerguntasSemFonte';
import { mostrarSugestaoParcelamento, PERGUNTA_SUGERIDA_PARCELAMENTO } from './sugestao-pagamento';
import TestarWallE from './TestarWallE';
import { bloqueioDoCodigo, type BloqueioAtendimento } from '@/lib/whatsapp/atendimento/acesso-tela';
import { DIAS_SEMANA, LIMITE_EMAILS_AVISO, NOME_DIA, type DiaSemana, type HorarioEquipe } from '@/lib/whatsapp/atendimento/horario';
import styles from './atendimento.module.css';

type LinkPublico = { ok: true; link: string } | { ok: false; motivo: 'OUTRA_EMPRESA' | 'NAO_CONFIGURADO' | 'ORIGEM_NAO_SEGURA' | 'PAGINA_INDISPONIVEL' };
type Dados = { configuracao: Configuracao | null; automacaoDisponivel: boolean; podeConfigurar: boolean; wallE?: { disponivel: boolean; linkPublico?: LinkPublico } };
const nova = (): Configuracao => ({ ativo: false, nome: '', perguntas: [], limites: { respostasPor24h: 20 }, wallE: { ativo: false } });
/** Sem a 082 o Wall-e não existe neste ambiente: a chave não é gravada (o atendimento da fase B segue igual). */
/** Sem a 082 (Wall-e indisponível): nem o Wall-e nem os e-mails de aviso vão (a marca do aviso mora na 082; Astra r2, P2). */
function semWallE(c: Configuracao): Configuracao { const copia = { ...c }; delete copia.wallE; delete copia.avisoEquipe; delete copia.silencioCelularDias; return copia; }
/** Ordem da tela: a semana começa na segunda. */
const DIAS_TELA: DiaSemana[] = [...DIAS_SEMANA.slice(1), DIAS_SEMANA[0]];
const FAIXA_PADRAO = { inicio: '09:00', fim: '18:00' };
const TEXTO_SILENCIO: Record<(typeof DIAS_SILENCIO)[number], [string, string]> = { 1: ['1 dia', 'O Wall-e volta mais rápido'], 7: ['7 dias', 'Recomendado'], 15: ['15 dias', 'Para negociações longas'] };
/** E-mails digitados (um por linha, vírgula ou ponto e vírgula) → lista sem repetição, em minúsculas. */
function emailsDoTexto(texto: string) { return [...new Set(texto.split(/[\s,;]+/).map(e => e.trim().toLowerCase()).filter(Boolean))]; }
/** Campos opcionais da fatia 8 só vão gravados quando preenchidos: configuração sem eles fica exatamente como era. */
function comEquipe(c: Configuracao, emailsTexto: string): Configuracao {
  const copia = { ...c };
  const horario = Object.fromEntries(DIAS_SEMANA.filter(d => c.horarioEquipe?.[d]).map(d => [d, c.horarioEquipe![d]])) as HorarioEquipe;
  if (Object.keys(horario).length) copia.horarioEquipe = horario; else delete copia.horarioEquipe;
  const emails = emailsDoTexto(emailsTexto);
  if (emails.length) copia.avisoEquipe = { emails }; else delete copia.avisoEquipe;
  if (diasDeSilencio(c) === DIAS_SILENCIO_PADRAO) delete copia.silencioCelularDias;
  return copia;
}
/** Por que o link público não sai, em linguagem de atendimento (o detalhe técnico fica com quem configura o servidor). */
const SEM_LINK: Record<Extract<LinkPublico, { ok: false }>['motivo'], string> = {
  NAO_CONFIGURADO: 'A página pública de disponibilidade ainda não está ligada neste servidor. Enquanto isso, o Wall-e consulta a agenda e a equipe conduz a contratação.',
  OUTRA_EMPRESA: 'A página pública deste servidor atende outra empresa. O Wall-e não envia esse link nas conversas desta empresa.',
  ORIGEM_NAO_SEGURA: 'O endereço público do sistema precisa usar https para o link ser enviado aos clientes.',
  PAGINA_INDISPONIVEL: 'A página pública desta empresa ainda não está disponível (depende do orçamento online no plano e do endereço por empresa ligado neste servidor). Enquanto isso, o Wall-e consulta a agenda e a equipe conduz a contratação.',
};

/**
 * Configuração do atendimento (representante), em três partes (rodada 40): identidade e boas-vindas (nome, Wall-e e a
 * prévia da saudação), links e atendimento (o link público de disponibilidade e as respostas aprovadas) e, recolhidos,
 * limites e opções avançadas. Separada da conversa: nada aqui fica entre o histórico e a resposta.
 */
export default function ConfiguracaoAtendimento() {
  const [dados, setDados] = useState<Dados | null>(null), [config, setConfig] = useState<Configuracao | null>(null), [erro, setErro] = useState(''), [aviso, setAviso] = useState(''), [ocupado, setOcupado] = useState(false), [bloqueio, setBloqueio] = useState<BloqueioAtendimento | null>(null), [emailsTexto, setEmailsTexto] = useState<string | null>(null), [vinculos, setVinculos] = useState<Record<string, string>>({});
  const carregar = useCallback(async () => {
    try {
      const r = await adminFetch('/api/admin/atendimento'); const json = await r.json();
      const recusa = r.ok ? null : bloqueioDoCodigo(json?.codigo);
      if (recusa) { setDados(null); setBloqueio(recusa); return; }
      if (!r.ok || !json.ok) throw Error(json.erro || 'Não foi possível carregar a configuração.');
      setDados(json.data); setConfig(c => c ?? { ...nova(), ...(json.data.configuracao ?? {}) }); setEmailsTexto(t => t ?? (json.data.configuracao?.avisoEquipe?.emails ?? []).join('\n')); setErro(''); setBloqueio(null);
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível carregar a configuração.'); }
  }, []);
  useEffect(() => { const t = window.setTimeout(() => void carregar(), 0); return () => window.clearTimeout(t); }, [carregar]);
  async function salvar() {
    if (!config || ocupado) return; setOcupado(true); setErro(''); setAviso('');
    const completa = comEquipe(config, emailsTexto ?? '');
    const enviar = dados?.wallE?.disponivel ? completa : semWallE(completa);
    try { const r = await adminFetch('/api/admin/atendimento', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ acao: 'configurar', configuracao: enviar }) }); const json = await r.json(); if (!r.ok || !json.ok) throw Error(json.erro || 'Confira os campos da configuração.'); setAviso('Configuração salva.'); await carregar(); }
    catch (e) { setErro(e instanceof Error ? e.message : 'Falha ao salvar.'); } finally { setOcupado(false); }
  }
  /**
   * Nova resposta aprovada, sempre com a pergunta VAZIA. Vinda da lista de perguntas sem fonte (fatia 7), fica ligada ao
   * grupo só na memória da tela (o texto do cliente nunca é copiado) e o foco vai para a pergunta, que a pessoa escreve.
   */
  function criarResposta(grupoId?: string) {
    if (!config || config.perguntas.length >= LIMITE_PERGUNTAS_APROVADAS) return;
    const id = 'faq_' + crypto.randomUUID().slice(0, 8);
    setConfig({ ...config, perguntas: [...config.perguntas, { id, pergunta: '', resposta: '' }] });
    if (grupoId) { setVinculos(v => ({ ...v, [id]: grupoId })); window.setTimeout(() => document.getElementById('pergunta-' + id)?.focus(), 0); }
  }
  /** Sugestão de parcelamento: a pergunta vem escrita; a resposta começa vazia e recebe o foco (a empresa escreve). */
  function usarSugestaoParcelamento() {
    if (!config || config.perguntas.length >= LIMITE_PERGUNTAS_APROVADAS) return;
    const id = 'faq_' + crypto.randomUUID().slice(0, 8);
    setConfig({ ...config, perguntas: [...config.perguntas, { id, pergunta: PERGUNTA_SUGERIDA_PARCELAMENTO, resposta: '' }] });
    window.setTimeout(() => document.getElementById('resposta-' + id)?.focus(), 0);
  }
  /** Pergunta salva com o mesmo id e o mesmo texto: o servidor aceita (exceção das antigas); a tela só aponta as novas ou alteradas. */
  const salvasPorId = new Map((dados?.configuracao?.perguntas ?? []).map(p => [p.id, p.pergunta]));
  const perguntaInvalida = (p: { id: string; pergunta: string }) => salvasPorId.get(p.id)?.trim() !== p.pergunta.trim() && perguntaComDadoPessoal(p.pergunta);
  const esgotado = (config?.perguntas.length ?? 0) >= LIMITE_PERGUNTAS_APROVADAS;
  const link = dados?.wallE?.linkPublico;
  const nome = config?.nome.trim() || 'sua empresa';
  return <main className={styles.pagina}>
    <header className={styles.topo}><div><h1>Configurações do atendimento</h1><p>Como o Wall-e se apresenta, o que ele envia e até onde ele vai.</p></div><div className={styles.acoes}><Link href="/admin/atendimento">Voltar ao atendimento</Link><Link href="/admin/atendimento/biblioteca">Biblioteca</Link><Link href="/admin/atendimento/privacidade">Privacidade</Link></div></header>
    {bloqueio && <section className={styles.bloqueio} role="alert" data-bloqueio={bloqueio.tipo}><h2>{bloqueio.titulo}</h2><p>{bloqueio.orientacao}</p></section>}
    {erro && <p className={styles.erro} role="alert">{erro}</p>}
    {aviso && <p role="status" className={styles.aviso}>{aviso}</p>}
    {!dados && !erro && !bloqueio && <p aria-live="polite">Carregando configuração…</p>}
    {dados && !dados.podeConfigurar && <p>Só o representante autorizado altera a configuração do atendimento.</p>}
    {dados?.podeConfigurar && config && <form className={styles.secoesConfig} onSubmit={e => { e.preventDefault(); void salvar(); }} aria-busy={ocupado || undefined}>
      <section className={styles.painel} aria-labelledby="config-identidade"><h2 id="config-identidade">Identidade e boas-vindas</h2>
        <label>Nome da empresa (como o Wall-e se apresenta)<input value={config.nome} required minLength={2} maxLength={100} onChange={e => setConfig({ ...config, nome: e.target.value })} /></label>
        <p className={styles.nota}>Assim o cliente é recebido na primeira mensagem (o cumprimento acompanha o dele):</p>
        <p className={styles.previaSaudacao} aria-label="Prévia da saudação">{`Boa tarde! Tudo bem, e você? Sou o Wall-e, agente inteligente ${daEmpresa(nome)}. Se preferir falar com uma pessoa da equipe, é só pedir.`}</p>
        <label className={styles.opcao}><input type="checkbox" disabled={!dados.automacaoDisponivel} checked={config.ativo} onChange={e => setConfig({ ...config, ativo: e.target.checked })} />Responder os clientes automaticamente</label>
        {!dados.automacaoDisponivel && <p className={styles.nota}>Só pode ser ligado depois da ativação no servidor deste ambiente.</p>}
        {dados.wallE?.disponivel
          ? <label className={styles.opcao}><input type="checkbox" checked={!!config.wallE?.ativo} onChange={e => setConfig({ ...config, wallE: { ativo: e.target.checked } })} />Wall-e atende com as informações oficiais da empresa</label>
          : <p className={styles.nota}>O Wall-e fica disponível depois da atualização deste ambiente. Até lá vale o atendimento com as respostas aprovadas.</p>}
      </section>
      <section className={styles.painel} aria-labelledby="config-links"><h2 id="config-links">Links e atendimento</h2>
        <h3>Link público de disponibilidade</h3>
        {link?.ok ? <>
          <p className={styles.linkPublico}><code>{link.link}</code><a href={link.link} target="_blank" rel="noopener noreferrer">Abrir a página<span className={styles.oculto}> pública de disponibilidade (nova aba)</span></a></p>
          <p className={styles.nota}>O Wall-e envia este link quando o cliente pergunta por datas ou quer fechar. Enviar o link não reserva nada: a data só fica garantida quando a contratação é concluída. É o mesmo link para todos — diferente do link do contrato de cada cliente, que só a equipe envia.</p>
        </> : <p className={styles.nota}>{link ? SEM_LINK[link.motivo] : 'Disponível depois da atualização deste ambiente.'}</p>}
        <h3>Respostas aprovadas</h3>
        <p className={styles.nota}>Perguntas frequentes com a resposta exata da empresa. São usadas como estão; nada de preço, desconto, disponibilidade ou condição é criado.</p>
        {config.perguntas.map((p, index) => <fieldset key={p.id}><legend>Resposta {index + 1}</legend><label>Pergunta do cliente<input id={'pergunta-' + p.id} value={p.pergunta} placeholder="Escreva de forma geral, sem nome nem contato" required minLength={3} maxLength={250} aria-invalid={perguntaInvalida(p) || undefined} aria-describedby={perguntaInvalida(p) ? 'pergunta-dado-' + p.id : undefined} onChange={e => setConfig({ ...config, perguntas: config.perguntas.map((x, i) => i === index ? { ...x, pergunta: e.target.value } : x) })} /></label>{perguntaInvalida(p) && <p id={'pergunta-dado-' + p.id} className={styles.erro}>Esta pergunta tem dado pessoal ou um trecho omitido. Reescreva de forma geral, sem dados do cliente.</p>}<label>Resposta aprovada<textarea id={'resposta-' + p.id} value={p.resposta} required minLength={3} maxLength={1500} onChange={e => setConfig({ ...config, perguntas: config.perguntas.map((x, i) => i === index ? { ...x, resposta: e.target.value } : x) })} /></label><button type="button" onClick={() => setConfig({ ...config, perguntas: config.perguntas.filter((_, i) => i !== index) })}>Remover resposta<span className={styles.oculto}> {index + 1}</span></button></fieldset>)}
        <button type="button" disabled={esgotado} onClick={() => criarResposta()}>Adicionar resposta</button>
        {dados.wallE?.disponivel && mostrarSugestaoParcelamento(config.perguntas, LIMITE_PERGUNTAS_APROVADAS) && <div className={styles.semFonte} role="note" aria-labelledby="sugestao-parcelamento">
          <h4 id="sugestao-parcelamento">Sugestão: parcelamento</h4>
          <p className={styles.nota}>O Wall-e já informa as formas de pagamento e os descontos cadastrados em <Link href="/admin/configuracoes/descontos">Descontos e formas de pagamento</Link>. Em quantas vezes o cliente pode parcelar (e se aceita boleto ou dinheiro) não fica lá: sem uma resposta aprovada, ele diz que isso é definido na contratação.</p>
          <p className={styles.nota}>A resposta aprovada vale para a pergunta escrita exatamente assim. As demais perguntas de pré-venda que o Wall-e reconhece recebem as formas de pagamento cadastradas; outras redações podem seguir para a equipe.</p>
          <div><button type="button" onClick={usarSugestaoParcelamento}>Responder “{PERGUNTA_SUGERIDA_PARCELAMENTO}”</button></div>
        </div>}
        {esgotado && <p className={styles.limiteEsgotado} role="status">Limite de {LIMITE_PERGUNTAS_APROVADAS} respostas aprovadas atingido: remova uma resposta para criar outra.</p>}
        {dados.wallE?.disponivel && <PerguntasSemFonte salvas={dados.configuracao?.perguntas ?? []} formulario={config.perguntas} vinculos={vinculos} limite={LIMITE_PERGUNTAS_APROVADAS} onCriar={criarResposta} />}
      </section>
      <section className={styles.painel} aria-labelledby="config-equipe"><h2 id="config-equipe">Horário da equipe e avisos</h2>
        <p className={styles.nota}>Fora deste horário (de Brasília), quando o Wall-e passa a conversa para a equipe, ele avisa o cliente quando a equipe responde, com uma frase fixa. Sem horário marcado, nada muda.</p>
        {DIAS_TELA.map(dia => { const f = config.horarioEquipe?.[dia] ?? null; const mudar = (nova: { inicio: string; fim: string } | null) => setConfig({ ...config, horarioEquipe: { ...config.horarioEquipe, [dia]: nova } });
          return <fieldset key={dia} className={styles.diaHorario}><legend>{NOME_DIA[dia]}</legend>
            <label className={styles.opcao}><input type="checkbox" checked={!!f} onChange={e => mudar(e.target.checked ? FAIXA_PADRAO : null)} />Atende<span className={styles.oculto}> {NOME_DIA[dia]}</span></label>
            {f && <><label>Das<input type="time" required value={f.inicio} onChange={e => mudar({ ...f, inicio: e.target.value })} /></label><label>às<input type="time" required value={f.fim} onChange={e => mudar({ ...f, fim: e.target.value })} /></label></>}
          </fieldset>; })}
        <label>E-mails que recebem os avisos do atendimento (até {LIMITE_EMAILS_AVISO}, um por linha)<textarea value={dados.wallE?.disponivel ? emailsTexto ?? '' : ''} rows={3} disabled={!dados.wallE?.disponivel} onChange={e => setEmailsTexto(e.target.value)} aria-describedby="aviso-ajuda" /></label>
        {!dados.wallE?.disponivel && <p className={styles.nota} role="note">O aviso por e-mail ainda não está disponível neste ambiente: depende da mesma atualização do servidor que traz o Wall-e. Enquanto isso, acompanhe a fila pelo selo do Atendimento no menu.</p>}
        <p id="aviso-ajuda" className={styles.nota}>Só e-mails de pessoas com acesso ao Atendimento desta empresa (Gestão ou Administrativo). O aviso traz o motivo e o link da conversa, que pede login; nunca as mensagens do cliente. Um aviso por conversa passada, e um quando o mês chega a 80% e a 100% do limite de mensagens. Deixe vazio para não avisar.</p>
      </section>
      {dados.wallE?.disponivel && <section className={styles.painel} aria-labelledby="config-celular"><h2 id="config-celular">Quando a equipe responde pelo celular</h2>
        <p id="celular-ajuda" className={styles.nota}>O Wall-e fica quieto só nessa conversa. O prazo conta de novo a cada resposta da equipe pelo celular. Para ele voltar antes, abra a conversa e use “Devolver ao Wall-e”.</p>
        <fieldset className={styles.diasSilencio} aria-describedby="celular-ajuda"><legend className={styles.oculto}>Dias de silêncio do Wall-e</legend>
          {DIAS_SILENCIO.map(d => <label key={d} className={styles.opcao}><input type="radio" name="dias-silencio" value={d} checked={diasDeSilencio(config) === d} onChange={() => setConfig({ ...config, silencioCelularDias: d })} /><span><strong>{TEXTO_SILENCIO[d][0]}</strong> <small>{TEXTO_SILENCIO[d][1]}</small></span></label>)}
        </fieldset>
        <p className={styles.nota}>Mensagens automáticas do aplicativo do celular, como saudação e ausência, também podem contar como resposta da equipe. Com o Wall-e ligado, deixe essas mensagens desligadas no aplicativo.</p>
      </section>}
      <details className={`${styles.painel} ${styles.maisOpcoes}`}><summary>Limites e opções avançadas</summary>
        <label>Respostas automáticas por conversa em 24 horas<input type="number" inputMode="numeric" required min={1} max={100} value={config.limites.respostasPor24h} onChange={e => setConfig({ ...config, limites: { respostasPor24h: Number(e.target.value) } })} aria-describedby="limite-ajuda" /></label>
        <p id="limite-ajuda" className={styles.nota}>Ao atingir o limite, a conversa vai para a equipe em silêncio: o cliente não recebe nenhuma mensagem automática. O custo máximo da IA é definido no servidor.</p>
        {dados.wallE?.disponivel && <p className={styles.nota}>Com o Wall-e ligado, as respostas usam a agenda, os pacotes, os preços da tabela publicada, o buffet, o modelo de contrato e só o material da biblioteca publicado e liberado para ele. Ele nunca reserva data, dá desconto ou informa contrato particular: nesses casos passa para a equipe.</p>}
      </details>
      <div className={styles.acoes}><button type="submit" className={styles.primario} aria-disabled={ocupado || undefined}>Salvar configuração</button></div>
    </form>}
    {dados?.wallE?.disponivel && <TestarWallE />}
  </main>;
}
