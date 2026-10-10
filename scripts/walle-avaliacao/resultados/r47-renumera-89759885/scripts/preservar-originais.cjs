// Preserva os logs originais BYTE A BYTE (originais/, com .gitattributes "-text") e gera cópias normalizadas só quando
// necessário (normalizados/: UTF-8 sem BOM, LF), registrando por arquivo: codificação, BOM e fim de linha originais e o
// que foi alterado. Uso: node preservar-originais.cjs <pasta-origem> <pasta-destino>
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const [orig, dest] = process.argv.slice(2);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const O = path.join(dest, 'originais'), N = path.join(dest, 'normalizados');
fs.mkdirSync(O, { recursive: true }); fs.mkdirSync(N, { recursive: true });
fs.writeFileSync(path.join(O, '.gitattributes'), '# Originais byte a byte: o Git não converte fim de linha nem trata como texto.\n* -text\n');
const hashes = ['# sha256 e tamanho dos logs ORIGINAIS (bytes como gravados pelos gates), antes de qualquer cópia.',
  `# origem: ${orig}`, '# sha256  bytes  nome-original  ->  nome-em-originais/'];
const transf = ['# Cópias normalizadas (normalizados/): só para arquivos com UTF-16, BOM ou CRLF. Conteúdo textual igual; mudam apenas',
  '# os itens marcados. nome | codificação original | BOM original | fim de linha original | alterações na cópia | sha256 da cópia'];
for (const nome of fs.readdirSync(orig).sort()) {
  const p = path.join(orig, nome); if (!fs.statSync(p).isFile()) continue;
  const b = fs.readFileSync(p);
  const destNome = nome.endsWith('.log') ? nome + '.orig' : nome; // *.log é ignorado no repositório de evidências
  fs.writeFileSync(path.join(O, destNome), b);
  const copia = fs.readFileSync(path.join(O, destNome));
  if (sha(copia) !== sha(b)) throw new Error('cópia difere: ' + nome);
  hashes.push(`${sha(b)}  ${b.length}  ${nome}  ->  ${destNome}`);
  const utf16 = b.length >= 2 && b[0] === 0xff && b[1] === 0xfe;
  const bom8 = b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
  let texto = utf16 ? b.subarray(2).toString('utf16le') : (bom8 ? b.subarray(3) : b).toString('utf8');
  const crlf = texto.includes('\r\n');
  if (!utf16 && !bom8 && !crlf) continue;
  const alteracoes = [];
  if (utf16) alteracoes.push('UTF-16LE→UTF-8');
  if (utf16 || bom8) alteracoes.push('BOM removido');
  if (crlf) { texto = texto.replace(/\r\n/g, '\n'); alteracoes.push('CRLF→LF'); }
  const nNome = nome.endsWith('.log') ? nome.slice(0, -4) + '.txt' : nome;
  const nb = Buffer.from(texto, 'utf8');
  fs.writeFileSync(path.join(N, nNome), nb);
  transf.push(`${nome} -> normalizados/${nNome} | ${utf16 ? 'UTF-16LE' : 'UTF-8'} | ${utf16 || bom8 ? 'sim' : 'não'} | ${crlf ? 'CRLF' : 'LF'} | ${alteracoes.join(', ')} | ${sha(nb)}`);
}
fs.writeFileSync(path.join(dest, 'HASHES-ORIGINAIS.txt'), hashes.join('\n') + '\n');
fs.writeFileSync(path.join(dest, 'TRANSFORMACOES-NORMALIZADOS.txt'), transf.join('\n') + '\n');
console.log(hashes.slice(3).join('\n')); console.log(transf.slice(2).join('\n'));
