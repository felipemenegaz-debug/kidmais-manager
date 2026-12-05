import {
  configuracaoFunilPublico, dataCivilValida, inicioDoDiaSaoPaulo, janelaDoSite, resolverPeriodoFunil,
  type AmbienteFunil, type ConfiguracaoFunilPublico, type LinhaUmami, type PeriodoFunil,
} from './funil-publico.ts';
import type { CodigoFalhaUmami, criarLeitorUmami, EstatisticasUmami, MetricaPainelUmami } from './funil-publico-umami.ts';
import { MarketingError } from './erros.ts';

const DIA_MS = 86_400_000;
const INDISPONIVEL = 'Não foi possível ler estes dados do site agora.';
export const VISITAS_DESLIGADAS = 'Os dados de site e visitas ainda não estão disponíveis.';

export function configuracaoPainelVisitas(env: AmbienteFunil) {
  const medicaoDesde = env.UMAMI_PAINEL_MEDICAO_DESDE?.trim();
  if (!dataCivilValida(medicaoDesde)) return null;
  // A data de medição é própria do painel. A base, a chave e o site passam pelas guardas do funil.
  return configuracaoFunilPublico({ ...env, UMAMI_FUNIL_MEDICAO_DESDE: medicaoDesde });
}

function deslocarDia(data: string, dias: number) {
  return new Date(inicioDoDiaSaoPaulo(data) + dias * DIA_MS).toISOString().slice(0, 10);
}

export function resolverPeriodoVisitas(q: URLSearchParams, hoje: string): PeriodoFunil {
  const de = q.get('de');
  const ate = q.get('ate');
  if (de !== null || ate !== null) return resolverPeriodoFunil(de, ate, hoje);
  const dias = q.get('dias') ?? '30';
  if (dias !== '7' && dias !== '30' && dias !== '90') {
    throw new MarketingError('PERIODO_INVALIDO', 'Período inválido.', 400);
  }
  return { de: deslocarDia(hoje, 1 - Number(dias)), ate: hoje };
}

type Resumo = { visitantes: number; visitas: number; rejeicao: number | null; tempoMedio: number | null };
type LinhaPainel = { rotulo: string; total: number };
type Bloco<T> = { dados: T | null; aviso: string | null };
type BlocosVisitas = {
  resumo: Bloco<{ atual: Resumo; variacao: Resumo | null }>;
  porDia: Bloco<Array<{ data: string; visitas: number }>>;
  paginas: Bloco<LinhaPainel[]>;
  origens: Bloco<LinhaPainel[]>;
  aparelhos: Bloco<LinhaPainel[]>;
  cidades: Bloco<LinhaPainel[]>;
};
export type RespostaVisitas =
  | { ligado: false }
  | { ligado: true; medicaoDesde: string; periodo: PeriodoFunil; desde: string | null; aviso: string | null; blocos: BlocosVisitas; aguardaCota?: true };

type Leitor = Pick<ReturnType<typeof criarLeitorUmami>, 'lerEstatisticas' | 'lerSerie' | 'lerMetrica'>;
const PAGINAS = new Map([
  ['/buffet', 'Perfil do buffet'], ['/disponibilidade', 'Disponibilidade'], ['/saloes', 'Salões'],
  ['/orcamento', 'Orçamento'], ['/meu-pedido', 'Meu pedido'], ['/minha-festa', 'Minha festa'], ['/convite', 'Convite'],
]);
const APARELHOS = new Map([['mobile', 'Celular'], ['desktop', 'Computador'], ['tablet', 'Tablet']]);

function resumir(dados: EstatisticasUmami[]): Resumo {
  const visitantes = dados.reduce((soma, linha) => soma + linha.visitors, 0);
  const visitas = dados.reduce((soma, linha) => soma + linha.visits, 0);
  const rejeicoes = dados.reduce((soma, linha) => soma + linha.bounces, 0);
  const segundos = dados.reduce((soma, linha) => soma + linha.totaltime, 0);
  return { visitantes, visitas, rejeicao: visitas ? rejeicoes / visitas : null, tempoMedio: visitas ? segundos / visitas : null };
}

function comparar(atual: Resumo, anterior: Resumo): Resumo {
  return {
    visitantes: atual.visitantes - anterior.visitantes,
    visitas: atual.visitas - anterior.visitas,
    rejeicao: atual.rejeicao === null || anterior.rejeicao === null ? null : atual.rejeicao - anterior.rejeicao,
    tempoMedio: atual.tempoMedio === null || anterior.tempoMedio === null ? null : atual.tempoMedio - anterior.tempoMedio,
  };
}

function somarLinhas(linhas: LinhaUmami[][], rotulo: (valor: string) => string) {
  const totais = new Map<string, number>();
  for (const { value, total } of linhas.flat()) {
    const nome = rotulo(value);
    totais.set(nome, (totais.get(nome) ?? 0) + total);
  }
  return totais;
}

function ordenar(totais: Map<string, number>) {
  return Array.from(totais, ([rotulo, total]) => ({ rotulo, total }))
    .sort((a, b) => b.total - a.total || a.rotulo.localeCompare(b.rotulo, 'pt-BR'));
}

