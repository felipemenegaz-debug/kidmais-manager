'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import CamposCadastroContratual from '../CamposCadastroContratual';
import { cadastroContratualDoTipo, CAMPOS_CADASTRO, type CadastroContratual } from '@/lib/clientes/cadastro-contratual';
import { adminFetch, reautenticarSessao } from '@/lib/http/admin-fetch';
import {
  confirmar, confirmarRascunho, conferirFinanceiro, lerOpcoes, lerOpcoesRascunho, simularRascunho, novaChave, simular, simularFinanceiro,
  type OpcoesIntegracao, type SinalDuplicidade, type ResultadoIntegracao, type ResumoFinanceiro, type Simulacao, type SimulacaoFinanceira,
} from './cliente-integracao';
import {
  ajustarSalao, camposCorrigidos, conferenciaParcelas, dataBr, decisoesDoForm, errosFestaPorCampo, errosPagamentos, errosPagamentosPorCampo, escopoDoForm, etapaDoCampo, financeiroDoFormulario, formInicial, opcoesDeUnidade, pedeSalao,
  FORMAS_ROTULO, ID_INTEGRACAO, idCadastro, idMotivo, idParcela, novaParcela, reais, SITUACAO_CONTRATO_ROTULO, SITUACAO_FINANCEIRA_ROTULO, textoDeCentavos,
  type CampoDoc, type FormIntegracao, type ParcelaForm,
} from './integracao-form';
import { AvisoGlobal, MensagemCampo, ResumoErros } from '@/components/ui/ErrosFormulario';
import { focarPrimeiroErro, mapaErros, propsCampo, type ErroCampo } from '@/lib/ui/erros-formulario';
import styles from './importacao.module.css';
import ui from './integracao.module.css';

/**
 * "Integrar ao sistema": o contrato importado passa a participar do Core (festa, agenda, contas a receber e caixa).
 * Etapas: Festa e agenda → Pagamentos → Revisão final. A IA só sugeriu; aqui o operador confirma cada fato.
 * O resumo exibido é o calculado pelo servidor, e a confirmação exige exatamente esse resumo (hash).
 * Sucesso só é anunciado depois da resposta da integração.
 */
export type PassoIntegracao = 'festa' | 'pagamentos' | 'revisao' | 'concluida';
type Modo = 'completo' | 'financeiro';
type Carga = { tipo: 'carregando' } | { tipo: 'erro'; mensagem: string } | { tipo: 'pronto'; opcoes: OpcoesIntegracao };
type Revisao = { tipo: 'nenhuma' } | { tipo: 'calculando' } | { tipo: 'integracao'; sim: Extract<Simulacao, { integrada: false }>; chave: string } | { tipo: 'financeiro'; sim: Extract<SimulacaoFinanceira, { conferido: false }>; chave: string };

/** Caminho oficial dos pagamentos depois da integração (mesma regra da tela do contrato). */
const TEXTO_CAMINHO = {
  CONFERIR_HISTORICO: 'Os pagamentos ainda não foram conferidos.',
  PLANO_NA_VERSAO_VIGENTE: 'O contrato foi revisado depois da integração: registre os pagamentos no Financeiro do contrato (plano na versão vigente e recebimentos com a data real).',
  AGUARDAR_REVISAO: 'Há uma revisão do contrato em andamento: conclua ou cancele a revisão antes de registrar os pagamentos.',
  CONCLUIDO: 'Os pagamentos estão no Financeiro do contrato.',
} as const;

const ROTULO_SINAL: Record<SinalDuplicidade, string> = { MESMO_CLIENTE: 'mesmo cliente', MESMO_CONTATO: 'mesmo CPF ou telefone em outro cadastro', MESMO_ANIVERSARIANTE: 'mesmo aniversariante',
  MESMO_VALOR: 'mesmo valor', MESMO_DOCUMENTO: 'mesmo documento original', DATA_DO_DOCUMENTO: 'na data lida no documento', DATA_INVERTIDA: 'dia e mês trocados', DATA_PROXIMA: 'data próxima' };

const ROTULO_CAMPO: Record<CampoDoc, string> = { data: 'data', horarioInicio: 'início', horarioFim: 'término', convidados: 'convidados', valorContratado: 'valor contratado' };

