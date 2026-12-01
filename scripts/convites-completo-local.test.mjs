import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { prepararConviteCompleto, gerarLocal, orientacaoFoto, prepararAvatar, adicionarReferenciaEstilo, referenciasEstilo, idadeInfantil } from './convites-geradores-local.mjs';
import { mkdtemp, rm, access, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gerarConviteCompletoOpenAI } from '../lib/convites/imagem.ts';

test('cartoon com foto envia identidade primeiro e estilo depois em uma chamada; outros modos ficam intactos', async () => {
  const foto = await sharp({create:{width:64,height:64,channels:3,background:'#334455'}}).webp().toBuffer();
  // Adulto: preset 3D aprovado com cabeça 50% maior (crianças têm teste próprio).
  const campos = {nome:'Ana',idade:'35 anos',data:'2026-10-10',horario:'17:00',local:'Kidmais',endereco:'Asa Norte',mensagem:''};
  const base = prepararConviteCompleto('Tema astronauta, vermelho e amarelo',campos,'high','cartoon3d');
  // Sem foto, avatar isolado e Conforme pedido ficam intactos; 2D/realista têm teste próprio.
  for (const pedido of [base, {...base,foto,estilo:'pedido'}, {...base,foto,avatarOnly:true}]) {
    assert.equal(await adicionarReferenciaEstilo(pedido),pedido);
  }
  const preparado = await adicionarReferenciaEstilo({...base,foto});
  assert.match(preparado.promptImagem,/imagem 1.*imagem 2/);
  assert.match(preparado.promptImagem,/Não copie/);
  assert.match(preparado.promptImagem,/tamanho relativo dos olhos e das íris/);
  assert.match(preparado.promptImagem,/Não mantenha olhos pequenos/);
  assert.match(preparado.promptImagem,/Ambos os olhos olham para o mesmo ponto distante/);
  assert.match(preparado.promptImagem,/perspectiva e a inclinação da cabeça/);
  assert.match(preparado.promptImagem,/esclera suficiente/);
  assert.match(preparado.promptImagem,/olhos grandes não tornam um adulto uma criança/);
  assert.match(preparado.promptImagem,/50% maior/); assert.match(preparado.promptImagem,/ESTILIZAÇÃO MUITO INTENSA/);
  assert.match(preparado.promptImagem,/Aceite reduzir a semelhança/);
  assert.doesNotMatch(preparado.promptImagem,/25% maior/);
  assert.match(preparado.promptImagem,/Tema astronauta, vermelho e amarelo/);
  assert.equal(preparado.campos,base.campos);
  const pasta = await mkdtemp(path.join(os.tmpdir(),'cartoon-referencias-'));
  let calls = 0;
  try {
    const resultado = await gerarLocal('openai',preparado,pasta,1,{OPENAI_API_KEY:'SINTETICA',CONVITES_LAB_APIS_ENABLED:'true'},async (url,init) => {
      calls++; assert.equal(url,'https://api.openai.com/v1/images/edits');
      const refs = init.body.getAll('image[]'); assert.equal(refs.length,2);
      assert.deepEqual(Buffer.from(await refs[0].arrayBuffer()),foto);
      assert.deepEqual(Buffer.from(await refs[1].arrayBuffer()),preparado.referenciaEstilo);
      assert.equal(init.body.get('background'),'opaque');
      assert.equal(init.body.get('size'),'1024x1536'); assert.equal(init.body.get('quality'),'high');
      for (const nome of ['negative_prompt','cfg','steps','sampler','input_fidelity']) assert.equal(init.body.has(nome),false);
      return Response.json({data:[{b64_json:foto.toString('base64')}],usage:{input_tokens:40,output_tokens:50}});
    });
    assert.equal(calls,1); assert.equal(resultado.plano.referenciaEstiloId,'cartoon3d-aprovado-v2');
    assert.equal(resultado.uso.output_tokens,50);
  } finally { await rm(pasta,{recursive:true,force:true}); }
  let rejeitadas = 0;
  await assert.rejects(gerarConviteCompletoOpenAI('Teste',async () => {rejeitadas++;}, {OPENAI_API_KEY:'SINTETICA',CONVITES_LAB_APIS_ENABLED:'true',CONVITES_IA_ENABLED:'true',CONVITES_IA_TETO_DIARIO_MICROUSD:'300000'},'high',[foto,foto,foto]),/duas referências/);
  assert.equal(rejeitadas,0);
});

