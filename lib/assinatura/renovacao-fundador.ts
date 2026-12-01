import { randomUUID } from 'node:crypto';
import type { MensagemEmail, EnviarEmail } from '../acessos/email.ts';
import { cicloDoProvedor, type AssinaturaProvedor, type CobrancaProvedor, type ProvedorRenovacao } from './asaas.ts';
import type { Ciclo } from './configuracao.ts';
import { condicoesComerciais, valorPosBeneficioFundador } from './planos-comerciais.ts';

export const AVISO_FUNDADOR_DIAS = 30;
/**
 * D-B9-5 (Felipe, 25/10/2026): o aviso pode sair de 33 a 30 dias antes da primeira data regular (antecedência mínima de 30
 * dias mantida; o CHECK da 075 só limita por cima). Uma constante para os dois pontos: registro PENDENTE e caminho sem aviso.
 */
export const AVISO_ANTECIPADO_DIAS = 3;
/**
 * Janela perdida (Felipe, 29/10/2026; plano docs/PLANO_B9_PRODUCAO_PUTS_JANELA_20261029.md rev. 5): o sucessor (109) avisa de
 * 63 a 30 dias antes da data nova. Com a data nova = primeira da série ≥ hoje + 33 e vencimentos mensais a no máximo 31 dias,
 * a janela do sucessor mensal está aberta no dia da substituição; o anual pode aguardar.
 */
export const AVISO_SUBSTITUTO_DIAS = 63;
export const inicioJanelaAviso = (primeiraDataRegular: string, substituto = false) =>
    diasAntes(primeiraDataRegular, substituto ? AVISO_SUBSTITUTO_DIAS : AVISO_FUNDADOR_DIAS + AVISO_ANTECIPADO_DIAS);
export type EstadoRenovacao = 'PENDENTE' | 'AVISANDO' | 'AVISADA' | 'APLICANDO' | 'REGULAR' | 'REVISAO' | 'CANCELADA' | 'SUBSTITUIDA';
export type RegistroRenovacao = {
    id: string; empresaId: string; contratacaoId: string; destinatarioId: string; primeiroVencimento: string;
    primeiraDataRegular: string; mensagem: MensagemEmail; estado: EstadoRenovacao;
    avisoTentadoEm: string | null; avisoEnviadoEm: string | null; precoAplicadoEm: string | null; ultimoErro: string | null;
    /** Sucessor de um registro SUBSTITUIDA (109). Só é lido com a capacidade 109; com a 075 é sempre falso. */
    substituto?: boolean;
};
/** Capacidade do schema lida uma vez por execução (renovacao-schema.ts). INCOMPATIVEL nunca chega à rotina: a execução para antes. */
export type CapacidadeRenovacao = '075' | '109';
export type ContextoRenovacao = {
    empresaId: string; contratacaoId: string; situacao: string; empresaAtiva: boolean; isenta: boolean;
    assinaturaId: string; clienteId: string; ciclo: Ciclo; plano: string; valorFinal: number; valorRegular: number;
    beneficioFim: string; primeiroPagamentoId: string; destinatarioId: string; email: string; destinatarioValido: boolean;
    /** Recontratação da mesma concessão depois de uma interrupção (recontratacao-fundador.ts): sem os 20% depois dos 12 meses. */
    recontratada?: boolean;
    registro: RegistroRenovacao | null;
};
export type AlteracaoRenovacao = { estado: EstadoRenovacao; erro?: string | null; tentativa?: boolean; envioId?: string; regular?: boolean };
export type RepositorioRenovacao = {
    ler(empresaId: string): Promise<ContextoRenovacao | null>;
    criar(registro: RegistroRenovacao): Promise<RegistroRenovacao>;
    marcar(empresaId: string, id: string, alteracao: AlteracaoRenovacao): Promise<void>;
    /**
     * 109: numa transação, `anterior` (PENDENTE sem tentativa) → SUBSTITUIDA e INSERT de `sucessor`. COMMIT antes de qualquer
     * envio. Ausente (repositório da 075): a janela perdida só alerta.
     */
    substituir?(empresaId: string, anterior: RegistroRenovacao, sucessor: RegistroRenovacao): Promise<RegistroRenovacao>;
};
export type DepsRenovacao = {
    repositorio: RepositorioRenovacao; provedor: ProvedorRenovacao; enviar: EnviarEmail; origem: string;
    agora: () => Date; simular: boolean;
    /**
     * Relógio real (opcional, G1). Usado SOMENTE na janela de 23 h da retentativa do aviso, comparada com
     * `aviso_tentado_em`, que o banco grava com o relógio real. Datas de negócio (limite de 30 dias, primeira data
     * regular, troca de preço) continuam em `agora`. Ausente: a janela usa `agora` (comportamento anterior).
     */
    relogioReal?: () => Date;
    travar: <T>(empresaId: string, trabalho: () => Promise<T>) => Promise<T>;
    /**
     * B-9 (cron): nunca grava REVISAO nem suspende a geração no provedor. Os caminhos de revisão devolvem `ALERTA_<motivo>` sem
     * escrita adicional (o estado anterior fica); registro já em REVISAO é só relatado; identidade divergente nunca vira
     * CANCELADA. A ferramenta restrita e o executável manual continuam sem esta opção (comportamento anterior).
     */
    modoAgendado?: boolean;
    /** Ausente = '075' (comportamento anterior: janela perdida só alerta). */
    capacidade?: CapacidadeRenovacao;
};

