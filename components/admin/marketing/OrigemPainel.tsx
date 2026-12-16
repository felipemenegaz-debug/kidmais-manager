'use client';
import { useState } from 'react';
import type { Atribuicao, AlvoAtribuicao } from '@/lib/marketing/atribuicao';
import type { OpcaoOrigem } from '@/lib/marketing/origens';
import { dataHoraBr } from '@/lib/marketing/apresentacao';
import { enviarMarketing, useMarketing } from './comum';
import { avisarAtribuicaoAlterada } from './atribuicao-alterada';
import { ORIGEM_ANUNCIO_META, ROTULO_ANUNCIO_META } from '@/lib/marketing/origem-anuncio';
import styles from './marketing.module.css';

type Dados = { vigente: Atribuicao | null; herdadaDoCliente?: Atribuicao | null; historico: Atribuicao[]; somenteLeitura?: boolean; origens: OpcaoOrigem[]; campanhas: Array<{ id: string; nome: string }>; outrasFestasDoCliente?: number | null };

/** Origem que a tela sugere para a negociação de quem já tem outra festa contratada no buffet (subfatia 3a). */
export const ORIGEM_RECORRENTE = "CLIENTE_RECORRENTE";

/**
 * Sugere "Já era cliente" só para negociação sem origem própria, de cliente com outra festa contratada, com a opção
 * ativa na empresa e fora do modo só leitura. A sugestão nunca troca uma origem já registrada.
 */
export function sugestaoRecorrente(alvoTipo: AlvoAtribuicao, dados: Pick<Dados, "vigente" | "somenteLeitura" | "origens" | "outrasFestasDoCliente">): OpcaoOrigem | null {
  if (alvoTipo !== "FECHAMENTO" || dados.vigente || dados.somenteLeitura) return null;
  if (!dados.outrasFestasDoCliente || dados.outrasFestasDoCliente < 1) return null;
  return dados.origens.find((o) => o.codigo === ORIGEM_RECORRENTE && o.ativa) ?? null;
}

const CANAIS: Array<[string, string]> = [['', 'Não informado'], ['WHATSAPP', 'WhatsApp'], ['TELEFONE', 'Telefone'], ['PRESENCIAL', 'Presencial'], ['EMAIL', 'E-mail'], ['FORMULARIO_SITE', 'Formulário do site'], ['OUTRO', 'Outro']];
const METODO: Record<string, string> = { CAPTURADO: 'capturada automaticamente', INFORMADO: 'informada', HERDADO: 'herdada do contato', DESCONHECIDO: 'sem evidência' };

function rotulo(codigo: string, origens: OpcaoOrigem[]) {
  if (codigo === 'DESCONHECIDA') return 'Desconhecida';
  if (codigo === ORIGEM_ANUNCIO_META) return ROTULO_ANUNCIO_META;
  return origens.find((o) => o.codigo === codigo)?.rotulo ?? codigo;
}

/**
 * Origem manual no CRM (recurso básico): mostra a origem vigente e o histórico, registra a primeira e corrige com
 * motivo (nada é apagado). Cliente: primeira origem; negociação: origem desta negociação.
 */
// Outra pessoa registrou a origem antes (409 do domínio): a tela recarrega e mostra a origem vigente, sem repetir o conflito.
const ORIGEM_JA_REGISTRADA = 'MARKETING_ORIGEM_JA_REGISTRADA';
function ehOrigemJaRegistrada(erro: unknown) { return (erro as { codigo?: unknown } | null)?.codigo === ORIGEM_JA_REGISTRADA; }

/**
 * aoConflito: outra pessoa registrou a origem antes. Quem mostra o painel anuncia o conflito na própria região de aviso,
 * porque na fila e na conversão o item costuma sair da lista ao recarregar e o aviso do painel sumiria com ele.
 */
