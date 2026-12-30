import { contar, DESFAZER_SEM_MOTIVO_S, idadeTravada, situacaoDaPorta, type Contagem, type Marcacao, type Regra, type SituacaoPortaria, type TipoChegada } from './domain.ts';
import { chaveDaFila, gravarItem, idDoAparelho, interpretarItem, lerFila, type Chegada, type ComandoDaFila, type Guarda, type ItemDaFila, type Motivo } from './fila.ts';
import type { ItemPorta } from '../convites/lista-porta.ts';

/**
 * Motor da porta no aparelho (F1b), sem React e sem navegador: guarda a fila, envia, relê e soma. Regras 14 a 20 do plano:
 * - toda marcação entra primeiro na fila e só sai dela com a resposta do servidor; o mesmo id repetido grava uma vez;
 * - sem internet, continua marcando; cada volta (15 s, internet de volta, aba à vista) tenta de novo, na ordem em que foi marcado;
 * - marcação que nunca saiu do aparelho é cancelada aqui. A que saiu sem resposta pode ter sido gravada: segue para o servidor e o desfazer vai atrás.
 */
export type DadosDaPorta = {
  festaId: string; agora: string;
  festa: { nome: string; data: string | null; inicio: string | null; fim: string | null; salao: string | null };
  porta: { situacao: SituacaoPortaria; abre: string | null; fecha: string | null };
  pode: { marcar: boolean; definirRegra: boolean };
  temConvite: boolean;
  regra: { situacao: 'CONFIRMADA' | 'AUTOMATICA' | 'PENDENTE'; regra: Regra; revisao: number };
  idadeTravada: boolean; contagem: Contagem;
  itens: Array<Pick<ItemPorta, 'chave' | 'nome' | 'situacao' | 'adultos' | 'criancas'>>;
  chegadas: Array<Marcacao & { id: string; chave: string | null; nome: string | null; aparelho: string; marcadoEm: string; desfeita: { em: string; motivo: string | null } | null }>;
  repetidas: string[];
};

/** rede: o pedido não chegou ou a resposta se perdeu. fora: o sistema respondeu com falha dele. sessao: entrar de novo. */
export type Resposta<T> = { tipo: 'ok'; data: T } | { tipo: 'recusa'; codigo: string | null; erro: string } | { tipo: 'rede' } | { tipo: 'fora' } | { tipo: 'sessao' };
export type Pedidos = {
  sessao(): Promise<Resposta<{ usuarioId: string }>>;
  ler(): Promise<Resposta<DadosDaPorta>>;
  comandar(corpo: Record<string, unknown>): Promise<Resposta<unknown>>;
};
export type Dependencias = { festaId: string; pedidos: Pedidos; guarda: Guarda; agora(): number; uuid(): string };
export type Rede = 'ok' | 'sem-internet' | 'fora' | 'sessao';

export type Estado = {
  dados: DadosDaPorta | null;
  /** Falha que fecha a tela (festa cancelada, sem permissão) ou impede a primeira leitura. */
  erro: { codigo: string | null; texto: string } | null;
  rede: Rede;
  /** Hora do aparelho da última leitura e quanto o relógio do servidor está à frente dele. */
  lidoEm: number | null; desvio: number;
  fila: readonly ItemDaFila[];
  /** O servidor não aceita agora, mas pode aceitar depois; a marcação continua na fila. */
  espera: string | null;
  semGuarda: boolean; deOutraPessoa: number;
};

const INICIAL: Estado = { dados: null, erro: null, rede: 'ok', lidoEm: null, desvio: 0, fila: [], espera: null, semGuarda: false, deOutraPessoa: 0 };
const SEM_LEITURA: Record<Exclude<Rede, 'ok'>, string> = {
  'sem-internet': 'Sem internet. Confira a conexão e tente de novo.', fora: 'O sistema não respondeu. Tente de novo.', sessao: 'Entre de novo para abrir a porta.',
};
/** Outra tentativa não muda a resposta. */
const DEFINITIVAS = new Set(['PORTA_FECHADA', 'ENVIO_VENCIDO', 'MARCACAO_JA_USADA', 'CONVIDADO_NAO_ENCONTRADO', 'LIMITE_ATINGIDO', 'FESTA_CANCELADA', 'FESTA_NAO_ENCONTRADA', 'DADOS_INVALIDOS']);
/** Vale para a fila inteira: nada adianta enviar o resto nesta volta. */
const DE_TODOS = new Set(['SEM_PERMISSAO', 'ACESSO_COMERCIAL', 'ASSINATURA_NECESSARIA']);
/** Folga para a ida até o servidor: quem decide se ainda dispensa motivo é o relógio dele. */
const SEM_MOTIVO_MS = (DESFAZER_SEM_MOTIVO_S - 10) * 1000;

