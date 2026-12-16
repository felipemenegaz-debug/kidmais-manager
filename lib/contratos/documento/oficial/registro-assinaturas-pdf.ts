import { larguraTextoPdf, nomeNoEspacoPdf } from '../nome-empresa-pdf.ts';
import { diaBrasilia, diaEHoraBrasilia, momentoBrasilia, ROTULO_FUSO_BRASILIA } from '../datas-brasilia.ts';
import { A4_HEIGHT, A4_WIDTH, AREA_ASSINATURAS, charsPerLine, CHAVE_AREA_ASSINATURAS, COLORS, CONTENT_WIDTH, hashPdfContratoOficial, latin1, line, LOGO_PIXEL_HEIGHT, LOGO_PIXEL_WIDTH, MARGIN_X, quebrarPorLargura, rect, texto, wrap } from './pdf.ts';

export const REGISTRO_ASSINATURAS_CODIGO = 'CONTRATO_COM_ASSINATURAS_V1';

export type AssinaturaDoRegistro = { parte: 'CONTRATANTE' | 'CONTRATADA'; nome: string; assinadoEm: string | Date; metodo: string; metodoCurto: string };
export type DadosRegistroAssinaturas = {
  numeroVersao: number;
  criadoEm: string | Date;
  assinaturas: AssinaturaDoRegistro[];
  marca: { kidmais: boolean; nome: string | null };
};

type EstruturaPdf = { tamanho: number; inicioXref: number; paginas: string; total: number; logo: boolean; area: AreaReservada | null };
/** Última página com a área do bloco "Assinaturas": o dicionário sem a chave própria, a referência do conteúdo e a posição. */
type AreaReservada = { paginaId: number; dicionario: string; conteudo: string; x: number; topo: number };

function recusar(motivo: string): never {
  throw new Error(`PDF do contrato fora do formato esperado (${motivo}).`);
}

/**
 * Lê só o que o gerador deste sistema escreve: trailer único, catálogo no objeto 1, páginas no 2 e fontes em 3, 4 e 5.
 * Qualquer outro PDF é recusado: melhor não ter o arquivo único do que montar um que não abre.
 */
function lerEstrutura(pdf: Buffer): EstruturaPdf {
  if (pdf.subarray(0, 9).toString('latin1') !== '%PDF-1.4\n') recusar('cabeçalho');
  const fim = /trailer\n<< \/Size (\d+) \/Root 1 0 R >>\nstartxref\n(\d+)\n%%EOF\n$/.exec(pdf.subarray(-200).toString('latin1'));
  if (!fim) recusar('trailer');
  const tamanho = Number(fim[1]);
  const inicioXref = Number(fim[2]);
  const xref = pdf.subarray(inicioXref).toString('latin1');
  if (!xref.startsWith(`xref\n0 ${tamanho}\n`)) recusar('xref');
  const linhas = xref.split('\n').slice(2);
  // Cada objeto vai até o começo do seguinte (ou da xref): a lista de páginas cresce com o contrato e não tem teto fixo.
  const limites = [...linhas.slice(1, tamanho).map((l) => Number(l.slice(0, 10))), inicioXref].sort((a, b) => a - b);
  const objeto = (id: number) => {
    const entrada = /^(\d{10}) 00000 n $/.exec(linhas[id] ?? '');
    if (!entrada) recusar(`objeto ${id}`);
    const inicio = Number(entrada[1]);
    const marca = `${id} 0 obj\n`;
    if (pdf.subarray(inicio, inicio + marca.length).toString('latin1') !== marca) recusar(`objeto ${id}`);
    return pdf.subarray(inicio + marca.length, limites.find((l) => l > inicio)).toString('latin1');
  };
  if (!objeto(1).startsWith('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')) recusar('catálogo');
  const paginas = /^<< \/Type \/Pages \/Kids \[((?:\d+ 0 R ?)+)\] \/Count (\d+) >>\nendobj\n/.exec(objeto(2));
  if (!paginas) recusar('páginas');
  const total = Number(paginas[2]);
  if (paginas[1].trim().split(' 0 R').filter((r) => r.trim()).length !== total) recusar('contagem de páginas');
  for (const [id, fonte] of [[3, 'Helvetica'], [4, 'Helvetica-Bold'], [5, 'Courier']] as const) {
    if (!objeto(id).startsWith(`<< /Type /Font /Subtype /Type1 /BaseFont /${fonte} /Encoding /WinAnsiEncoding >>`)) recusar(`fonte ${id}`);
  }
  const ultima = Number(/(\d+) 0 R$/.exec(paginas[1].trim())![1]);
  return { tamanho, inicioXref, paginas: paginas[1].trim(), total, logo: objeto(6).startsWith('<< /Type /XObject /Subtype /Image '), area: lerArea(ultima, objeto(ultima)) };
}

