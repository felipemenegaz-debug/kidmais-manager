/**
 * Emissão da cobrança Pix dinâmica de uma parcela pela conta do buffet (166, L1). Só serviço: nenhuma rota pública.
 *
 * Três passos, com a rede SEMPRE fora da transação:
 *   1. Transação: trava (agenda/empresa → fechamento → pagamento → cobrança), revalida a parcela na posição atual e
 *      grava a cobrança CRIANDO (o id dela é a externalReference). Duas chamadas simultâneas: o índice parcial e a trava do
 *      pagamento deixam uma só; a outra recebe "em andamento" ou reaproveita a cobrança ativa do mesmo saldo.
 *   2. Rede: cliente (só nome e CPF/CNPJ) e POST da cobrança ("Parcela N", sem multa nem juros; vencida = hoje).
 *   3. Transação: ATIVA com o QR (QR já vencido no relógio da conclusão não sai: vai a CANCELANDO); ou pendência e
 *      CONFERIR sem QR (o POST voltou sem poder ser paga como Pix); ou INCERTA (enviado sem resposta conclusiva: NUNCA
 *      repete o POST; a conciliação procura pela referência); ou FALHOU (não enviado ou recusa definitiva 4xx). Cobrança
 *      que saiu de CRIANDO durante o POST só ganha o id (nenhum QR sai).
 * PIX_PARCELA_PROVEDOR_ENABLED desliga só este caminho.
 */
import { flagLigada } from '../../../config/ler';
import { documentoDoSnapshot } from '../../../identidade/documento';
import { lerPosicaoFinanceira } from '../../repositories/alteracao-financeira.repository';
import { travarPagamentoParaPix } from '../../services/pagamento.service';
import { qrSvg } from '../brcode.ts';
import { pagavelComoPix, ProvedorPixError, UUID_PIX, type CobrancaProvedor, type QrCodeProvedor } from '../provedor/contrato.ts';
import { avisar, travarCobranca } from './conciliacao.ts';
import { evidenciaDe } from './decisao.ts';
import { conexaoAtiva, conexaoPorId, provedorDaConexao } from './conexao.ts';
import { cadeiaDaParcela, tituloElegivel } from './elegibilidade.ts';
import { escopoPix, hojeBrasilia, pixProvedorInstalado, qrVencido, type DepsPix } from './banco.ts';

export type ResultadoEmissao =
  | { ok: true; reutilizada: boolean; cobrancaId: string; copiaECola: string; qrSvg: string; valorCentavos: number; vencimento: string; parcela: { numero: number } }
  | { ok: false; motivo: 'EMISSAO_DESLIGADA' | 'PIX_INDISPONIVEL' | 'PIX_NAO_CONECTADO' | 'PARCELA_NAO_ENCONTRADA' | 'PARCELA_SEM_SALDO'
      | 'PIX_EM_ANDAMENTO' | 'PIX_EM_CONFERENCIA' | 'CONTRATANTE_SEM_DOCUMENTO' | 'PROVEDOR_RECUSOU'; cobrancaId?: string };

type LinhaCobranca = { id: string; estado: string; cancelar: boolean; valor_centavos: string; vencimento: string; parcela_vencimento: string; copia_e_cola: string | null; numero_parcela: number; conexao_id: string; expira_em: string | null };
const COLUNAS = `id::text, estado, cancelar, valor_centavos::text, vencimento::text, parcela_vencimento::text, copia_e_cola, numero_parcela, conexao_id::text, to_char(expira_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS expira_em`;

function pronta(c: LinhaCobranca, reutilizada: boolean): ResultadoEmissao {
  return { ok: true, reutilizada, cobrancaId: c.id, copiaECola: c.copia_e_cola!, qrSvg: qrSvg(c.copia_e_cola!), valorCentavos: Number(c.valor_centavos), vencimento: c.vencimento, parcela: { numero: c.numero_parcela } };
}

type Preparada = { tipo: 'pronta'; resultado: ResultadoEmissao } | {
  tipo: 'criar'; cobrancaId: string; conexaoId: string; pagamentoId: string; valorCentavos: number; vencimento: string; numero: number;
  nome: string; documento: string;
};