test('avatar exige foto e estilo cartoon; chamada isolada registra seu próprio uso', async () => {
  const foto = await sharp({create:{width:64,height:64,channels:3,background:'#334455'}}).webp().toBuffer();
  const campos = {nome:'Felipe',idade:'41 anos',data:'',horario:'',local:'',endereco:'',mensagem:''};
  const preparado = prepararConviteCompleto('Tema cientista',campos,'high','cartoon3d');
  assert.throws(() => prepararAvatar(preparado), /anexe uma foto/);
  assert.throws(() => prepararAvatar({...preparado,foto,estilo:'realista'}), /anexe uma foto/);
  const avatar = prepararAvatar({...preparado,foto});
  assert.equal(avatar.avatarOnly,true);
  assert.match(avatar.promptImagem,/ESTILIZAÇÃO MUITO INTENSA/);
  assert.match(avatar.promptImagem,/50% maior/);
  assert.match(avatar.promptImagem,/Aceite reduzir a semelhança/);
  assert.doesNotMatch(prepararAvatar({...preparado,foto,estilo:'cartoon2d'}).promptImagem,/CARICATURA CARTOON 3D/);
  assert.doesNotMatch(avatar.promptImagem,/Tema cientista|Dados da festa/);
  const pasta = await mkdtemp(path.join(os.tmpdir(),'avatar-local-'));
  let calls = 0;
  try {
    const resultado = await gerarLocal('openai',avatar,pasta,1,{OPENAI_API_KEY:'SINTETICA',CONVITES_LAB_APIS_ENABLED:'true'},async (url,init) => {
      calls++; assert.equal(url,'https://api.openai.com/v1/images/edits');
      assert.equal(init.body.getAll('image[]').length,1);
      assert.equal(init.body.get('prompt'),avatar.promptImagem);
      return Response.json({data:[{b64_json:foto.toString('base64')}],usage:{input_tokens:20,output_tokens:30}});
    });
    assert.equal(calls,1); assert.equal(resultado.uso.output_tokens,30);
  } finally { await rm(pasta,{recursive:true,force:true}); }
});

test('estilo validado e data de apresentação sem alterar campos cadastrados', () => {
  const campos = {nome:'Felipe',idade:'41 anos',data:'2026-10-10',horario:'17:00',local:'Kidmais',endereco:'Asa Norte',mensagem:''};
  const pedido = prepararConviteCompleto('Tema corrida realista', campos, 'high', 'cartoon2d');
  assert.equal(pedido.campos.data, '2026-10-10');
  assert.equal(campos.data, '2026-10-10');
  assert.match(pedido.promptImagem, /"data":"10\/10\/2026"/);
  assert.match(pedido.promptImagem, /DESENHO CARTOON 2D/);
  assert.match(pedido.promptImagem, /prevalece/);
  assert.match(orientacaoFoto('cartoon3d'), /transformação artística tem prioridade/);
  assert.doesNotMatch(orientacaoFoto('realista'), /Reconstrua rosto/);
  assert.throws(() => prepararConviteCompleto('Tema corrida', campos, 'high', 'inventado'), /Estilo inválido/);
  assert.throws(() => orientacaoFoto('inventado'), /Estilo inválido/);
  assert.equal(prepararConviteCompleto('Tema aquarela',campos).estilo,'pedido');
});

test('foto usa edits uma vez e mantém modelo/qualidade; conflito falha antes da API', async () => {
  const imagem = await sharp({create:{width:64,height:64,channels:3,background:'#334455'}}).webp().toBuffer();
  const env = { OPENAI_API_KEY:'SINTETICA', CONVITES_LAB_APIS_ENABLED:'true', CONVITES_IA_ENABLED:'true', CONVITES_IA_TETO_DIARIO_MICROUSD:'300000' };
  let calls = 0;
  await gerarConviteCompletoOpenAI('Avatar cartoon', async (url, init) => {
    calls++; assert.equal(url,'https://api.openai.com/v1/images/edits');
    assert(init.body instanceof FormData); assert.equal(init.body.get('quality'),'xhigh');
    assert.equal(init.body.get('model'),'gpt-image-2.5-sunburst'); assert.equal(init.body.getAll('image[]').length,1);
    assert.equal(init.headers['Content-Type'],undefined);
    return Response.json({data:[{b64_json:imagem.toString('base64')}]});
  },env,'xhigh',[imagem]);
  assert.equal(calls,1);
  assert.throws(() => prepararConviteCompleto('aniversário da Maria 9 anos', {nome:'Mariana',idade:'10 anos',data:'',horario:'',local:'',endereco:'',mensagem:''}), /divergem/);
});

