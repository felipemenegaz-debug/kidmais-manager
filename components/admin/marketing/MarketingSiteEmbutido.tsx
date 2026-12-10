'use client';
import { useId, useState, type FormEvent } from 'react';
import { dialogo as janela } from '@/components/JanelaConfirmacao';
import { MAXIMO_ORIGENS } from '@/lib/pagina-embutida/moldura';
import { TELAS_DO_CODIGO, codigoParaColar, enderecoLegivel, linkSimples, parDoWww, type TelaDoCodigo } from '@/lib/pagina-embutida/codigo';
import { AdminPrimaryButton } from '../AdminPrimaryButton';
import { EstadoCarga, enviarMarketing, useMarketing } from './comum';
import styles from './marketing.module.css';
import ed from './site-editor.module.css';

type Cadastro = { disponivel: boolean; origens: string[]; codigo: string; plataforma: string };
const URL_API = '/api/admin/marketing/site-embutido';
const ROTULO_TELA: Record<TelaDoCodigo, string> = { disponibilidade: 'Datas livres', saloes: 'Salões' };

/**
 * Aba "No seu site" (E2, D-E2-1..3): até 3 sites em que a agenda do buffet pode aparecer, o código para colar e o link
 * simples. A lista vale para a empresa inteira; quem salva precisa da permissão de editar o site.
 */
