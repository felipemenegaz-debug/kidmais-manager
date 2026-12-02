import CartoesConfiguracoes, { type CartaoConfiguracao } from '@/components/admin/CartoesConfiguracoes';
import styles from '@/components/admin/workspace.module.css';

const cards: CartaoConfiguracao[] = [
  { route:'perfil-empresa', title:'Perfil da empresa', text:'Cadastro da empresa, endereço da unidade, contatos e chave Pix de recebimento.', icon:'profile' },
  { route:'origens', title:'Opções de origem', text:'Como os clientes conheceram o buffet.', icon:'contact' },
  { route:'agenda', title:'Agenda', text:'Horários de festa, salões, quantas festas por dia e o intervalo entre elas, por unidade, e a pré-reserva com sinal por Pix.', icon:'calendar' },
  { route:'saloes', title:'Salões', text:'Como cada salão aparece para o cliente: fotos, capacidade, o que tem e o que é só da festa.', icon:'calendar' },
  { route:'pacotes', title:'Pacotes', text:'Nome, duração, dias, preços e o que está incluído. O histórico das festas já contratadas permanece.', icon:'packages' },
  { route:'importar-documentos', title:'Importar documentos', text:'Envie em PDF a tabela de preços, o contrato da loja ou o contrato antigo de uma festa: o iA.Fest lê e você revisa.', icon:'pdf' },
  { route:'catalogo', title:'Itens do Buffet', text:'Categorias e itens do buffet usados na composição dos pacotes.', icon:'buffet' },
  { route:'acessos', title:'Usuários e acessos', text:'Gerencie contas e os acessos disponíveis no sistema e na operação das festas.', icon:'users' },
  { route:'creditos', title:'IA e créditos', text:'Créditos de convite e do WhatsApp.AI: saldo, pacotes, pedidos, devoluções e extrato.', icon:'wallet' },
  { route:'descontos', title:'Descontos e formas de pagamento', text:'Desconto do Pix à vista e do Pix parcelado e o nome do cartão que o cliente vê. Vale para fechamentos novos.', icon:'prices' },
  { route:'whatsapp', title:'WhatsApp', text:'Conecte o WhatsApp Business da empresa ao iA.Fest pelo fluxo oficial da Meta.', icon:'contact' },
  { route:'meta', title:'Meta: pixel e conversões', text:'Pixel nas páginas públicas e envio das conversões (pré-reserva, sinal e contrato) para os anúncios da Meta. Começa desligado.', icon:'contact' },
];

export default function Page() {
  return <main className={styles.page} data-admin-workspace><header className={styles.header}><h1>Configurações</h1></header><div className={styles.content}><CartoesConfiguracoes cards={cards} /></div></main>;
}
