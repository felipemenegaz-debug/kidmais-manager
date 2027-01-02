import { contar, DESFAZER_SEM_MOTIVO_S, idadeTravada, repetidas, situacaoDaPorta, type Contagem, type Marcacao, type Regra, type SituacaoPortaria, type TipoChegada } from './domain.ts';
import { apagarAte, canceladas, chaveDaCancelada, chaveDaFila, desfazerGuardado, gravarItem, idDoAparelho, idDoCancelamento, lerFila, lerGuardado, type Chegada, type ComandoDaFila, type Guarda, type ItemDaFila, type Motivo } from './fila.ts';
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
type Falha = Exclude<Rede, 'ok'>;

export type Estado = {
  dados: DadosDaPorta | null;
  /** Falha que fecha a tela (festa cancelada, sem permissão, entrada vencida, porta desligada) ou impede a primeira leitura. Os dados saem; a fila fica. */
  erro: { codigo: string | null; texto: string } | null;
  rede: Rede;
  /** Hora do aparelho da última leitura e quanto o relógio do servidor está à frente dele. */
  lidoEm: number | null; desvio: number;
  fila: readonly ItemDaFila[];
  /** O servidor não aceita agora, mas pode aceitar depois; a marcação continua na fila. */
  espera: string | null;
  semGuarda: boolean; deOutraPessoa: number;
  /** Marcações que o navegador não guardou, com o que havia no lugar delas: se a página fechar, só estas se perdem. */
  soNaMemoria: ReadonlyMap<string, string | null>;
};

const INICIAL: Estado = { dados: null, erro: null, rede: 'ok', lidoEm: null, desvio: 0, fila: [], espera: null, semGuarda: false, deOutraPessoa: 0, soNaMemoria: new Map() };
const SEM_LEITURA: Record<Falha, string> = {
  'sem-internet': 'Sem internet. Confira a conexão e tente de novo.', fora: 'O sistema não respondeu. Tente de novo.', sessao: 'Sua entrada venceu. Entre de novo para continuar.',
};
/** Outra tentativa não muda a resposta. */
const DEFINITIVAS = new Set(['PORTA_FECHADA', 'ENVIO_VENCIDO', 'MARCACAO_JA_USADA', 'CONVIDADO_NAO_ENCONTRADO', 'LIMITE_ATINGIDO', 'DADOS_INVALIDOS']);
/** A porta não funciona mais para esta festa, mas isso pode voltar atrás: fecha a tela e guarda a fila. */
const FECHAM = new Set(['PORTA_DESLIGADA', 'FESTA_CANCELADA', 'FESTA_NAO_ENCONTRADA']);
/** Com a fila grande, a leitura dos outros aparelhos entra no meio do envio. */
const RELER_MS = 15_000;
/** Vale para a fila inteira: nada adianta enviar o resto nesta volta. */
const DE_TODOS = new Set(['SEM_PERMISSAO', 'ACESSO_COMERCIAL', 'ASSINATURA_NECESSARIA']);
/** Se o pedido cruzar o limite no caminho, o servidor devolve MOTIVO_OBRIGATORIO e a pessoa escolhe. */
const SEM_MOTIVO_MS = DESFAZER_SEM_MOTIVO_S * 1000;

/** O nome do "sem convite" nunca é gravado: o comando que vem de outra aba chega sem ele. */
const comNome = (novo: ComandoDaFila, daqui: ComandoDaFila): ComandoDaFila => 'nome' in novo && 'nome' in daqui ? { ...novo, nome: daqui.nome } : novo;