export default function AbaNoSeuSite({ podeEditar }: { podeEditar: boolean }) {
  const { dados, falha, carregando, recarregar, setDados } = useMarketing<Cadastro>(URL_API);
  const [digitado, setDigitado] = useState('');
  const [erro, setErro] = useState<{ texto: string; doCampo: boolean } | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [tela, setTela] = useState<TelaDoCodigo>('disponibilidade');
  const idCampo = useId();
  const idErro = useId();

  if (!dados) return <EstadoCarga carregando={carregando} falha={falha} aoTentar={recarregar} />;
  if (!dados.disponivel) {
    return <section className={styles.cartao} role="status"><h2>Agenda no seu site</h2>
      <p className={styles.muted}>Esta função ainda não está disponível. Tente de novo mais tarde.</p></section>;
  }

  async function salvar(origens: string[], sucesso: string, doCampo = false) {
    if (!dados) return false;
    setOcupado(true); setErro(null); setAviso(null);
    try {
      const antes = dados.origens.join(" ");
      const novo = await enviarMarketing<Cadastro>(URL_API, { anteriores: dados.origens, origens });
      setDados(novo);
      setAviso(novo.origens.join(" ") === antes ? 'Esse site já estava liberado.' : sucesso);
      return true;
    } catch (e) {
      setErro({ texto: e instanceof Error ? e.message : 'Não foi possível salvar.', doCampo });
      if ((e as { codigo?: string }).codigo === 'MARKETING_CONFLITO') recarregar();
      return false;
    } finally {
      setOcupado(false);
    }
  }

  async function adicionar(evento: FormEvent) {
    evento.preventDefault();
    if (!dados) return;
    if (!digitado.trim()) { setErro({ texto: 'Escreva o endereço do site.', doCampo: true }); return; }
    if (await salvar([...dados.origens, digitado], 'Site liberado. Vale em até 1 minuto.', true)) setDigitado('');
  }

  async function remover(origem: string, botao: HTMLElement) {
    if (!dados) return;
    const ok = await janela.confirmar('Remover site', `Remover ${enderecoLegivel(origem)}? A agenda deixa de aparecer nesse site em até 1 minuto.`, undefined, botao);
    if (ok) await salvar(dados.origens.filter((o) => o !== origem), 'Site removido. Vale em até 1 minuto.');
  }

  const cheia = dados.origens.length >= MAXIMO_ORIGENS;
  // Lembrete do par com e sem www, só para o último site liberado e se ainda cabe.
  const ultimo = dados.origens[dados.origens.length - 1];
  const par = ultimo ? parDoWww(ultimo) : null;
  const faltaPar = par && !dados.origens.includes(par) && !cheia ? par : null;
  const codigo = codigoParaColar(dados.plataforma, dados.codigo, tela);
  const link = linkSimples(dados.plataforma, dados.codigo, tela);

  return <>
    <section className={styles.cartao} aria-labelledby="titulo-sites">
      <h2 id="titulo-sites">1. Sites onde a agenda pode aparecer</h2>
      <p className={styles.muted}>Só estes endereços conseguem mostrar a sua agenda. Até {MAXIMO_ORIGENS} sites. Vale para a empresa inteira, em todas as unidades.</p>
      {dados.origens.length === 0
        ? <p className={styles.muted}>Nenhum site liberado ainda. Cadastre o endereço do site do seu buffet abaixo.</p>
        : <ul className={styles.listaSites}>{dados.origens.map((origem) => <li key={origem}>
          <span className={styles.link}>{enderecoLegivel(origem)}</span>
          <span className={styles.seloAtivo}>Liberado</span>
          {podeEditar && <button type="button" className={styles.fantasma} disabled={ocupado} onClick={(e) => void remover(origem, e.currentTarget)}
            aria-label={`Remover ${enderecoLegivel(origem)}`}>Remover</button>}
        </li>)}</ul>}

      {faltaPar && podeEditar && <p className={styles.aviso}>
        O navegador trata {enderecoLegivel(ultimo)} e {enderecoLegivel(faltaPar)} como sites diferentes. Se o seu site abre dos dois jeitos, libere os dois.{' '}
        <button type="button" className={styles.secundario} disabled={ocupado} onClick={() => void salvar([...dados.origens, faltaPar], 'Site liberado. Vale em até 1 minuto.')}>
          Liberar {enderecoLegivel(faltaPar)}</button>
      </p>}

      {podeEditar && !cheia && <form className={styles.filtros} onSubmit={(e) => void adicionar(e)} noValidate>
        <label htmlFor={idCampo}>Endereço do site
          <input id={idCampo} value={digitado} placeholder="www.seusite.com.br" inputMode="url" autoComplete="url" maxLength={300}
            aria-invalid={erro?.doCampo ? true : undefined} aria-describedby={erro?.doCampo ? idErro : undefined}
            onChange={(e) => { setDigitado(e.target.value); setErro(null); }} />
        </label>
        <AdminPrimaryButton type="submit" carregando={ocupado}>Liberar site</AdminPrimaryButton>
      </form>}
      {podeEditar && cheia && <p className={styles.muted}>Você já liberou {MAXIMO_ORIGENS} sites. Para trocar um, remova antes.</p>}
      {erro && <p id={idErro} role="alert" className={styles.erro}>{erro.texto}</p>}
      {aviso && <p role="status" className={styles.muted}>{aviso}</p>}
      {!podeEditar && <p className={styles.muted}>Seu acesso permite só ver esta lista. Quem pode editar o site do buffet consegue liberar ou remover sites.</p>}
      <p className={styles.muted}>Escreva só o endereço, sem página. Uma mudança vale em até 1 minuto.</p>
    </section>

    <section className={styles.cartao} aria-labelledby="titulo-codigo">
      <h2 id="titulo-codigo">2. Código para colar no seu site</h2>
      <p className={styles.muted}>Cole este código na página do seu site onde a agenda deve aparecer. A altura se ajusta sozinha. Só funciona nos sites liberados acima.</p>
      <div className={ed.alternancia} role="group" aria-label="O que mostrar">
        {TELAS_DO_CODIGO.map((t) => <button key={t} type="button" aria-pressed={tela === t} onClick={() => setTela(t)}>{ROTULO_TELA[t]}</button>)}
      </div>
      <pre className={styles.codigoColar}><code>{codigo}</code></pre>
      <div className={styles.acoesLinha}>
        <Copiar texto={codigo} rotulo="Copiar código" />
        <a className={styles.secundario} href={link.replace('?origem=site', '')} target="_blank" rel="noopener">Ver a página</a>
      </div>
    </section>

    <section className={styles.cartao} aria-labelledby="titulo-link">
      <h2 id="titulo-link">3. Prefere só um botão ou link?</h2>
      <p className={styles.muted}>Para site que não aceita código. O link abre a agenda numa aba nova. Funciona em qualquer site, sem precisar liberar.</p>
      <p><span className={styles.link}>{link}</span></p>
      <div className={styles.acoesLinha}><Copiar texto={link} rotulo="Copiar link" /></div>
    </section>
  </>;
}

function Copiar({ texto, rotulo }: { texto: string; rotulo: string }) {
  const [estado, setEstado] = useState<'parado' | 'copiado' | 'falhou'>('parado');
  async function copiar() {
    try { await navigator.clipboard.writeText(texto); setEstado('copiado'); }
    catch { setEstado('falhou'); }
    window.setTimeout(() => setEstado('parado'), 2500);
  }
  return <>
    <button type="button" className={styles.secundario} onClick={() => void copiar()}>{estado === 'copiado' ? 'Copiado' : rotulo}</button>
    {estado === 'falhou' && <span role="alert" className={styles.erro}>Não foi possível copiar. Selecione o texto e copie à mão.</span>}
    <span className={styles.somenteLeitor} role="status">{estado === 'copiado' ? 'Copiado' : ''}</span>
  </>;
}
