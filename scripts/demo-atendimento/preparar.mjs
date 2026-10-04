// Demonstração local do atendimento WhatsApp — PREPARAÇÃO do banco descartável.
//
// Usa as guardas da receita oficial (scripts/regressao-v1-postgres-receita.cjs): host 127.0.0.1, porta autorizada,
// cluster_name kidmais_descartavel, sem o banco real kidmais_manager, sem PG*/DATABASE_URL no processo.
// Constrói o modelo "062" (inventário inteiro, inclui a 060) e restaura em kidmais_pacotes_v1_descartavel.
// Depois semeia SÓ dados sintéticos: uma empresa de demonstração e dois usuários (representante e atendente),
// com senhas aleatórias gravadas em .local-ux/demo-atendimento/credenciais-locais.json (fora do Git, nunca impressas).
//
// Uso (Node 22, com o cluster descartável já iniciado e identidade conferida):
//   KIDMAIS_POSTGRES_DESCARTAVEL=kidmais_pacotes_v1_descartavel KIDMAIS_DESCARTAVEL_PORTA=55498 \
//   KIDMAIS_DESCARTAVEL_AUTORIZACAO=127.0.0.1:55498/kidmais_pacotes_v1_descartavel \
//   node --experimental-strip-types scripts/demo-atendimento/preparar.mjs
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const raiz = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const require = createRequire(import.meta.url);
const receita = require(path.join(raiz, 'scripts/regressao-v1-postgres-receita.cjs'));
const { criarHashSenha } = await import(pathToFileURL(path.join(raiz, 'lib/autenticacao/senha.ts')).href);

const BANCO = 'kidmais_pacotes_v1_descartavel';
const saida = path.join(raiz, '.local-ux', 'demo-atendimento');
const arquivoCredenciais = path.join(saida, 'credenciais-locais.json');
const senha = () => randomBytes(18).toString('base64url');

const { porta, admin } = await receita.conectarAdmin(process.env);
try {
  const inicio = Date.now();
  await receita.construirModelo(admin, porta, '062', () => {});
  await receita.restaurar(admin, BANCO, '062');
  console.log(`Modelo 062 (inventário inteiro, com a 060) restaurado em ${BANCO} em ${Math.round((Date.now() - inicio) / 1000)}s.`);
} finally {
  await admin.end();
}

const db = await receita.conectar(porta, BANCO);
try {
  const tabelas060 = (await db.query(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname LIKE 'whatsapp_atendimento_%' AND c.relkind = 'r'`)).rows[0].n;
  if (tabelas060 !== 5) throw new Error(`esperava as 5 tabelas da 060, achei ${tabelas060}`);
  await db.query('BEGIN');
  const codigo = 'demo' + randomBytes(4).toString('hex');
  const empresa = (await db.query(`INSERT INTO empresas (codigo, nome, status) VALUES ($1, 'Kidmais (demonstração local)', 'PROVISIONAMENTO') RETURNING id`, [codigo])).rows[0].id;
  await db.query(`UPDATE empresas SET status = 'ATIVA' WHERE id = $1::uuid`, [empresa]);
  const usuarios = {};
  for (const [chave, papel, nome] of [['representante', 'REPRESENTANTE_AUTORIZADO', 'Representante (demonstração)'], ['atendente', 'ADMINISTRATIVO', 'Atendente (demonstração)']]) {
    const email = `${chave}.${codigo}@example.test`;
    const valor = senha();
    const usuario = (await db.query(`INSERT INTO usuarios_administrativos (email, nome, senha_hash, papel, ativo) VALUES ($1, $2, $3, $4, true) RETURNING id`, [email, nome, await criarHashSenha(valor), papel])).rows[0].id;
    const vinculo = (await db.query(`INSERT INTO memberships (empresa_id, usuario_id, status, vigente_desde, papel) VALUES ($1::uuid, $2::uuid, 'PENDENTE', clock_timestamp(), $3) RETURNING id`, [empresa, usuario, papel])).rows[0].id;
    await db.query(`UPDATE memberships SET status = 'ATIVA' WHERE id = $1::uuid`, [vinculo]);
    usuarios[chave] = { email, senha: valor, papel, usuario_id: usuario };
  }
  await db.query('COMMIT');
  mkdirSync(saida, { recursive: true });
  if (existsSync(arquivoCredenciais)) console.log('Substituindo credenciais locais anteriores da demonstração.');
  writeFileSync(arquivoCredenciais, JSON.stringify({ aviso: 'Credenciais SINTÉTICAS só do banco descartável local da demonstração. Não reutilizar.', empresa_id: empresa, codigo, usuarios }, null, 2), { mode: 0o600 });
  console.log(`Empresa e usuários sintéticos criados. Credenciais em ${path.relative(raiz, arquivoCredenciais)} (fora do Git).`);
} catch (erro) {
  await db.query('ROLLBACK').catch(() => {});
  throw erro;
} finally {
  await db.end();
}
