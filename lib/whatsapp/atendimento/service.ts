import { createHash } from 'node:crypto';
import { withTransaction, db } from '../../db/postgres.ts';
import type { DbExecutor } from '../../db/contracts.ts';
import { withTenantTransaction, type SessaoParaTenant, type TenantComprovado, type TenantLido } from '../../saas/provar-tenant.ts';
import { atendimentoAtivo, audioAtivo, ambienteAtendimento, contatoPermitido, ecosMetaAtivos, empresaPiloto, recepcaoAtiva, receptorDoNumero } from './configuracao.ts';
import { contaNoTeto, reservarConsumo, tetoDoMes, type ConsumoSomado } from './teto-mensal.ts';
import { marcarAvisoLimite } from './aviso-limite.ts';
import { usoDoMes, type UsoDoMes } from './uso-mes.ts';
import { lerSinalSilencio, voltaNaVirada, type CausaSilencio, type SinalSilencio } from './silencio.ts';
import { EM_SILENCIO_SQL, periodoDeSilencio, silencioPeloCelular, ULTIMA_DO_CELULAR_SQL } from './silencio-celular.ts';
import { chegadaDaConversa, registrarOrigemDaEntrada } from './origem-chegada.ts';
import { retirarProtocolo } from '../../marketing/protocolo-whatsapp.ts';
import { APP_META, JANELA_REENTREGA_DIAS, configuracaoSchema, comandoDireto, perguntaComDadoPessoal, passagemSemRespostaAutomatica, pausaPedidaNaRecepcao, DIAS_SILENCIO_PADRAO, diasDeSilencio, semAutomatico, janelaAberta, nomePerfilSeguro, situacaoCadastro, type CadastroContato, type Entrada } from './core.ts';
import { ARQUIVO_DISPONIVEL_SQL, caminhoPublicoArquivo } from './arquivos.ts';
import { contextoNaFila, destinatariosAutorizados, limparAvisoEquipe, marcaNaFila } from './aviso-equipe.ts';
import { registroDaPausa, registroDoBloqueio } from './walle/entendimento.ts';
import { clientesDoNumero, pesquisaInstalada, suprimirPesquisas } from '../../satisfacao/supressao.ts';
import { elegivelParaMensagem } from '../../marketing/automacoes/preferencias.ts';
import { chaveMultiempresa, direitoAudioAtendimento, empresaOperaAtendimento, escritaPermitida, identificadorUnico, lerPortao, limparColisoesExpiradas, marcarEcoComIdDeSaida, pilotoOpcional, saidasDoIdentificador, travarAudioDaEmpresa, travarProvedor } from './multiempresa.ts';
// O worker usa o mesmo resumo de pausa (sem importar o entendimento do Wall-e).
export { registroDaPausa };

/** `contexto` e `passagem` (082): memória do Wall-e e resumo para a equipe (ausentes sem a 082). */
export type Conversa = { oportunidade_pendente_em?: string | null; id: string; empresa_id: string; ambiente: string; contato: string; estado: 'IA' | 'HUMANO' | 'AGUARDANDO_HUMANO' | 'ENCERRADA'; responsavel_id: string | null; nao_contatar: boolean; versao: number; ultima_entrada_em: string; atualizada_em?: string; interesse: { data: string | null; convidados: number | null }; contexto?: Record<string, unknown>; passagem?: Record<string, unknown> | null };
export type Mensagem = { id: string; conversa_id: string; empresa_id: string; ambiente: string; origem_id: string | null; autor_usuario_id: string | null; texto: string | null; direcao: string; estado: string; versao_conversa: number; criada_em: string; midia_tipo?: 'IMAGEM' | 'VIDEO' | 'DOCUMENTO' | null; midia_url?: string | null; midia_arquivo_id?: string | null; midia_nome?: string | null; origem_grupo_id?: string | null; ordem?: number; fonte?: Record<string, unknown> | null;
  /** Wall-e A1 (144): entrada que chegou como áudio, o id da mídia enquanto PENDENTE e a marca do texto transcrito. */
  entrada_midia_tipo?: 'AUDIO' | null; entrada_midia_id?: string | null; texto_origem?: 'TRANSCRICAO_AUDIO' | null };
/**
 * Linha da tela de Atendimento (só para quem passa por acessoAtendimento: ADMINISTRATIVO ou REPRESENTANTE da empresa
 * piloto comprovada). Leva o número completo, o vínculo com o cadastro DA EMPRESA (sem escolher entre vários) e o nome
 * de perfil do WhatsApp, que NÃO é verificado. Nada disso vai ao modelo nem a logs.
 */
/** `funil` (Wall-e 1a, com a 132): a conversa tem cartão aberto do Wall-e em "Novo contato" nas Oportunidades. */
export type ConversaLista = Conversa & { contato_final: string; responsavel_nome: string | null; nome_perfil: string | null; cadastro: CadastroContato; funil?: boolean;
  /** F2 do Essencial: por que o Wall-e está quieto (só códigos; o texto sai de silencio.ts). Null sem a 082. */
  silencio?: SinalSilencio | null };
type LinhaConversa = Omit<ConversaLista, 'cadastro' | 'silencio'> & { clientes: number; cliente_nome: string | null; sil_motivos?: unknown; sil_origem?: unknown; sil_limite?: unknown; sil_causa?: unknown; sil_pausa?: boolean; sil_vencida?: boolean; sil_celular?: string | null };
/**
 * Motivos da passagem ATUAL: a marca do aviso nasce em toda entrada na fila da equipe, então vale antes da coluna
 * `passagem`, que pode ser de uma passagem anterior. A origem e o limite só valem com o motivo a que pertencem, gravados no
 * mesmo UPDATE (lerSinalSilencio); a causa é regravada em toda entrada na fila.
 */
const SILENCIO_SQL = `,CASE WHEN jsonb_typeof(c.contexto->'avisoEquipe')='object' THEN c.contexto->'avisoEquipe'->'motivos' ELSE c.passagem->'motivos' END AS sil_motivos,
        c.passagem->'origem' AS sil_origem,c.passagem->'limite' AS sil_limite,c.contexto->'silencio'->'causa' AS sil_causa,COALESCE(jsonb_typeof(c.contexto->'semAutomatico')='object',false) AS sil_pausa,
        COALESCE(c.contexto->>'respostaVencida'=c.versao::text,false) AS sil_vencida,${ULTIMA_DO_CELULAR_SQL} AS sil_celular`;
/**
 * F3 do Essencial (R7): a conversa parou só pelo limite de um mês anterior, ninguém assumiu e o mês atual tem saldo. Lê os
 * motivos da passagem ATUAL, com a mesma precedência de SILENCIO_SQL. A mensagem (`em`, hora do WhatsApp) tem de ser do mês
 * atual: a que foi escrita antes da virada e chegou depois não traz o Wall-e de volta. Sob a trava da conversa.
 */
async function voltaDepoisDaVirada(tx: DbExecutor, conversa: Conversa, em: string) {
  if (conversa.estado !== 'AGUARDANDO_HUMANO' || conversa.responsavel_id) return false;
  const marca = (conversa.contexto as { avisoEquipe?: { motivos?: unknown } } | undefined)?.avisoEquipe, passagem = conversa.passagem as { motivos?: unknown; limite?: unknown } | null | undefined;
  const motivos = marca && typeof marca === 'object' && !Array.isArray(marca) ? marca.motivos : passagem?.motivos;
  if (!Array.isArray(motivos) || motivos[0] !== 'LIMITE_MENSAL') return false;
  const teto = await tetoDoMes(tx, conversa.empresa_id, conversa.ambiente);
  return !!teto && teto.estado !== 'ATINGIDO' && voltaNaVirada(motivos, passagem?.limite, teto.mes, em);
}
/** Leitura complementar da tela: se falhar, a lista abre sem ela (o SAVEPOINT protege a transação). */
async function semDerrubar<T>(tx: DbExecutor, ler: () => Promise<T>): Promise<T | null> {
  await tx.query('SAVEPOINT leitura_extra');
  try { const r = await ler(); await tx.query('RELEASE SAVEPOINT leitura_extra'); return r; }
  catch { await tx.query('ROLLBACK TO SAVEPOINT leitura_extra'); return null; }
}

/** Wall-e 1a: a 132 (vínculo da conversa com o cartão do funil) pode não estar aplicada; sem ela, nada muda na tela. */
async function tem132(tx: DbExecutor) {
  return !!(await tx.query<{ ok: boolean }>("SELECT to_regclass('public.whatsapp_atendimento_oportunidades') IS NOT NULL AS ok")).rows[0]?.ok;
}
const FUNIL_SQL = `EXISTS(SELECT 1 FROM whatsapp_atendimento_oportunidades o JOIN marketing_contatos k ON k.id=o.contato_id AND k.empresa_id=o.empresa_id
        WHERE o.empresa_id=c.empresa_id AND o.ambiente=c.ambiente AND o.conversa_id=c.id AND o.anonimizado_em IS NULL AND k.fechamento_id IS NULL AND k.status IN ('NOVO','EM_ATENDIMENTO'))`;
/**
 * A coluna nome_perfil chega com a migration 065; sem ela (ou depois do rollback), o atendimento segue sem o nome de
 * perfil. Consulta de catálogo a cada uso, sem cache: aplicar ou reverter a 065 não exige reiniciar a aplicação.
 */
async function temNomePerfil(tx: DbExecutor) {
  const r = await tx.query<{ existe: boolean }>(`SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.whatsapp_atendimento_conversas') AND attname='nome_perfil' AND NOT attisdropped) AS existe`);
  return !!r.rows[0]?.existe;
}
/**
 * Fotos e vídeos chegam com a migration 081 (colunas de mídia em mensagens e mensagens prontas). Sem ela o atendimento
 * segue só com texto e a biblioteca oferece mídia como indisponível. Consulta de catálogo a cada uso, sem cache.
 */
export async function temMidia(tx: DbExecutor) {
  const r = await tx.query<{ existe: boolean }>(`SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.whatsapp_atendimento_mensagens') AND attname='midia_tipo' AND NOT attisdropped)
    AND EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.whatsapp_atendimento_mensagens_prontas') AND attname='midia_url' AND NOT attisdropped) AS existe`);
  return !!r.rows[0]?.existe;
}
/**
 * Wall-e (082): arquivos próprios, PDF, estados da biblioteca, várias saídas por entrada, fonte, memória e passagem.
 * Consulta de catálogo a cada uso, sem cache (aplicar ou reverter a 082 não exige reiniciar a aplicação).
 */
/** Controles de privacidade da 082 (12/10): controles mínimos, eventos excluídos, retenção. */
export async function temControlesPrivacidade(tx: DbExecutor) {
  return (await tx.query<{ e: boolean }>("SELECT to_regclass('public.whatsapp_atendimento_controles_contato') IS NOT NULL AS e")).rows[0]?.e === true;
}
/**
 * Wall-e A1: as três colunas da 144 (áudio vira texto) existem? Consulta só ao catálogo, sem citar as colunas e sem cache:
 * aplicar ou reverter a 144 não exige reiniciar. Sem elas, o áudio vai para a equipe como antes.
 */
export async function tem144(tx: DbExecutor) {
  const r = await tx.query<{ n: string }>(`SELECT count(*) AS n FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace s ON s.oid=c.relnamespace
    WHERE s.nspname='public' AND c.relname='whatsapp_atendimento_mensagens' AND a.attname IN ('entrada_midia_tipo','entrada_midia_id','texto_origem') AND a.attnum>0 AND NOT a.attisdropped`);
  return Number(r.rows[0]?.n ?? 0) === 3;
}
export async function tem082(tx: DbExecutor) {
  const r = await tx.query<{ existe: boolean }>(`SELECT to_regclass('public.whatsapp_atendimento_arquivos') IS NOT NULL
    AND EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.whatsapp_atendimento_mensagens') AND attname='origem_grupo_id' AND NOT attisdropped) AS existe`);
  return !!r.rows[0]?.existe;
}
export type MidiaDaPronta = { tipo: 'IMAGEM' | 'VIDEO' | 'DOCUMENTO'; midia_url: string | null; arquivo_id: string | null; nome: string | null; versao: number };
/**
 * Anexo de uma mensagem pronta DESTA empresa e ambiente, na VERSÃO vista na prévia: a única origem de mídia no envio
 * (URL externa da 081 ou arquivo próprio da 082). Pronta alterada, arquivada ou de volta a rascunho depois da prévia:
 * recusa (nada é gravado nem enviado; a pessoa revisa de novo) — o anexo nunca é trocado em silêncio. FOR SHARE: uma
 * alteração em andamento termina antes desta leitura (e é vista); a leitura e a cópia para a mensagem são da mesma versão.
 */
