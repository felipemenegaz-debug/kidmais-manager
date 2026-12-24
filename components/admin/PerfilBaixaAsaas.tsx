'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { adminFetch, reautenticarSessao } from '@/lib/http/admin-fetch';
import { AdminIcon } from './AdminIcon';
import styles from './perfil-empresa.module.css';

type Conexao = { versao: number; comErro: boolean; provedor: string; ambiente: string; conectadaEm: string; conectadaPor: string | null; pixAConfirmar: number | null; cobrancasAbertas: number | null; cobrancasAntigas: number | null };
type Estado = { instalado: false; podeGerir: boolean } | { instalado: true; podeGerir: boolean; podeConectar: boolean; emissaoLigada: boolean; conexao: Conexao | null };
type Etapa = 'editar' | 'confirmar';

const ROTA = '/api/admin/configuracoes/pix/provedor';
const EMISSAO_DESLIGADA = 'A cobrança pelo Asaas ainda não está ligada neste ambiente: por enquanto, as famílias continuam vendo o Pix da chave cadastrada no Perfil da empresa.';
const AO_DESCONECTAR = 'Ao desconectar, o iA.Fest para de emitir cobranças novas. As cobranças já emitidas continuam existindo no Asaas: nada é cancelado lá automaticamente. As famílias voltam a ver o Pix da chave cadastrada no Perfil da empresa.';

/**
 * Cobranças que a família ainda pode pagar no Asaas depois de desconectar (nada é cancelado lá). `antigas`: já encerradas aqui
 * antes; o buffet pode tê-las cancelado no Asaas, por isso "podem". Vazio = nada a avisar.
 */
function avisoPagaveis(abertas: number, antigas: number, depois: boolean) {
  const partes: string[] = [];
  if (abertas === 1) partes.push(`1 cobrança ${depois ? 'ficou' : 'está'} em aberto e ainda pode ser paga no Asaas.`);
  if (abertas > 1) partes.push(`${abertas} cobranças ${depois ? 'ficaram' : 'estão'} em aberto e ainda podem ser pagas no Asaas.`);
  if (antigas === 1) partes.push('1 cobrança antiga, já encerrada aqui, ainda pode estar aberta no Asaas.');
  if (antigas > 1) partes.push(`${antigas} cobranças antigas, já encerradas aqui, ainda podem estar abertas no Asaas.`);
  if (!partes.length) return '';
  return `${partes.join(' ')} Com a conta desconectada, o iA.Fest não vê esses pagamentos; ao reconectar a mesma conta, ele volta a consultar as cobranças que ainda acompanha (100 dias desde a última novidade de cada uma) e avisa. As mais antigas, confira no Asaas. Para que ninguém pague, cancele no Asaas.`;
}

async function buscar(): Promise<{ estado: Estado } | { erro: string; falha?: boolean }> {
  try {
    const resposta = await adminFetch(ROTA);
    const corpo = await resposta.json();
    return corpo.ok ? { estado: corpo.data as Estado } : { erro: corpo.erro ?? 'Não foi possível carregar a conexão com o Asaas.', falha: resposta.status >= 500 };
  } catch {
    return { erro: 'Não foi possível carregar a conexão com o Asaas. Verifique a conexão.', falha: true };
  }
}

const dataCurta = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const rotuloAmbiente = (a: string) => (a === 'PRODUCAO' ? 'produção' : a === 'SANDBOX' ? 'teste (sandbox)' : 'teste local');

/**
 * C2: "Baixa automática pelo Asaas" no Perfil da empresa (mockup aprovado em 21/12/2026). Estados: A (não conectado: três
 * passos e o campo da chave de API), B (senha, o mesmo passo da chave Pix) e C (conectado). A chave de API só vive no
 * campo até o envio: some do estado depois de enviada e nunca volta do servidor. Só a Gestão vê os botões.
 * `soDesconectar`: na tela Assinatura, porque com o acesso suspenso o Perfil fica fechado.
 * Na C2 o aviso de pagamento não é cadastrado no Asaas; a tela diz que a conferência é automática a cada 2 minutos.
 */
