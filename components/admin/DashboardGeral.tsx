'use client';
import { ResumoComercial } from './marketing/FilaComercial';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { adminFetch } from '@/lib/http/admin-fetch';
import { VERSAO_RESUMO_FINANCEIRO, cabecalhoVersaoFinanceira, reaisDe } from '@/lib/financeiro/calculos';
import styles from './dashboard.module.css';
import InteligenciaCard from './InteligenciaCard';
import { MarcaEmpresa, useLogoEmpresaAtiva } from './LogoEmpresa';
import { ROTULO_SINAL_AGUARDANDO, useSinaisAguardando } from './SinaisAguardando';
import { ROTULO_RESERVAS_VENCENDO, detalheReservasVencendo, useReservasVencendo } from './ReservasVencendo';

type Festa = { id: string; contratoId?: string; versaoId?: string | null; data: string; cliente: string; pacote: string; convidados: number; status: string; hora: string };
function destinoFesta(festa: Festa) {
  return festa.contratoId ? `/admin/contratos?contratoId=${festa.contratoId}${festa.versaoId ? `&versaoId=${festa.versaoId}` : ''}#documentacao` : `/admin/festas/${festa.id}`;
}
type Atencao = { tom: 'alerta' | 'aviso'; titulo: string; detalhe: string; href: string };
export type PainelDashboard = {
  empresa: string;
  hoje: string;
  /** false quando o plano não inclui contas a pagar; ausente nas amostras = incluído. */
  financeiroCompleto?: boolean;
  numeros: { recebidoMesCentavos: number; aReceberCentavos: number; aPagarCentavos: number; aPagar30DiasCentavos: number; emAtrasoReceberCentavos: number; emAtrasoPagarCentavos: number; movimentoPeriodoCentavos: number | null; versao?: number };
  /** P2: saldo só com abertura; ausente nas amostras e sem plano completo. */
  caixa?: { saldoCentavos: number | null; abertura: { dataBase: string } | null; pendencias: { quantidade: number; centavos: number } } | null;
  agenda: Festa[];
  proximas: Festa[];
  /** Eventos de contratos importados com data futura, ainda não integrados à agenda. Não são festas operacionais. */
  importadosAIntegrar?: number;
  atencao: Atencao[];
  contratosPendentes: number;
  festasProximas: number;
  realizadas: number;
  futuras: number;
  ticketCentavos: number;
  pacote: string;
};

function rotulo(status: string) {
  if (status === 'ASSINADO') return 'Confirmada';
  if (status === 'AGUARDANDO_ASSINATURA') return 'Pendente';
  if (status === 'CANCELADO') return 'Cancelada';
  return status;
}

function classe(status: string) {
  if (status === 'ASSINADO') return styles.ok;
  if (status === 'CANCELADO') return styles.cancelada;
  return styles.pendente;
}

function classeTexto(status: string) {
  if (status === 'ASSINADO') return styles.textoOk;
  if (status === 'CANCELADO') return styles.textoCancelada;
  return styles.textoPendente;
}

function hora(valor: string) {
  return String(valor ?? '').slice(0, 5);
}

function dataCurta(valor: string) {
  const data = new Date(`${valor.slice(0, 10)}T12:00:00Z`);
  return data.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', timeZone: 'America/Sao_Paulo' }).replace('.', '');
}