/** Sem a chave (contratos até a V8) ou com medidas de outro desenho, não há área: o registro vai para a página separada. */
function lerArea(paginaId: number, objeto: string): AreaReservada | null {
  const m = new RegExp(`^(<< /Type /Page .+) /Contents (\\d+ 0 R) /${CHAVE_AREA_ASSINATURAS} \\[(\\S+) (\\S+) (\\S+) (\\S+)\\] >>\\nendobj\\n`).exec(objeto);
  if (!m) return null;
  const [x, topo, largura, altura] = m.slice(3).map(Number);
  if (x !== MARGIN_X || largura !== AREA_ASSINATURAS.largura || altura !== AREA_ASSINATURAS.altura || !(topo - altura > 53 && topo < 770)) return null;
  return { paginaId, dicionario: m[1], conteudo: m[2], x, topo };
}

/** Quebra pela largura real: nome em maiúsculas não pode invadir a coluna ao lado. null quando passa de `maximo` linhas. */
function quebrarNome(nome: string, tamanho: number, largura: number, maximo: number): string[] | null {
  const linhas: string[] = [];
  for (const palavra of nome.trim().split(/\s+/)) {
    const junto = linhas.length ? `${linhas[linhas.length - 1]} ${palavra}` : palavra;
    if (linhas.length && larguraTextoPdf(junto, tamanho) <= largura) linhas[linhas.length - 1] = junto;
    else if (larguraTextoPdf(palavra, tamanho) <= largura) linhas.push(palavra);
    else return null;
  }
  return linhas.length <= maximo ? linhas : null;
}

/** Nome, data e forma de cada assinatura dentro da área reservada. null se não couber: nome de quem assina nunca é cortado. */
function preencherArea(dados: DadosRegistroAssinaturas, area: AreaReservada): string | null {
  const { margem, coluna, conteudo } = AREA_ASSINATURAS;
  if (dados.assinaturas.length !== 2) return null;
  let c = '';
  for (const [i, parte] of (['CONTRATADA', 'CONTRATANTE'] as const).entries()) {
    const a = dados.assinaturas.find((s) => s.parte === parte);
    const quando = a ? momentoBrasilia(a.assinadoEm) : null;
    const nome = a ? quebrarNome(a.nome, 8.8, coluna - margem * 2, 2) : null;
    if (!a || !quando || !nome) return null;
    const x = area.x + margem + i * coluna;
    let y = area.topo - conteudo;
    for (const l of nome) { c += texto(l, x, y, 8.8, 'F2', COLORS.navy); y -= 10.5; }
    c += texto(`Assinado em ${quando}`, x, y, 8.6, 'F1', COLORS.text);
    c += texto(a.metodoCurto, x, y - 10.5, 7.8, 'F1', COLORS.muted);
  }
  return c;
}

