import { PASSO_RETOMAR, ROTULO_SEM_VERSAO, semVersaoSemFluxo, semVersaoUtilizavel, versaoDeReferencia, type FluxoBase, type Referencia, type VersaoBase } from '../../lib/contratos/versao-referencia.ts';
import { situacaoDoContrato, type Selo } from '../../lib/contratos/situacao-contrato.ts';

/**
 * Regras de apresentação da tela de contrato simplificada (plano rev. 3/rev. 4, fase 1). Sem I/O e sem efeito: a tela
 * só decide O QUE mostrar; quem grava continua sendo `action()` com as mesmas chamadas de antes. Os predicados de ação
 * são os mesmos da tela anterior, avaliados sobre o alvo de ação (equivalência testada em contrato-tela.test.ts).
 */
export type VersaoTela = {
  id: string; numero_versao: number; status: string; estado_edicao: string | null; revisao: number;
  documento_revisado_id: string | null; origem_versao_id?: string | null; criado_em?: string; motivo_nova_versao?: string | null;
};
export const PASSO_SEM_ORIGEM = 'Cancelar a contratação (menu Mais) ou pedir ajuda ao suporte';
export type RevisaoOperacionalTela = {
  contrato_versao_id: string; estado: string; hold_destino_adquirido_em: string | null; ocupa_vigente: boolean; slot_alterado: boolean;
  data_evento: string; data_vigente: string; horario_inicio: string; horario_fim: string;
};
export type PainelTela<V extends VersaoTela = VersaoTela> = {
  contrato: { status: string };
  fluxo: FluxoBase;
  versoes: V[];
  documentos: Array<{ contrato_versao_id: string; categoria: string; revisao: number }>;
  revisoesOperacionais: RevisaoOperacionalTela[];
  festaId?: string | null;
};

const EDICAO_ABERTA = ['EM_ELABORACAO', 'ASSINADA_KIDMAIS', 'AGUARDANDO_CLIENTE'];

/** Preparação apontada pelo fluxo e ainda aberta (mesma regra da tela anterior). */
export function preparacaoDoPainel<V extends VersaoTela>(data: PainelTela<V>) {
  const preparacao = data.versoes.find(x => x.id === data.fluxo?.versao_em_preparacao_id && EDICAO_ABERTA.includes(x.estado_edicao ?? ''));
  const revisaoPreparacao = data.revisoesOperacionais.find(r => r.contrato_versao_id === preparacao?.id);
  const ativa = !!preparacao && (!revisaoPreparacao || ['EM_ELABORACAO', 'CONGELADA'].includes(revisaoPreparacao.estado));
  return { preparacao: preparacao ?? null, ativa };
}

/** Versão vigente pelo fluxo (null sem fluxo ou sem vigente). */
export function vigenteDoFluxo<V extends VersaoTela>(data: PainelTela<V>) {
  return data.versoes.find(x => x.id === data.fluxo?.versao_vigente_id) ?? null;
}

/**
 * Referências da tela (rev. 3, N6; rev. 4, R3-1):
 * - `referencia`: o que o topo e o Resumo mostram (regra única, compartilhada com a lista);
 * - `alvo`: a versão sobre a qual as ações agem — preparação ativa → vigente (contrato não cancelado) → maior ATIVA → null.
 */
export function referenciasDaTela<V extends VersaoTela>(data: PainelTela<V>): { referencia: Referencia<V> | null; alvo: V | null } {
  const referencia = versaoDeReferencia(data.versoes, data.fluxo);
  const { preparacao, ativa } = preparacaoDoPainel(data);
  if (preparacao && ativa) return { referencia, alvo: preparacao };
  const vigente = vigenteDoFluxo(data) ?? (!data.fluxo || !data.fluxo.versao_vigente_id ? [...data.versoes].sort((a, b) => b.numero_versao - a.numero_versao).find(v => v.status === 'ASSINADA') ?? null : null);
  if (vigente && data.contrato.status !== 'CANCELADO') return { referencia, alvo: vigente };
  const ativaMaior = [...data.versoes].sort((a, b) => b.numero_versao - a.numero_versao).find(v => v.status === 'ATIVA') ?? null;
  return { referencia, alvo: ativaMaior };
}

