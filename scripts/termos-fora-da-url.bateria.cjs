/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';
// Bateria da trava, em programas em memória. esperado: 'passa' (controle), 'reprova' (com operação e chave) ou 'orfa' (marca aprovada que sumiu).
// Três blocos: programas sintéticos, as sondas do parecer r4 (termos-fora-da-url.sondas.json) e edições sobre as fontes reais, em memória.
// Sondas sintéticas reprovam com facilidade, porque qualquer texto diferente muda a marca: as edições sobre arquivo real são a prova que importa.
const path = require('node:path'), fs = require('node:fs');
const ROTA = 'app/api/admin/contratos/lista/route.ts', BIB = 'app/api/admin/convites/biblioteca/route.ts', CLI = 'app/api/admin/clientes/route.ts';
const TELA = 'components/admin/ListaContratos.tsx', WIZ = 'components/fechamento/FechamentoWizard.tsx', SAL = 'components/saloes/ConhecaSaloes.tsx';
const PREF = 'components/fechamento/salao-preferido.ts';
const NR = "import type { NextRequest } from 'next/server';\n";
const HELPER = "export function parametrosDaVoltaAosSaloes(a: URLSearchParams): URLSearchParams { const p = new URLSearchParams(); const K = ['data', 'fim', 'origem'] as const; for (const k of K) { const v = a.get(k); if (v) p.set(k, v); } return p; }\n";
const IMP = "import { parametrosDaVoltaAosSaloes } from '@/components/fechamento/salao-preferido';\n";
const caso = (rotulo, alvo, fonte, esperado, op, chave, extras = {}) => ({ rotulo, alvo, arquivos: { [alvo]: fonte, ...extras }, esperado, op, chave });
// Edição sobre arquivo real. de/para por texto exato: se de não existir, o caso falha como EDICAO_NAO_APLICADA.
const real = (rotulo, alvo, esperado, op, chave, editar, outros) => ({ rotulo, alvo, real: true, editar, outros, arquivos: {}, esperado, op, chave });
const trocar = (de, para) => (f) => f.split(de).join(para);

const sondas = JSON.parse(fs.readFileSync(path.join(__dirname, 'termos-fora-da-url.sondas.json'), 'utf8')).map((s) => ({ rotulo: `astra r4: ${s.caso}`, alvo: null, arquivos: s.arquivos, esperado: 'reprova', sonda: true }));

const IF_UNICOS = /  if \(PARAMETROS_UNICOS\.some\(\(p\) => query\.getAll\(p\)\.length > 1\)\) \{[\s\S]*?\n  \}\n/;
const TRANS = 'lib/whatsapp/atendimento/transporte.ts', OAUTH = 'lib/integracoes/oauth/servico.ts', UTM = 'lib/marketing/utm.ts', ROTAP = 'lib/fechamentos/rota-publica.ts';
const CHAMADA_MSG = "const r = await buscar('https://api.gupshup.io/wa/api/v1/msg', {";
const AJUDA = 'components/admin/ajuda/BuscaAjuda.tsx', PAG_AJUDA = 'app/admin/ajuda/page.tsx', PERFIL = 'components/clientes/ClienteProfile.tsx', ADMINW = 'components/admin/FechamentoAdminWizard.tsx', TELASAL = 'components/saloes/saloes-tela.ts';
const ROTAS_RECUSA = ['app/api/admin/convites/biblioteca/route.ts', 'app/api/admin/clientes/route.ts', 'app/api/admin/atendimento/privacidade/route.ts', 'app/api/desenvolvedor/empresas/route.ts', 'app/api/desenvolvedor/interessadas/route.ts'];

