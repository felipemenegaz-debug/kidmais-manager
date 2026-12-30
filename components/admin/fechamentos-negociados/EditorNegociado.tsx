'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { dialogo } from '@/components/JanelaConfirmacao';
import { adminFetch } from '@/lib/http/admin-fetch';
import { PACOTES_FECHAMENTO_V1 } from '@/components/fechamento/data';
import { usePermissoesAdmin } from '../PermissoesAdmin';
import { resumoDasCausas, useCausasDoDia } from '../CausasDaIndisponibilidade';
import { ROTULO_SITUACAO } from './PropostasDaData';
import { mensagemDoErro } from './mensagens';
import {
  FORMAS, LETRAS, LIMITE_NOME_OPCAO, MAXIMO_DE_OPCOES, abrirOpcao, adicionarOpcao, brl, centavosDe, comMudanca, comPrecosDaTabela, comparacaoComTabela, consultaDoPreco,
  dataCurta, diferencaDasCondicoes, entradaDoFormulario, formularioDaProposta, formularioDoConjunto, formularioVazio, horarioDe, instanteCurto,
  linkDaProposta, partesDoFormulario, partesDoHorario, retirarOpcao, trocarPacote, validadeIso, validadePadrao, valorDaParte,
  type ConteudoCongelado, type Formulario, type PrecoDaTabela,
} from './formulario';
import { avisoDaRevisaoConcluida, caminhoDoPedido, explicacaoDoPedido, revisavel, rotuloDoPedido, type PedidoDaProposta } from './pos-conclusao';
import styles from '../revisao-fechamento.module.css';
import opcoesCss from './opcoes.module.css';

/**
 * Fechamento negociado (etapa 3): editor da proposta (nova ou "Revisar proposta"). Usa as rotas da etapa 2
 * (app/api/admin/propostas-fechamento/**); quem decide papel, horário, pacote e conta é o servidor. A tela só monta a
 * entrada, mostra a prévia e traduz os erros. O link aparece UMA vez (publicação ou novo link) e não é guardado.
 *
 * r4 (Astra r3, troca de desenho): a tela guarda o `estado` da proposta (situação, versão vigente e marca do rascunho)
 *   que corresponde ao formulário na tela e o reenvia em TODA gravação (salvar, publicar, revisar, novo link, cancelar).
 *   O servidor confere sob a trava; qualquer diferença = 409 PROPOSTA_ALTERADA, nada gravado. A tela então mostra um
 *   único quadro ("Abrir a versão atual"), com o formulário digitado visível e travado até o clique. Não há mais tabela de
 *   diferenças, "Manter o que eu digitei" nem formulário pendente sobre outra base.
 * - O `estado` só muda junto com o formulário: pela resposta de uma gravação desta tela ou por uma leitura que aplica o
 *   formulário (abertura, depois da publicação, "Abrir a versão atual"). Leituras de acompanhamento não o mudam.
 * - Prévia presa à revisão do formulário que a pediu; salvar/publicar travam os campos até o resultado.
 * - Orçamento com opções (186, telas aprovadas em 29/12/2026): com `opcoesLigadas`, a mesma tela monta 2 ou 3 opções num link só e
 *   o valor já vem com o preço da tabela. Os campos do pacote mostram a opção aberta; trocar de opção não invalida a prévia. Sem a
 *   chave, a tela é a de sempre.
 * - Criação com chave de intenção gerada uma vez: repetir depois de resposta perdida devolve a mesma proposta; se o
 *   estado devolvido não for o rascunho criado por esta tela, abre o quadro sem reaplicar o formulário.
 */

/** Opção de um conjunto gravado (186). */
type OpcaoGravada = { versaoId: string; numero: number; nome: string; recomendada: boolean; conteudo: ConteudoCongelado };
type Versao = { opcao?: { nome: string } | null; numero: number; publicada: boolean; publicadoEm: string | null; publicadoPor: string | null; validaAte: string | null; valorContratoCentavos: number | null };
// r5 (Astra r4 P1): `geracaoLink` = geração do link (valor opaco do servidor; null sem link). Muda a cada novo link.
type Estado = { situacao: string; versaoVigenteId: string | null; marcaRascunho: string | null; geracaoLink: string | null };
type Detalhe = {
  id: string; situacao: string; estado: Estado; nomeReferencia: string; linkEmitidoEm: string | null; fechamentoId: string | null;
  enderecoBuffet: string | null;
  vigente: { id: string; validaAte: string | null; motivoInterno: string | null; conteudo: ConteudoCongelado } | null;
  rascunho: { versaoBaseId: string | null; validaAte: string | null; motivoInterno: string | null; conteudo: ConteudoCongelado; opcoes?: OpcaoGravada[] | null } | null;
  /** 186: as opções publicadas em vigor e, na concluída, a que a família escolheu; null = um pacote só. */
  conjunto?: { escolhidaId: string | null; opcoes: OpcaoGravada[] } | null;
  versoes: Versao[];
  /** Etapa 5: situação do pedido da proposta concluída (null nas demais). */
  pedido?: PedidoDaProposta | null;
  /** r3 (Astra r2 P2): salão efetivo do pedido da concluída e a origem (atribuído pela equipe ou o da proposta). */
  salaoEfetivo?: { id: string; nome: string; origem: 'EQUIPE' | 'PROPOSTA' } | null;
};
type Horario = { inicio: string; fim: string; ajusteMinutos: number; status: string };
type Periodo = { configuracaoId: string; nome: string; codigo: string; horarios: Horario[] };
type Agenda = {
  unidades: Array<{ id: string; nome: string }>; regime: { principalNome: string } | null;
  pacotes: Array<{ id: string; nome: string }>; periodos: Periodo[] | null;
};
type Salao = { id: string; nome: string; elegivel: boolean; ocupacoes: unknown[] };
type Adicional = { codigo?: string; nome: string; preco: number; unidadeCobranca: string };
/** r3 (Astra r2 P1): a prévia traz a assinatura das condições resolvidas; publicar/aplicar só com ela, para o formulário atual. */
type Previa = { horario: { situacao: 'LIVRE' | 'OCUPADO'; mensagem: string | null }; conteudo: ConteudoCongelado | null; assinaturaCondicoes: string | null; avisoPrazoPix?: string | null;
  opcoes?: Array<{ nome: string | null; recomendada: boolean; conteudo: ConteudoCongelado }> };
type Inicial = { unidadeId: string; data: string; pacote: string; configuracaoId: string };
type Resultado = { ok: true; data: unknown } | { ok: false; mensagem: string; status: number; codigo: string; detalhes?: unknown };
const API = '/api/admin/propostas-fechamento';
const json = (corpo: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });

async function chamar(url: string, init?: RequestInit): Promise<Resultado> {
  try {
    const r = await adminFetch(url, init ?? { cache: 'no-store' });
    const corpo = await r.json().catch(() => null);
    if (r.ok && corpo?.ok !== false) return { ok: true, data: corpo?.data ?? corpo };
    return { ok: false, mensagem: mensagemDoErro(r.status, corpo), status: r.status, codigo: typeof corpo?.codigo === 'string' ? corpo.codigo : '',
      detalhes: corpo?.detalhes ?? null };
  } catch {
    return { ok: false, mensagem: mensagemDoErro(0, null), status: 0, codigo: '' };
  }
}

/** Resposta perdida ou falha do servidor: o pedido pode ter sido gravado, então a repetição usa a mesma identidade. */
const resultadoIncerto = (r: Resultado) => !r.ok && (r.status === 0 || r.status >= 500);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MENSAGEM_INCERTA = 'Não foi possível confirmar o resultado no servidor. O que você digitou foi mantido; tente de novo (repetir o mesmo pedido não duplica a proposta).';

/**
 * Gravação do editor (r3, Astra r2 P2): 2xx com corpo ilegível ou sem os campos esperados é resultado INCERTO (status 0),
 * nunca sucesso; a tela libera os controles e a repetição usa a mesma identidade (chave de criação ou de publicação).
 */
async function gravar(url: string, init: RequestInit, valido: (d: Record<string, unknown>) => boolean): Promise<Resultado> {
  const r = await chamar(url, init);
  if (!r.ok) return r;
  if (r.data && typeof r.data === 'object' && valido(r.data as Record<string, unknown>)) return r;
  return { ok: false, mensagem: MENSAGEM_INCERTA, status: 0, codigo: 'RESPOSTA_INCERTA' };
}
const ehUuid = (v: unknown) => typeof v === 'string' && UUID.test(v);
const texto = (v: unknown) => typeof v === 'string' && v.length > 0;
const MARCA = /^[0-9a-f]{64}$/;
/** Estado devolvido pelo servidor (r4; r5 com a geração do link): sem os quatro campos no formato, a resposta é incerta. */
const estadoValido = (v: unknown): v is Estado => {
  if (!v || typeof v !== 'object') return false;
  const e = v as Record<string, unknown>;
  return ['RASCUNHO', 'EMITIDA', 'CONCLUIDA', 'CANCELADA'].includes(e.situacao as string)
    && (e.versaoVigenteId === null || ehUuid(e.versaoVigenteId))
    && (e.marcaRascunho === null || (typeof e.marcaRascunho === 'string' && MARCA.test(e.marcaRascunho)))
    && (e.geracaoLink === null || (typeof e.geracaoLink === 'string' && MARCA.test(e.geracaoLink)));
};
const mesmoEstado = (a: Estado | null, b: Estado | null) => Boolean(a && b)
  && a!.situacao === b!.situacao && a!.versaoVigenteId === b!.versaoVigenteId && a!.marcaRascunho === b!.marcaRascunho
  && a!.geracaoLink === b!.geracaoLink;
