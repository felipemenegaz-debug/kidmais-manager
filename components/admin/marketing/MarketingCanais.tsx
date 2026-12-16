'use client';
import Link from 'next/link';
import { useState } from 'react';
import type { EstadoCanais, ResultadoTeste } from '@/lib/marketing/canais';
import { GUIA_CANAIS, ROTULO_DESTINO, type Destino, type GuiaCanal } from '@/lib/marketing/canais-guia';
import { AVISO_SITE_PROPRIO, avisoSiteForaDoAr, baixarQrCampanha, ROTULO_CANAL_UI } from '@/lib/marketing/campanhas-ui';
import { dataHoraBr, ROTULO_STATUS_CAMPANHA } from '@/lib/marketing/apresentacao';
import { AdminPrimaryButton } from '../AdminPrimaryButton';
import { CabecalhoMarketing, EstadoCarga, enviarMarketing, useMarketing } from './comum';
import styles from './marketing.module.css';

type Dados = EstadoCanais & { capacidades: string[] };
type Situacao = { ok: boolean | null; titulo: string; texto: string; link?: { href: string; rotulo: string } };
const API = '/api/admin/marketing/canais';
const SEM_TESTE = { endereco: '', resultado: null, erro: '' };

/** Só o que o servidor confirmou. Cada item pendente diz o que fazer. */
function situacoes(destino: Destino, d: Dados, campanhas: Dados['campanhas']): Situacao[] {
  const meta = { href: '/admin/configuracoes/meta', rotulo: 'Abrir Configurações → Meta' };
  if (destino === 'WHATSAPP') return [
    d.whatsapp.conectado ? { ok: true, titulo: 'WhatsApp conectado', texto: 'O número do buffet está ligado ao iA.Fest.' }
      : { ok: false, titulo: 'WhatsApp não conectado', texto: 'Sem a conexão, a Meta não informa ao iA.Fest qual anúncio trouxe a conversa.', link: meta },
    ...(d.whatsapp.conectado ? [d.whatsapp.recebe ? { ok: true, titulo: 'Conversas chegando ao iA.Fest', texto: 'As mensagens desse número entram no Atendimento.' }
      : { ok: false, titulo: 'Conversas ainda não chegam', texto: 'O número está conectado, mas o recebimento das conversas não está ligado para este buffet, pelo ambiente ou pelo plano. Fale com o suporte.' }] : []),
    rastreio(d),
  ];
  if (!campanhas.length) return [{ ok: null, titulo: 'Sem campanha ativa', texto: 'O destino será conferido quando houver uma campanha ativa neste canal.' }];
  const internas = campanhas.filter((c) => !c.destinoExterno);
  const avisos: Situacao[] = internas.length < campanhas.length
    ? [{ ok: null, titulo: `Site próprio (${d.siteExterno})`, texto: AVISO_SITE_PROPRIO }] : [];
  if (!internas.length) return avisos;
  const abrirSite = { href: '/admin/marketing/site', rotulo: 'Abrir Site do buffet' };
  const noAr = d.sites.filter((s) => s.publicado && internas.some((c) => c.linkNoAr && c.siteId === s.id));
  if (!noAr.length || internas.some((c) => !c.link || !c.linkNoAr)) {
    avisos.unshift({ ok: false, titulo: 'Site fora do ar', texto: 'Confira no passo 3 quais campanhas precisam de outro destino ou da publicação do site.',
      link: d.capacidades.includes('MARKETING_CAMPANHAS_EDITAR') ? { href: '/admin/marketing/campanhas', rotulo: 'Abrir Campanhas' } : undefined });
  }
  if (!noAr.length) return avisos;
  const semAtendimento = noAr.filter((s) => s.whatsapp === 'NAO_ATENDIDO'), semRecepcao = noAr.filter((s) => s.whatsapp === 'SEM_RECEPCAO'), semBotao = noAr.filter((s) => s.whatsapp === 'SEM_BOTAO');
  // Vários sites: o aviso vale para o pior caso, sem prometer pelo site que não tem formulário.
  const semFormulario = noAr.some((s) => !s.formulario), semContato = noAr.some((s) => !s.formulario && s.whatsapp === 'SEM_BOTAO');
  return [
    ...avisos,
    semFormulario ? { ok: true, titulo: 'Site no ar', texto: noAr.length > 1 ? 'Há site com o formulário desativado: nele, só as conversas do WhatsApp podem trazer a campanha.' : 'O formulário está desativado: só as conversas do WhatsApp podem trazer a campanha.' }
      : { ok: true, titulo: 'Site no ar', texto: 'Pedidos feitos pelo formulário são ligados à campanha do link.' },
    semContato ? { ok: false, titulo: 'Site sem formulário e sem botão de WhatsApp', texto: 'Ninguém consegue pedir a festa pelo site. Ative um dos dois antes de divulgar.', link: abrirSite }
      : semAtendimento.length ? { ok: false, titulo: 'WhatsApp do site é outro número', texto: 'O botão abre a conversa, mas em um número que não chega ao iA.Fest: essas conversas ficam sem origem.', link: meta }
      : semRecepcao.length ? { ok: false, titulo: 'Conversas do site ainda não chegam', texto: 'O número do botão é o do buffet, mas o recebimento das conversas não está ligado para este buffet, pelo ambiente ou pelo plano: essas conversas ficam sem origem. Fale com o suporte.' }
      : semBotao.length ? { ok: false, titulo: 'Site sem botão de WhatsApp', texto: 'Só o formulário do site liga o pedido à campanha.', link: abrirSite }
        : { ok: true, titulo: 'Botão de WhatsApp certo', texto: 'O número do site é o mesmo que chega ao iA.Fest.' },
    ...(semAtendimento.length || semRecepcao.length || semBotao.length ? [] : [rastreio(d)]),
  ];
}
const rastreio = (d: Dados): Situacao => d.whatsapp.rastreio
  ? { ok: true, titulo: 'Origem das conversas ligada', texto: 'A conversa mostra no Atendimento de onde a pessoa veio. Quando o Wall-e abre a negociação, ela recebe a mesma origem; aberta pela equipe, a origem é escolhida por quem atende.' }
  : { ok: false, titulo: 'Origem das conversas indisponível', texto: 'Este ambiente ainda não guarda a origem das conversas. As mensagens chegam normalmente.' };