/** Predicados de ação — copiados da tela anterior, sobre `v` (= alvo de ação). */
export function predicados<V extends VersaoTela>(data: PainelTela<V>, v: V | null) {
  const status = data.contrato.status, fluxo = data.fluxo;
  const { preparacao, ativa: preparacaoAtiva } = preparacaoDoPainel(data);
  const docs = v ? data.documentos.filter(d => d.contrato_versao_id === v.id) : [];
  const revisaoOperacional = v ? data.revisoesOperacionais.find(r => r.contrato_versao_id === v.id) ?? null : null;
  const podeSubstituir = !!v && v.status === 'ATIVA' && status !== 'CANCELADO' && fluxo?.versao_em_preparacao_id === v.id && ['ASSINADA_KIDMAIS', 'AGUARDANDO_CLIENTE'].includes(v.estado_edicao ?? '');
  const podeRevisar = !!v && status === 'ASSINADO' && v.status === 'ASSINADA' && (!fluxo || fluxo.versao_vigente_id === v.id);
  // F1a: a V1 nativa (sem origem e sem revisão operacional) não oferece descarte; as saídas são editar ou cancelar a contratação.
  const podeCancelarRevisao = !!v && v.status === 'ATIVA' && status !== 'CANCELADO' && fluxo?.versao_em_preparacao_id === v.id && EDICAO_ABERTA.includes(v.estado_edicao ?? '')
    && (!!v.origem_versao_id || !!revisaoOperacional);
  const emElaboracao = v?.estado_edicao === 'EM_ELABORACAO';
  const pdfDaRevisao = !!v && docs.some(d => d.categoria === 'CONTRATO' && d.revisao === v.revisao);
  return {
    preparacao, preparacaoAtiva: !!preparacaoAtiva, revisaoOperacional, podeSubstituir, podeRevisar, podeCancelarRevisao,
    podeEditar: emElaboracao, podeGerarPdf: emElaboracao, podeRevisarPdf: emElaboracao && pdfDaRevisao,
    podeAssinar: emElaboracao && !!v?.documento_revisado_id, podeLiberar: v?.estado_edicao === 'ASSINADA_KIDMAIS',
    podeAbrirPublico: v?.estado_edicao === 'AGUARDANDO_CLIENTE' && status !== 'CANCELADO',
    podeRecusarComercial: revisaoOperacional?.estado === 'EM_ELABORACAO',
    podeRevalidar: !!revisaoOperacional && ['EM_ELABORACAO', 'CONGELADA'].includes(revisaoOperacional.estado),
    // festaId tem precedência: com festa, o cancelamento é sempre o da festa (componente e API próprios).
    cancelamento: status === 'CANCELADO' ? null : data.festaId ? 'FESTA' as const
      : status === 'AGUARDANDO_ASSINATURA' && !fluxo?.versao_vigente_id ? 'CONTRATACAO_INICIAL' as const : null,
  };
}

/**
 * F3a-2: o PDF da revisão sai sozinho depois de gerar o contrato (marcador `pdf=auto`, só quando ainda não há PDF desta
 * revisão) e depois de salvar com revisão nova. Abrir um contrato sem PDF, sem o marcador, não gera nada.
 */
export const deveGerarPdfAuto = (c: { marcador: boolean; podeGerarPdf: boolean; temPdfDaRevisao: boolean }) => c.marcador && c.podeGerarPdf && !c.temPdfDaRevisao;
/** Revisão nova devolvida por "salvar"/"editar_festa"; `reutilizado` (nada mudou) ou resposta estranha ⇒ null (não gera). */
export function revisaoParaPdf(resposta: unknown): number | null {
  if (!resposta || typeof resposta !== 'object') return null;
  const r = resposta as { revisao?: unknown; reutilizado?: unknown };
  return r.reutilizado === true || !Number.isSafeInteger(r.revisao) || (r.revisao as number) <= 0 ? null : r.revisao as number;
}
export const PREPARANDO_PDF = 'Preparando o documento…';
export const mensagemPdfFalhou = (motivo: string | undefined) => `O contrato foi salvo, mas o documento não foi gerado: ${motivo?.trim() || 'falha na operação.'}`;
/** F3a-2 (Astra r3): o servidor confirmou a operação e só a releitura falhou. As ações do documento ficam suspensas
 * até a tela ser atualizada; o botão da tela faz isso (e gera o PDF da revisão salva, quando ele ainda falta). */