const RESPOSTA = {
  criacao: (d: Record<string, unknown>) => ehUuid(d.propostaId) && estadoValido(d.estado)
    && (d.marcaCriacao === null || (typeof d.marcaCriacao === 'string' && MARCA.test(d.marcaCriacao))),
  rascunho: (d: Record<string, unknown>) => ehUuid(d.propostaId) && texto(d.versaoId) && estadoValido(d.estado),
  publicacao: (d: Record<string, unknown>) => texto(d.versaoId) && (d.token === null || typeof d.token === 'string') && estadoValido(d.estado),
  novoLink: (d: Record<string, unknown>) => typeof d.token === 'string' && d.token.length > 0 && estadoValido(d.estado),
  cancelamento: (d: Record<string, unknown>) => d.situacao === 'CANCELADA' && estadoValido(d.estado),
  // Etapa 5: revisão da proposta concluída (POST .../revisar-concluida); a proposta continua CONCLUIDA.
  revisaoConcluida: (d: Record<string, unknown>) => texto(d.versaoId) && d.situacao === 'CONCLUIDA' && estadoValido(d.estado),
  detalhe: (d: Record<string, unknown>) => ehUuid(d.id) && typeof d.situacao === 'string' && Array.isArray(d.versoes) && estadoValido(d.estado),
};
/** r3: prévia que vale para publicar/aplicar: horário livre, conteúdo e assinatura no formato (com opções, uma por opção, em sequência). */
const previaValida = (p: Previa | null): p is Previa & { conteudo: ConteudoCongelado; assinaturaCondicoes: string } =>
  Boolean(p && p.horario.situacao === 'LIVRE' && p.conteudo && typeof p.assinaturaCondicoes === 'string'
    && /^[0-9a-f]+$/.test(p.assinaturaCondicoes) && p.assinaturaCondicoes.length === 64 * (p.opcoes?.length || 1));
/** r3: prévia nova devolvida no 409 CONDICOES_MUDARAM (detalhes.previa); fora do formato = null. */
function previaDoConflito(detalhes: unknown): Previa | null {
  const p = detalhes && typeof detalhes === 'object' ? (detalhes as { previa?: unknown }).previa : null;
  if (!p || typeof p !== 'object') return null;
  const c = p as Previa;
  return previaValida(c) ? c : null;
}
/** Conflito de estado (r4) e o código antigo da r1–r3: o mesmo quadro. */
const CONFLITO = new Set(['PROPOSTA_ALTERADA', 'PROPOSTA_REVISADA']);

/** Pacotes contratáveis da empresa (os mesmos da Agenda); a dona usa a lista V1 e os extras dela (F1, 09/12/2026). */
async function lerPacotes(): Promise<Array<{ id: string }>> {
  const r = await chamar('/api/admin/disponibilidade');
  const corpo = r.ok && r.data && typeof r.data === 'object' ? r.data as Record<string, unknown> : {};
  return pacotesDaAgenda(corpo);
}

/** `pacotes` da empresa; na dona (null), os sete V1 e depois `pacotesExtras` (P_…). */
function pacotesDaAgenda(b: Record<string, unknown>): Array<{ id: string; nome: string }> {
  if (Array.isArray(b.pacotes)) return b.pacotes as Array<{ id: string; nome: string }>;
  const extras = Array.isArray(b.pacotesExtras) ? b.pacotesExtras as Array<{ id: string; nome: string }> : [];
  return [...PACOTES_FECHAMENTO_V1.map((p) => ({ id: p.id, nome: p.nome })), ...extras.map((p) => ({ id: p.id, nome: p.nome }))];
}

/**
 * Leitura presa à chave (endereço): a resposta de um endereço antigo nunca aparece no lugar da nova. Devolve null
 * enquanto carrega, `{ erro: true }` quando a leitura falhou (ou veio fora do formato) e `{ valor }` quando leu.
 */
function useLeitura<T>(url: string | null, extrair: (corpo: Record<string, unknown>) => T | null) {
  const [lido, setLido] = useState<{ url: string; valor: T | null } | null>(null);
  const extrairRef = useRef(extrair);
  useEffect(() => {
    if (!url) return;
    let ativo = true;
    adminFetch(url, { cache: 'no-store' })
      .then(async (r) => (r.ok ? extrairRef.current(await r.json()) : null))
      .catch(() => null)
      .then((valor) => { if (ativo) setLido({ url, valor }); });
    return () => { ativo = false; };
  }, [url]);
  if (!url || lido?.url !== url) return null;
  return lido.valor === null ? { erro: true as const } : { valor: lido.valor };
}
/**
 * Preço da tabela de cada endereço pedido (um por pacote do formulário). Ausente = ainda lendo; null = a tabela não tem preço para o
 * caso; 'erro' = não deu para ler (`repetir` lê de novo). Depois da primeira leitura, espera a digitação parar antes de pedir.
 */
const ESPERA_DO_PRECO = 300;
function usePrecosDaTabela(urls: string[]) {
  const [lidos, setLidos] = useState<Record<string, PrecoDaTabela | null | 'erro'>>({});
  const [tentativa, setTentativa] = useState(0);
  const pedidos = useRef(new Set<string>());
  const chave = urls.join('\n');
  useEffect(() => {
    const novos = (chave ? chave.split('\n') : []).filter((url) => !pedidos.current.has(url));
    if (!novos.length) return;
    const ler = () => novos.forEach((url) => {
      pedidos.current.add(url);
      void chamar(url).then((r) => {
        const corpo = r.ok && r.data && typeof r.data === 'object' ? r.data as { preco?: PrecoDaTabela | null } : null;
        const valido = corpo !== null && (corpo.preco === null || (typeof corpo.preco?.centavos === 'number' && ['POR_CONVIDADO', 'VALOR_FECHADO'].includes(corpo.preco.modo)));
        if (!valido) pedidos.current.delete(url);
        setLidos((l) => ({ ...l, [url]: valido ? corpo.preco ?? null : 'erro' }));
      });
    });
    if (!pedidos.current.size) { ler(); return; }
    const espera = setTimeout(ler, ESPERA_DO_PRECO);
    return () => clearTimeout(espera);
  }, [chave, tentativa]);
  const repetir = (url: string) => {
    setLidos((l) => Object.fromEntries(Object.entries(l).filter(([k]) => k !== url)));
    setTentativa((n) => n + 1);
  };
  return { lidos, repetir };
}

/** O que mudou entre duas prévias; com opções, cada linha diz de qual opção é. */
function mudancasDaPrevia(antes: Previa, depois: Previa) {
  if (depois.opcoes?.length && antes.opcoes?.length === depois.opcoes.length) {
    return depois.opcoes.flatMap((o, i) => diferencaDasCondicoes(antes.opcoes![i].conteudo, o.conteudo).map((l) => `${LETRAS[i]}. ${o.nome}: ${l}`));
  }
  return antes.conteudo && depois.conteudo ? diferencaDasCondicoes(antes.conteudo, depois.conteudo) : [];
}

const valorLido = <T,>(l: { valor: T } | { erro: true } | null): T | null => (l && 'valor' in l ? l.valor : null);

