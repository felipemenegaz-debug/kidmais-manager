'use client';
import { useCallback, useEffect, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { PRAZO_QUITACAO_MAXIMO_DIAS } from '@/lib/pagamentos/services/prazo-quitacao';
import styles from './perfil-empresa.module.css';

const API = '/api/admin/configuracoes/pix/prazo-quitacao';
type Dados = { instalado: boolean; dias: number | null; versao: number | null; podeEditar: boolean };

async function buscar(): Promise<{ dados: Dados } | { erro: string }> {
  try {
    const corpo = await (await adminFetch(API)).json();
    return corpo.ok ? { dados: corpo.data as Dados } : { erro: corpo.erro ?? 'Não foi possível carregar o prazo de quitação.' };
  } catch {
    return { erro: 'Não foi possível carregar o prazo de quitação. Verifique a conexão.' };
  }
}

const frase = (dias: number) => dias === 0 ? 'até o dia da festa' : `até ${dias} ${dias === 1 ? 'dia' : 'dias'} antes da festa`;

/**
 * Prazo de quitação do Pix parcelado (176, D-BX-5), dentro de "Recebimento por Pix". Vale só para contrato novo e não depende
 * da chave Pix. Sem a migration no ambiente, nada aparece.
 */
export function PerfilPrazoQuitacaoPix() {
  const [dados, setDados] = useState<Dados | null>(null);
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState('');
  const [sucesso, setSucesso] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const aplicar = useCallback((r: { dados: Dados } | { erro: string }) => {
    if ('erro' in r) { setErro(r.erro); return; }
    setDados(r.dados);
    setTexto(r.dados.dias === null ? '' : String(r.dados.dias));
  }, []);

  useEffect(() => {
    let ativo = true;
    void buscar().then((r) => { if (ativo) aplicar(r); });
    return () => { ativo = false; };
  }, [aplicar]);

  const dias = /^\d{1,2}$/.test(texto.trim()) ? Number(texto.trim()) : null;
  const valido = dias !== null && dias <= PRAZO_QUITACAO_MAXIMO_DIAS;

  async function salvar() {
    if (!dados || !valido || ocupado) return;
    setOcupado(true); setErro(''); setSucesso('');
    try {
      const resposta = await adminFetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dias, versao: dados.versao }) });
      const json = await resposta.json();
      if (!json.ok) { setErro(json.erro ?? 'Não foi possível salvar. Nada foi alterado.'); return; }
      setDados({ ...dados, dias: json.data.dias, versao: json.data.versao });
      setTexto(String(json.data.dias));
      setSucesso('Prazo salvo. Vale para os próximos contratos.');
    } catch {
      setErro('Não foi possível confirmar a operação. Atualize a página e confira antes de repetir.');
    } finally {
      setOcupado(false);
    }
  }

  if (dados && !dados.instalado) return null;
  return <div className={styles.pixPrazo} role="group" aria-labelledby="pix-prazo-titulo">
    <h3 className={styles.pixPrazoTitulo} id="pix-prazo-titulo">Prazo do Pix parcelado</h3>
    {!dados && !erro && <p className={styles.pixResumo} role="status">Carregando.</p>}
    {dados && !dados.podeEditar && <p className={styles.pixResumo}>Quitar o Pix parcelado <strong>{frase(dados.dias ?? 0)}</strong>. Somente a Gestão desta empresa altera o prazo.</p>}
    {dados?.podeEditar && <>
      <div className={styles.pixPrazoLinha}>
        <label className={styles.pixPrazoCampo}>
          <span>Quitar o Pix parcelado até</span>
          <input aria-label="Dias antes da festa para quitar o Pix parcelado" aria-describedby="pix-prazo-ajuda" aria-invalid={!valido} name="pix-prazo-quitacao"
            inputMode="numeric" maxLength={2} autoComplete="off" value={texto} disabled={ocupado}
            onChange={(e) => { setTexto(e.target.value); setErro(''); setSucesso(''); }} />
          <span>{dias === 1 ? 'dia' : 'dias'} antes da festa</span>
        </label>
        <button type="button" className={styles.primario} disabled={!valido || ocupado || dias === dados.dias} onClick={() => void salvar()}>{ocupado ? 'Salvando…' : 'Salvar prazo'}</button>
      </div>
      <p className={styles.pixPrazoAjuda} id="pix-prazo-ajuda">De 0 a {PRAZO_QUITACAO_MAXIMO_DIAS}; 0 é o dia da festa. Vale só para contratos novos: os já gerados não mudam.</p>
    </>}
    {erro && <p className={styles.pixPrazoErro} role="alert">{erro}</p>}
    {sucesso && <p className={styles.pixPrazoSucesso} role="status">{sucesso}</p>}
  </div>;
}