function ultimoSinal(destino: Destino, d: Dados) {
  const c = destino === 'WHATSAPP' ? d.chegadas.anuncioMeta : d.chegadas.site;
  const de = destino === 'WHATSAPP' ? 'de anúncio da Meta' : 'do site';
  return c ? `Conversas vindas ${de} com origem comprovada nos últimos 30 dias: ${c.total}. A mais recente: ${dataHoraBr(c.ultima)}.` : `Nenhuma conversa vinda ${de} com origem comprovada nos últimos 30 dias.`;
}

const TEXTO_FORMULARIO = { CAMPANHA: 'ligado à campanha', SEM_ORIGEM: 'chega sem campanha', DESATIVADO: 'desativado' } as const;
const TEXTO_WHATSAPP = {
  CAMPANHA: 'conversa ligada à campanha', GOOGLE: 'conversa com origem Google, sem campanha', SEM_ORIGEM: 'conversa sem origem comprovada',
  SEM_BOTAO: 'o site não tem botão de WhatsApp', NAO_ATENDIDO: 'o número do site não chega ao iA.Fest: conversa sem origem', SEM_RECEPCAO: 'o recebimento das conversas não está ligado para este buffet: conversa sem origem', INDISPONIVEL: 'este ambiente ainda não guarda a origem das conversas',
} as const;

