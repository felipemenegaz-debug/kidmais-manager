/** Textos e regras puras do aplicativo do freelancer, usados pela tela e pelo servidor. Sem dependência de servidor. */

/**
 * Versão dos termos do aplicativo (app/equipe-app/termos). Vai para equipe_pessoas.termos_versao no cadastro: mudou o texto, muda
 * a versão. Texto ainda NÃO aprovado por Felipe: a chave EQUIPE_APP_ENABLED só pode ser ligada para o público depois disso.
 */
export const TERMOS_APP_VERSAO = '2026-12-25-minuta7';
/** Versões dos termos que dizem que a Gestão vê celular e endereço. Conta que aceitou texto anterior não mostra esses dados ao buffet. */
export const TERMOS_COM_CONTATO: readonly string[] = ['2026-12-22-minuta5', '2026-12-22-minuta6', '2026-12-25-minuta7'];

/** Tamanho em caracteres, como o char_length do banco (length do JavaScript conta alguns em dobro). */
export const letras = (v: string) => [...v].length;

const SEGREDO = /^[A-Za-z0-9_-]{43}$/;

/** Segredo do link colado pela pessoa: aceita o link inteiro, a mensagem do WhatsApp com o link no meio ou só o código. */
export function segredoDoTexto(texto: string | null | undefined): string | null {
  const t = (texto ?? '').trim();
  if (SEGREDO.test(t)) return t;
  const m = /\/equipe-app\/?#t=([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/.exec(t);
  return m ? m[1] : null;
}

export function linkDoApp(origem: string, segredo: string) { return `${origem.replace(/\/+$/, '')}/equipe-app#t=${segredo}`; }

/** Mensagem para o buffet copiar. O sistema não envia nada. */
export function mensagemDoApp(m: { nome: string; buffet: string; link: string }) {
  const primeiro = m.nome.trim().split(/\s+/)[0] ?? m.nome;
  return `Olá, ${primeiro}! Este é o seu link do aplicativo da equipe de ${m.buffet}. Nele você vê seus convites e suas festas. `
    + `É só seu, não repasse. Vale por 72 horas: ${m.link}`;
}

export const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0] ?? '';

export const MSG_LINK_INDISPONIVEL = 'Este link não vale mais. Peça um novo ao buffet que chamou você.';
export const MSG_JA_TEM_CONTA = 'Já existe uma conta com este CPF. Entre primeiro com o link de um buffet que você já usa e depois abra este link no mesmo aparelho. Se você já usou o aplicativo com este buffet, confira o CPF e a data de nascimento. Perdeu o acesso? Escreva para contato@demerzellabs.com.br.';
export const MSG_MENOR_DE_16 = 'Para trabalhar em festas pelo aplicativo é preciso ter 16 anos ou mais. Quando você fizer 16, vamos gostar de ter você aqui.';
export const MSG_RESPONSAVEL = 'Como você ainda não fez 18 anos, precisamos do nome e do telefone de quem é responsável por você, e da autorização dessa pessoa.';
export const MSG_PARCIAL = 'Seu contato só aparece e só muda num aparelho com todos os seus buffets abertos. Abra aqui o link de cada um.';
export const MSG_LIGAR_PARCIAL = 'Para juntar um buffet novo, abra o link dele no aparelho em que você já usa todos os seus buffets. Se não tiver mais esse aparelho, abra aqui primeiro o link de cada um. Não conseguiu? Escreva para contato@demerzellabs.com.br.';
export const MSG_EXCLUIR_PARCIAL = 'Para excluir a conta, use um aparelho com todos os seus buffets abertos. Não conseguiu? Escreva para contato@demerzellabs.com.br.';
export const MSG_EXCLUIR_INDISPONIVEL = 'Por enquanto, para excluir sua conta, escreva para contato@demerzellabs.com.br.';
export const MSG_SESSAO = 'Seu acesso neste aparelho terminou. Peça um link novo ao buffet.';

const DIAS = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/;

/** "Sábado, 9 de janeiro" a partir do horário local de São Paulo ("2027-01-09T14:00"), sem passar pelo fuso do aparelho. */
export function diaPorExtenso(local: string) {
  const m = LOCAL.exec(local);
  if (!m) return local;
  return `${DIAS[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()]}, ${+m[3]} de ${MESES[+m[2] - 1]}`;
}
/** "14h" ou "14h30". */
export function hora(local: string) { const m = LOCAL.exec(local); return m ? `${+m[4]}h${m[5] === '00' ? '' : m[5]}` : local; }
/** "Sábado, 9 de janeiro, das 14h às 20h". Turno que vira o dia diz "do dia seguinte". */
export function quando(inicio: string, fim: string) {
  return `${diaPorExtenso(inicio)}, das ${hora(inicio)} às ${hora(fim)}${inicio.slice(0, 10) === fim.slice(0, 10) ? '' : ' do dia seguinte'}`;
}
export function lugar(l: { estabelecimento: string | null; salao: string | null }) { return [l.estabelecimento, l.salao].filter(Boolean).join(', '); }