function dataLonga(valor: string) {
  return new Date(`${valor.slice(0, 10)}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo' });
}

export default function DashboardGeral({ inicial }: { inicial?: PainelDashboard }) {
  const [painel, setPainel] = useState<PainelDashboard | null>(inicial ?? null);
  const [erro, setErro] = useState('');
  const [tentativa, setTentativa] = useState(0);
  const logo = useLogoEmpresaAtiva();
  const sinais = useSinaisAguardando();
  const reservasVencendo = useReservasVencendo();

  useEffect(() => {
    if (inicial) return;
    let ativo = true;
    adminFetch('/api/admin/dashboard', { headers: cabecalhoVersaoFinanceira() }).then((resposta) => resposta.json()).then((corpo) => {
      if (!ativo) return;
      if (corpo.ok) setPainel(corpo.data);
      else setErro(corpo.erro || 'Não foi possível carregar o dashboard.');
    }).catch(() => { if (ativo) setErro('Não foi possível carregar o dashboard.'); });
    return () => { ativo = false; };
  }, [inicial, tentativa]);

  if (erro) return <main className={styles.pagina}><p className={styles.erro} role="alert">{erro}</p><button className={styles.atalho} type="button" onClick={() => { setErro(''); setTentativa((n) => n + 1); }}>Tentar novamente</button></main>;
  if (!painel) return <main className={styles.pagina} aria-busy="true"><p>Carregando o dia…</p></main>;
  // Tela e servidor de versões diferentes: não mostra número de outro contrato.
  if (painel.numeros.versao !== VERSAO_RESUMO_FINANCEIRO) return <main className={styles.pagina}><p className={styles.erro} role="alert">O financeiro foi atualizado. Recarregue a página para ver os números certos.</p><button className={styles.atalho} type="button" onClick={() => window.location.reload()}>Recarregar</button></main>;

  return <main className={styles.pagina}>
    <header className={styles.topo}>
      <div>
        <h1>Dashboard</h1>
        <p>Visão geral da operação</p>
      </div>
      <div className={styles.empresa}>
        <MarcaEmpresa logo={logo} nome={painel.empresa} className={styles.empresaMarca} decorativa />
        <div>
          <strong>{painel.empresa}</strong>
          <small>{dataLonga(painel.hoje)}</small>
        </div>
      </div>
    </header>
    <ResumoComercial />
    <div className={styles.grade}>
      <section className={styles.kpis} aria-label="Indicadores">
        <article className={styles.kpi}><strong>{painel.festasProximas}</strong><span>Festas próximas</span></article>
        <article className={styles.kpi}><strong>{painel.contratosPendentes}</strong><span>Contratos pendentes</span></article>
        <article className={`${styles.kpi} ${styles.receber}`}><strong>{reaisDe(painel.numeros.aReceberCentavos)}</strong><span>A receber total</span></article>
        <article className={`${styles.kpi} ${styles.atraso}`}><strong>{reaisDe(painel.numeros.emAtrasoReceberCentavos ?? 0)}</strong><span>A receber em atraso</span></article>
      </section>

      <InteligenciaCard />

      <section className={`${styles.cartao} ${styles.largo} ${styles.agenda}`}>
        <div className={styles.cabeca}><h2 className={styles.lilas}>Agenda de hoje</h2><Link className={styles.atalho} href="/admin/disponibilidade">Ver agenda completa</Link></div>
        {painel.agenda.length === 0 && <p className={styles.vazio}>Nenhuma festa hoje.</p>}
        {painel.agenda.map((festa) => <Link key={festa.id} className={styles.linha} href={`/admin/festas/${festa.id}`}>
          <div className={styles.hora}><strong>{hora(festa.hora)}</strong><span>Início</span></div>
          <div className={styles.cresce}><p>{festa.pacote} — {festa.cliente}</p><small>{festa.convidados} convidados</small></div>
          <span className={`${styles.selo} ${classe(festa.status)}`}>{rotulo(festa.status)}</span>
        </Link>)}
      </section>

      <section className={`${styles.cartao} ${styles.estreito} ${styles.atencaoBloco}`}>
        <h2 className={styles.alertaTitulo}>Precisa de atenção</h2>
        {painel.atencao.length === 0 && sinais.length === 0 && reservasVencendo === 0 && <p className={styles.vazio}>Nada pendente por aqui.</p>}
        <div className={styles.atencao}>
          {sinais.map((s) => <Link key={`sinal-${s.fechamentoId}`} href={`/admin/fechamentos/${encodeURIComponent(s.fechamentoId)}/revisao`}>
            <span className={`${styles.ponto} ${styles.amarelo}`} aria-hidden="true" />
            <div className={styles.cresce}><p>{ROTULO_SINAL_AGUARDANDO}</p><small>{s.cliente || 'Pedido de pré-reserva'} · {s.comprovantes === 1 ? '1 comprovante' : `${s.comprovantes} comprovantes`}</small><strong className={styles.abrir}>Abrir pedido →</strong></div>
          </Link>)}
          {reservasVencendo > 0 && <Link key="reservas-vencendo" href="/admin/contratos?filtro=aguardando" data-testid="reservas-vencendo">
            <span className={`${styles.ponto} ${styles.amarelo}`} aria-hidden="true" />
            <div className={styles.cresce}><p>{ROTULO_RESERVAS_VENCENDO}</p><small>{detalheReservasVencendo(reservasVencendo)}</small><strong className={styles.abrir}>Abrir contratos →</strong></div>
          </Link>}
          {painel.atencao.map((item) => <Link key={item.href} href={item.href}>
            <span className={`${styles.ponto} ${item.tom === 'alerta' ? styles.vermelho : styles.amarelo}`} aria-hidden="true" />
            <div className={styles.cresce}><p>{item.titulo}</p><small>{item.detalhe}</small><strong className={styles.abrir}>Abrir {item.href.startsWith('/admin/contratos?') ? 'contrato' : 'pendência'} →</strong></div>
          </Link>)}
        </div>
      </section>

      <section className={`${styles.cartao} ${styles.largo} ${styles.festas}`}>
        <h2>Próximas festas</h2>
        {painel.proximas.length === 0 && <p className={styles.vazio}>Nenhuma festa marcada.</p>}
        <table className={styles.tabela}>
          <thead><tr><th>Data</th><th>Cliente</th><th>Pacote</th><th>Convidados</th><th>Status</th></tr></thead>
          <tbody>
            {painel.proximas.map((festa) => <tr key={festa.id}>
              <td><Link href={destinoFesta(festa)}>{dataCurta(festa.data)}</Link></td>
              <td><Link className={styles.linkContrato} href={destinoFesta(festa)} aria-label={`Abrir contrato da festa de ${festa.cliente}`}>{festa.cliente} ↗</Link></td><td>{festa.pacote}</td><td>{festa.convidados}</td>
              <td className={classeTexto(festa.status)}>{rotulo(festa.status)}</td>
            </tr>)}
          </tbody>
        </table>
        <div className={styles.cards}>
          {painel.proximas.map((festa) => <Link key={festa.id} className={styles.festaCard} href={destinoFesta(festa)} aria-label={`Abrir contrato da festa de ${festa.cliente}`}>
            <div className={styles.cresce}><p>{dataCurta(festa.data)} — {festa.cliente}</p><small>{festa.pacote} · {festa.convidados} conv</small></div>
            <span className={classe(festa.status)}>{rotulo(festa.status)}</span>
          </Link>)}
        </div>
        {(painel.importadosAIntegrar ?? 0) > 0 && <p className={styles.vazio} data-testid="importados-a-integrar">
          <Link href="/admin/festas?visao=proximas#importados-a-integrar">{painel.importadosAIntegrar === 1 ? '1 evento importado aguarda' : `${painel.importadosAIntegrar} eventos importados aguardam`} integração à agenda →</Link>
          {' '}Não contam como festas confirmadas.
        </p>}
      </section>

      <section className={`${styles.cartao} ${styles.estreito} ${styles.resumo}`}>
        <h2>Resumo financeiro</h2>
        <div className={styles.resumoLinha}><span>Recebido no mês</span><strong>{reaisDe(painel.numeros.recebidoMesCentavos)}</strong></div>
        <div className={styles.resumoLinha}><span>A receber total</span><strong>{reaisDe(painel.numeros.aReceberCentavos)}</strong></div>
        {painel.financeiroCompleto !== false && <><div className={styles.resumoLinha}><span>A pagar em 30 dias</span><strong>{reaisDe(painel.numeros.aPagar30DiasCentavos ?? 0)}</strong></div><div className={styles.resumoLinha}><span>A pagar vencido</span><strong>{reaisDe(painel.numeros.emAtrasoPagarCentavos ?? 0)}</strong></div></>}
        {painel.numeros.movimentoPeriodoCentavos != null && <div className={`${styles.resumoLinha} ${styles.saldo}`}><span className={styles.verde}>Movimento do mês</span><strong>{reaisDe(painel.numeros.movimentoPeriodoCentavos)}</strong></div>}
        {painel.caixa?.abertura && painel.caixa.saldoCentavos != null && <div className={styles.resumoLinha}><span>Saldo em caixa</span><strong>{reaisDe(painel.caixa.saldoCentavos)}</strong></div>}
        {painel.caixa?.abertura && painel.caixa.pendencias.quantidade > 0 && <div className={styles.resumoLinha}><span>A conferir no caixa</span><strong>{painel.caixa.pendencias.quantidade === 1 ? '1 movimento' : `${painel.caixa.pendencias.quantidade} movimentos`} · {reaisDe(painel.caixa.pendencias.centavos)}</strong></div>}
        <Link className={styles.botao} href="/admin/financeiro">Ver financeiro</Link>
      </section>

      <section className={`${styles.cartao} ${styles.meio} ${styles.mes}`}>
        <h2>Este mês</h2>
        <div className={styles.mesGrade}>
          <div><strong>{painel.realizadas}</strong><p>Festas realizadas</p></div>
          <div><strong>{painel.futuras}</strong><p>Festas futuras</p></div>
          <div><strong>{reaisDe(painel.ticketCentavos)}</strong><p>Ticket médio</p></div>
          <div><strong className={styles.lilas}>{painel.pacote}</strong><p>Pacote mais contratado</p></div>
        </div>
      </section>

      <section className={`${styles.cartao} ${styles.meio} ${styles.acoesCard}`}>
        <h2>Ações rápidas</h2>
        <div className={styles.acoes}>
          <Link className={styles.cta} href="/clientes">Novo cliente</Link>
          <Link className={styles.cta} href="/admin/disponibilidade">Consultar disponibilidade</Link>
          <Link className={styles.cta} href="/admin/financeiro/contas-receber">Registrar pagamento</Link>
        </div>
      </section>
    </div>
    <nav className={styles.base} aria-label="Atalhos">
      <Link href="/admin/dashboard" aria-current="page">Início</Link>
      <Link href="/admin/disponibilidade">Agenda</Link>
      <Link href="/clientes">Clientes</Link>
      <Link href="/admin/financeiro">Finanças</Link>
    </nav>
  </main>;
}