export default function IntegracaoContrato({ importacaoId, modoInicial = 'completo', onPasso, onIntegrado, versaoRascunho, onOcupado }: { importacaoId: string; versaoRascunho?: number; onOcupado?(ocupado: boolean): void; modoInicial?: Modo; onPasso?(passo: PassoIntegracao): void; onIntegrado?(resultado: ResultadoIntegracao): void }) {
  const [carga, setCarga] = useState<Carga>({ tipo: 'carregando' });
  const [modo, setModo] = useState<Modo>(modoInicial);
  const [form, setForm] = useState<FormIntegracao | null>(null);
  const [passo, setPassoInterno] = useState<PassoIntegracao>(modoInicial === 'financeiro' ? 'pagamentos' : 'festa');
  const [revisao, setRevisao] = useState<Revisao>({ tipo: 'nenhuma' });
  const [erros, setErros] = useState<ErroCampo[]>([]);
  const [cadastroInvalido, setCadastroInvalido] = useState<Partial<Record<keyof CadastroContratual, string>>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoIntegracao | null>(null);
  const [financeiroConcluido, setFinanceiroConcluido] = useState<ResumoFinanceiro | null>(null);
  const [senha, setSenha] = useState('');
  /** S-E restante (P2-5): confirmação sem resultado confiável. Nada é repetido nem re-simulado sozinho. */
  const [incerto, setIncerto] = useState(false);
  /**
   * Critério 30 (Astra r1): releitura das opções depois que a simulação informou o regime. Enquanto existe, as opções
   * legadas estão invalidadas: o seletor de unidade e o de salão somem e nada avança até a releitura concluir.
   */
  const [releitura, setReleitura] = useState<null | { tipo: 'carregando' } | { tipo: 'erro'; mensagem: string }>(null);
  /**
   * Astra r2: cada simulação e cada releitura recebe um número; só a mais recente aplica efeitos. A releitura também
   * supera as simulações pendentes. O ref de releitura em curso bloqueia a confirmação mesmo num handler antigo.
   */
  const simulacoes = useRef(0);
  const releituras = useRef(0);
  const releituraEmCurso = useRef(false);

  const setPasso = useCallback((p: PassoIntegracao) => { setPassoInterno(p); onPasso?.(p); }, [onPasso]);

  const aplicar = useCallback((r: Awaited<ReturnType<typeof lerOpcoes>>) => {
    if (!r.ok) { setCarga({ tipo: 'erro', mensagem: r.mensagem }); return; }
    setCarga({ tipo: 'pronto', opcoes: r.dados });
    const f = formInicial(r.dados);
    if (versaoRascunho !== undefined && !f.situacaoFinanceira && !f.parcelas.length && !r.dados.sugestao.recebimentosDocumento?.recebimentos.length && !r.dados.sugestao.recebimentosDocumento?.pendencias.length) f.situacaoFinanceira = 'NAO_CONFERIDO';
    if (r.dados.integracao) { f.valorContratado = textoDeCentavos(r.dados.integracao.valorContratadoCentavos); f.situacaoContrato = 'VIGENTE'; }
    setForm(f);
  }, [versaoRascunho]);
  // Carga inicial: o estado só muda na resposta (sem setState síncrono no efeito).
  useEffect(() => {
    let ativo = true;
    void (versaoRascunho !== undefined ? lerOpcoesRascunho(adminFetch, importacaoId, versaoRascunho) : lerOpcoes(adminFetch, importacaoId)).then((r) => { if (ativo) aplicar(r); });
    return () => { ativo = false; };
  }, [importacaoId, aplicar, versaoRascunho]);
  const carregar = useCallback(async () => {
    setCarga({ tipo: 'carregando' });
    aplicar(await (versaoRascunho !== undefined ? lerOpcoesRascunho(adminFetch, importacaoId, versaoRascunho) : lerOpcoes(adminFetch, importacaoId)));
  }, [importacaoId, aplicar, versaoRascunho]);
  /**
   * Critério 30 (U2r passo 5): a simulação já usa o regime de unidades e as opções desta tela ainda são as legadas
   * (a empresa entrou no regime com a tela aberta). Invalida as opções legadas e limpa unidade e salão na hora, relê as
   * opções pelo MESMO carregador e volta à festa, sem habilitar a confirmação. As limpezas são funcionais sobre o
   * formulário vigente: o que o operador editar enquanto a resposta está pendente é preservado. Na falha, os demais
   * campos ficam, o avanço continua bloqueado e a própria releitura é oferecida de novo.
   */
  const recarregarParaRegime = useCallback(async () => {
    const limparUnidade = (atual: FormIntegracao | null) => atual && { ...atual, estabelecimentoId: '', salaoId: '' };
    const minha = ++releituras.current;
    simulacoes.current++; // respostas de simulação ainda pendentes ficam superadas
    releituraEmCurso.current = true;
    setRevisao({ tipo: 'nenhuma' });
    setReleitura({ tipo: 'carregando' });
    setForm(limparUnidade);
    setErros([]);
    const r = await (versaoRascunho !== undefined ? lerOpcoesRascunho(adminFetch, importacaoId, versaoRascunho) : lerOpcoes(adminFetch, importacaoId));
    if (minha !== releituras.current) return; // uma releitura mais nova já foi pedida
    if (!r.ok) { setReleitura({ tipo: 'erro', mensagem: r.mensagem }); setErro(r.mensagem); setPasso('festa'); return; }
    setCarga({ tipo: 'pronto', opcoes: r.dados });
    setForm(limparUnidade);
    releituraEmCurso.current = false;
    setReleitura(null);
    setErros([]);
    setErro('A empresa passou a usar várias unidades. Escolha de novo a unidade da festa.');
    setPasso('festa');
  }, [importacaoId, versaoRascunho, setPasso]);

  if (carga.tipo === 'carregando' || (carga.tipo === 'pronto' && !form)) return <section className={styles.painel} aria-busy="true"><h2 className={styles.titulo}>Preparando a integração</h2><p className={styles.texto}>Carregando unidades, pacotes e os dados do contrato…</p></section>;
  if (carga.tipo === 'erro') return <section className={styles.painel} role="alert"><h2 className={styles.titulo}>Não foi possível abrir a integração</h2><p className={styles.texto}>{carga.mensagem}</p><button type="button" className={styles.primario} onClick={() => void carregar()}>Tentar novamente</button></section>;
  const o = carga.opcoes;
  const f = form!;
  const emRegime = o.emRegime === true;
  /** Opções SELECIONÁVEIS de unidade (no regime, a principal conta): base da tela e da validação nas duas etapas. */
  const unidadesSelecionaveis = opcoesDeUnidade(o);
  const atualizar = (mudar: Partial<FormIntegracao>) => { setForm(ajustarSalao(f, { ...f, ...mudar }, o.saloes, o.hoje, emRegime)); setErros([]); setCadastroInvalido({}); setErro(null); if (revisao.tipo !== 'nenhuma') setRevisao({ tipo: 'nenhuma' }); };
  const atualizarParcela = (chave: string, mudar: Partial<ParcelaForm>) => atualizar({ parcelas: f.parcelas.map((p) => p.chave === chave ? { ...p, ...mudar } : p) });

  if (!o.disponivel) return <section className={styles.painel} role="status"><h2 className={styles.titulo}>Integração ainda indisponível neste ambiente</h2><p className={styles.texto}>O contrato continua registrado como importado, com o documento original. A integração com festa, agenda e financeiro será liberada quando a atualização do banco for aplicada.</p></section>;

  if (resultado) return <Concluida resultado={resultado} />;
  if (financeiroConcluido && o.integracao) return <section className={styles.painel} role="status"><span className={styles.seloPronto}>Pagamentos conferidos</span><h2 className={styles.titulo}>Financeiro do contrato atualizado</h2><ResumoPagamentos financeiro={financeiroConcluido} /><div className={styles.acoesFinais}><Link className={styles.primario} href={`/admin/contratos?contratoId=${o.integracao.contratoId}`}>Abrir contrato</Link><Link className={styles.fantasma} href="/admin/financeiro/contas-receber">Contas a receber</Link></div></section>;

  if (o.integracao?.contratoCancelado) return <section className={styles.painel} role="status">
    <span className={styles.seloPronto}>Contrato cancelado</span>
    <h2 className={styles.titulo}>O contrato integrado a partir desta importação foi cancelado</h2>
    <p className={styles.texto}>O registro desta importação e o contrato cancelado ficam preservados para consulta. Para importar este contrato novamente, envie o mesmo arquivo de novo pela importação de contratos antigos: ele abre uma nova revisão e gera um novo contrato.</p>
    <div className={styles.acoesFinais}>
      <Link className={styles.primario} href={`/admin/contratos?contratoId=${o.integracao.contratoId}`}>Abrir contrato cancelado</Link>
    </div>
  </section>;

  if (o.integracao && modo === 'completo') return <section className={styles.painel} role="status">
    <span className={styles.seloPronto}>Integrado</span>
    <h2 className={styles.titulo}>Este contrato já faz parte do sistema</h2>
    <p className={styles.texto}>Festa, agenda e contrato estão no Core. {TEXTO_CAMINHO[o.integracao.caminhoFinanceiro ?? (o.integracao.financeiroPendente ? 'CONFERIR_HISTORICO' : 'CONCLUIDO')]}</p>
    <div className={styles.acoesFinais}>
      <Link className={styles.primario} href={`/admin/contratos?contratoId=${o.integracao.contratoId}`}>Abrir contrato</Link>
      {(o.integracao.caminhoFinanceiro ?? (o.integracao.financeiroPendente ? 'CONFERIR_HISTORICO' : 'CONCLUIDO')) === 'CONFERIR_HISTORICO'
        ? <button type="button" className={styles.fantasma} onClick={() => { setModo('financeiro'); setPasso('pagamentos'); }}>Conferir pagamentos</button>
        : o.integracao.caminhoFinanceiro !== 'AGUARDAR_REVISAO' && <Link className={styles.fantasma} href={`/admin/contratos?contratoId=${o.integracao.contratoId}#financeiro`}>Abrir Financeiro do contrato</Link>}
    </div>
  </section>;

  const salaoPedido = pedeSalao(f, o.saloes, o.hoje, emRegime);
  const escopoSaloes = escopoDoForm(f, o.saloes, emRegime);
  const avancarFesta = () => { if (releitura) return; const festa =errosFestaPorCampo(f, o.sugestao, unidadesSelecionaveis.length, salaoPedido);
    // Mensagens por campo do schema (a mesma regra do servidor): o operador vê qual campo e por quê, e o input é marcado.
    const cadastro = cadastroContratualDoTipo(o.cliente?.pessoaJuridica ? 'PJ' : 'PF').safeParse(f.cadastro); const invalidos: Partial<Record<keyof CadastroContratual, string>> = {}; const doCadastro: ErroCampo[] = [];
    if (!cadastro.success) for (const issue of cadastro.error.issues) { const k = issue.path[0] as keyof CadastroContratual; const rotulo = CAMPOS_CADASTRO[k]; if (rotulo && !invalidos[k]) invalidos[k] = issue.message; doCadastro.push({ campo: rotulo ? idCadastro(k) : '', mensagem: rotulo ? `${rotulo}: ${issue.message}` : `Dados do contratante: ${issue.message}` }); }
    setCadastroInvalido(invalidos);
    // Ordem visual da etapa: situação, contratante, aniversariante e então unidade, pacote, data, horário e convidados.
    const situacao = festa.filter((x) => x.campo === ID_INTEGRACAO.situacaoContrato);
    const e = [...situacao, ...doCadastro, ...(f.aniversariante.trim().length < 2 ? [{ campo: ID_INTEGRACAO.aniversariante, mensagem: 'Informe o aniversariante.' }] : []), ...festa.filter((x) => x.campo !== ID_INTEGRACAO.situacaoContrato)];
    setErros(e); if (e.length) focarPrimeiroErro(e, { resumoId: 'int-erros-festa' }); if (!e.length) {
    if (versaoRascunho !== undefined && (f.situacaoFinanceira === 'PAGO' || f.situacaoFinanceira === 'NAO_CONFERIDO') && !errosPagamentos(f, o.sugestao, o.hoje).length) void revisar(f);
    else setPasso('pagamentos');
  } };

  /** `manterErro`: recálculo depois de uma recusa do servidor mantém o motivo visível. */
  async function revisar(formAtual: FormIntegracao = f, manterErro = false) {
    if (releitura || releituraEmCurso.current) return; // opções legadas invalidadas: nada é simulado até a releitura concluir
    const e = modo === 'financeiro' ? errosPagamentosPorCampo(formAtual, o.sugestao, o.hoje).filter((x) => !/valor contratado/i.test(x.mensagem)) : [...errosFestaPorCampo(formAtual, o.sugestao, unidadesSelecionaveis.length, pedeSalao(formAtual, o.saloes, o.hoje, emRegime)), ...errosPagamentosPorCampo(formAtual, o.sugestao, o.hoje)];
    setErros(e);
    // A etapa que contém o primeiro erro é aberta antes do foco (a festa pode estar escondida atrás de Pagamentos).
    if (e.length) { focarPrimeiroErro(e, { abrir: (c) => setPasso(etapaDoCampo(c)), resumoId: `int-erros-${etapaDoCampo(e[0].campo)}` }); return; }
    setRevisao({ tipo: 'calculando' }); if (!manterErro) setErro(null); setPasso('revisao');
    const minha = ++simulacoes.current;
    const superada = () => minha !== simulacoes.current;
    if (modo === 'financeiro') {
      const r = await simularFinanceiro(adminFetch, importacaoId, financeiroDoFormulario(formAtual));
      if (superada()) return;
      if (!r.ok) { setRevisao({ tipo: 'nenhuma' }); setErro(r.mensagem); return; }
      if (r.dados.conferido) { void carregar(); return; }
      setRevisao({ tipo: 'financeiro', sim: r.dados, chave: novaChave() });
      return;
    }
    const d = decisoesDoForm(formAtual, o.sugestao);
    const r = versaoRascunho !== undefined ? await simularRascunho(adminFetch, importacaoId, versaoRascunho, d) : await simular(adminFetch, importacaoId, d);
    if (superada()) return; // resposta superada por outra simulação ou pela releitura: nenhum efeito
    if (!r.ok) { setRevisao({ tipo: 'nenhuma' }); setErro(r.mensagem); return; }
    if (r.dados.integrada) { void carregar(); return; }
    if (r.dados.emRegime && !emRegime) { await recarregarParaRegime(); return; }
    setRevisao({ tipo: 'integracao', sim: r.dados, chave: novaChave() });
  }

  async function confirmarAgora() {
    if (releituraEmCurso.current || enviando || incerto || !senha || (revisao.tipo !== 'integracao' && revisao.tipo !== 'financeiro')) return;
    // Geração da revisão exibida: outra simulação ou a releitura a superam enquanto a confirmação aguarda (Astra r3).
    const geracao = simulacoes.current, releituraNoInicio = releituras.current;
    const superada = () => geracao !== simulacoes.current || releituraEmCurso.current;
    setEnviando(true); onOcupado?.(true); setErro(null);
    try {
      // Autenticação recente primeiro, com a renovação de sessão anunciada pela página: a reautenticação troca a
      // sessão e, sem o anúncio, o adminFetch seguinte descartaria a página antes de confirmar. A senha não fica na tela.
      const auth = await reautenticarSessao(senha);
      setSenha('');
      if (!auth.ok) { setErro(auth.erro); return; }
      // A revisão foi superada durante a reautenticação: a decisão e o hash capturados não são enviados.
      // A releitura, quando houve, já explica o motivo na festa; o aviso só aparece quando outra simulação a superou.
      if (superada()) { if (releituras.current === releituraNoInicio) setErro('A revisão mudou enquanto a senha era conferida. Confira a revisão e confirme de novo.'); return; }
      if (revisao.tipo === 'financeiro') {
        const r = await conferirFinanceiro(adminFetch, importacaoId, financeiroDoFormulario(f), revisao.sim.resumoHash, revisao.chave);
        if (r.ok) { setFinanceiroConcluido(revisao.sim.resumo); setPasso('concluida'); return; }
        tratarFalha(r.codigo, r.mensagem, r.detalhes, superada());
        return;
      }
      const r = versaoRascunho !== undefined
        ? await confirmarRascunho(adminFetch, importacaoId, versaoRascunho, decisoesDoForm(f, o.sugestao), revisao.sim.resumoHash, revisao.sim.planoHash ?? "")
        : await confirmar(adminFetch, importacaoId, decisoesDoForm(f, o.sugestao), revisao.sim.resumoHash, revisao.chave);
      if (r.ok) { setResultado(r.dados); setPasso('concluida'); onIntegrado?.(r.dados); return; }
      tratarFalha(r.codigo, r.mensagem, r.detalhes, superada());
    } finally { setEnviando(false); onOcupado?.(false); }
  }

  /**
   * `superadaNoEnvio`: a revisão enviada foi superada enquanto o servidor respondia. O motivo e o resultado incerto
   * continuam visíveis, mas nada é simulado de novo com o formulário capturado nem a revisão vigente é tocada.
   */
  function tratarFalha(codigo: string | null, mensagem: string, detalhes: Record<string, unknown> | null, superadaNoEnvio = false) {
    setErro(mensagem);
    // Resultado incerto: a confirmação pode ter terminado. Sem nova simulação nem repetição; o operador confere a lista.
    if (codigo === 'RESULTADO_INCERTO') { setIncerto(true); return; }
    if (codigo === 'IMPORTACAO_JA_INTEGRADA' || codigo === 'FINANCEIRO_JA_CONFERIDO') { void carregar(); setRevisao({ tipo: 'nenhuma' }); }
    if (superadaNoEnvio) return;
    if (codigo === 'RESUMO_DESATUALIZADO' || codigo === 'CONFLITO_AGENDA' || codigo === 'INTEGRACAO_BLOQUEADA' || codigo === 'SALAO_INDISPONIVEL') void revisar(f, true);
    if (codigo === 'IDEMPOTENCIA_CONFLITANTE') void revisar(f, true);
    if (Array.isArray(detalhes?.bloqueios)) setErros(detalhes.bloqueios.filter((b): b is string => typeof b === 'string').map((mensagem) => ({ campo: '', mensagem })));
  }

  const corrigidos = camposCorrigidos(f, o.sugestao);
  const errosPorCampo = mapaErros(erros);
  /** Atributos (ID estável, aria-invalid, aria-describedby) e mensagem logo abaixo de cada controle (N1/N2). */
  const campo = (id: string) => propsCampo(id, errosPorCampo[id]);
  const mensagem = (id: string) => <MensagemCampo id={id} mensagem={errosPorCampo[id]} />;
  const abrirEtapa = (c: string) => setPasso(etapaDoCampo(c));
  const motivo = (c: CampoDoc) => corrigidos.includes(c) && <label className={ui.motivo}>
    <span>O documento diz {c === 'valorContratado' ? reais(o.sugestao.valorContratadoCentavos ?? 0) : c === 'data' ? dataBr(o.sugestao.evento.data ?? '') : String(o.sugestao.evento[c] ?? '')}. Por que o {ROTULO_CAMPO[c]} é outro? (correção de leitura)</span>
    <input {...campo(idMotivo(c))} value={f.motivos[c] ?? ''} maxLength={500} onChange={(e) => atualizar({ motivos: { ...f.motivos, [c]: e.target.value } })} />
    {mensagem(idMotivo(c))}
  </label>;
  const conf = conferenciaParcelas(f);
  const bloqueadoPelaSituacao = f.situacaoContrato === 'CANCELADO' || f.situacaoContrato === 'NAO_COMPROVADA';

  return <div className={ui.assistente}>
    {passo === 'festa' && <section className={styles.painel} aria-labelledby="int-festa">
      <h2 id="int-festa" className={styles.titulo}>Festa e agenda</h2>
      <p className={styles.texto}>Confirme os dados operacionais. Valores diferentes do documento ficam registrados como correção de leitura; o documento original não muda.</p>
      <fieldset className={ui.grupo}>
        <legend>Situação do contrato</legend>
        <div {...campo(ID_INTEGRACAO.situacaoContrato)} tabIndex={-1} className={ui.opcoes} role="radiogroup" aria-label="Situação do contrato" aria-required="true">
          {(Object.keys(SITUACAO_CONTRATO_ROTULO) as Array<keyof typeof SITUACAO_CONTRATO_ROTULO>).map((s) => <label key={s} className={ui.opcao} data-marcado={f.situacaoContrato === s}>
            <input type="radio" name="situacaoContrato" checked={f.situacaoContrato === s} onChange={() => atualizar({ situacaoContrato: s })} />{SITUACAO_CONTRATO_ROTULO[s]}</label>)}
        </div>
        {mensagem(ID_INTEGRACAO.situacaoContrato)}
        {bloqueadoPelaSituacao && <p className={styles.aviso}>Contrato cancelado ou não confirmado não vira festa e não ocupa agenda. Ele continua consultável como contrato importado, com o documento original.</p>}
      </fieldset>
      {!bloqueadoPelaSituacao && <>
        <CamposCadastroContratual value={f.cadastro} cpfProtegido={!!o.cliente?.cadastro?.cpf} pessoaJuridica={o.cliente?.pessoaJuridica ?? null} invalidos={cadastroInvalido} onChange={cadastro => atualizar({ cadastro })} />
        <label className={ui.campo}><span>Aniversariante</span><input {...campo(ID_INTEGRACAO.aniversariante)} required value={f.aniversariante} onChange={e => atualizar({ aniversariante: e.target.value, aniversarianteId: '' })} />{mensagem(ID_INTEGRACAO.aniversariante)}</label>
        <label className={ui.campo}><span>Forma contratada</span><select value={f.formaPagamento} onChange={e => atualizar({ formaPagamento: e.target.value as FormIntegracao["formaPagamento"] })}><option value="">Outra / conforme documento original</option><option value="PIX_AVISTA">Pix à vista</option><option value="PIX_PARCELADO">Pix parcelado</option><option value="CARTAO_CIELO">Cartão / Cielo</option></select><small>O valor contratado é mantido. Nenhum desconto atual será aplicado à importação.</small></label>
        <div className={ui.grade}>
          <label className={ui.campo}><span>Unidade</span>
            {releitura ? <div role={releitura.tipo === 'erro' ? 'alert' : 'status'} aria-busy={releitura.tipo === 'carregando'}>
              {releitura.tipo === 'carregando' ? <output>Atualizando as unidades da empresa…</output> : <>
                <p>Não foi possível carregar as unidades da empresa: {releitura.mensagem}</p>
                <button type="button" className={styles.fantasma} onClick={() => void recarregarParaRegime()}>Carregar as unidades de novo</button>
              </>}
            </div> : unidadesSelecionaveis.length ? <select {...campo(ID_INTEGRACAO.estabelecimentoId)} required value={f.estabelecimentoId} onChange={(e) => atualizar({ estabelecimentoId: e.target.value })}>
              <option value="">Escolha a unidade</option>
              {unidadesSelecionaveis.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
            </select> : <output>Unidade única desta empresa</output>}
            {mensagem(ID_INTEGRACAO.estabelecimentoId)}
          </label>
          {salaoPedido && !releitura && <label className={ui.campo}><span>Salão</span>
            <select {...campo(ID_INTEGRACAO.salaoId)} required aria-label="Salão da festa" value={f.salaoId} onChange={(e) => atualizar({ salaoId: e.target.value })}>
              <option value="">Escolha o salão</option>
              {escopoSaloes!.saloes.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
            </select>
            {mensagem(ID_INTEGRACAO.salaoId)}
            <small>{escopoSaloes!.saloes.length ? 'A agenda desta unidade é por salão. A disponibilidade do salão é conferida na revisão.' : 'Nenhum salão ativo nesta unidade. Cadastre o salão em Configurações › Salões.'}</small>
          </label>}
          <label className={ui.campo}><span>Pacote de referência no sistema</span>
            <select {...campo(ID_INTEGRACAO.pacoteReferenciaId)} required value={f.pacoteReferenciaId} onChange={(e) => atualizar({ pacoteReferenciaId: e.target.value })}>
              <option value="">Escolha o pacote</option>
              {o.pacotes.map((p) => <option key={p.id} value={p.id}>{p.nome}{p.ativo ? '' : ' (inativo)'}</option>)}
            </select>
            {mensagem(ID_INTEGRACAO.pacoteReferenciaId)}
            <small>Só referência operacional. Itens e valores continuam os do contrato{o.documento.pacote ? ` (“${o.documento.pacote}”)` : ''}.</small>
          </label>
          <label className={ui.campo}><span>Data da festa</span><input {...campo(ID_INTEGRACAO.data)} required type="date" value={f.data} onChange={(e) => atualizar({ data: e.target.value })} />{mensagem(ID_INTEGRACAO.data)}</label>
          <label className={ui.campo}><span>Início</span><input {...campo(ID_INTEGRACAO.horarioInicio)} required type="time" value={f.horarioInicio} onChange={(e) => atualizar({ horarioInicio: e.target.value })} />{mensagem(ID_INTEGRACAO.horarioInicio)}</label>
          <label className={ui.campo}><span>Término</span><input {...campo(ID_INTEGRACAO.horarioFim)} required type="time" value={f.horarioFim} onChange={(e) => atualizar({ horarioFim: e.target.value })} />{mensagem(ID_INTEGRACAO.horarioFim)}{!o.sugestao.evento.horarioFim && f.horarioFim && <small>Calculado pela duração do pacote no documento. Confira.</small>}</label>
          <label className={ui.campo}><span>Convidados</span><input {...campo(ID_INTEGRACAO.convidados)} required inputMode="numeric" value={f.convidados} onChange={(e) => atualizar({ convidados: e.target.value.replace(/\D/g, '').slice(0, 4) })} />{mensagem(ID_INTEGRACAO.convidados)}</label>
        </div>
        {motivo('data')}{motivo('horarioInicio')}{motivo('horarioFim')}{motivo('convidados')}
        {(o.documento.aniversariante || o.documento.tema) && <p className={styles.discreto}>Do documento: {[o.documento.aniversariante && `aniversariante ${o.documento.aniversariante}`, o.documento.tema && `tema “${o.documento.tema}”`].filter(Boolean).join(' · ')}.</p>}
      </>}
      <ResumoErros id="int-erros-festa" erros={erros} abrir={abrirEtapa} />
      <div className={styles.acoesFinais}><button type="button" className={styles.primario} disabled={bloqueadoPelaSituacao || !!releitura} onClick={avancarFesta}>{versaoRascunho !== undefined && (f.situacaoFinanceira === 'PAGO' || f.situacaoFinanceira === 'NAO_CONFERIDO') ? 'Revisar e concluir' : 'Continuar para pagamentos'}</button></div>
    </section>}

    {passo === 'pagamentos' && <section className={styles.painel} aria-labelledby="int-pag">
      <h2 id="int-pag" className={styles.titulo}>{modo === 'financeiro' ? 'Conferir pagamentos' : 'Pagamentos'}</h2>
      {!!o.sugestao.recebimentosDocumento?.recebimentos.length && <p className={styles.aviso}>O documento traz recebimentos explícitos. Quando eles somam o valor contratado, os pagamentos são preenchidos para sua conferência. Confira valores, datas e formas antes de concluir; os vencimentos usam a data recebida como complemento operacional.</p>}
      {o.sugestao.recebimentosDocumento?.pendencias.map(p => <p key={p} className={styles.aviso}>{p}</p>)}
      <p className={styles.texto}>Registre só o que foi efetivamente recebido, com a data real e a forma. O restante entra em Contas a receber.</p>
      <div className={ui.grade}>
        <label className={ui.campo}><span>Valor contratado</span>
          {modo === 'financeiro' ? <output>R$ {f.valorContratado}</output> : <input {...campo(ID_INTEGRACAO.valorContratado)} required inputMode="decimal" placeholder="0,00" value={f.valorContratado} onChange={(e) => atualizar({ valorContratado: e.target.value })} />}
          {mensagem(ID_INTEGRACAO.valorContratado)}
        </label>
      </div>
      {modo !== 'financeiro' && motivo('valorContratado')}
      {o.sugestao.condicaoDocumento && <p className={styles.aviso}>Condição no documento: “{o.sugestao.condicaoDocumento}”. Isso descreve o que foi combinado; não comprova que algo foi pago.</p>}
      <fieldset className={ui.grupo}>
        <legend>Situação dos pagamentos</legend>
        <div {...campo(ID_INTEGRACAO.situacaoFinanceira)} tabIndex={-1} className={ui.opcoes} role="radiogroup" aria-label="Situação dos pagamentos" aria-required="true">
          {(Object.keys(SITUACAO_FINANCEIRA_ROTULO) as Array<keyof typeof SITUACAO_FINANCEIRA_ROTULO>).filter((s) => modo !== 'financeiro' || s !== 'NAO_CONFERIDO').map((s) => <label key={s} className={ui.opcao} data-marcado={f.situacaoFinanceira === s}>
            <input type="radio" name="situacaoFinanceira" checked={f.situacaoFinanceira === s} onChange={() => atualizar({ situacaoFinanceira: s })} />{SITUACAO_FINANCEIRA_ROTULO[s]}</label>)}
        </div>
        {mensagem(ID_INTEGRACAO.situacaoFinanceira)}
      </fieldset>
      {f.situacaoFinanceira === 'NAO_CONFERIDO' && <p className={styles.aviso}>Nada entra em Contas a receber nem no Fluxo de caixa agora. O contrato fica com a pendência “Conferir pagamentos”, visível no contrato, para concluir depois.</p>}
      {f.situacaoFinanceira && f.situacaoFinanceira !== 'NAO_CONFERIDO' && <div className={ui.parcelas}>
        <table>
          <caption className={styles.oculto}>Parcelas do contrato</caption>
          <thead><tr><th scope="col">#</th><th scope="col">Valor</th><th scope="col">Vencimento</th><th scope="col">Recebida?</th><th scope="col">Recebida em</th><th scope="col">Forma</th><th scope="col">Exceção</th><th scope="col"><span className={styles.oculto}>Remover</span></th></tr></thead>
          <tbody>{f.parcelas.map((p, i) => <tr key={p.chave} data-recebida={p.recebida}>
            <td>{i + 1}</td>
            <td><input {...campo(idParcela(p.chave, 'valor'))} aria-label={`Valor da parcela ${i + 1}`} inputMode="decimal" placeholder="0,00" value={p.valor} onChange={(e) => atualizarParcela(p.chave, { valor: e.target.value })} />{mensagem(idParcela(p.chave, 'valor'))}</td>
            <td><input {...campo(idParcela(p.chave, 'vencimento'))} aria-label={`Vencimento da parcela ${i + 1}`} type="date" value={p.vencimento} onChange={(e) => atualizarParcela(p.chave, { vencimento: e.target.value })} />{mensagem(idParcela(p.chave, 'vencimento'))}</td>
            <td><input aria-label={`Parcela ${i + 1} foi recebida`} type="checkbox" checked={p.recebida} onChange={(e) => atualizarParcela(p.chave, { recebida: e.target.checked, ...(e.target.checked ? {} : { recebidaEm: '', forma: '' }) })} /></td>
            <td>{p.recebida && <><input {...campo(idParcela(p.chave, 'recebidaEm'))} aria-label={`Data em que a parcela ${i + 1} foi recebida`} type="date" max={o.hoje} value={p.recebidaEm} onChange={(e) => atualizarParcela(p.chave, { recebidaEm: e.target.value })} />{mensagem(idParcela(p.chave, 'recebidaEm'))}</>}</td>
            <td>{p.recebida && <><select {...campo(idParcela(p.chave, 'forma'))} aria-label={`Forma da parcela ${i + 1}`} value={p.forma} onChange={(e) => atualizarParcela(p.chave, { forma: e.target.value as ParcelaForm['forma'] })}>
              <option value="">Forma</option>{(Object.keys(FORMAS_ROTULO) as Array<keyof typeof FORMAS_ROTULO>).map((k) => <option key={k} value={k}>{FORMAS_ROTULO[k]}</option>)}
            </select>{mensagem(idParcela(p.chave, 'forma'))}</>}</td>
            <td>{f.data && p.vencimento > f.data && <label className={ui.excecao}><input type="checkbox" aria-label={`Parcela ${i + 1} vence depois da festa conforme o contrato original`} checked={p.aposFestaConfirmada} onChange={(e) => atualizarParcela(p.chave, { aposFestaConfirmada: e.target.checked })} />Vence depois da festa: consta do contrato original</label>}</td>
            <td><button type="button" className={styles.linkBotao} aria-label={`Remover parcela ${i + 1}`} onClick={() => atualizar({ parcelas: f.parcelas.filter((x) => x.chave !== p.chave) })}>Remover</button></td>
          </tr>)}</tbody>
        </table>
        <button {...campo(ID_INTEGRACAO.parcelas)} type="button" className={styles.fantasma} disabled={f.parcelas.length >= 60} onClick={() => atualizar({ parcelas: [...f.parcelas, novaParcela()] })}>Adicionar parcela</button>
        {mensagem(ID_INTEGRACAO.parcelas)}
        <p className={ui.conferencia} data-confere={conf.soma === conf.total}>
          Parcelas {reais(conf.soma)} · Contratado {reais(conf.total)} · Recebido {reais(conf.recebido)} · Saldo a receber {reais(conf.saldo)}
          {conf.soma !== conf.total && <strong> — a soma precisa ser igual ao contratado</strong>}
        </p>
      </div>}
      <ResumoErros id="int-erros-pagamentos" erros={erros} abrir={abrirEtapa} />
      <div className={styles.acoesFinais}>
        {modo !== 'financeiro' && <button type="button" className={styles.fantasma} onClick={() => setPasso('festa')}>Voltar</button>}
        <button type="button" className={styles.primario} disabled={!!releitura} onClick={() => void revisar()}>Revisar e confirmar</button>
      </div>
    </section>}

    {passo === 'revisao' && <section className={styles.painel} aria-labelledby="int-rev" aria-busy={revisao.tipo === 'calculando'}>
      <h2 id="int-rev" className={styles.titulo}>Revisão final</h2>
      {revisao.tipo === 'calculando' && <p className={styles.texto}>Conferindo agenda, valores e vínculos…</p>}
      {releitura?.tipo === 'carregando' && <p className={styles.texto} role="status">A empresa passou a usar várias unidades. Atualizando as unidades…</p>}
      {revisao.tipo === 'integracao' && <>
        <p className={styles.texto}>Isto é o que será registrado. Nada foi gravado ainda.</p>
        <dl className={ui.resumo}>
          <div><dt>Contrato</dt><dd>{revisao.sim.resumo.contrato.cliente} · {reais(revisao.sim.resumo.contrato.valorContratadoCentavos)}<small>{revisao.sim.resumo.contrato.pacoteDocumento ?? 'Pacote do documento não informado'}{revisao.sim.resumo.contrato.pacoteReferencia ? ` · referência: ${revisao.sim.resumo.contrato.pacoteReferencia}` : ''}</small><small>{revisao.sim.resumo.contrato.conferencia}</small></dd></div>
          <div><dt>Festa</dt><dd>{dataBr(revisao.sim.resumo.festa.data)}, {revisao.sim.resumo.festa.horarioInicio}–{revisao.sim.resumo.festa.horarioFim} · {revisao.sim.resumo.festa.convidados} convidados<small>{[revisao.sim.resumo.festa.aniversariante, revisao.sim.resumo.festa.tema].filter(Boolean).join(' · ')}</small>{revisao.sim.resumo.festa.aniversarianteCadastro && <small>{revisao.sim.resumo.festa.aniversarianteCadastro === 'NOVO' ? `Aniversariante será cadastrado no cliente ${revisao.sim.resumo.contrato.cliente}.` : revisao.sim.resumo.festa.aniversarianteCadastroNome ? `Aniversariante vinculado ao cadastro existente: ${revisao.sim.resumo.festa.aniversarianteCadastroNome}.` : 'Escolha abaixo o cadastro do aniversariante.'}</small>}</dd></div>
          <div><dt>Agenda</dt><dd data-ocupa={revisao.sim.resumo.agenda.ocupa}>{revisao.sim.resumo.agenda.descricao}{revisao.sim.resumo.contrato.unidade && <small>Unidade: {revisao.sim.resumo.contrato.unidade}</small>}</dd></div>
          {revisao.sim.resumo.agenda.salao && <div data-salao={revisao.sim.resumo.agenda.salao.id}><dt>Salão</dt><dd>{revisao.sim.resumo.agenda.salao.nome}</dd></div>}
        </dl>
        <details><summary>Cadastro que será salvo</summary><dl className={ui.resumo}>{Object.entries(revisao.sim.resumo.cadastro ?? f.cadastro).filter(([campo, valor]) => (campo !== 'telefone' || valor) && !(o.cliente?.pessoaJuridica && (campo === 'cpf' || campo === 'rg'))).map(([campo, valor]) => <div key={campo}><dt>{CAMPOS_CADASTRO[campo as keyof CadastroContratual]}</dt><dd>{valor || "Não informado"}</dd></div>)}</dl></details>
        <ResumoPagamentos financeiro={revisao.sim.resumo.financeiro} />
        {revisao.sim.resumo.campos.some((c) => c.origem !== 'DOCUMENTO') && <div className={ui.correcoes}>
          <h3>Diferenças em relação ao documento</h3>
          <ul>{revisao.sim.resumo.campos.filter((c) => c.origem !== 'DOCUMENTO').map((c) => <li key={c.campo}>
            <strong>{c.rotulo}:</strong> {c.efetivo} — {c.origem === 'CORRECAO_LEITURA' ? `correção de leitura (documento: ${c.documento}). ${c.motivo ?? ''}` : 'complemento (não consta no documento)'}
          </li>)}</ul>
        </div>}
        {revisao.sim.possiveisVinculos.length > 0 && <div className={styles.aviso}>
          <p>Possível duplicidade: {revisao.sim.possiveisVinculos.length === 1 ? 'há uma contratação parecida' : 'há contratações parecidas'} nesta empresa {revisao.sim.possiveisVinculos.some((v) => v.alcance === 'OUTRA_DATA') ? 'neste dia ou em outra data (a data pode ter sido lida ou corrigida de outro jeito)' : 'neste dia'}. Pode ser o mesmo contrato escaneado de novo. Confira antes de seguir; nada é unido nem descartado automaticamente.</p>
          <ul>{revisao.sim.possiveisVinculos.map((v) => <li key={v.fechamentoId}>{v.alcance === 'OUTRA_DATA' ? `${dataBr(v.data)}, ` : ''}{v.horario} · {v.status.toLowerCase()}{v.importado ? ' · contrato importado' : ''}{v.comPagamento ? ' · com pagamentos' : ''} — {v.sinais.map((s) => ROTULO_SINAL[s]).join(', ')}{v.contratoId && <> · <Link href={`/admin/contratos?contratoId=${v.contratoId}`} target="_blank">abrir</Link></>}</li>)}</ul>
          <label className={ui.declaracao}><input type="checkbox" aria-label="É outro contrato" checked={f.outroContratoConfirmado} onChange={(e) => setForm({ ...f, outroContratoConfirmado: e.target.checked })} />É outro contrato (não é o mesmo já registrado)</label>
          {f.outroContratoConfirmado && <label className={ui.motivo}><span>Por que é outro contrato? (fica registrado na auditoria)</span>
            <input aria-label="Motivo: é outro contrato" value={f.motivoOutroContrato} maxLength={500} onChange={(e) => setForm({ ...f, motivoOutroContrato: e.target.value })} /></label>}
          <button type="button" className={styles.fantasma} disabled={f.outroContratoConfirmado && f.motivoOutroContrato.trim().length < 5} onClick={() => void revisar(f)}>Registrar decisão</button>
        </div>}
        {revisao.sim.resumo.festa.aniversarianteOpcoes && <div className={styles.aviso}>
          <label className={ui.campo}><span>Qual cadastro é o aniversariante desta festa?</span>
            <select aria-label="Cadastro do aniversariante" value={f.aniversarianteId} onChange={(e) => { const novo = { ...f, aniversarianteId: e.target.value }; setForm(novo); void revisar(novo); }}>
              <option value="">Escolha</option>
              {revisao.sim.resumo.festa.aniversarianteOpcoes.map((a, i) => <option key={a.id} value={a.id}>{a.nome} (cadastro {i + 1})</option>)}
            </select>
          </label>
        </div>}
        {f.aniversarianteId && !revisao.sim.resumo.festa.aniversarianteCadastroId && <button type="button" className={styles.fantasma} onClick={() => { const novo = { ...f, aniversarianteId: '' }; setForm(novo); void revisar(novo); }}>Limpar a escolha do aniversariante</button>}
        <Erros erros={revisao.sim.bloqueios} />
        {revisao.sim.avisos.filter((a) => !/declare a conferência/i.test(a)).length > 0 && <ul className={styles.discreto}>{revisao.sim.avisos.filter((a) => !/declare a conferência/i.test(a)).map((a) => <li key={a}>{a}</li>)}</ul>}
        <label className={ui.declaracao}><input type="checkbox" checked={f.conferenciaDeclarada} onChange={(e) => { const novo = { ...f, conferenciaDeclarada: e.target.checked }; setForm(novo); void revisar(novo); }} />{o.declaracao}</label>
      </>}
      {revisao.tipo === 'financeiro' && <>
        <p className={styles.texto}>Isto é o que entra no financeiro do contrato. Nada foi gravado ainda.</p>
        <ResumoPagamentos financeiro={revisao.sim.resumo} />
        <Erros erros={revisao.sim.bloqueios} />
      </>}
      {revisao.tipo === 'nenhuma' && <ResumoErros id="int-erros-revisao" erros={erros} abrir={abrirEtapa} />}
      {incerto && <div className={styles.aviso} role="status">
        <p>A confirmação pode ter sido concluída. Abra a lista de Contratos e confira antes de tentar de novo.</p>
        <div className={styles.acoesFinais}>
          <Link className={styles.fantasma} href="/admin/contratos" target="_blank">Abrir a lista de Contratos</Link>
          <button type="button" className={styles.fantasma} onClick={() => { setIncerto(false); void revisar(f, true); }}>Já conferi: revisar de novo</button>
        </div>
      </div>}
      {(revisao.tipo === 'integracao' || revisao.tipo === 'financeiro') && <label className={ui.campo}><span>Confirme sua senha para registrar</span>
        <input type="password" aria-label="Senha para confirmar" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} /></label>}
      <div className={styles.acoesFinais}>
        <button type="button" className={styles.fantasma} disabled={enviando} onClick={() => setPasso('pagamentos')}>Voltar e corrigir</button>
        <button type="button" className={styles.primario} disabled={!!releitura || enviando || incerto || !senha || !((revisao.tipo === 'integracao' && revisao.sim.pronto && f.conferenciaDeclarada) || (revisao.tipo === 'financeiro' && revisao.sim.pronto))} onClick={() => void confirmarAgora()}>
          {enviando ? 'Integrando…' : modo === 'financeiro' ? 'Confirmar pagamentos' : 'Confirmar integração'}
        </button>
      </div>
    </section>}
    {/* Erro que não é de campo (recusa do servidor, senha): aviso fixo, visível de qualquer ponto da etapa. */}
    <AvisoGlobal mensagem={erro} onFechar={() => setErro(null)} />
  </div>;
}

/** Bloqueios devolvidos pelo servidor na revisão final: não apontam para um controle desta etapa. */
function Erros({ erros }: { erros: string[] }) {
  return <ResumoErros id="int-erros-bloqueios" erros={erros.map((mensagem) => ({ campo: '', mensagem }))} titulo="Antes de confirmar:" />;
}

const FORMA = (f: string | null) => (f && f in FORMAS_ROTULO ? FORMAS_ROTULO[f as keyof typeof FORMAS_ROTULO] : f ?? '');

function ResumoPagamentos({ financeiro }: { financeiro: ResumoFinanceiro }) {
  if (financeiro.situacao === 'NAO_CONFERIDO') return <div className={ui.pagamentos}><h3>Pagamentos</h3><p>{reais(financeiro.contratadoCentavos)} contratados. Pagamentos não conferidos: nenhum recebimento nem conta a receber será criado agora. Fica a pendência “Conferir pagamentos”.</p></div>;
  return <div className={ui.pagamentos}>
    <h3>Pagamentos</h3>
    <p className={ui.totais}><span>Contratado <strong>{reais(financeiro.contratadoCentavos)}</strong></span><span>Recebido <strong>{reais(financeiro.recebidoCentavos)}</strong></span><span>Saldo <strong>{reais(financeiro.saldoCentavos)}</strong></span></p>
    {financeiro.recebimentos.length > 0 && <><h4>Recebimentos que entram no caixa (nas datas reais)</h4><ul>{financeiro.recebimentos.map((r) => <li key={r.numero}>Parcela {r.numero}: {reais(r.valorCentavos)} em {dataBr(r.data)} · {FORMA(r.forma)}</li>)}</ul></>}
    {financeiro.aReceber.length > 0 && <><h4>Parcelas a receber (Contas a receber)</h4><ul>{financeiro.aReceber.map((p) => <li key={p.numero} data-vencida={p.situacao === 'VENCIDA'}>Parcela {p.numero}: {reais(p.valorCentavos)}, vence {dataBr(p.vencimento)}{p.situacao === 'VENCIDA' ? ' · vencida' : ''}</li>)}</ul></>}
  </div>;
}

function Concluida({ resultado }: { resultado: ResultadoIntegracao }) {
  const contrato = `/admin/contratos?contratoId=${resultado.contratoId}`;
  const festa = resultado.festaId ? `/admin/festas/${resultado.festaId}` : '/admin/festas';
  if (resultado.reutilizado) return <section className={styles.painel} role="status">
    <span className={styles.seloPronto}>Integrado</span>
    <h2 className={styles.titulo}>Esta integração já tinha sido concluída</h2>
    <p className={styles.texto}>A confirmação repetida não criou nada novo. Abra o contrato para conferir festa, agenda e pagamentos.</p>
    <div className={styles.acoesFinais}><Link className={styles.primario} href={contrato}>Abrir contrato</Link></div>
  </section>;
  return <section className={styles.painel} role="status">
    <span className={styles.seloPronto}>Integrado</span>
    <h2 className={styles.titulo}>Contrato integrado ao sistema</h2>
    <ul className={ui.feito}>
      <li>Contrato registrado no sistema, com a conferência do contrato em papel e o documento original preservado.</li>
      <li>{resultado.agendaOcupada === false ? 'Festa registrada no Histórico (evento passado, sem ocupar agenda).' : 'Festa criada e agenda ocupada na data e horário confirmados.'}</li>
      <li>{resultado.financeiro?.pendente ? 'Pagamentos não conferidos: pendência “Conferir pagamentos” no contrato.' : `Financeiro atualizado: ${reais(resultado.financeiro?.recebidoCentavos ?? 0)} recebidos e ${reais(resultado.financeiro?.saldoCentavos ?? 0)} a receber.`}</li>
    </ul>
    <div className={styles.acoesFinais}>
      <Link className={styles.primario} href={contrato}>Abrir contrato</Link>
      <Link className={styles.fantasma} href={festa}>Abrir festa</Link>
      {!resultado.financeiro?.pendente && <Link className={styles.fantasma} href="/admin/financeiro/contas-receber">Contas a receber</Link>}
    </div>
  </section>;
}
