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

import { MSG_TELEFONE_INVALIDO, telefoneBrasil } from './schema.ts';

export const MAX_SERVICOS = 12;
export const MSG_TELA_ANTIGA_LISTA = 'Este item tinha mudado enquanto você olhava. A lista foi atualizada: confira e repita, se ainda precisar.';
export const MSG_TELA_ANTIGA_FORM = 'Alguém alterou isto enquanto você editava. A tela foi atualizada e o que você digitou foi mantido: confira e salve de novo.';

/** Recusa do servidor por tela antiga (revisão vencida). */
export function ehTelaAntiga(erro: unknown) { return typeof erro === 'string' && /alterado por outra operação/i.test(erro); }

/** Conferência antes de enviar: o que o servidor recusaria depois de apagar espaços, dito antes de criar qualquer cadastro. */
export function conferirCadastro(f: { tipo: 'item' | 'cadastro'; id?: string; novo?: boolean; nome: string; servicos: string; telefone?: string; item?: string }): string | null {
  const cadastra = f.tipo === 'cadastro' || (!f.id && f.novo);
  if (cadastra && !f.nome.trim()) return 'Informe o nome do fornecedor.';
  if (cadastra && !telefoneBrasil(f.telefone ?? '')) return MSG_TELEFONE_INVALIDO;
  if (cadastra && lerServicos(f.servicos).length > MAX_SERVICOS) return `Em "O que fornece", use no máximo ${MAX_SERVICOS} itens separados por vírgula.`;
  if (cadastra && lerServicos(f.servicos).some(s => s.length > 60)) return 'Cada item de "O que fornece" pode ter até 60 caracteres.';
  if (f.tipo === 'item' && !(f.item ?? '').trim()) return 'Informe o que o fornecedor vai fornecer nesta festa.';
  return null;
}

/** "O que fornece" digitado separado por vírgula (sem cortar: o limite é conferido antes do envio). */
export function lerServicos(texto: string) {
  return [...new Set(texto.split(',').map(s => s.trim()).filter(Boolean))];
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
    // Só o valor mudou e quem lê não é Gestão (sem `valores`): diz que houve mudança, sem citar valor.
    if (partes.length === 1 && !(e.valores && 'depois' in e.valores)) partes.push('item atualizado');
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
