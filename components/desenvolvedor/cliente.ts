'use client';
import { adminFetch, lerCorpoOuNulo, reautenticarSessao } from '@/lib/http/admin-fetch';
import { enderecoFinal } from '@/lib/enderecos/cliente';
import { saidaDaSessaoEmAndamento } from '@/lib/http/contexto-empresa-cliente';

/** Chamada às APIs do painel com CSRF; devolve sempre o resultado real (sucesso ou erro com mensagem do servidor). */
export type Falha = { ok: false; erro: string; codigo: string | null; detalhes: Record<string, unknown> | null; status: number };
export type Resposta<T> = { ok: true; data: T } | Falha;

/** Leitura direta com a aba no estado final da troca de host: a tela fica como está, sem login e sem dados novos. */
const LEITURA_NO_ENDERECO_FINAL: Falha = { ok: false, erro: 'Este sistema mudou de endereço. Atualize a página.', codigo: 'ENDERECO_EM_VERIFICACAO', detalhes: null, status: 0 };

export async function chamar<T>(url: string, metodo: 'GET' | 'POST' | 'PATCH' = 'GET', corpo?: unknown): Promise<Resposta<T>> {
    try {
        const res = metodo === 'GET'
            ? await fetch(url, { cache: 'no-store' })
            : await adminFetch(url, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo ?? {}) });
        if (enderecoFinal()) return LEITURA_NO_ENDERECO_FINAL;
        if (res.status === 401 || res.redirected) {
            // Helper fora de React (mesmo padrão de admin-fetch): sessão expirada volta ao login — salvo durante a saída
            // iniciada pela própria tela (components/admin/sair.ts), que já navega; uma resposta tardia não muda o destino.
            if (!saidaDaSessaoEmAndamento()) {
                // eslint-disable-next-line @next/next/no-location-assign-relative-destination
                window.location.assign(`/admin/login?voltar=${encodeURIComponent(window.location.pathname)}`);
            }
            return { ok: false, erro: 'Sua sessão terminou. Entre novamente.', codigo: 'AUTENTICACAO', detalhes: null, status: 401 };
        }
        const json = await lerCorpoOuNulo<{ ok?: boolean; data?: T; erro?: string; codigo?: string; detalhes?: Record<string, unknown> }>(res);
        if (enderecoFinal()) return LEITURA_NO_ENDERECO_FINAL;
        if (res.ok && json?.ok)
            return { ok: true, data: json.data as T };
        return { ok: false, erro: json?.erro ?? `Falha na operação (HTTP ${res.status}).`, codigo: json?.codigo ?? null, detalhes: json?.detalhes ?? null, status: res.status };
    }
    catch (error) {
        return { ok: false, erro: error instanceof Error ? error.message : 'Falha de conexão. Nada foi confirmado.', codigo: 'CONEXAO', detalhes: null, status: 0 };
    }
}

/**
 * Reautenticação do diálogo: senha incorreta mantém sessão, contexto e formulário; sucesso só aceita a sessão nova
 * renovada pelo servidor para a sessão desta página (lib/http/admin-fetch.ts → reautenticarSessao).
 */
export async function confirmarSenha(senha: string): Promise<string | null> {
    const r = await reautenticarSessao(senha);
    return r.ok ? null : r.erro;
}

export function formatarData(iso: string | null | undefined, comHora = true) {
    if (!iso)
        return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime()))
        return '—';
    return d.toLocaleString('pt-BR', comHora ? { dateStyle: 'short', timeStyle: 'short' } : { dateStyle: 'short' });
}

export function formatarDocumento(doc: string | null) {
    if (!doc)
        return '—';
    if (/^\d{11}$/.test(doc))
        return doc.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
    if (doc.length === 14)
        return doc.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5');
    return doc;
}

export function formatarTelefone(tel: string | null) {
    if (!tel)
        return '—';
    const t = tel.startsWith('55') && tel.length >= 12 ? tel.slice(2) : tel;
    return t.length === 11 ? t.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3') : t.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3');
}

