import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * F4b (21.5): Wall-e e MCP tratam a reserva do contrato só como horário ocupado. Eles leem a disponibilidade (ocupado ou
 * livre), nunca os ocupantes do dia nem a tabela da reserva: assim não há como mostrar a titular nem o prazo da reserva.
 * Este teste prende essa fronteira no código-fonte das duas pastas.
 */
const PASTAS = ['lib/integracoes/mcp', 'lib/whatsapp/atendimento'];
// F4b r8 (Astra P3): as dependências reais do MCP (rota) também ficam presas à fronteira.
const ARQUIVOS = ['app/api/mcp/dependencias.ts'];
const PROIBIDOS = [/agenda\/ocupantes-do-dia/, /contrato_reservas_horario/, /contratos\/reservas\//, /garantidaAte/, /valida_ate/];

function arquivos(pasta: string): string[] {
    return readdirSync(pasta).flatMap((nome) => {
        const caminho = join(pasta, nome);
        if (statSync(caminho).isDirectory()) return arquivos(caminho);
        return /\.tsx?$/.test(nome) && !/\.test(-apoio)?\.ts$/.test(nome) ? [caminho] : [];
    });
}

test('Wall-e e MCP não leem ocupantes do dia nem a reserva do contrato (sem titular nem prazo)', () => {
    const lidos = [...PASTAS.flatMap(arquivos), ...ARQUIVOS];
    assert.ok(lidos.length > 10, 'as pastas existem e têm código');
    for (const arquivo of lidos) {
        const fonte = readFileSync(arquivo, 'utf8');
        for (const proibido of PROIBIDOS) assert.doesNotMatch(fonte, proibido, `${arquivo} não pode usar ${proibido}`);
    }
});

test('MCP descreve a fonte da disponibilidade sem nomes', () => {
    const fonte = readFileSync('lib/integracoes/mcp/ferramentas.ts', 'utf8');
    assert.match(fonte, /Fonte: disponibilidade calculada pelo iA\.Fest \(festas, horários reservados e bloqueios\)/);
});