export function criarMotor(d: Dependencias) {
  let estado = INICIAL, usuario: string | null = null, rodando = false, deNovo = false;
  const ouvintes = new Set<() => void>();
  const aparelho = idDoAparelho(d.guarda, d.uuid);
  const mudar = (parte: Partial<Estado>) => { estado = { ...estado, ...parte }; for (const o of [...ouvintes]) o(); };

  function guardar(i: ItemDaFila) {
    if (usuario && !gravarItem(d.guarda, d.festaId, usuario, i) && !estado.semGuarda) mudar({ semGuarda: true });
  }
  const esquecer = (id: string) => { if (usuario) d.guarda.apagar(chaveDaFila(d.festaId, usuario, id)); };
  const incluir = (i: ItemDaFila) => { guardar(i); mudar({ fila: [...estado.fila, i] }); };
  function trocar(id: string, parte: Partial<ItemDaFila>) {
    const fila = estado.fila.map(i => i.id === id ? { ...i, ...parte } : i), novo = fila.find(i => i.id === id);
    if (!novo) return;
    if (novo.situacao === 'ENVIADA') esquecer(id); else guardar(novo);
    mudar({ fila });
  }
  function tirar(id: string) {
    // O desfazer de uma marcação que não vai existir sai junto.
    const fora = estado.fila.filter(i => i.id === id || (i.comando.acao === 'desfazer' && i.comando.chegadaId === id));
    for (const i of fora) esquecer(i.id);
    mudar({ fila: estado.fila.filter(i => !fora.includes(i)) });
  }

  /** false = parar esta volta (sem rede, sistema fora ou sessão encerrada). */
  function tratar(i: ItemDaFila, r: Resposta<unknown>, pulados: Set<string>): boolean {
    if (r.tipo === 'ok') { trocar(i.id, { situacao: 'ENVIADA' }); return true; }
    if (r.tipo !== 'recusa') { mudar({ rede: r.tipo === 'rede' ? 'sem-internet' : r.tipo }); return false; }
    const { codigo, erro } = r;
    if (codigo === 'IDADE_MUDOU') trocar(i.id, { situacao: 'IDADE', erro });
    else if (codigo === 'MOTIVO_OBRIGATORIO') trocar(i.id, { situacao: 'MOTIVO', erro });
    // Outro aparelho já desfez, ou não há o que desfazer: o pedido está atendido.
    else if (codigo === 'JA_DESFEITA') trocar(i.id, { situacao: 'ENVIADA' });
    else if (codigo === 'CHEGADA_NAO_ENCONTRADA') tirar(i.id);
    else if (codigo !== null && DEFINITIVAS.has(codigo)) {
      for (const f of estado.fila) if (f.comando.acao === 'desfazer' && f.comando.chegadaId === i.id) tirar(f.id);
      trocar(i.id, { situacao: 'RECUSADA', erro });
    } else {
      // Continua na fila. A regra pendente segura só as chegadas; o desfazer não depende dela.
      if (codigo !== null) mudar({ espera: erro });
      for (const f of estado.fila) if (f.id === i.id || (codigo !== null && (DE_TODOS.has(codigo) || (codigo === 'REGRA_PENDENTE' && f.comando.acao === 'marcar')))) pulados.add(f.id);
    }
    return true;
  }

  async function enviar(): Promise<boolean> {
    if (!estado.fila.some(i => i.situacao === 'ESPERA')) { if (estado.espera) mudar({ espera: null }); return true; }
    // Confirma a sessão antes: sem rede, nada chega a sair, e a marcação ainda pode ser cancelada aqui.
    if (!await identificar()) return false;
    const pulados = new Set<string>();
    if (estado.espera) mudar({ espera: null });
    for (;;) {
      const i = estado.fila.find(f => f.situacao === 'ESPERA' && !pulados.has(f.id));
      if (!i) return true;
      const { comando } = i;
      if (comando.acao === 'desfazer' && estado.fila.some(f => f.id === comando.chegadaId && f.situacao === 'ESPERA')) { pulados.add(i.id); continue; }
      trocar(i.id, { tentada: true });
      const r = await d.pedidos.comandar({ ...comando, id: i.id, aparelho: i.aparelho, haSegundos: Math.max(0, Math.floor((d.agora() - i.em) / 1000)) });
      if (!tratar(i, r, pulados)) return false;
    }
  }

  /** Quem está logado: a fila é dela, e só ela envia. */
  async function identificar(): Promise<boolean> {
    const s = await d.pedidos.sessao();
    if (s.tipo === 'ok' && (usuario === null || s.data.usuarioId === usuario)) {
      if (usuario === null) {
        usuario = s.data.usuarioId;
        const { itens, deOutraPessoa } = lerFila(d.guarda, d.festaId, usuario, d.agora());
        mudar({ fila: itens, deOutraPessoa });
      }
      return true;
    }
    const rede: Rede = s.tipo === 'rede' ? 'sem-internet' : s.tipo === 'fora' ? 'fora' : 'sessao';
    mudar({ rede, ...(estado.dados ? {} : { erro: { codigo: null, texto: SEM_LEITURA[rede as Exclude<Rede, 'ok'>] } }) });
    return false;
  }

  async function reler() {
    const enviadas = new Set(estado.fila.filter(i => i.situacao === 'ENVIADA').map(i => i.id));
    const r = await d.pedidos.ler();
    if (r.tipo === 'ok') {
      const agora = d.agora();
      mudar({ dados: r.data, erro: null, rede: 'ok', lidoEm: agora, desvio: Date.parse(r.data.agora) - agora, fila: estado.fila.filter(i => !enviadas.has(i.id)) });
    } else if (r.tipo === 'recusa') mudar({ rede: 'ok', erro: { codigo: r.codigo, texto: r.erro } });
    else {
      const rede = r.tipo === 'rede' ? 'sem-internet' : r.tipo;
      mudar({ rede, ...(estado.dados ? {} : { erro: { codigo: null, texto: SEM_LEITURA[rede] } }) });
    }
  }

  /** Uma volta por vez; pedida durante outra, roda logo depois. */
  async function atualizar() {
    if (rodando) { deNovo = true; return; }
    rodando = true;
    try {
      do {
        deNovo = false;
        if (usuario === null && !await identificar()) break;
        if (await enviar()) await reler();
      } while (deNovo && estado.rede === 'ok');
    } finally { rodando = false; }
  }

  const novoItem = (comando: ComandoDaFila, em = d.agora()): ItemDaFila => ({ id: d.uuid(), aparelho, em, comando, situacao: 'ESPERA', tentada: false, erro: null });
  const daFila = (id: string) => estado.fila.find(i => i.id === id);
  const soNoAparelho = (id: string) => { const i = daFila(id); return !!i && (i.situacao === 'RECUSADA' || i.situacao === 'IDADE' || (i.situacao === 'ESPERA' && !i.tentada)); };
  const horaDaMarca = (id: string) => {
    const i = daFila(id), c = estado.dados?.chegadas.find(x => x.id === id);
    return i ? i.em : c ? Date.parse(c.marcadoEm) - estado.desvio : null;
  };

  return {
    aparelho,
    estado: () => estado,
    assinar(ouvinte: () => void) { ouvintes.add(ouvinte); return () => { ouvintes.delete(ouvinte); }; },
    atualizar,
    /** O navegador avisou que a rede caiu: a tela diz isso na hora, sem esperar a próxima volta. */
    caiu() { if (estado.dados) mudar({ rede: 'sem-internet' }); },
    marcar(chegada: Chegada) { const i = novoItem(chegada); incluir(i); void atualizar(); return i.id; },
    /** Sem motivo só na hora, com a porta aberta e internet; fora disso o servidor pediria depois, longe de quem marcou. */
    precisaDeMotivo(id: string) {
      if (soNoAparelho(id)) return false;
      const em = horaDaMarca(id), p = estado.dados?.porta;
      const aberta = !!p?.abre && !!p.fecha && situacaoDaPorta({ abre: new Date(p.abre), fecha: new Date(p.fecha) }, new Date(d.agora() + estado.desvio)) === 'ABERTA';
      return estado.rede !== 'ok' || !aberta || em === null || d.agora() - em > SEM_MOTIVO_MS;
    },
    desfazer(id: string, motivo: Motivo | null) {
      if (soNoAparelho(id)) { tirar(id); return; }
      const antes = estado.fila.find(i => i.comando.acao === 'desfazer' && i.comando.chegadaId === id);
      if (antes && antes.situacao !== 'MOTIVO' && antes.situacao !== 'RECUSADA') return;
      if (antes) tirar(antes.id);
      incluir(novoItem({ acao: 'desfazer', chegadaId: id, motivo }));
      void atualizar();
    },
    /** Crianças conferidas com a idade nova: outra marcação, com a hora da primeira. A recusada nunca foi gravada. */
    corrigir(id: string, chegada: Chegada) {
      const antes = daFila(id);
      const i = novoItem(chegada, antes?.situacao === 'IDADE' ? antes.em : undefined);
      incluir(i);
      if (antes?.situacao === 'IDADE') tirar(id);
      void atualizar();
      return i.id;
    },
    /** Tira da tela o que não entrou, ou desiste de um desfazer. */
    descartar(id: string) { const i = daFila(id); if (i && ['IDADE', 'MOTIVO', 'RECUSADA'].includes(i.situacao)) tirar(id); },
    /** Só com internet e só da Gestão: não passa pela fila. */
    async confirmarRegra(regra: Regra, revisao: number): Promise<{ ok: boolean; erro: string }> {
      const s = await d.pedidos.sessao();
      const r = s.tipo === 'ok' && s.data.usuarioId === usuario ? await d.pedidos.comandar({ acao: 'confirmar_regra', regra, revisao }) : s.tipo === 'ok' ? { tipo: 'sessao' as const } : s;
      void atualizar();
      if (r.tipo === 'ok') return { ok: true, erro: '' };
      return { ok: false, erro: r.tipo === 'recusa' ? r.erro : r.tipo === 'sessao' ? 'Entre de novo para salvar a regra.' : 'Não foi possível salvar agora. Confira a internet e tente de novo.' };
    },
    /** Outra aba deste aparelho mexeu na fila da mesma pessoa: `valor` nulo = enviada ou cancelada lá. */
    outraAba(chave: string | null, valor: string | null) {
      if (!usuario || !chave?.startsWith(chaveDaFila(d.festaId, usuario, ''))) return;
      const id = chave.slice(chaveDaFila(d.festaId, usuario, '').length), aqui = daFila(id), novo = valor === null ? null : interpretarItem(valor);
      if (!novo) { if (aqui && aqui.situacao !== 'ENVIADA') { mudar({ fila: estado.fila.filter(i => i.id !== id) }); void atualizar(); } return; }
      if (!aqui) mudar({ fila: [...estado.fila, novo] });
      else if (aqui.situacao !== 'ENVIADA') mudar({ fila: estado.fila.map(i => i.id === id ? { ...novo, comando: i.comando, tentada: i.tentada || novo.tentada } : i) });
    },
  };
}
export type Motor = ReturnType<typeof criarMotor>;