export default function OrigemPainel({ alvoTipo, alvoId, titulo, aoSalvar, aoConflito }: { alvoTipo: AlvoAtribuicao; alvoId: string; titulo?: string; aoSalvar?: () => void; aoConflito?: () => void }) {
  const { dados, falha, carregando, recarregar } = useMarketing<Dados>(`/api/admin/marketing/atribuicoes?alvoTipo=${alvoTipo}&alvoId=${encodeURIComponent(alvoId)}`);
  const [editando, setEditando] = useState(false);
  const [sugestaoGravada, setSugestaoGravada] = useState(false);
  const [registradaPorOutro, setRegistradaPorOutro] = useState(false);
  const [origem, setOrigem] = useState('');
  const [canal, setCanal] = useState('');
  const [campanhaId, setCampanhaId] = useState('');
  const [detalhe, setDetalhe] = useState('');
  const [motivo, setMotivo] = useState('');
  const [aviso, setAviso] = useState('');
  const [enviando, setEnviando] = useState(false);
  const cabecalho = titulo ?? (alvoTipo === 'CLIENTE' ? 'Primeira origem do cliente' : alvoTipo === 'FECHAMENTO' ? 'Origem desta negociação' : 'Origem do contato');

  if (carregando && !dados) return <div className={styles.muted} role="status">Carregando origem…</div>;
  if (falha) return falha.codigo === 'MARKETING_INDISPONIVEL' ? null : <p className={styles.muted}>Origem indisponível: {falha.mensagem}</p>;
  if (!dados) return null;
  const v = dados.vigente;
  // Contato registrado sem origem nasce com "desconhecida (sem evidência)". Informar a primeira de verdade não é corrigir
  // um erro: a troca continua no histórico, com motivo fixo, sem pedir justificativa à equipe.
  const informarSobreDesconhecida = alvoTipo === 'CONTATO' && v?.metodo === 'DESCONHECIDO';
  const pedeMotivo = !!v && !informarSobreDesconhecida;

  function abrir() {
    setOrigem(v && v.origemCodigo !== 'DESCONHECIDA' ? v.origemCodigo : ''); setCanal(v?.canalAtendimento ?? ''); setCampanhaId(v?.campanhaId ?? '');
    setDetalhe(v?.detalhe ?? ''); setMotivo(''); setAviso(''); setRegistradaPorOutro(false); setEditando(true);
  }
  async function registrarRecorrente(opcao: OpcaoOrigem) {
    setEnviando(true); setAviso("");
    try {
      await enviarMarketing("/api/admin/marketing/atribuicoes", { alvoTipo, alvoId, origemCodigo: opcao.codigo, canalAtendimento: null, campanhaId: null, detalhe: null });
      setSugestaoGravada(true); recarregar(); aoSalvar?.(); avisarAtribuicaoAlterada();
    } catch (erro) {
      if (ehOrigemJaRegistrada(erro)) { setSugestaoGravada(true); setRegistradaPorOutro(true); recarregar(); aoConflito?.(); avisarAtribuicaoAlterada(); }
      else setAviso(erro instanceof Error ? erro.message : "Não foi possível salvar.");
    }
    finally { setEnviando(false); }
  }
  // Depois do clique a sugestão some na hora (a recarga ainda mostra os dados antigos por um instante: sem segundo POST).
  const sugestao = sugestaoGravada ? null : sugestaoRecorrente(alvoTipo, dados);
  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (!origem) { setAviso('Escolha a origem.'); return; }
    setEnviando(true); setAviso('');
    try {
      await enviarMarketing('/api/admin/marketing/atribuicoes', {
        alvoTipo, alvoId, origemCodigo: origem, canalAtendimento: canal || null, campanhaId: campanhaId || null, detalhe: detalhe || null,
        ...(v ? { corrigeId: v.id, motivo: pedeMotivo ? motivo : 'Origem informada pela equipe (antes sem evidência).' } : {}),
      });
      setEditando(false); recarregar(); aoSalvar?.(); avisarAtribuicaoAlterada();
    } catch (erro) {
      if (!v && ehOrigemJaRegistrada(erro)) { setEditando(false); setRegistradaPorOutro(true); recarregar(); aoConflito?.(); avisarAtribuicaoAlterada(); }
      else setAviso(erro instanceof Error ? erro.message : 'Não foi possível salvar.');
    }
    finally { setEnviando(false); }
  }

  return <section aria-label={cabecalho} className={styles.cartao} style={{ marginBottom: 0 }}>
    <h3 style={{ marginTop: 0 }}>{cabecalho}</h3>
    {v ? <p><strong>{rotulo(v.origemCodigo, dados.origens)}</strong>{v.campanhaNome ? ` · campanha ${v.campanhaNome}` : ''}{v.detalhe ? ` · ${v.detalhe}` : ''}
      <br /><span className={styles.muted}>{METODO[v.metodo] ?? v.metodo} · {dataHoraBr(v.registradoEm)}{v.registradoPorNome ? ` · ${v.registradoPorNome}` : ''}</span></p>
      : dados.herdadaDoCliente ? <p><strong>{rotulo(dados.herdadaDoCliente.origemCodigo, dados.origens)}</strong>{dados.herdadaDoCliente.campanhaNome ? ` · campanha ${dados.herdadaDoCliente.campanhaNome}` : ''}
        <br /><span className={styles.muted}>herdada do cliente: é a primeira negociação dele e não tem origem própria. Informe outra se esta negociação veio por outro caminho.</span></p>
      : <p className={styles.muted}>Não registrada. {alvoTipo === 'CLIENTE' ? 'Sem evidência, a origem fica desconhecida (nada é presumido).' : 'Informe como este contato chegou.'}</p>}
    {registradaPorOutro && <p className={styles.muted} role="status">Outra pessoa acabou de registrar a origem. A tela foi atualizada; use “Corrigir origem” se precisar trocar.</p>}
    {dados.somenteLeitura && <p className={styles.muted}>Contato anonimizado a pedido do titular: só leitura.</p>}
    {sugestao && !editando && <div className={styles.definicoes} role="note" style={{ marginBottom: 12 }}>
      <p style={{ marginTop: 0 }}>Este cliente já tem {dados.outrasFestasDoCliente === 1 ? "outra festa contratada" : `${dados.outrasFestasDoCliente} outras festas contratadas`} neste buffet. Sugestão de origem: <strong>{sugestao.rotulo}</strong>.</p>
      <button type="button" className={styles.secundario} onClick={() => registrarRecorrente(sugestao)} disabled={enviando || carregando}>{enviando ? "Salvando…" : `Registrar “${sugestao.rotulo}”`}</button>
      {aviso && <p className={styles.erro} role="alert">{aviso}</p>}
    </div>}
    {!editando && !dados.somenteLeitura && <button type="button" className={styles.secundario} onClick={abrir}>{pedeMotivo ? 'Corrigir origem' : 'Informar origem'}</button>}
    {editando && !dados.somenteLeitura && <form onSubmit={salvar} className={styles.editor} style={{ marginTop: 12 }}>
      <div className={styles.grade2}>
        <label className={styles.campo}>Origem<select value={origem} onChange={(e) => setOrigem(e.target.value)} required>
          <option value="">Escolha…</option>{dados.origens.filter((o) => o.ativa || o.codigo === origem).map((o) => <option key={o.codigo} value={o.codigo}>{o.rotulo}</option>)}
        </select></label>
        <label className={styles.campo}>Canal de atendimento<select value={canal} onChange={(e) => setCanal(e.target.value)}>{CANAIS.map(([c, r]) => <option key={c} value={c}>{r}</option>)}</select></label>
        {dados.campanhas.length > 0 && <label className={styles.campo}>Campanha (opcional)<select value={campanhaId} onChange={(e) => setCampanhaId(e.target.value)}>
          <option value="">Nenhuma</option>{dados.campanhas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>}
        <label className={styles.campo}>Detalhe (indicador, parceiro…)<input maxLength={200} value={detalhe} onChange={(e) => setDetalhe(e.target.value)} /></label>
      </div>
      {pedeMotivo && <label className={styles.campo}>Motivo da correção (fica no histórico)<input required minLength={3} maxLength={300} value={motivo} onChange={(e) => setMotivo(e.target.value)} /></label>}
      {aviso && <p className={styles.erro} role="alert">{aviso}</p>}
      <div className={styles.acoes}><button type="button" className={styles.fantasma} onClick={() => { setEditando(false); setAviso(""); }} disabled={enviando}>Cancelar</button>
        <button type="submit" className={styles.secundario} disabled={enviando}>{enviando ? 'Salvando…' : 'Salvar origem'}</button></div>
    </form>}
    {dados.historico.length > 1 && <details className={styles.definicoes} style={{ marginTop: 12 }}><summary>Histórico ({dados.historico.length})</summary>
      <ul className={styles.historico}>{dados.historico.map((a) => <li key={a.id} data-vigente={a.vigente}>
        {rotulo(a.origemCodigo, dados.origens)}{a.campanhaNome ? ` · ${a.campanhaNome}` : ''} — {METODO[a.metodo] ?? a.metodo}, {dataHoraBr(a.registradoEm)}{a.registradoPorNome ? ` · ${a.registradoPorNome}` : ''}
        {a.motivo ? ` · motivo: ${a.motivo}` : ''}{a.vigente ? ' · vigente' : ''}</li>)}</ul></details>}
  </section>;
}