export default function EditorNegociado({ propostaId: idInicial, inicial, opcoesLigadas = false }: {
  propostaId: string | null; inicial: Inicial | null; opcoesLigadas?: boolean;
}) {
  const permissoes = usePermissoesAdmin();
  const gestao = permissoes?.gestaoEmpresa === true;
  const [propostaId, setPropostaId] = useState(idInicial);
  const [detalhe, setDetalhe] = useState<Detalhe | null>(null);
  const [carregando, setCarregando] = useState(Boolean(idInicial));
  const [form, setForm] = useState<Formulario>(() => formularioVazio(inicial, opcoesLigadas));
  const [previa, setPrevia] = useState<Previa | null>(null);
  // r3 (Astra r2 P1): 409 CONDICOES_MUDARAM — a prévia conferida antes e a nova (mostrada); só um novo clique confirma.
  const [condicoesMudaram, setCondicoesMudaram] = useState<{ antes: Previa } | null>(null);
  const [mensagem, setMensagem] = useState('');
  const [aviso, setAviso] = useState('');
  // 'previa' deixa os campos editáveis (a resposta é descartada se mudarem); 'gravando' trava os campos.
  const [enviando, setEnviando] = useState<'previa' | 'gravando' | null>(null);
  // O link do momento (publicação ou novo link): só na memória desta tela, mostrado uma vez.
  // r3: o endereço do buffet vem junto com o token (publicar/novo link), para o link ficar visível mesmo se a releitura falhar.
  // r5 (Astra r4 P3): o link fica preso à geração que o emitiu; um detalhe com outra geração (alguém gerou outro link) o tira
  // da área de cópia. Falha de leitura ou a mesma geração: o link continua.
  const [linkUnico, setLinkUnico] = useState<{ segredo: string; endereco: string | null; copiado: boolean; geracao: string | null } | null>(null);
  const [revisao, setRevisao] = useState(0);
  // r3 (Astra r2 P2): a releitura do detalhe falhou; a tela oferece "Tentar de novo" e a publicação fica bloqueada.
  const [falhaLeitura, setFalhaLeitura] = useState(false);
  // r4: estado da proposta que corresponde ao formulário na tela (null = ainda não veio de leitura nem de gravação).
  const [estado, setEstadoTela] = useState<Estado | null>(null);
  const estadoRef = useRef<Estado | null>(null);
  // r4: a próxima leitura aplica o formulário gravado e o estado juntos (abertura, depois de publicar, "Abrir a versão atual").
  const [aplicando, setAplicando] = useState(Boolean(idInicial));
  const aplicarNaLeitura = useRef(Boolean(idInicial));
  // r4: 409 PROPOSTA_ALTERADA: quadro único; formulário visível e travado até "Abrir a versão atual".
  const [conflito, setConflito] = useState(false);
  // r4 (Astra r3 P2): a proposta existe com certeza (leitura ou gravação confirmada); um 404 depois disso é falha de
  // leitura (mantém o link e oferece "Tentar de novo"), nunca "proposta inexistente".
  const existe = useRef(false);
  // A proposta foi criada (ou recuperada) por esta tela: o formulário continua na tela enquanto o detalhe carrega.
  const [assumida, setAssumida] = useState(false);
  // Troca de pacote: o horário escolhido precisa existir na disponibilidade do pacote novo.
  const [horarioAConferir, setHorarioAConferir] = useState(false);
  const publicacao = useRef<{ chave: string; corpo: string } | null>(null);
  // Criação (r1 Astra P2): chave de intenção gerada uma vez e a MESMA entrada, reenviadas enquanto o resultado é incerto.
  const criacao = useRef<{ chave: string; entrada: Record<string, unknown> } | null>(null);
  const horarioInicial = useRef(inicial?.configuracaoId ?? '');
  const formRef = useRef(form);
  const revisaoForm = useRef(0);
  // O quadro de conflito estava aberto quando a leitura foi pedida (aviso depois de aplicar).
  const conflitoRef = useRef(false);
  // Etapa 5: modo "Revisar condições" da proposta concluída (só a Gestão, só com o pedido revisável). A unidade e o nome
  // ficam travados; a publicação vai para .../revisar-concluida; a prévia mostra a diferença para as condições em vigor.
  const [revisandoConcluida, setRevisandoConcluida] = useState(false);
  // Orçamento com opções: o botão usado some da tela; o foco vai para um ponto que fica e o leitor de tela ouve o que mudou.
  const [avisoOpcoes, setAvisoOpcoes] = useState('');
  const focar = useRef<'opcao' | 'pacote' | 'valor' | null>(null);
  const tituloOpcaoRef = useRef<HTMLHeadingElement>(null);
  const pacoteRef = useRef<HTMLSelectElement>(null);
  const valorRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const alvo = focar.current;
    if (!alvo) return;
    focar.current = null;
    ({ opcao: tituloOpcaoRef, pacote: pacoteRef, valor: valorRef })[alvo].current?.focus();
  });

  function definirEstado(valor: Estado | null) {
    estadoRef.current = valor;
    setEstadoTela(valor);
  }

  function marcarAplicacao(valor: boolean) {
    aplicarNaLeitura.current = valor;
    setAplicando(valor);
  }

  /** 409 de estado: o quadro substitui qualquer mensagem (inclusive "Recarregue a página"); nada foi gravado. */
  function abrirConflito() {
    setConflito(true);
    setMensagem('');
    setAviso('');
  }

  function aplicarForm(f: Formulario) {
    formRef.current = f;
    revisaoForm.current += 1;
    setForm(f);
    // r3: qualquer edição invalida a prévia e a assinatura (publicar/aplicar voltam a pedir "Ver prévia").
    setPrevia(null);
    setCondicoesMudaram(null);
  }

  // Detalhe da proposta (Revisar proposta).
  useEffect(() => {
    if (!propostaId) return;
    let ativo = true;
    void gravar(`${API}/${encodeURIComponent(propostaId)}`, { cache: 'no-store' }, RESPOSTA.detalhe).then(async (r) => {
      // O pacote gravado é um código; a lista da tela (empresa dona: ids V1) diz qual id selecionar.
      const pacotes = r.ok ? await lerPacotes() : [];
      if (!ativo) return;
      setCarregando(false);
      if (!r.ok) {
        // r4 (Astra r3 P2): só o 404 de uma proposta que esta tela nunca viu é "inexistente"; depois de leitura ou gravação
        // confirmada, é falha de leitura: o link do momento continua e a tela oferece "Tentar de novo".
        const inexistente = r.status === 404 && !existe.current;
        setFalhaLeitura(!inexistente);
        setMensagem(inexistente ? r.mensagem : `Não foi possível carregar a proposta. ${r.mensagem}`);
        return;
      }
      existe.current = true;
      setFalhaLeitura(false);
      const d = r.data as Detalhe;
      setDetalhe(d);
      setLinkUnico((l) => (l && l.geracao !== d.estado.geracaoLink ? null : l));
      if (!aplicarNaLeitura.current) return;
      // Formulário e estado chegam juntos, da mesma leitura.
      // r2 (Astra r1 P1): a concluída abre e recarrega só da vigente (o que a cliente aceitou). Um rascunho anterior à
      // conclusão nunca entra no formulário; a marca dele continua no estado esperado (o servidor o descarta ao aplicar).
      const gravado = d.situacao === 'CONCLUIDA' ? d.vigente : (d.rascunho ?? d.vigente);
      // 186: rascunho com opções, ou o conjunto publicado; a concluída revisa só a opção escolhida (a vigente).
      const conjunto = d.situacao === 'CONCLUIDA' ? null : d.rascunho ? d.rascunho.opcoes : d.conjunto?.opcoes;
      if (gravado) aplicarForm(conjunto?.length
        ? formularioDoConjunto(conjunto, gravado.motivoInterno, gravado.validaAte, pacotes)
        : formularioDaProposta(gravado.conteudo, gravado.motivoInterno, gravado.validaAte, pacotes));
      setHorarioAConferir(false);
      definirEstado(d.estado);
      marcarAplicacao(false);
      if (conflitoRef.current) setAviso('Formulário recarregado com a versão atual.');
      conflitoRef.current = false;
      setConflito(false);
    });
    return () => { ativo = false; };
  }, [propostaId, revisao]);

  const horario = partesDoHorario(form.horario);
  const emOpcoes = form.opcoes.length > 0;
  const parametrosAgenda = new URLSearchParams();
  if (form.data) parametrosAgenda.set('data', form.data);
  if (form.unidadeId) parametrosAgenda.set('unidadeId', form.unidadeId);
  if (form.pacote && form.data) parametrosAgenda.set('pacote', form.pacote);
  const agenda = valorLido(useLeitura<Agenda>(`/api/admin/disponibilidade?${parametrosAgenda}`, (b) => ({
    unidades: Array.isArray(b.unidades) ? b.unidades as Agenda['unidades'] : [],
    regime: b.regime && typeof (b.regime as { principalNome?: unknown }).principalNome === 'string' ? b.regime as Agenda['regime'] : null,
    pacotes: pacotesDaAgenda(b),
    periodos: Array.isArray(b.dias) && b.dias[0] ? (b.dias[0] as { periodos: Periodo[] }).periodos : null,
  })));
  const parametrosSaloes = new URLSearchParams({ data: form.data });
  if (form.unidadeId) parametrosSaloes.set('unidadeId', form.unidadeId);
  const saloes = valorLido(useLeitura<Salao[]>(form.data ? `/api/admin/agenda/saloes-do-dia?${parametrosSaloes}` : null,
    (b) => ((b.data as { saloes?: Salao[] } | undefined)?.saloes ?? [])));
  const convidadosNum = Number(form.convidados);
  const consultaAdicionais = form.pacote && form.data && Number.isInteger(convidadosNum) && convidadosNum > 0
    ? `${API}/adicionais?${new URLSearchParams({ pacote: form.pacote, data: form.data, convidados: String(convidadosNum) })}`
    : null;
  const adicionaisLidos = useLeitura<Adicional[]>(consultaAdicionais, (b) => {
    const lista = (b.data as { adicionais?: unknown } | undefined)?.adicionais;
    return Array.isArray(lista) ? lista as Adicional[] : null;
  });
  // Preço da tabela (só com a chave das opções): preenche o valor de cada parte enquanto ninguém o digita.
  const { lidos: precos, repetir: repetirPreco } = usePrecosDaTabela(opcoesLigadas
    ? [...new Set(partesDoFormulario(form).map((o) => consultaDoPreco(form, o.pacote)).filter((u): u is string => u !== null))] : []);
  const precoLido = (f: Formulario, pacote: string) => { const url = opcoesLigadas ? consultaDoPreco(f, pacote) : null; return url ? precos[url] : undefined; };
  const precoDe = (f: Formulario) => (pacote: string) => { const p = precoLido(f, pacote); return p === 'erro' ? null : p; };
  const causasDe = useCausasDoDia(form.data || null, form.unidadeId, 0);

  // Horário em foco vindo da Agenda: o padrão (sem ajuste) daquele horário configurado, quando a data o tiver.
  useEffect(() => {
    if (!horarioInicial.current || !agenda?.periodos) return;
    const periodo = agenda.periodos.find((p) => p.configuracaoId === horarioInicial.current);
    horarioInicial.current = '';
    const padrao = periodo?.horarios.find((h) => h.ajusteMinutos === 0) ?? periodo?.horarios[0];
    if (periodo && padrao) {
      setForm((f) => {
        if (f.horario) return f;
        const novo = { ...f, horario: horarioDe(periodo.configuracaoId, padrao.inicio, padrao.fim, padrao.ajusteMinutos) };
        formRef.current = novo;
        return novo;
      });
    }
  }, [agenda]);

  const situacao = detalhe?.situacao ?? null;
  // Etapa 5: a concluída só entra no formulário pelo modo "Revisar condições", com o pedido revisável e a Gestão.
  const modoConcluida = revisandoConcluida && situacao === 'CONCLUIDA' && gestao && revisavel(detalhe?.pedido);
  const editavel = !propostaId || (detalhe !== null && (['RASCUNHO', 'EMITIDA', 'EXPIRADA'].includes(situacao ?? '') || modoConcluida));
  const publicada = situacao === 'EMITIDA' || situacao === 'EXPIRADA';
  const periodos = agenda?.periodos ?? null;
  // Com opções, o início é o mesmo em todas e o término segue cada pacote: o horário escolhido é reconhecido só pelo início.
  const horarioListado = (periodos ?? []).flatMap((p) => p.horarios.filter((h) => (emOpcoes
    ? p.configuracaoId === horario.configuracaoId && h.inicio === horario.inicio && h.ajusteMinutos === horario.ajusteMinutos
    : horarioDe(p.configuracaoId, h.inicio, h.fim, h.ajusteMinutos) === form.horario)).map((h) => horarioDe(p.configuracaoId, h.inicio, h.fim, h.ajusteMinutos)))[0];
  const horarioNaLista = Boolean(horarioListado);
  // Depois da troca de pacote: horários do pacote novo ainda carregando, ou o horário escolhido deixou de existir nele.
  const horarioPendente = horarioAConferir && Boolean(form.horario) && (periodos === null || !horarioNaLista);
  const horarioSumiu = horarioPendente && periodos !== null;
  // Salvar/publicar e a releitura que reaplica o formulário: campos travados (nada digitado nesse meio é apagado).
  // r4: também com o quadro de conflito aberto, enquanto a leitura aplica o formulário e enquanto não há estado.
  const bloqueado = enviando === 'gravando' || conflito || aplicando || (propostaId !== null && estado === null);
  // Revisar ou publicar a primeira vez: decidido pelo estado do formulário na tela, não pela última leitura.
  const revisando = estado !== null && estado.situacao !== 'RASCUNHO';

  function mudar<K extends keyof Formulario>(campo: K, valor: Formulario[K]) {
    if (campo === 'horario') setHorarioAConferir(false);
    aplicarForm(comMudanca(formRef.current, { [campo]: valor }));
  }

  function mudarPacote(pacote: string, lista: Array<{ id: string; nome: string }>) {
    if (pacote !== formRef.current.pacote) setHorarioAConferir(true);
    aplicarForm(trocarPacote(formRef.current, pacote, lista, opcoesLigadas));
  }

  /** Orçamento com opções: mudar a lista (acrescentar, retirar) reconfere o horário com o pacote que ficou aberto. */
  function mudarOpcoes(novo: Formulario) {
    setHorarioAConferir(true);
    aplicarForm(novo);
    focar.current = novo.opcoes.length ? 'opcao' : 'pacote';
  }

  function acrescentarOpcao(lista: Array<{ id: string; nome: string }>) {
    const novo = adicionarOpcao(formRef.current, lista);
    mudarOpcoes(novo);
    setAvisoOpcoes(`Opção ${LETRAS[novo.aberta]} adicionada. O orçamento tem ${novo.opcoes.length} opções.`);
  }

  function retirarAberta() {
    const letra = LETRAS[formRef.current.aberta];
    const novo = retirarOpcao(formRef.current);
    mudarOpcoes(novo);
    setAvisoOpcoes(`Opção ${letra} retirada. ${novo.opcoes.length ? `Agora está aberta a opção ${LETRAS[novo.aberta]}.` : 'A proposta voltou a ter um pacote só.'}`);
  }

  function recomendarAberta() {
    mudar('recomendada', formRef.current.aberta);
    focar.current = 'opcao';
    setAvisoOpcoes(`Opção ${LETRAS[formRef.current.aberta]} marcada como recomendada.`);
  }

  function usarPrecoDaTabela() {
    aplicarForm(comMudanca(formRef.current, { valorAuto: true, valor: '' }));
    focar.current = 'valor';
    setAvisoOpcoes(`${formRef.current.opcoes.length ? `Opção ${LETRAS[formRef.current.aberta]}: valor` : 'Valor'} de volta ao preço da tabela.`);
  }

  function lerPrecoDeNovo() {
    const url = consultaDoPreco(formRef.current, formRef.current.pacote);
    if (url) repetirPreco(url);
    focar.current = 'valor';
  }

  /** Só troca a opção na tela: a prévia conferida continua valendo. */
  function abrirAba(i: number) {
    const novo = abrirOpcao(formRef.current, i);
    formRef.current = novo;
    setForm(novo);
  }

  /** Recusa que aponta uma opção (`detalhes.opcao`): a tela abre a opção com o problema. */
  function abrirOpcaoDoErro(r: Extract<Resultado, { ok: false }>) {
    const i = r.detalhes && typeof r.detalhes === 'object' ? (r.detalhes as { opcao?: unknown }).opcao : null;
    if (typeof i === 'number' && formRef.current.opcoes[i]) abrirAba(i);
  }

  function montar() {
    if (horarioPendente) {
      setMensagem(horarioSumiu
        ? 'Confira: o horário escolhido não existe no pacote novo. Escolha o horário de novo.'
        : 'Confira: aguarde os horários do pacote novo e confirme o horário.');
      return null;
    }
    const atual = formRef.current;
    if (partesDoFormulario(atual).some((o) => o.valorAuto && consultaDoPreco(atual, o.pacote) !== null && precoLido(atual, o.pacote) === undefined)) {
      setMensagem('Aguarde o preço da tabela aparecer no campo de valor e tente de novo.');
      return null;
    }
    const r = entradaDoFormulario(comPrecosDaTabela(atual, precoDe(atual)));
    if ('faltando' in r) {
      setMensagem(`Confira: ${r.faltando.join(', ')}.`);
      if (r.opcao !== undefined) abrirAba(r.opcao);
      return null;
    }
    return r.entrada;
  }

  /**
   * Proposta recém-criada (ou recuperada): grava o endereço sem recarregar a tela (o link do momento continua na memória)
   * e lê o detalhe só para acompanhar; o formulário digitado continua na tela.
   */
  function assumirProposta(id: string) {
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      window.history.replaceState(window.history.state, '', `/admin/fechamentos/negociados/${encodeURIComponent(id)}`);
    }
    existe.current = true;
    setAssumida(true);
    setPropostaId(id);
  }

  /**
   * Cria o rascunho com a chave de intenção da tela. Enquanto o resultado for incerto (rede, 5xx, corpo ilegível ou sem
   * `propostaId`/`estado` válidos), a repetição reenvia a MESMA chave e a MESMA entrada (o servidor devolve a proposta já
   * criada); recusa definitiva zera a intenção.
   *
   * r4 (Astra r3 P1): o estado devolvido precisa ser o rascunho criado por esta tela (RASCUNHO, sem vigente, marca da
   * criação). Se outra aba já salvou ou publicou, `conflito` = true: a tela assume o id e abre o quadro, sem reaplicar o
   * formulário e sem gravar nada por cima.
   */
  async function criar(entrada: Record<string, unknown>): Promise<{ r: Resultado; conflito: boolean }> {
    if (!criacao.current) criacao.current = { chave: `nova-${crypto.randomUUID()}`, entrada };
    const r = await gravar(API, json({ ...criacao.current.entrada, chaveIntencao: criacao.current.chave }), RESPOSTA.criacao);
    if (r.ok || !resultadoIncerto(r)) criacao.current = null;
    if (!r.ok) return { r, conflito: false };
    const d = r.data as { estado: Estado; marcaCriacao: string | null };
    const esperado: Estado = { situacao: 'RASCUNHO', versaoVigenteId: null, marcaRascunho: d.marcaCriacao, geracaoLink: null };
    if (!d.marcaCriacao || !mesmoEstado(d.estado, esperado)) return { r, conflito: true };
    definirEstado(d.estado);
    return { r, conflito: false };
  }

  /** PUT do rascunho com o estado que a tela viu (r4): o servidor confere sob a trava e devolve o estado novo. */
  async function gravarRascunho(id: string, entrada: Record<string, unknown>) {
    const r = await gravar(`${API}/${encodeURIComponent(id)}`, { ...json({ ...entrada, estadoEsperado: estadoRef.current }), method: 'PUT' },
      RESPOSTA.rascunho);
    if (r.ok) definirEstado((r.data as { estado: Estado }).estado);
    return r;
  }

  async function verPrevia() {
    const entrada = montar();
    if (!entrada) return;
    const pedida = revisaoForm.current;
    setEnviando('previa'); setMensagem(''); setAviso('');
    // r2 (Astra r1 P3): a prévia da concluída é calculada no contexto da proposta (mesmo critério físico da aplicação).
    const rotaPrevia = modoConcluida && propostaId ? `${API}/${encodeURIComponent(propostaId)}/previa-revisao-concluida` : `${API}/previa`;
    const r = await chamar(rotaPrevia, json(entrada));
    setEnviando(null);
    // A resposta vale só para o formulário que a pediu; se algum campo mudou, é descartada.
    if (pedida !== revisaoForm.current) return;
    setCondicoesMudaram(null);
    if (!r.ok) { setPrevia(null); setMensagem(r.mensagem); abrirOpcaoDoErro(r); return; }
    setPrevia(r.data as Previa);
  }

  function aoFalhar(r: Extract<Resultado, { ok: false }>) {
    if (CONFLITO.has(r.codigo)) { abrirConflito(); return; }
    setMensagem(r.mensagem);
    abrirOpcaoDoErro(r);
  }

  async function salvarRascunho() {
    const entrada = montar();
    if (!entrada) return;
    setEnviando('gravando'); setMensagem(''); setAviso('');
    let id = propostaId;
    let r: Resultado;
    if (id) {
      r = await gravarRascunho(id, entrada);
    } else {
      const pedido = criacao.current?.entrada ?? entrada;
      const criada = await criar(entrada);
      r = criada.r;
      if (r.ok) {
        id = (r.data as { propostaId: string }).propostaId;
        if (criada.conflito) {
          setEnviando(null);
          assumirProposta(id);
          abrirConflito();
          return;
        }
        // Repetição de uma criação incerta: a proposta tem a entrada da primeira tentativa; grava a atual por cima, com o
        // estado do rascunho criado (se outra aba mexeu nesse meio, 409 e o quadro).
        if (JSON.stringify(pedido) !== JSON.stringify(entrada)) r = await gravarRascunho(id, entrada);
      }
    }
    setEnviando(null);
    if (id && id !== propostaId) assumirProposta(id);
    if (!r.ok) { aoFalhar(r); return; }
    if (id === propostaId) setRevisao((n) => n + 1);
    setAviso('Rascunho salvo.');
  }

  async function publicar() {
    if (conflito || falhaLeitura) return;
    // r3 (Astra r2 P1): só com a prévia do formulário atual; a gravação leva a assinatura das condições conferidas.
    const conferida = previaValida(previa) ? previa : null;
    if (!conferida) { setMensagem('Use "Ver prévia" e confira os valores antes de publicar.'); return; }
    const entrada = montar();
    if (!entrada) return;
    const pedida = revisaoForm.current;
    setEnviando('gravando'); setMensagem(''); setAviso('');
    let id = propostaId;
    if (!id) {
      const criada = await criar(entrada);
      if (!criada.r.ok) { setEnviando(null); aoFalhar(criada.r); return; }
      id = (criada.r.data as { propostaId: string }).propostaId;
      if (criada.conflito) {
        setEnviando(null);
        assumirProposta(id);
        abrirConflito();
        return;
      }
    }
    const estadoEsperado = estadoRef.current;
    const concluida = estadoEsperado?.situacao === 'CONCLUIDA';
    if (concluida && !modoConcluida) { setEnviando(null); return; }
    const revisar = estadoEsperado !== null && estadoEsperado.situacao !== 'RASCUNHO';
    // A mesma chave só para repetir exatamente o mesmo pedido (resposta perdida), com o MESMO estado; qualquer mudança, chave nova.
    const semChave = JSON.stringify({ id, revisar, estadoEsperado, entrada });
    if (publicacao.current?.corpo !== semChave) publicacao.current = { chave: `pub-${crypto.randomUUID()}`, corpo: semChave };
    const rota = concluida ? 'revisar-concluida' : revisar ? 'revisar' : 'publicar';
    const r = await gravar(`${API}/${encodeURIComponent(id)}/${rota}`,
      json({ ...entrada, chavePublicacao: publicacao.current.chave, estadoEsperado, assinaturaCondicoes: conferida.assinaturaCondicoes }),
      concluida ? RESPOSTA.revisaoConcluida : RESPOSTA.publicacao);
    setEnviando(null);
    if (id !== propostaId) assumirProposta(id);
    if (!r.ok) {
      // r3 (Astra r2 P1): as condições mudaram entre a prévia e o clique (regra de pagamento, preço, salão na Agenda). Nada foi
      // gravado: a tela mostra os valores novos e pede para confirmar de novo (o próximo clique leva a assinatura nova).
      const nova = r.codigo === 'CONDICOES_MUDARAM' ? previaDoConflito(r.detalhes) : null;
      if (r.codigo === 'CONDICOES_MUDARAM') {
        if (nova && pedida === revisaoForm.current) {
          setPrevia(nova);
          setCondicoesMudaram({ antes: conferida });
          abrirOpcaoDoErro(r);
          setMensagem('');
        } else {
          setPrevia(null);
          setCondicoesMudaram(null);
          setMensagem('As condições mudaram desde a prévia. Use "Ver prévia" de novo e confira os valores.');
        }
        return;
      }
      aoFalhar(r);
      // Etapa 5: o pedido saiu do estado revisável (contrato, pré-reserva, cancelamento): sai do modo e relê a situação, que
      // mostra a explicação e o caminho. O que foi digitado não é gravado.
      // r2: a releitura também reaplica as condições em vigor, para o digitado não voltar se o pedido ficar revisável de novo.
      if (concluida && r.codigo === 'REVISAO_POS_CONCLUSAO_BLOQUEADA') { setRevisandoConcluida(false); marcarAplicacao(true); setRevisao((n) => n + 1); }
      return;
    }
    publicacao.current = null;
    setCondicoesMudaram(null);
    if (concluida) {
      const dados = r.data as { estado: Estado; buffet?: unknown };
      definirEstado(dados.estado);
      setRevisandoConcluida(false);
      setPrevia(null);
      setAviso(avisoDaRevisaoConcluida(dados.buffet));
      marcarAplicacao(true);
      setRevisao((n) => n + 1);
      return;
    }
    const dados = r.data as { token?: string | null; enderecoBuffet?: string | null; estado: Estado };
    definirEstado(dados.estado);
    if (dados.token) setLinkUnico({ segredo: dados.token, endereco: dados.enderecoBuffet ?? null, copiado: false, geracao: dados.estado.geracaoLink });
    setAviso(revisar
      ? 'Revisão publicada. O link já enviado continua o mesmo.'
      : dados.token
        ? 'Proposta publicada.'
        : 'Proposta publicada. O link foi entregue na primeira resposta e não é mostrado de novo; se ele não chegou, use "Gerar novo link".');
    // A releitura aplica o formulário publicado e o estado juntos.
    marcarAplicacao(true);
    setRevisao((n) => n + 1);
  }

  /** Único caminho de saída do quadro de conflito: relê e aplica a versão do servidor (formulário e estado juntos). */
  function abrirVersaoAtual() {
    conflitoRef.current = true;
    marcarAplicacao(true);
    setFalhaLeitura(false);
    setMensagem('');
    setRevisao((n) => n + 1);
  }

  function tentarLerDeNovo() {
    setFalhaLeitura(false);
    setMensagem('');
    setRevisao((n) => n + 1);
  }

  async function novoLink(gatilho: HTMLElement | null) {
    if (!propostaId) return;
    if (!await dialogo.confirmar('Gerar novo link', 'Gerar um novo link para esta proposta? O link anterior deixa de funcionar.', undefined, gatilho)) return;
    setEnviando('gravando'); setMensagem(''); setAviso('');
    const r = await gravar(`${API}/${encodeURIComponent(propostaId)}/novo-link`, json({ estadoEsperado: estadoRef.current }), RESPOSTA.novoLink);
    setEnviando(null);
    if (!r.ok) {
      aoFalhar(r);
      if (resultadoIncerto(r)) {
        // r4 (Astra r3 P3): o servidor pode ter trocado o link; o anterior sai da área de cópia.
        setLinkUnico(null);
        setMensagem('Não foi possível confirmar se o novo link foi gerado. O link anterior pode ter deixado de funcionar: gere de novo para receber um link válido.');
      }
      return;
    }
    const dados = r.data as { token: string; enderecoBuffet?: string | null; estado: Estado };
    definirEstado(dados.estado);
    setLinkUnico({ segredo: dados.token, endereco: dados.enderecoBuffet ?? null, copiado: false, geracao: dados.estado.geracaoLink });
    setRevisao((n) => n + 1);
  }

  async function cancelar(gatilho: HTMLElement | null) {
    if (!propostaId) return;
    const motivo = await dialogo.perguntar('Cancelar proposta',
      'Informe o motivo do cancelamento (mínimo de 3 caracteres). A proposta cancelada não pode ser reaberta e o link deixa de funcionar.', '', gatilho);
    if (motivo === null) return;
    if (motivo.trim().length < 3) { setMensagem('Informe o motivo do cancelamento (mínimo de 3 caracteres).'); return; }
    setEnviando('gravando'); setMensagem(''); setAviso('');
    const r = await gravar(`${API}/${encodeURIComponent(propostaId)}/cancelar`, json({ motivo: motivo.trim(), estadoEsperado: estadoRef.current }), RESPOSTA.cancelamento);
    setEnviando(null);
    if (!r.ok) {
      aoFalhar(r);
      // Incerto: a releitura mostra a situação real (cancelada ou não).
      if (resultadoIncerto(r)) setRevisao((n) => n + 1);
      return;
    }
    definirEstado((r.data as { estado: Estado }).estado);
    setLinkUnico(null);
    setAviso('Proposta cancelada.');
    setRevisao((n) => n + 1);
  }

  /** Etapa 5: entra no modo "Revisar condições" com o formulário das condições em vigor (a última leitura). */
  function entrarRevisaoConcluida() {
    const vigente = detalhe?.vigente;
    if (!vigente) return;
    setMensagem(''); setAviso('');
    // A validade da versão nova precisa estar no futuro e antes da festa; a vencida vira a sugestão padrão (editável).
    const atual = formRef.current;
    const iso = validadeIso(atual.validaAte);
    if (!iso || new Date(iso).getTime() <= Date.now()) aplicarForm({ ...atual, validaAte: validadePadrao() });
    setPrevia(null);
    setCondicoesMudaram(null);
    setRevisandoConcluida(true);
  }

  /** Sai do modo sem gravar: relê e reaplica as condições em vigor (nada digitado é enviado). */
  function sairRevisaoConcluida() {
    setRevisandoConcluida(false);
    setMensagem(''); setAviso('');
    publicacao.current = null;
    marcarAplicacao(true);
    setRevisao((n) => n + 1);
  }

  async function copiar() {
    const link = linkUnico ? linkDaProposta(linkUnico.endereco ?? detalhe?.enderecoBuffet, linkUnico.segredo) : null;
    if (!link || !linkUnico) return;
    try {
      await navigator.clipboard.writeText(link);
      setLinkUnico({ ...linkUnico, copiado: true });
    } catch {
      setMensagem('Não foi possível copiar. Selecione o link e copie manualmente.');
    }
  }

  const titulo = !propostaId ? 'Novo fechamento negociado' : detalhe ? detalhe.nomeReferencia : 'Fechamento negociado';
  const voltar = <Link href="/admin/fechamentos/negociados">← Fechamentos negociados</Link>;

  const link = linkUnico ? linkDaProposta(linkUnico.endereco ?? detalhe?.enderecoBuffet, linkUnico.segredo) : null;
  const quadroLink = linkUnico && <section className={styles.card} data-link-unico="" aria-live="polite">
    <h2>Link da proposta</h2>
    {emOpcoes && <p>Um link só, com as {form.opcoes.length} opções.</p>}
    {link
      ? <>
        <p><input readOnly value={link} aria-label="Link da proposta" onFocus={(e) => e.currentTarget.select()} /></p>
        <div className={styles.actions}><button type="button" onClick={() => void copiar()}>Copiar link</button></div>
        {linkUnico.copiado && <p role="status">Link copiado.</p>}
      </>
      : <p className={styles.pending}>O endereço do buffet não está configurado; não foi possível montar o link.</p>}
    <p className={styles.pending}>Este link não será mostrado de novo. Copie e envie agora. Se perder, a Gestão pode gerar um novo link (o anterior deixa de funcionar).</p>
  </section>;
  // r3 (Astra r2 P2): leitura do detalhe falhou; o link do momento continua visível e a pessoa pode tentar de novo.
  const quadroFalhaLeitura = falhaLeitura && <section className={styles.card} data-falha-leitura="" role="alert">
    <p>{mensagem || 'Não foi possível carregar a proposta.'} Enquanto a proposta não carregar, a publicação fica bloqueada.</p>
    <div className={styles.actions}><button type="button" onClick={tentarLerDeNovo}>Tentar de novo</button></div>
  </section>;

  if (propostaId && carregando && !assumida) {
    return <main className={styles.page}>{voltar}<h1>{titulo}</h1>{aviso && <p className={styles.pending} role="status">{aviso}</p>}{quadroLink}<p className={styles.intro}>Carregando a proposta…</p></main>;
  }
  if (propostaId && !detalhe && !assumida) {
    return <main className={styles.page}>{voltar}<h1>{titulo}</h1>
      {aviso && <p className={styles.pending} role="status">{aviso}</p>}
      {quadroLink}
      {quadroFalhaLeitura || <p className={styles.pending} role="alert">{mensagem || 'Proposta não encontrada.'}</p>}
    </main>;
  }

  const historico = detalhe && detalhe.versoes.some((v) => v.publicada) && <section className={styles.card} data-historico="">
    <h2>Histórico de versões</h2>
    <div className={styles.review}>
      {detalhe.versoes.filter((v) => v.publicada).map((v) => <dl key={v.numero}>
        <div><dt>Versão</dt><dd>{v.numero}{v.opcao ? ` (opção ${v.opcao.nome})` : ''}</dd></div>
        <div><dt>Publicada por</dt><dd>{v.publicadoPor ?? 'Não informado'}</dd></div>
        <div><dt>Quando</dt><dd>{instanteCurto(v.publicadoEm)}</dd></div>
        <div><dt>Validade</dt><dd>{instanteCurto(v.validaAte)}</dd></div>
        <div><dt>Valor do contrato</dt><dd>{v.valorContratoCentavos == null ? '-' : brl(v.valorContratoCentavos)}</dd></div>
      </dl>)}
    </div>
  </section>;

  // r5 (Astra r4 P3): com o quadro de conflito aberto, o formulário (travado) e o quadro ficam até o clique; o resumo de
  // uma proposta terminal só aparece depois da leitura pedida por "Abrir a versão atual".
  if (detalhe && !editavel && !conflito) {
    const c = (detalhe.vigente ?? detalhe.rascunho)?.conteudo;
    return <main className={styles.page}>
      {voltar}
      <h1>{titulo}</h1>
      <p className={styles.intro}>Situação: {ROTULO_SITUACAO[detalhe.situacao] ?? detalhe.situacao}</p>
      {/* Etapa 5: a recusa da revisão (pedido bloqueado nesse meio) fica visível ao voltar para a consulta. */}
      {/* r2 (Astra r1 P2): a releitura falhou depois de sair ou aplicar: "Tentar de novo" relê sem reenviar nada. */}
      {falhaLeitura ? quadroFalhaLeitura : mensagem && <p className={styles.error} role="alert">{mensagem}</p>}
      {aviso && <p className={styles.pending} role="status">{aviso}</p>}
      {detalhe.situacao === 'CONCLUIDA' && detalhe.conjunto && fraseDaEscolha(detalhe.conjunto, detalhe.vigente)}
      {detalhe.conjunto && opcoesEnviadas(detalhe.conjunto)}
      {detalhe.situacao === 'CONCLUIDA' && quadroConcluida(detalhe, gestao,
        <button type="button" disabled={!detalhe.vigente || estado === null || aplicando || falhaLeitura} onClick={entrarRevisaoConcluida} data-entrar-revisao="">Revisar condições</button>)}
      {detalhe.situacao === 'CANCELADA' && <p className={styles.pending}>Esta proposta foi cancelada. Ela fica só para consulta.</p>}
      {c && resumo(c)}
      {historico}
    </main>;
  }

  // Unidades: no regime de várias unidades, a principal pelo nome (valor "" = unidade nula na escrita) e as filiais pelo
  // id; fora dele, as unidades da empresa. O seletor aparece sempre que houver ao menos duas opções efetivas.
  const regime = agenda?.regime ?? null;
  const opcoesUnidade = regime
    ? [{ id: '', nome: regime.principalNome }, ...(agenda?.unidades ?? [])]
    : (agenda?.unidades ?? []);
  const pacotes = agenda?.pacotes ?? [];
  const saloesDoDia = saloes ?? [];
  const adicionaisDisponiveis = valorLido(adicionaisLidos);
  const opcoesAdicionais = (adicionaisDisponiveis ?? []).filter((a) => a.codigo && !form.adicionais.some((s) => s.codigo === a.codigo));
  const conteudoPrevia = previa?.conteudo ?? null;
  // r3 (Astra r2 P2): salão atribuído pela equipe na concluída: nome mostrado, seletor travado, troca pela Agenda.
  const salaoDaEquipe = modoConcluida && detalhe?.salaoEfetivo?.origem === 'EQUIPE' ? detalhe.salaoEfetivo : null;
  const podePublicar = previaValida(previa);
  const rotuloPublicar = modoConcluida ? 'Aplicar a revisão ao pedido' : `${revisando ? 'Publicar revisão' : emOpcoes ? 'Publicar' : 'Publicar proposta'}${emOpcoes ? ` com ${form.opcoes.length} opções` : ''}`;
  // Com opções, a comparação é a da opção aberta.
  const comparado = previa?.opcoes?.[form.aberta]?.conteudo ?? conteudoPrevia;
  const comparacao = comparado ? comparacaoComTabela(comparado.referenciaEstrutural, comparado.convidados.reais, comparado.cobranca, comparado.pacote.nome) : [];
  const parte = valorDaParte(form, precoDe(form)(form.pacote));
  const precoAberto = precoLido(form, form.pacote);
  const nomeDoPacote = (id: string) => pacotes.find((p) => p.id === id)?.nome ?? id;
  const camposConvidados = <>
    <label>Convidados reais
      <input type="number" min={1} inputMode="numeric" value={form.convidados} onChange={(e) => mudar('convidados', e.target.value)} />
    </label>
    <label>Mínimo faturável (convidados cobrados no mínimo)
      <input type="number" min={1} inputMode="numeric" value={form.minimoFaturavel} placeholder={form.convidados || ''} onChange={(e) => mudar('minimoFaturavel', e.target.value)} />
    </label>
  </>;
  // Preço da tabela ao lado do valor: em uso, ou a um toque de voltar para ele.
  const linhaDaTabela = opcoesLigadas && consultaDoPreco(form, form.pacote) !== null && <p className={opcoesCss.tabela} data-preco-tabela="" role="status">
    {precoAberto === undefined ? 'Lendo o preço da tabela…'
      : precoAberto === 'erro' ? <>Não foi possível ler o preço da tabela. Digite o valor ou <button type="button" data-repetir-preco="" onClick={lerPrecoDeNovo}>Tentar de novo</button></>
        : precoAberto === null ? 'A tabela não tem preço para este pacote nesta data, horário e convidados. Digite o valor.'
          : <>Preço da tabela nesta data: {brl(precoAberto.centavos)}{precoAberto.modo === 'POR_CONVIDADO' ? ' por convidado' : ' pelo pacote'}{' '}
            {parte.cobranca === precoAberto.modo && centavosDe(parte.valor) === precoAberto.centavos ? '(em uso)'
              : <button type="button" onClick={usarPrecoDaTabela}>Usar este preço</button>}</>}
  </p>;
  const blocoAdicionais = <>
    {form.adicionais.length === 0 && <p className={styles.intro}>Nenhum adicional.</p>}
    {form.adicionais.map((a, i) => <div key={a.codigo} className={styles.actions}>
      <label>{a.nome}
        <input type="number" min={1} inputMode="numeric" value={a.quantidade} aria-label={`Quantidade de ${a.nome}`}
          onChange={(e) => mudar('adicionais', form.adicionais.map((x, k) => (k === i ? { ...x, quantidade: e.target.value } : x)))} />
      </label>
      <button type="button" onClick={() => mudar('adicionais', form.adicionais.filter((_, k) => k !== i))}>Retirar</button>
    </div>)}
    {opcoesAdicionais.length > 0 && <label>Incluir adicional
      <select value="" onChange={(e) => {
        const escolhido = opcoesAdicionais.find((a) => a.codigo === e.target.value);
        if (escolhido?.codigo) mudar('adicionais', [...form.adicionais, { codigo: escolhido.codigo, nome: escolhido.nome, quantidade: '1' }]);
      }}>
        <option value="">Escolha um adicional</option>
        {opcoesAdicionais.map((a) => <option key={a.codigo} value={a.codigo}>{a.nome} ({brl(Math.round(a.preco * 100))})</option>)}
      </select>
    </label>}
    {!consultaAdicionais
      ? <p className={styles.intro}>Escolha data, pacote e convidados para ver os adicionais.</p>
      : adicionaisLidos === null
        ? <p className={styles.intro}>Carregando os adicionais…</p>
        : 'erro' in adicionaisLidos
          ? <p className={styles.error} role="alert" data-adicionais-erro="">Não foi possível carregar os adicionais deste pacote. Os já incluídos continuam na proposta; tente de novo mudando um campo ou recarregando a página.</p>
          : adicionaisLidos.valor.length === 0
            ? <p className={styles.intro} data-adicionais-vazio="">Este pacote não tem adicionais oferecidos para esta data e estes convidados.</p>
            : null}
  </>;
  const botaoPublicar = gestao
    ? <button type="button" disabled={enviando !== null || bloqueado || falhaLeitura || !podePublicar} data-publicar="" onClick={() => void publicar()}>
      {condicoesMudaram ? `Confirmar os valores novos: ${rotuloPublicar.charAt(0).toLowerCase()}${rotuloPublicar.slice(1)}` : rotuloPublicar}</button>
    : <p className={styles.intro} data-publicacao-gestao="">A publicação é feita pela Gestão.</p>;
  return <main className={opcoesLigadas ? `${styles.page} ${opcoesCss.tela}` : styles.page}>
    {voltar}
    <h1>{titulo}</h1>
    <p className={styles.intro}>
      {situacao ? `Situação: ${ROTULO_SITUACAO[situacao] ?? situacao}. ` : ''}
      Proposta com condições negociadas para uma cliente. O pacote pode ser qualquer um da empresa, mesmo fora da regra do dia.
      {opcoesLigadas && !modoConcluida ? ` Você pode mandar um pacote só ou deixar a família escolher entre 2 ou ${MAXIMO_DE_OPCOES} opções.` : ''}
    </p>
    {modoConcluida && <section className={styles.card} data-revisar-condicoes="" role="note">
      <h2>Revisar condições</h2>
      <p>A cliente já concluiu esta proposta. A revisão atualiza o pedido (valores, adicionais, pagamento, data e horário); os dados da cliente continuam os mesmos e o link dela continua como concluído.</p>
      <p>A unidade e o nome de referência não mudam. Se o buffet escolhido pela cliente não valer para as novas condições, ele volta a pendente.</p>
      {/* r2 (Astra r1 P3): com o quadro de conflito aberto, a única saída é "Abrir a versão atual". */}
      {!conflito && <div className={styles.actions}><button type="button" disabled={enviando !== null} onClick={sairRevisaoConcluida}>Sair sem revisar</button></div>}
    </section>}
    {situacao === 'EXPIRADA' && <p className={styles.pending} role="status">Esta proposta venceu. Informe uma nova validade e publique a revisão para a cliente voltar a ver a proposta.</p>}
    {falhaLeitura ? quadroFalhaLeitura : mensagem && <p className={styles.error} role="alert">{mensagem}</p>}
    {aviso && <p className={styles.pending} role="status">{aviso}</p>}
    {conflito && <section className={styles.card} data-conflito="" role="alert">
      <h2>A proposta mudou</h2>
      <p>Esta proposta mudou desde que você a abriu. Para não gravar por cima, abra a versão atual.</p>
      <div className={styles.actions}><button type="button" onClick={abrirVersaoAtual} disabled={aplicando && !falhaLeitura}>Abrir a versão atual</button></div>
    </section>}
    {quadroLink}
    {previa?.horario.situacao === 'OCUPADO' && <p className={styles.pending} role="status" data-horario-ocupado="">
      Horário ocupado: {previa.horario.mensagem ?? 'escolha outro horário.'} O que você digitou foi mantido.
    </p>}
    <div className={styles.layout}>
      <div>
        <fieldset className={styles.card} disabled={bloqueado}>
          <legend>Cliente e festa</legend>
          {emOpcoes && <p className={styles.intro}>Vale para todas as opções.</p>}
          <label className={opcoesCss.cheio}>Nome de referência da cliente
            <input value={form.nomeReferencia} maxLength={200} readOnly={modoConcluida} onChange={(e) => mudar('nomeReferencia', e.target.value)} />
          </label>
          {modoConcluida && opcoesUnidade.length < 2 && detalhe?.vigente?.conteudo.unidade && <p className={styles.intro} data-unidade-travada="">Unidade: {detalhe.vigente.conteudo.unidade.nome} (não muda)</p>}
          {opcoesUnidade.length >= 2 && <label>Unidade
            <select value={form.unidadeId} disabled={modoConcluida} data-unidade-travada={modoConcluida ? '' : undefined} onChange={(e) => { mudar('unidadeId', e.target.value); mudar('horario', ''); mudar('salaoId', ''); }}>
              {!regime && <option value="">Escolha a unidade</option>}
              {opcoesUnidade.map((u) => <option key={u.id || 'principal'} value={u.id}>{u.nome}</option>)}
            </select>
          </label>}
          <label>Data da festa
            <input type="date" value={form.data} onChange={(e) => { mudar('data', e.target.value); mudar('horario', ''); mudar('salaoId', ''); }} />
          </label>
          <label>Horário
            <select value={horarioSumiu ? '' : horarioListado ?? form.horario} onChange={(e) => mudar('horario', e.target.value)} disabled={!form.data}>
              <option value="">{!form.data ? 'Escolha a data primeiro' : periodos === null ? 'Carregando os horários…' : 'Escolha o horário'}</option>
              {form.horario && !horarioAConferir && !horarioNaLista && <option value={form.horario}>{horario.inicio}{emOpcoes ? '' : `–${horario.fim}`}</option>}
              {(periodos ?? []).map((p) => <optgroup key={p.configuracaoId} label={p.nome}>
                {p.horarios.map((h) => {
                  const causas = h.status === 'DISPONIVEL' ? null : causasDe(p.configuracaoId, h.inicio, h.fim);
                  const situacaoHorario = h.status === 'DISPONIVEL' ? 'disponível' : causas && causas.length ? `ocupado: ${resumoDasCausas(causas)}` : 'ocupado';
                  return <option key={`${h.inicio}-${h.fim}-${h.ajusteMinutos}`} value={horarioDe(p.configuracaoId, h.inicio, h.fim, h.ajusteMinutos)}>
                    {h.inicio}–{h.fim} ({situacaoHorario})
                  </option>;
                })}
              </optgroup>)}
            </select>
          </label>
          {horarioSumiu && <p className={styles.pending} role="status" data-horario-sumiu="">
            {emOpcoes
              ? `O início escolhido (${horario.inicio}) não existe para o pacote da opção ${LETRAS[form.aberta]}. Escolha outro início ou outro pacote.`
              : `O horário escolhido não existe no pacote novo (${horario.inicio}–${horario.fim}). Escolha o horário de novo.`}
          </p>}
          {emOpcoes && <p className={styles.intro}>O início é o mesmo em todas as opções. O término segue a duração do pacote de cada uma.</p>}
          {salaoDaEquipe && <>
            <label>Salão
              <select value={salaoDaEquipe.id} disabled data-salao-travado=""><option value={salaoDaEquipe.id}>{salaoDaEquipe.nome}</option></select>
            </label>
            <p className={styles.intro} data-salao-equipe="">Salão {salaoDaEquipe.nome}, atribuído pela equipe. Ele não muda por esta revisão; para trocar o salão, use a Agenda.</p>
          </>}
          {!salaoDaEquipe && saloesDoDia.length > 0 && <label>Salão
            <select value={form.salaoId} onChange={(e) => mudar('salaoId', e.target.value)}>
              <option value="">Automático (o primeiro salão livre que comporta os convidados)</option>
              {saloesDoDia.filter((s) => s.elegivel).map((s) => <option key={s.id} value={s.id}>{s.nome}{s.ocupacoes.length ? ' (tem festa neste dia)' : ''}</option>)}
            </select>
          </label>}
          {opcoesLigadas && camposConvidados}
        </fieldset>

        <fieldset className={styles.card} disabled={bloqueado}>
          <legend>{emOpcoes ? 'Opções da proposta' : 'Pacote e valores'}</legend>
          {emOpcoes && <>
            <p className={styles.intro}>Toque numa opção para editar. A família vê as opções lado a lado e escolhe uma.</p>
            <div className={opcoesCss.opcoes} role="group" aria-label="Opções da proposta">
              {form.opcoes.map((o, i) => {
                const total = previa?.opcoes?.[i]?.conteudo.composicao.valorContratoCentavos;
                const daOpcao = valorDaParte(o, precoDe(form)(o.pacote));
                const centavos = centavosDe(daOpcao.valor);
                return <button key={i} type="button" className={opcoesCss.aba} aria-pressed={i === form.aberta} data-opcao={i} onClick={() => abrirAba(i)}>
                  <small>Opção {LETRAS[i]}</small>
                  <strong>{o.nome.trim() || 'Sem nome'}</strong>
                  <span className={opcoesCss.valor}>{total != null ? brl(total) : centavos == null ? 'Sem valor' : `${brl(centavos)} ${daOpcao.cobranca === 'VALOR_FECHADO' ? 'no pacote' : 'por convidado'}`}</span>
                  {i === form.recomendada && <span className={opcoesCss.selo}>Recomendada</span>}
                </button>;
              })}
              {opcoesLigadas && form.opcoes.length < MAXIMO_DE_OPCOES && <button type="button" className={`${opcoesCss.aba} ${opcoesCss.nova}`} data-adicionar-opcao=""
                disabled={agenda === null} onClick={() => acrescentarOpcao(pacotes)}>+ Adicionar opção</button>}
            </div>
          </>}
          <div className={emOpcoes ? `${opcoesCss.dentro} ${opcoesCss.campos}` : opcoesCss.campos}>
            {emOpcoes && <>
              <h3 ref={tituloOpcaoRef} tabIndex={-1}>Opção {LETRAS[form.aberta]}</h3>
              <label>Nome que a família vê
                <input value={form.opcoes[form.aberta].nome} maxLength={LIMITE_NOME_OPCAO} data-nome-opcao=""
                  onChange={(e) => aplicarForm({ ...formRef.current, opcoes: formRef.current.opcoes.map((o, i) => (i === formRef.current.aberta ? { ...o, nome: e.target.value } : o)) })} />
              </label>
            </>}
            <label>Pacote
              <select ref={pacoteRef} value={form.pacote} onChange={(e) => mudarPacote(e.target.value, pacotes)}>
                <option value="">Escolha o pacote</option>
                {form.pacote && !pacotes.some((p) => p.id === form.pacote) && <option value={form.pacote}>{nomeDoPacote(form.pacote)}</option>}
                {pacotes.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
              </select>
            </label>
            {!opcoesLigadas && camposConvidados}
            <label>Cobrança
              <select value={parte.cobranca} onChange={(e) => {
                const cobranca = e.target.value as Formulario['cobranca'];
                // O valor da tabela é de uma cobrança só: trocar a cobrança pede o valor da outra.
                aplicarForm(comMudanca(formRef.current, formRef.current.valorAuto ? { cobranca, valor: '', valorAuto: false } : { cobranca }));
              }}>
                <option value="POR_CONVIDADO">Por convidado</option>
                <option value="VALOR_FECHADO">Valor fechado do pacote</option>
              </select>
            </label>
            <label>{parte.cobranca === 'VALOR_FECHADO' ? 'Valor fechado (R$)' : 'Valor por convidado (R$)'}
              <input ref={valorRef} inputMode="decimal" value={parte.valor} placeholder="0,00"
                onChange={(e) => aplicarForm(comMudanca(formRef.current, { cobranca: parte.cobranca, valor: e.target.value, valorAuto: false }))} />
            </label>
            {linhaDaTabela}
            {emOpcoes && <><h3>Adicionais desta opção</h3>{blocoAdicionais}</>}
          </div>
          {emOpcoes && <div className={styles.actions}>
            {form.aberta !== form.recomendada && <button type="button" data-recomendar="" onClick={recomendarAberta}>Marcar como recomendada</button>}
            <button type="button" data-retirar-opcao="" onClick={retirarAberta}>Retirar esta opção</button>
          </div>}
          {!emOpcoes && opcoesLigadas && !modoConcluida && <div className={styles.actions}>
            <button type="button" data-oferecer-opcoes="" disabled={agenda === null} onClick={() => acrescentarOpcao(pacotes)}>Oferecer 2 ou {MAXIMO_DE_OPCOES} opções</button>
          </div>}
          {opcoesLigadas && <p className={opcoesCss.soLeitor} role="status" data-aviso-opcoes="">{avisoOpcoes}</p>}
        </fieldset>

        {!emOpcoes && <fieldset className={styles.card} disabled={bloqueado}>
          <legend>Adicionais</legend>
          {blocoAdicionais}
        </fieldset>}

        <fieldset className={styles.card} disabled={bloqueado}>
          <legend>Pagamento e validade</legend>
          {emOpcoes && <p className={styles.intro}>Vale para todas as opções.</p>}
          <label>Forma de pagamento
            <select value={form.formaPagamento} onChange={(e) => mudar('formaPagamento', e.target.value as Formulario['formaPagamento'])}>
              {FORMAS.map((f) => <option key={f.valor} value={f.valor}>{f.rotulo}</option>)}
            </select>
          </label>
          {form.formaPagamento === 'PIX_PARCELADO' && <fieldset>
            <legend>Condição do Pix parcelado (opcional)</legend>
            <label>Entrada (R$)<input inputMode="decimal" value={form.pixEntrada} onChange={(e) => mudar('pixEntrada', e.target.value)} /></label>
            <label>Valor da parcela (R$)<input inputMode="decimal" value={form.pixParcela} onChange={(e) => mudar('pixParcela', e.target.value)} /></label>
            <label>Quantidade de parcelas<input type="number" min={1} max={60} inputMode="numeric" value={form.pixParcelas} onChange={(e) => mudar('pixParcelas', e.target.value)} /></label>
          </fieldset>}
          <label>Validade da proposta (horário de Brasília)
            <input type="datetime-local" value={form.validaAte} onChange={(e) => mudar('validaAte', e.target.value)} />
          </label>
          <label className={opcoesCss.cheio}>Motivo interno da exceção (só a equipe vê)
            <textarea value={form.motivoInterno} maxLength={2000} onChange={(e) => mudar('motivoInterno', e.target.value)} />
          </label>
        </fieldset>

        <div className={styles.actions}>
          {opcoesLigadas && botaoPublicar}
          <button type="button" disabled={enviando !== null || bloqueado} onClick={() => void verPrevia()}>Ver prévia</button>
          {!modoConcluida && <button type="button" disabled={enviando !== null || bloqueado} onClick={() => void salvarRascunho()}>Salvar rascunho</button>}
          {!opcoesLigadas && botaoPublicar}
          {gestao && situacao === 'EMITIDA' && <button type="button" disabled={enviando !== null || bloqueado} onClick={(e) => void novoLink(e.currentTarget)}>Gerar novo link</button>}
          {propostaId && (situacao === 'RASCUNHO' || (publicada && gestao)) && <button type="button" disabled={enviando !== null || bloqueado} onClick={(e) => void cancelar(e.currentTarget)}>Cancelar proposta</button>}
        </div>
        {gestao && !podePublicar && !bloqueado && <p className={styles.intro} data-previa-pendente="">
          {modoConcluida ? 'Para aplicar' : 'Para publicar'}, use &quot;Ver prévia&quot; e confira os valores. Qualquer mudança no formulário pede uma prévia nova.
        </p>}
        {condicoesMudaram && conteudoPrevia && <section className={styles.card} data-condicoes-mudaram="" role="alert">
          <h2>As condições mudaram desde a prévia</h2>
          <p>Nada foi gravado. Confira os valores novos abaixo e na prévia ao lado; para seguir, confirme de novo.</p>
          {(() => {
            const linhas = previa ? mudancasDaPrevia(condicoesMudaram.antes, previa) : [];
            return linhas.length ? <ul>{linhas.map((l) => <li key={l}>{l}</li>)}</ul> : <p>Valor do contrato agora: {brl(conteudoPrevia.composicao.valorContratoCentavos)}.</p>;
          })()}
        </section>}
        {historico}
      </div>

      <aside className={styles.summary} data-previa="">
        <h2>Prévia</h2>
        {!previa && <p>Use &quot;Ver prévia&quot; para conferir o valor antes de salvar ou publicar.</p>}
        {previa?.horario.situacao === 'OCUPADO' && <p className={styles.pending} role="status">Horário ocupado: {previa.horario.mensagem ?? 'escolha outro horário.'}</p>}
        {previa?.opcoes?.length ? <>
          {previa.opcoes.map((o, i) => <section key={i} className={opcoesCss.bloco} data-previa-opcao={i}>
            <h3><span>{LETRAS[i]}. {o.nome}</span><span>{brl(o.conteudo.composicao.valorContratoCentavos)}</span></h3>
            <p>{contaDaOpcao(o.conteudo)}</p>
            {o.recomendada && <span className={opcoesCss.selo}>Recomendada</span>}
          </section>)}
          <p className={styles.pending}>Só a opção escolhida vira pedido. As outras ficam no histórico.</p>
        </> : conteudoPrevia && composicao(conteudoPrevia)}
        {previa?.avisoPrazoPix && <p className={styles.pending} role="status" data-aviso-prazo="">{previa.avisoPrazoPix}</p>}
        {modoConcluida && conteudoPrevia && detalhe?.vigente && diferenca(detalhe.vigente.conteudo, conteudoPrevia)}
        {comparacao.length > 0 && <><hr /><h2>Comparação com a tabela{emOpcoes ? ` (opção ${LETRAS[form.aberta]})` : ''}</h2>{comparacao.map((f) => <p key={f}>{f}</p>)}</>}
      </aside>
    </div>
  </main>;
}

