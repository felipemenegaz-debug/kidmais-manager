const fs = require('fs');
const troca = (p, de, para) => { let t = fs.readFileSync(p, 'utf8'); if (!t.includes(de)) throw new Error(p + ': não achei ' + de.slice(0, 60)); fs.writeFileSync(p, t.replace(de, para)); console.log('ok', p); };
const env = 'entendimentoSoRegras: () => process.env.WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO === "regras", ';
troca('harness-postgres.ts', 'const configuracao = { origemMidia:', 'const configuracao = { ' + env + 'origemMidia:');
troca('migration-060.postgres.test.ts', 'const configuracao = { ambienteAtendimento:', 'const configuracao = { ' + env + 'ambienteAtendimento:');
troca('worker.test.ts', "'./configuracao.ts':{ambienteAtendimento:", "'./configuracao.ts':{entendimentoSoRegras:()=>modoRegras.ativo,ambienteAtendimento:");
troca('worker.test.ts', 'let limpezas=0;', 'const modoRegras={ativo:false}; let limpezas=0;');
