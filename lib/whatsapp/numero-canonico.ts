/**
 * Número de WhatsApp em forma comparável: só dígitos, com DDI 55 nos brasileiros e sem o nono dígito (o `wa_id` e o
 * número de exibição da Meta podem vir com ou sem ele). Só o celular antigo (começava com 6 a 9) ganhou esse dígito: um
 * fixo com 9 na frente é outro número. Serve só para comparar dois números da MESMA empresa; não é
 * endereço de envio. Fora de 10 a 15 dígitos: null.
 */
export function numeroCanonico(valor: string | null | undefined): string | null {
  let d = (valor ?? '').replace(/\D/g, '');
  if (/^\d{10,11}$/.test(d)) d = `55${d}`;
  if (/^55\d{2}9[6-9]\d{7}$/.test(d)) d = d.slice(0, 4) + d.slice(5);
  return /^\d{10,15}$/.test(d) ? d : null;
}