type Conjunto = NonNullable<Detalhe['conjunto']>;

/** 186: na concluída, o que a família escolheu (o pedido foi criado só com ela) e, se o buffet revisou depois, o valor atual. */
function fraseDaEscolha(conjunto: Conjunto, vigente: Detalhe['vigente']) {
  const i = conjunto.opcoes.findIndex((o) => o.versaoId === conjunto.escolhidaId);
  if (i < 0) return null;
  const o = conjunto.opcoes[i];
  return <p className={opcoesCss.escolha} data-escolha="">A família escolheu <strong>a opção {LETRAS[i]}, {o.nome}</strong>, por <strong>{brl(o.conteudo.composicao.valorContratoCentavos)}</strong>. O pedido foi criado só com ela.
    {vigente && vigente.id !== o.versaoId && <> As condições foram revisadas depois; valor atual: <strong>{brl(vigente.conteudo.composicao.valorContratoCentavos)}</strong>.</>}</p>;
}

/** 186: todas as opções enviadas no link; depois da escolha, qual foi e quais não foram. */
function opcoesEnviadas(conjunto: Conjunto) {
  return <section className={styles.card} data-opcoes-enviadas="">
    <h2>Opções enviadas</h2>
    <ul className={opcoesCss.linhas}>
      {conjunto.opcoes.map((o, i) => <li key={o.versaoId}>
        <span>{LETRAS[i]}. {o.nome}{' '}
          {conjunto.escolhidaId !== null && (o.versaoId === conjunto.escolhidaId
            ? <span className={opcoesCss.selo}>Escolhida</span> : <small>Não escolhida</small>)}
        </span>
        <span>{brl(o.conteudo.composicao.valorContratoCentavos)}</span>
      </li>)}
    </ul>
  </section>;
}

