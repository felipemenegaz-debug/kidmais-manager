'use client';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { reaisDe } from '@/lib/financeiro/calculos';
import { AdminPrimaryButton } from './AdminPrimaryButton';
import { dataApresentacao } from './financeiro-apresentacao';
import { criarUltimaLeitura } from './pix-a-confirmar-estado';
import { motivoParaConferir } from './pix-a-confirmar-texto';
import styles from './financeiro.module.css';

export type LinhaPix = {
  linhaId: string; revisao: number; tipo: 'PRONTO' | 'CONFERIR';
  parcelaId: string; numeroParcela: number; totalParcelas: number;
  cliente: string; festa: string; dataEvento: string | null;
  valorCentavos: number; vencimento: string; evidencias: string[]; cobrancaEstado: string;
  sugestao: { valorCentavos: number; taxaCentavos: number; pagoEm: string } | null;
};
type Acao = 'confirmar' | 'ja-conferi';
type Leitura = { linhas: LinhaPix[]; mais: boolean };

const ROTA = '/api/admin/financeiro/pix-a-confirmar';
const PAGINAS = 10;
const dia = (data: string) => dataApresentacao(data.slice(0, 10));
const diaCurto = (data: string) => dia(data).slice(0, 5);

function identificacao(l: LinhaPix) {
  return [l.festa, l.dataEvento ? dia(l.dataEvento) : null, `Parcela ${l.numeroParcela} de ${l.totalParcelas}`].filter(Boolean).join(' · ');
}

/** Lê todas as páginas (até PAGINAS), para o selo da tabela valer em todas as parcelas. null = falha de leitura. */
async function buscarLinhas(): Promise<Leitura | null> {
  try {
    const linhas = new Map<string, LinhaPix>();
    let depois: string | null = null;
    for (let pagina = 0; pagina < PAGINAS; pagina += 1) {
      const resposta = await adminFetch(`${ROTA}?limite=100${depois ? `&depois=${encodeURIComponent(depois)}` : ''}`);
      const corpo: { ok?: boolean; data?: { linhas: LinhaPix[]; proximo: string | null } } = await resposta.json();
      if (!corpo.ok || !corpo.data) return null;
      for (const l of corpo.data.linhas) linhas.set(l.linhaId, l);
      depois = corpo.data.proximo;
      if (!depois) break;
    }
    return { linhas: [...linhas.values()], mais: Boolean(depois) };
  } catch {
    return null;
  }
}

/**
 * Diálogo modal: foco inicial no primeiro botão, Tab preso dentro, Escape fecha e o foco volta ao botão de origem. Sem
 * isso, o teclado alcançaria um "Já conferi" (que grava na hora) atrás do véu.
 */
function DialogoPix({ papel, titulo, ocupado = false, aoFechar, aoEnviar, children }: {
  papel: 'dialog' | 'alertdialog'; titulo: string; ocupado?: boolean; aoFechar: () => void; aoEnviar: () => void; children: ReactNode;
}) {
  const caixa = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const origem = document.activeElement;
    caixa.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => { if (origem instanceof HTMLElement && origem.isConnected) origem.focus(); };
  }, []);
  useEffect(() => {
    const tecla = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape' && !ocupado) { aoFechar(); return; }
      if (evento.key !== 'Tab' || !caixa.current) return;
      const botoes = [...caixa.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      const atual = botoes.findIndex((b) => b === document.activeElement);
      evento.preventDefault();
      if (botoes.length) botoes[(atual + (evento.shiftKey ? -1 : 1) + botoes.length) % botoes.length]?.focus();
    };
    document.addEventListener('keydown', tecla);
    return () => document.removeEventListener('keydown', tecla);
  }, [aoFechar, ocupado]);
  return <div className={styles.dialogo}>
    <form ref={caixa} role={papel} aria-modal="true" aria-labelledby="pix-dialogo-titulo" aria-busy={ocupado}
      onSubmit={(evento) => { evento.preventDefault(); if (!ocupado) aoEnviar(); }}>
      <h2 id="pix-dialogo-titulo">{titulo}</h2>
      {children}
    </form>
  </div>;
}

