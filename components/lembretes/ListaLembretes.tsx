'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { MOTIVOS, diaBr, reais } from '@/lib/lembretes/textos';
import type { ListaLembretes as Lista, LembreteDaTela } from '@/lib/lembretes/servico';
import styles from './lembretes.module.css';

/**
 * Lembretes (fatia 1a): quem lembrar nos próximos 30 dias, com o texto pronto para copiar, e quem não deve ser lembrado
 * agora, com o motivo. O sistema não envia nada nesta fatia, e a tela diz isso.
 */
type Lido = { dados: Lista | null; erro: string; podeTentar: boolean };
type Aba = 'livres' | 'impedidas';

const plural = (n: number, um: string, mais: string) => `${n} ${n === 1 ? um : mais}`;
/** "Hoje, terça-feira, 05/01" ou "Quarta-feira, 06/01". */
export function rotuloDoDia(dia: string, hoje: string) {
  const semana = new Date(`${dia}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'UTC' });
  return `${dia === hoje ? `Hoje, ${semana}` : semana[0].toUpperCase() + semana.slice(1)}, ${diaBr(dia).slice(0, 5)}`;
}
export function detalheDoLembrete(l: LembreteDaTela) {
  if (l.festa) {
    const horario = l.festa.inicio && l.festa.fim ? `, das ${l.festa.inicio} às ${l.festa.fim}` : '';
    return `${l.tipo === 'FESTA_SEGUNDA' && l.temPrimeiro ? 'Segundo pedido de confirmação' : 'Confirmação'} da festa de ${diaBr(l.festa.data)}${horario}`;
  }
  const nomes = l.parcelas.map((p) => `${p.numero} de ${p.total}`);
  const soma = l.parcelas.reduce((s, p) => s + p.saldoCentavos, 0);
  // Cancelada vem sem saldo: não mostra valor.
  return `${nomes.length === 1 ? `Parcela ${nomes[0]}` : `Parcelas ${nomes.join(' e ')}`}${soma > 0 ? `, ${reais(soma)}` : ''}, vence em ${diaBr(l.vencimento!)}`;
}
/** Quando não mandar, e por que a mensagem está num dia diferente do que a regra pediria. */
export function notasDaLinha(l: LembreteDaTela): string[] {
  if (l.motivo) return [];
  const notas: string[] = [];
  if (l.tipo === 'FESTA_SEGUNDA') notas.push(l.temPrimeiro ? 'Só mande se a família não respondeu à primeira.' : 'Se a família já confirmou, não precisa mandar.');
  if (l.previsto) notas.push(l.envio < l.previsto ? 'Antecipado por causa do fim de semana.' : 'Passou para este dia para respeitar o limite de mensagens.');
  return notas;
}
/** 5511955000001 → (11) 95500-0001; formato desconhecido aparece como está. */
export function telefoneBr(d: string) {
  const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(d);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : d;
}
const TEXTO_PIX: Record<Lista['pix'], string> = {
  LIGADO: 'O Pix gerado na Área da Família aparece sozinho em Contas a receber. Depois que alguém confirma lá, a parcela sai desta lista.',
  SO_ANTIGOS: 'O sistema só acompanha os Pix já gerados pelo Asaas. Os outros pagamentos precisam ser registrados antes de mandar um lembrete.',
  DESLIGADO: 'Sua conta do Asaas não está ligada, então o sistema não percebe o Pix sozinho. Registre os pagamentos antes de mandar um lembrete.',
};
/** A tela aberta por horas não pode oferecer a cobrança de quem já pagou: relê ao voltar para a aba e a cada 5 minutos. */
const RELER_MS = 5 * 60_000;
const RELER_AO_VOLTAR_MS = 30_000;
export function atalho(l: LembreteDaTela): { href: string; rotulo: string } | null {
  if (!l.motivo) return null;
  const contrato = l.festa?.contratoId ?? l.parcelas[0]?.contratoId;
  switch (MOTIVOS[l.motivo].destino) {
    case 'FINANCEIRO': return { href: '/admin/financeiro/contas-receber', rotulo: 'Abrir Contas a receber' };
    case 'CLIENTE': return { href: `/clientes/${l.clienteId}`, rotulo: 'Abrir cadastro' };
    case 'CONTRATO': return { href: `/admin/contratos?contratoId=${contrato}`, rotulo: 'Abrir contrato' };
    case 'FESTA': return l.festa ? { href: `/admin/festas/${l.festa.festaId}`, rotulo: 'Abrir festa' } : null;
    default: return null;
  }
}

async function ler(): Promise<Lido> {
  try {
    const r = await adminFetch('/api/admin/lembretes', { cache: 'no-store' });
    const corpo = await r.json().catch(() => null);
    if (r.ok && corpo?.ok && Array.isArray(corpo.data?.livres)) return { dados: corpo.data as Lista, erro: '', podeTentar: false };
    if (r.status === 403) return { dados: null, erro: 'Você não tem acesso aos valores desta empresa. Peça ajuda à Gestão.', podeTentar: false };
    return { dados: null, erro: 'Não foi possível carregar os lembretes.', podeTentar: true };
  } catch {
    return { dados: null, erro: 'Não foi possível carregar os lembretes. Confira a conexão.', podeTentar: true };
  }
}

export default function ListaLembretes() {
  const [lido, setLido] = useState<Lido | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const [aba, setAba] = useState<Aba>('livres');
  const [aberta, setAberta] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ chave: string; texto: string } | null>(null);
  const abas = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let vivo = true, lendo = false, lidoEm = 0;
    const atualizar = async () => {
      if (lendo) return;
      lendo = true;
      const r = await ler();
      lendo = false;
      lidoEm = Date.now();
      // Releitura que falhou não apaga a lista: fica na tela, com o aviso e sem poder copiar até ler de novo.
      if (vivo) setLido((antes) => (r.podeTentar && antes?.dados ? { ...r, dados: antes.dados, erro: 'Não foi possível atualizar. A lista pode estar desatualizada.' } : r));
    };
    const voltou = () => { if (document.visibilityState === 'visible' && Date.now() - lidoEm > RELER_AO_VOLTAR_MS) void atualizar(); };
    void atualizar();
    const relogio = setInterval(() => { if (document.visibilityState === 'visible') void atualizar(); }, RELER_MS);
    document.addEventListener('visibilitychange', voltou);
    window.addEventListener('focus', voltou);
    return () => { vivo = false; clearInterval(relogio); document.removeEventListener('visibilitychange', voltou); window.removeEventListener('focus', voltou); };
  }, [tentativa]);

  async function copiar(l: LembreteDaTela) {
    try {
      setAviso(null); // Esvazia antes: copiar a mesma linha de novo também é anunciado.
      await navigator.clipboard.writeText(l.texto ?? '');
      setAviso({ chave: l.chave, texto: `Texto de ${l.familia} copiado. Cole na conversa da família.` });
    } catch {
      setAberta(l.chave);
      setAviso({ chave: l.chave, texto: 'Não foi possível copiar. Selecione o texto e copie.' });
    }
  }
  // Com a lista na tela, tentar de novo não a apaga: se falhar outra vez, ela continua lá, ainda sem copiar.
  function tentarDeNovo() {
    setLido((antes) => (antes?.dados ? { ...antes, erro: 'Atualizando a lista…' } : null));
    setTentativa((n) => n + 1);
  }
  function trocar(nova: Aba) { setAba(nova); setAviso(null); }

  const dados = lido?.dados;
  const lista = dados ? dados[aba] : [];
  const dias = [...new Set(lista.map((l) => l.envio))];
  const familias = new Set(dados?.livres.map((l) => l.clienteId)).size;

  return <main className={styles.pagina}>
    <h1>Lembretes</h1>
    {/* Região viva única e sempre presente: o leitor de tela anuncia a cópia; na linha, o mesmo aviso é só visual. */}
    <p className={styles.oculto} role="status">{aviso?.texto ?? ''}</p>
    <p className={styles.intro}>Quem lembrar nos próximos 30 dias. O sistema ainda não envia: copie o texto e mande pelo WhatsApp do buffet.</p>
    {!lido && <p className={styles.vazio} role="status">Carregando os lembretes…</p>}
    {lido?.erro && <div className={styles.aviso} role="alert"><p>{lido.erro}</p>
      {lido.podeTentar && <button type="button" onClick={tentarDeNovo}>Tentar de novo</button>}</div>}
    {dados && <>
      <p className={styles.resumo}>{dados.livres.length
        ? `${plural(dados.livres.length, 'mensagem', 'mensagens')} para ${plural(familias, 'família', 'famílias')}, de ${diaBr(dados.inicio)} a ${diaBr(dados.fim)}.`
        : `Nenhuma mensagem de ${diaBr(dados.inicio)} a ${diaBr(dados.fim)}.`}</p>
      {dados.vencidas.quantidade > 0 && <div className={styles.aviso}>
        <p><b>{plural(dados.vencidas.quantidade, 'parcela já venceu', 'parcelas já venceram')}, {reais(dados.vencidas.totalCentavos)}.</b> {dados.vencidas.quantidade === 1 ? 'Ela não entra nesta lista. Confira se já foi paga antes de falar com a família.' : 'Elas não entram nesta lista. Confira se alguma já foi paga antes de falar com a família.'}</p>
        <Link href="/admin/financeiro/contas-receber">Ver parcelas</Link></div>}
      <p className={styles.pix}>{TEXTO_PIX[dados.pix]}</p>
      <section className={styles.card}>
        <div ref={abas} className={styles.abas} role="tablist" aria-label="Lembretes" onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          const nova: Aba = aba === 'livres' ? 'impedidas' : 'livres';
          trocar(nova);
          abas.current?.querySelector<HTMLButtonElement>(`#aba-${nova}`)?.focus();
        }}>
          {([['livres', 'Para lembrar'], ['impedidas', 'Não lembrar agora']] as const).map(([id, rotulo]) =>
            <button key={id} id={`aba-${id}`} type="button" role="tab" aria-selected={aba === id} aria-controls="lembretes-lista" tabIndex={aba === id ? 0 : -1} onClick={() => trocar(id)}>{rotulo} ({dados[id].length})</button>)}
        </div>
        <div id="lembretes-lista" role="tabpanel" aria-labelledby={`aba-${aba}`}>
          {!lista.length && <p className={styles.vazio}>{aba === 'livres' ? 'Nenhuma família para lembrar neste período.' : 'Nenhuma família com impedimento neste período.'}</p>}
          {dias.map((dia) => <section key={dia} aria-label={rotuloDoDia(dia, dados.hoje)}>
            <h2 className={styles.dia}>{rotuloDoDia(dia, dados.hoje)}</h2>
            <ul className={styles.linhas}>{lista.filter((l) => l.envio === dia).map((l) => {
              const ir = atalho(l), mostra = aberta === l.chave;
              return <li key={l.chave}>
                <div className={styles.quem}><strong>{l.familia}</strong><p>{detalheDoLembrete(l)}</p>
                  {!l.motivo && l.telefone && <p>WhatsApp {telefoneBr(l.telefone)}</p>}
                  {notasDaLinha(l).map((n) => <p key={n}>{n}</p>)}
                  {l.motivo && <><p className={styles.motivo}>{MOTIVOS[l.motivo].titulo}</p><p>{MOTIVOS[l.motivo].acao}</p></>}</div>
                <div className={styles.botoes}>
                  {l.texto && <><button type="button" className={styles.leve} aria-expanded={mostra} onClick={() => setAberta(mostra ? null : l.chave)}>{mostra ? 'Fechar texto' : 'Ver texto'}</button>
                    <button type="button" disabled={Boolean(lido?.erro)} aria-describedby={lido?.erro ? `parado-${l.chave}` : undefined} onClick={() => void copiar(l)}>Copiar texto</button></>}
                  {ir && <Link href={ir.href}>{ir.rotulo}</Link>}
                </div>
                {l.texto && lido?.erro && <p id={`parado-${l.chave}`} className={styles.parado}>Atualize a lista para poder copiar.</p>}
                {mostra && l.texto && <p className={styles.texto}>{l.texto}</p>}
                {aviso?.chave === l.chave && <p className={styles.copiado}>{aviso.texto}</p>}
              </li>;
            })}</ul>
          </section>)}
        </div>
      </section>
    </>}
  </main>;
}
