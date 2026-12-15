import { z } from 'zod';
import type { DbExecutor } from '../db/contracts.ts';
import { contatoPublicoDe } from '../fechamentos/marca-publica.ts';
import { ambienteDoDeploy } from '../oportunidades/ambiente.ts';
import { empresaPiloto, recepcaoAtiva, recepcaoMetaAtiva, recepcaoTecnicaAtiva } from '../whatsapp/atendimento/configuracao.ts';
import { conexaoMetaConfigurada, ehPilotoDe, modoEfetivo, pilotoOpcional } from '../whatsapp/atendimento/multiempresa.ts';
import { temOrigens } from '../whatsapp/atendimento/origem-chegada.ts';
import { campanhaPorCodigo, lerCampanha, listarCampanhas, temDestinoExterno, type Campanha } from './campanhas.ts';
import { linkDaCampanha } from './campanhas-ui.ts';
import { normalizarHost } from './dominios/hosts.ts';
import { acrescentarIdentificadores, capturarIdentificadores, CAMPOS_CLIQUE } from './identificadores-clique.ts';
import { canalDoNumero, cliqueDoGoogle, temProtocolos } from './protocolo-whatsapp.ts';
import { empresaDoSiteKidmais, ID_CAMPANHA, SITE_KIDMAIS } from './site-kidmais.ts';
import { sitePublicoPorHost, sitePublicoPorSlug } from './site/publico.ts';
import { origemPlataforma } from './site/seo.ts';
import { campanhaServeAoSite, capturarCampanha, CAMPOS_UTM, CODIGO_CAMPANHA, destinoComUtm } from './utm.ts';

/**
 * Canais de aquisição: estado real de cada peça do rastreamento e o teste de um endereço. Somente leitura: o teste
 * percorre as MESMAS funções da captura pública, mas não abre o endereço, não registra clique e não cria protocolo.
 * Assim, testar nunca aparece nos resultados. Identificadores de clique do endereço colado não são devolvidos nem gravados.
 */
type Env = NodeJS.ProcessEnv;
export type SituacaoWhatsappSite = 'SEM_BOTAO' | 'ATENDIDO' | 'NAO_ATENDIDO' | 'SEM_RECEPCAO';
export type SiteDoCanal = { id: string; slug: string; unidadeId: string | null; publicado: boolean; whatsapp: SituacaoWhatsappSite; hosts: string[] };

/** As mensagens do número conectado na Meta entram no Atendimento desta empresa neste ambiente? */
async function recebeDaMeta(tx: DbExecutor, empresaId: string, env: Env) {
  return recepcaoTecnicaAtiva(env) && recepcaoMetaAtiva(env)
    && (await modoEfetivo(tx, env) === 'MULTI' || ehPilotoDe(empresaId, pilotoOpcional(() => empresaPiloto(env))));
}

/** `publicado` é a mesma decisão da página pública (chave, plano e publicação), não o estado gravado. */
async function sitesDoCanal(tx: DbExecutor, empresaId: string, env: Env): Promise<SiteDoCanal[]> {
  const linhas = (await tx.query<{ id: string; slug: string; unidade: string | null; hosts: string[] }>(
    `SELECT s.id::text, s.slug, s.estabelecimento_id::text AS unidade,
            COALESCE((SELECT array_agg(d.host ORDER BY d.principal DESC, d.host) FROM marketing_dominios d WHERE d.site_id = s.id AND d.empresa_id = s.empresa_id AND d.status = 'ATIVO'), '{}') AS hosts
       FROM marketing_sites s WHERE s.empresa_id = $1::uuid ORDER BY s.slug`, [empresaId])).rows;
  const ambiente = ambienteDoDeploy(env);
  const sites: SiteDoCanal[] = [];
  const recebe = { META: await recebeDaMeta(tx, empresaId, env), GUPSHUP: recepcaoAtiva(env) };
  for (const l of linhas) {
    const contato = (await sitePublicoPorSlug(tx, l.slug, env))?.conteudo.contato ?? null;
    const numero = contato?.botaoWhatsapp ? contatoPublicoDe({ whatsapp: contato.whatsapp })?.whatsapp?.url ?? null : null;
    const canal = numero && ambiente ? await canalDoNumero(tx, empresaId, ambiente, numero, env) : null;
    const whatsapp: SituacaoWhatsappSite = !numero ? 'SEM_BOTAO' : !canal ? 'NAO_ATENDIDO' : recebe[canal] ? 'ATENDIDO' : 'SEM_RECEPCAO';
    sites.push({ id: l.id, slug: l.slug, unidadeId: l.unidade, publicado: contato !== null, whatsapp, hosts: l.hosts });
  }
  return sites;
}

/** Mesma escolha da tela de Campanhas: o site da campanha, o da unidade dela ou o primeiro. */
function siteDaCampanha(c: Campanha, sites: SiteDoCanal[]) {
  return sites.find((s) => s.id === c.siteId) ?? sites.find((s) => s.unidadeId === c.unidadeId) ?? sites[0] ?? null;
}

