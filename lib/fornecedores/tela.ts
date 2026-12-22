/** Fornecedores da festa (M02-F6): textos e regras da tela, sem React e sem banco (testáveis). */

export type Situacao = 'COMBINADO' | 'CONFIRMADO' | 'ENTREGUE' | 'CANCELADO';

export const ROTULO_SITUACAO: Record<Situacao, string> = {
  COMBINADO: 'Combinado', CONFIRMADO: 'Confirmado', ENTREGUE: 'Entregue', CANCELADO: 'Cancelado',
};

/** O passo seguinte de cada item: a ação de destaque do cartão. Entregue e cancelado não têm próximo passo. */
export function proximoPasso(s: Situacao): { situacao: Situacao; rotulo: string } | null {
  if (s === 'COMBINADO') return { situacao: 'CONFIRMADO', rotulo: 'Marcar como confirmado' };
  if (s === 'CONFIRMADO') return { situacao: 'ENTREGUE', rotulo: 'Marcar como entregue' };
  return null;
}

/** (61) 99999-0001 a partir dos dígitos; outro tamanho volta como veio. */
export function telefoneLegivel(d: string) {
  const s = d.replace(/\D+/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (s.length === 11) return `(${s.slice(0, 2)}) ${s.slice(2, 7)}-${s.slice(7)}`;
  if (s.length === 10) return `(${s.slice(0, 2)}) ${s.slice(2, 6)}-${s.slice(6)}`;
  return d;
}

/** Link de ligação/WhatsApp é só um link: a pessoa abre se quiser. O sistema não envia nada. */
export function linkTelefone(d: string) { return `tel:+${d.length <= 11 ? '55' : ''}${d}`; }

export function reais(centavos: number) {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/** "O que fornece" digitado separado por vírgula. */
export function lerServicos(texto: string) {
  return [...new Set(texto.split(',').map(s => s.trim()).filter(Boolean))].slice(0, 12);
}

type Lado = { item?: unknown; situacao?: unknown; observacao?: unknown };
export type EventoTela = { tipo: string; em: string; usuario: string | null; dados: Record<string, unknown>; valores?: Record<string, unknown> | null };

const sit = (v: unknown) => (typeof v === 'string' && v in ROTULO_SITUACAO ? ROTULO_SITUACAO[v as Situacao] : '');

/** Uma frase por evento do histórico. Valores só aparecem quando a API os devolveu (Gestão). */
export function textoDoEvento(e: EventoTela) {
  const forn = typeof e.dados.fornecedor === 'string' ? e.dados.fornecedor : 'fornecedor';
  const depois = (e.dados.depois ?? {}) as Lado, antes = (e.dados.antes ?? {}) as Lado;
  const partes: string[] = [];
  if (e.tipo === 'FORNECIMENTO_CRIADO') partes.push(`${forn}: “${String(depois.item ?? '')}” adicionado (${sit(depois.situacao).toLowerCase()})`);
  else if (e.tipo === 'FORNECIMENTO_ATUALIZADO') {
    partes.push(`${forn}: “${String(depois.item ?? '')}”`);
    if (antes.item !== depois.item) partes.push(`antes “${String(antes.item ?? '')}”`);
    if (antes.situacao !== depois.situacao) partes.push(`${sit(antes.situacao).toLowerCase()} → ${sit(depois.situacao).toLowerCase()}`);
    if ((antes.observacao ?? null) !== (depois.observacao ?? null)) partes.push('observação alterada');
  } else partes.push('Cadastro alterado');
  const v = e.valores;
  if (v && 'depois' in v) {
    const d = typeof v.depois === 'number' ? reais(v.depois) : 'sem valor';
    partes.push('antes' in v ? `valor ${typeof v.antes === 'number' ? reais(v.antes) : 'sem valor'} → ${d}` : `valor ${d}`);
  }
  return partes.join(' · ');
}

/** Data e hora em São Paulo a partir do ISO UTC da API. */
export function quando(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
