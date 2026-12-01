import Link from 'next/link';
import { AdminIcon, type AdminIconName } from './AdminIcon';
import styles from './dashboard.module.css';

export type StatusFesta = 'confirmada' | 'pendente' | 'cancelada' | 'proposta';

export type DashboardDados = {
  unidade: string | null;
  dataLonga: string;
  dataCurta: string;
  festasProximas: string;
  contratosPendentes: string;
  aReceber: string;
  aReceberCurto: string;
  emAtraso: string;
  emAtrasoCurto: string;
  agenda: Array<{ hora: string; titulo: string; detalhe: string; status: StatusFesta; href: string }>;
  atencao: Array<{ tom: 'alerta' | 'aviso' | 'info'; titulo: string; detalhe: string; href: string }>;
  festas: Array<{ data: string; cliente: string; pacote: string; convidados: string; status: StatusFesta; href: string }>;
  recebido: string;
  aReceberResumo: string;
  aPagar: string;
  saldo: string;
  realizadas: string;
  futuras: string;
  ticket: string;
  pacote: string;
};

const STATUS: Record<StatusFesta, string> = {
  confirmada: 'Confirmada',
  pendente: 'Pendente',
  cancelada: 'Cancelada',
  proposta: 'Proposta',
};

const STATUS_CURTO: Record<StatusFesta, string> = {
  confirmada: 'OK',
  pendente: 'PEN',
  cancelada: 'CAN',
  proposta: 'PROP',
};

export function dashboardVazio(hoje = new Date()): DashboardDados {
  const data = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate(), 12);
  const dias = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const meses = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const longa = `${dias[data.getDay()]}, ${data.getDate()} de ${meses[data.getMonth()]} de ${data.getFullYear()}`;
  return {
    unidade: null,
    dataLonga: longa,
    dataCurta: `${data.getDate()} de ${meses[data.getMonth()]} de ${data.getFullYear()}`,
    festasProximas: '0',
    contratosPendentes: '0',
    aReceber: 'R$ 0',
    aReceberCurto: 'R$ 0',
    emAtraso: 'R$ 0',
    emAtrasoCurto: 'R$ 0',
    agenda: [],
    atencao: [],
    festas: [],
    recebido: 'R$ 0',
    aReceberResumo: 'R$ 0',
    aPagar: 'R$ 0',
    saldo: 'R$ 0',
    realizadas: '0',
    futuras: '0',
    ticket: 'R$ 0',
    pacote: '—',
  };
}

export const dashboardAprovado: DashboardDados = {
  unidade: 'Asa Norte',
  dataLonga: 'segunda, 17 de março de 2026',
  dataCurta: '17 de março de 2026',
  festasProximas: '8',
  contratosPendentes: '3',
  aReceber: 'R$ 47.300',
  aReceberCurto: 'R$ 47.3k',
  emAtraso: 'R$ 3.200',
  emAtrasoCurto: 'R$ 3.2k',
  agenda: [
    { hora: '14:00', titulo: 'Festa Premium — Maria Silva', detalhe: '45 convidados', status: 'confirmada', href: '/admin/festas' },
    { hora: '18:30', titulo: 'Festa Completa — João Souza', detalhe: '60 convidados', status: 'pendente', href: '/admin/festas' },
    { hora: '20:00', titulo: 'Mini Festa — Ana Costa', detalhe: 'Cancelada pelo cliente', status: 'cancelada', href: '/admin/festas' },
  ],
  atencao: [
    { tom: 'alerta', titulo: 'Pagamento vencido — Roberto Lima', detalhe: 'R$ 3.200 há 5 dias', href: '/admin/contratos' },
    { tom: 'aviso', titulo: 'Contrato pendente — João Souza', detalhe: 'Vence amanhã', href: '/admin/contratos' },
    { tom: 'info', titulo: 'Festa sem fechamento — Ana Costa', detalhe: 'Pendente há 2 dias', href: '/admin/festas' },
  ],
  festas: [
    { data: '18 Mar', cliente: 'Maria Silva', pacote: 'Premium', convidados: '45', status: 'confirmada', href: '/admin/festas' },
    { data: '19 Mar', cliente: 'João Souza', pacote: 'Completa', convidados: '60', status: 'pendente', href: '/admin/festas' },
    { data: '22 Mar', cliente: 'Camila Rocha', pacote: 'Mini Festa', convidados: '25', status: 'proposta', href: '/admin/festas' },
  ],
  recebido: 'R$ 62.400',
  aReceberResumo: 'R$ 47.300',
  aPagar: 'R$ 18.900',
  saldo: 'R$ 90.800',
  realizadas: '23',
  futuras: '7',
  ticket: 'R$ 8.900',
  pacote: 'Festa Completa',
};