export function dataValida(data: string | null | undefined): data is string {
    return typeof data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data) && Number.isFinite(Date.parse(data))
        && new Date(data).toISOString().slice(0,10) === data;
}
export function diaBrasil(data: Date) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(data); }
export function diasAntes(data: string, dias = AVISO_FUNDADOR_DIAS) {
    if (!dataValida(data)) throw new Error('Data de renovação inválida.');
    return new Date(Date.parse(data) - dias * 86400000).toISOString().slice(0,10);
}
/** Preserva o dia âncora (31/jan → 28/fev → 31/mar), sem desvio acumulado. */
function mesesDepois(data: string, meses: number) {
    const [ano, mes, dia] = data.split('-').map(Number);
    const alvo = new Date(Date.UTC(ano, mes - 1 + meses, 1));
    const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
    alvo.setUTCDate(Math.min(dia, ultimo)); return alvo.toISOString().slice(0,10);
}
/** Primeira data da série de vencimentos (âncora, ciclo) com data ≥ `minimo`. Anual em múltiplos de 12 meses da âncora. */
export function proximaDataDaSerie(ancora: string, ciclo: Ciclo, minimo: string) {
    if (!dataValida(ancora) || !dataValida(minimo)) throw new Error('Série de vencimentos inválida.');
    const passo = ciclo === 'ANUAL' ? 12 : 1;
    for (let k = 1; k <= 600; k++) {
        const candidata = mesesDepois(ancora, k * passo);
        if (candidata >= minimo) return candidata;
    }
    throw new Error('Série de vencimentos fora da faixa suportada.');
}
export function diasDepois(data: string, dias: number) {
    if (!dataValida(data)) throw new Error('Data inválida.');
    return new Date(Date.parse(data) + dias * 86400000).toISOString().slice(0,10);
}
export function primeiraRenovacaoRegular(primeiroVencimento: string, beneficioFim: string, ciclo: Ciclo) {
    const fim = beneficioFim.slice(0,10);
    if (!dataValida(primeiroVencimento) || !dataValida(fim)) throw new Error('Vigência inválida.');
    if (ciclo === 'ANUAL') return mesesDepois(primeiroVencimento, 12);
    for (let meses = 1; meses <= 120; meses++) {
        const candidata = mesesDepois(primeiroVencimento, meses);
        if (candidata >= fim) return candidata;
    }
    throw new Error('Vigência fora da faixa suportada.');
}
/**
 * Valor de destino da renovação do 13º mês (decisão de 01/12/2026): 20% de desconto sobre o valor cheio GRAVADO na
 * contratação, não mais o valor cheio. Nome de estado REGULAR (075) mantido: significa "fim dos 12 meses aplicado".
 * Recontratação depois de uma interrupção (recontratacao-fundador.ts): o valor cheio gravado.
 */
