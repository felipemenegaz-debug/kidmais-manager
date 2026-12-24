import qrcode from 'qrcode-generator';
import { cnpjValido, normalizarCnpj } from '../../cadastro/cnpj.ts';

/**
 * Pix "copia e cola" / QR ESTÁTICO (BR Code, padrão EMV-MPM do Manual de Padrões para Iniciação do Pix do BCB).
 *
 * Gerado localmente a partir da chave Pix DO BUFFET: não chama banco, gateway nem API, e o dinheiro cai direto na
 * conta do buffet. Não há confirmação automática — o recebimento continua sendo registrado na baixa existente.
 * O txid (até 25 alfanuméricos) só identifica a parcela no extrato do buffet; não é garantia de unicidade no banco.
 */

export const TIPOS_CHAVE_PIX = ['CPF', 'CNPJ', 'EMAIL', 'TELEFONE', 'ALEATORIA'] as const;
export type TipoChavePix = typeof TIPOS_CHAVE_PIX[number];

export type ChavePixNormalizada = { tipo: TipoChavePix; chave: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function cpfComDv(cpf: string) {
    if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf))
        return false;
    const dv = (base: string, peso: number) => {
        let soma = 0;
        for (let i = 0; i < base.length; i += 1)
            soma += Number(base[i]) * (peso - i);
        const resto = (soma * 10) % 11;
        return resto === 10 ? 0 : resto;
    };
    return dv(cpf.slice(0, 9), 10) === Number(cpf[9]) && dv(cpf.slice(0, 10), 11) === Number(cpf[10]);
}

/** Normaliza a chave no formato do DICT; devolve null quando não é uma chave válida do tipo informado. */
export function normalizarChavePix(tipo: TipoChavePix, valor: string): ChavePixNormalizada | null {
    const bruto = String(valor ?? '').trim();
    switch (tipo) {
        case 'CPF': {
            const cpf = bruto.replace(/\D/g, '');
            return cpfComDv(cpf) ? { tipo, chave: cpf } : null;
        }
        case 'CNPJ': {
            const cnpj = normalizarCnpj(bruto);
            return cnpjValido(cnpj) ? { tipo, chave: cnpj } : null;
        }
        case 'EMAIL': {
            const email = bruto.toLowerCase();
            return email.length <= 77 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) ? { tipo, chave: email } : null;
        }
        case 'TELEFONE': {
            let digitos = bruto.replace(/\D/g, '');
            if (digitos.length === 10 || digitos.length === 11)
                digitos = '55' + digitos;
            return /^55[1-9]{2}9?\d{8}$/.test(digitos) ? { tipo, chave: '+' + digitos } : null;
        }
        case 'ALEATORIA': {
            const chave = bruto.toLowerCase();
            return UUID.test(chave) ? { tipo, chave } : null;
        }
        default:
            return null;
    }
}

/** Mostra só o necessário para a pessoa reconhecer a chave (nunca a chave inteira em listas ou auditoria). */
export function mascararChavePix(tipo: TipoChavePix, chave: string) {
    if (tipo === 'EMAIL') {
        const [usuario, dominio] = chave.split('@');
        return `${usuario.slice(0, 2)}***@${dominio ?? ''}`;
    }
    if (tipo === 'ALEATORIA')
        return `${chave.slice(0, 4)}…${chave.slice(-4)}`;
    return `${'*'.repeat(Math.max(0, chave.length - 4))}${chave.slice(-4)}`;
}

