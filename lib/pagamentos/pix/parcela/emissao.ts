/**
 * Emissão da cobrança Pix dinâmica de uma parcela pela conta do buffet (166, L1). Só serviço: nenhuma rota pública.
 *
 * Três passos, com a rede SEMPRE fora da transação:
 *   1. Transação: trava (agenda/empresa → fechamento → pagamento → cobrança), revalida a parcela na posição atual. Linha
 *      aberta na lista da parcela = nenhum QR. Cobrança ATIVA do mesmo saldo, vencimento e QR válido é reaproveitada; com
 *      saldo ou vencimento diferente ou QR vencido, é aposentada SÓ do nosso lado (nenhum DELETE; aviso sobre ela abre CONFERIR) e uma nova
 *      CRIANDO é reservada na mesma transação (o id dela é a externalReference). Duas chamadas simultâneas: o índice
 *      parcial e a trava do pagamento deixam uma só. r27: a situação comercial e o dia de Brasília são lidos DEPOIS da
 *      última trava (a cobrança aberta FOR UPDATE), antes de reaproveitar ou reservar.
 *   2. Rede: cliente (só nome e CPF/CNPJ) e POST da cobrança ("Parcela N", sem multa nem juros; vencida = hoje). Antes do
 *      cliente e de novo antes do POST, uma transação curta confere situação comercial (r26), conexão ATIVA e reserva
 *      CRIANDO (r20 P2), e (r27) o vencimento reservado ainda não passou; passou = refaz a emissão uma vez (DIA_VIROU).
 *   3. Transação: ATIVA com o QR, entregue só sem linha aberta na parcela, com o QR ainda válido (vencido = EXPIRADA) e com
 *      a empresa ainda podendo emitir (suspensa = fica ATIVA, QR não sai); ou
 *      aposentada com linha CONFERIR (o POST voltou sem poder ser paga como Pix); ou INCERTA (enviado sem resposta
 *      conclusiva: NUNCA repete o POST; a leitura procura pela referência); ou FALHOU (não enviado ou recusa definitiva
 *      4xx). Cobrança que saiu de CRIANDO durante o POST só ganha o id (nenhum QR sai).
 * PIX_PARCELA_PROVEDOR_ENABLED desliga só este caminho.
 */
import type { DbExecutor } from '../../../db/contracts';
import { flagLigada } from '../../../config/ler';
import { travarPagamentoParaPix } from '../../services/pagamento.service';
import { qrSvg } from '../brcode.ts';
import { pagavelComoPix, ProvedorPixError, UUID_PIX, type CobrancaProvedor, type QrCodeProvedor } from '../provedor/contrato.ts';
import { guardarIds, idDeOutraCobranca, registrarLinha, travarCobranca } from './conciliacao.ts';
import { evidenciaDe } from './decisao.ts';
import { conexaoAtiva, conexaoPorId, provedorDaConexao } from './conexao.ts';
import { cadeiaDaParcela, contratanteDoPix, tituloElegivel } from './elegibilidade.ts';
import { escopoPix, hojeBrasilia, pixProvedorInstalado, qrVencido, type DepsPix } from './banco.ts';
import { empresaPodeEmitir } from './autorizacao.ts';

export type ResultadoEmissao =
  | { ok: true; reutilizada: boolean; cobrancaId: string; copiaECola: string; qrSvg: string; valorCentavos: number; vencimento: string; parcela: { numero: number } }
  | { ok: false; motivo: 'EMISSAO_DESLIGADA' | 'EMISSAO_SUSPENSA' | 'PIX_INDISPONIVEL' | 'PIX_NAO_CONECTADO' | 'PARCELA_NAO_ENCONTRADA' | 'PARCELA_SEM_SALDO'
      | 'PIX_EM_ANDAMENTO' | 'PIX_EM_CONFERENCIA' | 'CONTRATANTE_SEM_DOCUMENTO' | 'PROVEDOR_RECUSOU' | 'ACESSO_ENCERRADO'; cobrancaId?: string };