function pagina(dados: DadosRegistroAssinaturas, pdfHash: string, logo: boolean, comArea: boolean): string {
  let c = '';
  if (logo) {
    const largura = 92;
    c += `q ${largura.toFixed(2)} 0 0 ${(largura * (LOGO_PIXEL_HEIGHT / LOGO_PIXEL_WIDTH)).toFixed(2)} ${MARGIN_X.toFixed(2)} 781 cm /Logo Do Q\n`;
  } else {
    const nome = dados.marca.nome ? nomeNoEspacoPdf(dados.marca.nome, 13, 384 - MARGIN_X - 12) : null;
    if (nome) c += texto(nome, MARGIN_X, 805, 13, 'F2', COLORS.navy);
  }
  c += texto('CONTRATO COM ASSINATURAS', 384, 808, 7.4, 'F2', COLORS.purple);
  c += texto(`Versão ${dados.numeroVersao}`, 384, 796, 8.8, 'F2', COLORS.navy);
  c += texto('Registro de assinaturas', 384, 784, 7.2, 'F1', COLORS.muted);
  c += line(MARGIN_X, A4_WIDTH - MARGIN_X, 770, COLORS.blue, 1.05);

  let y = 738;
  const paragrafo = (valor: string, opcoes: { fonte?: 'F1' | 'F2' | 'F3'; tamanho?: number; cor?: string; recuo?: number; depois?: number } = {}) => {
    const tamanho = opcoes.tamanho ?? 10;
    const recuo = opcoes.recuo ?? 0;
    const largura = CONTENT_WIDTH - recuo;
    for (const l of opcoes.fonte === 'F3' ? wrap(valor, charsPerLine(largura, tamanho, 0.6)) : quebrarPorLargura(valor, tamanho, largura)) {
      c += texto(l, MARGIN_X + recuo, y, tamanho, opcoes.fonte ?? 'F1', opcoes.cor ?? COLORS.text);
      y -= tamanho + 4;
    }
    y -= opcoes.depois ?? 4;
  };
  const secao = (titulo: string) => {
    y -= 6;
    c += rect(MARGIN_X, y, CONTENT_WIDTH, 24, { fill: COLORS.soft });
    c += `q ${COLORS.blue} rg ${MARGIN_X} ${(y - 24).toFixed(2)} 4 24 re f Q\n`;
    c += texto(titulo, MARGIN_X + 13, y - 15.5, 9.4, 'F2', COLORS.navy);
    y -= 42;
  };

  paragrafo('REGISTRO DAS ASSINATURAS', { fonte: 'F2', tamanho: 18, cor: COLORS.navy, depois: 8 });
  paragrafo(`Esta página foi acrescentada depois da última assinatura. As páginas anteriores são o contrato aceito pelas partes, ${comArea ? 'só com a indicação desta página na área das assinaturas' : 'sem alteração'}.`, { cor: COLORS.muted });

  const ordenadas = [...dados.assinaturas].sort((a, b) => new Date(a.assinadoEm).getTime() - new Date(b.assinadoEm).getTime());
  secao('DATAS DO CONTRATO');
  paragrafo(`Contrato criado em ${diaEHoraBrasilia(dados.criadoEm)}`, { fonte: 'F2' });
  paragrafo(`Assinado por todas as partes em ${diaEHoraBrasilia(ordenadas[ordenadas.length - 1].assinadoEm)}`, { fonte: 'F2' });
  paragrafo(`${ROTULO_FUSO_BRASILIA}.`, { tamanho: 8.6, cor: COLORS.muted });

  secao('ASSINATURAS ELETRÔNICAS');
  for (const a of ordenadas) {
    paragrafo(`${a.parte} (${a.parte === 'CONTRATADA' ? 'buffet' : 'cliente'}): assinado por ${a.nome}`, { fonte: 'F2', depois: 0 });
    paragrafo(`Assinou em ${diaEHoraBrasilia(a.assinadoEm)}`, { recuo: 13, depois: 0 });
    paragrafo(a.metodo, { recuo: 13, tamanho: 9, cor: COLORS.muted, depois: 10 });
  }

  secao('CONFERÊNCIA DO DOCUMENTO ACEITO');
  paragrafo('Código SHA-256 do contrato aceito (arquivo original, sem esta página):', { tamanho: 9, depois: 1 });
  paragrafo(pdfHash, { fonte: 'F3', tamanho: 8.4, cor: COLORS.navy });
  paragrafo('Os comprovantes individuais de cada assinatura continuam disponíveis junto do contrato.', { tamanho: 9, cor: COLORS.muted });

  if (y < 66) throw new Error('Registro das assinaturas não coube em uma página.');
  c += line(MARGIN_X, A4_WIDTH - MARGIN_X, 53, COLORS.line, 0.55);
  c += texto(`${dados.marca.kidmais ? 'Kidmais Manager' : 'iA.Fest'} · ${REGISTRO_ASSINATURAS_CODIGO} · Assinado em ${diaBrasilia(ordenadas[ordenadas.length - 1].assinadoEm)}`, MARGIN_X, 38, 6.8, 'F1', COLORS.muted);
  return c;
}