export const TELA_DESATUALIZADA = 'A operação foi registrada, mas a tela não foi atualizada. Clique em Atualizar a tela antes de continuar.';
export const ATUALIZAR_TELA = 'Atualizar a tela';
/** F3a-2 (Astra r5): o pedido do PDF ficou sem resposta (rede). Não se sabe se o PDF foi gerado. */
export const PDF_SEM_RESPOSTA = 'O servidor não respondeu ao pedido do PDF. A tela foi atualizada: confira se o PDF aparece antes de pedir de novo.';
/** F3a-2 (Astra r6): releitura falhou sem dizer se algo foi gravado (a causa já foi dita antes ou vem junto). */
export const TELA_NAO_ATUALIZADA = 'A tela não foi atualizada. Clique em Atualizar a tela antes de continuar.';
export const PDF_SEM_RESPOSTA_TELA = 'O servidor não respondeu ao pedido do PDF e a tela não foi atualizada. Clique em Atualizar a tela para saber se o PDF foi gerado.';
export const salvoSemPdfNemTela = (motivo: string | undefined) => `${mensagemPdfFalhou(motivo)} A tela também não foi atualizada: clique em Gerar PDF para tentar de novo.`;

/** F3b (Felipe 05/12, D-F3b-1/2): assinar e liberar num clique; "Só assinar" fica como saída secundária. */
export const ASSINAR_E_LIBERAR = 'Assinar e liberar';
export const SO_ASSINAR = 'Só assinar';
export const confirmacaoAssinarELiberar = (nome: string) => `O conteúdo será congelado e o contrato fica disponível para ${nome}.`;
/** Depois da liberação: o sistema não tem prova de que o link chegou ao cliente (D-F3b-2: só texto). */
export const faltaAssinaturaDe = (nome: string) => `Falta a assinatura de ${nome}.`;
export const ENVIO_NAO_CONFIRMADO = 'Envio não confirmado.';

/** Próximo passo (mesmo texto da tela anterior). F1a: sem versão utilizável, o passo é criar nova versão com os mesmos dados. */
export function proximoPasso(v: VersaoTela | null, docs: Array<{ categoria: string; revisao: number }>, semVersao = false, temOrigem = true) {
  // P2 do Astra r2: sem versão descartada para copiar, o passo não é retomar (o servidor recusaria).
  if (semVersao) return temOrigem ? PASSO_RETOMAR : PASSO_SEM_ORIGEM;
  if (v?.estado_edicao === 'EM_ELABORACAO') return v.documento_revisado_id ? 'Assinar e liberar para o cliente' : docs.some(d => d.categoria === 'CONTRATO' && d.revisao === v.revisao) ? 'Revisar o PDF' : 'Gerar o PDF';
  if (v?.estado_edicao === 'ASSINADA_KIDMAIS') return 'Liberar para o cliente';
  if (v?.estado_edicao === 'AGUARDANDO_CLIENTE') return 'Acompanhar assinatura do cliente';
  return 'Conferir documentos e assinaturas';
}

