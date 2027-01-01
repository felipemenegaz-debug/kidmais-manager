import { instanteSaoPaulo, janelaDaFesta, refDoSnapshot } from '../equipe/domain.ts';
import type { SituacaoPorta } from '../convites/lista-porta.ts';

/**
 * Porta da festa (187, F1a): regras puras da chegada. Plano: vault "Porta da festa plano e telas 20261229".
 * Só quantidades. Nada aqui conhece valor em dinheiro: a recepção não vê preço e a cobrança é da F2.
 */

/** Regra "Quem não paga". criancaGratisMeses: última idade, em meses completos, que não paga (71 = 5 anos e 11 meses); null = toda criança paga. */
export type LimiteTipo = 'TERCO_CONTRATADOS' | 'TERCO_PAGANTES' | 'FIXO' | 'SEM_LIMITE';
export type Regra = {
  criancaGratisMeses: number | null; limiteTipo: LimiteTipo; limiteFixo: number | null;
  aniversariantePaga: boolean; familiaPaga: boolean; babaPaga: boolean;
};
/** Como a tela abre antes de o buffet salvar a dele (D-PT-3). É sugestão: sozinha não vale para nenhuma festa. */
export const REGRA_SUGERIDA: Regra = Object.freeze({
  criancaGratisMeses: 71, limiteTipo: 'TERCO_CONTRATADOS', limiteFixo: null, aniversariantePaga: false, familiaPaga: false, babaPaga: true,
});

/**
 * Só quantidades são gravadas, então ninguém consegue separar de novo as crianças que já entraram: com alguma criança marcada, a idade de
 * corte da festa não muda. Chegada desfeita não conta; pais e irmãos não são separados por idade.
 */
export const idadeTravada = (validas: readonly { tipo: TipoChegada; criancas: number }[]) => validas.some(m => m.tipo !== 'CASA' && m.criancas > 0);

export type TipoChegada = 'FAMILIA' | 'LINK_GERAL' | 'SEM_CONVITE' | 'CASA';
export type Quantidades = { adultos: number; criancas: number; criancasGratis: number; babas: number; aniversariantes: number };
export type Marcacao = Quantidades & { tipo: TipoChegada };

export type Contagem = {
  /** Todos os que entraram, inclusive aniversariante, pais e irmãos. */
  pessoas: number;
  pagantes: number;
  naoPagam: number;
  /** Crianças marcadas como "não paga" e quantas delas cabem no limite; o que passa do limite conta como pagante. */
  criancasGratisMarcadas: number; criancasGratis: number; limiteGratis: number | null;
  contratados: number | null; acima: number;
};

/**
 * Pagantes = adultos + crianças − crianças que não pagam (até o limite), mais ou menos babá, aniversariante, pais e irmãos conforme a regra.
 * "Um terço dos que pagam": o maior g com g <= (T − g) / 3, em que T é todo mundo que conta; dá T / 4, arredondado para baixo.
 */
export function contar(marcacoes: readonly Marcacao[], regra: Regra, contratados: number | null): Contagem {
  const s = { adultos: 0, criancas: 0, gratis: 0, babas: 0, casa: 0, aniversariantes: 0 };
  for (const m of marcacoes) {
    if (m.tipo === 'CASA') { s.casa += m.adultos + m.criancas; s.aniversariantes += m.aniversariantes; continue; }
    s.adultos += m.adultos; s.criancas += m.criancas; s.gratis += m.criancasGratis; s.babas += m.babas;
  }
  const contam = s.adultos + s.criancas - (regra.babaPaga ? 0 : s.babas) + (regra.familiaPaga ? s.casa : 0) + (regra.aniversariantePaga ? s.aniversariantes : 0);
  // Sem o número de contratados no contrato, um terço dele não existe: nenhuma isenção é aplicada e a Gestão confere.
  const limite = regra.criancaGratisMeses === null ? 0
    : regra.limiteTipo === 'TERCO_CONTRATADOS' ? Math.floor((contratados ?? 0) / 3)
      : regra.limiteTipo === 'TERCO_PAGANTES' ? Math.floor(contam / 4)
        : regra.limiteTipo === 'FIXO' ? regra.limiteFixo ?? 0 : null;
  const gratis = limite === null ? s.gratis : Math.min(s.gratis, limite);
  const pessoas = s.adultos + s.criancas + s.casa + s.aniversariantes, pagantes = contam - gratis;
  return { pessoas, pagantes, naoPagam: pessoas - pagantes, criancasGratisMarcadas: s.gratis, criancasGratis: gratis, limiteGratis: limite,
    contratados, acima: contratados === null ? 0 : Math.max(pagantes - contratados, 0) };
}