export async function midiaDaPronta(tx: DbExecutor, empresa: string, ambiente: string, prontaId: string, versao: number): Promise<MidiaDaPronta> {
  if (!(await temMidia(tx))) throw new Error('ATENDIMENTO_MIDIA_INDISPONIVEL');
  const r082 = await tem082(tx);
  const r = (await tx.query<{ tipo: string; midia_url: string | null; versao: string; ativa: boolean; estado: string; arquivo_id: string | null; arquivo_nome: string | null }>(r082
    ? `SELECT p.tipo,p.midia_url,p.versao,p.ativa,p.estado,p.arquivo_id,a.nome AS arquivo_nome FROM whatsapp_atendimento_mensagens_prontas p
       LEFT JOIN whatsapp_atendimento_arquivos a ON a.id=p.arquivo_id AND a.empresa_id=p.empresa_id AND a.ambiente=p.ambiente
       WHERE p.id=$1 AND p.empresa_id=$2 AND p.ambiente=$3 FOR SHARE OF p`
    : `SELECT tipo,midia_url,versao,ativa,NULL::text AS estado,NULL::uuid AS arquivo_id,NULL::text AS arquivo_nome FROM whatsapp_atendimento_mensagens_prontas WHERE id=$1 AND empresa_id=$2 AND ambiente=$3 FOR SHARE`, [prontaId, empresa, ambiente])).rows[0];
  if (!r) throw new Error('ATENDIMENTO_PRONTA_NAO_ENCONTRADA');
  if (Number(r.versao) !== versao || !r.ativa || (r082 && r.estado !== 'PUBLICADA')) throw new Error('ATENDIMENTO_PRONTA_MIDIA_ALTERADA');
  if (!['IMAGEM', 'VIDEO', 'DOCUMENTO'].includes(r.tipo) || (!r.midia_url && !r.arquivo_id)) throw new Error('ATENDIMENTO_PRONTA_NAO_ENCONTRADA');
  // M3 (12/10): arquivo revogado, vencido ou de empresa inativa não entra na fila (o operador vê o motivo na hora).
  if (r.arquivo_id && !(await tx.query(`SELECT 1 FROM whatsapp_atendimento_arquivos a WHERE a.id=$1 AND a.empresa_id=$2 AND a.ambiente=$3 AND ${ARQUIVO_DISPONIVEL_SQL}`, [r.arquivo_id, empresa, ambiente])).rows.length) throw new Error('ATENDIMENTO_ARQUIVO_INDISPONIVEL');
  return { tipo: r.tipo as MidiaDaPronta['tipo'], midia_url: r.midia_url, arquivo_id: r.arquivo_id, nome: r.arquivo_nome, versao };
}
export const LIMITE_LEGENDA_ENVIO = 1024;
/** `midia_nome` e `midia_caminho` (082): nome do arquivo próprio e o caminho público para conferir na tela. */
export type MensagemLista = Pick<Mensagem, 'id' | 'conversa_id' | 'direcao' | 'texto' | 'estado' | 'criada_em'> & { humana: boolean; midia_tipo: 'IMAGEM' | 'VIDEO' | 'DOCUMENTO' | null; midia_url: string | null; midia_nome?: string | null; midia_caminho?: string | null; ordem?: number; motivo_cancelamento?: 'ARQUIVO_INDISPONIVEL' | 'ARQUIVO_REVOGADO' | 'GRUPO_INCOMPLETO' | null;
  /** Ecos (F1): 'APP_WHATSAPP' = resposta da equipe enviada pelo app WhatsApp Business ("Equipe · Enviada pelo app"). Null sem a 082. */
  origem?: 'APP_WHATSAPP' | null;
  /** Wall-e A1 (144): entrada de áudio cujo texto veio da transcrição ("Transcrito de áudio"). False sem a 144. */
  transcrita?: boolean };
/** Situação do canal neste ambiente, em partes separadas: receber, responder e a configuração da empresa. */
export type EstadoCanal = { ambiente: string; receptor: boolean; recepcao: boolean; envio: boolean };
/**
 * `travar`: FOR SHARE na linha da configuração até o fim da transação. Salvar a configuração espera essa transação
 * terminar (e grava `atualizada_em` depois dela); quem trava depois de um salvamento lê a versão nova.
 */
export async function configuracao(tx: DbExecutor, empresaId: string, travar = false) {
  const r = await tx.query<{ configuracao: unknown }>(`SELECT configuracao FROM whatsapp_atendimento_config WHERE empresa_id=$1 AND ambiente=$2${travar ? ' FOR SHARE' : ''}`, [empresaId, ambienteAtendimento()]);
  const parsed = configuracaoSchema.safeParse(r.rows[0]?.configuracao);
  return parsed.success ? parsed.data : null;
}

export async function existeEntradaPosteriorTratada(tx: DbExecutor, mensagem: Pick<Mensagem, 'conversa_id' | 'empresa_id' | 'criada_em'>) {
  return (await tx.query("SELECT 1 FROM whatsapp_atendimento_mensagens WHERE conversa_id=$1 AND empresa_id=$2 AND direcao='ENTRADA' AND criada_em>$3 AND estado IN ('PROCESSADA','FALHOU') LIMIT 1", [mensagem.conversa_id, mensagem.empresa_id, mensagem.criada_em])).rows.length > 0;
}
/**
 * `automacaoGlobal`: estado da chave GLOBAL da IA, decidido na composition root da IA (app/api/admin/inteligencia/whatsapp/
 * automacao.ts) e entregue pelo webhook — o Core não lê a chave. Desligada: a entrada nasce PROCESSADA e a conversa vai
 * para a equipe com o motivo SEM_RESPOSTA_AUTOMATICA; ela nunca fica PENDENTE, então religar a IA não a responde depois,
 * mesmo sem nenhum ciclo do worker no meio. O padrão (ligada) vale só para chamadas internas e suítes; o webhook sempre
 * informa (teste estático). `empresa`: a dona do número conectado na Meta (lib/whatsapp/atendimento/meta.ts); sem ela,
 * a piloto (Gupshup).
 */