function fluxo(conteudo: string): Buffer {
  const bytes = latin1(conteudo);
  return Buffer.concat([latin1(`<< /Length ${bytes.length} >>\nstream\n`), bytes, latin1('endstream')]);
}

/** Acrescenta os objetos depois dos bytes originais, com a própria xref ligada à anterior. `objetos` em ordem de id. */
function atualizar(original: Buffer, e: EstruturaPdf, objetos: Array<{ id: number; corpo: Buffer }>): Buffer {
  const partes: Buffer[] = [original];
  const secoes: Array<{ primeiro: number; entradas: string[] }> = [];
  let posicao = original.length;
  for (const { id, corpo } of objetos) {
    const ultima = secoes.at(-1);
    const entrada = `${String(posicao).padStart(10, '0')} 00000 n \n`;
    if (ultima && ultima.primeiro + ultima.entradas.length === id) ultima.entradas.push(entrada);
    else secoes.push({ primeiro: id, entradas: [entrada] });
    const bytes = Buffer.concat([latin1(`${id} 0 obj\n`), corpo, latin1('\nendobj\n')]);
    partes.push(bytes);
    posicao += bytes.length;
  }
  const tamanho = Math.max(e.tamanho, objetos[objetos.length - 1].id + 1);
  partes.push(latin1(
    `xref\n${secoes.map((s) => `${s.primeiro} ${s.entradas.length}\n${s.entradas.join('')}`).join('')}`
    + `trailer\n<< /Size ${tamanho} /Root 1 0 R /Prev ${e.inicioXref} >>\nstartxref\n${posicao}\n%%EOF\n`,
  ));
  return Buffer.concat(partes);
}

/**
 * Contrato aceito + datas das assinaturas: dentro do bloco "Assinaturas" da última página, quando o contrato tem a área
 * reservada e os nomes cabem; senão, numa página a mais (indicada na área, se houver). É uma atualização incremental do PDF: o resultado começa exatamente
 * pelos bytes originais (o arquivo que cada parte aceitou continua inteiro e conferível dentro dele) e só acrescenta
 * objetos no fim. Determinístico: mesmos dados, mesmo arquivo.
 */
export function anexarRegistroAssinaturas(original: Buffer, dados: DadosRegistroAssinaturas): Buffer {
  if (dados.assinaturas.length < 2) throw new Error('O registro das assinaturas exige todas as partes.');
  const e = lerEstrutura(original);
  const { area } = e;
  const naArea = area && preencherArea(dados, area);
  // A última página passa a ler também o objeto `id`, escrito por cima da área reservada.
  const naUltimaPagina = (a: AreaReservada, id: number) => ({ id: a.paginaId, corpo: latin1(`${a.dicionario} /Contents [${a.conteudo} ${id} 0 R] >>`) });
  if (area && naArea) return atualizar(original, e, [naUltimaPagina(area, e.tamanho), { id: e.tamanho, corpo: fluxo(naArea) }]);
  const paginaId = e.tamanho;
  const conteudoId = e.tamanho + 1;
  return atualizar(original, e, [
    { id: 2, corpo: latin1(`<< /Type /Pages /Kids [${e.paginas} ${paginaId} 0 R] /Count ${e.total + 1} >>`) },
    ...(area ? [naUltimaPagina(area, conteudoId + 1)] : []),
    { id: paginaId, corpo: latin1(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_WIDTH} ${A4_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >>${e.logo ? ' /XObject << /Logo 6 0 R >>' : ''} >> /Contents ${conteudoId} 0 R >>`) },
    { id: conteudoId, corpo: fluxo(pagina(dados, hashPdfContratoOficial(original), e.logo, area !== null)) },
    ...(area ? [{ id: conteudoId + 1, corpo: fluxo(texto('Nomes, datas e horários das duas assinaturas na página seguinte.', area.x + AREA_ASSINATURAS.margem, area.topo - AREA_ASSINATURAS.conteudo, 8.8, 'F1', COLORS.text)) }] : []),
  ]);
}