/** Quem chegou, por grupo, para a conferência da Gestão (F2a). Só números. */
export type Detalhe = Contagem & { adultos: number; babas: number; criancas: number; casa: number; aniversariantes: number; semConvite: number };
export function detalhar(marcacoes: readonly Marcacao[], regra: Regra, contratados: number | null): Detalhe {
  const d = { adultos: 0, babas: 0, criancas: 0, casa: 0, aniversariantes: 0, semConvite: 0 };
  for (const m of marcacoes) {
    if (m.tipo === 'CASA') { d.casa += m.adultos + m.criancas; d.aniversariantes += m.aniversariantes; continue; }
    d.adultos += m.adultos; d.criancas += m.criancas; d.babas += m.babas;
    if (m.tipo === 'SEM_CONVITE') d.semConvite += m.adultos + m.criancas;
  }
  return { ...contar(marcacoes, regra, contratados), ...d };
}

/** A Gestão confere depois do fim da festa (a porta ainda aceita marcação por 3 horas). Sem hora de fim, vale o fim do dia. */
export const podeConferirDesde = (janela: JanelaPorta | null) => janela && new Date(janela.fecha.getTime() - DEPOIS_MS);

/** Contratado = convidados FATURADOS da versão vigente (com mínimo de 50 e 40 informados, o excedente começa no 51). Os informados não servem de reserva: sem o faturado, null. */
export function contratadosDoSnapshot(snapshot: unknown): number | null {
  const e = (snapshot as { evento?: { convidadosFaturados?: unknown } } | null)?.evento, v = e?.convidadosFaturados;
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
}

const HORA = 3_600_000;
export const ANTES_MS = 2 * HORA, DEPOIS_MS = 3 * HORA;
/** Marcação feita sem internet, dentro do horário, chega até 48 horas depois. */
export const ATRASO_MAXIMO_S = 48 * 3600;
/** Desfazer na hora não pede motivo. */
export const DESFAZER_SEM_MOTIVO_S = 60;
export type JanelaPorta = { abre: Date; fecha: Date };

/**
 * De 2 h antes do início a 3 h depois do fim, passando da meia-noite. Faltando um horário no contrato, o conhecido continua valendo e só a
 * ponta desconhecida vira a do dia (0h, ou 3h do dia seguinte); fim antes das 6h é da madrugada seguinte. Sem data, null.
 */
export function janelaDaPorta(snapshot: unknown): JanelaPorta | null {
  const ref = refDoSnapshot(snapshot);
  if (!ref.data) return null;
  const festa = janelaDaFesta(ref);
  if (festa) return { abre: new Date(festa.inicio.getTime() - ANTES_MS), fecha: new Date(festa.fim.getTime() + DEPOIS_MS) };
  const seguinte = new Date(Date.parse(`${ref.data}T12:00:00Z`) + 24 * HORA).toISOString().slice(0, 10);
  // Início igual ao fim não diz quando acaba: vale só o início.
  const fim = ref.inicio ? null : ref.fim;
  return {
    abre: ref.inicio ? new Date(instanteSaoPaulo(`${ref.data}T${ref.inicio}:00`).getTime() - ANTES_MS) : instanteSaoPaulo(`${ref.data}T00:00:00`),
    fecha: new Date(instanteSaoPaulo(fim ? `${fim < '06:00' ? seguinte : ref.data}T${fim}:00` : `${seguinte}T00:00:00`).getTime() + DEPOIS_MS),
  };
}
export type SituacaoPortaria = 'SEM_DATA' | 'ANTES' | 'ABERTA' | 'ENCERRADA';
export function situacaoDaPorta(janela: JanelaPorta | null, instante: Date): SituacaoPortaria {
  if (!janela) return 'SEM_DATA';
  return instante < janela.abre ? 'ANTES' : instante > janela.fecha ? 'ENCERRADA' : 'ABERTA';
}

export type ChegadaDoItem = { chave: string | null; aparelho: string; adultos: number; criancas: number };
/** Família marcada em mais de um aparelho acima do confirmado: não é corrigida sozinha, fica para a Gestão conferir. Sem resposta, o item traz os previstos, que não são confirmação: vale zero. */
export function repetidas(itens: readonly { chave: string; situacao: SituacaoPorta; adultos: number; criancas: number }[], chegadas: readonly ChegadaDoItem[]): string[] {
  return itens.filter(i => {
    const dela = chegadas.filter(c => c.chave === i.chave);
    return new Set(dela.map(c => c.aparelho)).size > 1 && dela.reduce((n, c) => n + c.adultos + c.criancas, 0) > (i.situacao === 'CONFIRMADA' ? i.adultos + i.criancas : 0);
  }).map(i => i.chave);
}
