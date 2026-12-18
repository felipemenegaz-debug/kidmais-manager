import { comandoDireto, dadoSensivel, pausaPedidaNaRecepcao } from '../core.ts';

// Não exibir nomes internos, IDs ou rótulos livres do buffet no WhatsApp.
// As letras evitam confundir uma opção com a idade, o dia ou a quantidade de convidados.
const ROTULOS = {
  INSTAGRAM: 'Instagram', GOOGLE: 'Google', FACEBOOK: 'Facebook', INDICACAO: 'Indicação',
  CLIENTE_RECORRENTE: 'Já era cliente', PASSAGEM_FRENTE: 'Passei em frente', OUTRO: 'Outro',
} as const;
export type CodigoDeclarado = keyof typeof ROTULOS;
export type MenuOrigem = { opcoes: CodigoDeclarado[]; outro?: true; antecipada?: true };
export type Escolha = { codigo: CodigoDeclarado; detalhe?: string } | 'pular' | 'especificar';
const letra = (i: number) => String.fromCharCode(65 + i);
const normal = (s: string) => s.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[.!]+$/, '').trim();
const codigos = Object.keys(ROTULOS) as CodigoDeclarado[];

export function montarMenu(ativas: string[], habilitadas: string[]): MenuOrigem {
  const permitidas = codigos.filter(c => habilitadas.includes(c));
  // Prioriza as origens com divulgação vigente. Não inventa uma campanha para quem apenas reconheceu o canal.
  const canais = permitidas.filter(c => c !== 'OUTRO' && c !== 'INDICACAO' && ativas.includes(c));
  return { opcoes: [...(canais.length ? canais : permitidas.filter(c => ['INSTAGRAM', 'GOOGLE', 'FACEBOOK'].includes(c))),
    ...permitidas.filter(c => c === 'INDICACAO' || c === 'OUTRO')] };
}

export function textoMenu(menu: MenuOrigem) {
  const itens = menu.opcoes.map((c, i) => letra(i) + ') ' + ROTULOS[c]);
  return ['Como você nos conheceu? (opcional)', ...itens,
    'Se quiser, responda com a letra ou o nome da opção. Você pode seguir com o orçamento mesmo sem responder.'].join('\n');
}

export function lerMenu(valor: unknown): MenuOrigem | null {
  const m = valor as Partial<MenuOrigem> | null;
  return m && Array.isArray(m.opcoes) && m.opcoes.length && m.opcoes.length <= codigos.length
    && new Set(m.opcoes).size === m.opcoes.length && m.opcoes.every(c => codigos.includes(c))
    && (m.antecipada === undefined || m.antecipada === true)
    && (m.outro === undefined || (m.outro === true && m.opcoes.includes('OUTRO')))
    ? { opcoes: m.opcoes, outro: m.outro, ...(m.antecipada ? { antecipada: true as const } : {}) } : null;
}

const aliases: Partial<Record<CodigoDeclarado, string[]>> = {
  INSTAGRAM: ['insta', 'pelo instagram'], GOOGLE: ['pelo google'], FACEBOOK: ['pelo facebook'],
  INDICACAO: ['por indicacao'], PASSAGEM_FRENTE: ['passou em frente'], OUTRO: ['outra', 'outros'],
};

const nomeDaOpcao = (c: CodigoDeclarado, v: string) => v === normal(ROTULOS[c]) || !!aliases[c]?.includes(v);
// Letra no formato do menu: "C)", "(C)", "C -", "C —", "C:", "letra C", seguida ou não de um nome.
const LETRA = /^(?:(?:letra|opcao)\s+)?\(?([a-z])(\)|\s*[:–—-]|\s+|$)\s*(.*)$/;
// "E indicação": letra seguida do nome de alguma opção. Nunca é um detalhe livre de Outro.
const letraComNome = (v: string) => { const m = LETRA.exec(v); return !!m?.[3] && codigos.some(c => nomeDaOpcao(c, m[3])); };

export function interpretarEscolha(menu: MenuOrigem, texto: string): Escolha | null {
  const valor = normal(texto);
  if (!valor || texto.length > 140 || comandoDireto(texto) || pausaPedidaNaRecepcao(texto) || dadoSensivel(texto)) return null;
  if (/^(pular|prefiro nao informar|nao lembro|nao sei)$/.test(valor)) return 'pular';
  // A letra pode vir como no menu: "C)", "(C)", "C -", "letra C", "C) Indicação" ou "C Indicação". Se vier com um nome, ele
  // precisa ser o da mesma opção; letra e nome de opções diferentes são ambíguos e nada é gravado. Só com espaço, sem
  // pontuação, a letra vale apenas se o resto for o nome da opção ("a festa" segue como conversa).
  const marcada = LETRA.exec(valor);
  if (marcada) {
    const [, l, separador, resto] = marcada;
    // Depois do pedido para especificar Outro, "E indicação" é uma letra com nome, não um detalhe livre.
    if (menu.outro) { if (letraComNome(valor)) return null; }
    else {
      const daLetra = menu.opcoes[l.charCodeAt(0) - 97];
      if (daLetra && (!/^\s+$/.test(separador) || nomeDaOpcao(daLetra, resto))) {
        if (resto && !nomeDaOpcao(daLetra, resto)) return null;
        return daLetra === 'OUTRO' ? 'especificar' : { codigo: daLetra };
      }
    }
  }
  const prefixo = /^outr[oa]\s*[:–—-]\s*/i;
  const nome = valor.replace(prefixo, '');
  const codigo = menu.opcoes.find((c, i) => (!menu.outro && valor === letra(i).toLowerCase())
    || nome === normal(ROTULOS[c]) || aliases[c]?.includes(nome));
  if (codigo) return codigo === 'OUTRO' ? (menu.outro ? null : 'especificar') : { codigo };
  if (!menu.opcoes.includes('OUTRO')) return null;
  if (!menu.outro && !prefixo.test(texto.trim())) return null;
  const detalhe = texto.trim().replace(prefixo, '').replace(/[.!]+$/, '').trim().normalize('NFC');
  // Lista positiva. Frases sobre a festa, reclamações ou nomes de pessoas continuam no atendimento.
  // Não copiar texto arbitrário da família para o histórico imutável de atribuições.
  if (!/^[\p{L}][\p{L} ’'-]{1,79}$/u.test(detalhe) || letraComNome(normal(detalhe)) || comandoDireto(detalhe) || pausaPedidaNaRecepcao(detalhe)) return null;
  const palavras = normal(detalhe).split(/ +/);
  if (!palavras.some(p => meios.has(p)) || !palavras.every(p => meios.has(p) || complementos.has(p))) return null;
  return { codigo: 'OUTRO', detalhe };
}

const meios = new Set(('radio jornal revista tv televisao podcast panfleto panfletos folheto cartaz outdoor placa fachada rua escola trabalho ' +
  'vizinho vizinha vizinhos amigo amiga amigos amigas familia parentes indicacao recomendacao evento feira shopping bairro condominio ' +
  'youtube tiktok tik tok pinterest linkedin threads twitter kwai whatsapp whats zap telegram grupo grupos redes sociais internet ' +
  'site sites blog guia pesquisa busca mapas maps waze bing chatgpt chat gpt gemini ia assistente anuncio publicidade propaganda ' +
  'patrocinado post video reels stories influencer influenciador influenciadora criador parceiro parceiros parceria convite email').split(' '));
const complementos = new Set(('o a os as em de da do das dos por pelo pela pelos pelas na no nas nos e um uma com vi ouvi li recebi ' +
  'conheci encontrei achei passei cidade local regional online impresso digital frente outro outra outros outras social maes pais').split(' '));
