'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { ContatoLista, ReferenciaTriagemContato } from '@/lib/marketing/contatos';
import { dataHoraBr, ROTULO_STATUS_CONTATO } from '@/lib/marketing/apresentacao';
import { EstadoCarga, enviarMarketing, useMarketing } from './comum';
import { avisarAtribuicaoAlterada } from './atribuicao-alterada';
import styles from './marketing.module.css';

export const API_CONTATOS = '/api/admin/marketing/contatos';
export const LIMITE_LOTE = 25;
const MOTIVOS = {
  ARQUIVAR: 'Arquivar',
  TESTE: 'Teste',
  FORNECEDOR: 'Fornecedor',
  ENGANO: 'Engano',
  SPAM: 'Spam',
  DUPLICADO: 'Duplicado',
} as const;
type Motivo = keyof typeof MOTIVOS;
type Pedido = { operacao: 'arquivar' | 'spam' | 'duplicado' | 'restaurar'; motivo?: 'TESTE' | 'FORNECEDOR' | 'ENGANO'; original?: string };
type Original = Pick<ContatoLista, 'id' | 'nome' | 'recebidoEm'>;

export function removido(status: string) {
  return ['ARQUIVADO', 'ARQUIVADO_ATENDIMENTO', 'SPAM', 'DUPLICADO'].includes(status);
}

export function situacaoContato(c: ContatoLista) {
  return c.motivoArquivo ? MOTIVOS[c.motivoArquivo] ?? ROTULO_STATUS_CONTATO[c.status] : ROTULO_STATUS_CONTATO[c.status];
}

export function contatoEmAberto(c: ContatoLista) {
  return !c.anonimizado && !c.fechamentoId && (c.status === 'NOVO' || c.status === 'EM_ATENDIMENTO');
}

export async function enviarTriagem(pedido: Pedido, contatos: ReferenciaTriagemContato[]) {
  const resultado = await enviarMarketing<{ alterados: ReferenciaTriagemContato[]; telefoneJaAtivo?: boolean }>(API_CONTATOS, { acao: 'triagem', ...pedido, contatos });
  avisarAtribuicaoAlterada();
  window.dispatchEvent(new Event('iafest:triagem-contatos'));
  return resultado;
}

export function useAtualizarComTriagem(recarregar: () => void) {
  useEffect(() => {
    window.addEventListener('iafest:triagem-contatos', recarregar);
    return () => window.removeEventListener('iafest:triagem-contatos', recarregar);
  }, [recarregar]);
}

export function useTriagemContatos(recarregar: () => void) {
  const [desfazer, setDesfazer] = useState<ReferenciaTriagemContato[]>([]);
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const emEnvio = useRef(false);
  const limparErro = () => setErro('');
  async function executar(pedido: Pedido, refs: ReferenciaTriagemContato[]) {
    if (emEnvio.current) return false;
    emEnvio.current = true;
    setOcupado(true);
    setErro('');
    setAviso('');
    try {
      const { alterados, telefoneJaAtivo } = await enviarTriagem(pedido, refs);
      setDesfazer(pedido.operacao === 'restaurar' ? [] : alterados);
      const restauracao = telefoneJaAtivo
        ? 'Restauração concluída. Já existe outro pedido ativo com o mesmo telefone. Os pedidos continuam separados.'
        : 'Restauração concluída.';
      setAviso(pedido.operacao === 'restaurar' ? restauracao : 'Remoção concluída.');
      return true;
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível concluir a triagem.');
      recarregar();
      return false;
    } finally {
      emEnvio.current = false;
      setOcupado(false);
    }
  }
  return { executar, desfazer, aviso, erro, ocupado, limparErro };
}

export function AvisoTriagem({ controle, noDialogo }: { controle: ReturnType<typeof useTriagemContatos>; noDialogo: boolean }) {
  return <>
    <div role="status">{controle.aviso}</div>
    {controle.erro && !noDialogo && <p role="alert">{controle.erro}</p>}
    {!!controle.desfazer.length && <button type="button" className={styles.secundario} disabled={controle.ocupado || noDialogo}
      onClick={() => void controle.executar({ operacao: 'restaurar' }, controle.desfazer)}>Desfazer</button>}
  </>;
}