// ---- O que a tela mostra: servidor + fila do aparelho ------------------------------------------------------------------------------------

export type Marca = Marcacao & {
  id: string; chave: string | null; nome: string | null;
  /** Na hora do servidor. */
  em: number;
  aqui: boolean; aEnviar: boolean; desfeita: { motivo: string | null } | null;
};
export type Visao = {
  situacao: SituacaoPortaria; contagem: Contagem; marcas: Marca[]; validas: Marca[];
  chegaram: ReadonlyMap<string, { adultos: number; criancas: number; total: number }>;
  casa: { total: number; aniversariantes: number };
  faltam: number; aEnviar: number; atencao: ItemDaFila[]; idadeTravada: boolean;
};

export const chaveDaChegada = (c: Chegada) => c.tipo === 'FAMILIA' ? `f:${c.familiaId}` : c.tipo === 'LINK_GERAL' ? `g:${c.codigo}` : null;
const quantidades = (c: Chegada): Marcacao => c.tipo === 'CASA' ? { tipo: c.tipo, adultos: c.adultos, criancas: c.criancas, criancasGratis: 0, babas: 0, aniversariantes: c.aniversariantes }
  : { tipo: c.tipo, adultos: c.adultos, criancas: c.criancas, criancasGratis: c.criancasGratis, babas: c.babas, aniversariantes: 0 };
