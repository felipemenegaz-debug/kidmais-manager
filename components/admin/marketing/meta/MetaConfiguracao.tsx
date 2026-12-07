'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { AdminPrimaryButton } from '@/components/admin/AdminPrimaryButton';
import WhatsappConfiguracao from '@/components/admin/WhatsappConfiguracao';
import { adminFetch, reautenticarSessao } from '@/lib/http/admin-fetch';
import type { ConfiguracaoMeta } from '@/lib/marketing/meta/configuracao';
import { erroDosCamposMeta } from '@/lib/marketing/meta/campos';
import type { PainelMeta } from '@/lib/marketing/meta/fila';
import styles from '@/components/admin/workspace.module.css';

const url = '/api/admin/configuracoes/meta';
type Dados = ConfiguracaoMeta & { empresaId: string; painel: PainelMeta | null; conjuntoDeDados?: { nome: string }; aviso?: string };

const NOMES: Record<string, string> = { Lead: 'Pré-reserva enviada', SinalConfirmado: 'Sinal confirmado', Purchase: 'Contrato fechado' };
const ERROS: Record<string, string> = {
  DESLIGADO: 'A integração estava desligada.', SEM_IDENTIFICADOR: 'O pedido não tinha um identificador de cliente válido.',
  ATIVACAO_ENCERRADA: 'O evento pertencia a uma ativação anterior.',
  TOKEN_INTEGRIDADE: 'O token guardado não abriu. Cole o token de novo.', CHAVE_INDISPONIVEL: 'A guarda segura do token não está configurada.',
  PIXEL_INVALIDO: 'O ID do conjunto de dados está errado.', REDE: 'Sem conexão com a Meta.', TEMPO: 'A Meta demorou demais.',
};

function textoDoErro(codigo: string) {
  if (ERROS[codigo]) return ERROS[codigo];
  if (/META_190/.test(codigo)) return 'A Meta recusou o token (vencido ou sem permissão). Gere outro no Gerenciador de Negócios.';
  if (/META_100/.test(codigo)) return 'A Meta recusou um campo do evento.';
  return `A Meta respondeu com erro (${codigo}).`;
}

