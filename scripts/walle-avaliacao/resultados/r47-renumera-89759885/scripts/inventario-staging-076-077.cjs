// Integração do staging 5a626ea: o inventário do staging não registra as próprias 20261010_076/077 (o próprio staging
// falha production.test.mjs nesse SHA). Registra as duas no inventário e nos testes, sem mudar mais nada. Preserva o EOL.
const fs = require('fs');
const path = require('path');
const W = process.argv[2];
const editar = (arq, pares) => {
  const p = path.join(W, arq);
  let t = fs.readFileSync(p, 'utf8');
  const EOL = t.includes('\r\n') ? '\r\n' : '\n';
  for (const [de0, para0] of pares) {
    const de = de0.split('\n').join(EOL), para = para0.split('\n').join(EOL);
    const n = t.split(de).length - 1;
    if (n !== 1) throw new Error(`${arq}: ${n} ocorrências de: ${de0.slice(0, 80)}`);
    t = t.replace(de, para);
  }
  fs.writeFileSync(p, t); console.log('ok', arq);
};
const NOVAS = "'20261010_076_cpf_por_empresa.sql', '20261010_077_regras_pagamento_empresa.sql'";
editar('scripts/production/check-migrations.mjs', [
  ["  '20261009_078_wall_e_atendimento.sql',\n];",
   "  '20261009_078_wall_e_atendimento.sql',\n" +
   "  // Staging (10/10): CPF e regras de pagamento por empresa, com precheck/postcheck externos (forma padrão). O inventário\n" +
   "  // do staging em 5a626ea não as registrava; registradas na integração do atendimento.\n" +
   "  '20261010_076_cpf_por_empresa.sql',\n  '20261010_077_regras_pagamento_empresa.sql',\n];"],
  ["'074a', '075', '077a', '077b', '078'];", "'074a', '075', '076', '077', '077a', '077b', '078'];"],
  ["  for (const id of ['074', '074A', '075']) r.pending.push(id + '_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');",
   "  for (const id of ['074', '074A', '075']) r.pending.push(id + '_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');\n" +
   "  for (const id of ['076', '077']) r.pending.push(id + '_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');"],
]);
const pt = path.join(W, 'scripts/production/production.test.mjs');
let t = fs.readFileSync(pt, 'utf8');
const EOL = t.includes('\r\n') ? '\r\n' : '\n';
const conta = (s) => t.split(s).length - 1;
// latest passa a ser a última do staging (ordem de nome)
const latestDe = "assert.equal(r.evidence[0].latest, '20261009_078_wall_e_atendimento.sql')";
if (conta(latestDe) !== 1) throw new Error('latest');
t = t.replace(latestDe, "assert.equal(r.evidence[0].latest, '20261010_077_regras_pagamento_empresa.sql')");
// lista de migrations (> 19)
const listaDe = ["    '20261009_078_wall_e_atendimento.sql',", '  ]);'].join(EOL);
if (conta(listaDe) !== 1) throw new Error('lista: ' + conta(listaDe));
t = t.replace(listaDe, ["    '20261009_078_wall_e_atendimento.sql',", "    '20261010_076_cpf_por_empresa.sql',", "    '20261010_077_regras_pagamento_empresa.sql',", '  ]);'].join(EOL));
// requiresExplicitAuthorization esperado
const reqDe = "'20261009_078_wall_e_atendimento.sql']);";
if (conta(reqDe) !== 1) throw new Error('req: ' + conta(reqDe));
t = t.replace(reqDe, "'20261009_078_wall_e_atendimento.sql', " + NOVAS + "]);");
// pendências
const penDe = "  assert.ok(r.pending.includes('077A_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));";
if (conta(penDe) !== 1) throw new Error('pen');
t = t.replace(penDe, ["  assert.ok(r.pending.includes('076_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));", "  assert.ok(r.pending.includes('077_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION'));", penDe].join(EOL));
// checks esperados das duas do staging (forma padrão)
const chkDe = "    '20261009_075_renovacao_fundador.sql': ['20261009_075_precheck.sql', '20261009_075_postcheck.sql'],";
if (conta(chkDe) !== 1) throw new Error('chk');
t = t.replace(chkDe, [chkDe, "    '20261010_076_cpf_por_empresa.sql': ['20261010_076_precheck.sql', '20261010_076_postcheck.sql'],", "    '20261010_077_regras_pagamento_empresa.sql': ['20261010_077_precheck.sql', '20261010_077_postcheck.sql'],"].join(EOL));
fs.writeFileSync(pt, t); console.log('ok production.test.mjs');
