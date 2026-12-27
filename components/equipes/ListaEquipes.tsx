'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { erroHumano } from '@/lib/festas/ux';
import base from '@/components/festas/festa.module.css';
import styles from './equipes.module.css';

/**
 * Página Equipes (M02-F1b): próximas festas da empresa e a situação da equipe de cada uma (GET /api/admin/equipe/festas).
 * Só leitura, nada de dinheiro. A linha inteira abre a festa direto na aba Equipe (/admin/festas/<id>?aba=equipe), que
 * continua sendo a tela onde a equipe é montada. A resposta fica presa aos filtros que a pediram.
 * M02-F1c.2: com a regra de equipe do pacote, cada festa traz a equipe sugerida (só quantidades). Faltando vaga pela regra,
 * aparece o selo "Sugestão a aplicar" (também nas festas completas) e ela entra no filtro de pendências; o servidor
 * calcula isso antes do filtro e do teto de 300.
 * M02-F1c.5: abaixo da lista, também quando ela está vazia, avisa quantas festas há depois do período e oferece esticar o "Até".
 */
type Festa = {
  festaId: string; data: string | null; horaInicio: string | null; horaFim: string | null; estabelecimento: string | null; salao: string | null;
  pacote: string | null; convidados: number | null; nome: string;
  situacao: 'SEM_EQUIPE' | 'FALTAM' | 'COMPLETA'; rotulo: string; cobertura: string | null; aRever: boolean;
  /** Equipe sugerida pela regra do pacote: null sem regra aplicável (ou banco sem a regra). */
  /** r2 (P2-4 do Astra): sugeridas = o que a regra pede; faltam = o que dá para criar; ajustar = o que depende de ajustar a folga. */
  sugestao?: { sugeridas: number; faltam: number; ajustar?: number } | null;
};
/**
 * Texto curto da sugestão na linha: "Sem equipe" diz quantas pessoas a regra sugere; nas outras, quantas vagas faltam. r2 (P2-4 do
 * Astra): o que não dá para criar sem ajustar a folga da regra aparece à parte, e a festa continua nas pendências por isso.
 */
export function textoSugestao(f: Pick<Festa, 'situacao' | 'sugestao'>) {
  const s = f.sugestao;
  const ajustar = s?.ajustar ?? 0;
  if (!s || (!s.faltam && !ajustar)) return null;
  const partes: string[] = [];
  if (f.situacao === 'SEM_EQUIPE') partes.push(`Equipe sugerida: ${s.sugeridas} ${s.sugeridas === 1 ? 'pessoa' : 'pessoas'}`);
  else if (s.faltam) partes.push(s.faltam === 1 ? 'A regra pede mais 1 vaga' : `A regra pede mais ${s.faltam} vagas`);
  if (ajustar) partes.push(ajustar === 1 ? '1 vaga depende de ajustar a folga na regra' : `${ajustar} vagas dependem de ajustar a folga na regra`);
  return partes.join(' · ');
}
/** Selo da linha: há vagas para criar (sugestão a aplicar) ou só o que depende de ajustar a folga da regra. */
export function seloSugestao(f: Pick<Festa, 'situacao' | 'sugestao'>) {
  if (!textoSugestao(f)) return null;
  return soAjuste(f) ? 'Ajustar a folga da regra' : 'Sugestão a aplicar';
}
/** Só falta o que depende de corrigir a folga: é alerta (laranja). Havendo o que criar, é sugestão (violeta), nada está errado. */
export const soAjuste = (f: Pick<Festa, 'sugestao'>) => !f.sugestao?.faltam && !!f.sugestao?.ajustar;
/** Festas depois do fim do período: só quantas e a data da próxima. null (ou ausente) quando não há. */
type Depois = { festas: number; proxima: string } | null;
type Resposta = { periodo: { de: string; ate: string; ajustado: boolean }; limitada: boolean; festas: Festa[]; depois?: Depois };
/** `podeTentar`: falso nos erros que repetir o pedido não resolve (400 de período e 403 de permissão). */
type Lido = { chave: string; dados: Resposta | null; mensagem: string; podeTentar: boolean };

const MSG_SEM_ACESSO = 'Você não tem acesso para ver as equipes. Peça ajuda à Gestão.';
const MSG_CORRIGIR_DATAS = 'Período inválido. Corrija as datas De e Até para ver as festas.';

const diaBr = (d: string) => d.split('-').reverse().join('/');
/** Teto do período no servidor (DIAS_MAXIMO em lib/equipe/lista-festas.ts; o teste confere que são iguais). */
export const TETO_DIAS = 180;
/**
 * Aviso das festas depois do período. `ate`: data que o botão põe no "Até"; null quando a próxima passa do teto contado a partir
 * do "De", e aí o texto pede para mudar as datas. Com o filtro ligado, diz que a conta é de todas as festas, não de pendências.
 */