test('qualidades aceitas chegam à API uma vez; valor inválido falha antes da chamada', async () => {
  const env = { OPENAI_API_KEY: 'SINTETICA', CONVITES_LAB_APIS_ENABLED: 'true', CONVITES_IA_ENABLED: 'true', CONVITES_IA_TETO_DIARIO_MICROUSD: '300000' };
  const imagem = await sharp({create:{width:1024,height:1536,channels:3,background:'#113355'}}).webp().toBuffer();
  const recebidas = [];
  const enviar = async (_url, init) => {
    recebidas.push(JSON.parse(init.body).quality);
    return Response.json({data:[{b64_json:imagem.toString('base64')}]});
  };
  for (const qualidade of ['high', 'xhigh', 'max']) {
    assert.equal(prepararConviteCompleto('Convite azul', {nome:'M',idade:'',data:'',horario:'',local:'',endereco:'',mensagem:''}, qualidade).qualidade, qualidade);
    await gerarConviteCompletoOpenAI('Convite azul', enviar, env, qualidade);
  }
  assert.deepEqual(recebidas, ['high','xhigh','max']);
  await assert.rejects(gerarConviteCompletoOpenAI('Convite azul', enviar, env, 'invalid'), /Qualidade inválida/);
  assert.throws(() => prepararConviteCompleto('Convite azul', {}, 'invalid'), /Qualidade inválida/);
  assert.equal(recebidas.length, 3);
});

test('convite completo preserva pedido/dados, usa Sunburst xhigh e uma chamada sem reescrita', async () => {
  const campos = { nome:'Mariana', idade:'10 anos', data:'2026-10-10', horario:'', local:'KidMais', endereco:'', mensagem:'' };
  const pedido = prepararConviteCompleto('Convite Volta para o Futuro azul e dourado', campos);
  assert.match(pedido.promptImagem, /Convite Volta para o Futuro azul e dourado/);
  assert.match(pedido.promptImagem, /Campos vazios devem ser omitidos/);
  assert.equal(pedido.campos.horario, '');
  assert.throws(() => prepararConviteCompleto('tema', campos));
  const pasta = await mkdtemp(path.join(os.tmpdir(), 'convite-completo-'));
  const imagem = await sharp({create:{width:1024,height:1536,channels:3,background:'#113355'}}).webp().toBuffer();
  let chamadas = 0;
  try {
    const r = await gerarLocal('openai',pedido,pasta,1,{OPENAI_API_KEY:'SINTETICA',CONVITES_LAB_APIS_ENABLED:'true'},async (url, init) => {
      chamadas++;
      assert.equal(url,'https://api.openai.com/v1/images/generations');
      const body = JSON.parse(init.body);
      assert.equal(body.model,'gpt-image-2.5-sunburst');
      assert.equal(body.quality,'xhigh'); assert.equal(body.n,1);
      assert.equal(body.prompt,pedido.promptImagem);
      assert.equal(body.size,'1024x1536'); assert.equal(body.output_format,'png'); assert.equal(body.background,'opaque');
      return Response.json({data:[{b64_json:imagem.toString('base64')}]});
    });
    assert.equal(chamadas,1); assert.equal(r.plano.modelo,'gpt-image-2.5-sunburst');
    const meta = await sharp(r.final).metadata();
    assert.equal(meta.width,1024); assert.equal(meta.height,1536); assert.equal(meta.format,'png');
    assert.deepEqual(r.original,r.final);
  } finally { await rm(pasta,{recursive:true,force:true}); }
});

