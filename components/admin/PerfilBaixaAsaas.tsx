'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { adminFetch, reautenticarSessao } from '@/lib/http/admin-fetch';
import { AdminIcon } from './AdminIcon';
import styles from './perfil-empresa.module.css';

type Conexao = { provedor: string; ambiente: string; conectadaEm: string; conectadaPor: string | null; pixAConfirmar: number | null };
type Estado = { instalado: false; podeGerir: boolean } | { instalado: true; podeGerir: boolean; conexao: Conexao | null };
type Etapa = 'editar' | 'confirmar';

const ROTA = '/api/admin/configuracoes/pix/provedor';

async function buscar(): Promise<{ estado: Estado } | { erro: string }> {
  try {
    const resposta = await adminFetch(ROTA);
    const corpo = await resposta.json();
    return corpo.ok ? { estado: corpo.data as Estado } : { erro: corpo.erro ?? 'Não foi possível carregar a conexão com o Asaas.' };
  } catch {
    return { erro: 'Não foi possível carregar a conexão com o Asaas. Verifique a conexão.' };
  }
}

const dataCurta = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const rotuloAmbiente = (a: string) => (a === 'PRODUCAO' ? 'produção' : a === 'SANDBOX' ? 'teste (sandbox)' : 'teste local');

/**
 * C2: "Baixa automática pelo Asaas" no Perfil da empresa (mockup aprovado em 21/12/2026). Estados: A (não conectado: três
 * passos e o campo da chave de API), B (senha, o mesmo passo da chave Pix) e C (conectado). A chave de API só vive no
 * campo até o envio: some do estado no fim de cada tentativa e nunca volta do servidor. Só a Gestão vê os botões.
 * Na C2 o aviso de pagamento não é cadastrado no Asaas; a tela diz que a conferência é automática a cada 2 minutos.
 */
export function PerfilBaixaAsaas() {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [etapa, setEtapa] = useState<Etapa>('editar');
  const [acao, setAcao] = useState<'conectar' | 'desconectar'>('conectar');
  const [credencial, setCredencial] = useState('');
  const [senha, setSenha] = useState('');

  const aplicar = useCallback((r: { estado: Estado } | { erro: string }) => {
    if ('erro' in r) { setErro(r.erro); return; }
    setEstado(r.estado);
  }, []);

  useEffect(() => {
    let ativo = true;
    void buscar().then((r) => { if (ativo) aplicar(r); });
    return () => { ativo = false; };
  }, [aplicar]);

  function pedirSenha(proxima: 'conectar' | 'desconectar') {
    setErro(''); setSucesso(''); setSenha(''); setAcao(proxima); setEtapa('confirmar');
  }

  function voltar() {
    setEtapa('editar'); setSenha('');
  }

  async function confirmar() {
    setOcupado(true); setErro(''); setSucesso('');
    try {
      const auth = await reautenticarSessao(senha);
      if (!auth.ok) { setErro(auth.senhaIncorreta ? 'Senha incorreta. Nada foi alterado.' : auth.erro); setEtapa('editar'); return; }
      const corpo = acao === 'conectar' ? { acao: 'conectar', credencial: credencial.trim() } : { acao: 'desconectar' };
      const resposta = await adminFetch(ROTA, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
      const json = await resposta.json();
      if (!json.ok) { setErro(json.erro ?? 'Não foi possível concluir. Nada foi alterado.'); setEtapa('editar'); return; }
      setSucesso(acao === 'conectar'
        ? 'Conta do Asaas conectada. Os próximos Pix das parcelas já saem pela sua conta.'
        : 'Conta do Asaas desconectada. As famílias voltam a ver o Pix da chave cadastrada acima.');
      setEtapa('editar');
      aplicar(await buscar());
    } catch {
      setErro('Não foi possível confirmar a operação. Atualize a página e confira antes de repetir.');
    } finally {
      // A chave de API nunca fica guardada na tela depois da tentativa (deu certo ou não).
      setCredencial('');
      setSenha('');
      setOcupado(false);
    }
  }

  const conexao = estado?.instalado ? estado.conexao : null;
  const podeGerir = Boolean(estado?.instalado && estado.podeGerir);

  return <section className={styles.card} id="baixa-asaas" aria-labelledby="baixa-asaas-titulo">
    <h2 className={styles.titulo} id="baixa-asaas-titulo">
      <AdminIcon name="contact" size={12} />Baixa automática pelo Asaas
      {estado?.instalado && <span className={styles.asaasSelo} data-conectado={conexao ? 'true' : 'false'}>{conexao ? '● Conectado' : 'Não conectado'}</span>}
    </h2>
    {!estado && !erro && <p className={styles.pixResumo} role="status">Carregando.</p>}
    {estado && !estado.instalado && <p className={styles.pixResumo}>A baixa automática pelo Asaas ainda não está disponível neste ambiente.</p>}

    {estado?.instalado && !conexao && etapa === 'editar' && <>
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
      {podeGerir && <>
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
      <p className={styles.pixResumo}>O iA.Fest está acompanhando os Pix das parcelas na sua conta do Asaas.</p>
      <dl className={styles.asaasDados}>
        <div><dt>Conta Asaas</dt><dd>{rotuloAmbiente(conexao.ambiente)}</dd></div>
        <div><dt>Conectada em</dt><dd>{dataCurta(conexao.conectadaEm)}{conexao.conectadaPor ? <> por {conexao.conectadaPor}</> : null}</dd></div>
        <div><dt>Conferência automática</dt><dd>a cada 2 minutos</dd></div>
        {conexao.pixAConfirmar != null && <div><dt>Pix aguardando confirmação</dt><dd>{conexao.pixAConfirmar} · <Link href="/admin/financeiro/contas-receber">ver no Financeiro</Link></dd></div>}
      </dl>
      {podeGerir && <>
        <div className={styles.pixAcoes}>
          <button type="button" className={styles.secundario} disabled={ocupado} onClick={() => pedirSenha('desconectar')}>Desconectar conta</button>
        </div>
        <p className={styles.pixResumo}>
          Ao desconectar, o iA.Fest para de emitir cobranças novas. As cobranças já emitidas continuam existindo no Asaas: nada é
          cancelado lá automaticamente. As famílias voltam a ver o Pix da chave cadastrada acima.
        </p>
      </>}
    </>}

    {estado?.instalado && podeGerir && etapa === 'confirmar' && <>
      <p className={styles.pixResumo}>
        {acao === 'conectar'
          ? <>Confirme sua senha para <strong>conectar</strong> a conta do Asaas.</>
          : <>Confirme sua senha para <strong>desconectar</strong> a conta do Asaas.</>}
      </p>
      <div className={styles.grade}>
        <label className={styles.campo}><span className={styles.rotulo}>Sua senha</span>
          <input aria-label="Sua senha" type="password" name="senha-confirmacao-asaas" autoComplete="current-password" value={senha} disabled={ocupado}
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