function quando(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

async function buscar(): Promise<Dados> {
  const resposta = await adminFetch(url, { cache: 'no-store' });
  const json = await resposta.json();
  if (!resposta.ok) throw new Error(json.erro ?? 'Não foi possível carregar a integração com a Meta.');
  return json.data;
}

/**
 * Configurações → Meta (147). Desde 04/12/2026 a página também traz o WhatsApp Business da empresa, no topo (pedido de
 * Felipe: um botão só no menu). Conversões, uma seção por empresa: ID do conjunto de dados (pixel), token da Conversions API colado uma
 * vez (nunca volta para a tela), código de teste e a chave, desligada por padrão. Embaixo, o painel de status.
 */
export function MetaConfiguracao() {
  const [dados, setDados] = useState<Dados | null>(null);
  const [pixelId, setPixelId] = useState('');
  const [token, setToken] = useState('');
  const [apagarToken, setApagarToken] = useState(false);
  const [codigoTeste, setCodigoTeste] = useState('');
  const [ligado, setLigado] = useState(false);
  const [senha, setSenha] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [mensagem, setMensagem] = useState('');
  const [confirmarTroca, setConfirmarTroca] = useState(false);

  // O nome conferido e o aviso valem só para a gravação que os produziu.
  function limparResultado() {
    setDados((d) => d && (d.conjuntoDeDados || d.aviso) ? { ...d, conjuntoDeDados: undefined, aviso: undefined } : d);
  }

  function aplicar(d: Dados) {
    setDados(d);
    setPixelId(d.pixelId ?? '');
    setCodigoTeste(d.codigoTeste ?? '');
    setLigado(d.ligado);
    setToken('');
    setApagarToken(false);
  }

  useEffect(() => {
    let ativo = true;
    void buscar().then((d) => { if (ativo) aplicar(d); }).catch((e: Error) => { if (ativo) setErro(e.message); });
    return () => { ativo = false; };
  }, []);

  async function salvar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!dados || salvando) return;
    const formulario = evento.currentTarget;
    setErro(''); setMensagem(''); limparResultado();
    // Confere antes de pedir a senha: o navegador pode ter preenchido um campo sozinho (já pôs o e-mail no código de teste).
    // O formulário é noValidate para este erro aparecer no primeiro clique; a tentativa recusada limpa senha e token
    // como qualquer outra. Com os campos certos, a validação nativa (senha obrigatória) volta a valer.
    const errado = erroDosCamposMeta(pixelId, codigoTeste);
    if (errado) { setErro(errado); setSenha(''); setToken(''); setConfirmarTroca(false); return; }
    const troca = dados.ligado && ligado && ((pixelId.trim() || null) !== dados.pixelId || Boolean(token.trim()));
    if (troca && !confirmarTroca) { setConfirmarTroca(true); return; }
    if (!formulario.reportValidity()) return;
    setConfirmarTroca(false);
    setSalvando(true);
    try {
      const corpo: Record<string, unknown> = {
        empresaId: dados.empresaId,
        pixelId: pixelId.trim() || null, codigoTeste: codigoTeste.trim() || null, ligado, versao: dados.versao,
      };
      if (apagarToken) corpo.token = null; else if (token.trim()) corpo.token = token.trim();
      const auth = await reautenticarSessao(senha);
      if (!auth.ok) throw new Error(auth.erro);
      const resposta = await adminFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
      const json = await resposta.json();
      if (!resposta.ok) {
        if (resposta.status === 409) { try { aplicar(await buscar()); } catch { /* mantém a tela */ } }
        throw new Error(json.erro ?? 'Não foi possível salvar.');
      }
      aplicar(json.data);
      if (!json.data.ligado) setMensagem('Configuração salva. A integração está desligada.');
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setSenha(''); setToken(''); setSalvando(false);
    }
  }

  const painel = dados?.painel ?? null;
  return <main className={styles.page} data-admin-workspace data-meta-configuracao>
    <header className={styles.header}><h1>Meta</h1></header>
    <div className={styles.content}>
      <section className={styles.card} aria-labelledby="meta-whatsapp" data-meta-whatsapp>
        <h2 id="meta-whatsapp">WhatsApp Business</h2>
        <WhatsappConfiguracao embutida />
      </section>

      <h2 id="meta-conversoes">Conversões dos anúncios</h2>
      <section className={styles.card} aria-labelledby="meta-titulo">
        <h3 id="meta-titulo">Conexão com a Meta</h3>
        <p className={styles.muted}>A Conversions API pode enviar à Meta a pré-reserva com consentimento, o sinal confirmado e o contrato fechado. Os dados de contato são enviados com hash.</p>
        {erro && <p role="alert">{erro}</p>}
        {mensagem && <p role="status">{mensagem}</p>}
        {dados?.conjuntoDeDados && <p role="status">Conectado ao conjunto de dados <strong>{dados.conjuntoDeDados.nome}</strong></p>}
        {dados?.aviso && <p role="status">{dados.aviso}</p>}
        {!dados && !erro && <p role="status">Carregando…</p>}
        {dados && !dados.instalada && <p role="alert">A integração com a Meta ainda não está disponível neste ambiente.</p>}
        {dados?.instalada && <>
          {dados.modo === 'SIMULADO' && <p className={styles.muted} data-meta-simulado>Os envios da Conversions API são simulados.</p>}
          {!dados.guardaSegura && <p role="alert">A guarda segura do token não está configurada neste ambiente; não é possível salvar o token.</p>}
          <form onSubmit={salvar} noValidate onChange={(e) => {
            // Senha e isca de usuário não mudam a configuração: não desfazem a confirmação da troca.
            if ((e.target as HTMLElement).hasAttribute('data-meta-fora-da-config')) return;
            setConfirmarTroca(false); limparResultado();
          }}>
            <label>ID do conjunto de dados (pixel)
              <input name="meta-pixel-id" inputMode="numeric" autoComplete="off" value={pixelId} maxLength={20} disabled={salvando} placeholder="ex.: 123456789012345"
                onChange={(e) => setPixelId(e.target.value.replace(/\D/g, ''))} />
            </label>
            <label>Token da Conversions API
              <input type="password" autoComplete="off" value={token} disabled={salvando || apagarToken || !dados.guardaSegura}
                placeholder={dados.tokenSalvoEm ? `Token guardado em ${quando(dados.tokenSalvoEm)}. Cole outro para trocar.` : 'Cole o token gerado no Gerenciador de Eventos'}
                onChange={(e) => setToken(e.target.value)} />
            </label>
            {dados.tokenSalvoEm && <label><input type="checkbox" checked={apagarToken} disabled={salvando || dados.ligado}
              onChange={(e) => { setApagarToken(e.target.checked); if (e.target.checked) setLigado(false); }} /> Apagar o token guardado</label>}
            <p className={styles.muted}>O token fica guardado cifrado e não aparece de novo nesta tela.</p>
            <label>Código de teste (opcional)
              {/* Sem name/autoComplete o Edge tratava este campo, logo antes da senha, como o usuário do login e punha o e-mail. */}
              <input name="meta-codigo-teste" autoComplete="off" autoCapitalize="characters" spellCheck={false} data-lpignore="true"
                value={codigoTeste} maxLength={40} disabled={salvando} placeholder="ex.: TEST12345"
                onChange={(e) => setCodigoTeste(e.target.value)} />
            </label>
            <p className={styles.muted}>Com o código, os eventos aparecem em Eventos de teste no Gerenciador de Eventos da Meta. Apague quando terminar o teste.</p>
            <label><input type="checkbox" checked={ligado} disabled={salvando || apagarToken}
              onChange={(e) => setLigado(e.target.checked)} /> Integração ligada</label>
            {/* Isca de usuário: o Edge preenche o e-mail salvo no campo de texto antes da senha, mesmo com
                autocomplete="off". Assim ele vai para cá e não para o código de teste. Não é lido nem enviado. */}
            <input type="text" name="username" autoComplete="username" tabIndex={-1} aria-hidden="true"
              className={styles.srOnly} defaultValue="" data-meta-fora-da-config />
            <label>Sua senha para salvar
              <input type="password" autoComplete="current-password" value={senha} required disabled={salvando} data-meta-fora-da-config
                onChange={(e) => setSenha(e.target.value)} />
            </label>
            {confirmarTroca && <p role="status">{(pixelId.trim() || null) !== dados.pixelId
              ? 'Trocar o conjunto de dados? Os próximos eventos vão para o novo ID; os pendentes do anterior não serão enviados.'
              : 'Trocar o token? O conjunto de dados continua o mesmo; os eventos pendentes da ativação anterior não serão enviados.'}</p>}
            <AdminPrimaryButton type="submit" carregando={salvando}>{confirmarTroca ? 'Confirmar troca' : 'Salvar'}</AdminPrimaryButton>
          </form>
        </>}
      </section>

      {painel && <section className={styles.card} aria-labelledby="meta-status" data-meta-painel>
        <h3 id="meta-status">Status dos envios</h3>
        {painel.erroCredencial && <p role="alert">A Meta recusou a credencial ou a permissão da integração. Código {painel.erroCredencial}.</p>}
        <p>{painel.ultimoEnviado
          ? <>Último evento: <strong>{NOMES[painel.ultimoEnviado.evento] ?? painel.ultimoEnviado.evento}</strong> em {quando(painel.ultimoEnviado.enviadoEm)}{painel.ultimoEnviado.simulado ? ' (modo de teste)' : ''}.</>
          : 'Nenhum evento enviado ainda.'}</p>
        {painel.pendentes > 0 && <p className={styles.muted}>{painel.pendentes} evento(s) na fila.</p>}
        {painel.comErro.length === 0
          ? <p className={styles.muted}>Nenhum evento com erro.</p>
          : <ul>{painel.comErro.map((e, i) => <li key={i}>
              <strong>{NOMES[e.evento] ?? e.evento}</strong> · {quando(e.quando)} · {textoDoErro(e.erro)}{' '}
              {e.estado === 'PENDENTE' ? 'Vamos tentar de novo.' : 'As tentativas se esgotaram. Não haverá nova tentativa.'}
              {e.tentativas > 1 ? ` (${e.tentativas} tentativas)` : ''}
            </li>)}</ul>}
      </section>}
    </div>
  </main>;
}
