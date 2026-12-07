import { hashEmail, hashesDistintos, hashTelefone, sha256Hex, type EventoServidor } from './normalizacao.ts';

/**
 * Montagem do corpo da Conversions API (POST /<versão>/<pixel>/events) a partir dos identificadores em SHA-256.
 */

export type ContatoCliente = {
  clienteId: string | null; email: string | null; telefone?: string | null; whatsapp?: string | null;
};
export type HashesContato = Partial<Record<'em' | 'ph' | 'external_id', string[]>>;

export type EntradaEvento = {
  evento: EventoServidor;
  eventId: string;
  ocorridoEm: Date;
  hashesContato: HashesContato;
  fbc?: string | null;
  valorCentavos: number | null;
  urlOrigem: string | null;
};

export type EventoCapi = {
  event_name: string;
  event_time: number;
  event_id: string;
  action_source: 'website' | 'system_generated';
  event_source_url?: string;
  user_data: HashesContato & { fbc?: string };
  custom_data?: { currency: 'BRL'; value: number };
};

export function hashesDoContato(contato: ContatoCliente): HashesContato {
  const hashes: HashesContato = {};
  const em = hashEmail(contato.email);
  const ph = hashesDistintos([hashTelefone(contato.whatsapp), hashTelefone(contato.telefone)]);
  if (em) hashes.em = [em];
  if (ph.length) hashes.ph = ph;
  if (contato.clienteId) hashes.external_id = [sha256Hex(contato.clienteId.toLowerCase())];
  return hashes;
}

export function montarEvento(e: EntradaEvento): EventoCapi {
  const website = e.evento === 'Lead';
  const evento: EventoCapi = {
    event_name: e.evento,
    event_time: Math.floor(e.ocorridoEm.getTime() / 1000),
    event_id: e.eventId,
    action_source: website ? 'website' : 'system_generated',
    user_data: e.fbc ? { ...e.hashesContato, fbc: e.fbc } : e.hashesContato,
  };
  if (website && e.urlOrigem) evento.event_source_url = e.urlOrigem;
  if (e.valorCentavos !== null && (e.evento === 'Purchase' || e.evento === 'SinalConfirmado')) {
    evento.custom_data = { currency: 'BRL', value: Math.round(e.valorCentavos) / 100 };
  }
  return evento;
}

/** Sem nenhum identificador de pessoa a Meta recusa o evento: melhor descartar antes do que gastar tentativas. */
export function eventoTemIdentificador(e: EventoCapi) {
  const u = e.user_data;
  return Boolean(u.em?.length || u.ph?.length || u.external_id?.length);
}

export function montarCorpo(eventos: EventoCapi[], codigoTeste: string | null) {
  return codigoTeste ? { data: eventos, test_event_code: codigoTeste } : { data: eventos };
}
