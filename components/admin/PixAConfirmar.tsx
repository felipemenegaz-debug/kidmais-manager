'use client';
import { useCallback, useEffect, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { reaisDe } from '@/lib/financeiro/calculos';
import { AdminPrimaryButton } from './AdminPrimaryButton';
import { dataApresentacao } from './financeiro-apresentacao';
import { motivoParaConferir } from './pix-a-confirmar-texto';
import styles from './financeiro.module.css';

export type LinhaPix = {
  linhaId: string; revisao: number; tipo: 'PRONTO' | 'CONFERIR';
  parcelaId: string; numeroParcela: number; totalParcelas: number;
  cliente: string; festa: string; dataEvento: string | null;
  valorCentavos: number; vencimento: string; evidencias: string[];
  sugestao: { valorCentavos: number; taxaCentavos: number; pagoEm: string } | null;
};

const ROTA = '/api/admin/financeiro/pix-a-confirmar';
const dia = (data: string) => dataApresentacao(data.slice(0, 10));
const diaCurto = (data: string) => dia(data).slice(0, 5);

function identificacao(l: LinhaPix) {
  return [l.festa, l.dataEvento ? dia(l.dataEvento) : null, `Parcela ${l.numeroParcela} de ${l.totalParcelas}`].filter(Boolean).join(' · ');
}

/**
 * C2: faixa "Pix a confirmar" do Contas a receber (mockup aprovado em 21/12/2026). Aparece só quando há linhas. "Pronto
 * para confirmar" abre um diálogo de um passo, sem campos; "Precisa conferir" só oferece "Já conferi". O servidor consulta
 * o Asaas de novo no clique: se algo mudou, nada é registrado e a linha desce para "Precisa conferir".
 * `selecionada` (parcelaId) vem do botão "Confirmar" da tabela; `aoLinhas` devolve as parcelas com linha aberta (selo).
 */
async function buscarLinhas(): Promise<LinhaPix[] | null> {
  try {
    const resposta = await adminFetch(ROTA);
    const corpo = await resposta.json();
    return corpo.ok ? corpo.data.linhas : [];
  } catch {
    return null;
  }
}

export function PixAConfirmar({ selecionada, aoSelecionar, aoMudar, aoLinhas }: {
  selecionada: string | null;
  aoSelecionar: (parcelaId: string | null) => void;
  aoMudar: () => Promise<void> | void;
  aoLinhas: (linhas: LinhaPix[]) => void;
}) {
  const [linhas, setLinhas] = useState<LinhaPix[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const [recusa, setRecusa] = useState('');
  const [aviso, setAviso] = useState('');

  const aplicar = useCallback((novas: LinhaPix[] | null) => {
    // null = falha de leitura: sem a faixa, a tabela continua funcionando como antes.
    if (!novas) return;
    setLinhas(novas);
    aoLinhas(novas);
  }, [aoLinhas]);
  const ler = useCallback(async () => aplicar(await buscarLinhas()), [aplicar]);

  useEffect(() => {
    let ativo = true;
    void buscarLinhas().then((r) => { if (ativo) aplicar(r); });
    return () => { ativo = false; };
  }, [aplicar]);

  const alvo = selecionada ? linhas.find((l) => l.parcelaId === selecionada && l.tipo === 'PRONTO' && l.sugestao) ?? null : null;

  async function resolver(l: LinhaPix, acao: 'confirmar' | 'ja-conferi') {
    setOcupado(true); setAviso('');
    try {
      const resposta = await adminFetch(ROTA, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acao, linhaId: l.linhaId, revisao: l.revisao }) });
      const json = await resposta.json();
      aoSelecionar(null);
      if (!json.ok) setRecusa(json.erro ?? 'O Asaas mostrou uma informação diferente da que estava na lista. Nada foi registrado.');
      else setAviso(acao === 'confirmar' ? 'Recebimento confirmado. A parcela já aparece como paga.' : 'Aviso retirado da lista.');
      await ler();
      if (json.ok && acao === 'confirmar') await aoMudar();
    } catch {
      aoSelecionar(null);
      setRecusa('Não foi possível falar com o servidor. Atualize a página e confira antes de repetir.');
    } finally {
      setOcupado(false);
    }
  }

  return <>
    {linhas.length > 0 && <section className={styles.pixFaixa} aria-labelledby="pix-a-confirmar-titulo">
      <h2 id="pix-a-confirmar-titulo">Pix a confirmar ({linhas.length})</h2>
      <p className={styles.vazio}>O Asaas avisou que estes Pix entraram. Confira e confirme para dar baixa na parcela.</p>
      <ul className={styles.pixLista}>{linhas.map((l) => <li key={l.linhaId} data-tipo={l.tipo}>
        <div className={styles.pixQuem}>
          <strong>{l.cliente}</strong>
          <span>{identificacao(l)}</span>
          <em className={styles.pixSelo} data-tipo={l.tipo}>{l.tipo === 'PRONTO' ? 'Pronto para confirmar' : 'Precisa conferir'}</em>
        </div>
        {l.tipo === 'CONFERIR' && <p className={styles.pixMotivo}>{motivoParaConferir(l.evidencias)}</p>}
        <div className={styles.pixValor}>
          {l.tipo === 'PRONTO' && l.sugestao
            ? <><strong>{reaisDe(l.sugestao.valorCentavos)}</strong><span>Pago em {diaCurto(l.sugestao.pagoEm)} · tarifa {reaisDe(l.sugestao.taxaCentavos)} · líquido {reaisDe(l.sugestao.valorCentavos - l.sugestao.taxaCentavos)}</span></>
            : <><strong>{reaisDe(l.valorCentavos)}</strong><span>Cobrança de {diaCurto(l.vencimento)}</span></>}
        </div>
        {l.tipo === 'PRONTO' && l.sugestao
          ? <button className={styles.acao} type="button" disabled={ocupado} onClick={() => aoSelecionar(l.parcelaId)}>Confirmar recebimento</button>
          : <button className={styles.acao} type="button" disabled={ocupado} onClick={() => void resolver(l, 'ja-conferi')}>Já conferi</button>}
      </li>)}</ul>
      {linhas.some((l) => l.tipo === 'CONFERIR') && <p className={styles.vazio}>&quot;Já conferi&quot; só tira o aviso da lista. Se o dinheiro realmente entrou, registre o recebimento na parcela, como hoje.</p>}
      {aviso && <p className={styles.sucesso} role="status">{aviso}</p>}
    </section>}
    {alvo && alvo.sugestao && <div className={styles.dialogo}>
      <form aria-label="Confirmar este Pix?" aria-busy={ocupado} onSubmit={(evento) => { evento.preventDefault(); if (!ocupado) void resolver(alvo, 'confirmar'); }}>
        <h2>Confirmar este Pix?</h2>
        <p>{alvo.cliente} · {alvo.festa} · Parcela {alvo.numeroParcela} de {alvo.totalParcelas}</p>
        <dl className={styles.pixResumo}>
          <div><dt>Valor pago</dt><dd>{reaisDe(alvo.sugestao.valorCentavos)}</dd></div>
          <div><dt>Data do pagamento</dt><dd>{dia(alvo.sugestao.pagoEm)}</dd></div>
          <div><dt>Tarifa do Asaas</dt><dd>{reaisDe(alvo.sugestao.taxaCentavos)}</dd></div>
          <div><dt>Entra na sua conta</dt><dd>{reaisDe(alvo.sugestao.valorCentavos - alvo.sugestao.taxaCentavos)}</dd></div>
        </dl>
        <p className={styles.vazio}>O iA.Fest consulta o Asaas de novo neste momento. Se algo mudou (devolução, valor), ele não dá baixa e avisa.</p>
        <div className={styles.acoes}>
          <button className={styles.voltar} type="button" onClick={() => aoSelecionar(null)} disabled={ocupado}>Voltar</button>
          <AdminPrimaryButton type="submit" disabled={ocupado}>{ocupado ? 'Confirmando…' : 'Confirmar'}</AdminPrimaryButton>
        </div>
      </form>
    </div>}
    {recusa && <div className={styles.dialogo}>
      <form aria-label="Não foi possível confirmar agora" onSubmit={(evento) => { evento.preventDefault(); setRecusa(''); }}>
        <h2>Não foi possível confirmar agora</h2>
        <p>{recusa}</p>
        <div className={styles.acoes}><AdminPrimaryButton type="submit">Entendi</AdminPrimaryButton></div>
      </form>
    </div>}
  </>;
}