const MARCAS = { cartoon3d: /CARICATURA CARTOON 3D/, cartoon2d: /DESENHO CARTOON 2D/, realista: /FOTOGRAFIA REALISTA/ };
const CAMPOS_ESTILO = { nome:'Ana', idade:'8 anos', data:'2026-10-10', horario:'17:00', local:'Kidmais', endereco:'Asa Norte', mensagem:'Venha brincar' };
const ENV_SINTETICO = { OPENAI_API_KEY:'SINTETICA', CONVITES_LAB_APIS_ENABLED:'true' };
// Mesma sequência do laboratório: estilo/pedido/dados, orientação da foto e referência do servidor.
async function prepararEstilo(estilo, foto, registro) {
  const preparado = prepararConviteCompleto('Tema fazenda, verde e amarelo, com um cavalo', CAMPOS_ESTILO, 'high', estilo);
  if (foto) { preparado.foto = foto; preparado.promptImagem += orientacaoFoto(estilo); }
  return adicionarReferenciaEstilo(preparado, registro, async arquivo => Buffer.from(`ref:${path.basename(arquivo)}`));
}
async function gerarSimulado(preparado, responder) {
  const pasta = await mkdtemp(path.join(os.tmpdir(), 'estilo-local-'));
  const chamadas = [];
  try {
    const resultado = await gerarLocal('openai', preparado, pasta, 1, ENV_SINTETICO, async (url, init) => { chamadas.push({ url, init }); return responder(url, init); });
    return { resultado, chamadas };
  } catch (erro) { return { erro, chamadas }; }
  finally { await rm(pasta, { recursive:true, force:true }); }
}

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets/convites');
const TEMA_CIENCIA = /laborat|jaleco|frasco|béquer|tubo de ensaio|microscópio|ciência|cientista|livros?\b/i;

test('registro de referências: um asset aprovado e distinto por estilo; leitura real envia o arquivo do próprio estilo', async () => {
  assert.deepEqual(Object.keys(referenciasEstilo).sort(), ['cartoon2d','cartoon3d','realista']);
  assert.deepEqual(Object.fromEntries(Object.entries(referenciasEstilo).map(([k, v]) => [k, v.id])), { cartoon3d:'cartoon3d-aprovado-v2', cartoon2d:'cartoon2d-aprovado-v1', realista:'realista-aprovado-v1' });
  const hashes = new Set();
  const foto = await sharp({create:{width:64,height:64,channels:3,background:'#334455'}}).webp().toBuffer();
  for (const [estilo, { arquivo }] of Object.entries(referenciasEstilo)) {
    await access(path.join(ASSETS, arquivo));
    const bytes = await readFile(path.join(ASSETS, arquivo));
    hashes.add(createHash('sha256').update(bytes).digest('hex'));
    const meta = await sharp(bytes).metadata();
    assert.equal(meta.format, 'webp'); assert.equal(meta.width, 667); assert.equal(meta.height, 1000);
    // Leitor padrão (arquivo real), sem simulação.
    const preparado = { ...prepararConviteCompleto('Tema fazenda verde', CAMPOS_ESTILO, 'high', estilo), foto };
    assert.deepEqual((await adicionarReferenciaEstilo(preparado)).referenciaEstilo, bytes);
  }
  assert.equal(hashes.size, 3);
  // Uma referência registrada sob outro estilo ou com caminho é recusada antes de qualquer leitura.
  let lidas = 0;
  const base = prepararConviteCompleto('Tema fazenda verde', CAMPOS_ESTILO, 'high', 'realista');
  await assert.rejects(adicionarReferenciaEstilo({ ...base, foto: Buffer.from('f') }, { realista: referenciasEstilo.cartoon3d }, async () => { lidas++; }), /Referência de estilo inválida/);
  await assert.rejects(adicionarReferenciaEstilo({ ...base, foto: Buffer.from('f') }, { realista: { id: 'realista-x', arquivo: '../realista-x.webp' } }, async () => { lidas++; }), /Referência de estilo inválida/);
  assert.equal(lidas, 0);
});