const externoDisponivel = async (tx: DbExecutor, empresaId: string) => empresaId === empresaDoSiteKidmais() && await temDestinoExterno(tx);

export async function estadoDosCanais(tx: DbExecutor, empresaId: string, env: Env = process.env) {
  const ambiente = ambienteDoDeploy(env);
  const sites = await sitesDoCanal(tx, empresaId, env);
  const externo = await externoDisponivel(tx, empresaId);
  const base = origemPlataforma(env);
  const campanhas = (await listarCampanhas(tx, empresaId)).map((c) => {
    const site = siteDaCampanha(c, sites);
    const parametros = new URLSearchParams({ utm_source: c.utmSource, utm_medium: c.utmMedium, utm_campaign: c.codigo, campaign_id: c.id });
    const noExterno = externo && c.destinoExterno;
    return { id: c.id, codigo: c.codigo, nome: c.nome, canal: c.canal, status: c.status,
      link: noExterno ? `${SITE_KIDMAIS}/?${parametros}` : site ? linkDaCampanha(base, site.slug, c.codigo) : null,
      linkNoAr: noExterno || site?.publicado === true };
  });
  const comRastreio = await temOrigens(tx) && await temProtocolos(tx);
  const conectado = ambiente !== null && await conexaoMetaConfigurada(tx, empresaId, ambiente);
  const recebe = conectado && await recebeDaMeta(tx, empresaId, env);
  // Chegadas comprovadas dos últimos 30 dias. Nenhum dado da pessoa nem identificador de clique.
  const chegadas = ambiente && comRastreio ? (await tx.query<{ tipo: 'ANUNCIO_META' | 'SITE'; total: number; ultima: string }>(
    `SELECT tipo, count(DISTINCT conversa_id)::int AS total, max(recebida_em)::text AS ultima FROM whatsapp_atendimento_origens
      WHERE empresa_id = $1::uuid AND ambiente = $2 AND recebida_em > clock_timestamp() - interval '30 days' GROUP BY tipo`, [empresaId, ambiente])).rows : [];
  const cliques = (await tx.query<{ campanha: string; ultimo: string }>(
    `SELECT campanha_id::text AS campanha, max(ocorrido_em)::text AS ultimo FROM marketing_eventos
      WHERE empresa_id = $1::uuid AND tipo = 'CLIQUE_LINK_CAMPANHA' AND campanha_id IS NOT NULL AND ocorrido_em > clock_timestamp() - interval '30 days' GROUP BY campanha_id`, [empresaId])).rows;
  return {
    sites: sites.map(({ id, slug, unidadeId, publicado, whatsapp }) => ({ id, slug, unidadeId, publicado, whatsapp })),
    campanhas: campanhas.map((c) => ({ ...c, ultimoClique: cliques.find((x) => x.campanha === c.id)?.ultimo ?? null })),
    siteExterno: externo ? new URL(SITE_KIDMAIS).host : null,
    whatsapp: { conectado, recebe, rastreio: comRastreio },
    chegadas: { anuncioMeta: chegadas.find((x) => x.tipo === 'ANUNCIO_META') ?? null, site: chegadas.find((x) => x.tipo === 'SITE') ?? null },
  };
}
export type EstadoCanais = Awaited<ReturnType<typeof estadoDosCanais>>;

export const esquemaTesteEndereco = z.object({ endereco: z.string().trim().min(1, 'Cole o endereço que você usou no anúncio.').max(2000, 'Endereço longo demais.') }).strict();

export type ResultadoTeste = {
  situacao: 'LIGADO' | 'SO_GOOGLE' | 'SEM_CAMPANHA' | 'FORA_DO_AR' | 'NAO_RECONHECIDO';
  mensagem: string;
  campanha: { nome: string; status: Campanha['status'] } | null;
  formulario: 'CAMPANHA' | 'SEM_ORIGEM' | null;
  whatsapp: 'CAMPANHA' | 'GOOGLE' | 'SEM_ORIGEM' | 'SEM_BOTAO' | 'NAO_ATENDIDO' | 'SEM_RECEPCAO' | 'INDISPONIVEL' | null;
  /** Só os NOMES dos parâmetros; valores nunca voltam. */
  reconhecidos: string[]; descartados: string[];
};
const recusado = (mensagem: string): ResultadoTeste => ({ situacao: 'NAO_RECONHECIDO', mensagem, campanha: null, formulario: null, whatsapp: null, reconhecidos: [], descartados: [] });