export async function receberEntrada(recebida: Entrada, opcoes: { automacaoGlobal?: boolean; empresa?: string } = {}) {
  // 162: o protocolo do clique no site sai do texto antes de tudo, consumido ou não: nunca é gravado nem chega ao modelo.
  const protocolo = retirarProtocolo(recebida.texto);
  const entrada: Entrada = { ...recebida, texto: protocolo.texto };
  const automacaoGlobal = opcoes.automacaoGlobal ?? true;
  // Gupshup (sem `empresa`) é só da piloto (D-ME-3). No MULTI sem piloto configurada: confirma sem gravar.
  const empresa = opcoes.empresa ?? (chaveMultiempresa() === 'MULTI' ? pilotoOpcional(empresaPiloto) : empresaPiloto()), ambiente = ambienteAtendimento();
  if (!empresa) return;
  // Fora da lista de contatos permitidos: confirma o evento sem gravar nada (nenhum dado do contato entra no banco).
  if (!contatoPermitido(entrada.source)) return;
  if (entrada.app !== 'KidmaisManager' && entrada.app !== APP_META) throw new Error('ATENDIMENTO_EVENTO_INVALIDO');
  // M1 (revisão de 69dc301): evento mais antigo que a janela de reentrega confirma sem gravar — nunca recria conteúdo
  // excluído depois que o hash do evento for purgado (mesmo prazo).
  if (!Number.isFinite(entrada.timestamp) || entrada.timestamp < Date.now() - JANELA_REENTREGA_DIAS * 86_400_000) return;
  // A sessão usa o horário do evento no Gupshup (ms); replay não reabre a janela. Horário à frente do relógio local
  // (diferença de relógio) vale como agora: recusar faria o provedor repetir o evento sem fim.
  const em = new Date(Math.min(entrada.timestamp, Date.now())).toISOString();
  await withTransaction(async tx => {
    // Condições que um retry não corrige não devolvem 503 (o Gupshup repetiria até desistir e a mensagem se perderia).
    // Empresa suspensa: confirma sem gravar. Sem trava na linha da empresa: o worker revalida antes de enviar, e uma
    // transação administrativa longa não segura o webhook além do prazo de 10 s do provedor.
    const ativa = await tx.query('SELECT id FROM empresas WHERE id=$1 AND status=\'ATIVA\'', [empresa]);
    if (!ativa.rows.length) return;
    // E-ME1 (§2.2): empresa que não é a piloto só grava no modo MULTI, com o número Meta CONFIGURADO (C2) e o recurso no
    // plano (C4), na MESMA transação. Recusa definitiva: confirma sem gravar. Leitura que falhou: erro (o provedor reenvia).
    // A piloto segue a regra de antes (C3 só decide PENDENTE × PROCESSADA).
    if (!(await empresaOperaAtendimento(tx, empresa, { piloto: pilotoOpcional(empresaPiloto), ambiente }))) return;
    // Wall-e A1: áudio sem texto entra na fila automática só com a chave WHATSAPP_ATENDIMENTO_AUDIO e a 144 (onde o id da
    // mídia espera a transcrição). Sem elas, como antes: conteúdo sem texto vai para a equipe.
    const audio = entrada.texto === null && entrada.midia?.tipo === 'AUDIO' && audioAtivo() && await tem144(tx) ? entrada.midia : null;
    // Wall-e A1 r5 (Astra r4, P1): o ramo que pode gravar o id da mídia (nota de voz com a chave e a 144) toma a trava das
    // notas de voz da empresa em modo COMPARTILHADO e, já com ela, REVALIDA o direito pelo executor desta transação. A
    // limpeza da recusa (worker.ts, limparAudiosSemDireito) usa a mesma trava em modo EXCLUSIVO: ou esta recepção termina
    // antes (a nota é vista e limpa), ou começa depois e vê a recusa aqui (confirma sem gravar, como a empresa que não
    // opera acima). Texto não toma a trava.
    // Ordem de travas da recepção (r5): [empresa ATIVA e direito: só leitura] → notas de voz da empresa (compartilhada, só
    // áudio) → contato (wa:<ambiente>:<empresa>:<contato>) → conversa → mensagem nova. A trava do áudio é a
    // PRIMEIRA desta transação: enquanto espera por ela, a recepção não segura nada que a limpeza possa esperar.
    if (audio) {
      await travarAudioDaEmpresa(tx, ambiente, empresa, 'COMPARTILHADA');
      if (!(await empresaOperaAtendimento(tx, empresa, { piloto: pilotoOpcional(empresaPiloto), ambiente }))) return;
    }
    // Sem configuração salva: grava para a equipe, sem automação.
    const config = await configuracao(tx, empresa);
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`wa:${ambiente}:${empresa}:${entrada.source}`]);
    if ((await tx.query('SELECT id FROM whatsapp_atendimento_mensagens WHERE empresa_id=$1 AND ambiente=$2 AND externa_id=$3', [empresa, ambiente, entrada.id])).rows.length) return;
    // M1 (12/10): reentrega (ou replay) de um evento cuja mensagem foi EXCLUÍDA: confirma sem gravar nada (o hash do id do
    // evento fica em whatsapp_atendimento_eventos_excluidos por um prazo técnico; nenhum texto ou nome é guardado de novo).
    const privacidade082 = await temControlesPrivacidade(tx);
    if (privacidade082 && (await tx.query("SELECT 1 FROM whatsapp_atendimento_eventos_excluidos WHERE empresa_id=$1 AND ambiente=$2 AND provedor='GUPSHUP' AND evento_sha256=encode(sha256(convert_to($3,'UTF8')),'hex')", [empresa, ambiente, entrada.id])).rows.length) return;
    // Uma nota atrasada entra só no histórico. A trava da conversa sincroniza a leitura com a conclusão da entrada
    // posterior pelo worker e preserva a versão à qual sua resposta pendente pertence.
    if (audio) {
      const existente = (await tx.query<Pick<Conversa, 'id' | 'versao'>>(`SELECT id,versao FROM whatsapp_atendimento_conversas
        WHERE empresa_id=$1 AND ambiente=$2 AND contato=$3 FOR UPDATE`, [empresa, ambiente, entrada.source])).rows[0];
      if (existente && await existeEntradaPosteriorTratada(tx, { conversa_id: existente.id, empresa_id: empresa, criada_em: em })) {
        await tx.query(`UPDATE whatsapp_atendimento_conversas SET ultima_entrada_em=GREATEST(ultima_entrada_em,$2) WHERE id=$1`, [existente.id, em]);
        await tx.query(`INSERT INTO whatsapp_atendimento_mensagens(conversa_id,empresa_id,ambiente,externa_id,direcao,texto,estado,versao_conversa,criada_em,entrada_midia_tipo)
          VALUES($1,$2,$3,$4,'ENTRADA',NULL,'PROCESSADA',$5,$6,'AUDIO')`, [existente.id, empresa, ambiente, entrada.id, existente.versao, em]);
        await registrarOrigemDaEntrada(tx, { empresa, ambiente, externaId: entrada.id, em }, { referral: entrada.referral, token: null });
        return;
      }
    }
    let conversa = (await tx.query<Conversa & { criada: boolean }>(`INSERT INTO whatsapp_atendimento_conversas(empresa_id,ambiente,contato,ultima_entrada_em) VALUES($1,$2,$3,$4)
      ON CONFLICT(empresa_id,ambiente,contato) DO UPDATE SET ultima_entrada_em=GREATEST(whatsapp_atendimento_conversas.ultima_entrada_em,EXCLUDED.ultima_entrada_em),versao=whatsapp_atendimento_conversas.versao+1,atualizada_em=clock_timestamp()
      RETURNING *,(xmax = 0) AS criada`, [empresa, ambiente, entrada.source, em])).rows[0];
    // A2 (12/10): conversa NOVA de um número cuja conversa anterior foi excluída herda os controles mínimos (PARAR, pausa,
    // equipe) e a linha de controle é consumida. Nunca volta sozinha ao bot: PARAR encerra e bloqueia; pausa grava a marca
    // persistente (origem EXCLUSAO); equipe deixa a conversa aguardando a equipe.
    if (conversa.criada && privacidade082) {
      const c = (await tx.query<{ nao_contatar: boolean; sem_automatico: boolean; com_equipe: boolean }>('DELETE FROM whatsapp_atendimento_controles_contato WHERE empresa_id=$1 AND ambiente=$2 AND contato=$3 RETURNING nao_contatar,sem_automatico,com_equipe', [empresa, ambiente, entrada.source])).rows[0];
      if (c) conversa = (await tx.query<Conversa & { criada: boolean }>(`UPDATE whatsapp_atendimento_conversas SET nao_contatar=$2,
          estado=CASE WHEN $2 THEN 'ENCERRADA' WHEN $3 OR $4 THEN 'AGUARDANDO_HUMANO' ELSE estado END,
          contexto=${contextoNaFila("CASE WHEN $3 THEN COALESCE(contexto,'{}'::jsonb)||jsonb_build_object('semAutomatico',$5::jsonb) ELSE contexto END", "CASE WHEN $2 THEN 'ENCERRADA' WHEN $3 OR $4 THEN 'AGUARDANDO_HUMANO' ELSE estado END", null, "'JA_COM_A_EQUIPE'")}
        WHERE id=$1 RETURNING *,true AS criada`, [conversa.id, c.nao_contatar, c.sem_automatico, c.com_equipe, JSON.stringify({ motivo: 'PARAR_A_CONFIRMAR', em, origem: 'EXCLUSAO' })])).rows[0];
    }
    // Nome de perfil (não verificado): o mais recente vence; replay antigo não sobrescreve. Não muda versão nem estado.
    const nomePerfil = nomePerfilSeguro(entrada.nomePerfil);
    if (nomePerfil && await temNomePerfil(tx)) {
      await tx.query('UPDATE whatsapp_atendimento_conversas SET nome_perfil=$2,nome_perfil_em=$3 WHERE id=$1 AND (nome_perfil_em IS NULL OR nome_perfil_em<$3)', [conversa.id, nomePerfil, em]);
    }
    // Encerrada pela equipe (sem pedido de PARAR): nova mensagem do cliente reabre como um contato novo.
    const reaberta = conversa.estado === 'ENCERRADA' && !conversa.nao_contatar;
    // Correção da pausa (revisão da candidata final): pedido de PAUSA reconhecido pelas regras (opt-out ambíguo) nunca
    // entra na fila automática — o limite diário, a fase B, a falha do Wall-e e o encaminhamento fixo não chegam a vê-lo.
    // A conversa vai para a equipe já com o resumo de pausa e a marca persistente (abaixo). PARAR inequívoco não é pausa.
    const pausa = !!entrada.texto && !conversa.nao_contatar && pausaPedidaNaRecepcao(entrada.texto);
    // O upsert já trava a conversa. A leitura sem trava da entrada anterior evita disputar com a reserva.
    const com082 = await tem082(tx);
    const parar = !!entrada.texto && comandoDireto(entrada.texto)?.intencao === 'PARAR';
    // F3 do Essencial: ligado, sem bloqueio e sem pedido de pausa ou de parar (esses têm caminho próprio, abaixo).
    const disponivel = automacaoGlobal && atendimentoAtivo() && !!config?.ativo && !conversa.nao_contatar && !semAutomatico(conversa) && !pausa && !parar;
    // A equipe respondeu pelo celular há pouco: a mensagem (texto, foto ou áudio) fica só no histórico, sem ir para a fila da
    // equipe, e a conversa continua com o Wall-e, que volta quando o período acabar. Um eco posterior espera a trava da conversa.
    const caladoPeloCelular = disponivel && com082 && (reaberta || conversa.estado === 'IA' || conversa.estado === 'AGUARDANDO_HUMANO') && !!(await silencioPeloCelular(tx, conversa.id, config));
    // Virada do mês: só esta mensagem nova é respondida; as que ficaram paradas não.
    const volta = disponivel && com082 && !caladoPeloCelular && (entrada.texto !== null || audio !== null) && await voltaDepoisDaVirada(tx, conversa, em);
    const estadoAtual = reaberta || volta ? 'IA' : conversa.estado;
    const audioInterrompido = !caladoPeloCelular && !conversa.criada && conversa.estado === 'IA' && !conversa.nao_contatar && (await tx.query(`SELECT 1
      FROM whatsapp_atendimento_mensagens m WHERE m.conversa_id=$1 AND m.empresa_id=$2 AND m.ambiente=$3
      AND m.direcao='ENTRADA' AND m.estado IN ('PENDENTE','PROCESSANDO') AND m.texto IS NULL
      AND to_jsonb(m)->>'entrada_midia_tipo'='AUDIO' LIMIT 1`, [conversa.id, empresa, ambiente])).rows.length > 0;
    const automatico = !audioInterrompido && !caladoPeloCelular && automacaoGlobal && atendimentoAtivo() && !!config?.ativo && !conversa.nao_contatar && !semAutomatico(conversa) && estadoAtual === 'IA' && (entrada.texto !== null || audio !== null) && !pausa;
    // O id da mídia só é gravado na entrada PENDENTE (o gatilho da 144 o apagaria em qualquer outro estado).
    if (audio) await tx.query(`INSERT INTO whatsapp_atendimento_mensagens(conversa_id,empresa_id,ambiente,externa_id,direcao,texto,estado,versao_conversa,criada_em,entrada_midia_tipo,entrada_midia_id) VALUES($1,$2,$3,$4,'ENTRADA',NULL,$5,$6,$7,'AUDIO',$8)`, [conversa.id, empresa, ambiente, entrada.id, automatico ? 'PENDENTE' : 'PROCESSADA', conversa.versao, em, automatico ? audio.id : null]);
    else await tx.query(`INSERT INTO whatsapp_atendimento_mensagens(conversa_id,empresa_id,ambiente,externa_id,direcao,texto,estado,versao_conversa,criada_em) VALUES($1,$2,$3,$4,'ENTRADA',$5,$6,$7,$8)`, [conversa.id, empresa, ambiente, entrada.id, entrada.texto, automatico ? 'PENDENTE' : 'PROCESSADA', conversa.versao, em]);
    await registrarOrigemDaEntrada(tx, { empresa, ambiente, externaId: entrada.id, em }, { referral: entrada.referral, token: protocolo.token, numeroDestino: entrada.numeroDestino });
    // F2 do Essencial: por que esta mensagem não entrou na fila do Wall-e (a chave da IA e a pausa têm a própria passagem).
    const causa: CausaSilencio | null = !atendimentoAtivo() || !config?.ativo ? 'DESLIGADO_AO_CHEGAR' : entrada.texto === null && !audio ? 'SEM_TEXTO' : null;
    if (audioInterrompido) await encaminharAudioNaoTranscrito(tx, conversa, em);
    else if (volta) {
      await tx.query("UPDATE whatsapp_atendimento_conversas SET estado='IA' WHERE id=$1", [conversa.id]);
      await limparAvisoEquipe(tx, conversa.id);
    }
    else if (caladoPeloCelular) { if (reaberta) await tx.query("UPDATE whatsapp_atendimento_conversas SET estado='IA',responsavel_id=NULL WHERE id=$1", [conversa.id]); }
    else if (reaberta) await tx.query(`UPDATE whatsapp_atendimento_conversas SET estado=$2${marcaNaFila(com082, '$2::text', null, '$3::text')},responsavel_id=NULL WHERE id=$1`, com082 ? [conversa.id, automatico ? 'IA' : 'AGUARDANDO_HUMANO', causa] : [conversa.id, automatico ? 'IA' : 'AGUARDANDO_HUMANO']);
    else if (estadoAtual === 'IA' && !automatico) await tx.query(`UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'${marcaNaFila(com082, "'AGUARDANDO_HUMANO'", null, '$2::text')} WHERE id=$1`, com082 ? [conversa.id, causa] : [conversa.id]);
    // Proteção final: com a automação global desligada, a equipe vê POR QUE a mensagem ficou sem resposta automática (o
    // mesmo resumo do processador). PARAR tem o próprio registro abaixo; a marca de pausa também é gravada abaixo.
    if (!audioInterrompido && !automacaoGlobal && estadoAtual === 'IA' && !conversa.nao_contatar && !parar && await tem082(tx)) {
      const pausa = !semAutomatico(conversa) && pausaPedidaNaRecepcao(entrada.texto);
      await tx.query(`UPDATE whatsapp_atendimento_conversas SET passagem=$2::jsonb${marcaNaFila(true, 'estado', '$2::jsonb')} WHERE id=$1`, [conversa.id, JSON.stringify({ ...passagemSemRespostaAutomatica(conversa.contexto, em, pausa), origem: 'AUTOMACAO_DESLIGADA' })]);
    }
    if (entrada.texto) await aplicarControlesDaRecepcao(tx, conversa, entrada.texto, em, { estadoAtual, automacaoGlobal, estadoAtualizado: true });
  });
}