export function criarMotor(d: Dependencias) {
  let estado = INICIAL, usuario: string | null = null, rodando = false, deNovo = false, tentouLerEm = 0;
  /** Sobe quando a tela fecha: leitura pedida antes disso não traz os nomes de volta. */
  let fechamentos = 0;
  // O servidor aceita o endereço com maiúsculas; a fila é uma só.
  const festaId = d.festaId.toLowerCase();
  const ouvintes = new Set<() => void>();
  const aparelho = idDoAparelho(d.guarda, d.uuid);
  const mudar = (parte: Partial<Estado>) => { estado = { ...estado, ...parte }; for (const o of [...ouvintes]) o(); };

  function guardar(i: ItemDaFila) {
    if (!usuario) return;
    if (gravarItem(d.guarda, festaId, usuario, i)) naMemoria(i.id, false); else naMemoria(i.id, true);
  }
  function naMemoria(id: string, so: boolean) {
    if (!usuario || (!so && !estado.soNaMemoria.has(id))) return;
    const mapa = new Map(estado.soNaMemoria);
    // A cada falha, o que há no lugar é lido de novo.
    if (so) mapa.set(id, lerGuardado(d.guarda, festaId, usuario, id).texto); else mapa.delete(id);
    mudar({ soNaMemoria: mapa, semGuarda: estado.semGuarda || so });
  }
  const esquecer = (id: string) => { if (usuario) apagarAte(d.guarda, festaId, usuario, id, daFila(id)?.versao ?? 0); naMemoria(id, false); };
  /**
   * O navegador não guardou a versão daqui, e no aparelho não há nada mais novo: vale a daqui. Se a outra aba a enviou, repetir o mesmo id não
   * soma de novo; se a cancelou, há a marca.
   */
  const valeADaqui = (i: ItemDaFila, texto: string | null, la: ItemDaFila | null) => estado.soNaMemoria.has(i.id) && !foiCancelada(i.id)
    && (estado.soNaMemoria.get(i.id) === texto || (i.situacao === 'ESPERA' && (!la || la.versao < i.versao)));
  const foiCancelada = (id: string) => usuario !== null && d.guarda.ler(chaveDaCancelada(festaId, usuario, id)) !== null;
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

  /** Entrada vencida fecha a tela; sem rede ou com o sistema fora, a última leitura continua valendo. */
  function falhou(rede: Falha): Falha {
    if (rede === 'sessao') fechamentos++;
    mudar({ rede, ...(rede === 'sessao' ? { dados: null } : {}), ...(rede !== 'sessao' && (estado.dados || estado.erro?.codigo) ? {} : { erro: { codigo: null, texto: SEM_LEITURA[rede] } }) });
    return rede;
  }

  const desfazerNaFila = (id: string) => estado.fila.find(i => i.comando.acao === 'desfazer' && i.comando.chegadaId === id);
  /** Outra aba cancelou: se daqui já saiu, o servidor pode ter gravado, e o desfazer vai atrás. */
  function cancelarDeLa(id: string) {
    const i = daFila(id), lida = estado.dados?.chegadas.find(c => c.id === id);
    if (i && i.situacao !== 'ENVIADA' && (!i.tentada || i.situacao !== 'ESPERA')) tirar(id);
    else if ((i || (lida && !lida.desfeita)) && !desfazerNaFila(id)) {
      // Duas abas podem achar a mesma marca: a segunda usa o pedido que a primeira guardou.
      const la = usuario && desfazerGuardado(d.guarda, festaId, usuario, id);
      if (la) mudar({ fila: [...estado.fila, la] }); else incluir({ ...novoItem({ acao: 'desfazer', chegadaId: id, motivo: null }), id: idDoCancelamento(id) });
    }
  }

  /** Recusa que vale para a tela toda: os nomes saem já, sem depender da leitura seguinte. */
  function fechou(r: Resposta<unknown>) {
    if (r.tipo !== 'recusa' || !r.codigo || !FECHAM.has(r.codigo)) return false;
    fechamentos++;
    mudar({ rede: 'ok', dados: null, erro: { codigo: r.codigo, texto: r.erro } });
    return true;
  }

  /** null = seguir com a fila; senão, o que para esta volta. */
  function tratar(i: ItemDaFila, r: Resposta<unknown>, pulados: Set<string>): Falha | 'fechada' | null {
    if (fechou(r)) return 'fechada';
    if (r.tipo === 'ok') { trocar(i.id, { situacao: 'ENVIADA' }); return null; }
    if (r.tipo !== 'recusa') return falhou(r.tipo === 'rede' ? 'sem-internet' : r.tipo);
    const { codigo, erro } = r;
    // A pessoa corrigiu enquanto esta resposta vinha: a recusa é do pedido antigo, e o corrigido continua na fila.
    const atual = daFila(i.id);
    if (atual && atual.versao !== i.versao) return null;
    // Nada foi gravado. Se a pessoa já tinha desfeito, não há o que conferir: saem os dois.
    if (codigo === 'IDADE_MUDOU') { if (desfazerNaFila(i.id)) tirar(i.id); else trocar(i.id, { situacao: 'IDADE', erro }); }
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
    return null;
  }

  async function enviar(): Promise<Falha | 'fechada' | null> {
    const pulados = new Set<string>();
    if (estado.espera) mudar({ espera: null });
    for (;;) {
      const i = estado.fila.find(f => f.situacao === 'ESPERA' && !pulados.has(f.id));
      if (!i) return null;
      // A tela fechou durante o envio anterior (entrada recusada ao salvar a regra, por exemplo).
      if (!estado.dados) return 'fechada';
      if (d.agora() - tentouLerEm >= RELER_MS) {
        await reler();
        if (!estado.dados) return 'fechada';
        if (estado.rede !== 'ok') return estado.rede;
        continue;
      }
      if (foiCancelada(i.id) && !i.tentada) { tirar(i.id); continue; }
      const { comando } = i;
      if (comando.acao === 'desfazer' && estado.fila.some(f => f.id === comando.chegadaId && f.situacao === 'ESPERA')) { pulados.add(i.id); continue; }
      trocar(i.id, { tentada: true });
      const antes = fechamentos, r = await d.pedidos.comandar({ ...comando, id: i.id, aparelho: i.aparelho, haSegundos: Math.max(0, Math.floor((d.agora() - i.em) / 1000)) });
      // A tela fechou enquanto este pedido ia (outro login, por exemplo): o que gravou sai da fila; o resto espera quem abriu a tela voltar.
      if (antes !== fechamentos) {
        if (r.tipo === 'ok') trocar(i.id, { situacao: 'ENVIADA' });
        if (foiCancelada(i.id)) cancelarDeLa(i.id);
        return 'fechada';
      }
      const falha = tratar(i, r, pulados);
      if (foiCancelada(i.id)) cancelarDeLa(i.id);
      if (falha) return falha;
    }
  }

  /** Quem está logado: a fila é dela, e só ela envia. */
  async function identificar(): Promise<boolean> {
    const s = await d.pedidos.sessao();
    if (s.tipo === 'ok' && (usuario === null || s.data.usuarioId === usuario)) {
      if (usuario === null) {
        usuario = s.data.usuarioId;
        const { itens, deOutraPessoa } = lerFila(d.guarda, festaId, usuario, d.agora());
        mudar({ fila: itens, deOutraPessoa });
        for (const i of itens) if (foiCancelada(i.id)) cancelarDeLa(i.id);
      }
      return true;
    }
    falhou(s.tipo === 'rede' ? 'sem-internet' : s.tipo === 'fora' ? 'fora' : 'sessao');
    return false;
  }

  /** `falha` do envio continua à vista mesmo quando a leitura dá certo: ainda há o que enviar. */
  async function reler(falha: Falha | null = null) {
    tentouLerEm = d.agora();
    const enviadas = new Set(estado.fila.filter(i => i.situacao === 'ENVIADA').map(i => i.id));
    const antes = fechamentos, r = await d.pedidos.ler();
    if (antes !== fechamentos) return;
    if (r.tipo === 'ok') {
      const agora = d.agora();
      mudar({ dados: r.data, erro: null, rede: falha ?? 'ok', lidoEm: agora, desvio: Date.parse(r.data.agora) - agora, fila: estado.fila.filter(i => !enviadas.has(i.id)) });
      // Cancelada aqui, mas gravada por uma aba que fechou antes de desfazer: sobrou só a marca.
      if (usuario) for (const id of canceladas(d.guarda, festaId, usuario)) if (r.data.chegadas.some(c => c.id === id && !c.desfeita) && !desfazerNaFila(id)) { cancelarDeLa(id); deNovo = true; }
    } else if (r.tipo === 'recusa') mudar({ rede: 'ok', dados: null, erro: { codigo: r.codigo, texto: r.erro } });
    else falhou(r.tipo === 'rede' ? 'sem-internet' : r.tipo);
  }

  const temFila = () => estado.fila.some(i => i.situacao === 'ESPERA');
  /** Uma volta por vez; pedida durante outra, roda logo depois. */
  async function atualizar() {
    if (rodando) { deNovo = true; return; }
    rodando = true;
    try {
      do {
        deNovo = false;
        // Se a tela fechar no meio, esta volta para: ler de novo só depois de conferir quem está logado.
        const antes = fechamentos;
        // Com fila, confirma a sessão antes de enviar: sem rede, nada chega a sair, e a marcação ainda pode ser cancelada aqui.
        // Tela fechada também: ela só reabre para quem a abriu.
        if ((usuario === null || !estado.dados || temFila()) && !await identificar()) break;
        if (antes !== fechamentos) continue;
        // A tela abre sem esperar a fila escoar, e nada sai enquanto a leitura não for aceita: recusa da festa não gasta a fila.
        if (!estado.dados && temFila()) { await reler(); if (!estado.dados) break; }
        const falha = await enviar();
        if (antes === fechamentos && falha !== 'sessao' && falha !== 'fechada') await reler(falha);
      } while (deNovo && estado.rede === 'ok');
    } finally { rodando = false; }
  }

  const novoItem = (comando: ComandoDaFila): ItemDaFila => ({ id: d.uuid(), aparelho, em: d.agora(), comando, situacao: 'ESPERA', tentada: false, erro: null, versao: 0 });
  const daFila = (id: string) => estado.fila.find(i => i.id === id);
  /** Lê do aparelho o que outra aba já fez com a marcação, sem esperar o aviso do navegador. */
  function conferirGuardada(id: string) {
    const i = daFila(id);
    if (!usuario || !i || i.situacao === 'ENVIADA') return;
    const { texto, item: la } = lerGuardado(d.guarda, festaId, usuario, id);
    if (valeADaqui(i, texto, la)) return;
    naMemoria(id, false);
    // Pendência que sumiu do aparelho foi resolvida na outra aba; marcação que sumiu foi enviada por ela.
    if (!la && i.situacao !== 'ESPERA') tirar(id);
    else if (!la ? !i.tentada : la.tentada !== i.tentada || la.situacao !== i.situacao || la.versao !== i.versao) mudar({ fila: estado.fila.map(f => f.id === id ? { ...f, ...(la ? { situacao: la.situacao, versao: la.versao, comando: comNome(la.comando, f.comando) } : {}), tentada: i.tentada || !la || la.tentada } : f) });
  }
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
      conferirGuardada(id);
      if (soNoAparelho(id)) {
        // O aviso vai antes de apagar: a aba que estiver enviando desfaz depois.
        if (usuario && daFila(id)?.situacao === 'ESPERA') d.guarda.gravar(chaveDaCancelada(festaId, usuario, id), String(d.agora()));
        tirar(id); return;
      }
      const antes = desfazerNaFila(id);
      if (antes && antes.situacao !== 'MOTIVO' && antes.situacao !== 'RECUSADA') return;
      if (antes) tirar(antes.id);
      incluir(novoItem({ acao: 'desfazer', chegadaId: id, motivo }));
      void atualizar();
    },
    /**
     * Crianças conferidas com a idade nova. Volta com o mesmo id e a hora da primeira: a recusada nunca foi gravada, e duas abas que
     * confirmem a mesma pendência gravam uma vez. null = a pendência já saiu daqui (resolvida em outra aba).
     */
    corrigir(id: string, chegada: Chegada) {
      conferirGuardada(id);
      const i = daFila(id);
      if (i?.situacao !== 'IDADE') { void atualizar(); return null; }
      trocar(id, { comando: chegada, situacao: 'ESPERA', tentada: false, erro: null, versao: i.versao + 1 });
      void atualizar();
      return id;
    },
    /** Tira da tela o que não entrou, ou desiste de um desfazer. */
    descartar(id: string) {
      conferirGuardada(id);
      const i = daFila(id);
      if (!i || !['IDADE', 'MOTIVO', 'RECUSADA'].includes(i.situacao)) return;
      const { comando } = i;
      if (comando.acao !== 'desfazer') { tirar(id); return; }
      if (usuario) d.guarda.apagar(chaveDaCancelada(festaId, usuario, comando.chegadaId));
      for (const f of estado.fila) if (f.comando.acao === 'desfazer' && f.comando.chegadaId === comando.chegadaId && f.situacao !== 'ENVIADA') tirar(f.id);
    },
    /** Só com internet e só da Gestão: não passa pela fila. */
    async confirmarRegra(regra: Regra, revisao: number): Promise<{ ok: boolean; erro: string }> {
      const s = await d.pedidos.sessao();
      const r = s.tipo === 'ok' && s.data.usuarioId === usuario ? await d.pedidos.comandar({ acao: 'confirmar_regra', regra, revisao }) : s.tipo === 'ok' ? { tipo: 'sessao' as const } : s;
      if (r.tipo === 'sessao') falhou('sessao'); else fechou(r);
      void atualizar();
      if (r.tipo === 'ok') return { ok: true, erro: '' };
      return { ok: false, erro: r.tipo === 'recusa' ? r.erro : r.tipo === 'sessao' ? 'Entre de novo para salvar a regra.' : 'Não foi possível salvar agora. Confira a internet e tente de novo.' };
    },
    /** Outra aba deste aparelho mexeu na fila da mesma pessoa. O aviso pode chegar atrasado: vale o que está guardado agora; nada = enviada ou cancelada lá. */
    outraAba(chave: string | null, valor: string | null) {
      if (!usuario || !chave) return;
      const cancelada = chaveDaCancelada(festaId, usuario, ''), item = chaveDaFila(festaId, usuario, '');
      if (chave.startsWith(cancelada) && valor !== null) { cancelarDeLa(chave.slice(cancelada.length)); void atualizar(); return; }
      if (!chave.startsWith(item)) return;
      const id = chave.slice(item.length).split(':')[0], aqui = daFila(id), { texto, item: novo } = lerGuardado(d.guarda, festaId, usuario, id);
      // Continua a daqui: tenta guardar de novo, porque a página pode fechar.
      if (aqui && valeADaqui(aqui, texto, novo)) { guardar(aqui); void atualizar(); return; }
      naMemoria(id, false);
      if (!novo) { if (aqui && aqui.situacao !== 'ENVIADA') { mudar({ fila: estado.fila.filter(i => i.id !== id) }); void atualizar(); } return; }
      if (!aqui) mudar({ fila: [...estado.fila, novo] });
      else if (aqui.situacao !== 'ENVIADA') mudar({ fila: estado.fila.map(i => i.id === id ? { ...novo, comando: comNome(novo.comando, i.comando), tentada: i.tentada || novo.tentada } : i) });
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
  /** Famílias marcadas em mais de um aparelho acima do confirmado, já com o que este aparelho marcou ou desfez sem enviar. */
  repetidas: ReadonlySet<string>;
  faltam: number; aEnviar: number; atencao: ItemDaFila[]; idadeTravada: boolean;
};