export async function testarEndereco(tx: DbExecutor, empresaId: string, endereco: string, env: Env = process.env): Promise<ResultadoTeste> {
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(endereco) ? endereco : `https://${endereco}`); } catch { return recusado('Este texto não é um endereço de site.'); }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return recusado('Este texto não é um endereço de site.');
  const nomes = [...new Set(url.searchParams.keys())];
  if (url.host === new URL(SITE_KIDMAIS).host && await externoDisponivel(tx, empresaId)) return testarExterno(tx, empresaId, url);

  const sites = await sitesDoCanal(tx, empresaId, env);
  const naPlataforma = url.host === new URL(origemPlataforma(env)).host;
  const rota = naPlataforma ? /^\/s\/([a-z0-9-]+)(?:\/c\/([^/]+))?\/?$/.exec(url.pathname) : /^()(?:\/c\/([^/]+))?\/?$/.exec(url.pathname);
  const host = normalizarHost(url.host);
  const site = !rota ? null : naPlataforma ? sites.find((s) => s.slug === rota[1]) ?? null : sites.find((s) => host !== null && s.hosts.includes(host)) ?? null;
  // Site de outra empresa e endereço inexistente recebem a mesma resposta.
  if (!rota || !site) return recusado('Este endereço não é do site deste buffet no iA.Fest. Copie o link em uma campanha e teste de novo.');

  // Os mesmos passos do clique real: link da campanha → página → formulário ou botão de WhatsApp.
  const ids = capturarIdentificadores(url.searchParams);
  let pagina = url.searchParams;
  if (rota[2] !== undefined) {
    const doLink = CODIGO_CAMPANHA.test(rota[2]) ? await campanhaPorCodigo(tx, empresaId, rota[2]) : null;
    pagina = acrescentarIdentificadores(doLink ? destinoComUtm('http://destino.invalid', doLink).searchParams : new URLSearchParams(), ids);
  }
  const captura = capturarCampanha(pagina);
  const campanha = captura.codigoCampanha ? await campanhaPorCodigo(tx, empresaId, captura.codigoCampanha) : null;
  const google = cliqueDoGoogle(ids);
  const noLink = rota[2] !== undefined;
  const reconhecidos = nomes.filter((n) => n in ids || (!noLink && (n in captura.utm || (n === 'kc' && campanha !== null))));
  const campanhaNoWhatsapp = campanha !== null && campanhaServeAoSite(campanha.unidadeId, site.unidadeId);
  const whatsapp: ResultadoTeste['whatsapp'] = site.whatsapp !== 'ATENDIDO' ? site.whatsapp : !await temProtocolos(tx) || !await temOrigens(tx) ? 'INDISPONIVEL'
    : campanhaNoWhatsapp ? 'CAMPANHA' : google ? 'GOOGLE' : 'SEM_ORIGEM';
  const comum = { campanha: campanha && { nome: campanha.nome, status: campanha.status }, formulario: campanha ? 'CAMPANHA' as const : 'SEM_ORIGEM' as const, whatsapp,
    reconhecidos, descartados: nomes.filter((n) => !reconhecidos.includes(n)) } satisfies Partial<ResultadoTeste>;
  const noAr = site.publicado && (naPlataforma || (await sitePublicoPorHost(tx, host!, env))?.site.siteId === site.id);
  if (!noAr) return { ...comum, situacao: 'FORA_DO_AR', mensagem: 'O endereço é deste buffet, mas o site não está no ar. Publique o site antes de divulgar.' };
  if (campanha) return { ...comum, situacao: 'LIGADO', mensagem: `Funciona: quem usar este endereço é ligado à campanha ${campanha.nome}.` };
  if (whatsapp === 'GOOGLE') return { ...comum, situacao: 'SO_GOOGLE', mensagem: 'O endereço abre o site e traz o clique do Google, mas não leva uma campanha do iA.Fest.' };
  return { ...comum, situacao: 'SEM_CAMPANHA', mensagem: noLink ? 'O endereço abre o site, mas a campanha não existe ou foi arquivada. Copie o link de uma campanha ativa.'
    : 'O endereço abre o site, mas não leva campanha. Copie o link de uma campanha.' };
}

async function testarExterno(tx: DbExecutor, empresaId: string, url: URL): Promise<ResultadoTeste> {
  const nomes = [...new Set(url.searchParams.keys())];
  const ids = url.searchParams.getAll('campaign_id');
  const c = ids.length === 1 && ID_CAMPANHA.test(ids[0]) ? await lerCampanha(tx, empresaId, ids[0]) : null;
  const campanha = c && c.status !== 'ARQUIVADA' && c.destinoExterno ? c : null;
  const reconhecidos = nomes.filter((n) => (n === 'campaign_id' && campanha !== null) || (CAMPOS_UTM as readonly string[]).includes(n) || (CAMPOS_CLIQUE as readonly string[]).includes(n));
  const comum = { reconhecidos, descartados: nomes.filter((n) => !reconhecidos.includes(n)), formulario: null, whatsapp: null };
  return campanha
    ? { ...comum, situacao: 'LIGADO', campanha: { nome: campanha.nome, status: campanha.status }, mensagem: `O endereço leva a campanha ${campanha.nome}. A ligação do contato depende do site próprio do buffet, que fica fora do iA.Fest.` }
    : { ...comum, situacao: 'SEM_CAMPANHA', campanha: null, mensagem: 'O endereço é do site próprio do buffet, mas não leva uma campanha válida. Copie o link de uma campanha.' };
}