const vale = (i: ItemDaFila) => i.situacao === 'ESPERA' || i.situacao === 'ENVIADA';

/** A mesma conta do servidor (`contar`), com o que já foi lido mais o que este aparelho ainda não enviou. */
export function montarVisao(e: Estado, dados: DadosDaPorta, aparelho: string, agora: number): Visao {
  const desfazendo = new Map(e.fila.flatMap(i => i.comando.acao === 'desfazer' && vale(i) ? [[i.comando.chegadaId, i.comando.motivo] as const] : []));
  const lidas = new Set(dados.chegadas.map(c => c.id));
  const nomes = new Map(dados.itens.map(i => [i.chave, i.nome]));
  const NOME: Record<TipoChegada, string | null> = { CASA: 'Aniversariante, pais e irmãos', SEM_CONVITE: null, FAMILIA: null, LINK_GERAL: null };
  const nomeDe = (tipo: TipoChegada, chave: string | null, nome: string | null) => NOME[tipo] ?? (chave ? nomes.get(chave) : null) ?? nome;
  const marcas: Marca[] = [
    ...dados.chegadas.map((c): Marca => ({ tipo: c.tipo, adultos: c.adultos, criancas: c.criancas, criancasGratis: c.criancasGratis, babas: c.babas, aniversariantes: c.aniversariantes, id: c.id, chave: c.chave,
      nome: nomeDe(c.tipo, c.chave, c.nome), em: Date.parse(c.marcadoEm), aqui: c.aparelho === aparelho, aEnviar: false,
      desfeita: c.desfeita ? { motivo: c.desfeita.motivo } : desfazendo.has(c.id) ? { motivo: desfazendo.get(c.id) ?? null } : null })),
    ...e.fila.flatMap((i): Marca[] => i.comando.acao === 'marcar' && vale(i) && !lidas.has(i.id) ? [{ ...quantidades(i.comando), id: i.id, chave: chaveDaChegada(i.comando),
      nome: nomeDe(i.comando.tipo, chaveDaChegada(i.comando), i.comando.tipo === 'SEM_CONVITE' ? i.comando.nome : null), em: i.em + e.desvio, aqui: true, aEnviar: i.situacao === 'ESPERA',
      desfeita: desfazendo.has(i.id) ? { motivo: desfazendo.get(i.id) ?? null } : null }] : []),
  ].sort((a, b) => a.em - b.em);
  const validas = marcas.filter(m => !m.desfeita);
  const chegaram = new Map<string, { adultos: number; criancas: number; total: number }>();
  const casa = { total: 0, aniversariantes: 0 };
  for (const m of validas) {
    if (m.tipo === 'CASA') { casa.total += m.adultos + m.criancas + m.aniversariantes; casa.aniversariantes += m.aniversariantes; }
    if (!m.chave) continue;
    const j = chegaram.get(m.chave) ?? { adultos: 0, criancas: 0, total: 0 };
    chegaram.set(m.chave, { adultos: j.adultos + m.adultos, criancas: j.criancas + m.criancas, total: j.total + m.adultos + m.criancas });
  }
  const { abre, fecha } = dados.porta;
  return {
    situacao: situacaoDaPorta(abre && fecha ? { abre: new Date(abre), fecha: new Date(fecha) } : null, new Date(agora + e.desvio)),
    contagem: contar(validas, dados.regra.regra, dados.contagem.contratados), marcas, validas, chegaram, casa,
    faltam: dados.itens.filter(i => i.situacao !== 'NAO_VAI' && !chegaram.has(i.chave)).length,
    aEnviar: e.fila.filter(i => i.situacao === 'ESPERA').length,
    atencao: e.fila.filter(i => ['IDADE', 'MOTIVO', 'RECUSADA'].includes(i.situacao)),
    idadeTravada: dados.idadeTravada || idadeTravada(validas),
  };
}
