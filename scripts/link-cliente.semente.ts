// Semente do roteiro com banco real (link-cliente.navegador-real.cjs). Só no banco de trabalho do cluster descartável, já
// restaurado do modelo 161: um buffet com Gestão e operador de senha sintética e três clientes com festa de contrato assinado:
// um sem link, um com link que não pode mais ser mostrado (outro segredo) e um com link e sem festa aberta. Tudo gravado (COMMIT).
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  ambienteAssinatura, assinarComoCliente, carregar, catalogoNativo, cenario, congelarEAssinarKidmais, cpfValido, dia, executor, id, poolNaTransacao, validarAgora,
} from './integracao-importados-test-support.ts';
import { travarConfiguracaoAgenda } from '../lib/agenda/trava-configuracao.ts';
import { conectarDescartavel } from '../lib/comercial/postgres-descartavel.ts';

const MODELO = {
  titulo: 'Contrato', contratada: { nome: 'Buffet Teste Ltda', documento: '12.345.678/0001-90', endereco: 'Rua Teste, 2', representante: 'Pessoa Teste' },
  preambulo: [], observacoes: [], cidadeAssinatura: 'Cidade Teste',
  clausulas: [{ titulo: 'Objeto', texto: 'Festa em {{festa.data}} das {{festa.inicio}} às {{festa.fim}} ({{festa.pacote}}), {{festa.convidados}} convidados, {{valor.total}}, {{pagamento.condicao}}. {{contratante.tipo_documento}} {{contratante.documento}}.' }],
};