test('cada estilo recebe somente suas próprias instruções', async () => {
  const foto = await sharp({create:{width:64,height:64,channels:3,background:'#334455'}}).webp().toBuffer();
  for (const estilo of Object.keys(MARCAS)) {
    for (const comFoto of [true, false]) {
      const { promptImagem } = await prepararEstilo(estilo, comFoto ? foto : undefined);
      for (const [outro, marca] of Object.entries(MARCAS)) (outro === estilo ? assert.match : assert.doesNotMatch)(promptImagem, marca, `${estilo}/${outro}`);
      assert.match(promptImagem, /Tema fazenda, verde e amarelo, com um cavalo/);
      assert.match(promptImagem, /"nome":"Ana","idade":"8 anos","data":"10\/10\/2026","horario":"17:00","local":"Kidmais","endereco":"Asa Norte","mensagem":"Venha brincar"/);
      assert.equal(/REFERÊNCIA — Imagem 1/.test(promptImagem), comFoto);
    }
  }
  const d2 = await prepararEstilo('cartoon2d', foto);
  for (const r of [/Contornos limpos/, /íris e pupilas alinhadas/, /massas e mechas simplificadas/, /cel shading/, /animais, objetos e cenário/, /Não use pele fotográfica/, /aparência de filtro/, /renderização 3D/, /faixa etária cadastrada/, /traços principais/]) assert.match(d2.promptImagem, r);
  const real = await prepararEstilo('realista', foto);
  for (const r of [/Proporções humanas naturais/, /Olhos alinhados/, /cinco dedos/, /sem suavização plástica excessiva/, /temperatura de cor/, /Sombras de contato/, /profundidade de campo/, /Roupas, tecidos e pose adequados ao tema/, /recorte, colagem/, /elementos cartoon/, /traços reconhecíveis/, /faixa etária cadastrada/]) assert.match(real.promptImagem, r);
  for (const r of [/Iluminação suave de retrato, com fonte ampla e difusa e preenchimento frontal/, /qualquer tema/, /Tonalidade natural e uniforme, preservando textura e volume/, /sem manchas acinzentadas/, /sombras duras/, /Rosto, mãos e objetos segurados com nitidez compatível/, /desfoque suave apenas nos planos secundários/, /cinco dedos definidos e contato convincente com objetos/, /Iluminação|iluminação/, /sem rejuvenescer, envelhecer, alisar ou deixar a pele plástica/]) assert.match(real.promptImagem, r);
  assert.doesNotMatch(real.promptImagem, /Reconstrua rosto|transformação artística/);
  // Nenhum estilo exige elementos do tema ciência das referências; eles só aparecem na proibição de copiar.
  for (const estilo of Object.keys(MARCAS)) {
    const { promptImagem } = await prepararEstilo(estilo, foto);
    assert.doesNotMatch(promptImagem.replace(/O tema da imagem 2 e seus elementos \([^)]*\) não fazem parte do novo convite, salvo se o pedido abaixo os solicitar\./g, ''), TEMA_CIENCIA, estilo);
  }
  // 3D continua com o texto aprovado da foto.
  assert.match(orientacaoFoto('cartoon3d'), /Evite rosto fotográfico sobre corpo desenhado/);
});

test('estilo sem referência no registro: só a foto, uma chamada, sem imagem 2', async () => {
  const foto = await sharp({create:{width:64,height:64,channels:3,background:'#334455'}}).webp().toBuffer();
  const saida = await sharp({create:{width:1024,height:1536,channels:3,background:'#113355'}}).png().toBuffer();
  const registro = { cartoon3d: referenciasEstilo.cartoon3d, cartoon2d: null, realista: null };
  for (const estilo of ['cartoon2d', 'realista']) {
    const preparado = await prepararEstilo(estilo, foto, registro);
    assert.equal(preparado.referenciaEstilo, undefined);
    assert.doesNotMatch(preparado.promptImagem, /imagem 2|DIREÇÃO DE ARTE/i);
    const { resultado, chamadas, erro } = await gerarSimulado(preparado, async (url, init) => {
      assert.equal(url, 'https://api.openai.com/v1/images/edits');
      const refs = init.body.getAll('image[]'); assert.equal(refs.length, 1);
      assert.deepEqual(Buffer.from(await refs[0].arrayBuffer()), foto);
      assert.equal(init.body.get('model'), 'gpt-image-2.5-sunburst'); assert.equal(init.body.get('size'), '1024x1536');
      assert.equal(init.body.get('quality'), 'high'); assert.equal(init.body.get('output_format'), 'png');
      assert.equal(init.body.get('prompt'), preparado.promptImagem);
      for (const nome of ['negative_prompt','cfg','steps','sampler','input_fidelity','style']) assert.equal(init.body.has(nome), false);
      return Response.json({ data:[{ b64_json: saida.toString('base64') }], usage:{ output_tokens: 7 } });
    });
    assert.ifError(erro);
    assert.equal(chamadas.length, 1); assert.equal(resultado.plano.referenciaEstiloId, undefined); assert.equal(resultado.uso.output_tokens, 7);
    assert.deepEqual(preparado.campos, CAMPOS_ESTILO);
  }
});

