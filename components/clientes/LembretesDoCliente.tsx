'use client';
import { useEffect, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import type { LembretesDoCliente as Dados, MotivoEncerramentoLembrete } from '@/lib/area-familia/lembrete-painel';
import styles from './Clientes.module.css';

const dia = (iso: string) => new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Sao_Paulo' }).format(new Date(iso));
const MOTIVO: Record<MotivoEncerramentoLembrete, string> = {
  FAMILIA: 'a família desligou', EQUIPE_A_PEDIDO: 'pedido registrado pela equipe',
  VINCULO_ROMPIDO: 'a festa ou o cadastro mudou', DATA_APAGADA: 'data de nascimento apagada',
};

/**
 * Fidelidade 3b (160): autorizações do lembrete de aniversário dadas pela família na área da festa. A equipe só registra
 * o pedido da família para parar; nada aqui envia mensagem nem usa a autorização (J-1).
 */
export default function LembretesDoCliente({ clienteId }: { clienteId: string }) {
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const url = `/api/admin/clientes/${encodeURIComponent(clienteId)}/lembretes`;

  const [versao, setVersao] = useState(0);
  useEffect(() => {
    let ativo = true;
    adminFetch(url).then((r) => r.json()).then((j) => {
      if (!ativo) return;
      if (j.ok) { setDados(j.data as Dados); setErro(''); } else setErro(j.erro || 'Não foi possível carregar os lembretes.');
    }).catch(() => { if (ativo) setErro('Não foi possível carregar os lembretes.'); });
    return () => { ativo = false; };
  }, [url, versao]);

  async function parar(id: string) {
    setEnviando(true); setAviso('');
    try {
      const r = await adminFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ autorizacao: id }) });
      const j = await r.json();
      setAviso(j.ok ? 'Pedido para parar registrado.' : (j.erro || 'Não foi possível registrar o pedido.'));
    } catch { setAviso('Não foi possível registrar o pedido. Confira antes de repetir.'); }
    setConfirmando(null); setEnviando(false);
    setVersao((v) => v + 1);
  }

  // Sem a 160 ou sem nenhuma autorização no grupo: o cartão não aparece.
  if (!erro && (!dados || !dados.instalado || dados.lembretes.length === 0) && !aviso) return null;
  const abertas = dados?.lembretes.filter((l) => !l.encerradaEm) ?? [];
  const historico = dados?.lembretes.filter((l) => l.encerradaEm) ?? [];
  return <article className={`${styles.profileCard} ${styles.fullWidth}`}>
    <div className={styles.cardLabel}>Lembrete de aniversário</div>
    {erro && <p role="alert">{erro}</p>}
    {aviso && <p role="status">{aviso}</p>}
    {abertas.length > 0 && <ul className={styles.detailBullets}>
      {abertas.map((l) => <li key={l.id}>
        Aniversários de {l.crianca}: a família autorizou em {dia(l.autorizadaEm)}.{' '}
        {confirmando === l.id
          ? <>Registrar que a família pediu para parar?{' '}
              <button type="button" className={styles.secondaryButton} disabled={enviando} onClick={() => void parar(l.id)}>Sim, registrar</button>{' '}
              <button type="button" className={styles.textButton} disabled={enviando} onClick={() => setConfirmando(null)}>Voltar</button></>
          : <button type="button" className={styles.textButton} onClick={() => { setAviso(''); setConfirmando(l.id); }}>Registrar pedido para parar</button>}
      </li>)}
    </ul>}
    {historico.length > 0 && <ul className={styles.detailBullets}>
      {historico.map((l) => <li key={l.id}>
        Aniversários de {l.crianca}: parou em {dia(l.encerradaEm!)}{l.motivo ? `: ${MOTIVO[l.motivo]}` : ''}.
      </li>)}
    </ul>}
    <p style={{ color: 'var(--muted)', fontSize: 11, marginTop: 10 }}>Só registro: o sistema não envia lembretes. Se a família saiu das campanhas do buffet, esta autorização não é usada.</p>
  </article>;
}