/** Etapa 5: diferença entre as condições em vigor e a prévia ("antes → depois"). */
function diferenca(antes: ConteudoCongelado, depois: ConteudoCongelado) {
  const linhas = diferencaDasCondicoes(antes, depois);
  return <div data-diferenca="">
    <hr />
    <h2>O que muda no pedido</h2>
    {linhas.length === 0 ? <p>Nada muda em relação às condições em vigor.</p> : <ul>{linhas.map((l) => <li key={l}>{l}</li>)}</ul>}
  </div>;
}

/**
 * Etapa 5: quadro da proposta concluída. Revisável: a Gestão entra em "Revisar condições"; a Equipe só consulta.
 * Bloqueada: a explicação e o caminho (pedido, contrato ou festa).
 */
function quadroConcluida(d: Detalhe, gestao: boolean, botaoRevisar: ReactNode) {
  const pedido = d.pedido ?? null;
  const caminho = pedido ? caminhoDoPedido(pedido) : null;
  return <section className={styles.card} data-concluida="" data-situacao-pedido={pedido?.situacao ?? ''}>
    <h2>Proposta concluída</h2>
    <p>A cliente concluiu esta proposta e o pedido foi criado.{pedido ? ` Situação do pedido: ${rotuloDoPedido(pedido)}.` : ''}</p>
    {pedido && <p>{explicacaoDoPedido(pedido)}</p>}
    {d.salaoEfetivo?.origem === 'EQUIPE' && <p data-salao-equipe="">Salão do pedido: {d.salaoEfetivo.nome}, atribuído pela equipe (a troca é feita pela Agenda).</p>}
    {revisavel(pedido) && (gestao
      ? <div className={styles.actions}>{botaoRevisar}</div>
      : <p className={styles.intro} data-revisao-gestao="">A revisão das condições é feita pela Gestão.</p>)}
    {caminho && <div className={styles.actions}><a className={styles.caminhoBotao} href={caminho.href} data-caminho-pedido="">{caminho.titulo}</a></div>}
  </section>;
}