/**
 * C2: faixa "Pix a confirmar" do Contas a receber (mockup aprovado em 21/12/2026). Aparece só quando há linhas. "Pronto
 * para confirmar" abre um diálogo de um passo, sem campos; "Precisa conferir" só oferece "Já conferi". O servidor consulta
 * o Asaas de novo no clique: se algo mudou, nada é registrado e a linha desce para "Precisa conferir".
 * `selecionada` (parcelaId) vem do botão "Confirmar" da tabela; `aoLinhas` devolve as parcelas com linha aberta (selo).
 */
export function PixAConfirmar({ selecionada, aoSelecionar, aoMudar, aoLinhas }: {
  selecionada: string | null;
  aoSelecionar: (parcelaId: string | null) => void;
  /** Relê as contas a receber; false = a leitura falhou (a tela já avisa). */
  aoMudar: () => Promise<boolean>;
  aoLinhas: (linhas: LinhaPix[]) => void;
}) {
  const [linhas, setLinhas] = useState<LinhaPix[]>([]);
  const [mais, setMais] = useState(false);
  const [falha, setFalha] = useState(false);
  const [emCurso, setEmCurso] = useState<Acao | null>(null);
  const [recusa, setRecusa] = useState<{ titulo: string; texto: string } | null>(null);
  const [aviso, setAviso] = useState('');
  const ocupado = emCurso !== null;

  const aplicar = useCallback((leitura: Leitura | null) => {
    // Falha de leitura: some a faixa e o selo da tabela (não fica botão que não abre nada) e a tela avisa.
    const novas = leitura?.linhas ?? [];
    setFalha(!leitura);
    setLinhas(novas);
    setMais(Boolean(leitura?.mais));
    aoLinhas(novas);
  }, [aoLinhas]);
  const [leituras] = useState(criarUltimaLeitura);
  const ler = useCallback(async () => {
    const valendo = leituras.comecar();
    const r = await buscarLinhas();
    if (valendo()) aplicar(r);
  }, [aplicar, leituras]);

  useEffect(() => {
    leituras.montar();
    const valendo = leituras.comecar();
    void buscarLinhas().then((r) => { if (valendo()) aplicar(r); });
    // Desmontada, a faixa não publica mais em aoLinhas: nem a leitura em curso, nem a que resolver() começar depois.
    return () => leituras.encerrar();
  }, [aplicar, leituras]);

  const alvo = selecionada ? linhas.find((l) => l.parcelaId === selecionada && l.tipo === 'PRONTO' && l.sugestao) ?? null : null;
  const fechar = useCallback(() => aoSelecionar(null), [aoSelecionar]);
  const fecharRecusa = useCallback(() => setRecusa(null), []);

  async function resolver(l: LinhaPix, acao: Acao) {
    if (emCurso) return;
    const titulo = acao === 'confirmar' ? 'Não foi possível confirmar agora' : 'Não foi possível tirar o aviso agora';
    setEmCurso(acao); setAviso('');
    try {
      const resposta = await adminFetch(ROTA, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acao, linhaId: l.linhaId, revisao: l.revisao }) });
      const json = await resposta.json();
      if (acao === 'confirmar') aoSelecionar(null);
      if (!json.ok) setRecusa({ titulo, texto: json.erro ?? 'Atualize a página e confira antes de repetir.' });
      else setAviso(acao === 'confirmar' ? 'Recebimento confirmado.' : 'Aviso retirado da lista.');
      // A tabela primeiro: quando a linha sai da faixa, a parcela já está com o saldo novo (ou com as ações travadas).
      const atualizou = await aoMudar();
      if (json.ok && acao === 'confirmar' && atualizou) setAviso('Recebimento confirmado. A parcela já aparece como paga.');
      await ler();
    } catch {
      if (acao === 'confirmar') aoSelecionar(null);
      setRecusa({ titulo, texto: 'Não foi possível falar com o servidor. Confira a parcela antes de repetir.' });
      // A resposta se perdeu, mas pode ter gravado: relê a tabela e a faixa antes de liberar as ações.
      await aoMudar();
      await ler();
    } finally {
      setEmCurso(null);
    }
  }

  return <>
    {falha && <p className={styles.erro} role="alert">Não foi possível carregar os Pix a confirmar. <button className={styles.acao} type="button" onClick={() => void ler()}>Tentar novamente</button></p>}
    {/* Fora da faixa: continua visível quando o último Pix da lista é confirmado. */}
    {aviso && <p className={styles.sucesso} role="status">{aviso}</p>}
    {linhas.length > 0 && <section className={styles.pixFaixa} aria-labelledby="pix-a-confirmar-titulo">
      <h2 id="pix-a-confirmar-titulo">Pix a confirmar ({linhas.length}{mais ? '+' : ''})</h2>
      <p className={styles.vazio}>{linhas.every((l) => l.tipo === 'PRONTO')
        ? 'O Asaas avisou que estes Pix entraram. Confira e confirme para dar baixa na parcela.'
        : 'O Asaas mostrou movimento nestes Pix. Confirme os que estão prontos e confira os outros no Asaas.'}</p>
      <ul className={styles.pixLista}>{linhas.map((l) => <li key={l.linhaId} data-tipo={l.tipo}>
        <div className={styles.pixQuem}>
          <strong>{l.cliente}</strong>
          <span>{identificacao(l)}</span>
          <em className={styles.pixSelo} data-tipo={l.tipo}>{l.tipo === 'PRONTO' ? 'Pronto para confirmar' : 'Precisa conferir'}</em>
        </div>
        {l.tipo === 'CONFERIR' && <p className={styles.pixMotivo}>{motivoParaConferir(l.evidencias, l.cobrancaEstado)}</p>}
        <div className={styles.pixValor}>
          {l.tipo === 'PRONTO' && l.sugestao
            ? <><strong>{reaisDe(l.sugestao.valorCentavos)}</strong><span>Pago em {diaCurto(l.sugestao.pagoEm)} · tarifa {reaisDe(l.sugestao.taxaCentavos)} · líquido {reaisDe(l.sugestao.valorCentavos - l.sugestao.taxaCentavos)}</span></>
            : <><strong>{reaisDe(l.valorCentavos)}</strong><span>Vencimento {diaCurto(l.vencimento)}</span></>}
        </div>
        {l.tipo === 'PRONTO' && l.sugestao
          ? <button className={styles.acao} type="button" disabled={ocupado} onClick={() => aoSelecionar(l.parcelaId)}>Confirmar recebimento</button>
          : <button className={styles.acao} type="button" disabled={ocupado} onClick={() => void resolver(l, 'ja-conferi')}>Já conferi</button>}
      </li>)}</ul>
      {mais && <p className={styles.vazio}>Há mais Pix além destes. Os próximos aparecem conforme você resolve os da lista.</p>}
      {linhas.some((l) => l.tipo === 'CONFERIR') && <p className={styles.vazio}>&quot;Já conferi&quot; só tira o aviso da lista. Se o dinheiro realmente entrou, registre o recebimento na parcela, como hoje.</p>}
    </section>}
    {!recusa && alvo && alvo.sugestao && <DialogoPix papel="dialog" titulo="Confirmar este Pix?" ocupado={ocupado} aoFechar={fechar} aoEnviar={() => void resolver(alvo, 'confirmar')}>
      <p>{alvo.cliente} · {alvo.festa} · Parcela {alvo.numeroParcela} de {alvo.totalParcelas}</p>
      <dl className={styles.pixResumo}>
        <div><dt>Valor pago</dt><dd>{reaisDe(alvo.sugestao.valorCentavos)}</dd></div>
        <div><dt>Data do pagamento</dt><dd>{dia(alvo.sugestao.pagoEm)}</dd></div>
        <div><dt>Tarifa do Asaas</dt><dd>{reaisDe(alvo.sugestao.taxaCentavos)}</dd></div>
        <div><dt>Entra na sua conta</dt><dd>{reaisDe(alvo.sugestao.valorCentavos - alvo.sugestao.taxaCentavos)}</dd></div>
      </dl>
      <p className={styles.vazio}>O iA.Fest consulta o Asaas de novo neste momento. Se algo mudou (devolução, valor), ele não dá baixa e avisa.</p>
      <div className={styles.acoes}>
        <button className={styles.voltar} type="button" onClick={fechar} disabled={ocupado}>Voltar</button>
        <AdminPrimaryButton type="submit" disabled={ocupado}>{emCurso === 'confirmar' ? 'Confirmando…' : 'Confirmar'}</AdminPrimaryButton>
      </div>
    </DialogoPix>}
    {recusa && <DialogoPix papel="alertdialog" titulo={recusa.titulo} aoFechar={fecharRecusa} aoEnviar={fecharRecusa}>
      <p>{recusa.texto}</p>
      <div className={styles.acoes}><AdminPrimaryButton type="submit">Entendi</AdminPrimaryButton></div>
    </DialogoPix>}
  </>;
}