module.exports = [
  // Controles positivos sintéticos: chaves operacionais
  caso('controle: tela só com chaves operacionais', TELA, "export const url = () => { const q = new URLSearchParams(); q.set('filtro', 'x'); q.set('cursor', 'y'); return q.toString(); };\n", 'passa'),
  caso('controle: laço sobre união de chaves operacionais', TELA, "const K = ['data', 'fim'] as const;\nexport function f(a: URLSearchParams, p: URLSearchParams) { for (const k of K) { const v = a.get(k); if (v) p.set(k, v); } }\n", 'passa'),

  // Controles sobre as fontes reais: a exceção vale para o código aprovado, sem depender de formatação nem comentário
  real('controle real: envio Gupshup, com BODY de fetch', TRANS, 'passa'),
  real('controle real: envio Gupshup com comentário e quebra de linha', TRANS, 'passa', null, null, trocar(CHAMADA_MSG, "/* comentário */\n  const r =\n      await buscar('https://api.gupshup.io/wa/api/v1/msg', { /* outro */")),
  real('controle real: OTP Gupshup, com BODY de fetch', 'lib/identidade/delivery/gupshup.sender.ts', 'passa'),
  real('controle real: corpo recebido da Gupshup', 'lib/integracoes/gupshup/parser.ts', 'passa'),
  real('controle real: token do fragmento', 'components/acesso/token.ts', 'passa'),
  real('controle real: laço do OAuth', OAUTH, 'passa'),
  real('controle real: chave de campanha, com os chamadores atuais', UTM, 'passa'),
  real('controle real: dívida de adicionais em EdicaoFesta', 'components/admin/EdicaoFesta.tsx', 'passa'),
  real('controle real: dívida de acao em Atividade', 'components/desenvolvedor/Atividade.tsx', 'passa'),
  real('controle real: dívida do código público em apiPublica', ROTAP, 'passa'),

  // P2-R4-02: destino, origem e valor nos locais autorizados, sobre o arquivo real
  real('real: corpo em objeto intermediário vira URL', TRANS, 'reprova', 'ESCRITA', 'destination', trocar(CHAMADA_MSG, "const envelope = { body: new URLSearchParams({ channel: 'whatsapp', source, destination, 'src.name': 'KidmaisManager', message: JSON.stringify(mensagemGupshup(conteudo)) }) }; await buscar('/x?' + envelope.body); " + CHAMADA_MSG)),
  real('real: segundo uso igual do corpo vai para a URL', TRANS, 'reprova', 'ESCRITA', 'destination', trocar(CHAMADA_MSG, "await buscar('https://x.invalid/?' + new URLSearchParams({ channel: 'whatsapp', source, destination, 'src.name': 'KidmaisManager', message: JSON.stringify(mensagemGupshup(conteudo)) })); " + CHAMADA_MSG)),
  real('real: corpo em Object.assign', TRANS, 'reprova', 'ESCRITA', 'destination', trocar(CHAMADA_MSG, "Object.assign(new URL('https://x.invalid'), { body: new URLSearchParams({ channel: 'whatsapp', source, destination, 'src.name': 'KidmaisManager', message: JSON.stringify(mensagemGupshup(conteudo)) }) }); " + CHAMADA_MSG)),
  real('real: corpo em função que não é fetch', TRANS, 'reprova', 'ESCRITA', 'destination', trocar(CHAMADA_MSG, "((u: string, o: { body: unknown }) => [u, o])('x', { body: new URLSearchParams({ channel: 'whatsapp', source, destination, 'src.name': 'KidmaisManager', message: JSON.stringify(mensagemGupshup(conteudo)) }) }); " + CHAMADA_MSG)),
  real('real: corpo recebido trocado por query', 'lib/integracoes/gupshup/parser.ts', 'reprova', 'LEITURA', 'message', trocar('const form = new URLSearchParams(text);', 'const form = new URL(text).searchParams;')),
  real('real: fragmento trocado por query', 'components/acesso/token.ts', 'reprova', 'LEITURA', 't', trocar("const hash = window.location.hash.replace(/^#/, '');", "const hash = window.location.href.split('?')[1] ?? '';")),
  real('real: assunto fixo vira texto da pessoa', 'lib/suporte/canais.ts', 'reprova', 'ESCRITA', 'subject', (f) => f.replace(/\?subject=/, '?subject=\' + nome + \'')),
  real('real: novo literal igual na mesma função', 'components/admin/ArrependimentoLegal.tsx', 'reprova', 'ESCRITA', 'subject', (f) => `${f}\nexport function ArrependimentoExtra(nome: string) { return 'mailto:x@x.invalid?subject=' + nome; }\n`),

  // P2-R4-04: dependências, chamadores e multiplicidade, sobre o arquivo real
  real('real: lista do OAuth muda, statement igual', OAUTH, 'reprova', 'LEITURA', null, trocar('const PARAMETROS_UNICOS = ["response_type", "client_id",', 'const PARAMETROS_UNICOS = ["nome", "response_type", "client_id",')),
  real('real: mesmo if do OAuth copiado', OAUTH, 'reprova', 'LEITURA', null, (f) => f.replace(IF_UNICOS, (m) => m + m)),
  real('real: novo chamador de valores com chave pessoal', UTM, 'reprova', 'LEITURA', null, (f) => `${f}\nexport function navegar(p: URLSearchParams) { return '/x?' + valores(p, 'nome').join(''); }\n`),
  real('real: novo chamador por alias de valores', UTM, 'reprova', 'LEITURA', null, (f) => `${f}\nconst v2 = valores;\nexport function navegar(p: URLSearchParams) { return '/x?' + v2(p, 'nome').join(''); }\n`),
  real('real: CAMPOS_UTM ganha chave pessoal', UTM, 'reprova', 'COPIA', null, trocar('CAMPOS_UTM = ["utm_source"', 'CAMPOS_UTM = ["nome", "utm_source"')),

  // P2-R4-05: empresa e pacote saíram da liberação global
  caso('empresa em função nova', TELA, "export const m = (n: string) => '/x?empresa=' + n;\n", 'reprova', 'ESCRITA', 'empresa'),
  caso('pacote em tela nova', TELA, "export const m = (n: string) => new URLSearchParams({ pacote: n });\n", 'reprova', 'ESCRITA', 'pacote'),
  real('real: apiPublica ganha outra escrita de empresa', ROTAP, 'reprova', 'ESCRITA', 'empresa', (f) => `${f}\nexport const outra = (e: string) => \`/a?empresa=\${e}\`;\n`),
  real('real: pacote em EdicaoFesta passa a texto livre', 'components/admin/EdicaoFesta.tsx', 'reprova', 'ESCRITA', 'pacote', (f) => `${f}\nexport function PreviaNova(nome: string) { return new URLSearchParams({ pacote: nome }); }\n`),

  // P2-R4-03: identidade do helper
  caso('método homônimo do helper', WIZ, "import { obj } from './salao-preferido';\nexport function FechamentoWizard() { const params = new URLSearchParams(window.location.search); return '/x?' + obj.parametrosDaVoltaAosSaloes(params); }\n", 'reprova', 'COPIA', null, { [PREF]: "export const obj = { parametrosDaVoltaAosSaloes(p: URLSearchParams) { return p; } };\n" }),
  caso('helper autorizado sem export', WIZ, "function parametrosDaVoltaAosSaloes(a: URLSearchParams) { return a; }\nexport function linkTrocarSalao() { const params = new URLSearchParams(window.location.search); return String(parametrosDaVoltaAosSaloes(params)); }\n", 'reprova', 'COPIA'),
  caso('helper serializa o parâmetro', PREF, "export function parametrosDaVoltaAosSaloes(p: URLSearchParams) { return p.toString(); }\n", 'reprova', 'COPIA'),
  caso('helper devolve o parâmetro', PREF, "export function parametrosDaVoltaAosSaloes(p: URLSearchParams) { return p; }\n", 'reprova', 'COPIA'),
  caso('helper itera o parâmetro', PREF, "export function parametrosDaVoltaAosSaloes(p: URLSearchParams) { const s = new URLSearchParams(); for (const [k, v] of p) s.set(k, v); return s; }\n", 'reprova', 'COPIA'),

  // P3-R4-01: serialização e iteração em receptor reconhecido
  caso('toString em propriedade', TELA, "export function m(u: { p: URLSearchParams }) { return '/x?' + u.p.toString(); }\n", 'reprova', 'COPIA'),
  caso('toString em retorno de função', TELA, "declare function obter(): URLSearchParams;\nexport function m() { return '/x?' + obter().toString(); }\n", 'reprova', 'COPIA'),
  caso('concatenação implícita de parâmetro', TELA, "export function m(p: URLSearchParams) { return '/x?' + p; }\n", 'reprova', 'COPIA'),
  caso('template com parâmetro', TELA, "export function m(p: URLSearchParams) { return `/x?${p}`; }\n", 'reprova', 'COPIA'),
  caso('for of em propriedade', TELA, "export function m(u: { p: URLSearchParams }) { const a = []; for (const e of u.p) a.push(e); return a; }\n", 'reprova', 'COPIA'),
  caso('Array.from em parâmetro', TELA, "export function m(p: URLSearchParams) { return Array.from(p); }\n", 'reprova', 'COPIA'),
  caso('espalhamento de parâmetro', TELA, "export function m(p: URLSearchParams) { return [...p]; }\n", 'reprova', 'COPIA'),
  caso('estado serializado', TELA, "declare function useState<T>(v: T): [T, (x: T) => void];\nexport function m() { const [p] = useState(new URLSearchParams()); return p.toString(); }\n", 'reprova', 'COPIA'),
  caso('alias do hook sem variável', TELA, "import { useSearchParams as parametros } from 'next/navigation';\nexport function m() { return parametros().toString(); }\n", 'reprova', 'COPIA'),
  caso('hook direto sem variável', TELA, "import { useSearchParams } from 'next/navigation';\nexport function m() { return '/x?' + useSearchParams(); }\n", 'reprova', 'COPIA'),
  caso('hook com alias em variável', TELA, "import { useSearchParams as parametros } from 'next/navigation';\nexport function m() { const s = parametros(); return s.toString(); }\n", 'reprova', 'COPIA'),

  // Recusa legada: mesma localização autorizada
  caso('has trocado por set no GET autorizado', BIB, NR + "export function GET(r: NextRequest) { return r.nextUrl.searchParams.set('busca', 'x'); }\n", 'reprova', 'ESCRITA', 'busca'),
  caso('get no lugar de has no GET autorizado', BIB, NR + "export function GET(r: NextRequest) { return r.nextUrl.searchParams.get('busca'); }\n", 'reprova', 'LEITURA', 'busca'),
  caso('has em outro método do handler', BIB, NR + "export function POST(r: NextRequest) { return r.nextUrl.searchParams.has('busca'); }\n", 'reprova', 'LEITURA', 'busca'),
  caso('navegação inserida no GET autorizado', BIB, NR + "export function GET(r: NextRequest) { r.nextUrl.searchParams.has('busca'); return '/admin/x?busca=y'; }\n", 'reprova', 'ESCRITA', 'busca'),
  caso('contratos não precisa de has', ROTA, NR + "export function GET(r: NextRequest) { return r.nextUrl.searchParams.has('busca'); }\n", 'reprova', 'LEITURA', 'busca'),

  // Contraprovas do parecer r3
  caso('leitura literal em função com chave calculada', SAL, "export function ConhecaSaloes(p: URLSearchParams) { return p.get('nome'); }\n", 'reprova', 'LEITURA', 'nome'),
  caso('objeto pessoal em função com chave calculada', SAL, "export function ConhecaSaloes(nome: string) { return '/x?' + new URLSearchParams({ nome }); }\n", 'reprova', 'ESCRITA', 'nome'),
  caso('outra expressão calculada na mesma função', SAL, "export function ConhecaSaloes(o: Record<string, string>) { return new URLSearchParams(o); }\n", 'reprova', 'ESCRITA'),
  caso('corpo da Gupshup transformado em URL', TRANS, "export function enviarMensagem(telefone: string) { const p = new URLSearchParams({ destination: telefone }); return fetch('/x?' + p.toString()); }\n", 'reprova', 'ESCRITA', 'destination'),
  caso('corpo do OTP transformado em URL', 'lib/identidade/delivery/gupshup.sender.ts', "export function criarGupshupSender(d: string) { const body = new URLSearchParams({ destination: d }); return fetch('/x?' + body.toString(), { method: 'POST' }); }\n", 'reprova', 'ESCRITA', 'destination'),
  caso('função nova copiando query no guardião de saída', 'components/admin/marketing/protecao-saida.ts', "export function outra() { const p = new URLSearchParams(window.location.search); return '/outro?' + p.toString(); }\n", 'reprova', 'COPIA'),
  caso('cópia nova em função já autorizada do guardião', 'components/admin/marketing/protecao-saida.ts', "export function paginaDe(u: URL) { return '/outro' + u.search; }\n", 'reprova', 'COPIA'),
  caso('cópia em função de validação', 'lib/integracoes/mcp/config.ts', "export function urlsMcp(url: URL) { return 'https://x.invalid/' + url.search; }\n", 'reprova', 'COPIA'),
  caso('cópia direta sem variável', TELA, "export function m(u: URL) { return '/x?' + u.searchParams.toString(); }\n", 'reprova', 'COPIA'),
  caso('Object.fromEntries direto em rota nova', 'app/api/x/route.ts', "export function POST(r: { nextUrl: URL }) { return Object.fromEntries(r.nextUrl.searchParams); }\n", 'reprova', 'COPIA'),
  caso('Object.fromEntries diferente no POST de fotos', 'app/api/admin/configuracoes/saloes/[id]/fotos/route.ts', "export function POST(r: { nextUrl: URL }) { return '/x?' + JSON.stringify(Object.fromEntries(r.nextUrl.searchParams)); }\n", 'reprova', 'COPIA'),
  caso('espalhamento direto do receptor', TELA, "export function m(u: URL) { return [...u.searchParams]; }\n", 'reprova', 'COPIA'),
  caso('entries direto do receptor', TELA, "export function m(u: URL) { return u.searchParams.entries(); }\n", 'reprova', 'COPIA'),
  caso('desestruturação do receptor', TELA, "export function m(p: URLSearchParams) { const { set } = p; set.call(p, 'nome', 'x'); }\n", 'reprova', 'ACESSO_INDIRETO'),
  caso('GET explícito com onSubmit', TELA, "export const M = () => <form method=\"get\" onSubmit={() => {}}><input name=\"nome\" /></form>;\n", 'reprova', 'FORM_GET'),
  caso('espalhamento de atributos com onSubmit', TELA, "const a = { method: 'get' };\nexport const M = () => <form {...a} onSubmit={() => {}}><input name=\"nome\" /></form>;\n", 'reprova', 'FORM_GET'),
  caso('acao com valor livre em texto', TELA, "export function m(nome: string) { return '/x?acao=' + encodeURIComponent(nome); }\n", 'reprova', 'ESCRITA', 'acao'),
  caso('acao com valor livre no escopo da exceção', TELA, "export function ListaContratos(nome: string) { return '/x?acao=' + encodeURIComponent(nome); }\n", 'reprova', 'ESCRITA', 'acao'),
  caso('acao no construtor em outra função', TELA, "export function m(nome: string) { return new URLSearchParams({ acao: nome }); }\n", 'reprova', 'ESCRITA', 'acao'),
  caso('adicionais fora da dívida nomeada', TELA, "export function m(a: string) { return new URLSearchParams({ adicionais: a }); }\n", 'reprova', 'ESCRITA', 'adicionais'),
  caso('adicionais em outra função da edição', 'components/admin/EdicaoFesta.tsx', "export function outra(a: string) { return new URLSearchParams({ adicionais: a }); }\n", 'reprova', 'ESCRITA', 'adicionais'),
  caso('helper homônimo local', WIZ, "function parametrosDaVoltaAosSaloes(a: URLSearchParams) { return a; }\nexport function FechamentoWizard() { const params = new URLSearchParams(window.location.search); return parametrosDaVoltaAosSaloes(params).toString(); }\n", 'reprova', 'COPIA'),
  caso('query usada além do helper', WIZ, IMP + "export function FechamentoWizard() { const params = new URLSearchParams(window.location.search); parametrosDaVoltaAosSaloes(params); return params.toString(); }\n", 'reprova', 'COPIA', null, { [PREF]: HELPER }),
  caso('helper copia a query inteira', PREF, "export function parametrosDaVoltaAosSaloes(a: URLSearchParams) { return new URLSearchParams(a); }\n", 'reprova', 'COPIA'),

  // Demais padrões
  caso('set direto', TELA, "export function m(q: URLSearchParams) { q.set('busca', 'x'); }\n", 'reprova', 'ESCRITA', 'busca'),
  caso('objeto no construtor', TELA, "export const m = (nome: string) => new URLSearchParams({ busca: nome });\n", 'reprova', 'ESCRITA', 'busca'),
  caso('espalhamento de objeto com chave conhecida', TELA, "export const m = (nome: string) => new URLSearchParams({ ...{ cpf: nome } });\n", 'reprova', 'ESCRITA', 'cpf'),
  caso('chave calculada', TELA, "export function m(q: URLSearchParams, k: string) { q.set(k, 'x'); }\n", 'reprova', 'ESCRITA'),
  caso('Record no construtor', TELA, "export const m = (o: Record<string, string>) => new URLSearchParams(o);\n", 'reprova', 'ESCRITA'),
  caso('união com chave pessoal', TELA, "const K = ['data', 'email'] as const;\nexport function m(q: URLSearchParams) { for (const k of K) q.set(k, 'x'); }\n", 'reprova', 'ESCRITA', 'email'),
  caso('alias do receptor', TELA, "export function m(q: URLSearchParams) { const r = q; r.append('telefone', 'x'); }\n", 'reprova', 'ESCRITA', 'telefone'),
  caso('Pick do receptor', TELA, "export function m(q: Pick<URLSearchParams, 'set'>) { q.set('nome', 'x'); }\n", 'reprova', 'ESCRITA', 'nome'),
  caso('bind', TELA, "export function m(q: URLSearchParams) { const s = q.set.bind(q); s('nome', 'x'); }\n", 'reprova', 'ACESSO_INDIRETO'),
  caso('acesso por índice', TELA, "export function m(q: URLSearchParams) { q['set']('nome', 'x'); }\n", 'reprova', 'ACESSO_INDIRETO'),
  caso('template', TELA, "export const m = (n: string) => `/api/x?nome=${n}`;\n", 'reprova', 'ESCRITA', 'nome'),
  caso('chave depois de interpolação', TELA, "export const m = (u: string, s: string, n: string) => `${u}${s}nome=${n}`;\n", 'reprova', 'ESCRITA', 'nome'),
  caso('router.push com concatenação', TELA, "export const m = (r: { push(u: string): void }, n: string) => r.push('/admin/x?cliente=' + n);\n", 'reprova', 'ESCRITA', 'cliente'),
  caso('formulário sem método nem onSubmit', TELA, "export const M = () => <form action=\"/admin/x\"><input name=\"nome\" /></form>;\n", 'reprova', 'FORM_GET'),
  caso('cópia direta no template', TELA, "export const m = () => `/x?${new URLSearchParams(window.location.search)}`;\n", 'reprova', 'COPIA'),
  caso('cópia por variável com set', TELA, "export function m() { const p = new URLSearchParams(window.location.search); p.set('aviso', 'a'); return p.toString(); }\n", 'reprova', 'COPIA'),
  caso('location.search concatenado', TELA, "export const m = () => '/x' + window.location.search;\n", 'reprova', 'COPIA'),
  caso('location.href copiado', TELA, "export const m = () => '/x?de=' + window.location.href;\n", 'reprova', 'COPIA'),
  caso('useSearchParams copiado', TELA, "import { useSearchParams } from 'next/navigation';\nexport function m() { const s = useSearchParams(); return s.toString(); }\n", 'reprova', 'COPIA'),
  caso('documento fora da tela de importação', TELA, "export function m(q: URLSearchParams, cpf: string) { q.set('documento', cpf); }\n", 'reprova', 'ESCRITA', 'documento'),


  // Código desta frente, sobre o arquivo real: os locais aprovados passam
  ...ROTAS_RECUSA.map((a) => real('controle real: recusa do GET antigo em ' + a, a, 'passa')),
  real('controle real: página da ajuda só conta as chaves para redirecionar', PAG_AJUDA, 'passa'),
  real('real: página da ajuda passa a ler q', PAG_AJUDA, 'reprova', 'LEITURA', 'q', trocar('if (Object.keys(await searchParams).length > 0) redirect(ROTA_AJUDA);', 'const q = (await searchParams).q; if (q) redirect(ROTA_AJUDA);')),
  real('real: página da ajuda reemite a query no destino', PAG_AJUDA, 'reprova', 'LEITURA', null, trocar('if (Object.keys(await searchParams).length > 0) redirect(ROTA_AJUDA);', 'const sp = await searchParams; if (Object.keys(sp).length > 0) redirect(ROTA_AJUDA + JSON.stringify(sp));')),
  caso('chave literal percent-encoded', TELA, "export const m = (nome: string) => '/x?%71=' + encodeURIComponent(nome);\n", 'reprova', 'ESCRITA', 'q'),
  caso('chave literal percent-encoded em caixa alta depois de &', TELA, "export const m = (nome: string) => '/x?a=1&%6E%6F%6D%65=' + encodeURIComponent(nome);\n", 'reprova', 'ESCRITA', 'nome'),
  caso('chave percent-encoded depois de interpolação', TELA, "export const m = (k: string, nome: string) => `/x?${k}%3D1&%71=${nome}`;\n", 'reprova', 'ESCRITA', 'q'),
  caso('controle: sequência inválida não forma chave', TELA, "export const m = () => '/x?%E0%A4=1';\n", 'passa'),
  caso('controle: chave operacional codificada', TELA, "export const m = () => '/x?%66iltro=proximas';\n", 'passa'),
  real('controle real: aba do cliente só com tab', PERFIL, 'passa'),
  real('controle real: assistente com o construtor fechado', WIZ, 'passa'),
  real('controle real: recusa do envio pelo construtor fechado', PREF, 'passa'),
  real('controle real: ida a /orcamento com o mesmo validador', SAL, 'passa'),
  real('controle real: chamadores de agendaAdmin', ADMINW, 'passa'),

  // Código desta frente, sobre o arquivo real: desfazer a mudança reprova
  real('real: formulário da ajuda volta a GET', AJUDA, 'reprova', 'FORM_GET', null, trocar('<form className={ajuda.busca} role="search" onSubmit', '<form method="get" className={ajuda.busca} role="search" onSubmit')),
  real('real: ajuda passa a ler q para o estado', AJUDA, 'reprova', 'LEITURA', 'q', trocar("const [texto, setTexto] = useState('');", "const [texto, setTexto] = useState(new URL(window.location.href).searchParams.get('q') ?? '');")),
  real('real: aba do cliente volta a copiar a query', PERFIL, 'reprova', 'COPIA', null, trocar('const params = new URLSearchParams();\n    if (nextTab', 'const params = new URLSearchParams(searchParams.toString());\n    if (nextTab')),
  real('real: assistente volta a copiar a query na volta aos salões', WIZ, 'reprova', 'COPIA', null, trocar('const volta = parametrosDaVoltaAosSaloes(params);', 'const volta = new URLSearchParams(params.toString());')),
  real('real: ida a /orcamento volta a copiar a query', SAL, 'reprova', 'COPIA', null, trocar('const p = new URLSearchParams({ origem: "DISPONIBILIDADE" });\n        for', 'const p = new URLSearchParams(atuais.toString());\n        for')),
  real('real: construtor passa a copiar a query', PREF, 'reprova', 'COPIA', null, trocar('const p = new URLSearchParams();\n  for (const k of PARAMETROS_DA_VOLTA)', 'const p = new URLSearchParams(atuais);\n  for (const k of PARAMETROS_DA_VOLTA)')),
  real('real: lista do construtor ganha chave pessoal', PREF, 'reprova', 'ESCRITA', 'nome', undefined, { [TELASAL]: trocar('"origem", "salao", "aviso", "motivo"] as const', '"origem", "salao", "aviso", "motivo", "nome"] as const') }),
  real('real: novo chamador de agendaAdmin com chave pessoal', ADMINW, 'reprova', 'ESCRITA', null, trocar('const dia = (await agendaAdmin({ data, pacote })).dias?.[0];', "const dia = (await agendaAdmin({ data, pacote, nome: 'x' })).dias?.[0];")),
  real('real: has da biblioteca vira leitura do valor', BIB, 'reprova', 'LEITURA', 'busca', trocar(".has('busca')", ".get('busca')")),
  real('real: has de clientes vira leitura do valor', CLI, 'reprova', 'LEITURA', 'q', trocar('.has("q")', '.get("q")')),
  real('real: tela de contratos volta a pôr o termo na URL', TELA, 'reprova', 'ESCRITA', 'busca', (f) => f + "\nexport const voltaDoTermo = (t: string) => '/api/admin/contratos/lista?busca=' + t;\n"),

  // P3-R5-01: construtor pelo tipo do resultado, direto, por alias e pelo global
  caso('construtor direto com objeto', TELA, "export const m = (nome: string) => new URLSearchParams({ nome }).toString();\n", 'reprova', 'ESCRITA', 'nome'),
  caso('construtor por alias com objeto', TELA, "const P = URLSearchParams;\nexport const m = (nome: string) => new P({ nome }).toString();\n", 'reprova', 'ESCRITA', 'nome'),
  caso('construtor global com objeto', TELA, "export const m = (nome: string) => new globalThis.URLSearchParams({ nome }).toString();\n", 'reprova', 'ESCRITA', 'nome'),
  caso('construtor direto com texto', TELA, "export const m = (texto: string) => new URLSearchParams(texto).toString();\n", 'reprova', 'COPIA'),
  caso('construtor por alias com texto', TELA, "const P = URLSearchParams;\nexport const m = (texto: string) => new P(texto).toString();\n", 'reprova', 'COPIA'),
  caso('construtor global com texto', TELA, "export const m = (texto: string) => new globalThis.URLSearchParams(texto).toString();\n", 'reprova', 'COPIA'),
  caso('alias vazio com chave pessoal', TELA, "const P = URLSearchParams;\nexport const m = (n: string) => { const p = new P(); p.set('nome', n); return p.toString(); };\n", 'reprova', 'ESCRITA', 'nome'),
  caso('alias com query da página', TELA, "const P = URLSearchParams;\nexport const m = () => '/x?' + new P(window.location.search);\n", 'reprova', 'COPIA'),
  caso('controle: construtor direto com chave operacional', TELA, "export const m = () => new URLSearchParams({ filtro: 'x' }).toString();\n", 'passa'),
  caso('controle: construtor por alias com chave operacional', TELA, "const P = URLSearchParams;\nexport const m = () => new P({ filtro: 'x' }).toString();\n", 'passa'),
  caso('controle: construtor global com chave operacional', TELA, "export const m = () => new globalThis.URLSearchParams({ filtro: 'x' }).toString();\n", 'passa'),

  // P3-R5-02: retirar uma marca entre várias aparece, em vez de deixar permissão sobrando
  real('real: retirada de uma marca entre várias', OAUTH, 'orfa', null, null, trocar('Object.fromEntries(form.entries())', 'Object.fromEntries([])')),
  real('real: retirada de uma leitura de corpo recebido', 'lib/integracoes/gupshup/parser.ts', 'orfa', null, null, trocar("app: form.get('app'),", 'app: null,')),

  ...sondas,
];