export function RemoverContatos({ contatos, id, controle, aoFechar }: {
  contatos?: ContatoLista[]; id?: string; controle: ReturnType<typeof useTriagemContatos>; aoFechar: () => void;
}) {
  const titulo = useId();
  const dialogo = useRef<HTMLDialogElement>(null);
  const { dados, falha, carregando, recarregar } = useMarketing<{ contato: ContatoLista }>(id ? API_CONTATOS + '?triagemId=' + encodeURIComponent(id) : null);
  const alvos = contatos ?? (dados?.contato && contatoEmAberto(dados.contato) && dados.contato.triagem ? [dados.contato] : []);
  const [motivo, setMotivo] = useState<Motivo | ''>('');
  const [original, setOriginal] = useState('');
  const todosNovos = alvos.length > 0 && alvos.every(c => c.status === 'NOVO');
  const apenasUmNovo = todosNovos && alvos.length === 1;
  const escolheOriginal = motivo === 'DUPLICADO' && apenasUmNovo;
  const candidatos = useMarketing<{ originais: Original[] }>(escolheOriginal ? API_CONTATOS + '?originalDe=' + encodeURIComponent(alvos[0].id) : null);

  useEffect(() => { dialogo.current?.showModal(); }, []);

  const refs = alvos.flatMap(c => c.triagem ? [c.triagem.referencia] : []);
  const podeRemover = !carregando && !falha && refs.length > 0 && refs.length === alvos.length &&
    refs.length <= LIMITE_LOTE && motivo !== '' && (motivo !== 'SPAM' || todosNovos) &&
    (motivo !== 'DUPLICADO' || (escolheOriginal && !candidatos.carregando && !candidatos.falha && candidatos.dados?.originais.some(c => c.id === original)));

  async function remover() {
    if (!podeRemover) return;
    const pedido: Pedido = motivo === 'SPAM' ? { operacao: 'spam' }
      : motivo === 'DUPLICADO' ? { operacao: 'duplicado', original }
        : { operacao: 'arquivar', ...(motivo && motivo !== 'ARQUIVAR' ? { motivo } : {}) };
    if (await controle.executar(pedido, refs)) aoFechar();
  }

  return <dialog className={styles.triagemDialogo} ref={dialogo} aria-labelledby={titulo} onCancel={e => {
    e.preventDefault();
    if (!controle.ocupado) aoFechar();
  }}>
    <form onSubmit={e => { e.preventDefault(); void remover(); }}>
      <h2 id={titulo}>{alvos.length > 1 ? 'Remover selecionados' : 'Remover contato'}</h2>
      <EstadoCarga carregando={carregando} falha={falha} aoTentar={recarregar} />
      {alvos.length > 0 && <>
        <p>{alvos.length === 1 ? alvos[0].nome : alvos.length + ' contatos selecionados'}. O histórico fica disponível em Removidos.</p>
        {alvos.some(c => c.triagem?.referencia.esperada || c.triagem?.referencia.promessa || c.triagem?.retorno) &&
          <p className={styles.aviso}>Há retorno ou ação pendente. Confira o compromisso antes de remover.</p>}
        <label className={styles.campo}>Motivo<select value={motivo} disabled={controle.ocupado}
          onChange={e => { setMotivo(e.target.value as Motivo | ''); setOriginal(''); }}>
          <option value="">Escolha o motivo</option>
          {Object.entries(MOTIVOS).filter(([valor]) => (valor !== 'SPAM' || todosNovos) && (valor !== 'DUPLICADO' || apenasUmNovo))
            .map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}
        </select></label>
        {escolheOriginal && <>
          <EstadoCarga carregando={candidatos.carregando} falha={candidatos.falha} aoTentar={candidatos.recarregar} />
          {!candidatos.carregando && !candidatos.falha && candidatos.dados && (candidatos.dados.originais.length
            ? <label className={styles.campo}>Contato original<select value={original} disabled={controle.ocupado} onChange={e => setOriginal(e.target.value)}>
              <option value="">Escolha o contato original</option>
              {candidatos.dados.originais.map(c => <option key={c.id} value={c.id}>{c.nome} · {dataHoraBr(c.recebidoEm)}</option>)}
            </select></label>
            : <p>Nenhum contato ativo na mesma unidade com telefone ou e-mail igual.</p>)}
        </>}
      </>}
      {id && !carregando && !falha && !alvos.length && <p>O contato saiu da fila ou não está disponível para remoção.</p>}
      {controle.erro && <p role="alert">{controle.erro} Feche e reabra para conferir os dados atualizados.</p>}
      <div className={styles.acoes}>
        <button type="button" className={styles.secundario} disabled={controle.ocupado} onClick={aoFechar}>Cancelar</button>
        <button type="submit" className={styles.secundario} disabled={!podeRemover || controle.ocupado || !!controle.erro}>Confirmar remoção</button>
      </div>
    </form>
  </dialog>;
}