const humano = (s: string) => { const t = s.replaceAll('_', ' ').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const ROTULO_CONTRATO: Record<string, string> = { ASSINADO: 'Assinado', AGUARDANDO_ASSINATURA: 'Aguardando assinatura', CANCELADO: 'Cancelado' };
const ROTULO_EDICAO: Record<string, string> = { EM_ELABORACAO: 'Em preparação', ASSINADA_KIDMAIS: 'Assinada pelo buffet', AGUARDANDO_CLIENTE: 'Aguardando o cliente', CONCLUIDA: 'Concluída', CANCELADA: 'Descartada' };
const ROTULO_VERSAO: Record<string, string> = { ASSINADA: 'Assinada', ATIVA: 'Em preparação', SUBSTITUIDA: 'Substituída', CANCELADA: 'Cancelada' };
export const rotuloContrato = (status: string, semVersao = false) => semVersao ? ROTULO_SEM_VERSAO : ROTULO_CONTRATO[status] ?? humano(status);

/** F1a: contrato aguardando assinatura sem versão utilizável (todas as versões descartadas antes da primeira formalização). */
/**
 * F5 (D-F5-1): selo do topo da tela pela MESMA função da lista e da ficha da cliente (`situacaoDoContrato`), com as mesmas
 * entradas: origem da referência, fluxo, vigente e o estado da edição da preparação do fluxo e da referência.
 */
export function seloDaTela(data: Pick<PainelTela, 'contrato' | 'fluxo' | 'versoes'>, referencia: Pick<Referencia<VersaoTela>, 'origem' | 'versao'> | null): Selo {
  const prepId = data.fluxo?.versao_em_preparacao_id ?? null;
  const preparacao = prepId ? data.versoes.find((v) => v.id === prepId) ?? null : null;
  return situacaoDoContrato({
    status: data.contrato.status, origem: referencia?.origem ?? 'SEM_VERSAO_VALIDA', temVersao: data.versoes.length > 0,
    temFluxo: !!data.fluxo, temVigente: !!data.fluxo?.versao_vigente_id,
    estadoPreparacao: preparacao?.estado_edicao ?? null, estadoReferencia: referencia?.versao.estado_edicao ?? null,
  }).selo;
}
export const semVersaoParaAssinar = (data: Pick<PainelTela, 'contrato' | 'fluxo'>, referencia: Pick<Referencia<VersaoBase>, 'origem'> | null) =>
  semVersaoUtilizavel(data.contrato.status, referencia?.origem, !!data.fluxo);
/** P2-b do Astra r1: contrato antigo sem fluxo no mesmo estado — "Conferir" com orientação própria, sem retomar nem cancelar. */
export const semVersaoSemFluxoNaTela = (data: Pick<PainelTela, 'contrato' | 'fluxo'>, referencia: Pick<Referencia<VersaoBase>, 'origem'> | null) =>
  semVersaoSemFluxo(data.contrato.status, referencia?.origem, !!data.fluxo);
/** F1a: estado que a tela viu, enviado nas ações pelo contrato (o servidor recusa com 409 se mudou). */
export function esperadoSemVersao(data: Pick<PainelTela, 'versoes'>) {
  const ultima = [...data.versoes].sort((a, b) => b.numero_versao - a.numero_versao)[0];
  return ultima ? { ultimaVersaoId: ultima.id, semVersaoUtilizavel: true as const } : null;
}
/** F1a: edição e ponteiro da preparação vistos pela tela, enviados no descarte da versão (comparados sob trava). */
export function esperadoDaEdicao(data: Pick<PainelTela, 'fluxo'>, v: VersaoTela) {
  return EDICAO_ABERTA.includes(v.estado_edicao ?? '')
    ? { versaoId: v.id, revisao: v.revisao, estado: v.estado_edicao as 'EM_ELABORACAO' | 'ASSINADA_KIDMAIS' | 'AGUARDANDO_CLIENTE', versaoEmPreparacaoId: data.fluxo?.versao_em_preparacao_id ?? null }
    : undefined;
}
export const CONFIRMAR_RETOMADA = 'A nova versão usa os mesmos dados e o mesmo valor da versão descartada. Ela pede PDF e assinatura novos e não aceita assinatura em papel.';
/** P3 do Astra r1: códigos de 409 em que a tela recarrega o painel antes de mostrar a mensagem (a do servidor orienta). */
export const CODIGOS_ATUALIZAR_TELA: readonly unknown[] = ['MUDOU_DESDE_A_TELA', 'CONTRATACAO_MUDOU', 'BASE_DO_FECHAMENTO_MUDOU', 'CONTRATACAO_SEM_FLUXO'];
/** P3 do Astra r4: recarga depois de uma recusa falhou; vem depois da mensagem do servidor, em frase própria. */
export const FALHA_ATUALIZAR_TELA = 'Não foi possível atualizar a tela. Recarregue a página.';
/** P3 do Astra r4: retomada recusada porque o fechamento mudou (só detectada no clique): a saída é cancelar e refazer o fechamento. */
export const PASSO_BASE_MUDOU = 'Mais → Cancelar contratação';
export const ORIENTACAO_BASE_MUDOU = 'O fechamento mudou e não dá para criar nova versão com os dados antigos. Abra Mais → Cancelar contratação. Depois, será preciso fazer um novo fechamento para este cliente.';
/** Recusa por base mudada presa ao contrato e à última versão vistos (outra versão depois disso volta a oferecer a retomada). */
export const chaveRecusaBase = (contratoId: string, ultimaVersaoId: string) => `${contratoId}|${ultimaVersaoId}`;
export const AVISO_DESTINO_INDISPONIVEL ='O horário desta proposta não está mais disponível. Edite a festa antes de enviar à cliente.';

/**
 * F1b (seção 16 do plano): textos do descarte por caso. "Alteração" = há contrato assinado valendo (o descarte só tira a
 * mudança preparada); "versão" = V2+ antes da primeira assinatura da cliente (o contrato fica sem versão para assinar).
 */
export function textosDescarte(v: Pick<VersaoTela, 'numero_versao' | 'estado_edicao'>, alteracao: boolean, vigente: Pick<VersaoTela, 'numero_versao'> | null) {
  // P2 do Astra r1 da F1b: os avisos dependem do estado da versão descartada, nos dois casos.
  const extras = v.estado_edicao === 'ASSINADA_KIDMAIS' ? [FRASE_ASSINATURA_BUFFET]
    : v.estado_edicao === 'AGUARDANDO_CLIENTE' ? [FRASE_ASSINATURA_BUFFET, FRASE_LINK_CLIENTE] : [];
  if (alteracao) return {
    botao: 'Descartar alteração',
    motivo: 'Por que esta alteração será descartada?',
    confirmacao: [`Descartar a alteração (V${v.numero_versao})? As mudanças preparadas nela se perdem. O contrato assinado (V${vigente?.numero_versao ?? '?'}) continua valendo. Histórico e documentos ficam guardados.`, ...extras].join(' '),
  };
  return {
    botao: 'Descartar versão',
    motivo: 'Por que esta versão será descartada?',
    confirmacao: [`Descartar a V${v.numero_versao}? O contrato fica sem versão para assinar. Depois, você pode criar nova versão com os mesmos dados ou cancelar a contratação. Histórico e documentos ficam guardados.`, ...extras].join(' '),
  };
}
export const FRASE_ASSINATURA_BUFFET = 'A assinatura do buffet nesta versão deixa de valer.';
export const FRASE_LINK_CLIENTE = 'O link enviado à cliente deixa de funcionar.';
/** F1b (D6): espera antes de gravar o descarte; até lá, "Desfazer" não envia nada. */
export const ESPERA_DESCARTE_MS = 10_000;
/** P2 do Astra r1: a espera segue o relógio, não o número de chamadas do intervalo (aba suspensa atrasa as chamadas).
 * P2 do Astra r3: relógio monotônico (performance.now), que não muda quando o relógio do sistema é ajustado. */
export const limiteDescarte = () => performance.now() + ESPERA_DESCARTE_MS;
export const segundosAteLimite = (limite: number) => Math.ceil((limite - performance.now()) / 1000);
/** P2 do Astra r3: o descarte foi gravado, mas a releitura falhou; a tela fica sem dados (sem ações sobre a versão antiga). */
export const DESCARTE_SEM_ATUALIZAR = 'O descarte foi enviado, mas não foi possível atualizar a tela. Recarregue a página.';
/** P2 do Astra r3: o clique num link só cancela o descarte pendente quando sai da tela na aba atual — clique simples (botão
 * principal, sem Ctrl/Cmd/Shift/Alt) num link sem nova aba nem download, que não seja atalho da própria tela (#...) nem
 * arquivo baixado pela API (/api/..., como "Baixar PDF"). */
export function linkSaiDaTela(c: { href: string | null; target: string | null; download: boolean; button: number; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }) {
  if (c.button !== 0 || c.ctrlKey || c.metaKey || c.shiftKey || c.altKey) return false;
  if (!c.href || c.target === '_blank' || c.download || c.href.startsWith('#')) return false;
  try { return !new URL(c.href, 'http://tela.local/').pathname.startsWith('/api/'); } catch { return false; }
}
export const AVISO_DESCARTE_PENDENTE = 'Descarte pendente: será gravado em 10 segundos. Se você sair desta tela, a versão não é descartada.';
export const AVISO_DESCARTE_DESFEITO = 'Descarte desfeito. Nada foi alterado.';
export const AVISO_CONFIRMANDO_DESCARTE = 'Confirmando o descarte…';
export const FALHA_CONFIRMAR_DESCARTE = 'Não foi possível confirmar o descarte. Confira a situação abaixo.';
/** Contagem visível da espera (fora da região anunciada pelo leitor de tela). */
export const contagemDescarte = (segundos: number) => segundos === 1 ? 'Falta 1 segundo' : `Faltam ${segundos} segundos`;
/** F1b: festa com data anterior a hoje (dia de São Paulo, aaaa-mm-dd); a festa de hoje não conta como passada. */
export const festaPassada = (dataEvento: string | null | undefined, hoje: string) => /^\d{4}-\d{2}-\d{2}/.test(dataEvento ?? '') && dataEvento!.slice(0, 10) < hoje;
export const avisoDataPassada = (dataEvento: string) => `A data desta festa já passou (${dataPorExtenso(dataEvento)}). O mais comum é cancelar a contratação.`;
/** Situação de uma versão em linguagem simples: assinada vale mais que o estado da edição. */
export const rotuloVersao = (v: Pick<VersaoTela, 'status' | 'estado_edicao'>) =>
  v.status === 'ASSINADA' ? 'Assinada' : v.estado_edicao ? ROTULO_EDICAO[v.estado_edicao] ?? humano(v.estado_edicao) : ROTULO_VERSAO[v.status] ?? humano(v.status);
/**
 * P3-D do Astra r3: título da faixa "Sem versão para assinar". O estado da última versão vem do status real (substituída
 * não é "descartada"); com retomada oferecida, diz de qual versão a nova será copiada.
 */
export function tituloSemVersao(ultima: Pick<VersaoTela, 'numero_versao' | 'status' | 'estado_edicao'>, origem: Pick<VersaoTela, 'numero_versao'> | null) {
  const estado = ultima.status === 'SUBSTITUIDA' ? 'substituída' : ultima.status === 'CANCELADA' ? 'descartada' : rotuloVersao(ultima).toLowerCase();
  return `${ROTULO_SEM_VERSAO} · V${ultima.numero_versao} ${estado}` + (origem ? ` · a nova versão copia a V${origem.numero_versao}` : '');
}

const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'], MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
/** '2027-04-20' → 'ter, 20 abr 2027'. Data inválida volta como veio. */
export function dataPorExtenso(iso: string | null | undefined) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!m) return iso ?? '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCMonth() !== +m[2] - 1) return iso ?? '';
  return `${DIAS[d.getUTCDay()]}, ${+m[3]} ${MESES[+m[2] - 1]} ${m[1]}`;
}
const hora = (h: string) => { const m = /^(\d{2}):(\d{2})/.exec(h ?? ''); return m ? `${+m[1]}h${m[2] === '00' ? '' : m[2]}` : h; };
/** '10:00:00','14:30:00' → '10h às 14h30'. */
export const faixaHorario = (inicio: string, fim: string) => `${hora(inicio)} às ${hora(fim)}`;

