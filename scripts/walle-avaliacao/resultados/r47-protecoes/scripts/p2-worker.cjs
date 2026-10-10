// Proteções finais no worker (preserva o fim de linha). Uso: node p2-worker.cjs <worker.ts>
const fs = require('fs');
const p = process.argv[2];
let t = fs.readFileSync(p, 'utf8');
const EOL = t.includes('\r\n') ? '\r\n' : '\n';
const troca = (de0, para0) => {
  const de = de0.split('\n').join(EOL), para = para0.split('\n').join(EOL);
  if (!t.includes(de)) throw new Error('não achei: ' + de0.slice(0, 80));
  t = t.replace(de, para);
};
troca("import { ambienteAtendimento, atendimentoAtivo, contatoPermitido, empresaPiloto, origemMidia } from './configuracao.ts';",
      "import { ambienteAtendimento, atendimentoAtivo, contatoPermitido, empresaPiloto, entendimentoSoRegras, origemMidia } from './configuracao.ts';");
troca("import { MENSAGEM_ENCAMINHAMENTO, comandoDireto, pausaPedidaNaRecepcao, semAutomatico,",
      "import { MENSAGEM_ENCAMINHAMENTO, comandoDireto, passagemSemRespostaAutomatica, pausaPedidaNaRecepcao, semAutomatico,");
troca("import type { Passagem, ResultadoWallE } from './walle/tipos.ts';", "import type { ResultadoWallE } from './walle/tipos.ts';");
troca("export type DependenciasWorker = { interpretar(empresa: string, texto: string, config: ConfiguracaoAtendimento): Promise<Interpretacao>; enviar(contato: string, conteudo: ConteudoSaida): Promise<string>; wallE?: PortaWallE };",
      "/**\n * `interpretar` (fase B, modelo): null quando a composition root está em modo regras. O worker também confere o modo a cada\n * uso (entendimentoSoRegras): em modo regras a fase B nunca chama o modelo, mesmo que uma porta tenha sido passada.\n */\nexport type DependenciasWorker = { interpretar: ((empresa: string, texto: string, config: ConfiguracaoAtendimento) => Promise<Interpretacao>) | null; enviar(contato: string, conteudo: ConteudoSaida): Promise<string>; wallE?: PortaWallE };");
troca("/** Só os campos simples da memória do Wall-e (sem consultar catálogos): o resumo da tela completa o resto. */\nfunction coletadoDaMemoria(contexto: unknown): Passagem['coletado'] {\n  const c = (contexto && typeof contexto === 'object' ? contexto : {}) as Record<string, unknown>;\n  const texto = (v: unknown, max: number) => (typeof v === 'string' && v.length <= max ? v : null);\n  return { data: texto(c.data, 10), turno: null, convidados: Number.isInteger(c.convidados) ? (c.convidados as number) : null, pacote: null, unidade: null, tema: texto(c.tema, 60) };\n}\n", "");
troca("    const motivos: Passagem['motivos'] = pausa ? ['PARAR_A_CONFIRMAR', 'SEM_RESPOSTA_AUTOMATICA'] : ['SEM_RESPOSTA_AUTOMATICA'];\n    const passagem: Passagem = { motivo: motivos[0], motivos, em, coletado: coletadoDaMemoria(conversa.contexto), enviados: [], pendentes: [], ultimaMensagem: '' };\n",
      "    const passagem = passagemSemRespostaAutomatica(conversa.contexto, em, pausa);\n");
troca("      let plano: Interpretacao;\n      try { plano = comandoDireto(atual) ?? await deps.interpretar(empresa, JSON.stringify({ mensagens: historico.map(m => m.texto), mensagemAtual: atual, interesseAnterior: conversa.interesse }), config); }\n      catch { return await encaminharSemModelo(mensagem, 'FALHOU'); }",
      "      // Proteção final: em modo regras (ou sem porta de modelo) a fase B NUNCA chama o modelo, qualquer que seja o orçamento.\n      // Sem comando direto, a conversa vai para a equipe com o texto fixo de encaminhamento (como na falha do modelo).\n      const comando = comandoDireto(atual);\n      if (!comando && (entendimentoSoRegras() || !deps.interpretar)) return await encaminharSemModelo(mensagem, 'PROCESSADA');\n      let plano: Interpretacao;\n      try { plano = comando ?? await deps.interpretar!(empresa, JSON.stringify({ mensagens: historico.map(m => m.texto), mensagemAtual: atual, interesseAnterior: conversa.interesse }), config); }\n      catch { return await encaminharSemModelo(mensagem, 'FALHOU'); }");
fs.writeFileSync(p, t);
console.log('ok', p);