export async function semear(senhaHash: string, pepper: string, segredo: Buffer) {
  const a = await conectarDescartavel({ travar: false });
  const restaurarAmbiente = ambienteAssinatura();
  const restaurarPool = poolNaTransacao(a);
  try {
    await a.query('BEGIN');
    const c = await cenario(a, 0);
    const nativo = await catalogoNativo(a, c);
    await travarConfiguracaoAgenda(executor(a), c.empresa, { modo: 'COMPARTILHADA', linha: 'KEY_SHARE' });
    await a.query('INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, aprovado_por) VALUES ($1::uuid, 1, $2::jsonb, $3, $4::uuid)',
      [c.empresa, JSON.stringify(MODELO), 'a'.repeat(64), c.usuario]);
    const rep = nativo.representante;
    const conta = async (usuario: string, membership: string, nome: string, capacidades: string[]) => {
      for (const capacidade of capacidades) {
        await a.query("INSERT INTO festa_membership_capacidades (empresa_id, membership_id, capacidade, concedido_por, motivo) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 'Roteiro do link do cliente')",
          [c.empresa, membership, capacidade, rep.usuarioId]);
      }
      return (await a.query<{ email: string }>(`UPDATE usuarios_administrativos SET senha_hash = $2, nome = $3, senha_alterada_em = clock_timestamp() - interval '1 hour'
        WHERE id = $1::uuid RETURNING email`, [usuario, senhaHash, nome])).rows[0].email;
    };
    const gestao = await conta(rep.usuarioId, rep.membershipId, 'Gestão Sintética', ['FESTA_CONSULTAR', 'FESTA_CRIAR', 'FESTA_OPERAR', 'FESTA_CORRIGIR', 'FESTA_CONFIGURAR_AREAS']);
    const operador = await conta(c.usuario, c.membership, 'Operador Sintético', ['FESTA_CONSULTAR', 'FESTA_OPERAR']);

    const contratos = carregar<typeof import('../lib/contratos/services/contrato.service.ts')>('lib/contratos/services/contrato.service.ts');
    const adm = carregar<typeof import('../lib/contratos/services/administrativo.service.ts')>('lib/contratos/services/administrativo.service.ts');
    async function festa(nome: string, dias: number) {
      const cpf = cpfValido();
      const clienteId = await id(a, `INSERT INTO clientes (nome_completo, cpf, empresa_id, email, telefone, whatsapp, cep, logradouro, numero, bairro, cidade, uf)
         VALUES ($4, $1, $2::uuid, $3, '11999998888', '11999998888', '01001000', 'Rua Sintética', '1', 'Centro', 'São Paulo', 'SP') RETURNING id`,
        [cpf, c.empresa, `${randomUUID()}@example.invalid`, nome]);
      const aniv = await id(a, "INSERT INTO aniversariantes (cliente_id, nome, data_nascimento) VALUES ($1::uuid, 'Criança Sintética', '2019-05-10') RETURNING id", [clienteId]);
      const fechamentoId = await id(a, `INSERT INTO fechamentos (data_evento, horario_inicio, horario_fim, configuracao_agenda_id, empresa_id, pacote_id, tabela_preco_id, preco_pacote_id,
            categoria_horario, categoria_preco_aplicada, convidados, convidados_faturados, valor_pacote_base, valor_pacote_aplicado, valor_tabela, origem_fechamento, cliente_id, aniversariante_id, status)
          SELECT $1::date, '10:00', '22:00', $2::uuid, $3::uuid, p.id, pp.tabela_preco_id, pp.id, 'PADRAO', 'PADRAO', 30, 30, 100, 100, 100, 'ATENDIMENTO_KIDMAIS', $5::uuid, $6::uuid, 'AGUARDANDO_CONTRATO'
            FROM pacotes p JOIN precos_pacote pp ON pp.pacote_id = p.id WHERE p.id = $4::uuid LIMIT 1 RETURNING fechamentos.id`,
        [dia(dias), nativo.turno, c.empresa, c.pacote, clienteId, aniv]);
      const gerado = await contratos.gerarContrato({ fechamentoId } as never, { usuarioId: c.usuario, origem: 'SISTEMA', executor: executor(a) } as never) as { contrato: { id: string }; versao: { id: string } };
      await congelarEAssinarKidmais(a, adm.operarContrato as unknown as Parameters<typeof congelarEAssinarKidmais>[1], gerado.versao.id, c.empresa, c.token, nativo.tokenRepresentante);
      await assinarComoCliente(gerado.contrato.id, cpf);
      const festaId = (await a.query<{ id: string }>('SELECT id::text AS id FROM festas WHERE contrato_id = $1::uuid', [gerado.contrato.id])).rows[0]?.id;
      assert.ok(festaId, 'a festa nasce na formalização');
      return { clienteId, fechamentoId, festaId };
    }
    const semLink = await festa('Ana Sem Link', 40);
    const antigo = await festa('Bia Link Antigo', 45);
    const fechada = await festa('Caio Sem Festa', 50);

    const ctx = { empresaId: c.empresa, usuarioId: rep.usuarioId };
    const link = carregar<typeof import('../lib/area-familia/link-cliente.ts')>('lib/area-familia/link-cliente.ts');
    const admin = carregar<typeof import('../lib/area-familia/admin.ts')>('lib/area-familia/admin.ts');
    await admin.cadastrarSegundo(executor(a), ctx, semLink.festaId, { nome: 'Davi Segundo', whatsapp: '(21) 98888-7777', documento: '' }, pepper);
    await link.executarAcaoLinkCliente(executor(a), ctx, antigo.clienteId, 'GERAR', randomBytes(32));
    await link.executarAcaoLinkCliente(executor(a), ctx, fechada.clienteId, 'GERAR', segredo);
    // A festa do terceiro cliente vai para o passado (as travas da agenda saem só neste passo): a área dele fecha.
    await validarAgora(a);
    await a.query('ALTER TABLE public.fechamentos DISABLE TRIGGER USER');
    await a.query('UPDATE fechamentos SET data_evento = $2::date WHERE id = $1::uuid', [fechada.fechamentoId, dia(-60)]);
    await a.query('ALTER TABLE public.fechamentos ENABLE TRIGGER USER');
    await a.query('COMMIT');
    return { empresa: c.empresa, gestao, operador, semLink, antigo, fechada };
  } catch (erro) {
    await a.query('ROLLBACK').catch(() => undefined);
    throw erro;
  } finally {
    restaurarPool();
    restaurarAmbiente();
    await a.end();
  }
}

/** Para o oráculo: links do cliente (só o SHA-256) e a trilha do buffet, na ordem. */
export async function lerBanco(empresa: string, clienteId: string) {
  const a = await conectarDescartavel({ travar: false });
  try {
    const links = (await a.query<{ ativo: boolean; hash: string }>(
      'SELECT revogado_em IS NULL AS ativo, token_hash AS hash FROM cliente_links_area WHERE cliente_id = $1::uuid ORDER BY criado_em', [clienteId])).rows;
    const trilha = (await a.query<{ x: string }>(
      `SELECT tipo || ':' || motivo || ':' || CASE WHEN cliente_link_id IS NULL THEN 'festa' ELSE 'cliente' END AS x
         FROM area_familia_link_eventos WHERE empresa_id = $1::uuid ORDER BY criado_em, id`, [empresa])).rows.map((r) => r.x);
    return { links, trilha };
  } finally { await a.end(); }
}