/** Título da festa (D6): aniversariante quando houver; senão o contratante. Idade 0 é válida; ausentes são omitidos. */
export function tituloFesta(s: { contratante: { nomeCompleto: string }; aniversariante?: { nome?: string | null; idadeNoEvento?: number | null; temaFesta?: string | null } | null }) {
  const nome = s.aniversariante?.nome?.trim(), idade = s.aniversariante?.idadeNoEvento, tema = s.aniversariante?.temaFesta?.trim();
  return {
    titulo: nome ? `Aniversário de ${nome}` : s.contratante.nomeCompleto,
    idade: typeof idade === 'number' && Number.isInteger(idade) && idade >= 0 ? `${idade} ${idade === 1 ? 'ano' : 'anos'}` : null,
    tema: tema || null,
    aniversariante: nome || null,
  };
}

export const RESERVA_PROPOSTA = 'Data proposta — ainda não reservada';
/** P2-f do Astra r1: sem versão para assinar, a pré-reserva do sinal pode seguir ativa; o texto não afirma reserva nem a falta dela. */
export const RESERVA_SEM_VERSAO = 'Data proposta — a festa só entra na agenda depois das duas assinaturas.';
/** Matriz da agenda (rev. 2 §1.2): descreve só a RESERVA; nunca afirma disponibilidade. */
export function situacaoReserva(r: RevisaoOperacionalTela | null) {
  if (!r || !['EM_ELABORACAO', 'CONGELADA'].includes(r.estado)) return null;
  if (!r.ocupa_vigente) return { tipo: 'PROPOSTA' as const, alerta: false, texto: RESERVA_PROPOSTA };
  if (!r.slot_alterado) return { tipo: 'MANTIDA' as const, alerta: false, texto: 'Data e horário mantidos · reserva confirmada' };
  if (r.hold_destino_adquirido_em) return { tipo: 'PROTEGIDA' as const, alerta: false, texto: 'Nova data protegida durante a troca' };
  return { tipo: 'SEM_PROTECAO' as const, alerta: true, texto: 'Nova data sem proteção — revalide' };
}