export const chaveDaChegada = (c: Chegada) => c.tipo === 'FAMILIA' ? `f:${c.familiaId}` : c.tipo === 'LINK_GERAL' ? `g:${c.codigo}` : null;
const quantidades = (c: Chegada): Marcacao => c.tipo === 'CASA' ? { tipo: c.tipo, adultos: c.adultos, criancas: c.criancas, criancasGratis: 0, babas: 0, aniversariantes: c.aniversariantes }
  : { tipo: c.tipo, adultos: c.adultos, criancas: c.criancas, criancasGratis: c.criancasGratis, babas: c.babas, aniversariantes: 0 };
/** O que se perde se a página fechar agora: o navegador não guardou e ainda falta enviar ou resolver. */
export const perdeAoSair = (e: Estado) => e.fila.filter(i => e.soNaMemoria.has(i.id) && ['ESPERA', 'IDADE', 'MOTIVO'].includes(i.situacao)).length;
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
  // Cada marcação com o aparelho que a fez: o da fila vale mesmo que o identificador deste navegador tenha sido recriado.
  const origem = new Map([...e.fila, ...dados.chegadas].map(x => [x.id, x.aparelho]));
  const { abre, fecha } = dados.porta;
  return {
    situacao: situacaoDaPorta(abre && fecha ? { abre: new Date(abre), fecha: new Date(fecha) } : null, new Date(agora + e.desvio)),
    contagem: contar(validas, dados.regra.regra, dados.contagem.contratados), marcas, validas, chegaram, casa,
    repetidas: new Set(repetidas(dados.itens, validas.map(m => ({ chave: m.chave, aparelho: origem.get(m.id) ?? aparelho, adultos: m.adultos, criancas: m.criancas })))),
    faltam: dados.itens.filter(i => i.situacao !== 'NAO_VAI' && !chegaram.has(i.chave)).length,
    aEnviar: e.fila.filter(i => i.situacao === 'ESPERA').length,
    atencao: e.fila.filter(i => ['IDADE', 'MOTIVO', 'RECUSADA'].includes(i.situacao)),
    idadeTravada: dados.idadeTravada || idadeTravada(validas),
  };
}
