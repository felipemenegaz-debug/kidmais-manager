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
  ['Sair ou excluir a conta', ['Você pode sair quando quiser. Para corrigir CPF ou nascimento, ou para excluir a conta, escreva para contato@demerzellabs.com.br. O registro das festas que você já fez fica com o buffet, que responde por ele.']],
];

export default function TermosDoApp() {
  if (!appLigado()) notFound();
  return <div className={e.app}><div className={e.coluna}>
    <header className={e.topo}><h1>Termos do aplicativo da equipe</h1><p className={e.sub}>Versão {TERMOS_APP_VERSAO}</p></header>
    <main className={`${e.corpo} ${e.termos}`}>{SECOES.map(([titulo, ps]) => <section key={titulo} className={e.corpo} style={{ padding: 0, gap: 8 }}><h2>{titulo}</h2>{ps.map(p => <p key={p}>{p}</p>)}</section>)}
      <p className={e.nota}>Leia também o <a href="/privacidade">aviso de privacidade do iA.Fest</a>. <a href="/equipe-app">Voltar ao aplicativo</a></p></main>
  </div></div>;
}