/** Etapas do contrato (D4, só com o que existe na fase 1). `atual` é o índice da etapa em andamento; -1 = nenhuma. */
export const ETAPAS = ['Preparar', 'Você assina', 'Liberar', 'Aguardando o cliente', 'Assinado', 'Festa realizada'] as const;
export function etapaAtual(alvo: VersaoTela | null, temVigente: boolean, estadoFesta: string | null): { atual: number; concluidas: number; mostrarFesta: boolean } {
  const mostrarFesta = estadoFesta !== null && estadoFesta !== 'CANCELADA' && estadoFesta !== 'REMOVIDA';
  const e = alvo?.estado_edicao;
  if (e === 'EM_ELABORACAO') return { atual: alvo?.documento_revisado_id ? 1 : 0, concluidas: alvo?.documento_revisado_id ? 1 : 0, mostrarFesta };
  if (e === 'ASSINADA_KIDMAIS') return { atual: 2, concluidas: 2, mostrarFesta };
  if (e === 'AGUARDANDO_CLIENTE') return { atual: 3, concluidas: 3, mostrarFesta };
  if (!temVigente) return { atual: -1, concluidas: 0, mostrarFesta };
  return estadoFesta === 'REALIZADA' ? { atual: -1, concluidas: 6, mostrarFesta } : { atual: -1, concluidas: 5, mostrarFesta };
}

