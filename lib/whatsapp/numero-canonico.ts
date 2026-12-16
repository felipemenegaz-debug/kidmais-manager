/**
 * Número de WhatsApp em forma comparável: só dígitos, sem o nono dígito brasileiro (o `wa_id` e o número de exibição da
 * Meta podem vir com ou sem ele). Só o celular antigo (começava com 6 a 9) ganhou esse dígito: um fixo com 9 na frente é
 * outro número. O código do país tem de vir no valor, como vem do link wa.me do site, da Meta e do Gupshup, e nunca é
 * presumido: 11 dígitos podem ser de outro país. Serve só para comparar dois números da MESMA empresa; não é endereço de
 * envio. Fora de 10 a 15 dígitos: null.
 */
export function numeroCanonico(valor: string | null | undefined): string | null {
  const d = (valor ?? '').replace(/\D/g, '').replace(/^(55\d{2})9([6-9]\d{7})$/, '$1$2');
  return /^\d{10,15}$/.test(d) ? d : null;
}