type LinhaCobranca = { id: string; estado: string; valor_centavos: string; vencimento: string; parcela_vencimento: string; copia_e_cola: string | null; numero_parcela: number; conexao_id: string; expira_em: string | null };
const COLUNAS = `id::text, estado, valor_centavos::text, vencimento::text, parcela_vencimento::text, copia_e_cola, numero_parcela, conexao_id::text, to_char(expira_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS expira_em`;

/** Linha aberta na lista da parcela (PRONTO ou CONFERIR): nenhum QR, nem o dinâmico nem o da chave. */
async function linhaAberta(tx: DbExecutor, empresaId: string, parcelaId: string) {
  return (await tx.query(`SELECT 1 FROM pix_a_conferir WHERE empresa_id = $1::uuid AND parcela_id = $2::uuid AND estado = 'ABERTO' LIMIT 1`, [empresaId, parcelaId])).rows.length > 0;
}

function pronta(c: LinhaCobranca, reutilizada: boolean): ResultadoEmissao {
  return { ok: true, reutilizada, cobrancaId: c.id, copiaECola: c.copia_e_cola!, qrSvg: qrSvg(c.copia_e_cola!), valorCentavos: Number(c.valor_centavos), vencimento: c.vencimento, parcela: { numero: c.numero_parcela } };
}

type Preparada = { tipo: 'pronta'; resultado: ResultadoEmissao } | {
  tipo: 'criar'; cobrancaId: string; conexaoId: string; pagamentoId: string; valorCentavos: number; vencimento: string; numero: number;
  nome: string; documento: string;
};

/**
 * C2: quem pediu ainda pode ver esta parcela? Relido DEPOIS das travas da reserva, antes de cada envio e antes de entregar
 * o QR: a sessão da família pode ser encerrada (ou a pessoa, removida) enquanto a emissão espera. Só leitura, sem travas.
 */
export type AcessoVigente = (tx: DbExecutor) => Promise<boolean>;
const SEMPRE: AcessoVigente = async () => true;

/**
 * r27 P2 (virada do dia): o vencimento da reserva sai do dia de Brasília calculado SOB as travas (relógio de deps), e as
 * conferências da rede recusam (DIA_VIROU) se ele já passou antes do POST /payments: a reserva não enviada vira FALHOU
 * (libera a parcela) e a emissão é refeita UMA vez, do zero, com o dia vigente (nova reserva, mesmas checagens). Nenhum
 * vencimento passado chega ao provedor. Se o dia virar de novo na segunda tentativa (só com um relógio defeituoso), a
 * recusa é limpa: PIX_INDISPONIVEL com a reserva FALHOU, e a próxima emissão começa na hora.
 */
export async function emitirPixDaParcela(deps: DepsPix, empresaId: string, parcelaId: string, acesso: AcessoVigente = SEMPRE): Promise<ResultadoEmissao> {
  if (!flagLigada('PIX_PARCELA_PROVEDOR_ENABLED', deps.env)) return { ok: false, motivo: 'EMISSAO_DESLIGADA' };
  if (!UUID_PIX.test(parcelaId)) return { ok: false, motivo: 'PARCELA_NAO_ENCONTRADA' };
  const primeira = await emitirUmaVez(deps, empresaId, parcelaId, acesso);
  if (primeira !== DIA_VIROU) return primeira;
  deps.log?.('pix_parcela_emissao_dia_virou', { refeita: true });
  const segunda = await emitirUmaVez(deps, empresaId, parcelaId, acesso);
  return segunda === DIA_VIROU ? { ok: false, motivo: 'PIX_INDISPONIVEL' } : segunda;
}

const DIA_VIROU = Symbol('DIA_VIROU');

