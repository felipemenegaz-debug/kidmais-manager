const fs = require('fs'); const p = 'resumo-turno.postgres.test.ts'; let t = fs.readFileSync(p, 'utf8');
const troca = (de, para) => { if (!t.includes(de)) throw new Error('não achei ' + de.slice(0, 60)); t = t.replace(de, para); };
troca(` *  T4 código só no modelo global: vale para a empresa; código só de OUTRA empresa: nenhum horário (nunca o da outra).`,
` *  T4 mesma regra do repositório da agenda (a que o Wall-e usa com o cliente): vale só o nível mais específico que
 *     existe; empresa com turnos próprios não herda o modelo global; empresa SEM turnos próprios usa o global; código
 *     só de OUTRA empresa: nenhum horário (nunca o da outra).`);
troca(`    const B = await empresa("Outra empresa sintética (resumo turno)");`, `    const B = await empresa("Outra empresa sintética (resumo turno)");
    const C = await empresa("Empresa sintética sem turnos próprios (resumo turno)");`);
troca(`    // T4 — global vale; exclusivo de outra empresa nunca aparece.
    assert.equal(await horario(A.e, { turno: soGlobal }), "Turno modelo global (14h às 18h)", "T4: modelo global vale para a empresa");`,
`    // T4 — nível mais específico vence (como na consulta de disponibilidade do Wall-e); outra empresa nunca aparece.
    assert.equal(await horario(A.e, { turno: soGlobal }), null, "T4: A tem turnos próprios: o modelo global não vale para A");
    assert.equal(await horario(C.e, { turno: soGlobal }), "Turno modelo global (14h às 18h)", "T4: empresa sem turnos próprios usa o modelo global");
    assert.equal(await horario(C.e, { turno: codigo }), null, "T4: o código de A/B não vale para C");`);
fs.writeFileSync(p, t); console.log('ok');
