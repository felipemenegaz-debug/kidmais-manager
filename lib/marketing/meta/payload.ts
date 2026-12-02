import { fbcValido, fbpValido, hashEmail, hashesDistintos, hashTelefone, sha256Hex, type EventoServidor } from './normalizacao.ts';

/**
 * Montagem do corpo da Conversions API (POST /<versão>/<pixel>/events). Função pura: recebe o que foi lido do banco no
 * momento do envio e devolve o JSON. Nada em claro de contato sai daqui: e-mail, telefone e o id do cliente vão em SHA-256.
 * IP e navegador vão em claro, como a Meta exige, e só no Lead (`website`), quando houve consentimento na página.
 */

export type ContatoCliente = { clienteId: string | null; email: string | null; telefone: string | null; whatsapp: string | null };
export type SinaisNavegador = { fbc: string | null; fbp: string | null; ip: string | null; navegador: string | null };

export type EntradaEvento = {
  evento: EventoServidor;
  eventId: string;
  ocorridoEm: Date;
  contato: ContatoCliente;
  sinais: SinaisNavegador | null;
  valorCentavos: number | null;
  urlOrigem: string | null;
};

export type EventoCapi = {
  event_name: string;
  event_time: number;
  event_id: string;
  action_source: 'website' | 'system_generated';
  event_source_url?: string;
  user_data: Record<string, string | string[]>;
  custom_data?: { currency: 'BRL'; value: number };
};

export function montarEvento(e: EntradaEvento): EventoCapi {
  const website = e.evento === 'Lead';
  const user_data: Record<string, string | string[]> = {};
  const em = hashesDistintos([hashEmail(e.contato.email)]);
  const ph = hashesDistintos([hashTelefone(e.contato.whatsapp), hashTelefone(e.contato.telefone)]);
  if (em.length) user_data.em = em;
  if (ph.length) user_data.ph = ph;
  if (e.contato.clienteId) user_data.external_id = [sha256Hex(e.contato.clienteId.toLowerCase())];
  // Sinais do navegador (fbc, fbp, IP, navegador) só no evento do site, que é o que a pessoa consentiu na página.
  const fbc = website ? fbcValido(e.sinais?.fbc) : null;
  const fbp = website ? fbpValido(e.sinais?.fbp) : null;
  if (fbc) user_data.fbc = fbc;
  if (fbp) user_data.fbp = fbp;
  if (website && e.sinais?.ip) user_data.client_ip_address = e.sinais.ip;
  if (website && e.sinais?.navegador) user_data.client_user_agent = e.sinais.navegador;

  const evento: EventoCapi = {
    event_name: e.evento,
    event_time: Math.floor(e.ocorridoEm.getTime() / 1000),
    event_id: e.eventId,
    action_source: website ? 'website' : 'system_generated',
    user_data,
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
  return Boolean(u.em || u.ph || u.external_id || u.fbc || u.fbp || (u.client_ip_address && u.client_user_agent));
}

export function montarCorpo(eventos: EventoCapi[], codigoTeste: string | null) {
  return codigoTeste ? { data: eventos, test_event_code: codigoTeste } : { data: eventos };
}