/** 186: a conta da opção numa linha: pacote + adicionais − desconto da forma de pagamento. */
function contaDaOpcao(c: ConteudoCongelado) {
  const k = c.composicao;
  return `${brl(k.pacoteCentavos)} do pacote${c.cobranca.modo === 'POR_CONVIDADO' ? ` (${k.faturados} convidados)` : ''}${k.adicionaisCentavos ? ` + ${brl(k.adicionaisCentavos)} de adicionais` : ''}${k.descontoCentavos ? ` − ${brl(k.descontoCentavos)} de desconto (${k.descontoPercentual}%)` : ''}`;
}

function composicao(c: ConteudoCongelado) {
  const k = c.composicao;
  return <dl>
    <div><dt>Pacote negociado ({k.faturados} convidados faturados)</dt><dd>{brl(k.pacoteCentavos)}</dd></div>
    <div><dt>Adicionais</dt><dd>{brl(k.adicionaisCentavos)}</dd></div>
    <div><dt>Total</dt><dd>{brl(k.totalCentavos)}</dd></div>
    <div><dt>Desconto da forma de pagamento ({k.descontoPercentual}%)</dt><dd>{brl(k.descontoCentavos)}</dd></div>
    <div><dt>Valor do contrato</dt><dd><strong>{brl(k.valorContratoCentavos)}</strong></dd></div>
  </dl>;
}

function resumo(c: ConteudoCongelado) {
  return <section className={styles.card}>
    <h2>Resumo</h2>
    <div className={styles.review}>
      <dl>
        <div><dt>Data e horário</dt><dd>{dataCurta(c.data)} · {c.inicio}–{c.fim}{c.salao ? ` · ${c.salao.nome}` : ''}</dd></div>
        {c.unidade && <div><dt>Unidade</dt><dd>{c.unidade.nome}</dd></div>}
        <div><dt>Pacote</dt><dd>{c.pacote.nome}</dd></div>
        <div><dt>Convidados</dt><dd>{c.convidados.reais}</dd></div>
        <div><dt>Valor do contrato</dt><dd>{brl(c.composicao.valorContratoCentavos)}</dd></div>
        <div><dt>Validade</dt><dd>{instanteCurto(c.validaAte)}</dd></div>
      </dl>
    </div>
  </section>;
}