export const posFundador = (c: Pick<ContextoRenovacao, 'valorRegular' | 'recontratada'>) => valorPosBeneficioFundador(c.valorRegular, c.recontratada === true);
const reais = (n: number) => (n / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const escapar = (s: string) => s.replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]!));
export function mensagemRenovacao(c: ContextoRenovacao, id: string, data: string, origem: string, substituta = false): MensagemEmail {
    const u = new URL(origem);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost','127.0.0.1'].includes(u.hostname))) throw new Error('Origem de aviso inválida.');
    const link = `${u.origin}/admin/assinatura`;
    const { meses, descontoPercentual, descontoContinuidadePercentual } = condicoesComerciais.fundador;
    const porque = c.recontratada === true
        ? `: os ${descontoContinuidadePercentual}% de desconto do ${meses + 1}º mês em diante valem só para a assinatura mantida sem interrupção, e esta assinatura foi contratada de novo depois de um encerramento.`
        : `: o Fundador continua com ${descontoContinuidadePercentual}% de desconto sobre o preço do plano (${reais(c.valorRegular)}), enquanto a assinatura continuar ativa, sem interrupção.`;
    const texto = `Os ${meses} meses com ${descontoPercentual}% de desconto do seu benefício Fundador do iA.Fest estão terminando. A partir do vencimento ${data.split('-').reverse().join('/')}, o plano ${c.plano} renova por ${reais(posFundador(c))} por ${c.ciclo === 'ANUAL' ? 'ano' : 'mês'}, em lugar de ${reais(c.valorFinal)}${porque}\n\nVocê pode acompanhar a assinatura ou cancelar a renovação antes desse vencimento em ${link}. O cancelamento preserva o acesso até o fim do período pago.${substituta ? '\n\nEste aviso substitui qualquer data de renovação informada antes.' : ''}`;
    return { para: c.email, assunto: c.recontratada === true ? 'iA.Fest: fim do desconto Fundador' : 'iA.Fest: novo valor do benefício Fundador', texto,
        html: `<p>${escapar(texto).replace(/\n\n/g,'</p><p>')}</p>`, idempotencia: `kidmais-renovacao/${id}` };
}
function identidade(c: ContextoRenovacao, s: AssinaturaProvedor | null) {
    return s && s.id === c.assinaturaId && s.externalReference === c.empresaId && s.customer === c.clienteId && cicloDoProvedor(s.cycle) === c.ciclo;
}
function identidadePagamento(c: ContextoRenovacao, p: CobrancaProvedor | null) {
    return p && p.assinaturaId === c.assinaturaId && p.clienteId === c.clienteId && dataValida(p.dueDate);
}
const vigente = (c: ContextoRenovacao) => !c.isenta && c.empresaAtiva && ['ATIVA','EM_ATRASO'].includes(c.situacao);

/** Chamador serializa pela mesma trava da contratação. Intenções são commitadas antes da rede. */
/**
 * Resultado composto da janela perdida trocada pelo sucessor (plano rev. 5 §2.6): a substituição nunca some do resultado.
 * Aviso enviado sem erro posterior → AVISO_REAGENDADO; janela do sucessor ainda fechada (anual) → _AGUARDANDO; qualquer outro
 * desfecho vai no sufixo.
 */
function resultadoReagendado(x: string) {
    if (x === 'AGUARDANDO_AVISO') return 'AVISO_REAGENDADO_AGUARDANDO';
    if (x === 'AGUARDANDO_ULTIMA_PARCELA') return 'AVISO_REAGENDADO';
    return `AVISO_REAGENDADO_${x}`;
}

