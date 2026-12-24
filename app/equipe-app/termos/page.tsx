import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import e from '@/components/equipe-app/AppEquipe.module.css';
import { appLigado } from '@/lib/equipe/caminho-desligado';
import { TERMOS_APP_VERSAO } from '@/lib/equipe-app/textos';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Termos do aplicativo da equipe | iA.Fest' };

/** Texto MINUTA, sem aprovação de Felipe. Mudou o texto: mude TERMOS_APP_VERSAO (lib/equipe-app/textos.ts). */
const SECOES: [string, string[]][] = [
  ['O que é o aplicativo', ['O aplicativo da equipe do iA.Fest mostra os convites e as festas que os buffets combinam com você. Ele é grátis para quem trabalha nas festas.', 'Quem convida, combina o valor e paga é o buffet. O iA.Fest é a ferramenta que os dois usam, não contrata você e não faz o pagamento.']],
  ['Quem pode usar', ['É preciso ter 16 anos ou mais. Quem tem 16 ou 17 anos precisa da autorização de uma pessoa responsável e não pode trabalhar entre 22h e 5h.', 'Os dados que você informa precisam ser verdadeiros e seus.']],
  ['Seu cadastro', ['Você pode pedir para trabalhar com um buffet usando o código que ele divulga. O buffet decide se aprova. Se recusar, os dados do pedido são apagados. Enquanto ele não responde, o pedido fica guardado. Se você desistir, peça ao buffet para recusar.']],
  ['Seu acesso', ['Você entra pelo link pessoal que o buffet manda. Ele vale por 72 horas e abre em até dois aparelhos. O acesso fica aberto por 30 dias e se renova quando você usa.', 'Não repasse o link. Se perder o aparelho, peça a cada buffet que você usa para encerrar o acesso. “Sair dos outros aparelhos”, no seu perfil, vale para os aparelhos que abrem os mesmos buffets que o seu.', 'O buffet pode encerrar o acesso às festas dele a qualquer momento. Isso não mexe no seu acesso aos outros buffets. Para voltar, peça um link novo e informe o mesmo CPF e a mesma data de nascimento.']],
  ['O que cada um vê', ['O buffet vê o cadastro que tem de você e as festas que você faz com ele. A Gestão do buffet também vê o celular e o endereço que você informou. Ele não vê seu CPF, sua data de nascimento nem os outros lugares em que você trabalha.', 'Se você tem 16 ou 17 anos, o buffet vê que você é menor de idade e o nome e o telefone da pessoa responsável.']],
  ['Histórico e nota', ['O buffet pode registrar o que aconteceu em cada festa em que você foi escalado: se cumpriu, faltou, desistiu ou teve um motivo aceito. Você vê esses registros no Histórico, inclusive os que foram corrigidos ou retirados, e pode contestar. Você também pode registrar que o buffet dispensou você. Festa sem registro conta como cumprida 3 dias depois.', 'O sistema calcula uma nota de 0 a 5 para você e outra para o buffet, com a mesma regra, que está explicada no Histórico. A sua nota em um buffet usa só as festas que você fez com ele, e os outros buffets não veem. A nota não impede ninguém de receber convite.']],
  ['Sair ou excluir a conta', [
    'Você pode sair quando quiser. Também pode excluir a conta no Perfil, confirmando sua data de nascimento. Se você está na equipe de uma festa que ainda não terminou, resolva antes com o buffet.',
    'A exclusão não tem volta. Seu nome, CPF, data de nascimento, e-mail, celular, endereço e os dados da pessoa responsável saem da conta na hora. Você sai de todos os aparelhos, e os convites sem resposta são cancelados. Fica um registro sem esses dados, com as datas da conta, os buffets em que ela foi usada e se você tinha menos de 18 anos.',
    'O cadastro que cada buffet tem de você, o registro das festas, os valores e a nota ficam com ele. Ao excluir a conta, você pode pedir que os buffets removam seu cadastro. Cada buffet recebe o pedido e responde por ele, e pode guardar o que comprova os pagamentos por até 5 anos. Se você está na lista de espera de uma festa, continua nela: avise o buffet se não quiser mais.',
    'Se você tem 16 ou 17 anos, a regra que proíbe trabalhar entre 22h e 5h continua valendo no cadastro do buffet por até 2 anos depois da exclusão.',
    'Pedido de cadastro que o buffet ainda não respondeu não sai com a conta: peça ao buffet para recusar. Se quiser voltar, peça um link novo e crie outra conta. O histórico e a nota que ficaram com o buffet podem continuar.',
    'Para corrigir CPF ou data de nascimento, ou se não conseguir excluir a conta, escreva para contato@demerzellabs.com.br.']],
];

export default function TermosDoApp() {
  if (!appLigado()) notFound();
  return <div className={e.app}><div className={e.coluna}>
    <header className={e.topo}><h1>Termos do aplicativo da equipe</h1><p className={e.sub}>Versão {TERMOS_APP_VERSAO}</p></header>
    <main className={`${e.corpo} ${e.termos}`}>{SECOES.map(([titulo, ps]) => <section key={titulo} className={e.corpo} style={{ padding: 0, gap: 8 }}><h2>{titulo}</h2>{ps.map(p => <p key={p}>{p}</p>)}</section>)}
      <p className={e.nota}>Leia também o <a href="/privacidade">aviso de privacidade do iA.Fest</a>. <a href="/equipe-app">Voltar ao aplicativo</a></p></main>
  </div></div>;
}