/** Texto aceito no BR Code: sem acentos, só ASCII imprimível simples, cortado no limite do campo. */
export function textoBrCode(valor: string, maximo: number) {
    return String(valor ?? '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Za-z0-9 .,\-/&]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maximo)
        .trim();
}

/** txid do QR estático: até 25 caracteres [A-Za-z0-9]; "***" quando não há identificador. */
export function txidDaParcela(parcelaId: string) {
    const limpo = String(parcelaId ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    return limpo ? ('KM' + limpo).slice(0, 25) : '***';
}

function campo(id: string, valor: string) {
    if (valor.length > 99)
        throw new Error(`campo ${id} do BR Code acima de 99 caracteres`);
    return id + String(valor.length).padStart(2, '0') + valor;
}

/** CRC16/CCITT-FALSE (polinômio 0x1021, inicial 0xFFFF), exigido no campo 63. */
export function crc16(texto: string) {
    let crc = 0xffff;
    for (const byte of Buffer.from(texto, 'utf8')) {
        crc ^= byte << 8;
        for (let i = 0; i < 8; i += 1)
            crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Campos TLV do EMV (id de 2 dígitos, tamanho de 2 dígitos, valor); truncado, tamanho zero ou id repetido = null. */
function lerTlv(texto: string): Map<string, string> | null {
    const campos = new Map<string, string>();
    let i = 0;
    while (i < texto.length) {
        const cabecalho = texto.slice(i, i + 4);
        if (!/^\d{4}$/.test(cabecalho)) return null;
        const id = cabecalho.slice(0, 2), tamanho = Number(cabecalho.slice(2));
        const valor = texto.slice(i + 4, i + 4 + tamanho);
        if (tamanho === 0 || valor.length !== tamanho || campos.has(id)) return null;
        campos.set(id, valor);
        i += 4 + tamanho;
    }
    return campos;
}

const VALOR_BRCODE = /^(0|[1-9]\d{0,9})(?:\.(\d{1,2}))?$/;

/**
 * Forma da localização do Pix dinâmico (26/25): host e caminho, SEM esquema (o pagador acrescenta https://), só caracteres
 * de URL sem reserva (letras, dígitos, "-", ".", "_", "~", "/", "%"), até 77 caracteres (o que cabe no campo 26 de 99 junto
 * com o GUI). Host com dois rótulos ou mais, sem ponto final, e o último começando por letra (r17 P2: um último rótulo
 * numérico ou "0x.." faz o host ser lido como IPv4 e reescrito). Porta sem zero à esquerda. Grupos: host, porta, caminho.
 */
const LOCALIZACAO_PIX = /^(?=.{5,77}$)((?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?::([1-9]\d{0,4}))?(\/[A-Za-z0-9\-._~/%]+)$/;

/**
 * r17 P2: a localização tem de ser uma URL https válida que o pagador abre COMO ESTÁ ESCRITA. Além da forma: nenhum rótulo
 * IDN/reservado ("ab--"), porta de 1 a 65535, "%" só em sequência percentual válida, nenhum segmento vazio no meio do caminho ("//") nem "." / ".." (também
 * codificados como %2e), e `new URL("https://" + localização)` tem de construir com protocolo https:, sem usuário, senha,
 * consulta nem fragmento, com o mesmo host (a URL só passa o host para minúsculas, o que não muda o destino), a mesma porta
 * (443 é a padrão do https e some na URL) e o mesmo caminho. Qualquer reescrita do construtor = recusado.
 */
export function localizacaoPixValida(localizacao: string): boolean {
    const m = LOCALIZACAO_PIX.exec(localizacao);
    if (!m) return false;
    const [, host, porta, caminho] = m;
    // Rótulo com "--" na 3ª e 4ª posição (IDN "xn--" e reservados): leitores estritos recusam ou reescrevem; nenhum QR de
    // cobrança precisa disso.
    if (/(?:^|\.)[A-Za-z0-9]{2}--/.test(host)) return false;
    if (porta !== undefined && Number(porta) > 65535) return false;
    if (/%(?![0-9A-Fa-f]{2})/.test(caminho)) return false;
    const segmentos = caminho.slice(1).split('/');
    if (segmentos.some((s, i) => (s === '' && i < segmentos.length - 1) || /^(?:\.|%2e){1,2}$/i.test(s))) return false;
    let url: URL;
    try {
        url = new URL('https://' + localizacao);
    } catch {
        return false;
    }
    return url.protocol === 'https:' && url.username === '' && url.password === '' && url.search === '' && url.hash === ''
        && url.hostname === host.toLowerCase() && url.port === (porta === undefined || porta === '443' ? '' : porta)
        && url.pathname === caminho;
}

/**
 * BR Code da COBRANÇA devolvido pelo provedor (r15 P2, r16 P2), conferido ANTES de gravar ou entregar: estrutura TLV do EMV
 * inteira (sem sobra nem campo truncado), 00 = "01" primeiro, 01 (se vier) = "12", 26 no formato DINÂMICO (GUI
 * br.gov.bcb.pix e a localização em 25, sem chave em 01: um Pix estático pela chave pagaria sem liquidar a cobrança), 52
 * com 4 dígitos, 53 = 986, 58 = BR, 59 (até 25) e 60 (até 15), e 63 por último com 4 hex iguais ao CRC16 de tudo antes
 * dele (inclusive "6304"). O valor (54) não é exigido; se vier, tem de ser o emitido (`valorCentavos`). Não serve para o
 * QR estático do buffet (montarBrCodeEstatico), que não passa por aqui.
 */
export function brCodeValido(payload: string, valorCentavos: number): boolean {
    if (!/^[\x20-\x7e]+$/.test(payload)) return false;
    const campos = lerTlv(payload);
    if (!campos) return false;
    const ids = [...campos.keys()];
    if (ids[0] !== '00' || campos.get('00') !== '01') return false;
    const crc = campos.get('63');
    if (ids[ids.length - 1] !== '63' || !crc || !/^[0-9A-Fa-f]{4}$/.test(crc)) return false;
    if (crc16(payload.slice(0, -4)) !== crc.toUpperCase()) return false;
    const conta = lerTlv(campos.get('26') ?? '');
    if (campos.has('01') && campos.get('01') !== '12') return false;
    if (!conta || conta.get('00')?.toLowerCase() !== 'br.gov.bcb.pix' || conta.has('01') || !localizacaoPixValida(conta.get('25') ?? '')) return false;
    if (!/^\d{4}$/.test(campos.get('52') ?? '') || campos.get('53') !== '986' || campos.get('58') !== 'BR') return false;
    const nome = campos.get('59'), cidade = campos.get('60');
    if (!nome || nome.length > 25 || !cidade || cidade.length > 15) return false;
    const valor = campos.get('54');
    if (valor !== undefined) {
        const m = VALOR_BRCODE.exec(valor);
        if (!m || Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) !== valorCentavos) return false;
    }
    return true;
}

export type DadosBrCode = {
    chave: string;
    nomeRecebedor: string;
    cidadeRecebedor: string;
    /** Opcional: sem valor, quem paga digita o valor. */
    valorCentavos?: number | null;
    txid?: string | null;
    descricao?: string | null;
};

export function montarBrCodeEstatico(dados: DadosBrCode) {
    const nome = textoBrCode(dados.nomeRecebedor, 25);
    const cidade = textoBrCode(dados.cidadeRecebedor, 15);
    if (!dados.chave || !nome || !cidade)
        throw new Error('BR Code exige chave, nome e cidade do recebedor');
    const descricao = dados.descricao ? textoBrCode(dados.descricao, 40) : '';
    let conta = campo('00', 'br.gov.bcb.pix') + campo('01', dados.chave);
    if (descricao && conta.length + 4 + descricao.length <= 99)
        conta += campo('02', descricao);
    let valor = '';
    if (dados.valorCentavos !== undefined && dados.valorCentavos !== null) {
        if (!Number.isInteger(dados.valorCentavos) || dados.valorCentavos <= 0 || dados.valorCentavos > 999_999_999_99)
            throw new Error('valor do BR Code inválido');
        valor = campo('54', (dados.valorCentavos / 100).toFixed(2));
    }
    const txid = dados.txid && /^[A-Za-z0-9]{1,25}$/.test(dados.txid) ? dados.txid : '***';
    const semCrc = campo('00', '01')
        + campo('26', conta)
        + campo('52', '0000')
        + campo('53', '986')
        + valor
        + campo('58', 'BR')
        + campo('59', nome)
        + campo('60', cidade)
        + campo('62', campo('05', txid))
        + '6304';
    return semCrc + crc16(semCrc);
}

/** QR em SVG (correção M), gerado no servidor; o navegador só exibe a imagem. */
export function qrSvg(payload: string) {
    const qr = qrcode(0, 'M');
    qr.addData(payload, 'Byte');
    qr.make();
    return qr.createSvgTag({ cellSize: 6, margin: 4, scalable: true });
}