test('foto opcional: sem foto cada estilo usa generations, sem imagens anexadas', async () => {
  const saida = await sharp({create:{width:1024,height:1536,channels:3,background:'#113355'}}).png().toBuffer();
  for (const estilo of Object.keys(MARCAS)) {
    const preparado = await prepararEstilo(estilo);
    assert.equal(preparado.referenciaEstilo, undefined);
    const { chamadas, erro } = await gerarSimulado(preparado, async (url, init) => {
      assert.equal(url, 'https://api.openai.com/v1/images/generations');
      const body = JSON.parse(init.body); assert.equal(body.prompt, preparado.promptImagem); assert.equal(body.image, undefined);
      return Response.json({ data:[{ b64_json: saida.toString('base64') }] });
    });
    assert.ifError(erro); assert.equal(chamadas.length, 1);
  }
});

test('2D e realista com foto: foto → referência aprovada do próprio estilo, uma chamada, parâmetros intactos', async () => {
  const foto = await sharp({create:{width:64,height:64,channels:3,background:'#334455'}}).webp().toBuffer();
  const saida = await sharp({create:{width:1024,height:1536,channels:3,background:'#113355'}}).png().toBuffer();
  for (const estilo of ['cartoon2d', 'realista']) {
    const preparado = await prepararEstilo(estilo, foto);
    const esperado = `${estilo}-aprovado-v1`;
    assert.equal(preparado.referenciaEstiloId, esperado);
    assert.deepEqual(preparado.referenciaEstilo, Buffer.from(`ref:${esperado}.webp`));
    assert.match(preparado.promptImagem, /^DIREÇÃO DE ARTE — .*imagem 1.*imagem 2/);
    assert.match(preparado.promptImagem, /Extraia da imagem 2 apenas/);
    assert.match(preparado.promptImagem, /Não copie da imagem 2 identidade, rosto, nome, idade, textos, marcas, cenário, pose, roupas, objetos ou paleta; a identidade vem somente da imagem 1/);
    for (const [outro, marca] of Object.entries(MARCAS)) (outro === estilo ? assert.match : assert.doesNotMatch)(preparado.promptImagem, marca);
    assert.doesNotMatch(preparado.promptImagem, /escritório, cachorro, caneca|materiais de animação|cartoon3d|aprovado-v2/);
    assert.deepEqual(preparado.campos, CAMPOS_ESTILO);
    assert.match(preparado.promptImagem, /"nome":"Ana","idade":"8 anos","data":"10\/10\/2026"/);
    assert.doesNotMatch(preparado.promptImagem, /Felipe|41 anos/);
    const { resultado, chamadas, erro } = await gerarSimulado(preparado, async (url, init) => {
      assert.equal(url, 'https://api.openai.com/v1/images/edits');
      const refs = init.body.getAll('image[]'); assert.equal(refs.length, 2);
      assert.deepEqual(Buffer.from(await refs[0].arrayBuffer()), foto);
      assert.deepEqual(Buffer.from(await refs[1].arrayBuffer()), Buffer.from(`ref:${esperado}.webp`));
      assert.equal(init.body.get('prompt'), preparado.promptImagem);
      assert.equal(init.body.get('model'), 'gpt-image-2.5-sunburst'); assert.equal(init.body.get('size'), '1024x1536');
      assert.equal(init.body.get('quality'), 'high'); assert.equal(init.body.get('output_format'), 'png'); assert.equal(init.body.get('background'), 'opaque');
      for (const nome of ['negative_prompt','cfg','steps','sampler','input_fidelity','style']) assert.equal(init.body.has(nome), false);
      return Response.json({ data:[{ b64_json: saida.toString('base64') }], usage:{ output_tokens: 9 } });
    });
    assert.ifError(erro); assert.equal(chamadas.length, 1);
    assert.equal(resultado.plano.referenciaEstiloId, esperado); assert.equal(resultado.uso.output_tokens, 9);
  }
  // O 3D continua lendo somente o próprio asset aprovado, com a direção aprovada intacta.
  const tres = await prepararEstilo('cartoon3d', foto);
  assert.deepEqual(tres.referenciaEstilo, Buffer.from('ref:cartoon3d-aprovado-v2.webp'));
  assert.match(tres.promptImagem, /escritório, cachorro, caneca/);
  // Avatar isolado e modo Conforme pedido nunca recebem referência.
  const avatar = prepararAvatar({ ...prepararConviteCompleto('Tema fazenda verde', CAMPOS_ESTILO, 'high', 'cartoon2d'), foto });
  assert.equal(await adicionarReferenciaEstilo(avatar), avatar);
  const pedido = await prepararEstilo('pedido', foto);
  assert.equal(pedido.referenciaEstilo, undefined);
});

