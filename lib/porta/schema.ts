import { z } from 'zod';

const uuid = z.string().uuid().transform(v => v.toLowerCase());
const n = (max: number) => z.number().int().min(0).max(max);

const idadeGratis = z.number().int().min(1).max(215).nullable();
const camposDaRegra = {
  criancaGratisMeses: idadeGratis,
  limiteTipo: z.enum(['TERCO_CONTRATADOS', 'TERCO_PAGANTES', 'FIXO', 'SEM_LIMITE']),
  limiteFixo: n(500).nullable(),
  aniversariantePaga: z.boolean(), familiaPaga: z.boolean(), babaPaga: z.boolean(),
};
const limiteCoerente = (r: { limiteTipo: string; limiteFixo: number | null }) => (r.limiteTipo === 'FIXO') === (r.limiteFixo !== null);
const LIMITE = { path: ['limiteFixo'], message: 'Informe o número só quando o limite for um número fixo.' };

/** revisao = a que a tela viu; 0 = ainda não havia regra gravada. */
export const salvarRegraSchema = z.object({ ...camposDaRegra, revisao: z.number().int().min(0) }).strict().refine(limiteCoerente, LIMITE);

const envio = {
  /** Gerado no aparelho: repetir o envio não soma de novo. */
  id: uuid, aparelho: uuid,
  /** Há quantos segundos foi marcado. O aparelho manda a idade, não a hora: relógio errado no tablet não estraga a contagem.
   * Aqui só o formato: o prazo de 48 h é do serviço, depois de reconhecer o reenvio do que já foi gravado. */
  haSegundos: z.number().int().min(0),
};
const quantidades = { adultos: n(50), criancas: n(50) };
/** criancaGratisMeses: a idade de corte que o aparelho mostrava ao separar as crianças. O servidor recusa se a regra da festa já é outra. */
const convidados = { ...quantidades, criancasGratis: n(50), babas: n(50), criancaGratisMeses: idadeGratis };
const alguem = (c: { adultos: number; criancas: number; aniversariantes?: number }) => c.adultos + c.criancas + (c.aniversariantes ?? 0) > 0;
const cabem = (c: { adultos: number; criancas: number; criancasGratis: number; babas: number }) => c.criancasGratis <= c.criancas && c.babas <= c.adultos;
/** Conta caracteres como o PostgreSQL (pontos de código), não unidades UTF-16: um emoji sozinho é um caractere só, e a 187 pede dois. */
const nomeDeAdulto = z.string().trim().refine(v => { const t = [...v].length; return t >= 2 && t <= 100 && !/[\p{Cc}\p{Cs}]/u.test(v); }, 'Escreva o nome com 2 a 100 letras.');
const NINGUEM = 'Marque pelo menos uma pessoa.', DEMAIS = 'Quem não paga não pode passar de quem chegou.';

export const comandoPortaSchema = z.union([
  z.object({ acao: z.literal('marcar'), tipo: z.literal('FAMILIA'), familiaId: uuid, ...envio, ...convidados }).strict().refine(alguem, NINGUEM).refine(cabem, DEMAIS),
  z.object({ acao: z.literal('marcar'), tipo: z.literal('LINK_GERAL'), codigo: z.string().regex(/^[0-9a-f]{32}$/), ...envio, ...convidados }).strict().refine(alguem, NINGUEM).refine(cabem, DEMAIS),
  z.object({ acao: z.literal('marcar'), tipo: z.literal('SEM_CONVITE'), nome: nomeDeAdulto.nullable().default(null), ...envio, ...convidados }).strict().refine(alguem, NINGUEM).refine(cabem, DEMAIS),
  z.object({ acao: z.literal('marcar'), tipo: z.literal('CASA'), aniversariantes: n(10), ...envio, ...quantidades }).strict().refine(alguem, NINGUEM),
  z.object({ acao: z.literal('desfazer'), chegadaId: uuid, motivo: z.enum(['CONTEI_ERRADO', 'FAMILIA_ERRADA', 'MARCACAO_REPETIDA']).nullable().default(null), ...envio }).strict(),
  z.object({ acao: z.literal('confirmar_regra'), regra: z.object(camposDaRegra).strict().refine(limiteCoerente, LIMITE), revisao: z.number().int().min(0) }).strict(),
]);
/** Conferência da Gestão (F2). `visto`: a contagem que estava na tela (`assinatura` cobre a divisão por grupo e a regra, mesmo com o total igual); se mudou, o servidor recusa e a pessoa confere de novo. */
/** Em pontos de código, como o PostgreSQL conta. */
const motivo = z.string().trim().refine(v => { const t = [...v].length; return t >= 3 && t <= 200 && !/[\p{Cc}\p{Cs}]/u.test(v); }, 'Escreva o motivo em uma linha, com 3 a 200 letras.');
const visto = z.object({ pagantes: z.number().int().min(0), contratados: z.number().int().min(0).nullable(), marcacoes: z.number().int().min(0), assinatura: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => { const d = new Date(`${v}T12:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; }, 'Data inválida.');
/** Famílias marcadas em dois aparelhos que a Gestão conferiu e estão certas. Até metade das 5.000 linhas que a porta aceita por festa. */
const conferir = { id: uuid, visto, repetidasCertas: z.array(z.string().regex(/^[fg]:[0-9a-f-]{32,36}$/)).max(2500) };
export const comandoConferenciaSchema = z.union([
  z.object({ acao: z.literal('cobrar'), ...conferir, quantidade: z.number().int().min(1).max(100_000), valorCentavos: z.number().int().min(1).max(100_000_000), vencimento: dia, motivo: motivo.nullable().default(null) }).strict(),
  z.object({ acao: z.literal('fechar_sem_cobrar'), ...conferir, motivo: motivo.nullable().default(null) }).strict(),
  z.object({ acao: z.literal('cancelar'), conferenciaId: uuid, motivo }).strict(),
]);
export type ComandoConferencia = z.infer<typeof comandoConferenciaSchema>;
export type ComandoPorta = z.infer<typeof comandoPortaSchema>;