/** Saída da aba Pagamentos antes de consultar a posição (rev. 4, R3-2): decide pelo detalhe, que já foi carregado. */
export function saidaPagamentos(quantidadePagamentos: number, caminhoFinanceiro: string | null | undefined) {
  if (quantidadePagamentos > 1) return 'MULTIPLOS' as const;
  if (quantidadePagamentos === 1) return 'CARREGAR' as const;
  if (caminhoFinanceiro === 'AGUARDAR_REVISAO') return 'AGUARDAR_REVISAO' as const;
  if (caminhoFinanceiro === 'CONFERIR_HISTORICO') return 'CONFERIR_HISTORICO' as const;
  return 'CRIAR_PLANO' as const;
}

const CONFERENCIA = new Set(['SNAPSHOT_DIVERGENTE', 'DADOS_INVALIDOS', 'POSICAO_INCONSISTENTE', 'CREDITO_RESERVADO_INCOMPATIVEL', 'OBRIGACAO_NAO_DISPONIVEL']);
/** Mensagem para uma recusa da posição financeira. Nenhum número é mostrado e nada sugere criar nova obrigação. */
export function erroPagamentos(status: number, codigo: string | null | undefined, temVigente: boolean) {
  if (status === 401) return { tipo: 'SESSAO' as const, texto: 'Sua sessão expirou. Entre novamente para ver os pagamentos.' };
  if (status === 403) return { tipo: 'PERMISSAO' as const, texto: 'Você não tem permissão para ver os pagamentos deste contrato.' };
  if (status === 404) return { tipo: 'NAO_ENCONTRADO' as const, texto: 'Contrato não encontrado.' };
  if (codigo === 'VERSAO_NAO_VIGENTE') return temVigente
    ? { tipo: 'CONFERENCIA' as const, texto: 'Pagamentos precisam de conferência (VERSAO_NAO_VIGENTE).' }
    : { tipo: 'SEM_ASSINATURA' as const, texto: 'Pagamentos ficam disponíveis depois da assinatura.' };
  if (codigo && CONFERENCIA.has(codigo)) return { tipo: 'CONFERENCIA' as const, texto: `Pagamentos precisam de conferência (${codigo}).` };
  return { tipo: 'TENTAR' as const, texto: 'Não foi possível carregar os pagamentos.' };
}

/** Confirmação positiva de agenda (rev. 4, P3-2): presa a contrato + versão + revisão consultados. */
export const chaveConferencia = (contratoId: string, versaoId: string, revisao: number) => `${contratoId}:${versaoId}:${revisao}`;