test('erros do provedor falham uma vez, sem nova tentativa automática', async () => {
  const foto = await sharp({create:{width:64,height:64,channels:3,background:'#334455'}}).webp().toBuffer();
  const respostas = [
    () => new Response('falha', { status: 500 }),
    () => Response.json({ error: { code: 'moderation_blocked', moderation_details: { moderation_stage: 'input', categories: ['other'] } } }, { status: 400 }),
    () => { throw new TypeError('rede'); },
    () => Response.json({ data: [] }),
  ];
  for (const estilo of Object.keys(MARCAS)) for (const responder of respostas) {
    const { erro, chamadas } = await gerarSimulado(await prepararEstilo(estilo, foto), responder);
    assert.ok(erro?.diagnostico, `${estilo}: ${erro}`); assert.equal(chamadas.length, 1);
  }
});

const INFANTIS = ['6', '6 anos', ' 6 Anos ', '1 ano', '12 anos', '6 meses', '1 mês', '1 mes', '18 meses'];
const PADRAO = ['13 anos', '15', '41 anos', '', '0', '0 anos', '10/10/2026', '2026-10-10', '2026', 'Aniversário de 6 anos', '6º aniversário', '6 a 7 anos', '6 ou 7', '6 anos e meio', 'seis anos', '156 meses', '6 semanas'];
const CABECA_PADRAO = /50% maior/;
const CABECA_INFANTIL = /20–30% maior/;
function camposIdade(idade) { return { nome:'Miguel', idade, data:'2026-10-10', horario:'17:00', local:'Kidmais', endereco:'Asa Norte', mensagem:'' }; }
// Convite completo com foto + referência 3D (leitor simulado) e avatar opcional, como no laboratório.
async function promptsCartoon3D(idade) {
  const foto = Buffer.from('foto');
  const base = prepararConviteCompleto('Tema dinossauros, verde e laranja', camposIdade(idade), 'xhigh', 'cartoon3d');
  const comFoto = { ...base, foto, promptImagem: base.promptImagem + orientacaoFoto('cartoon3d') };
  const completo = await adicionarReferenciaEstilo(comFoto, undefined, async a => Buffer.from(path.basename(a)));
  return { semFoto: base.promptImagem, completo: completo.promptImagem, avatar: prepararAvatar(comFoto).promptImagem };
}

test('idade infantil somente pelo campo oficial explícito, abaixo de 13 anos', () => {
  for (const idade of INFANTIS) assert.equal(idadeInfantil(idade), true, JSON.stringify(idade));
  for (const idade of PADRAO) assert.equal(idadeInfantil(idade), false, JSON.stringify(idade));
  for (const idade of [undefined, null, 6]) assert.equal(idadeInfantil(idade), false);
});

test('Cartoon 3D infantil: uma única proporção 20–30% no convite completo e no avatar', async () => {
  for (const idade of INFANTIS) {
    const prompts = await promptsCartoon3D(idade);
    for (const [caso, texto] of Object.entries(prompts)) {
      const rotulo = `${caso}/${JSON.stringify(idade)}`;
      assert.match(texto, CABECA_INFANTIL, rotulo); assert.doesNotMatch(texto, CABECA_PADRAO, rotulo);
      assert.equal(texto.match(/cabeça aproximadamente/g).length, 1, rotulo);
      assert.match(texto, /PROPORÇÃO INFANTIL — Pescoço, ombros, tronco, braços e mãos proporcionais à idade cadastrada/, rotulo);
      assert.match(texto, /sem aparência de bebê nem de boneco de cabeça gigante/, rotulo);
      assert.doesNotMatch(texto, /proporções caricaturadas/, rotulo);
      // Estilo preservado: olhos, sorriso, cabelo esculpido e materiais de animação.
      for (const r of [/olhos muito grandes/, /sorriso amplo/, /mechas esculpidas/, /material de personagem animado/]) assert.match(texto, r, rotulo);
    }
    for (const r of [/ALINHAMENTO DO OLHAR/, /Ambos os olhos olham para o mesmo ponto/, /materiais de animação do cenário/]) assert.match(prompts.completo, r);
    // Referência 3D: acabamento e estilo; proporção infantil prevalece.
    assert.match(prompts.completo, /^DIREÇÃO DE ARTE — .*prevalece sobre a imagem 2\./);
    assert.match(prompts.completo, /"idade":"[^"]*"/);
  }
});