export function avisoDepois(periodo: { de: string; ate: string }, depois: Depois | undefined, soIncompletas: boolean) {
  if (!depois) return null;
  const { festas, proxima } = depois;
  const partes = [festas === 1 ? `Há 1 festa depois de ${diaBr(periodo.ate)}, em ${diaBr(proxima)}.`
    : `Há ${festas} festas depois de ${diaBr(periodo.ate)}. A próxima é em ${diaBr(proxima)}.`];
  if (soIncompletas) partes.push('Esta conta inclui todas as festas, não só as do filtro.');
  const cabe = Date.parse(proxima + 'T12:00:00Z') - Date.parse(periodo.de + 'T12:00:00Z') <= TETO_DIAS * 86_400_000;
  if (!cabe) partes.push(`Para ver essa festa, mude o De e o Até para perto dela: a lista mostra até ${TETO_DIAS} dias por vez.`);
  return { texto: partes.join(' '), ate: cabe ? proxima : null };
}
function quando(f: Festa) {
  if (!f.data) return 'Data não informada';
  const semana = new Date(f.data + 'T12:00:00Z').toLocaleDateString('pt-BR', { weekday: 'short', timeZone: 'UTC' });
  const horario = f.horaInicio && f.horaFim ? `${f.horaInicio}–${f.horaFim}` : f.horaInicio ?? 'horário não informado';
  return `${semana} ${diaBr(f.data)} · ${horario}`;
}
const onde = (f: Festa) => [f.estabelecimento, f.salao].filter(Boolean).join(' · ') || 'Unidade não informada';
const oque = (f: Festa) => [f.pacote ? `Pacote ${f.pacote}` : 'Pacote não informado', f.convidados === null ? 'convidados não informados' : `${f.convidados} convidados`].join(' · ');

async function ler(chave: string): Promise<Omit<Lido, 'chave'>> {
  try {
    const r = await adminFetch(`/api/admin/equipe/festas${chave ? `?${chave}` : ''}`, { cache: 'no-store' });
    const corpo = await r.json().catch(() => null);
    if (!r.ok || !corpo?.ok || !Array.isArray(corpo?.data?.festas)) {
      const erro = typeof corpo?.erro === 'string' ? corpo.erro : '';
      // 400 (período) e 403 (permissão): tentar de novo não resolve; o aviso diz o que fazer.
      if (r.status === 400) return { dados: null, mensagem: MSG_CORRIGIR_DATAS, podeTentar: false };
      if (r.status === 403) {
        const humano = erroHumano(erro || 'FESTA_');
        return { dados: null, mensagem: /fazer esta alteração/.test(humano) ? MSG_SEM_ACESSO : humano, podeTentar: false };
      }
      return { dados: null, mensagem: erro || 'Não foi possível carregar as festas.', podeTentar: true };
    }
    return { dados: corpo.data as Resposta, mensagem: '', podeTentar: false };
  } catch {
    return { dados: null, mensagem: 'Não foi possível carregar as festas. Confira a conexão.', podeTentar: true };
  }
}