export default function MarketingCanais() {
  const { dados, falha, carregando, recarregar } = useMarketing<Dados>(API);
  const [canalId, setCanalId] = useState(GUIA_CANAIS[0].id);
  const [destinoEscolhido, setDestino] = useState<Destino | null>(null);
  const [copiado, setCopiado] = useState<string | null>(null);
  const [aviso, setAviso] = useState('');
  const [endereco, setEndereco] = useState('');
  const [testando, setTestando] = useState(false);
  const [teste, setTeste] = useState<{ endereco: string; resultado: ResultadoTeste | null; erro: string }>(SEM_TESTE);

  const canal = GUIA_CANAIS.find((c) => c.id === canalId) ?? GUIA_CANAIS[0];
  const destinos = Object.keys(canal.destinos) as Destino[];
  const destino = destinoEscolhido && destinos.includes(destinoEscolhido) ? destinoEscolhido : destinos[0];
  const guia = canal.destinos[destino]!;
  const campanhas = dados?.campanhas.filter((c) => c.status === 'ATIVA' && (canal.canais as readonly string[]).includes(c.canal)) ?? [];
  const estados = dados ? situacoes(destino, dados, campanhas) : [];
  const temLink = campanhas.some((c) => c.link && c.linkNoAr);
  const apenasTeste = guia.usaLink && campanhas.length > 0 && !temLink;
  const temInterno = guia.usaLink && campanhas.some((c) => !c.destinoExterno && c.linkNoAr);
  const podeEditar = dados?.capacidades.includes('MARKETING_CAMPANHAS_EDITAR') ?? false;

  function escolher(c: GuiaCanal) { setCanalId(c.id); setDestino(null); setAviso(''); }
  async function copiar(link: string, id: string) {
    setAviso('');
    try { await navigator.clipboard.writeText(link); setCopiado(id); window.setTimeout(() => setCopiado(null), 2000); }
    catch { setCopiado(null); setAviso('Não foi possível copiar. Selecione o link e copie manualmente.'); }
  }
  async function testar(evento: React.FormEvent) {
    evento.preventDefault();
    if (testando) return;
    setTestando(true); setTeste(SEM_TESTE);
    try { setTeste({ endereco, resultado: (await enviarMarketing<{ resultado: ResultadoTeste }>(API, { endereco })).resultado, erro: '' }); }
    catch (e) { setTeste({ endereco, resultado: null, erro: e instanceof Error ? e.message : 'Não foi possível testar.' }); }
    finally { setTestando(false); }
  }

  // O campo pode mudar com o teste em andamento: a resposta só vale para o endereço que foi enviado.
  const { resultado: r, erro: erroTeste } = teste.endereco === endereco ? teste : SEM_TESTE;
  return <main className={styles.pagina}>
    <CabecalhoMarketing titulo="Canais de aquisição" descricao="Escolha onde você divulga e veja o que copiar, onde colar e se os contatos vão chegar com a origem certa." />
    <EstadoCarga carregando={carregando && !dados} falha={falha} aoTentar={recarregar} />
    {dados && <>
      <section className={styles.cartao} aria-labelledby="t-canal">
        <h2 id="t-canal">1. Onde você vai divulgar?</h2>
        <div className={`${styles.acoes} ${styles.escolha}`} role="group" aria-label="Canal">
          {GUIA_CANAIS.map((c) => <button key={c.id} type="button" className={styles.secundario} aria-pressed={c.id === canal.id} onClick={() => escolher(c)}>{c.rotulo}</button>)}
        </div>
        <p className={styles.muted}>{canal.resumo}</p>
        {destinos.length > 1 && <div className={`${styles.acoes} ${styles.escolha}`} role="group" aria-label="Para onde o anúncio leva">
          {destinos.map((d) => <button key={d} type="button" className={styles.secundario} aria-pressed={d === destino} onClick={() => setDestino(d)}>{ROTULO_DESTINO[d]}</button>)}
        </div>}
      </section>

      <section className={styles.cartao} aria-labelledby="t-estado">
        <h2 id="t-estado">2. Está tudo pronto?</h2>
        <ul className={styles.listaSites}>
          {estados.map((s) => <li key={s.titulo}><span className={s.ok ? styles.seloAtivo : styles.seloAlerta}>{s.ok === null ? 'Conferir' : s.ok ? 'Pronto' : 'Falta'}</span>
            <span><strong>{s.titulo}</strong><br /><span className={styles.muted}>{s.texto}</span></span>{s.link && <Link href={s.link.href}>{s.link.rotulo}</Link>}</li>)}
        </ul>
        {dados.whatsapp.rastreio && (!guia.usaLink || temInterno) && <p className={styles.muted}>{ultimoSinal(destino, dados)}</p>}
      </section>

      <section className={styles.cartao} aria-labelledby="t-copiar">
        <h2 id="t-copiar">{apenasTeste ? '3. Confira o destino' : '3. Copie e cole'}</h2>
        {apenasTeste ? <p>Antes de divulgar, corrija o destino e teste o endereço no passo 4.</p>
          : <p><strong>O que copiar:</strong> {guia.oQueCopiar}</p>}
        {aviso && <p className={styles.aviso} role="alert">{aviso}</p>}
        {guia.usaLink && (campanhas.length ? <ul className={styles.listaSites}>
          {campanhas.map((c) => <li key={c.id}><span><strong>{c.nome}</strong><br /><span className={styles.muted}>{ROTULO_CANAL_UI[c.canal]}{c.ultimoClique ? ` · último clique ${dataHoraBr(c.ultimoClique)}` : ' · nenhum clique nos últimos 30 dias'}</span></span>
            {c.destinoExterno && <p id={`destino-${c.id}`} className={styles.info}>Site próprio ({dados.siteExterno}). {AVISO_SITE_PROPRIO}</p>}
            {!c.linkNoAr && <p id={`destino-${c.id}`} className={styles.aviso}>{avisoSiteForaDoAr(dados.siteExterno, podeEditar)}</p>}
            {c.link ? <><code className={styles.link}>{c.link}</code>
              <button type="button" className={styles.secundario} aria-label={`${c.linkNoAr ? 'Copiar link' : 'Copiar para teste'} de ${c.nome}`}
                aria-describedby={c.destinoExterno || !c.linkNoAr ? `destino-${c.id}` : undefined} onClick={() => void copiar(c.link!, c.id)}>
                {copiado === c.id ? 'Copiado!' : c.linkNoAr ? 'Copiar link' : 'Copiar para teste'}
              </button>
              {canal.id === 'impresso' && c.linkNoAr && <button type="button" className={styles.secundario} aria-label={`Baixar QR code de ${c.nome}`} onClick={() => void baixarQrCampanha(c.link!, c.codigo).catch(() => setAviso('Não foi possível baixar o QR code.'))}>Baixar QR code</button>}</>
              : <span className={styles.muted}>O link aparece depois que o site existir.</span>}</li>)}
        </ul> : <p className={styles.info}>Nenhuma campanha ativa deste canal. {podeEditar ? <><Link href="/admin/marketing/campanhas">Crie uma em Campanhas</Link> e volte aqui para copiar o link.</> : 'Peça à Gestão para criar uma em Campanhas.'}</p>)}
        {!apenasTeste && <>
          <p><strong>Onde usar:</strong></p>
          <ol className={styles.fluxoAtribuicao}>{guia.passos.map((p) => <li key={p}>{p}</li>)}</ol>
          {(!guia.usaLink || estados.every((s) => s.ok)) && <p><strong>O que aparece no iA.Fest:</strong> {guia.oQueAparece}</p>}
        </>}
      </section>

      <section className={styles.cartao} aria-labelledby="t-teste">
        <h2 id="t-teste">4. Teste o endereço</h2>
        <p className={styles.muted}>{guia.usaLink ? 'Cole o endereço exatamente como ficou no anúncio ou no perfil. ' : 'Anúncio direto para o WhatsApp não tem endereço para testar: confira o passo 2. Para os demais, cole o endereço abaixo. '}
          O teste só confere o endereço: não abre o site e não conta como clique, conversa ou contato.</p>
        <form onSubmit={testar} className={styles.filtros}>
          <label className={styles.enderecoTeste}>Endereço do anúncio<input required maxLength={2000} value={endereco} onChange={(e) => { setEndereco(e.target.value); setTeste(SEM_TESTE); }} inputMode="url" autoComplete="off" spellCheck={false} /></label>
          <AdminPrimaryButton type="submit" carregando={testando}>Testar</AdminPrimaryButton>
        </form>
        <div role="status" aria-live="polite">
          {erroTeste && <p className={styles.erro}>{erroTeste}</p>}
          {r && <><p><span className={r.situacao === 'LIGADO' ? styles.seloAtivo : styles.seloAlerta}>{r.situacao === 'LIGADO' ? 'Certo' : 'Atenção'}</span> {r.mensagem}</p>
            <ul>
              {r.campanha && r.campanha.status !== 'ATIVA' && <li>A campanha está {ROTULO_STATUS_CAMPANHA[r.campanha.status].toLowerCase()}, mas o link continua valendo.</li>}
              {r.formulario && <li>Formulário do site: {TEXTO_FORMULARIO[r.formulario]}.</li>}
              {r.whatsapp && <li>Botão de WhatsApp do site: {TEXTO_WHATSAPP[r.whatsapp]}.</li>}
              {r.descartados.length > 0 && <li>{r.descartados.length === 1 ? '1 parâmetro do endereço é ignorado' : `${r.descartados.length} parâmetros do endereço são ignorados`} pelo iA.Fest. Isso não atrapalha.</li>}
            </ul></>}
        </div>
      </section>
    </>}
  </main>;
}
