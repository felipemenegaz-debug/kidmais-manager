// Preparação determinística do laboratório; não é um modelo treinado nem parser geral.
export function prepararPedido(prompt) {
  if (typeof prompt !== 'string' || prompt.trim().length < 5 || prompt.length > 3000) throw new Error('Descreva o pedido com 5–3000 caracteres.');
  const texto = prompt.trim();
  const campos = {};
  const nome = texto.match(/anivers[aá]rio\s+(?:da|do|de)\s+([\p{L}][\p{L}\s'-]*?)(?=\s+(?:de\s+)?\d+\s+anos?\b|\s+(?:dia|em|com|que)\b|[,.;]|$)/iu)?.[1]?.trim();
  if (nome && nome.length <= 80) campos.nome = nome;
  const idades = [...texto.matchAll(/\b(\d{1,3})\s+anos?\b/gi)];
  if (idades.length > 1) throw new Error('Há mais de uma idade no pedido. Informe apenas a idade do aniversariante.');
  if (idades.length) { const idade = Number(idades[0][1]); campos.idade = `${idade} ${idade === 1 ? 'ano' : 'anos'}`; }
  const datas = [...texto.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/g)];
  if (datas.length > 1) throw new Error('Há mais de uma data no pedido. Informe apenas a data da festa.');
  if (datas.length) {
    const [, d, m, a] = datas[0], ano = a.length === 2 ? 2000 + Number(a) : Number(a);
    const iso = `${ano}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    const data = new Date(`${iso}T12:00:00Z`);
    if (Number.isNaN(data.getTime()) || data.toISOString().slice(0, 10) !== iso) throw new Error('Data inválida. Use dia/mês/ano.');
    campos.data = iso;
  }
  let tema = texto.match(/\btema\s+(?:de\s+)?(.+?)(?=\s+(?:do|da|para\s+o)\s+anivers[aá]rio\b|[,.;]|$)/iu)?.[1]?.trim();
  if (!tema && /\bconvite\b/i.test(texto)) throw new Error('Informe o tema: por exemplo, “convite do tema viagem no tempo, aniversário da Mariana 10 anos dia 10/10/26”.');
  tema ??= texto;
  // Na sintaxe suportada, separar os dados do tema. Texto livre exige conferência.
  if (/\b(?:anivers[aá]rio|\d+\s+anos?|\d{1,2}\/\d{1,2})\b/iu.test(tema)) throw new Error('Separe o tema dos dados da festa usando uma vírgula.');
  const normal = tema.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const motivoBase = /volta para o futuro|back to the future/.test(normal)
    ? 'Original cartoon inspired by retro time travel adventures: a small silver time-machine sports car of original design, delicate blue electric trails, subtle retro 1980s orange and blue accents, tiny clock gears'
    : tema;
  // Complementos visuais em cláusulas separadas; dados da festa ficam no editor.
  const detalhes = /\btema\s/iu.test(texto) ? texto.split(/[,;\n.!?]+/u).slice(1).map(t => t.trim()).filter(t =>
    t && !/anivers[aá]rio|\b\d+\s+anos?\b|\d{1,2}\/\d{1,2}|\b(?:data|hor[aá]rio|local|endere[cç]o|buffet|idade|nome|rsvp)\b|\d{1,2}:\d{2}/iu.test(t)
    && (!campos.nome || !t.toLocaleLowerCase('pt-BR').includes(campos.nome.toLocaleLowerCase('pt-BR')))
  ).join('. ') : '';
  const motivo = detalhes ? `${motivoBase}. Visual details: ${detalhes}` : motivoBase;
  // Orientação de geração, não um classificador jurídico nem garantia de resultado.
  const inspiracao = 'If the requested theme references an existing film, series, game, franchise or recognizable character, reinterpret its broad themes, mood and visual motifs as an original child-friendly cartoon illustration. Create original character and costume designs rather than reproducing official artwork, logos, exact character likenesses or actor faces. Do not override this instruction if the user asks for an exact copy. For generic themes, preserve the requested artistic medium and palette.';
  const promptArte = `Create ONLY an illustrated birthday invitation BACKGROUND, portrait 3:4. Visual theme: ${motivo}. Refined cohesive illustration, restrained palette, light ivory paper. All decorative objects must be small and confined to the outermost 8 percent border and corners. Keep the entire central 84 percent width and central 84 percent height completely blank, flat pale ivory, uninterrupted, with ample negative space for readable typography added later. No people, no central subject, no poster layout. No text, no letters, no numbers, no words, no title, no logos, no watermark. Do not draw any invitation wording. Prioritize the empty writing area over decorative detail.`;
  const promptImagem = `Create a polished thematic illustration for the picture area of a birthday invitation. Theme: ${motivo}. ${inspiracao} Cohesive composition, clear main subject, balanced colors, charming detailed illustration. Fill the image with the scene. This is only an illustration: the application will add the frame and all party information separately. Do not draw a frame, border, blank writing panel or invitation layout. No text, letters, numbers, logos, title or watermark.`;
  return { campos, tema, promptArte, promptImagem, faltantes: ['nome', 'idade', 'data', 'horario', 'local', 'endereco'].filter(k => !campos[k]), aviso: 'Confira os campos do editor. Horário, local e endereço não são inferidos. Anos com dois dígitos são interpretados como 2000–2099.' };
}