test('Cartoon 3D adolescente, adulto ou idade ambígua mantém o preset atual de 50%', async () => {
  for (const idade of PADRAO) {
    const prompts = await promptsCartoon3D(idade);
    for (const [caso, texto] of Object.entries(prompts)) {
      const rotulo = `${caso}/${JSON.stringify(idade)}`;
      assert.match(texto, CABECA_PADRAO, rotulo); assert.doesNotMatch(texto, CABECA_INFANTIL, rotulo);
      assert.doesNotMatch(texto, /PROPORÇÃO INFANTIL|prevalece sobre a imagem 2/, rotulo);
      assert.match(texto, /Pescoço, ombros e corpo com proporções caricaturadas/, rotulo);
    }
  }
  // Mesma idade aplicada aos dois caminhos: convite completo e avatar coincidem no trecho de proporção.
  const adulto = await promptsCartoon3D('41 anos'), crianca = await promptsCartoon3D('6 anos');
  const trecho = t => t.match(/geometria exagerada: cabeça aproximadamente [^,]*/)[0];
  assert.equal(trecho(adulto.completo), trecho(adulto.avatar));
  assert.equal(trecho(crianca.completo), trecho(crianca.avatar));
  assert.notEqual(trecho(adulto.completo), trecho(crianca.completo));
});

test('idade infantil não altera Desenho 2D, Realista nem Conforme pedido', async () => {
  const foto = Buffer.from('foto');
  for (const estilo of ['cartoon2d', 'realista', 'pedido']) {
    const montar = async idade => {
      const base = prepararConviteCompleto('Tema dinossauros, verde e laranja', camposIdade(idade), 'xhigh', estilo);
      const comFoto = await adicionarReferenciaEstilo({ ...base, foto, promptImagem: base.promptImagem + orientacaoFoto(estilo) }, undefined, async a => Buffer.from(path.basename(a)));
      const avatar = estilo === 'cartoon2d' ? prepararAvatar({ ...base, foto }).promptImagem : '';
      return [base.promptImagem, comFoto.promptImagem, avatar].join('|').replaceAll(JSON.stringify(idade), '"IDADE"');
    };
    const crianca = await montar('6 anos');
    assert.equal(crianca, await montar('41 anos'), estilo);
    assert.doesNotMatch(crianca, /50% maior|20–30% maior|PROPORÇÃO INFANTIL/, estilo);
  }
});

test('convite infantil 3D continua em uma única chamada com foto → referência e parâmetros intactos', async () => {
  const foto = await sharp({create:{width:64,height:64,channels:3,background:'#334455'}}).webp().toBuffer();
  const saida = await sharp({create:{width:1024,height:1536,channels:3,background:'#113355'}}).png().toBuffer();
  const base = prepararConviteCompleto('Tema dinossauros, verde e laranja', camposIdade('6 anos'), 'xhigh', 'cartoon3d');
  const preparado = await adicionarReferenciaEstilo({ ...base, foto, promptImagem: base.promptImagem + orientacaoFoto('cartoon3d') });
  assert.equal(preparado.referenciaEstiloId, 'cartoon3d-aprovado-v2');
  assert.deepEqual(preparado.campos, camposIdade('6 anos'));
  const { resultado, chamadas, erro } = await gerarSimulado(preparado, async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/images/edits');
    const refs = init.body.getAll('image[]'); assert.equal(refs.length, 2);
    assert.deepEqual(Buffer.from(await refs[0].arrayBuffer()), foto);
    assert.deepEqual(Buffer.from(await refs[1].arrayBuffer()), preparado.referenciaEstilo);
    assert.equal(init.body.get('prompt'), preparado.promptImagem);
    assert.equal(init.body.get('model'), 'gpt-image-2.5-sunburst'); assert.equal(init.body.get('quality'), 'xhigh'); assert.equal(init.body.get('size'), '1024x1536');
    return Response.json({ data:[{ b64_json: saida.toString('base64') }] });
  });
  assert.ifError(erro); assert.equal(chamadas.length, 1); assert.equal(resultado.plano.referenciaEstiloId, 'cartoon3d-aprovado-v2');
});