/** Aplica os controles do texto sob a trava da conversa, inclusive quando o texto veio de áudio. */
export async function aplicarControlesDaRecepcao(tx: DbExecutor, conversa: Conversa, texto: string, em: string,
  { estadoAtual = conversa.estado, automacaoGlobal = true, estadoAtualizado = false } = {}) {
  const empresa = conversa.empresa_id;
  if (comandoDireto(texto)?.intencao === 'PARAR') {
    // Rodada 18: com reclamação junto ("não quero mais propaganda… a festa foi péssima"), o mesmo bloqueio, e a reclamação
    // fica na fila da equipe (AGUARDANDO_HUMANO + passagem, só com a 082), sem reabrir o contato.
    const registro = (await tem082(tx)) ? registroDoBloqueio(texto, em) : null;
    if (registro) await tx.query(`UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'${marcaNaFila(true, "'AGUARDANDO_HUMANO'", '$2::jsonb')},nao_contatar=true,passagem=$2::jsonb,versao=versao+1 WHERE id=$1`, [conversa.id, JSON.stringify(registro)]);
    else {
      await tx.query("UPDATE whatsapp_atendimento_conversas SET estado='ENCERRADA',nao_contatar=true,versao=versao+1 WHERE id=$1", [conversa.id]);
      // Fatia 8: a conversa saiu da fila da equipe; uma passagem futura terá o próprio aviso.
      if (await tem082(tx)) await limparAvisoEquipe(tx, conversa.id);
    }
    // Saídas ainda na fila não saem mais. SKIP LOCKED (como no encerramento): a que o worker segura neste instante é
    // cancelada por ele mesmo ao revalidar sob a trava da conversa (nao_contatar).
    await cancelarSaidasPorControle(tx, conversa, false);
    await suprimirPesquisasDoContato(tx, empresa, conversa.contato);
    return true;
  }
  // Rodada 47 (IA × h45 aa73, h46 aa61): pedido de PAUSA (ou de parar junto de outro pedido) numa mensagem que o Wall-e
  // não processa — a conversa já está com a equipe, assumida, sem automação: grava a MESMA marca persistente que o worker
  // grava quando o Wall-e passa o pedido em silêncio (contexto.semAutomatico, PARAR_A_CONFIRMAR). Sem bloqueio definitivo
  // (a equipe continua respondendo); com a marca, "Devolver ao Wall-e" é recusado e nada automático sai depois, nem
  // numa reabertura. PARAR inequívoco continua sendo o bloqueio acima. Só com a 082 (a marca vive no contexto).
  if (!conversa.nao_contatar && !semAutomatico(conversa) && pausaPedidaNaRecepcao(texto)) {
    const com082 = await tem082(tx);
    if (!estadoAtualizado && estadoAtual === 'IA') await tx.query(`UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'${marcaNaFila(com082)} WHERE id=$1`, [conversa.id]);
    await cancelarSaidasPorControle(tx, conversa, true);
    if (!com082) return true;
    // Conversa que saiu da IA por causa deste pedido: o resumo para a equipe é o da pausa (o mesmo do resolvedor). Com a
    // automação global desligada o resumo já foi gravado acima (inclui a pausa); conversa já com a equipe: só a marca.
    const resumo = estadoAtual === 'IA' && automacaoGlobal ? JSON.stringify(registroDaPausa(texto, em, conversa.contexto)) : null;
    // Astra r3 (P2): a conversa entrou na fila acima com a marca PENDENTE ainda sem motivo; o resumo da pausa leva os
    // motivos para a marca no mesmo UPDATE (contextoNaFila: só enquanto a marca está PENDENTE).
    await tx.query(`UPDATE whatsapp_atendimento_conversas SET contexto=${contextoNaFila("COALESCE(contexto,'{}'::jsonb)||jsonb_build_object('semAutomatico',$2::jsonb)", 'estado', '$3::jsonb')},passagem=COALESCE($3::jsonb,passagem),versao=versao+1 WHERE id=$1`,
      [conversa.id, JSON.stringify({ motivo: 'PARAR_A_CONFIRMAR', em, origem: 'RECEPCAO' }), resumo]);
    return true;
  }
  return false;
}

async function cancelarSaidasPorControle(tx: DbExecutor, conversa: Conversa, soAutomaticas: boolean) {
  await tx.query(`UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id IN (SELECT id FROM whatsapp_atendimento_mensagens
    WHERE conversa_id=$1 AND empresa_id=$2 AND ambiente=$3 AND direcao='SAIDA' AND estado='PENDENTE'${soAutomaticas ? ' AND autor_usuario_id IS NULL' : ''} FOR UPDATE SKIP LOCKED)`,
    [conversa.id, conversa.empresa_id, conversa.ambiente]);
}

/** Registra a falta do áudio sob a trava da conversa e impede novas respostas automáticas. Devolve true se o silêncio pelo
 *  celular (F3) impediu a passagem. A 082 e o silêncio são lidos pelo portão: falha passageira nunca vira passagem. */
export async function encaminharAudioNaoTranscrito(tx: DbExecutor, conversa: Conversa, em = new Date().toISOString()) {
  if (conversa.estado !== 'IA' || conversa.nao_contatar) return false;
  if (await lerPortao('LEITURA_SILENCIO', () => tem082(tx))) {
    // F3: a equipe já está respondendo pelo celular; a conversa não entra na fila nem perde a volta do Wall-e.
    if (await lerPortao('LEITURA_SILENCIO', async () => silencioPeloCelular(tx, conversa.id, await configuracao(tx, conversa.empresa_id)))) return true;
    const passagem = { ...passagemSemRespostaAutomatica(conversa.contexto, em, false), origem: 'AUDIO_NAO_TRANSCRITO' };
    await tx.query(`UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO',passagem=$2::jsonb${marcaNaFila(true, "'AGUARDANDO_HUMANO'", '$2::jsonb')},versao=versao+1,atualizada_em=clock_timestamp() WHERE id=$1`, [conversa.id, JSON.stringify(passagem)]);
  } else {
    await tx.query("UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO',versao=versao+1,atualizada_em=clock_timestamp() WHERE id=$1", [conversa.id]);
  }
  await cancelarSaidasPorControle(tx, conversa, true);
  return false;
}

// ——— Ecos do app WhatsApp Business (F1: histórico; F3 do Essencial: silêncio do Wall-e) ———

/**
 * Janela do eco: um dia MENOR que a retenção dos hashes (RETENCAO_DEDUP_DIAS = JANELA_REENTREGA_DIAS, privacidade.ts).
 * Se o eco é aceito no instante E, o corte que o bloquearia tem excluido_em >= t_eco - MARGEM_CORTE_MS > E - 29 d - 2 s, e
 * a purga em P <= E só apaga linhas com excluido_em < P - 30 d: o corte relevante nunca foi apagado (R6-1).
 */
export const JANELA_ECO_DIAS = JANELA_REENTREGA_DIAS - 1;
/**
 * Margem do corte por contato (R5-1): cobre o segundo truncado do timestamp da Meta mais 1 s de diferença de relógio. O
 * custo real é de até cerca de 3 s: um eco enviado até ~3 s depois de uma exclusão é descartado (só o hash). Aceito.
 */
export const MARGEM_CORTE_MS = 2000;
/**
 * Desvio futuro admissível do horário do eco (R1-2, Astra código r1): eco com t > agora + DESVIO_FUTURO_MS é descartado
 * (NADA, nem hash) antes da decisão. Igual à margem do corte: um eco aceito com relógio adiantado em até isso e enviado
 * antes de uma exclusão tem t <= excluido_em + MARGEM_CORTE_MS e é cortado. Premissa: o timestamp é do servidor da Meta;
 * um adiantamento maior só não é visto se a entrega atrasar mais que o próprio adiantamento.
 */
export const DESVIO_FUTURO_MS = MARGEM_CORTE_MS;
/** Hash do id do eco (R4-2): o MESMO valor que a exclusão calcula em SQL (encode(sha256(convert_to('eco:' || id,'UTF8')),'hex')). */
export const hashEco = (id: string) => createHash('sha256').update('eco:' + id, 'utf8').digest('hex');
/** Corte por contato gravado na exclusão (R5-1): só o hash e a hora, nunca o contato. */
export const hashCorte = (contato: string) => createHash('sha256').update('corte:' + contato, 'utf8').digest('hex');

/** Eco no formato do atendimento: `contato` é o DESTINATÁRIO da mensagem que a equipe mandou pelo app; horário em ms. */
export type Eco = { id: string; contato: string; texto: string | null; timestamp: number };
export type DecisaoEco = 'MENSAGEM' | 'SO_HASH' | 'NADA';

/**
 * Eco de mensagem que a equipe enviou pelo app WhatsApp Business do número conectado. Entra no histórico
 * da conversa como saída ENTREGUE, sem autor, com fonte {"tipo":"APP_WHATSAPP","id":<wamid>}; na tela, "Equipe · Enviada
 * pelo app". NUNCA cria nem reabre conversa, nem muda estado, datas, contexto, passagem ou controles. F3 do Essencial: se o eco
 * deixa o Wall-e quieto (silencio-celular.ts), a versão sobe e a resposta automática em preparo ou na fila não sai. Fica fora do
 * teto mensal (nunca chama reservarConsumo), do limite diário do Wall-e e do Resultado (os dois filtram APP_WHATSAPP).
 *
 * Guardas iguais às de receberEntrada (chave própria desligada, contato fora da lista, empresa suspensa ou sem o recurso:
 * confirma sem gravar) e exige a 082 (fonte, hashes e corte): sem ela, confirma sem gravar nada (R3-4).
 *
 * Travas: empresa (FOR SHARE, R1-3 e R2-2: a mesma ordem da exclusão e da retenção; sem ela, a chave estrangeira do INSERT
 * esperaria a empresa travada pela exclusão a pedido, que espera a conversa: deadlock; FOR SHARE, e não FOR KEY SHARE,
 * para que uma suspensão (UPDATE comum de status) espere o eco terminar e o ATIVA lido valha até o commit) → conexão do número (FOR SHARE,
 * R1-1: o número precisa ser da empresa, CONFIGURADO, no instante da gravação; uma desconexão em curso termina antes e o
 * eco é descartado) → provedor (R5-2) → contato → conversa FOR UPDATE. Depois delas, UMA instrução com CTEs MATERIALIZED
 * que leem clock_timestamp() uma vez e decidem (requisito 1 da Astra r6):
 *  - fora da janela de JANELA_ECO_DIAS (igualdade exata incluída), adiantado além de DESVIO_FUTURO_MS (R1-2) ou já visto
 *    (hash eco: ou mensagem da conversa): NADA;
 *  - conversa existente e sem corte posterior ao eco (excluido_em >= t_eco - MARGEM_CORTE_MS): MENSAGEM;
 *  - sem conversa, ou com corte: SO_HASH (o hash eco: impede que um retry entre numa conversa recriada, R3-2/R5-1).
 * Premissa declarada (R5-2): o id da Meta é único por mensagem. Defesa: id que já é de uma saída da API não grava nada.
 */
