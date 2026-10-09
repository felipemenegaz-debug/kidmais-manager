const fs = require('fs');
const troca = (p, de, para) => { let t = fs.readFileSync(p, 'utf8'); if (!t.includes(de)) throw new Error(p + ': não achei ' + de.slice(0, 60)); fs.writeFileSync(p, t.replace(de, para)); };
const F = 'fila-validade.postgres.test.ts';
troca(F, `    const s = await id(\`INSERT INTO sessoes_administrativas (usuario_id, token_hash, csrf_hash, autenticado_em, ultima_atividade_em, expira_em, empresa_ativa_id)
      VALUES ($1::uuid, $2, $3, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '1 hour', $4::uuid) RETURNING id\`, [u, randomBytes(32).toString("hex"), randomBytes(32).toString("hex"), A]);
    const sessao = { usuario_id: u, papel: "REPRESENTANTE_AUTORIZADO", id: s, empresa_ativa_id: A } as never;`,
`    // Modelo "atual" (sem a 063): sessão sem empresa ativa, como nas suítes da 060/078.
    const sessao = { usuario_id: u, papel: "REPRESENTANTE_AUTORIZADO" } as never;`);
troca(F, `import { randomBytes } from "node:crypto";\n`, ``);
const R = 'walle/resumo-turno.postgres.test.ts';
troca(R, `"Turno de B", "08:00", "12:00", 0, B.e`, `"Turno de B", "08:00", "12:00", 1, B.e`);
troca(R, `"Turno exclusivo de B", "09:00", "13:00", 0, B.e`, `"Turno exclusivo de B", "09:00", "13:00", 1, B.e`);
console.log('ok');
