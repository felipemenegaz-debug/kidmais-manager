import CartoesConfiguracoes, { type CartaoConfiguracao } from './CartoesConfiguracoes';
import styles from './workspace.module.css';

const cards: CartaoConfiguracao[] = [
  { route:'perfil-empresa', title:'Perfil da empresa', text:'Cadastro da empresa, endereço da unidade, contatos e chave Pix de recebimento.', icon:'profile' },
  { route:'origens', title:'Opções de origem', text:'Como os clientes conheceram o buffet.', icon:'contact' },
  { route:'agenda', title:'Agenda', text:'Horários de festa, salões, quantas festas por dia e o intervalo entre elas, por unidade, e a pré-reserva com sinal por Pix.', icon:'calendar' },
  { route:'saloes', title:'Salões', text:'Como cada salão aparece para o cliente: fotos, capacidade, o que tem e o que é só da festa.', icon:'calendar' },
  { route:'pacotes', title:'Pacotes', text:'Nome, duração, dias, preços e o que está incluído. O histórico das festas já contratadas permanece.', icon:'packages' },
  { route:'documentos', title:'Documentos', text:'O contrato do buffet, para criar do zero ou editar, e a importação em PDF da tabela de preços, do contrato do buffet ou do contrato antigo de uma festa.', icon:'pdf' },
  { route:'catalogo', title:'Itens do Buffet', text:'Categorias e itens do buffet usados na composição dos pacotes.', icon:'buffet' },
  { route:'acessos', title:'Usuários e acessos', text:'Gerencie contas e os acessos disponíveis no sistema e na operação das festas.', icon:'users' },
  { route:'creditos', title:'IA e créditos', text:'Créditos de convite e do WhatsApp.AI: saldo, pacotes, pedidos, devoluções e extrato.', icon:'wallet' },
  { route:'descontos', title:'Descontos e formas de pagamento', text:'Desconto do Pix à vista e do Pix parcelado e o nome do cartão que o cliente vê. Vale para fechamentos novos.', icon:'prices' },
  { route:'meta', title:'Meta', text:'WhatsApp Business da empresa e conversões dos anúncios da Meta (pré-reserva, sinal e contrato). As conversões começam desligadas.', icon:'contact' },
];

/** Só com a porta da festa ligada (PORTA_FESTA_ENABLED): a página lê a chave no servidor e passa `porta`. */
const PORTA: CartaoConfiguracao = { route:'porta', title:'Quem não paga', text:'Até que idade a criança não paga, o limite e se aniversariante, pais, irmãos e babá contam na porta da festa.', icon:'users' };

/** Conteúdo do hub, sem código de servidor: a vitrine de revisão visual também o usa no navegador. */
export default function HubConfiguracoes({ porta = false }: { porta?: boolean }) {
  const cartoes = porta ? [...cards, PORTA] : cards;
  return <main className={styles.page} data-admin-workspace><header className={styles.header}><h1>Configurações</h1></header><div className={styles.content}><CartoesConfiguracoes cards={cartoes} /></div></main>;
}