const ACOES: Array<{ href: string; icon: AdminIconName; cheio: string; curto: string }> = [
  { href: '/clientes/novo', icon: 'userPlus', cheio: 'Novo cliente', curto: 'Novo cliente' },
  { href: '/admin/disponibilidade', icon: 'calendarPlus', cheio: 'Consultar disponibilidade', curto: 'Disponibilidade' },
  { href: '/admin/contratos', icon: 'receipt', cheio: 'Registrar pagamento', curto: 'Pagamento' },
];

export default function DashboardGeral({ dados }: { dados: DashboardDados }) {
  return <main className={styles.pagina} data-dashboard>
    <header className={styles.topo}>
      <div>
        <h1>Dashboard</h1>
        <p className={styles.subtituloCheio}>Visão geral da operação</p>
        <p className={styles.subtituloCurto}>{dados.dataCurta}</p>
      </div>
      <div className={styles.topoDireita}>
        <div className={styles.dataBloco}>
          <p>{dados.unidade ? `Kidmais · ${dados.unidade}` : 'Kidmais'}</p>
          <small>{dados.dataLonga}</small>
        </div>
        <span className={styles.divisor} aria-hidden="true" />
        <button className={styles.sino} type="button" aria-label={dados.atencao.length ? `${dados.atencao.length} itens precisam de atenção` : 'Sem alertas novos'}>
          <AdminIcon name="bell" size={20} />
          {dados.atencao.length > 0 && <span className={styles.ponto} />}
        </button>
      </div>
    </header>

    <div className={styles.grade}>
      <section className={styles.kpis} aria-label="Indicadores">
        <article className={styles.cartao}><strong>{dados.festasProximas}</strong><span>Festas próximas</span></article>
        <article className={styles.cartao}><strong>{dados.contratosPendentes}</strong><span>Contratos pendentes</span></article>
        <article className={`${styles.cartao} ${styles.receber}`}><strong><span className={styles.cheio}>{dados.aReceber}</span><span className={styles.curto}>{dados.aReceberCurto}</span></strong><span>A receber</span></article>
        <article className={`${styles.cartao} ${styles.atraso}`}><strong><span className={styles.cheio}>{dados.emAtraso}</span><span className={styles.curto}>{dados.emAtrasoCurto}</span></strong><span>Em atraso</span></article>
      </section>

      <section className={`${styles.cartao} ${styles.agenda}`}>
        <div className={styles.cabecalho}>
          <h2>Agenda de hoje</h2>
          <Link href="/admin/disponibilidade"><span className={styles.cheio}>Ver agenda completa</span><span className={styles.curto}>Ver tudo</span></Link>
        </div>
        {dados.agenda.length === 0
          ? <p className={styles.vazio}>Nenhuma festa na agenda de hoje.</p>
          : <ul>{dados.agenda.map((item) => <li key={`${item.hora}-${item.titulo}`} data-status={item.status}><Link href={item.href}><time>{item.hora}<small>Início</small></time><span><strong>{item.titulo}</strong><small>{item.detalhe}</small></span><em><span className={styles.cheio}>{STATUS[item.status]}</span><span className={styles.curto}>{STATUS_CURTO[item.status]}</span></em></Link></li>)}</ul>}
      </section>

      <section className={`${styles.cartao} ${styles.atencao}`}>
        <h2>Precisa de atenção</h2>
        {dados.atencao.length === 0
          ? <p className={styles.vazio}>Nada pendente por aqui.</p>
          : <ul>{dados.atencao.map((item) => <li key={item.titulo}><Link href={item.href} data-tom={item.tom}><i /><span><strong>{item.titulo}</strong><small>{item.detalhe}</small></span><AdminIcon name="chevron" size={14} /></Link></li>)}</ul>}
        <Link className={styles.contorno} href="/admin/festas">Ver tudo</Link>
      </section>

      <section className={`${styles.cartao} ${styles.festas}`}>
        <h2>Próximas festas</h2>
        {dados.festas.length === 0
          ? <p className={styles.vazio}>Nenhuma festa próxima.</p>
          : <>
            <table className={styles.tabela}>
              <thead><tr><th>Data</th><th>Cliente</th><th>Pacote</th><th>Convidados</th><th>Status</th></tr></thead>
              <tbody>{dados.festas.map((festa) => <tr key={`${festa.data}-${festa.cliente}`}><td><Link href={festa.href}>{festa.data}</Link></td><td><Link href={festa.href}>{festa.cliente}</Link></td><td><Link href={festa.href}>{festa.pacote}</Link></td><td><Link href={festa.href}>{festa.convidados}</Link></td><td data-status={festa.status}><Link href={festa.href}>{STATUS[festa.status]}</Link></td></tr>)}</tbody>
            </table>
            <ul className={styles.festaCards}>{dados.festas.map((festa) => <li key={`${festa.data}-${festa.cliente}`}><Link href={festa.href}><span><strong>{festa.data} — {festa.cliente}</strong><small>{festa.pacote} · {festa.convidados} conv</small></span><em data-status={festa.status}>{STATUS[festa.status]}</em></Link></li>)}</ul>
          </>}
      </section>

      <section className={`${styles.cartao} ${styles.financeiro}`}>
        <h2>Resumo financeiro</h2>
        <dl>
          <div><dt>Recebido no mês</dt><dd>{dados.recebido}</dd></div>
          <div><dt>A receber</dt><dd>{dados.aReceberResumo}</dd></div>
          <div><dt>A pagar</dt><dd>{dados.aPagar}</dd></div>
          <div className={styles.saldo}><dt>Saldo previsto</dt><dd>{dados.saldo}</dd></div>
        </dl>
        <Link className={styles.lilas} href="/admin/contratos">Ver financeiro</Link>
      </section>

      <section className={`${styles.cartao} ${styles.mes}`}>
        <h2>Este mês</h2>
        <div>
          <p><strong>{dados.realizadas}</strong><span>Festas realizadas</span></p>
          <p><strong>{dados.futuras}</strong><span>Festas futuras</span></p>
          <p className={styles.ticket}><strong>{dados.ticket}</strong><span>Ticket médio</span></p>
          <p className={styles.pacote}><strong>{dados.pacote}</strong><span>Pacote mais contratado</span></p>
        </div>
      </section>

      <section className={`${styles.cartao} ${styles.acoes}`}>
        <h2>Ações rápidas</h2>
        <div>{ACOES.map((acao) => <Link key={acao.href} href={acao.href}><AdminIcon name={acao.icon} size={20} /><span className={styles.cheio}>{acao.cheio}</span><span className={styles.curto}>{acao.curto}</span></Link>)}</div>
      </section>
    </div>

    <nav className={styles.base} aria-label="Atalhos">
      <Link href="/admin/dashboard" aria-current="page"><AdminIcon name="dashboard" size={20} />Início</Link>
      <Link href="/admin/disponibilidade"><AdminIcon name="calendar" size={20} />Agenda</Link>
      <Link href="/clientes"><AdminIcon name="users" size={20} />Clientes</Link>
      <Link href="/admin/contratos"><AdminIcon name="contract" size={20} />Contratos</Link>
    </nav>
  </main>;
}