async function emitirUmaVez(deps: DepsPix, empresaId: string, parcelaId: string, acesso: AcessoVigente): Promise<ResultadoEmissao | typeof DIA_VIROU> {
  const preparada = await deps.transacao<Preparada>(async (tx) => {
    if (!await pixProvedorInstalado(tx)) return { tipo: 'pronta', resultado: { ok: false, motivo: 'PIX_INDISPONIVEL' } };
    const cadeia = await cadeiaDaParcela(tx, empresaId, parcelaId);
    if (!cadeia) return { tipo: 'pronta', resultado: { ok: false, motivo: 'PARCELA_NAO_ENCONTRADA' } };
    // r25 G1: cobrança nova em nome do buffet só com a assinatura em acesso COMPLETO (autorizacao.ts); nada reservado.
    // Checagem cedo (falha rápida); a que vale é a de depois das travas, abaixo.
    if (!await empresaPodeEmitir(tx, empresaId)) return { tipo: 'pronta', resultado: { ok: false, motivo: 'EMISSAO_SUSPENSA' } };
    await travarPagamentoParaPix(tx, empresaId, cadeia.pagamento_id);
    await escopoPix(tx, empresaId);
    // Conexão travada FOR SHARE até o COMMIT da reserva (ordem: pagamento → conexão → cobrança). Desconectar espera a
    // CRIANDO ser gravada e a aposenta; se desconectou antes, a releitura depois da espera não acha ATIVA.
    const conexao = await conexaoAtiva(tx, empresaId, true);
    if (!conexao) return { tipo: 'pronta', resultado: { ok: false, motivo: 'PIX_NAO_CONECTADO' } };
    // A última trava da reserva: a cobrança aberta da parcela (FOR UPDATE). Tudo o que depende do relógio vem depois dela.
    const aberta = (await tx.query<LinhaCobranca>(
      `SELECT ${COLUNAS} FROM parcela_cobrancas_pix WHERE empresa_id = $1::uuid AND parcela_id = $2::uuid AND estado IN ('CRIANDO', 'INCERTA', 'ATIVA') FOR UPDATE`,
      [empresaId, parcelaId])).rows[0];
    // r27 P2: a ÚLTIMA checagem comercial, DEPOIS de todas as travas e antes de reaproveitar (devolver o QR) ou reservar:
    // o teste pode vencer durante a espera. Suspensa: nada gravado, a cobrança ATIVA fica como está (D-CF-1).
    if (!await empresaPodeEmitir(tx, empresaId)) return { tipo: 'pronta', resultado: { ok: false, motivo: 'EMISSAO_SUSPENSA' } };
    if (!await acesso(tx)) return { tipo: 'pronta', resultado: { ok: false, motivo: 'ACESSO_ENCERRADO' } };
    // r27 P2: o dia de Brasília lido sob as travas (relógio de deps), não antes da espera.
    const hoje = hojeBrasilia(deps.agora());
    const titulo = await tituloElegivel(tx, empresaId, cadeia, hoje);
    if (!titulo) return { tipo: 'pronta', resultado: { ok: false, motivo: 'PARCELA_SEM_SALDO' } };
    if (await linhaAberta(tx, empresaId, parcelaId)) return { tipo: 'pronta', resultado: { ok: false, motivo: 'PIX_EM_CONFERENCIA' } };
    if (aberta) {
      if (aberta.estado !== 'ATIVA') return { tipo: 'pronta', resultado: { ok: false, motivo: 'PIX_EM_ANDAMENTO', cobrancaId: aberta.id } };
      const mesmoVencimento = aberta.parcela_vencimento === titulo.vencimento;
      const mesmoSaldo = Number(aberta.valor_centavos) === titulo.saldoCentavos;
      const vencido = Boolean(aberta.copia_e_cola) && qrVencido(aberta, deps.agora());
      if (mesmoSaldo && mesmoVencimento && aberta.conexao_id === conexao.id && !vencido) {
        if (aberta.copia_e_cola) return { tipo: 'pronta', resultado: pronta(aberta, true) };
        // Sem QR ainda: a leitura busca o QR da cobrança ligada.
        return { tipo: 'pronta', resultado: { ok: false, motivo: 'PIX_EM_ANDAMENTO', cobrancaId: aberta.id } };
      }
      // Não vale mais (QR vencido, saldo ou vencimento alterado): aposenta só do nosso lado (aviso de crédito nela abre
      // CONFERIR) e reserva a nova abaixo, na mesma transação.
      await tx.query(`UPDATE parcela_cobrancas_pix SET estado = $2, motivo_cancelamento = coalesce(motivo_cancelamento, $3::text) WHERE id = $1::uuid`,
        [aberta.id, vencido && mesmoSaldo && mesmoVencimento ? 'EXPIRADA' : 'CANCELADA',
          vencido && mesmoSaldo && mesmoVencimento ? 'EXPIRADA' : !mesmoVencimento ? 'PARCELA_ALTERADA' : !mesmoSaldo ? 'SALDO_ALTERADO' : 'CONEXAO_ALTERADA']);
    }
    // Contratante da versão financeiramente reconhecida (sob a trava do pagamento), nunca o cadastro atual do cliente.
    // Troca de contratante com o QR aberto não cancela: o Pix paga a parcela do pagamento, e a baixa revalida saldo e vencimento.
    const { nome, documento } = await contratanteDoPix(tx, cadeia.contrato_id);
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
  // Cobrança devolvida em nome de outro cliente (`customer` diferente do enviado): nenhum QR sai e a equipe confere.
  let deOutroCliente = false;
  let falha: 'FALHOU' | 'INCERTA' | null = null;
  // r20 P2: a reserva deixou de valer antes de qualquer envio (desconexão ou a reserva saiu de CRIANDO): nada saiu ao provedor.
  // r26 P2: ou a situação comercial deixou de permitir emitir (EMISSAO_SUSPENSA) antes do POST /payments.
  // r27 P2: ou o dia de Brasília virou e o vencimento reservado já passou (DIA_VIROU, interno: a emissão é refeita).
  let parada: 'PIX_NAO_CONECTADO' | 'PIX_EM_ANDAMENTO' | 'EMISSAO_SUSPENSA' | 'ACESSO_ENCERRADO' | 'DIA_VIROU' | null = null;
  // r26 P3: exceção LOCAL dentro do gancho antesDeCriar (banco, por exemplo). O adaptador a converte em NAO_ENVIADO; a
  // origem é guardada aqui e relançada, para a família ver PIX_INDISPONIVEL e não recusa do provedor.
  let erroDoGancho: { erro: unknown } | null = null;
  // r25 P2: ligado IMEDIATAMENTE antes do POST /payments. Desligado, nenhuma cobrança pode existir no provedor: qualquer
  // falha (conferência que caiu, transação, POST /customers sem resposta conclusiva) é FALHOU e a reserva libera a parcela.
  // Ligado, a regra de sempre: só NAO_ENVIADO e RECUSADO são FALHOU; o resto é INCERTA (nunca repete o POST).
  let postIniciado = false;
  let falhaLocal = false;
  try {
    // r20 P2 / r21 P2: transação CURTA, nunca aberta durante a rede: a conexão ainda ATIVA e a reserva ainda CRIANDO, desta
    // conexão. Roda antes de qualquer chamada externa, imediatamente antes do POST /customers (gancho `antesDeCriar`, só
    // quando o cliente vai ser criado) e imediatamente antes do POST /payments. Desconectar depois do COMMIT da reserva
    // aposenta a CRIANDO (a credencial só some na drenagem): sem esta conferência a emissão seguiria com a conta
    // desconectada. JANELAS QUE SOBRAM (aceitas): desconexão entre uma conferência e o POST que vem logo depois
    // (/customers ou /payments); fechá-las pediria trava distribuída durante a chamada externa. Elas já são tratadas: um
    // cliente criado nessa janela não cria cobrança (a conferência seguinte para), a etapa final não entrega QR de cobrança
    // que saiu de CRIANDO (grava só o id) e a conciliação segue a cobrança pela referência.
    // r26 P2: as três conferências também refazem a situação comercial (a mesma empresaPodeEmitir da reserva): suspensão
    // durante a rede (busca do cliente, por exemplo) para ANTES do POST /payments; a reserva vira FALHOU (libera a parcela).
    const conferir = () => deps.transacao(async (tx) => {
      if (!await empresaPodeEmitir(tx, empresaId)) return { parada: 'EMISSAO_SUSPENSA' as const };
      if (!await acesso(tx)) return { parada: 'ACESSO_ENCERRADO' as const };
      const c = await conexaoPorId(tx, empresaId, preparada.conexaoId);
      if (!c || c.estado !== 'ATIVA') return { parada: 'PIX_NAO_CONECTADO' as const };
      const reserva = (await tx.query<{ estado: string }>(
        `SELECT estado FROM parcela_cobrancas_pix WHERE id = $1::uuid AND empresa_id = $2::uuid AND conexao_id = $3::uuid`,
        [preparada.cobrancaId, empresaId, preparada.conexaoId])).rows[0];
      if (reserva?.estado !== 'CRIANDO') return { parada: 'PIX_EM_ANDAMENTO' as const };
      // r27 P2: vencimento reservado anterior ao dia de Brasília de agora (virou durante a rede): não envia.
      if (preparada.vencimento < hojeBrasilia(deps.agora())) return { parada: 'DIA_VIROU' as const };
      return { conexao: c };
    });
    const antes = await conferir();
    if (!antes.conexao) { parada = antes.parada ?? 'PIX_NAO_CONECTADO'; throw new ProvedorPixError('NAO_ENVIADO'); }
    const provedor = provedorDaConexao(antes.conexao, deps);
    let cliente: string;
    // r21 P2: a mesma conferência imediatamente antes do POST /customers; a parada é guardada para a etapa final.
    const antesDeCriar = async () => {
      let r: Awaited<ReturnType<typeof conferir>>;
      try { r = await conferir(); } catch (e) { erroDoGancho = { erro: e }; throw e; }
      if (!r.conexao) { parada = r.parada ?? 'PIX_NAO_CONECTADO'; return false; }
      return true;
    };
    try {
      cliente = await provedor.garantirCliente({ nome: preparada.nome, cpfCnpj: preparada.documento, antesDeCriar });
    } catch {
      // Antes do POST da cobrança: nenhuma cobrança pode existir no provedor. Falha local do gancho: a exceção original
      // (falha nossa, não do provedor).
      const doGancho = erroDoGancho as { erro: unknown } | null;
      if (doGancho) throw doGancho.erro;
      throw new ProvedorPixError('NAO_ENVIADO');
    }
    // A busca do cliente leva tempo de rede: confere de novo imediatamente antes do POST /payments.
    const agora = await conferir();
    if (!agora.conexao) { parada = agora.parada ?? 'PIX_NAO_CONECTADO'; throw new ProvedorPixError('NAO_ENVIADO'); }
    postIniciado = true;
    criada = await provedor.criarCobranca({ cliente, valorCentavos: preparada.valorCentavos, vencimento: preparada.vencimento, descricao: `Parcela ${preparada.numero}`, referencia: preparada.cobrancaId });
    // `customer` ausente na resposta segue aceito (campo omitido); presente e diferente = divergência.
    deOutroCliente = criada.cliente !== undefined && criada.cliente !== cliente;
    // Só a cobrança que a família pode pagar como Pix (forma PIX, não excluída, em aberto) recebe QR.
    if (!deOutroCliente && pagavelComoPix(criada)) {
      try {
        qr = await provedor.qrCode(criada.id, preparada.valorCentavos);
      } catch {
        // Falha ou BR Code inválido (r15 P2): nenhum QR gravado nem entregue; a conciliação busca o QR depois pelo id (GET),
        // a cobrança já está ligada e o POST nunca se repete.
        qr = null;
      }
    }
  } catch (e) {
    const code = e instanceof ProvedorPixError ? e.code : 'INCERTO';
    falha = !postIniciado || code === 'NAO_ENVIADO' || code === 'RECUSADO' ? 'FALHOU' : 'INCERTA';
    // Falha nossa antes do envio (não do provedor): a família vê indisponível, não recusa do provedor.
    if (!postIniciado && !(e instanceof ProvedorPixError)) falhaLocal = true;
    deps.log?.('pix_parcela_emissao_falhou', { cobrancaId: preparada.cobrancaId, classe: code });
  }

  return deps.transacao(async (tx): Promise<ResultadoEmissao | typeof DIA_VIROU> => {
    await travarPagamentoParaPix(tx, empresaId, preparada.pagamentoId);
    await escopoPix(tx, empresaId);
    const atual = (await tx.query<LinhaCobranca>(`SELECT ${COLUNAS} FROM parcela_cobrancas_pix WHERE id = $1::uuid AND empresa_id = $2::uuid FOR UPDATE`, [preparada.cobrancaId, empresaId])).rows[0];
    if (parada) {
      // r20 P2: nada foi enviado. Reserva ainda CRIANDO (só por defesa: a desconexão a aposenta na mesma transação) vira
      // FALHOU e nunca fica presa; a família recebe o motivo da parada.
      if (atual?.estado === 'CRIANDO') await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'FALHOU' WHERE id = $1::uuid`, [atual.id]);
      if (parada === 'DIA_VIROU') return DIA_VIROU;
      return { ok: false, motivo: parada, cobrancaId: preparada.cobrancaId } as ResultadoEmissao;
    }
    // Id devolvido já gravado em outra cobrança da mesma conexão (r13 vizinho b): nunca grava (a restrição única desfaria a
    // transação); a reserva fica INCERTA e a conciliação a leva à equipe (CONFERIR, "Já conferi" a libera).
    const colide = Boolean(atual && criada) && await idDeOutraCobranca(tx, { id: atual.id, empresa_id: empresaId, conexao_id: atual.conexao_id }, criada!.id);
    if (atual?.estado === 'ATIVA' && criada && deOutroCliente && !colide) {
      // A conciliação achou a cobrança pela referência e a ativou durante a emissão: só aqui se sabe que ela é de outro
      // cliente. Aposenta e abre CONFERIR na mesma transação; o QR que ela tenha gravado deixa de ser entregue.
      await tx.query(`UPDATE parcela_cobrancas_pix SET id_externo = coalesce(id_externo, $2), estado = 'CANCELADA', motivo_cancelamento = 'CLIENTE_DIVERGENTE' WHERE id = $1::uuid`, [atual.id, criada.id]);
      const c = await travarCobranca(tx, empresaId, preparada.pagamentoId, atual.id);
      // Id diferente do que a conciliação ligou: fica guardado, para a releitura consultá-lo direto.
      await guardarIds(tx, c, [criada.id]);
      await registrarLinha(tx, c, { tipo: 'CONFERIR', evidencias: [evidenciaDe(criada, c.id, undefined)] }, deps.log);
      deps.log?.('pix_parcela_emissao_divergente', { cobrancaId: atual.id });
      return { ok: false, motivo: 'PIX_EM_CONFERENCIA', cobrancaId: atual.id } as ResultadoEmissao;
    }
    if (!atual || (atual.estado !== 'CRIANDO' && atual.estado !== 'INCERTA')) {
      // Saiu de CRIANDO durante o POST (a conciliação agiu): grava o id se ainda não houver; nenhum QR sai.
      // Já com outro id: o deste POST fica entre os ids conhecidos da cobrança, que a leitura consulta direto.
      if (atual && criada && !colide) {
        await tx.query(`UPDATE parcela_cobrancas_pix SET id_externo = $2 WHERE id = $1::uuid AND id_externo IS NULL`, [atual.id, criada.id]);
        const c = await travarCobranca(tx, empresaId, preparada.pagamentoId, atual.id);
        if (c.id_externo !== criada.id) {
          // Dois ids para um pedido só: a equipe confere, na mesma transação. Uma conciliação que observou antes deste id não
          // publica PRONTO por cima (linha CONFERIR não sobe).
          await guardarIds(tx, c, [criada.id]);
          await registrarLinha(tx, c, { tipo: 'CONFERIR', evidencias: [evidenciaDe(criada, c.id, undefined)] }, deps.log);
        }
      }
      return { ok: false, motivo: 'PIX_EM_ANDAMENTO', cobrancaId: preparada.cobrancaId } as ResultadoEmissao;
    }
    if (colide) falha = 'INCERTA';
    if (falha) {
      if (atual.estado === 'CRIANDO') await tx.query(`UPDATE parcela_cobrancas_pix SET estado = $2 WHERE id = $1::uuid`, [atual.id, falha]);
      return { ok: false, motivo: falha === 'FALHOU' ? (falhaLocal ? 'PIX_INDISPONIVEL' : 'PROVEDOR_RECUSOU') : 'PIX_EM_ANDAMENTO', cobrancaId: atual.id } as ResultadoEmissao;
    }
    if (deOutroCliente || !pagavelComoPix(criada!)) {
      // Voltou com a nossa referência sem poder ser paga como Pix, ou em nome de outro cliente: grava o id, aposenta, nenhum QR sai e a
      // equipe recebe a linha CONFERIR.
      await tx.query(`UPDATE parcela_cobrancas_pix SET id_externo = $2, estado = 'CANCELADA', motivo_cancelamento = $3 WHERE id = $1::uuid`,
        [atual.id, criada!.id, deOutroCliente ? 'CLIENTE_DIVERGENTE' : 'NAO_PAGAVEL_COMO_PIX']);
      const c = await travarCobranca(tx, empresaId, preparada.pagamentoId, atual.id);
      await registrarLinha(tx, c, { tipo: 'CONFERIR', evidencias: [evidenciaDe(criada!, c.id, undefined)] }, deps.log);
      deps.log?.('pix_parcela_emissao_divergente', { cobrancaId: atual.id });
      return { ok: false, motivo: 'PIX_EM_CONFERENCIA', cobrancaId: atual.id } as ResultadoEmissao;
    }
    const linha = (await tx.query<LinhaCobranca>(
      `UPDATE parcela_cobrancas_pix SET estado = 'ATIVA', id_externo = $2, copia_e_cola = $3, expira_em = $4 WHERE id = $1::uuid RETURNING ${COLUNAS}`,
      [atual.id, criada!.id, qr?.copiaECola ?? null, qr?.expiraEm ?? null])).rows[0];
    if (linha.copia_e_cola && qrVencido(linha, deps.agora())) {
      // Venceu entre a resposta do provedor e a conclusão: não entrega; aposenta só do nosso lado.
      await tx.query(`UPDATE parcela_cobrancas_pix SET estado = 'EXPIRADA', motivo_cancelamento = coalesce(motivo_cancelamento, 'EXPIRADA') WHERE id = $1::uuid`, [atual.id]);
      return { ok: false, motivo: 'PIX_EM_ANDAMENTO', cobrancaId: atual.id } as ResultadoEmissao;
    }
    // Linha aberta na parcela (aviso que chegou durante o POST): nenhum QR sai.
    if (await linhaAberta(tx, empresaId, parcelaId)) return { ok: false, motivo: 'PIX_EM_CONFERENCIA', cobrancaId: atual.id } as ResultadoEmissao;
    // r26 P2: suspensão DEPOIS do POST /payments: a cobrança existe no provedor e fica ATIVA aqui, com id e QR gravados
    // (a conciliação a segue pela referência; D-CF-1: nada é cancelado lá), mas o QR não é entregue. É a mesma regra da
    // cobrança ATIVA já existente: a checagem da reserva recusa EMISSAO_SUSPENSA antes do reuso, então nenhum QR sai com a
    // empresa suspensa; voltando a COMPLETO, a próxima emissão reaproveita esta cobrança se saldo, vencimento e QR valem.
    if (!await empresaPodeEmitir(tx, empresaId)) return { ok: false, motivo: 'EMISSAO_SUSPENSA', cobrancaId: atual.id } as ResultadoEmissao;
    // C2: acesso encerrado depois do POST: a cobrança fica ATIVA (D-CF-1), mas o QR não é entregue a quem saiu.
    if (!await acesso(tx)) return { ok: false, motivo: 'ACESSO_ENCERRADO', cobrancaId: atual.id } as ResultadoEmissao;
    if (linha.copia_e_cola) return pronta(linha, false);
    return { ok: false, motivo: 'PIX_EM_ANDAMENTO', cobrancaId: atual.id } as ResultadoEmissao;
  });
}