const ACOES: Record<string, string> = {
    INTERESSADA_CADASTRADA: 'Interessada cadastrada',
    INTERESSADA_ATUALIZADA: 'Interessada atualizada',
    INTERESSADA_STATUS_ALTERADO: 'Situação da interessada alterada',
    EMPRESA_PROVISIONADA: 'Contratante provisionada',
    EMPRESA_CADASTRO_ATUALIZADO: 'Cadastro da empresa atualizado',
    EMPRESA_USO_ALTERADO: 'Uso da empresa alterado (Cliente/Interna)',
    EMPRESA_UNIDADES_LIBERADAS: 'Unidades liberadas',
    EMPRESA_UNIDADES_REVOGADAS: 'Liberação de unidades revogada',
    EMPRESA_CADASTRO_CRIADO: 'Cadastro da empresa criado',
    EMPRESA_IMPLANTACAO_ALTERADA: 'Implantação atualizada',
    EMPRESA_IMPLANTACAO_RECUSADA: 'Conclusão da implantação recusada',
    PERFIL_ESTRUTURA_CRIADA: 'Perfil da empresa criado',
    PERFIL_CONCESSAO_INICIAL: 'Concessão inicial do perfil',
    PERFIL_RASCUNHO_SALVO: 'Rascunho do perfil salvo',
    PERFIL_CADASTRO_APLICADO: 'Cadastro do perfil aplicado',
    PERFIL_REVOGADO: 'Concessão do perfil revogada',
    PERFIL_REVOGACAO_RECUSADA: 'Revogação do perfil recusada',
    PLATAFORMA_DESENVOLVEDOR_CONCEDIDO: 'Concessão de desenvolvedor criada',
    PLATAFORMA_DESENVOLVEDOR_REVOGADO: 'Concessão de desenvolvedor revogada',
    EMPRESA_SUSPENSA: 'Empresa suspensa',
    EMPRESA_REATIVADA: 'Empresa reativada',
    EMPRESA_TRANSICAO: 'Situação da empresa mudou',
    CONVITE_CRIADO: 'Convite criado',
    CONVITE_RENOVADO: 'Convite renovado',
    CONVITE_ENVIADO: 'Convite enviado',
    CONVITE_ENVIO_FALHOU: 'Convite não enviado',
    CONVITE_CANCELADO: 'Convite cancelado',
    CONVITE_ACEITO: 'Convite aceito',
    CONVITE_ACEITE_RECUSADO: 'Aceite de convite recusado',
    ACEITE_EMPRESA_COMPROVANTE_PENDENTE: 'Comprovante do aceite aguardando envio',
    ACEITE_EMPRESA_COMPROVANTE: 'Envio do comprovante do aceite',
    MEMBERSHIP_TRANSICAO: 'Vínculo mudou de situação',
    MEMBERSHIP_PAPEL_ALTERADO: 'Papel alterado',
    MEMBERSHIP_DESATIVADA: 'Vínculo desativado',
    MEMBERSHIP_REATIVADA: 'Vínculo reativado',
    MEMBERSHIP_ADICIONADA: 'Vínculo adicionado pela empresa',
    MEMBERSHIP_REMOVIDA: 'Vínculo removido pela empresa',
    ADMIN_CRIAR: 'Conta criada pela empresa',
    RECUPERACAO_SOLICITADA: 'Recuperação de senha solicitada',
    RECUPERACAO_ENVIADA: 'Recuperação de senha enviada',
    RECUPERACAO_ENVIO_FALHOU: 'Recuperação de senha não enviada',
    SENHA_REDEFINIDA: 'Senha redefinida por recuperação',
    SENHA_ALTERADA: 'Senha alterada pelo usuário',
    SENHA_TROCA_RECUSADA: 'Troca de senha recusada',
    PAINEL_ACESSO_RECUSADO: 'Acesso ao painel recusado',
    FESTA_PERFIL_APLICADO: 'Perfil de Festa aplicado',
    COMERCIAL_TESTE_INICIADO: 'Teste grátis iniciado pelo painel',
    COMERCIAL_CONTINUIDADE_REGISTRADA: 'Continuidade de documento registrada',
    COMERCIAL_CONTINUIDADE_CONCLUIDA: 'Continuidade de documento concluída (provedor conferido)',
    COMERCIAL_VINCULO_RECUPERADO: 'Vínculo da assinatura recuperado pelo atendimento',
    COMERCIAL_ARREPENDIMENTO_COMUNICADO: 'Arrependimento: intermediador comunicado',
    COMERCIAL_ARREPENDIMENTO_CONCLUIDO: 'Arrependimento concluído pelo atendimento',
    COMERCIAL_ARREPENDIMENTO_REGISTRADO: 'Arrependimento recebido pelo canal oficial registrado pelo atendimento',
    COMERCIAL_TESTE_ESTENDIDO: 'Teste grátis estendido',
    COMERCIAL_EXCECAO_CONCEDIDA: 'Acesso comercial excepcional concedido',
    COMERCIAL_EXCECAO_REVOGADA: 'Acesso comercial excepcional revogado',
    ASSINATURA_REMOCAO_SEM_CONFIRMACAO: 'Exclusão de assinatura no provedor sem confirmação (revisão)',
    ASSINATURA_AUSENCIA_CONFIRMADA_RELEITURA: 'Ausência da assinatura no provedor confirmada na releitura (autoria não comprovada)',
    ASSINATURA_AUSENCIA_CONFIRMADA_EXCLUSAO: 'Assinatura já ausente no provedor ao pedir a exclusão (autoria não comprovada)',
    EXPORTACAO_DADOS: 'Dados exportados',
    REPRESENTACAO_APROVADA: 'Representação aprovada',
    REPRESENTACAO_RECUSADA: 'Representação recusada',
    REPRESENTACAO_REVOGADA: 'Representação revogada',
    PEDIDO_ACESSO_ATENDIDA: 'Pedido de acesso atendido',
    PEDIDO_ACESSO_RECUSADA: 'Pedido de acesso recusado',
    EMPRESA_CADASTRADA_PUBLICO: 'Empresa cadastrada pelo cadastro público',
    CADASTRO_CONFIRMADO: 'Conta confirmada pelo e-mail',
    COBRANCA_SINCRONIZADA: 'Cobrança sincronizada com o provedor',
    COBRANCA_INTENCAO_LIBERADA: 'Intenção de cobrança liberada manualmente',
    CADASTRO_SOLICITADO: 'Cadastro solicitado (link de confirmação enviado)',
    CADASTRO_CONTA_EXISTENTE: 'Cadastro pedido com e-mail que já tem conta',
    CADASTRO_ENVIO_FALHOU: 'Cadastro: falha no envio do e-mail de confirmação',
    CADASTRO_CNPJ_EXISTENTE: 'Cadastro com CNPJ já existente (pedido de acesso)',
    COBRANCA_WEBHOOK_RECUSADO: 'Webhook do provedor recusado',
    ASSINATURA_SINCRONIZADA: 'Assinatura sincronizada com o provedor',
    ASSINATURA_SINCRONIZACAO_SEM_TRANSICAO: 'Sincronização sem mudança de situação',
    ASSINATURA_SINCRONIZACAO_RECUSADA: 'Sincronização recusada',
    ASSINATURA_SINCRONIZACAO_SEM_CONFIRMACAO: 'Assinatura não encontrada no provedor: situação mantida (sem confirmação)',
    ASSINATURA_CANCELADA: 'Assinatura cancelada pela Gestão',
    ASSINATURA_CANCELAMENTO_SEM_CONFIRMACAO: 'Cancelamento pedido pela Gestão sem confirmação do provedor (nada concluído)',
    ASSINATURA_VINCULADA_RECONCILIACAO: 'Assinatura vinculada pela reconciliação',
    ASSINATURA_DUPLICADA_REMOVIDA: 'Assinatura duplicada removida no provedor',
    CONVITE_GERACAO_RESOLVIDA: 'Geração de convite sem resultado decidida',
    CONVITE_GERACAO_CONCLUIDA_COM_IMAGEM: 'Geração de convite concluída com a imagem retida',
    CREDITOS_CORTESIA: 'Cortesia de créditos de IA concedida',
    CREDITOS_DEVOLUCAO_ATENDIMENTO: 'Devolução de créditos de IA registrada pelo atendimento',
    CREDITOS_DEVOLUCAO_CONCLUIDA: 'Devolução de créditos de IA concluída (restituição conferida no Asaas)',
};
export function rotuloAcao(acao: string) {
    return ACOES[acao] ?? acao.toLowerCase().replace(/_/g, ' ');
}