export async function processarRenovacao(empresaId: string, deps: DepsRenovacao) {
    return deps.travar(empresaId, async () => {
        let reagendado = false;
        const x = await (async () => {
        const repo = deps.repositorio, p = deps.provedor;
        let c = await repo.ler(empresaId);
        if (!c) return 'SEM_FUNDADOR';
        let r = c.registro;
        // B-9: antes de vigência, rede ou escrita.
        if (deps.modoAgendado && r?.estado === 'REVISAO') return 'REVISAO_EXISTENTE';
        const marcar = async (a: AlteracaoRenovacao) => { if (!deps.simular && r) await repo.marcar(empresaId, r.id, a); };
        if (!vigente(c)) {
            if (r?.estado === 'REVISAO') return 'REVISAO_NECESSARIA';
            // B-9: no modo agendado (de hora em hora), registro já CANCELADA não é regravado. Seria o mesmo estado,
            // com ultimo_erro já nulo, e só mudaria atualizado_em.
            if (!(deps.modoAgendado && r?.estado === 'CANCELADA')) await marcar({ estado: 'CANCELADA' });
            return 'CANCELADA';
        }
        if (r?.estado === 'CANCELADA') return 'CANCELADA';
        const hoje = diaBrasil(deps.agora());
        if (r?.estado === 'PENDENTE' && hoje < inicioJanelaAviso(r.primeiraDataRegular, r.substituto)) return 'AGUARDANDO_AVISO';
        let s = await p.obterAssinatura(c.assinaturaId);
        if (!identidade(c,s)) {
            if (deps.modoAgendado) return 'ALERTA_IDENTIDADE_DIVERGENTE';
            await marcar({ estado: 'REVISAO', erro: 'IDENTIDADE_DIVERGENTE' }); return 'IDENTIDADE_DIVERGENTE';
        }
        if (s!.deleted || s!.status !== 'ACTIVE') {
            if (!s!.deleted && r?.estado === 'REVISAO') return r.ultimoErro ?? 'REVISAO_NECESSARIA';
            await marcar({ estado: 'CANCELADA' }); return 'CANCELADA';
        }
        if (!r) {
            const primeiro = await p.obterCobranca(c.primeiroPagamentoId);
            if (!identidadePagamento(c,primeiro) || primeiro!.deleted || !['RECEIVED','CONFIRMED'].includes(primeiro!.status)
                || primeiro!.valorCentavos !== c.valorFinal) {
                if (deps.modoAgendado) return 'ALERTA_PRIMEIRO_PAGAMENTO_DIVERGENTE';
                if (!deps.simular && dataValida(s!.nextDueDate) && s!.nextDueDate >= c.beneficioFim.slice(0,10)
                    && hoje >= diasAntes(c.beneficioFim.slice(0,10))) await p.suspenderGeracao(c.assinaturaId);
                return 'PRIMEIRO_PAGAMENTO_DIVERGENTE';
            }
            const data = primeiraRenovacaoRegular(primeiro!.dueDate, c.beneficioFim, c.ciclo), id = randomUUID();
            r = { id, empresaId, contratacaoId: c.contratacaoId, destinatarioId: c.destinatarioId, primeiroVencimento: primeiro!.dueDate,
                primeiraDataRegular: data, mensagem: mensagemRenovacao(c,id,data,deps.origem), estado: 'PENDENTE',
                avisoTentadoEm: null, avisoEnviadoEm: null, precoAplicadoEm: null, ultimoErro: null };
            // Histórico sem vigente (estado anômalo que a 109 íntegra impede): diagnóstico próprio, nunca raiz nova. Qualquer
            // outra exceção continua subindo (ERRO_REPROCESSAVEL no executor).
            if (!deps.simular) {
                try { r = await repo.criar(r); }
                catch (e) { if (e instanceof Error && e.message === 'HISTORICO_SEM_VIGENTE') return 'ALERTA_HISTORICO_SEM_VIGENTE'; throw e; }
            }
        }
        const revisao = async (erro: string) => {
            if (deps.modoAgendado) return `ALERTA_${erro}`;
            await marcar({ estado: 'REVISAO', erro });
            // Evita gerar desconto indefinidamente quando a janela de aviso foi perdida.
            // Não reativa, não apaga cobrança existente, não encurta acesso já pago.
            s = await p.obterAssinatura(c!.assinaturaId);
            if (identidade(c!,s) && !s!.deleted && s!.status === 'ACTIVE'
                && ((dataValida(s!.nextDueDate) && s!.nextDueDate >= r!.primeiraDataRegular)
                    || ['PRECO_PROVEDOR_DIVERGENTE','PROXIMO_VENCIMENTO_INVALIDO'].includes(erro)) && !deps.simular)
                await p.suspenderGeracao(c!.assinaturaId);
            return erro;
        };
        if (r.estado === 'REVISAO') return revisao(r.ultimoErro ?? 'REVISAO_NECESSARIA');
        let limiteAviso = diasAntes(r.primeiraDataRegular);
        // Janela perdida sem nenhuma tentativa de envio (D-JP-1, automática no cron): o registro vira SUBSTITUIDA e nasce o
        // sucessor com data nova (primeira da série ≥ hoje + 33) e mensagem nova. AVISANDO, REVISAO e aviso enviado ficam fora.
        if (!r.avisoEnviadoEm && hoje > limiteAviso && deps.modoAgendado && r.estado === 'PENDENTE' && !r.avisoTentadoEm) {
            if (deps.capacidade !== '109' || !repo.substituir) return 'ALERTA_JANELA_AVISO_PERDIDA';
            if (deps.simular) return 'REAGENDARIA_AVISO';
            if (!c.destinatarioValido || c.destinatarioId !== r.destinatarioId || c.email !== r.mensagem.para) return 'ALERTA_REAGENDAMENTO_SEM_DESTINATARIO';
            const data = proximaDataDaSerie(r.primeiroVencimento, c.ciclo, diasDepois(hoje, AVISO_FUNDADOR_DIAS + AVISO_ANTECIPADO_DIAS)), id = randomUUID();
            const sucessor: RegistroRenovacao = { id, empresaId, contratacaoId: c.contratacaoId, destinatarioId: c.destinatarioId,
                primeiroVencimento: r.primeiroVencimento, primeiraDataRegular: data, mensagem: mensagemRenovacao(c, id, data, deps.origem, true),
                estado: 'PENDENTE', avisoTentadoEm: null, avisoEnviadoEm: null, precoAplicadoEm: null, ultimoErro: null, substituto: true };
            try { r = await repo.substituir(empresaId, r, sucessor); }
            catch { return 'ALERTA_SUBSTITUICAO_RECUSADA'; }
            reagendado = true;
            limiteAviso = diasAntes(r.primeiraDataRegular);
        }
        if (!r.avisoEnviadoEm) {
            if (hoje < inicioJanelaAviso(r.primeiraDataRegular, r.substituto)) return 'AGUARDANDO_AVISO';
            if (hoje > limiteAviso) return revisao('JANELA_AVISO_PERDIDA');
            if (!c.destinatarioValido || c.destinatarioId !== r.destinatarioId || c.email !== r.mensagem.para)
                return revisao('DESTINATARIO_ALTERADO');
            if (r.avisoTentadoEm && (deps.relogioReal?.() ?? deps.agora()).getTime() - Date.parse(r.avisoTentadoEm) >= 23 * 3600000)
                return revisao('ENVIO_INCERTO_FORA_JANELA');
            if (deps.simular) return 'ENVIARIA_AVISO';
            await marcar({ estado: 'AVISANDO', tentativa: true, erro: null });
            // Payload e chave imutáveis; após 23 h não há retry cego (retenção Resend: 24 h).
            try {
                const envio = await deps.enviar(r.mensagem);
                if (!envio.idExterno?.trim() || envio.idExterno.length > 120) throw new Error('Envio sem identificador.');
                await marcar({ estado: 'AVISADA', envioId: envio.idExterno, erro: null });
            } catch {
                await marcar({ estado: 'AVISANDO', erro: 'ENVIO_INCERTO' }); return 'ENVIO_INCERTO';
            }
            c = await repo.ler(empresaId);
            if (!c || !vigente(c)) return 'CANCELADA';
            r = c.registro!;
        }
        if (!r.avisoEnviadoEm || diaBrasil(new Date(r.avisoEnviadoEm)) > limiteAviso) return revisao('AVISO_FORA_PRAZO');
        // Reconsulta após envio e antes de qualquer aumento. Somente valor: nunca status ACTIVE.
        s = await p.obterAssinatura(c.assinaturaId);
        if (!identidade(c,s)) return revisao('IDENTIDADE_DIVERGENTE');
        if (s!.deleted || s!.status !== 'ACTIVE') { await marcar({ estado: 'CANCELADA' }); return 'CANCELADA'; }
        if (!dataValida(s!.nextDueDate)) return revisao('PROXIMO_VENCIMENTO_INVALIDO');
        if (s!.nextDueDate < r.primeiraDataRegular)
            return s!.valorCentavos === c.valorFinal ? 'AGUARDANDO_ULTIMA_PARCELA' : revisao('PRECO_PROVEDOR_DIVERGENTE');
        const pagamentos = await p.listarCobrancasDaAssinatura(c.assinaturaId);
        const futuras = pagamentos.filter(x => !x.deleted && x.dueDate >= r!.primeiraDataRegular);
        for (const x of futuras) {
            if (!identidadePagamento(c,x) || ![c.valorFinal,posFundador(c)].includes(x.valorCentavos ?? -1)) return revisao('COBRANCA_DIVERGENTE');
            if (x.valorCentavos !== posFundador(c) && !['PENDING','OVERDUE'].includes(x.status)) return revisao('COBRANCA_JA_PROCESSADA');
        }
        if (![c.valorFinal,posFundador(c)].includes(s!.valorCentavos ?? -1)) return revisao('PRECO_PROVEDOR_DIVERGENTE');
        if (deps.simular) return s!.valorCentavos === posFundador(c) && futuras.every(x => x.valorCentavos === posFundador(c!)) ? 'REGULAR' : 'ATUALIZARIA_PRECO';
        if (r.estado !== 'REGULAR') await marcar({ estado: 'APLICANDO', erro: null });
        // Retry após resposta perdida relê o valor, então só repete se ainda necessário.
        if (s!.valorCentavos !== posFundador(c)) await p.atualizarValorAssinatura(c.assinaturaId,posFundador(c));
        for (const x of futuras) {
            const atual = await p.obterCobranca(x.id);
            if (!identidadePagamento(c,atual) || atual!.deleted || atual!.dueDate !== x.dueDate) return revisao('COBRANCA_ALTERADA');
            if (atual!.valorCentavos === posFundador(c)) continue;
            if (atual!.valorCentavos !== c.valorFinal || !['PENDING','OVERDUE'].includes(atual!.status)) return revisao('COBRANCA_JA_PROCESSADA');
            await p.atualizarValorCobranca(atual!,posFundador(c));
        }
        const confirmacao = await p.obterAssinatura(c.assinaturaId);
        const parcelas = await p.listarCobrancasDaAssinatura(c.assinaturaId);
        // Identidade × situação: no modo agendado, identidade divergente é alerta (estado preservado), nunca CANCELADA.
        if (!identidade(c,confirmacao)) {
            if (deps.modoAgendado) return 'ALERTA_IDENTIDADE_DIVERGENTE';
            await marcar({ estado: 'CANCELADA' }); return 'CANCELADA';
        }
        if (confirmacao!.deleted || confirmacao!.status !== 'ACTIVE') { await marcar({ estado: 'CANCELADA' }); return 'CANCELADA'; }
        if (confirmacao!.valorCentavos !== posFundador(c) || parcelas.some(x => !x.deleted && x.dueDate >= r!.primeiraDataRegular
            && (!identidadePagamento(c!,x) || x.valorCentavos !== posFundador(c!)))) return 'AGUARDANDO_CONFIRMACAO_PRECO';
        // B-9: idem para registro já REGULAR. As evidências são imutáveis (075) e ultimo_erro já é nulo.
        if (!(deps.modoAgendado && r.estado === 'REGULAR')) await marcar({ estado: 'REGULAR', regular: true, erro: null });
        return 'REGULAR';
        })();
        return reagendado ? resultadoReagendado(x) : x;
    });
}