/** comAplicativo: a chave do aplicativo do freelancer está ligada; sem ela, o texto não fala de um acesso que não existe. */
export default function ListaEquipes({ comAplicativo = false }: { comAplicativo?: boolean }) {
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const [soIncompletas, setSoIncompletas] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [lido, setLido] = useState<Lido | null>(null);
  // Período que a lista está usando (o último que o servidor devolveu): preenche De e Até enquanto a pessoa não escolhe.
  const [usado, setUsado] = useState<{ de: string; ate: string } | null>(null);

  const filtros = useRef<HTMLElement>(null);

  const q = new URLSearchParams();
  if (de) q.set('de', de);
  if (ate) q.set('ate', ate);
  if (soIncompletas) q.set('incompletas', '1');
  const chave = q.toString();
  const pedido = `${chave}#${tentativa}`;

  useEffect(() => {
    let ativo = true;
    void ler(chave).then((r) => {
      if (!ativo) return;
      setLido({ chave: pedido, ...r });
      if (r.dados) setUsado({ de: r.dados.periodo.de, ate: r.dados.periodo.ate });
    });
    return () => { ativo = false; };
  }, [chave, pedido]);

  const atual = lido?.chave === pedido ? lido : null;
  const dados = atual?.dados ?? null;
  // Mudar uma das datas fixa a outra na data que está na tela, para o pedido usar exatamente o que a pessoa vê.
  const mudarDe = (v: string) => { setDe(v); if (v && !ate && usado) setAte(usado.ate); };
  const mudarAte = (v: string) => { setAte(v); if (v && !de && usado) setDe(usado.de); };

  const aviso = dados ? avisoDepois(dados.periodo, dados.depois, soIncompletas) : null;
  // O botão some enquanto a lista recarrega: o foco vai para os filtros, onde o "Até" mudou, para o teclado não se perder.
  const mostrarAte = (v: string) => { mudarAte(v); filtros.current?.focus(); };

  return <main className={base.page} data-pagina-equipes="">
    <h1>Equipes</h1>
    <p>Próximas festas e como está a equipe de cada uma. Abra uma festa para ver ou montar a equipe.</p>
    <div className={styles.atalhos}>
      <div>
        <Link className={base.button} href="/admin/equipes/profissionais" data-link-profissionais="">Profissionais</Link>
        <p>{comAplicativo ? 'Quem trabalha nas suas festas e o acesso de cada pessoa ao aplicativo.' : 'Quem trabalha nas suas festas e os dados de cada pessoa.'}</p>
      </div>
      <div>
        <Link className={base.button} href="/admin/equipes/regra" data-link-regra="">Regra de equipe por pacote</Link>
        <p>Quantas pessoas de cada função cada pacote pede, por número de convidados.</p>
      </div>
    </div>
    <section ref={filtros} tabIndex={-1} className={base.card} aria-label="Filtros">
      <div className={styles.filtros}>
        <label>De
          <input type="date" value={de || usado?.de || ''} onChange={(e) => mudarDe(e.target.value)} />
        </label>
        <label>Até
          <input type="date" value={ate || usado?.ate || ''} onChange={(e) => mudarAte(e.target.value)} />
        </label>
        <label className={styles.marcar}>
          <input type="checkbox" checked={soIncompletas} onChange={(e) => setSoIncompletas(e.target.checked)} />
          Só incompletas, a rever ou com sugestão a aplicar
        </label>
      </div>
      {dados && <p className={styles.periodo} role="status">
        Festas de {diaBr(dados.periodo.de)} a {diaBr(dados.periodo.ate)}.
        {dados.periodo.ajustado && ' O período foi limitado a 180 dias.'}
      </p>}
    </section>
    {!atual && <p role="status">Carregando as festas…</p>}
    {atual && !dados && <div className={base.warning} role="alert">
      <p>{atual.mensagem}</p>
      {atual.podeTentar && <button type="button" className={styles.tentar} onClick={() => setTentativa((n) => n + 1)}>Tentar de novo</button>}
    </div>}
    {dados && dados.festas.length === 0 && <p>{soIncompletas ? 'Nenhuma festa incompleta, a rever ou com sugestão a aplicar neste período.' : 'Nenhuma festa neste período.'}</p>}
    {dados && dados.festas.length > 0 && <ul className={styles.lista} data-lista-equipes="">
      {dados.festas.map((f) => <li key={f.festaId} className={styles.item}>
        <Link className={styles.linha} href={`/admin/festas/${f.festaId}?aba=equipe`} data-situacao={f.situacao} data-a-rever={f.aRever ? '' : undefined}>
          <span>
            <span className={styles.nome}>{f.nome}</span>
            <span className={styles.detalhe}>{quando(f)}</span>
            <span className={styles.detalhe}>{onde(f)}</span>
            <span className={styles.detalhe}>{oque(f)}</span>
          </span>
          <span className={styles.situacao}>
            <span className={[styles.selo, f.situacao === 'COMPLETA' ? styles.completa : styles.alerta].join(' ')}>{f.rotulo}</span>
            {f.aRever && <span className={[styles.selo, styles.alerta].join(' ')}>A rever</span>}
            {seloSugestao(f) && <span className={[styles.selo, soAjuste(f) ? styles.alerta : styles.sugestao].join(' ')} data-sugestao="">{seloSugestao(f)}</span>}
            {textoSugestao(f) && <span className={styles.cobertura}>{textoSugestao(f)}</span>}
            {f.cobertura && <span className={styles.cobertura}>{f.cobertura}</span>}
          </span>
        </Link>
      </li>)}
    </ul>}
    {dados?.limitada && <p>Mostrando as primeiras 300 festas do período. Escolha um período menor para ver as demais.</p>}
    {aviso && <div className={styles.depois} data-festas-depois="">
      <p>{aviso.texto}</p>
      {aviso.ate && <button type="button" onClick={() => mostrarAte(aviso.ate!)}>Mostrar até {diaBr(aviso.ate)}</button>}
    </div>}
  </main>;
}