export async function receberEco(eco: Eco, opcoes: { empresa?: string; numero?: { phoneNumberId: string; wabaId: string }; env?: NodeJS.ProcessEnv } = {}): Promise<DecisaoEco> {
  if (!ecosMetaAtivos(opcoes.env)) return 'NADA';
  const empresa = opcoes.empresa, numero = opcoes.numero;
  if (!empresa || !numero || !/^[0-9]{1,32}$/.test(numero.phoneNumberId) || !/^[0-9]{1,32}$/.test(numero.wabaId)) return 'NADA';
  if (typeof eco.id !== 'string' || !eco.id.length || eco.id.length > 512 || eco.id.includes('\u0000')) return 'NADA';
  if (!/^\d{8,15}$/.test(eco.contato) || !contatoPermitido(eco.contato)) return 'NADA';
  if (eco.texto !== null && (typeof eco.texto !== 'string' || eco.texto.length > 4000)) return 'NADA';
  // R1-4: defesa além do parser. U+0000 no corpo = conteúdo sem texto (o PostgreSQL recusaria o parâmetro).
  if (eco.texto?.includes('\u0000')) eco = { ...eco, texto: null };
  // Atalho só para não abrir a transação: a decisão que vale é a do banco, depois das travas (JANELA_ECO_DIAS).
  if (!Number.isSafeInteger(eco.timestamp) || eco.timestamp < 0 || eco.timestamp < Date.now() - JANELA_REENTREGA_DIAS * 86_400_000) return 'NADA';
  const ambiente = ambienteAtendimento();
  return withTransaction(async (tx): Promise<DecisaoEco> => {
    if (!(await temControlesPrivacidade(tx))) return 'NADA';
    if (!(await tx.query("SELECT id FROM empresas WHERE id=$1 AND status='ATIVA' FOR SHARE", [empresa])).rows.length) return 'NADA';
    if (!(await empresaOperaAtendimento(tx, empresa, { piloto: pilotoOpcional(empresaPiloto), ambiente }))) return 'NADA';
    if (!(await tx.query("SELECT 1 FROM whatsapp_conexoes WHERE ambiente=$1 AND empresa_id=$2::uuid AND phone_number_id=$3 AND waba_id=$4 AND status='CONFIGURADA' FOR SHARE",
      [ambiente === 'production' ? 'PRODUCTION' : 'STAGING', empresa, numero.phoneNumberId, numero.wabaId])).rows.length) return 'NADA';
    await travarProvedor(tx, ambiente, eco.id);
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`wa:${ambiente}:${empresa}:${eco.contato}`]);
    // R2-1: a colisão com uma saída da API só é marcada se o eco estiver DENTRO da janela (decidida na CTE abaixo); um eco
    // fora dela (atrasado ou adiantado) não pode bloquear o status legítimo dessa saída.
    const colide = (await saidasDoIdentificador(tx, ambiente, eco.id)).length > 0;
    const conversa = (await tx.query<{ id: string; versao: string; estado: Conversa['estado'] }>('SELECT id,versao,estado FROM whatsapp_atendimento_conversas WHERE empresa_id=$1 AND ambiente=$2 AND contato=$3 FOR UPDATE',
      [empresa, ambiente, eco.contato])).rows[0] ?? null;
    const r = (await tx.query<{ decisao: DecisaoEco | 'COLISAO'; mensagens: number; hashes: number }>(`WITH relogio AS MATERIALIZED (
        SELECT clock_timestamp() AS agora, to_timestamp($5::bigint / 1000.0) AS t),
      d AS MATERIALIZED (
        SELECT r.agora, r.t,
          (r.t > r.agora - make_interval(days => $9::int) AND r.t <= r.agora + make_interval(secs => $12::double precision / 1000.0)) AS dentro_da_janela,
          EXISTS (SELECT 1 FROM whatsapp_atendimento_eventos_excluidos x WHERE x.empresa_id=$1 AND x.ambiente=$2 AND x.provedor='GUPSHUP' AND x.evento_sha256=$8
            AND x.excluido_em >= r.t - make_interval(secs => $10::double precision / 1000.0)) AS cortado,
          EXISTS (SELECT 1 FROM whatsapp_atendimento_eventos_excluidos x WHERE x.empresa_id=$1 AND x.ambiente=$2 AND x.provedor='GUPSHUP' AND x.evento_sha256=$7) AS hash_existente,
          ($3::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM whatsapp_atendimento_mensagens m WHERE m.conversa_id=$3::uuid AND m.empresa_id=$1 AND m.ambiente=$2
            AND m.fonte->>'tipo'='APP_WHATSAPP' AND m.fonte->>'id'=$4)) AS duplicado
        FROM relogio r),
      decisao AS MATERIALIZED (
        SELECT d.*, CASE WHEN NOT d.dentro_da_janela THEN 'NADA' WHEN $13::boolean THEN 'COLISAO' WHEN d.hash_existente OR d.duplicado THEN 'NADA'
          WHEN $3::uuid IS NOT NULL AND NOT d.cortado THEN 'MENSAGEM' ELSE 'SO_HASH' END AS decisao FROM d),
      mensagem AS (
        INSERT INTO whatsapp_atendimento_mensagens(conversa_id,empresa_id,ambiente,direcao,texto,estado,versao_conversa,criada_em,fonte)
        SELECT $3::uuid,$1,$2,'SAIDA',$6,'ENTREGUE',$11::bigint,LEAST(decisao.t, decisao.agora),jsonb_build_object('tipo','APP_WHATSAPP','id',$4::text)
        FROM decisao WHERE decisao.decisao='MENSAGEM' RETURNING 1),
      hash AS (
        INSERT INTO whatsapp_atendimento_eventos_excluidos(empresa_id,ambiente,provedor,evento_sha256)
        SELECT $1,$2,'GUPSHUP',$7 FROM decisao WHERE decisao.decisao='SO_HASH' ON CONFLICT DO NOTHING RETURNING 1)
      SELECT decisao.decisao, (SELECT count(*)::int FROM mensagem) AS mensagens, (SELECT count(*)::int FROM hash) AS hashes FROM decisao`,
      [empresa, ambiente, conversa?.id ?? null, eco.id, eco.timestamp, eco.texto, hashEco(eco.id), hashCorte(eco.contato), JANELA_ECO_DIAS, MARGEM_CORTE_MS, conversa?.versao ?? 0, DESVIO_FUTURO_MS, colide])).rows[0];
    if (r.decisao === 'COLISAO') { await marcarEcoComIdDeSaida(tx, ambiente, eco.id); return 'NADA'; }
    if (r.decisao === 'MENSAGEM' && conversa) await calarPeloCelular(tx, empresa, ambiente, conversa);
    return r.decisao;
  });
}

/**
 * F3 do Essencial: a equipe acabou de responder pelo celular. A versão nova invalida a resposta automática em preparo ou na
 * fila (mensagemAindaValida); a que já está no provedor não volta. As entradas na fila viram só histórico. SKIP LOCKED, como
 * no encerramento: a que o worker segura agora é tratada por ele ao revalidar. Eco antigo, fora do período: nada muda.
 */
async function calarPeloCelular(tx: DbExecutor, empresa: string, ambiente: string, conversa: { id: string; estado: Conversa['estado'] }) {
  if (conversa.estado !== 'IA' && conversa.estado !== 'AGUARDANDO_HUMANO') return;
  if (!(await silencioPeloCelular(tx, conversa.id, await configuracao(tx, empresa)))) return;
  await tx.query('UPDATE whatsapp_atendimento_conversas SET versao=versao+1 WHERE id=$1', [conversa.id]);
  await tx.query(`UPDATE whatsapp_atendimento_mensagens SET estado='PROCESSADA' WHERE id IN (SELECT id FROM whatsapp_atendimento_mensagens
    WHERE conversa_id=$1 AND empresa_id=$2 AND ambiente=$3 AND direcao='ENTRADA' AND estado='PENDENTE' FOR UPDATE SKIP LOCKED)`, [conversa.id, empresa, ambiente]);
}

/**
 * Pesquisa de satisfação (110, plano M3): PARAR — na recepção ou reconhecido pelo worker (Wall-e ou modelo) — suprime só o
 * WhatsApp das pesquisas pendentes dos clientes com este número (o e-mail continua), na MESMA transação que grava o
 * bloqueio. Otimização: o despacho revalida o bloqueio da conversa de qualquer forma (número sem cliente hoje, ou
 * vinculado depois, fica bloqueado pela conversa).
 */
export async function suprimirPesquisasDoContato(tx: DbExecutor, empresa: string, contato: string) {
  if (!(await pesquisaInstalada(tx))) return;
  for (const clienteId of await clientesDoNumero(tx, empresa, contato)) {
    await suprimirPesquisas(tx, empresa, clienteId, { canal: 'WHATSAPP', motivo: 'PARAR', aindaElegivel: async () => (await elegivelParaMensagem(tx, empresa, clienteId, 'PESQUISA')).ok });
  }
}

/** Status sem mensagem correspondente (ex.: OTP do mesmo app, envio que nunca retornou) expira neste prazo. */
export const RETENCAO_STATUS_HORAS = 24;
/** Status é correlacionado só ao envio da empresa piloto; não registra payload ou reason externos. */
export async function receberStatus(raw: unknown) {
  const e = raw as { payload?: { id?: unknown; type?: unknown; gsId?: unknown } };
  const payload = e?.payload;
  const id = typeof payload?.gsId === 'string' ? payload.gsId : payload?.id;
  if (typeof id !== 'string' || !id.length || id.length > 512) return;
  if (!['delivered','read','failed'].includes(String(payload?.type))) return;
  // F2 (revisão da E-ME1): sem piloto (MULTI, ou depois do rollback sem piloto configurada) o status ainda procura a saída;
  // só o buffer de status antecipado precisa de uma dona.
  await registrarStatus(pilotoOpcional(empresaPiloto), id, payload?.type === 'failed' ? 'FALHOU' : 'ENTREGUE');
}
/**
 * Status de envio (Gupshup: a piloto; Meta: a dona ATUAL do número conectado). E-ME1 (§5), em qualquer modo: sob a trava
 * por identificador, a SAÍDA com o identificador neste ambiente é procurada primeiro, em todas as empresas:
 *  - exatamente uma: o status vai para o buffer da empresa DESSA saída e é correlacionado (número trocado de dono depois
 *    do envio não desvia o status);
 *  - mais de uma: anomalia + marca de colisão; nada é aplicado nem guardado;
 *  - nenhuma: buffer da dona atual do número (o callback pode chegar antes do retorno do POST). Sem dona atual (número
 *    desconectado, Gupshup sem piloto): nada a guardar.
 * F2 (revisão da E-ME1): a dona atual só é usada para o buffer; status de saída já existente nunca depende da conexão.
 */
export async function registrarStatus(empresaDoNumero: string | null, id: string, estado: 'ENTREGUE' | 'FALHOU') {
  const ambiente = ambienteAtendimento();
  await withTransaction(async tx => {
    await travarProvedor(tx, ambiente, id);
    const saidas = await saidasDoIdentificador(tx, ambiente, id);
    if (saidas.length > 1) { await identificadorUnico(tx, ambiente, id); return; }
    const empresa = saidas[0]?.empresa_id ?? empresaDoNumero;
    if (!empresa) return;
    // Persistir antes da correlação: o callback pode chegar antes do retorno do POST de envio.
    await tx.query(`INSERT INTO whatsapp_atendimento_status(empresa_id,ambiente,provedor_id,estado) VALUES($1,$2,$3,$4) ON CONFLICT(empresa_id,ambiente,provedor_id) DO UPDATE SET estado=CASE WHEN whatsapp_atendimento_status.estado='ENTREGUE' THEN 'ENTREGUE' ELSE EXCLUDED.estado END`, [empresa,ambiente,id,estado]);
    await correlacionarStatus(tx, empresa, ambiente, id);
  });
  // Retenção também com só a recepção ligada (o processador pode estar desligado): status de OTP não se acumulam.
  // Falha na limpeza não recusa o evento já gravado.
  await limparStatusExpirados().catch(() => {});
}

/**
 * Aplica o status guardado à mensagem com o mesmo identificador e apaga a linha: só os sem correspondência ficam.
 * Chamado pelo callback (receberStatus) e pelo worker logo depois do retorno do POST (status que chegou antes): os dois
 * caminhos tratam a falha assíncrona do mesmo jeito (M2, revisão de 5699dfc).
 */