/**
 * Texto do resultado das operações de arrependimento no painel (revisão 2765be2, P3-N2): o registro/conclusão sempre é
 * confirmado; o e-mail só é dado como enviado quando a resposta diz ENVIADO. Nos demais estados, orienta a resposta pelo
 * canal oficial, sem sugerir que a operação falhou.
 */
export function textoResultadoArrependimento(d: { operacao?: string; protocolo?: unknown; emailConfirmacao?: unknown; emailConclusao?: unknown }): { tipo: 'ok' | 'alerta'; texto: string } {
    const protocolo = typeof d.protocolo === 'string' ? d.protocolo : '';
    const registro = d.operacao === 'arrependimento-registrar';
    const email = registro ? d.emailConfirmacao : d.emailConclusao;
    const base = registro ? `Pedido registrado: protocolo ${protocolo}.` : `Arrependimento concluído: protocolo ${protocolo}.`;
    const enviado = registro ? 'A confirmação foi enviada por e-mail ao solicitante.' : 'O resultado foi enviado por e-mail ao solicitante.';
    if (email === 'ENVIADO') return { tipo: 'ok', texto: `${base} ${enviado}` };
    const motivo = email === 'FALHOU' ? 'o envio do e-mail falhou' : email === 'SEM_DESTINATARIO' ? 'não há e-mail do solicitante' : 'o envio do e-mail não foi registrado';
    return { tipo: 'alerta', texto: `${base} Atenção: ${motivo}; responda ao solicitante pelo canal oficial, citando o protocolo.` };
}

export type AceiteFicha = { termosVersao: string; privacidadeVersao: string | null; aceitoEm: string; nome: string | null; origem: string;
    /** Só no aceite pelo convite da Gestão: `enviado: false` = pendência aberta (o Painel oferece o reenvio). */
    comprovante?: { conviteId: string; enviado: boolean } | null };

/** "Aceite: versões X/Y em DD/MM por [nome]" ou "Sem aceite registrado" (F2 do aceite no convite). */
export function textoAceite(a: AceiteFicha | null | undefined) {
    if (!a) return 'Sem aceite registrado';
    const quando = new Date(a.aceitoEm).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
    return `versões ${a.termosVersao}/${a.privacidadeVersao ?? '—'} em ${quando} por ${a.nome ?? '—'}`;
}