function origem(valor: string) {
  if (!valor.trim()) return 'Direto ou WhatsApp';
  try {
    const url = new URL(valor.includes('://') ? valor : 'https://' + valor);
    return url.hostname || 'Outras';
  } catch {
    return 'Outras';
  }
}

function limitar(linhas: LinhaPainel[], manter: (linha: LinhaPainel, indice: number) => boolean) {
  const visiveis: LinhaPainel[] = [];
  let outras = 0;
  for (const linha of linhas) {
    if (linha.rotulo !== 'Outras' && manter(linha, visiveis.length)) visiveis.push(linha);
    else outras += linha.total;
  }
  if (outras > 0) visiveis.push({ rotulo: 'Outras', total: outras });
  return visiveis;
}

function bloco<T>(dados: T | null, aviso: string | null = dados === null ? INDISPONIVEL : null): Bloco<T> {
  return { dados, aviso };
}

type Leitura<T> = { ok: true; dados: T } | { ok: false; codigo: CodigoFalhaUmami };

export async function montarPainelVisitas(
  cfg: ConfiguracaoFunilPublico, empresaId: string, valores: readonly string[], periodo: PeriodoFunil, leitor: Leitor,
): Promise<RespostaVisitas> {
  const janela = janelaDoSite(periodo, cfg.medicaoDesde);
  const resposta = { ligado: true as const, medicaoDesde: cfg.medicaoDesde, periodo };
  if (janela.situacao === 'SEM_COBERTURA' || valores.length === 0) {
    const semDados = { dados: null, aviso: null };
    return {
      ...resposta, desde: null,
      aviso: janela.situacao === 'SEM_COBERTURA' ? 'O site ainda não era medido neste período.' : 'Ainda não há medição do site para esta empresa.',
      blocos: { resumo: semDados, porDia: semDados, paginas: semDados, origens: semDados, aparelhos: semDados, cidades: semDados },
    };
  }

  const { inicioMs, desde } = janela;
  const ultimoDia = inicioDoDiaSaoPaulo(periodo.ate);
  const fimMs = ultimoDia + DIA_MS - 1;
  const dias = (ultimoDia - inicioDoDiaSaoPaulo(periodo.de)) / DIA_MS + 1;
  const anterior = janelaDoSite({ de: deslocarDia(periodo.de, -dias), ate: deslocarDia(periodo.de, -1) }, cfg.medicaoDesde);
  const estadoCota: { aguardaCota?: true } = {};
  async function porTag<T>(ler: (tag: string) => Promise<Leitura<T>>) {
    const leituras = await Promise.all(valores.map(ler));
    if (leituras.some((leitura) => !leitura.ok && leitura.codigo === 'UMAMI_COTA')) estadoCota.aguardaCota = true;
    return leituras.every((leitura) => leitura.ok) ? leituras.map(({ dados }) => dados) : null;
  }
  const metricas = (tipo: MetricaPainelUmami) => porTag((tag) => leitor.lerMetrica(cfg, empresaId, tag, inicioMs, fimMs, tipo));

  // Blocos atuais têm prioridade sobre a comparação quando a cota está perto do teto.
  const [atual, serie, paginas, origens, cidades, aparelhos, passado] = await Promise.all([
    porTag((tag) => leitor.lerEstatisticas(cfg, empresaId, tag, inicioMs, fimMs)),
    porTag((tag) => leitor.lerSerie(cfg, empresaId, tag, inicioMs, fimMs)),
    metricas('path'), metricas('referrer'), metricas('city'), metricas('device'),
    anterior.situacao === 'COMPLETA'
      ? porTag((tag) => leitor.lerEstatisticas(cfg, empresaId, tag, anterior.inicioMs, anterior.fimMs))
      : null,
  ]);

  const resumo = atual && resumir(atual);
  const porDia = [];
  if (serie) {
    const totais = somarLinhas(serie, (data) => data);
    for (let dia = inicioMs; dia <= ultimoDia; dia += DIA_MS) {
      const data = new Date(dia).toISOString().slice(0, 10);
      porDia.push({ data, visitas: totais.get(data) ?? 0 });
    }
  }
  return {
    ...resposta, desde,
    ...estadoCota,
    aviso: janela.situacao === 'PARCIAL' ? 'Este período inclui dias anteriores ao início da medição.' : null,
    blocos: {
      resumo: resumo ? bloco(
        { atual: resumo, variacao: passado ? comparar(resumo, resumir(passado)) : null },
        anterior.situacao === 'COMPLETA' && !passado ? 'A comparação com o período anterior está indisponível.' : null,
      ) : bloco<never>(null),
      porDia: bloco(serie ? porDia : null),
      paginas: bloco(paginas && ordenar(somarLinhas(paginas, (valor) => PAGINAS.get(valor) ?? 'Outras'))),
      origens: bloco(origens && limitar(ordenar(somarLinhas(origens, origem)), (_linha, i) => i < 6)),
      aparelhos: bloco(aparelhos && ordenar(somarLinhas(aparelhos, (valor) => APARELHOS.get(valor) ?? '')).filter(({ rotulo }) => rotulo)),
      cidades: bloco(cidades && limitar(ordenar(somarLinhas(cidades, (valor) => valor.trim() || 'Outras')), ({ total }) => total >= 5)),
    },
  };
}
