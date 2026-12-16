import { ROTULO_ANUNCIO_META } from '../../marketing/origem-anuncio.ts';
import type { CadastroContato } from './core';
import type { ChegadaDoContato } from './origem-chegada';

/**
 * Como a tela de Atendimento identifica o contato. Três fontes, sempre rotuladas e nunca misturadas:
 * - número completo (o que o WhatsApp entregou; é o identificador do canal);
 * - nome CADASTRADO: só com um único cliente desta empresa no número; com vários, nenhum é escolhido;
 * - nome de PERFIL do WhatsApp: escrito pela própria pessoa, NÃO verificado; nunca vira "cliente".
 */
export type Identificacao = {
  titulo: string;
  origemTitulo: 'CADASTRO' | 'PERFIL' | 'NUMERO';
  telefone: string;
  cadastro: string;
  perfil: string;
  ambiguo: string | null;
};

/** +55 (61) 90000-0101 para celulares/fixos do Brasil; outros países ficam como +<dígitos>. */
export function formatarTelefone(contato: string) {
  const d = contato.replace(/\D/g, '');
  if (d.startsWith('55') && d.length === 13) return `+55 (${d.slice(2, 4)}) ${d.slice(4, 9)}-${d.slice(9)}`;
  if (d.startsWith('55') && d.length === 12) return `+55 (${d.slice(2, 4)}) ${d.slice(4, 8)}-${d.slice(8)}`;
  return d ? `+${d}` : '';
}

/**
 * Link para abrir esta conversa no WhatsApp (app no celular, WhatsApp Desktop ou Web), sem texto pronto:
 * nada é enviado pelo sistema. Usa o número exatamente como o WhatsApp entregou (DDI + DDD + número, só dígitos).
 * Número fora de 10 a 15 dígitos (E.164) não gera link.
 */
export function linkWhatsapp(contato: string) {
  const d = contato.replace(/\D/g, '');
  return d.length >= 10 && d.length <= 15 ? `https://wa.me/${d}` : null;
}

export const ROTULO_PERFIL ='nome no WhatsApp, não verificado';

export function identificar(c: { contato: string; nome_perfil: string | null; cadastro: CadastroContato }): Identificacao {
  const telefone = formatarTelefone(c.contato);
  const perfil = c.nome_perfil ? `${c.nome_perfil} (${ROTULO_PERFIL})` : 'Não informado pelo WhatsApp';
  const semCadastro = c.nome_perfil
    ? { titulo: `${c.nome_perfil} (${ROTULO_PERFIL})`, origemTitulo: 'PERFIL' as const }
    : { titulo: telefone, origemTitulo: 'NUMERO' as const };
  if (c.cadastro.situacao === 'UNICO') {
    return { titulo: c.cadastro.nome, origemTitulo: 'CADASTRO', telefone, cadastro: `Cliente cadastrado: ${c.cadastro.nome}`, perfil, ambiguo: null };
  }
  if (c.cadastro.situacao === 'AMBIGUO') {
    const ambiguo = `${c.cadastro.quantidade} clientes cadastrados com este número. Nenhum foi escolhido; confira o cadastro.`;
    return { ...semCadastro, telefone, cadastro: ambiguo, perfil, ambiguo };
  }
  return { ...semCadastro, telefone, cadastro: 'Nenhum cliente cadastrado com este número.', perfil, ambiguo: null };
}

/** 162: de onde a pessoa chegou, em palavras. O número do anúncio não é campanha do iA.Fest. */
export function textoDaChegada(c: Pick<ChegadaDoContato, 'tipo' | 'anuncioId' | 'campanhaGoogleId' | 'campanhaNome'>) {
  if (c.tipo === 'ANUNCIO_META') return `${ROTULO_ANUNCIO_META}${c.anuncioId ? `, anúncio ${c.anuncioId}` : ''}`;
  return c.campanhaNome ? `campanha ${c.campanhaNome}, pelo site` : `Google, pelo site${c.campanhaGoogleId ? ` (campanha ${c.campanhaGoogleId} no Google Ads)` : ''}`;
}
