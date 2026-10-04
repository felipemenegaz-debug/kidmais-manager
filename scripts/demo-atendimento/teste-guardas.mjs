// Teste offline das guardas do simulador (sem banco, sem modelo, sem rede externa).
//   <node22> scripts/demo-atendimento/teste-guardas.mjs
// Roda o simulador real com variações de ambiente. A chave é fictícia e o DATABASE_URL aponta para uma porta sem
// servidor: se uma guarda falhar em recusar, o pior caso é "conexão recusada", nunca banco real nem chamada ao modelo.
import { spawnSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const PORTA_SEM_SERVIDOR = 55491;
const ocupada = await new Promise((ok) => { const s = net.connect(PORTA_SEM_SERVIDOR, '127.0.0.1'); s.on('connect', () => { s.destroy(); ok(true); }); s.on('error', () => ok(false)); });
if (ocupada) { console.error(`Porta ${PORTA_SEM_SERVIDOR} tem servidor; o teste exige uma porta vazia.`); process.exit(1); }

const ESSENCIAIS = ['SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA'];
const base = {
  ...Object.fromEntries(ESSENCIAIS.filter((k) => process.env[k]).map((k) => [k, process.env[k]])),
  PATH: path.dirname(process.execPath),
  DATABASE_URL: `postgresql://kidmais_descartavel@127.0.0.1:${PORTA_SEM_SERVIDOR}/kidmais_pacotes_v1_descartavel`,
  DEMO_CLUSTER_ID: '0123456789abcdef0123456789abcdef',
  KIDMAIS_DEPLOY_ENV: 'staging', WHATSAPP_ATENDIMENTO_RECEPTOR: 'staging',
  WHATSAPP_ATENDIMENTO_RECEIVE_ENABLED: 'true', WHATSAPP_ATENDIMENTO_ENABLED: 'true',
  WHATSAPP_ATENDIMENTO_EMPRESA_ID: '00000000-0000-4000-8000-000000000000',
  WHATSAPP_ATENDIMENTO_CONTATOS_PERMITIDOS: '5561900000001,5561900000002',
  INTELIGENCIA_ENABLED: 'true',
  AI_OPENAI_BASE_URL: 'https://api.openai.com/v1', AI_WORKLOAD_TIERS: '{"FAQ":"ECONOMY"}',
  AI_PROVIDER_PRIMARY: 'OPENAI', AI_PROVIDER_ECONOMY: 'OPENAI', AI_OPENAI_MODEL_ECONOMY: 'gpt-6-luna',
  AI_OPENAI_REASONING_EFFORT_ECONOMY: 'none', AI_FALLBACK_ENABLED: 'false', AI_MODEL_MAX_RETRIES: '0', AI_MODEL_TIMEOUT_MS: '15000',
  AI_PRICING_JSON: '{"moeda":"USD","modelos":{"OPENAI:gpt-6-luna":{"entrada":0.10,"saida":0.50,"cache":0.01}}}',
  AI_BUDGET_JSON: '{"moeda":"USD","porEmpresa":{"tokensDiario":300000,"custoDiario":0.20}}',
  OPENAI_API_KEY: 'chave-ficticia-teste-offline',
  DEMO_SIMULADOR_PORTA: '3941', DEMO_NEXT_PORTA: '3940',
};
const sem = (k) => { const e = { ...base }; delete e[k]; return e; };
const com = (extra) => ({ ...base, ...extra });

const casos = [
  ['ambiente fixado completo passa todas as guardas e só então tenta o banco', base, /ECONNREFUSED/],
  ['endpoint herdado (proxy) é recusado', com({ AI_OPENAI_BASE_URL: 'https://proxy.invalid/v1' }), /AI_OPENAI_BASE_URL diferente/],
  ['FAQ fora de ECONOMY é recusado', com({ AI_WORKLOAD_TIERS: '{"FAQ":"STANDARD"}' }), /AI_WORKLOAD_TIERS diferente/],
  ['AI_WORKLOAD_TIERS ausente é recusado', sem('AI_WORKLOAD_TIERS'), /AI_WORKLOAD_TIERS diferente/],
  ['outro modelo é recusado', com({ AI_OPENAI_MODEL_ECONOMY: 'gpt-6' }), /AI_OPENAI_MODEL_ECONOMY diferente/],
  ['fallback ligado é recusado', com({ AI_FALLBACK_ENABLED: 'true' }), /AI_FALLBACK_ENABLED diferente/],
  ['nova tentativa é recusada', com({ AI_MODEL_MAX_RETRIES: '2' }), /AI_MODEL_MAX_RETRIES diferente/],
  ['modelo de outro tier herdado é recusado', com({ AI_OPENAI_MODEL_STANDARD: 'gpt-6' }), /não fixadas presentes \(AI_OPENAI_MODEL_STANDARD\)/],
  ['chave DeepSeek herdada é recusada', com({ DEEPSEEK_API_KEY: 'x' }), /não fixadas presentes \(DEEPSEEK_API_KEY\)/],
  ['OPENAI_ORG herdada é recusada', com({ OPENAI_ORG_ID: 'x' }), /não fixadas presentes \(OPENAI_ORG_ID\)/],
  ['NODE_OPTIONS é recusado', com({ NODE_OPTIONS: '--no-deprecation' }), /NODE_OPTIONS presente/],
  ['credencial Gupshup é recusada', com({ GUPSHUP_API_KEY: 'x' }), /GUPSHUP_API_KEY presente/],
  ['chave de IA ausente é recusada', sem('OPENAI_API_KEY'), /OPENAI_API_KEY ausente/],
  ['banco real é recusado', com({ DATABASE_URL: 'postgresql://kidmais_descartavel@127.0.0.1:55491/kidmais_manager' }), /DATABASE_URL precisa ser/],
  ['id do cluster registrado ausente é recusado', sem('DEMO_CLUSTER_ID'), /DEMO_CLUSTER_ID ausente ou inválido/],
  ['id do cluster registrado inválido é recusado', com({ DEMO_CLUSTER_ID: 'kidmais-pg-demo-atendimento' }), /DEMO_CLUSTER_ID ausente ou inválido/],
  ['contato não sintético é recusado', com({ WHATSAPP_ATENDIMENTO_CONTATOS_PERMITIDOS: '5561999998888' }), /contatos permitidos/],
];

let falhas = 0;
for (const [nome, env, esperado] of casos) {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', './scripts/demo-atendimento/registrar.mjs', 'scripts/demo-atendimento/simulador.mjs'], { cwd: raiz, env, encoding: 'utf8', timeout: 30000 });
  const saida = `${r.stderr}\n${r.stdout}`;
  const ok = r.status !== 0 && esperado.test(saida) && !/escutando|127\.0\.0\.1:3941/.test(r.stdout);
  if (!ok) falhas++;
  const linha = saida.split('\n').find((l) => /Simulador recusado|ECONNREFUSED/.test(l)) ?? saida.trim().split('\n').slice(-3).join(' | ');
  console.log(`${ok ? '  ok   ' : '  FALHA'} ${nome}\n         → ${linha.trim().slice(0, 160)}`);
}
console.log(falhas ? `${falhas} falha(s).` : `Todas as ${casos.length} verificações passaram.`);
process.exit(falhas ? 1 : 0);
