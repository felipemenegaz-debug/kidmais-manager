const CORPO_MAXIMO = 16_000;
/** Corpo JSON com os bytes contados enquanto chegam: acima do limite, para de receber. Chame depois de limitarPublico. */
export async function lerCorpo(request: Pick<Request, 'body'>): Promise<unknown> {
  const leitor = request.body?.getReader();
  if (!leitor) return {};
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.byteLength;
    if (total > CORPO_MAXIMO) { await leitor.cancel().catch(() => undefined); throw new SyntaxError('corpo grande demais'); }
    partes.push(value);
  }
  const texto = Buffer.concat(partes).toString('utf8');
  return texto ? JSON.parse(texto) : {};
}