export async function emitirPixDaParcela(deps: DepsPix, empresaId: string, parcelaId: string): Promise<ResultadoEmissao> {
  if (!flagLigada('PIX_PARCELA_PROVEDOR_ENABLED', deps.env)) return { ok: false, motivo: 'EMISSAO_DESLIGADA' };
  if (!UUID_PIX.test(parcelaId)) return { ok: false, motivo: 'PARCELA_NAO_ENCONTRADA' };
  const hoje = hojeBrasilia(deps.agora());

  const preparada = await deps.transacao<Preparada>(async (tx) => {
    if (!await pixProvedorInstalado(tx)) return { tipo: 'pronta', resultado: { ok: false, motivo: 'PIX_INDISPONIVEL' } };
    const cadeia = await cadeiaDaParcela(tx, empresaId, parcelaId);
    if (!cadeia) return { tipo: 'pronta', resultado: { ok: false, motivo: 'PARCELA_NAO_ENCONTRADA' } };
    await travarPagamentoParaPix(tx, empresaId, cadeia.pagamento_id);
    await escopoPix(tx, empresaId);
    // Conexão travada FOR SHARE até o COMMIT da reserva (ordem: pagamento → conexão → cobrança). Desconectar espera a
    // CRIANDO ser gravada e a marca para cancelar; se desconectou antes, a releitura depois da espera não acha ATIVA.
    const conexao = await conexaoAtiva(tx, empresaId, true);
    if (!conexao) return { tipo: 'pronta', resultado: { ok: false, motivo: 'PIX_NAO_CONECTADO' } };
    const titulo = await tituloElegivel(tx, empresaId, cadeia, hoje);
    if (!titulo) return { tipo: 'pronta', resultado: { ok: false, motivo: 'PARCELA_SEM_SALDO' } };
    if ((await tx.query(`SELECT 1 FROM pix_a_conferir WHERE empresa_id = $1::uuid AND parcela_id = $2::uuid AND estado = 'ABERTO'
         UNION ALL SELECT 1 FROM parcela_cobrancas_pix WHERE empresa_id = $1::uuid AND parcela_id = $2::uuid AND estado = 'CONFERIR' AND encerrada_no_provedor_em IS NULL`,
        [empresaId, parcelaId])).rows.length)
      return { tipo: 'pronta', resultado: { ok: false, motivo: 'PIX_EM_CONFERENCIA' } };
    const aberta = (await tx.query<LinhaCobranca>(
      `SELECT ${COLUNAS} FROM parcela_cobrancas_pix WHERE empresa_id = $1::uuid AND parcela_id = $2::uuid AND estado IN ('CRIANDO', 'INCERTA', 'ATIVA', 'CANCELANDO') FOR UPDATE`,
      [empresaId, parcelaId])).rows[0];
    if (aberta) {
      const mesmoVencimento = aberta.parcela_vencimento === titulo.vencimento;
      if (aberta.estado === 'ATIVA' && !aberta.cancelar && Number(aberta.valor_centavos) === titulo.saldoCentavos && mesmoVencimento && aberta.copia_e_cola && aberta.conexao_id === conexao.id) {
        // QR já vencido (virada do dia) nunca é mostrado de novo: a conciliação o expira e exclui antes de um novo existir.
        if (!qrVencido(aberta, deps.agora())) return { tipo: 'pronta', resultado: pronta(aberta, true) };
        return { tipo: 'pronta', resultado: { ok: false, motivo: 'PIX_EM_ANDAMENTO', cobrancaId: aberta.id } };
      }
      if (aberta.estado === 'ATIVA' && (Number(aberta.valor_centavos) !== titulo.saldoCentavos || !mesmoVencimento))
        // Saldo ou vencimento mudou com o QR aberto: o antigo vai para cancelamento no provedor; um novo só depois de confirmado.
        await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'CANCELANDO', cancelar = true, motivo_cancelamento = coalesce(motivo_cancelamento, $2::text) WHERE id = $1::uuid`,
          [aberta.id, mesmoVencimento ? 'SALDO_ALTERADO' : 'PARCELA_ALTERADA']);
      return { tipo: 'pronta', resultado: { ok: false, motivo: 'PIX_EM_ANDAMENTO', cobrancaId: aberta.id } };
    }
    // Contratante da versão financeiramente reconhecida (sob a trava do pagamento), nunca o cadastro atual do cliente.
    // Troca de contratante com o QR aberto não cancela: o Pix paga a parcela do pagamento, e a baixa revalida saldo e vencimento.
    const contratante = (await lerPosicaoFinanceira(tx, cadeia.contrato_id)).reconhecida.snapshot.contratante;
    const documento = contratante ? documentoDoSnapshot(contratante) : null;
    const nome = contratante?.tipoPessoa === 'PJ' ? contratante.razaoSocial || contratante.nomeFantasia || contratante.nomeCompleto : contratante?.nomeCompleto;
    if (!nome?.trim() || !documento) return { tipo: 'pronta', resultado: { ok: false, motivo: 'CONTRATANTE_SEM_DOCUMENTO' } };
    const vencimento = titulo.vencimento < hoje ? hoje : titulo.vencimento;
    const id = (await tx.query<{ id: string }>(
      `INSERT INTO parcela_cobrancas_pix (empresa_id, conexao_id, pagamento_id, plano_id, parcela_id, numero_parcela, valor_centavos, vencimento, parcela_vencimento)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6, $7, $8::date, $9::date) RETURNING id::text`,
      [empresaId, conexao.id, cadeia.pagamento_id, cadeia.plano_id, cadeia.parcela_id, titulo.parcela, titulo.saldoCentavos, vencimento, titulo.vencimento])).rows[0].id;
    return { tipo: 'criar', cobrancaId: id, conexaoId: conexao.id, pagamentoId: cadeia.pagamento_id, valorCentavos: titulo.saldoCentavos, vencimento, numero: titulo.parcela, nome, documento: documento.valor };
  });
  if (preparada.tipo === 'pronta') return preparada.resultado;

  // Rede fora da transação.
  let criada: CobrancaProvedor | null = null;
  let qr: QrCodeProvedor | null = null;
  let falha: 'FALHOU' | 'INCERTA' | null = null;
  try {
    const conexao = await deps.transacao((tx) => conexaoPorId(tx, empresaId, preparada.conexaoId));
    if (!conexao) throw new ProvedorPixError('NAO_ENVIADO');
    const provedor = provedorDaConexao(conexao, deps);
    let cliente: string;
    try {
      cliente = await provedor.garantirCliente({ nome: preparada.nome, cpfCnpj: preparada.documento });
    } catch {
      // Antes do POST da cobrança: nenhuma cobrança pode existir no provedor.
      throw new ProvedorPixError('NAO_ENVIADO');
    }
    criada = await provedor.criarCobranca({ cliente, valorCentavos: preparada.valorCentavos, vencimento: preparada.vencimento, descricao: `Parcela ${preparada.numero}`, referencia: preparada.cobrancaId });
    // Só a cobrança que a família pode pagar como Pix (forma PIX, não excluída, em aberto) recebe QR.
    if (pagavelComoPix(criada)) {
      try {
        qr = await provedor.qrCode(criada.id);
      } catch {
        qr = null; // a conciliação busca o QR depois; a cobrança já está ligada pelo id
      }
    }
  } catch (e) {
    const code = e instanceof ProvedorPixError ? e.code : 'INCERTO';
    falha = code === 'NAO_ENVIADO' || code === 'RECUSADO' ? 'FALHOU' : 'INCERTA';
    deps.log?.('pix_parcela_emissao_falhou', { cobrancaId: preparada.cobrancaId, classe: code });
  }

  return deps.transacao(async (tx) => {
    await travarPagamentoParaPix(tx, empresaId, preparada.pagamentoId);
    await escopoPix(tx, empresaId);
    const atual = (await tx.query<LinhaCobranca>(`SELECT ${COLUNAS} FROM parcela_cobrancas_pix WHERE id = $1::uuid AND empresa_id = $2::uuid FOR UPDATE`, [preparada.cobrancaId, empresaId])).rows[0];
    if (!atual || (atual.estado !== 'CRIANDO' && atual.estado !== 'INCERTA')) {
      // Saiu de CRIANDO durante o POST (a conciliação agiu): grava o id se ainda não houver; nenhum QR sai.
      if (atual && criada) await tx.query(`UPDATE parcela_cobrancas_pix SET id_externo = $2 WHERE id = $1::uuid AND id_externo IS NULL`, [atual.id, criada.id]);
      return { ok: false, motivo: 'PIX_EM_ANDAMENTO', cobrancaId: preparada.cobrancaId } as ResultadoEmissao;
    }
    if (falha) {
      if (atual.estado === 'CRIANDO') await tx.query(`UPDATE parcela_cobrancas_pix SET estado = $2 WHERE id = $1::uuid`, [atual.id, falha]);
      return { ok: false, motivo: falha === 'FALHOU' ? 'PROVEDOR_RECUSOU' : 'PIX_EM_ANDAMENTO', cobrancaId: atual.id } as ResultadoEmissao;
    }
    if (!pagavelComoPix(criada!)) {
      // Voltou com a nossa referência sem poder ser paga como Pix: grava o id, nenhum QR sai e a Gestão recebe a pendência.
      await tx.query(`UPDATE parcela_cobrancas_pix SET id_externo = $2 WHERE id = $1::uuid`, [atual.id, criada!.id]);
      const c = await travarCobranca(tx, empresaId, preparada.pagamentoId, atual.id);
      await avisar(tx, c, [evidenciaDe(criada!, c.id, undefined)], deps.log);
      deps.log?.('pix_parcela_emissao_divergente', { cobrancaId: atual.id });
      return { ok: false, motivo: 'PIX_EM_CONFERENCIA', cobrancaId: atual.id } as ResultadoEmissao;
    }
    const estado = atual.cancelar ? 'CANCELANDO' : 'ATIVA';
    const linha = (await tx.query<LinhaCobranca>(
      `UPDATE parcela_cobrancas_pix SET estado = $2, id_externo = $3, copia_e_cola = $4, expira_em = $5 WHERE id = $1::uuid RETURNING ${COLUNAS}`,
      [atual.id, estado, criada!.id, qr?.copiaECola ?? null, qr?.expiraEm ?? null])).rows[0];
    if (estado === 'ATIVA' && linha.copia_e_cola && qrVencido(linha, deps.agora())) {
      // Venceu entre a resposta do provedor e a conclusão: não entrega; a conciliação exclui e só então libera a parcela.
      await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'CANCELANDO', cancelar = true, motivo_cancelamento = coalesce(motivo_cancelamento, 'EXPIRADA') WHERE id = $1::uuid`, [atual.id]);
      return { ok: false, motivo: 'PIX_EM_ANDAMENTO', cobrancaId: atual.id } as ResultadoEmissao;
    }
    if (estado === 'ATIVA' && linha.copia_e_cola) return pronta(linha, false);
    return { ok: false, motivo: 'PIX_EM_ANDAMENTO', cobrancaId: atual.id } as ResultadoEmissao;
  });
}