export async function correlacionarStatus(tx: DbExecutor, empresa: string, ambiente: string, provedorId: string) {
  // E-ME1 (§5): sob a trava por identificador (reentrante na mesma transação), marca de colisão vigente ou mais de uma
  // saída com o identificador no ambiente: nada é aplicado (o status fica no buffer até expirar).
  await travarProvedor(tx, ambiente, provedorId);
  if (!(await identificadorUnico(tx, ambiente, provedorId))) return;
  const aplicadas = (await tx.query<{ id: string; estado: string }>("UPDATE whatsapp_atendimento_mensagens m SET estado=s.estado FROM whatsapp_atendimento_status s WHERE m.empresa_id=s.empresa_id AND m.ambiente=s.ambiente AND m.provedor_id=s.provedor_id AND m.empresa_id=$1 AND m.ambiente=$2 AND m.provedor_id=$3 AND m.estado IN ('SUBMETIDA','INCERTO','FALHOU') RETURNING m.id, m.estado", [empresa, ambiente, provedorId])).rows;
  await tx.query('DELETE FROM whatsapp_atendimento_status s USING whatsapp_atendimento_mensagens m WHERE s.empresa_id=$1 AND s.ambiente=$2 AND s.provedor_id=$3 AND m.empresa_id=s.empresa_id AND m.ambiente=s.ambiente AND m.provedor_id=s.provedor_id', [empresa, ambiente, provedorId]);
  // O provedor aceitou e depois informou falha: o cliente não recebeu esta parte. Mesmo tratamento da recusa síncrona.
  const falhas = aplicadas.filter((m) => m.estado === 'FALHOU');
  if (falhas.length && await temControlesPrivacidade(tx)) {
    for (const f of falhas) {
      const saida = (await tx.query<SaidaQueFalhou>('SELECT id,conversa_id,empresa_id,ambiente,origem_grupo_id,midia_pronta_id,autor_usuario_id FROM whatsapp_atendimento_mensagens WHERE id=$1 AND empresa_id=$2 AND ambiente=$3', [f.id, empresa, ambiente])).rows[0];
      if (saida) await tratarSaidaQueFalhou(tx, saida, { certamenteNaoSaiu: true });
    }
  }
}
export type SaidaQueFalhou = { id: string; conversa_id: string; empresa_id: string; ambiente: string; origem_grupo_id?: string | null; midia_pronta_id?: string | null; autor_usuario_id: string | null };
/**
 * Saída que falhou (recusa síncrona, resultado incerto ou "failed" do provedor depois de aceitar, antes ou depois do
 * retorno do POST) — M3 (revisão de 69dc301) e M2 (revisão de 5699dfc). O provedor não envia um grupo de forma atômica:
 *  - as irmãs do mesmo grupo ainda na fila (PENDENTE, ou PROCESSANDO reservada mas não segura pelo worker) são canceladas
 *    com motivo GRUPO_INCOMPLETO; a que o worker segura agora (SKIP LOCKED) é recusada por ele mesmo, que confere o grupo
 *    antes de marcar ENVIANDO. Irmã em ENVIANDO, SUBMETIDA, ENTREGUE ou INCERTO é preservada: o envio iniciado não é
 *    recolhido, e INCERTO nunca é reenviado;
 *  - os materiais que certamente não chegaram saem da memória de envio do Wall-e;
 *  - saída automática: a conversa vai para a equipe (estado IA → AGUARDANDO_HUMANO). Saída do atendente: só o estado.
 * Ordem de travas: a saída (já travada por quem chama) → conversa → irmãs (SKIP LOCKED). A reserva do worker também
 * trava mensagem → conversa; o envio trava conversa → a própria saída e nunca espera a saída que falhou: sem ciclo.
 * Idempotente. Só com a 082 (grupo e motivo).
 * F8 (revisão da E-ME1, §7): conversa, irmãs do grupo e memória sempre filtradas pela empresa e pelo ambiente DA SAÍDA. As
 * FKs de grupo não são compostas; uma referência cruzada que o schema aceite nunca cancela nem altera outra empresa.
 */
export async function tratarSaidaQueFalhou(tx: DbExecutor, saida: SaidaQueFalhou, opcoes: { certamenteNaoSaiu: boolean; encaminhar?: boolean; versaoEsperada?: string | number; causa?: CausaSilencio }) {
  const escopo = [saida.empresa_id, saida.ambiente];
  // Trava da conversa pelo id (mesma consulta e mesma ordem de travas de antes: a FK mensagem→conversa é composta, então é a
  // conversa da própria saída); em seguida o escopo é conferido sem trava nova. Fora do escopo: nada é tocado.
  await tx.query('SELECT id FROM whatsapp_atendimento_conversas WHERE id=$1 FOR UPDATE', [saida.conversa_id]);
  if (!(await tx.query('SELECT 1 FROM whatsapp_atendimento_conversas WHERE id=$1 AND empresa_id=$2 AND ambiente=$3', [saida.conversa_id, ...escopo])).rows.length) return { irmasCanceladas: 0 };
  const irmas = saida.origem_grupo_id ? (await tx.query<{ midia_pronta_id: string | null }>(`UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA',motivo_cancelamento='GRUPO_INCOMPLETO'
    WHERE id IN (SELECT id FROM whatsapp_atendimento_mensagens WHERE origem_grupo_id=$1 AND id<>$2 AND empresa_id=$3 AND ambiente=$4 AND conversa_id=$5 AND direcao='SAIDA' AND estado IN ('PENDENTE','PROCESSANDO') FOR UPDATE SKIP LOCKED)
    RETURNING midia_pronta_id`, [saida.origem_grupo_id, saida.id, ...escopo, saida.conversa_id])).rows : [];
  const prontas = [...irmas.map((x) => x.midia_pronta_id), opcoes.certamenteNaoSaiu ? saida.midia_pronta_id ?? null : null].filter((x): x is string => !!x);
  if (prontas.length) await tx.query(`UPDATE whatsapp_atendimento_conversas SET contexto=jsonb_set(contexto,'{enviados}',COALESCE((SELECT jsonb_agg(e) FROM jsonb_array_elements(contexto->'enviados') e
    WHERE NOT (e->>'prontaId' = ANY($2::text[]))),'[]'::jsonb)) WHERE id=$1 AND empresa_id=$3 AND ambiente=$4 AND jsonb_typeof(contexto->'enviados')='array'`, [saida.conversa_id, prontas, ...escopo]);
  // Termos 2026-11-25 (Astra r3): quem chama pode pedir para só cancelar (encaminhar=false), quando a saída já não vale para
  // a versão atual da conversa; o padrão (encaminhar ausente) mantém o comportamento de antes. Astra r4 (P3): com
  // versaoEsperada, o encaminhamento só acontece se a conversa ainda estiver nessa versão (sem ela, nenhuma condição nova).
  const com082 = await tem082(tx), valores = [saida.conversa_id, ...escopo, opcoes.versaoEsperada ?? null];
  if (!saida.autor_usuario_id && opcoes.encaminhar !== false) await tx.query(`UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'${marcaNaFila(com082, "'AGUARDANDO_HUMANO'", null, '$5::text')},versao=versao+1,atualizada_em=clock_timestamp() WHERE id=$1 AND empresa_id=$2 AND ambiente=$3 AND estado='IA' AND ($4::bigint IS NULL OR versao=$4::bigint)`,
    com082 ? [...valores, opcoes.causa ?? (opcoes.certamenteNaoSaiu ? 'ENVIO_FALHOU' : 'ENVIO_INCERTO')] : valores);
  return { irmasCanceladas: irmas.length };
}
/**
 * Toda entrada da tela passa por aqui: primeiro a empresa ativa da sessão (só existe com a 063 do painel; sem ela,
 * comportamento anterior), depois a prova do tenant no banco. Sem vínculo ativo na piloto = sem acesso (403).
 * Sem escolha explícita, como no painel: uma única empresa ativa vale como a atual; mais de uma = seleção pendente.
 */
const EMPRESAS_ATIVAS_DO_USUARIO = `SELECT count(*) AS n FROM memberships m JOIN empresas e ON e.id = m.empresa_id
  WHERE m.usuario_id = $1::uuid AND m.status = 'ATIVA' AND e.status = 'ATIVA'`;
/** O que o atendimento usa da prova: vale para a travada e para a de leitura. */
type TenantDaTela = Pick<TenantComprovado, 'empresaComprovada' | 'papelAtual'>;
/** Classifica o erro da prova e sempre lança. `leitor`: onde contar os vínculos, só chamado na recusa do tenant. */
type Recusar = (leitor: () => DbExecutor, erro: unknown) => Promise<never>;
type AbrirNoTenant = <T>(sessao: SessaoParaTenant, empresa: string | null, work: (tx: DbExecutor, tenant: TenantDaTela) => Promise<T>, recusar: Recusar) => Promise<T>;
/** Travada: a recusa é classificada depois do ROLLBACK, numa consulta própria. */
const abrirTravada: AbrirNoTenant = async (sessao, empresa, work, recusar) => {
  try { return await withTenantTransaction(sessao, empresa, work); }
  catch (erro) { return recusar(db, erro); }
};
async function naEmpresaDoAtendimento<T>(sessao: SessaoParaTenant, work: (tx: DbExecutor, tenant: TenantDaTela) => Promise<T>, abrir: AbrirNoTenant = abrirTravada) {
  // E-ME1 (§2.2/§6.9; F3 da revisão): em QUALQUER modo a tela abre na empresa ATIVA da sessão (a mesma prova de tenant do
  // painel e da privacidade). Ler o próprio histórico nunca depende do modo; agir passa por exigirOperacao/exigirEscrita.
  // Só a sessão sem o campo da 063 (anterior ao seletor de empresa) continua presa à piloto no modo PILOTO, como antes.
  const ativa = (sessao as { empresa_ativa_id?: unknown }).empresa_ativa_id;
  const tem063 = Object.prototype.hasOwnProperty.call(sessao, 'empresa_ativa_id') && ativa !== undefined;
  const piloto = !tem063 && chaveMultiempresa() !== 'MULTI' ? empresaPiloto() : null;
  const situacao = tem063 && (ativa === null || ativa === '') ? 'SEM_ESCOLHA' : 'SESSAO';
  return abrir(sessao, piloto, async (tx, tenant) => {
    if (situacao === 'SEM_ESCOLHA') {
      const ativas = Number((await tx.query<{ n: string }>(EMPRESAS_ATIVAS_DO_USUARIO, [sessao.usuario_id])).rows[0]?.n ?? 0);
      if (ativas !== 1) throw new Error('ATENDIMENTO_EMPRESA_NAO_SELECIONADA');
    }
    return work(tx, tenant);
  }, async (leitor, erro) => {
    if ((erro as { code?: unknown })?.code !== 'TENANT_NAO_COMPROVADO') throw erro;
    // Com a 063 e sem escolha explícita, o provarTenant do painel já recusa quem tem mais de uma empresa ativa: isso é
    // seleção pendente (a tela orienta a escolher), não falta de acesso. Só a contagem de vínculos é lida.
    if (situacao === 'SEM_ESCOLHA') {
      const ativas = Number((await leitor().query<{ n: string }>(EMPRESAS_ATIVAS_DO_USUARIO, [sessao.usuario_id])).rows[0]?.n ?? 0);
      if (ativas > 1) throw new Error('ATENDIMENTO_EMPRESA_NAO_SELECIONADA');
    }
    throw new Error('ATENDIMENTO_SEM_ACESSO');
  });
}
/**
 * Ações que ligam, respondem ou enfileiram (§3): a piloto como antes; outra empresa só no MULTI com C2 e C4 (F4: ligar
 * também exige a conexão). Encerrar e assumir nunca dependem disto (tirar a automação sempre pode).
 */
async function exigirOperacao(tx: DbExecutor, empresa: string, ambiente: string) {
  let opera: boolean;
  try { opera = await empresaOperaAtendimento(tx, empresa, { piloto: pilotoOpcional(empresaPiloto), ambiente }); }
  catch { throw new Error('ATENDIMENTO_INDISPONIVEL'); }
  if (!opera) throw new Error('ATENDIMENTO_RECURSO_NAO_INCLUIDO');
}
/**
 * F4 (revisão da E-ME1): salvar configuração (mesmo desligada) e escrever na biblioteca. A piloto como antes; outra
 * empresa só com o modo efetivo MULTI. Com a chave ligada e a 117 ausente (PILOTO efetivo), B não configura nada.
 */
export async function exigirEscritaAtendimento(tx: DbExecutor, empresa: string) {
  let permitida: boolean;
  try { permitida = await escritaPermitida(tx, empresa, { piloto: pilotoOpcional(empresaPiloto) }); }
  catch { throw new Error('ATENDIMENTO_INDISPONIVEL'); }
  if (!permitida) throw new Error('ATENDIMENTO_RECURSO_NAO_INCLUIDO');
}
type TrabalhoDoAtendimento<T> = (tx: DbExecutor, empresaId: string, papel: string) => Promise<T>;
export type AcessoAtendimento = <T>(sessao: SessaoParaTenant, work: TrabalhoDoAtendimento<T>) => Promise<T>;
/** Papel conferido na empresa comprovada, igual com a prova travada e com a de leitura. */
function comPapelDoAtendimento<T>(work: TrabalhoDoAtendimento<T>) {
  return async (tx: DbExecutor, tenant: TenantDaTela) => {
    if (!['ADMINISTRATIVO','REPRESENTANTE_AUTORIZADO'].includes(tenant.papelAtual)) throw new Error('ATENDIMENTO_ACESSO_NEGADO');
    return work(tx, tenant.empresaComprovada, tenant.papelAtual);
  };
}
export async function acessoAtendimento<T>(sessao: SessaoParaTenant, work: TrabalhoDoAtendimento<T>) {
  return naEmpresaDoAtendimento(sessao, comPapelDoAtendimento(work));
}
/**
 * Abre a leitura sem travas (withTenantLeitura com o token da requisição). O tipo não aceita a transação travada. A recusa é
 * classificada na mesma transação: prova e contagem de vínculos veem o mesmo instantâneo.
 */