export function PerfilBaixaAsaas({ soDesconectar = false }: { soDesconectar?: boolean }) {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [etapa, setEtapa] = useState<Etapa>('editar');
  const [acao, setAcao] = useState<'conectar' | 'desconectar'>('conectar');
  const [credencial, setCredencial] = useState('');
  const [senha, setSenha] = useState('');
  // A conta que estava na tela quando a pessoa pediu para desconectar (o servidor recusa se já for outra).
  const [versao, setVersao] = useState<number | null>(null);

  const conexao = estado?.instalado ? estado.conexao : null;
  const pagaveis = avisoPagaveis(conexao?.cobrancasAbertas ?? 0, conexao?.cobrancasAntigas ?? 0, false);

  // A leitura falhou (rede ou servidor), diferente de uma recusa ou de "sem conta": na Assinatura, a tela oferece tentar de novo.
  const [falhaLeitura, setFalhaLeitura] = useState(false);
  const aplicar = useCallback((r: { estado: Estado } | { erro: string; falha?: boolean }) => {
    setFalhaLeitura('erro' in r && Boolean(r.falha));
    if ('erro' in r) { setErro(r.erro); return; }
    setEstado(r.estado);
  }, []);

  useEffect(() => {
    let ativo = true;
    void buscar().then((r) => { if (ativo) aplicar(r); });
    return () => { ativo = false; };
  }, [aplicar]);

  function pedirSenha(proxima: 'conectar' | 'desconectar') {
    setErro(''); setSucesso(''); setSenha(''); setAcao(proxima); setVersao(conexao?.versao ?? null); setEtapa('confirmar');
  }

  function voltar() {
    setEtapa('editar'); setSenha('');
  }

  async function confirmar() {
    setOcupado(true); setErro(''); setSucesso('');
    let enviou = false;
    try {
      const auth = await reautenticarSessao(senha);
      if (!auth.ok) { setErro(auth.senhaIncorreta ? 'Senha incorreta. Nada foi alterado.' : auth.erro); return; }
      const corpo = acao === 'conectar' ? { acao: 'conectar', credencial: credencial.trim() } : { acao: 'desconectar', versao };
      enviou = true;
      const resposta = await adminFetch(ROTA, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
      const json = await resposta.json();
      if (!json.ok) {
        setErro(json.erro ?? 'Não foi possível concluir. Nada foi alterado.'); setEtapa('editar');
        // A conta mudou por baixo (outra pessoa conectou ou desconectou): mostra a situação de agora.
        if (resposta.status === 409 || resposta.status === 404) { const agora = await buscar(); if ('estado' in agora) setEstado(agora.estado); }
        return;
      }
      setSucesso(acao === 'conectar'
        ? estado?.instalado && estado.emissaoLigada
          ? 'Conta do Asaas conectada. Os próximos Pix das parcelas já saem pela sua conta.'
          : `Conta do Asaas conectada. ${EMISSAO_DESLIGADA}`
        : `Conta do Asaas desconectada. As famílias voltam a ver o Pix da chave cadastrada no Perfil da empresa. ${avisoPagaveis(json.data?.cobrancasAposentadas ?? 0, json.data?.cobrancasAntigas ?? 0, true)}`.trim());
      setEtapa('editar');
      const novo = await buscar();
      if ('estado' in novo) setEstado(novo.estado);
      // Mudou no servidor, mas a tela não conseguiu reler: não mostra a situação antiga.
      else { setEstado(null); setErro('Atualize a página para ver a situação da conta.'); }
    } catch {
      setEtapa('editar');
      setErro('Não foi possível confirmar a operação. Atualize a página e confira antes de repetir.');
    } finally {
      // Enviada, a chave some da tela; senha errada não envia nada.
      if (enviou) setCredencial('');
      setSenha('');
      setOcupado(false);
    }
  }

  const podeGerir = Boolean(estado?.instalado && estado.podeGerir);
  const podeConectar = Boolean(estado?.instalado && estado.podeConectar);
  // Fora do Perfil: só para a Gestão sem acesso COMPLETO e com conta conectada (ou o resultado de ter desconectado).
  if (soDesconectar && !sucesso && !(erro && (estado || falhaLeitura)) && !(podeGerir && !podeConectar && conexao)) return null;

  // Sem a 166 no ambiente o recurso não existe para o buffet: nenhum cartão (como o prazo de quitação sem a 176).
  if (estado && !estado.instalado) return null;

  return <section className={soDesconectar ? `${styles.card} ${styles.asaasAvulso}` : styles.card} id="baixa-asaas" aria-labelledby="baixa-asaas-titulo">
    <h2 className={styles.titulo} id="baixa-asaas-titulo">
      <AdminIcon name="contact" size={12} />Baixa automática pelo Asaas
      {estado?.instalado && <span className={styles.asaasSelo} data-conectado={conexao?.comErro ? 'erro' : conexao ? 'true' : 'false'}>{!conexao ? 'Não conectado' : conexao.comErro ? 'Com erro' : '● Conectado'}</span>}
    </h2>
    {!estado && erro && !sucesso && <div className={styles.pixAcoes}>
      <button type="button" className={styles.secundario} onClick={() => { setErro(''); void buscar().then(aplicar); }}>Tentar novamente</button>
    </div>}
    {!estado && !erro && <p className={styles.pixResumo} role="status">Carregando.</p>}

    {estado?.instalado && !conexao && !soDesconectar && etapa === 'editar' && <>
      <p className={styles.pixResumo}>
        Com a sua conta do Asaas conectada, o iA.Fest reconhece sozinho o Pix de cada parcela e deixa o recebimento pronto para você
        confirmar com um clique. O dinheiro cai direto na sua conta do Asaas.
      </p>
      <ol className={styles.asaasPassos}>
        <li><strong>Abra sua conta no Asaas</strong><span>Se ainda não tem, a abertura é gratuita e feita no site do Asaas.</span></li>
        <li><strong>Cadastre uma chave Pix na conta do Asaas</strong><span>É nela que as famílias vão pagar. Sem chave Pix ativa, a conexão não é aceita.</span></li>
        <li><strong>Gere a chave de API e cole abaixo</strong><span>No Asaas: Minha conta → Integrações → Gerar chave de API.</span></li>
      </ol>
      {!podeGerir && <p className={styles.pixResumo}>Somente a Gestão desta empresa conecta a conta do Asaas.</p>}
      {podeGerir && !podeConectar && <p className={styles.pixResumo}>A situação da assinatura não permite conectar a conta agora.</p>}
      {podeConectar && <>
        <div className={styles.grade}>
          <label className={styles.campo}><span className={styles.rotulo}>Chave de API do Asaas</span>
            <input aria-label="Chave de API do Asaas" type="password" name="asaas-chave-api" placeholder="Cole aqui a chave que começa com $aact_"
              value={credencial} disabled={ocupado} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
              data-lpignore="true" data-1p-ignore="true" data-form-type="other" onChange={(e) => setCredencial(e.target.value)} />
            <small>A chave fica guardada cifrada e nunca é mostrada de novo. A tarifa do Pix é cobrada pelo Asaas na sua conta.</small>
          </label>
        </div>
        <div className={styles.pixAcoes}>
          <button type="button" className={styles.primario} disabled={credencial.trim().length < 10 || ocupado} onClick={() => pedirSenha('conectar')}>Conectar conta</button>
        </div>
      </>}
    </>}

    {estado?.instalado && conexao && etapa === 'editar' && <>
      <p className={styles.pixResumo}>{conexao.comErro
        ? 'A conexão com o Asaas está com erro e não emite cobranças. Desconecte e conecte de novo com uma chave de API válida.'
        : estado.emissaoLigada ? 'O iA.Fest está acompanhando os Pix das parcelas na sua conta do Asaas.' : EMISSAO_DESLIGADA}</p>
      <dl className={styles.asaasDados}>
        <div><dt>Conta Asaas</dt><dd>{rotuloAmbiente(conexao.ambiente)}</dd></div>
        <div><dt>Conectada em</dt><dd>{dataCurta(conexao.conectadaEm)}{conexao.conectadaPor ? <> por {conexao.conectadaPor}</> : null}</dd></div>
        {!conexao.comErro && <div><dt>Conferência automática</dt><dd>a cada 2 minutos</dd></div>}
        {conexao.pixAConfirmar != null && <div><dt>Pix aguardando confirmação</dt><dd>{conexao.pixAConfirmar} · <Link href="/admin/financeiro/contas-receber">ver no Financeiro</Link></dd></div>}
      </dl>
      {podeGerir && <>
        <div className={styles.pixAcoes}>
          <button type="button" className={styles.asaasPerigo} disabled={ocupado} onClick={() => pedirSenha('desconectar')}>Desconectar conta</button>
        </div>
        <p className={styles.pixResumo}>{AO_DESCONECTAR}</p>
      </>}
    </>}

    {estado?.instalado && podeGerir && etapa === 'confirmar' && <>
      <p className={styles.pixResumo}>
        {acao === 'conectar'
          ? <>Confirme sua senha para <strong>conectar</strong> a conta do Asaas.</>
          : <>Confirme sua senha para <strong>desconectar</strong> a conta do Asaas. {AO_DESCONECTAR}</>}
      </p>
      {acao === 'desconectar' && pagaveis && <p className={styles.pixResumo}><strong>{pagaveis}</strong></p>}
      <div className={styles.grade}>
        <label className={styles.campo}><span className={styles.rotulo}>Sua senha</span>
          <input aria-label="Sua senha" type="password" name="senha-confirmacao-asaas" autoFocus autoComplete="current-password" value={senha} disabled={ocupado}
            onChange={(e) => setSenha(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (senha) void confirmar(); } }} />
        </label>
      </div>
      <div className={styles.pixAcoes}>
        <button type="button" className={styles.primario} disabled={!senha || ocupado} onClick={() => void confirmar()}>{ocupado ? 'Confirmando…' : 'Confirmar'}</button>
        <button type="button" className={styles.secundario} disabled={ocupado} onClick={voltar}>Voltar</button>
      </div>
    </>}
    {erro && <p className={styles.erro} role="alert">{erro}</p>}
    {sucesso && <p className={styles.sucesso} role="status">{sucesso}</p>}
  </section>;
}