export type AbrirLeituraNoTenant = <T>(sessao: SessaoParaTenant, empresa: string | null, work: (tx: DbExecutor, tenant: TenantLido) => Promise<T>, recusar: Recusar) => Promise<T>;
/**
 * O mesmo acesso, com as mesmas recusas, na transação de leitura sem travas: SÓ para o GET da tela (listarAtendimento e
 * estadoWallE). Quem grava ou enfileira segue em acessoAtendimento. A leitura chega pronta da rota: este módulo não
 * importa a sessão administrativa.
 */
export function acessoAtendimentoLeitura(abrir: AbrirLeituraNoTenant): AcessoAtendimento {
  return (sessao, work) => naEmpresaDoAtendimento(sessao, comPapelDoAtendimento(work), abrir);
}
/** Conversa pedida na tela: só um uuid entra no ORDER BY; o resto vira null (nenhuma conversa é puxada). */
export function conversaAberta(conversaId?: string | null): string | null {
  return conversaId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(conversaId) ? conversaId : null;
}
export async function listarAtendimento(sessao: SessaoParaTenant, conversaPedida?: string, acesso: AcessoAtendimento = acessoAtendimento) {
  // r3 (P3): id fora do formato de uuid vale como nenhuma conversa, na lista e nas mensagens (sem erro 22P02 no banco).
  const conversaId = conversaAberta(conversaPedida);
  return acesso(sessao, async (tx, empresa, papel) => {
    const ambiente = ambienteAtendimento();
    const nomePerfil = await temNomePerfil(tx);
    const funil = await tem132(tx);
    const r082 = await tem082(tx);
    // Nome do responsável só quando ele tem vínculo ativo com a mesma empresa (o mesmo critério do envio humano).
    // Cadastro: clientes DESTA empresa, não mesclados, com o número no telefone ou no WhatsApp, com e sem o 55 (mesma
    // regra de buscarClientesPorContatoExato + variantesTelefone). Com mais de um, só a quantidade: nenhum é escolhido.
    const conversas = (await tx.query<LinhaConversa>(`SELECT c.id,c.empresa_id,c.ambiente,c.contato,right(c.contato,4) AS contato_final,c.estado,c.responsavel_id,c.nao_contatar,c.versao,c.ultima_entrada_em,c.atualizada_em,c.interesse,u.nome AS responsavel_nome,
        ${nomePerfil ? 'c.nome_perfil' : 'NULL::text'} AS nome_perfil,${funil ? FUNIL_SQL : 'false'} AS funil,cad.clientes,cad.cliente_nome${r082 ? SILENCIO_SQL : ''} FROM whatsapp_atendimento_conversas c
      LEFT JOIN usuarios_administrativos u ON u.id=c.responsavel_id AND EXISTS(SELECT 1 FROM memberships m WHERE m.usuario_id=u.id AND m.empresa_id=c.empresa_id AND m.status='ATIVA')
      CROSS JOIN LATERAL (SELECT CASE WHEN c.contato LIKE '55%' AND length(c.contato) IN (12,13) THEN substr(c.contato,3) END AS sem55) v
      CROSS JOIN LATERAL (SELECT count(*)::int AS clientes, CASE WHEN count(*)=1 THEN max(cl.nome_completo) END AS cliente_nome FROM clientes cl
        WHERE cl.empresa_id=c.empresa_id AND cl.status<>'MESCLADO' AND (cl.telefone IN (c.contato,v.sem55) OR cl.whatsapp IN (c.contato,v.sem55))) cad
      WHERE c.empresa_id=$1 AND c.ambiente=$2 ORDER BY (c.id IS NOT DISTINCT FROM $3::uuid) DESC,c.atualizada_em DESC LIMIT 100`, [empresa, ambiente, conversaId])).rows
      // Wall-e 1a r2: a conversa pedida (link "Ver conversa" do funil) entra mesmo fora das 100 mais recentes; a ordem da tela segue a de antes.
      .sort((a, b) => new Date(b.atualizada_em as never).getTime() - new Date(a.atualizada_em as never).getTime());
    const midia = await temMidia(tx);
    // Com a 082: nome do arquivo próprio e o caminho público (token) para conferir; várias saídas da mesma entrada na ordem.
    const colunasMidia = r082 ? `m.midia_tipo,m.midia_url,m.midia_nome,m.ordem,a.id AS arquivo_id,a.token AS arquivo_token${(await temControlesPrivacidade(tx)) ? ',m.motivo_cancelamento' : ''}`
      : midia ? 'm.midia_tipo,m.midia_url' : 'NULL::text AS midia_tipo,NULL::text AS midia_url';
    // D3: arquivo revogado/vencido não tem mais caminho (o registro da mensagem fica, sem o link).
    const juntaArquivo = r082 ? ` LEFT JOIN whatsapp_atendimento_arquivos a ON a.id=m.midia_arquivo_id AND a.empresa_id=m.empresa_id AND a.ambiente=m.ambiente AND ${ARQUIVO_DISPONIVEL_SQL}` : '';
    // Ecos (F1, R3-4): `fonte` só existe com a 082; só a origem do app sai para a tela (as outras fontes não).
    const colunaOrigem = r082 ? "CASE WHEN m.fonte->>'tipo'='APP_WHATSAPP' THEN 'APP_WHATSAPP' END AS origem" : 'NULL::text AS origem';
    // Wall-e A1: só a marca da transcrição sai para a tela (nunca o id da mídia); sem a 144, nenhuma mensagem é marcada.
    const colunaTranscrita = (await tem144(tx)) ? "m.texto_origem IS NOT DISTINCT FROM 'TRANSCRICAO_AUDIO' AS transcrita" : 'false AS transcrita';
    type LinhaMensagem = MensagemLista & { arquivo_id?: string | null; arquivo_token?: string | null };
    const mensagens = conversaId ? (await tx.query<LinhaMensagem>(`SELECT m.id,m.conversa_id,m.direcao,m.texto,m.estado,m.criada_em,m.autor_usuario_id IS NOT NULL AS humana,${colunaOrigem},${colunaTranscrita},${colunasMidia} FROM whatsapp_atendimento_mensagens m${juntaArquivo}
      WHERE m.empresa_id=$1 AND m.ambiente=$2 AND m.conversa_id=$3 ORDER BY m.criada_em DESC,${r082 ? 'm.ordem DESC,' : ''}m.id DESC LIMIT 100`, [empresa, ambiente, conversaId])).rows.reverse()
      .map(({ arquivo_id, arquivo_token, ...m }): MensagemLista => (r082 ? { ...m, midia_caminho: arquivo_id && arquivo_token && m.midia_nome ? caminhoPublicoArquivo(arquivo_id, arquivo_token, m.midia_nome) : null } : m)) : [];
    // 162: de onde a pessoa chegou, com ou sem negociação aberta.
    const origem = conversaId ? await chegadaDaConversa(tx, empresa, ambiente, conversaId) : null;
    const chegada = origem && conversaId ? { ...origem, conversaId } : null;
    const canal: EstadoCanal = { ambiente, receptor: receptorDoNumero(), recepcao: recepcaoAtiva(), envio: atendimentoAtivo() };
    const config = await configuracao(tx, empresa), dias = diasDeSilencio(config), agora = new Date();
    const lista: ConversaLista[] = conversas.map(({ clientes, cliente_nome, sil_motivos, sil_origem, sil_limite, sil_causa, sil_pausa, sil_vencida, sil_celular, ...c }) => ({ ...c, versao: Number(c.versao), cadastro: situacaoCadastro(Number(clientes ?? 0), cliente_nome),
      silencio: r082 ? { ...lerSinalSilencio({ motivos: sil_motivos, origem: sil_origem, limite: sil_limite, causa: sil_causa, pausa: sil_pausa, vencida: sil_vencida }), celular: periodoDeSilencio(sil_celular, dias, agora) } : null }));
    // F2 do Essencial: medidor do mês (null para a piloto e sem a 135) e, só se há áudio parado, se o plano lê áudio.
    const uso: UsoDoMes | null = contaNoTeto(empresa, pilotoOpcional(empresaPiloto)) ? await semDerrubar(tx, () => usoDoMes(tx, empresa, ambiente, r082)) : null;
    const audioNoPlano = lista.some(c => c.silencio?.origem === 'AUDIO_NAO_TRANSCRITO') ? await semDerrubar(tx, () => direitoAudioAtendimento(tx, empresa)) : null;
    // E-ME1: outra empresa só vê a automação disponível quando opera (MULTI + C2 + C4); leitura que falhou = indisponível.
    const opera = await empresaOperaAtendimento(tx, empresa, { piloto: pilotoOpcional(empresaPiloto), ambiente }).catch(() => false);
    return { conversas: lista, mensagens, chegada, usuarioId: sessao.usuario_id, configuracao: config, automacaoDisponivel: atendimentoAtivo() && opera, canal, uso, audioNoPlano, podeConfigurar: papel === 'REPRESENTANTE_AUTORIZADO' };
  });
}
/**
 * `prontaMidiaId` + `prontaVersao` (só em "enviar"): foto/vídeo de uma mensagem pronta da empresa, na versão vista na
 * prévia. A URL é lida do banco aqui; a tela manda só o id, a versão e a legenda (texto, opcional, até 1024). A saída
 * guarda a origem (pronta e versão). Janela de 24 h, PARAR, responsável e chaves valem igual.
 */
export async function controlarAtendimento(sessao: SessaoParaTenant, pedido: { acao: 'assumir' | 'retomar' | 'encerrar' | 'enviar'; conversaId: string; texto?: string; versao: number; prontaMidiaId?: string; prontaVersao?: number }) {
  return acessoAtendimento(sessao, async (tx, empresa) => {
    const ambiente = ambienteAtendimento();
    const conversa = (await tx.query<Conversa>('SELECT * FROM whatsapp_atendimento_conversas WHERE id=$1 AND empresa_id=$2 AND ambiente=$3 FOR UPDATE', [pedido.conversaId, empresa, ambiente])).rows[0];
    if (!conversa) throw new Error('ATENDIMENTO_NAO_ENCONTRADO');
    if (Number(conversa.versao) !== pedido.versao) throw new Error('ATENDIMENTO_DESATUALIZADO');
    if (conversa.nao_contatar && pedido.acao !== 'encerrar') throw new Error('ATENDIMENTO_CONTATO_BLOQUEADO');
    if ((await tx.query("SELECT id FROM whatsapp_atendimento_mensagens WHERE conversa_id=$1 AND estado='ENVIANDO'", [conversa.id])).rows.length) throw new Error('ATENDIMENTO_ENVIO_EM_ANDAMENTO');
    const canceladas = { entradas: 0, saidas: 0 };
    if (pedido.acao === 'encerrar') {
      // Na MESMA transação do encerramento, sob a trava da conversa: entradas ainda sem resposta automática e saídas na
      // fila (automáticas ou do atendente) viram CANCELADA; o histórico fica. ENVIANDO já recusou acima (envio iniciado
      // não é cancelado). SKIP LOCKED evita espera cruzada com o worker, que trava a mensagem ANTES da conversa:
      // a linha que ele segura neste instante é PULADA aqui (não entra no contador) e é cancelada DEPOIS pelo próprio
      // worker, que espera esta transação terminar, revalida sob a trava da conversa, vê ENCERRADA e grava CANCELADA
      // (worker.ts: reserva, interpretação e envio). Evidência: encerrar-concorrencia.postgres.test.ts.
      for (const { direcao } of (await tx.query<{ direcao: string }>(`UPDATE whatsapp_atendimento_mensagens SET estado='CANCELADA' WHERE id IN (
        SELECT id FROM whatsapp_atendimento_mensagens WHERE conversa_id=$1 AND empresa_id=$2 AND ambiente=$3 AND estado IN ('PENDENTE','PROCESSANDO') FOR UPDATE SKIP LOCKED) RETURNING direcao`, [conversa.id, empresa, ambiente])).rows) {
        if (direcao === 'ENTRADA') canceladas.entradas++; else canceladas.saidas++;
      }
    }
    if (pedido.acao === 'enviar') {
      if (!atendimentoAtivo() || !(await configuracao(tx,empresa))?.ativo) throw new Error('ATENDIMENTO_AUTOMACAO_DESLIGADA');
      await exigirOperacao(tx, empresa, ambiente);
      if ((!pedido.texto && !pedido.prontaMidiaId) || conversa.estado !== 'HUMANO' || conversa.responsavel_id !== sessao.usuario_id) throw new Error('ATENDIMENTO_ASSUMA_ANTES_DE_ENVIAR');
      if (!janelaAberta(new Date(conversa.ultima_entrada_em), new Date())) throw new Error('ATENDIMENTO_JANELA_EXPIRADA');
      if (pedido.prontaMidiaId) {
        // Sem a versão revisada não há como provar que a mídia é a da prévia: recusa como alterada (revisar de novo).
        if (pedido.prontaVersao === undefined) throw new Error('ATENDIMENTO_PRONTA_MIDIA_ALTERADA');
        if (pedido.texto && pedido.texto.length > LIMITE_LEGENDA_ENVIO) throw new Error('ATENDIMENTO_LEGENDA_LONGA');
        const midia = await midiaDaPronta(tx, empresa, ambiente, pedido.prontaMidiaId, pedido.prontaVersao);
        if (midia.arquivo_id) await tx.query(`INSERT INTO whatsapp_atendimento_mensagens(conversa_id,empresa_id,ambiente,direcao,texto,estado,versao_conversa,autor_usuario_id,midia_tipo,midia_arquivo_id,midia_nome,midia_pronta_id,midia_pronta_versao,fonte) VALUES($1,$2,$3,'SAIDA',$4,'PENDENTE',$5,$6,$7,$8,$9,$10,$11,$12::jsonb)`,
          [conversa.id, empresa, ambiente, pedido.texto || null, Number(conversa.versao) + 1, sessao.usuario_id, midia.tipo, midia.arquivo_id, midia.nome, pedido.prontaMidiaId, midia.versao, JSON.stringify({ tipo: 'PRONTA', id: pedido.prontaMidiaId, versao: midia.versao, por: 'ATENDENTE' })]);
        else await tx.query(`INSERT INTO whatsapp_atendimento_mensagens(conversa_id,empresa_id,ambiente,direcao,texto,estado,versao_conversa,autor_usuario_id,midia_tipo,midia_url,midia_pronta_id,midia_pronta_versao) VALUES($1,$2,$3,'SAIDA',$4,'PENDENTE',$5,$6,$7,$8,$9,$10)`, [conversa.id, empresa, ambiente, pedido.texto || null, Number(conversa.versao) + 1, sessao.usuario_id, midia.tipo, midia.midia_url, pedido.prontaMidiaId, midia.versao]);
      } else await tx.query(`INSERT INTO whatsapp_atendimento_mensagens(conversa_id,empresa_id,ambiente,direcao,texto,estado,versao_conversa,autor_usuario_id) VALUES($1,$2,$3,'SAIDA',$4,'PENDENTE',$5,$6)`, [conversa.id, empresa, ambiente, pedido.texto, Number(conversa.versao) + 1,sessao.usuario_id]);
      // 3b (135): a resposta da equipe sai pelo mesmo número e conta para a Meta; soma sem limite (a equipe sempre responde).
      if (contaNoTeto(empresa, pilotoOpcional(empresaPiloto))) {
        let somado = null as ConsumoSomado | null;
        await reservarConsumo(tx, empresa, ambiente, 1, null, (c) => { somado = c; });
        await marcarAvisoLimite(tx, conversa.id, somado, 1, () => tem082(tx));
      }
    }
    const estado = pedido.acao === 'retomar' ? 'IA' : pedido.acao === 'encerrar' ? 'ENCERRADA' : 'HUMANO';
    if (pedido.acao === 'retomar' && (!atendimentoAtivo() || !(await configuracao(tx, empresa))?.ativo)) throw new Error('ATENDIMENTO_AUTOMACAO_DESLIGADA');
    if (pedido.acao === 'retomar') await exigirOperacao(tx, empresa, ambiente);
    // Rodada 22: o cliente pediu para parar (sem bloqueio definitivo): só a equipe responde, o Wall-e não volta.
    if (pedido.acao === 'retomar' && semAutomatico(conversa)) throw new Error('ATENDIMENTO_PAUSA_PEDIDA');
    await tx.query('UPDATE whatsapp_atendimento_conversas SET estado=$2,responsavel_id=$3,versao=versao+1,atualizada_em=clock_timestamp() WHERE id=$1', [conversa.id, estado, estado === 'HUMANO' ? sessao.usuario_id : null]);
    // Fatia 8: assumida, devolvida ao Wall-e ou encerrada, a conversa saiu da fila: a próxima passagem gera novo aviso.
    if (await tem082(tx)) await limparAvisoEquipe(tx, conversa.id);
    await tx.query('INSERT INTO whatsapp_atendimento_auditoria(empresa_id,ambiente,usuario_id,acao,conversa_id) VALUES($1,$2,$3,$4,$5)', [empresa, ambiente, sessao.usuario_id, pedido.acao, conversa.id]);
    return { canceladas };
  });
}
export async function salvarConfiguracao(sessao: SessaoParaTenant, valor: unknown) {
  // Acesso antes do conteúdo: empresa ativa, vínculo e papel são conferidos antes de validar a configuração enviada.
  return naEmpresaDoAtendimento(sessao, async (tx, tenant) => {
    if (tenant.papelAtual !== 'REPRESENTANTE_AUTORIZADO') throw new Error('ATENDIMENTO_ACESSO_NEGADO');
    // F4: salvar (mesmo desligada) exige o modo efetivo — autorização, conferida antes do conteúdo; ligar exige também
    // C2 + C4. Configurar desligado antes de conectar continua possível no MULTI.
    await exigirEscritaAtendimento(tx, tenant.empresaComprovada);
    const config = configuracaoSchema.parse(valor);
    // F3 do Essencial: o padrão nunca é gravado (o código anterior recusaria a chave se a versão voltasse).
    if (config.silencioCelularDias === DIAS_SILENCIO_PADRAO) delete config.silencioCelularDias;
    // Fatia 7 (Onda 2): pergunta nova ou alterada é o texto que será publicado (e vai ao modelo): sem marcador de dado
    // omitido nem dado pessoal que a máscara pegaria. Só a MESMA pergunta já salva (mesmo id e mesmo texto) continua
    // valendo como estava, e cada uma vale uma vez: copiar o texto antigo para outro id ou repetir o id não escapa.
    const salvas = new Map(((await configuracao(tx, tenant.empresaComprovada))?.perguntas ?? []).map((p) => [p.id, p.pergunta]));
    for (const p of config.perguntas) {
      const inalterada = salvas.get(p.id) === p.pergunta;
      salvas.delete(p.id);
      if (!inalterada && perguntaComDadoPessoal(p.pergunta)) throw new Error('ATENDIMENTO_PERGUNTA_DADO_PESSOAL');
    }
    // Fatia 8: só pessoas autorizadas da empresa recebem o aviso (de novo conferido a cada envio, aviso-equipe.ts).
    const emails = config.avisoEquipe?.emails ?? [];
    // Astra r2 (P2): sem a 082 não há onde gravar a marca do aviso; e-mails cadastrados nunca receberiam nada.
    if (emails.length && !(await tem082(tx))) throw new Error('ATENDIMENTO_AVISO_SEM_082');
    if (emails.length) {
      const autorizados = new Set(await destinatariosAutorizados(tx, tenant.empresaComprovada, emails));
      if (emails.some((e) => !autorizados.has(e))) throw new Error('ATENDIMENTO_AVISO_DESTINATARIO');
    }
    if (config.ativo && !atendimentoAtivo()) throw new Error('ATENDIMENTO_AUTOMACAO_DESLIGADA');
    if (config.ativo) await exigirOperacao(tx, tenant.empresaComprovada, ambienteAtendimento());
    await tx.query(`INSERT INTO whatsapp_atendimento_config(empresa_id,ambiente,configuracao) VALUES($1,$2,$3::jsonb) ON CONFLICT(empresa_id,ambiente) DO UPDATE SET configuracao=EXCLUDED.configuracao,atualizada_em=clock_timestamp()`, [tenant.empresaComprovada, ambienteAtendimento(), JSON.stringify(config)]);
    await tx.query('INSERT INTO whatsapp_atendimento_auditoria(empresa_id,ambiente,usuario_id,acao) VALUES($1,$2,$3,$4)', [tenant.empresaComprovada, ambienteAtendimento(), sessao.usuario_id, 'CONFIGURACAO_ATUALIZADA']);
  });
}
/**
 * Retenção: status sem correspondência por mais de 24 h é apagado em lotes (só identificador e estado, sem conteúdo).
 * E-ME1: todas as empresas do ambiente (antes, só a piloto — no PILOTO as outras não têm envio), e as marcas de colisão
 * com mais de 30 dias. A recuperação de envios interrompidos também vale para todas (mesmas regras: nada é reenviado).
 */
export async function limparStatusExpirados() {
  await db().query(`DELETE FROM whatsapp_atendimento_status WHERE ctid IN (SELECT ctid FROM whatsapp_atendimento_status WHERE ambiente=$1 AND recebido_em < clock_timestamp()-make_interval(hours => $2) LIMIT 1000)`, [ambienteAtendimento(), RETENCAO_STATUS_HORAS]);
  await limparColisoesExpiradas(db());
}
export async function recuperarTrabalhosInterrompidos() {
  // Estado incerto nunca é reenviado automaticamente após reinício.
  // Fatia 8 (Astra r2, P2): a conversa que vai para a equipe aqui também recebe a marca do aviso e a hora da transição.
  // F3 do Essencial: com a equipe respondendo pelo celular, a tarefa que o worker largou só termina; a conversa segue em
  // silêncio, fora da fila. O mesmo vale para a tarefa de uma versão que já passou (eco, devolução ou mensagem nova, que tem
  // a própria tarefa). O envio INCERTO continua indo para a equipe.
  const com082 = await tem082(db());
  const emSilencio = com082 ? ` AND NOT (NOT EXISTS(SELECT 1 FROM interrompidas i WHERE i.conversa_id=whatsapp_atendimento_conversas.id AND i.estado='INCERTO') AND EXISTS(SELECT 1 FROM whatsapp_atendimento_conversas c WHERE c.id=whatsapp_atendimento_conversas.id AND ${EM_SILENCIO_SQL}))` : '';
  await db().query(`WITH interrompidas AS (UPDATE whatsapp_atendimento_mensagens SET estado=CASE WHEN estado='ENVIANDO' THEN 'INCERTO' ELSE 'FALHOU' END WHERE ambiente=$1 AND estado IN ('PROCESSANDO','ENVIANDO') AND iniciada_em < clock_timestamp()-interval '10 minutes' RETURNING conversa_id,estado,versao_conversa) UPDATE whatsapp_atendimento_conversas SET estado='AGUARDANDO_HUMANO'${marcaNaFila(com082, "'AGUARDANDO_HUMANO'", null, "CASE WHEN EXISTS(SELECT 1 FROM interrompidas i WHERE i.conversa_id=whatsapp_atendimento_conversas.id AND i.estado='INCERTO') THEN 'ENVIO_INCERTO' ELSE 'FALHA_AO_RESPONDER' END")},versao=versao+1,atualizada_em=clock_timestamp() WHERE id IN(SELECT i.conversa_id FROM interrompidas i WHERE i.estado='INCERTO' OR i.versao_conversa=whatsapp_atendimento_conversas.versao) AND estado='IA'${emSilencio}`, [ambienteAtendimento()]);
}
