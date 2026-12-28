# Configurar e testar o Wall-e

## Para que serve

Em [Configurações do atendimento](/admin/atendimento/configuracao) você define como o Wall-e se apresenta, o que ele responde e quando passa a conversa para a equipe. No fim da tela há um teste: você escreve como se fosse o cliente e vê a resposta, sem enviar nada.

Só a Gestão altera esta tela. Para chegar nela, abra **Atendimento WhatsApp** no menu e clique em **Configurações**.

## Como ligar o Wall-e

1. Preencha **Nome da empresa (como o Wall-e se apresenta)**. A saudação aparece logo abaixo, para você conferir.
2. Marque **Responder os clientes automaticamente**.
3. Marque **Wall-e atende com as informações oficiais da empresa**. Assim ele usa a agenda, os pacotes, os preços da tabela publicada, o modelo de contrato e o material liberado na biblioteca.
4. Clique em **Salvar configuração**.

Se uma das opções não puder ser marcada, a tela explica o motivo. O número da empresa também precisa estar conectado, em [Meta](/admin/configuracoes/meta).

Antes de ligar, faça alguns testes no fim da tela. O teste usa a configuração salva.

## Como criar respostas aprovadas

São as perguntas frequentes com a resposta exata da empresa. O Wall-e usa o texto como você escreveu.

1. Em **Respostas aprovadas**, clique em **Adicionar resposta**.
2. Escreva a **Pergunta do cliente** do jeito que os clientes costumam perguntar, sem nome nem telefone de ninguém.
3. Escreva a **Resposta aprovada**.
4. Clique em **Salvar configuração**.

A resposta é mais certa quando o cliente pergunta como você escreveu. Se outra forma de perguntar for comum, teste no fim da tela e, se preciso, crie uma resposta para ela também. Cabem até 30 respostas. Uma boa primeira resposta é em quantas vezes o cliente pode parcelar: isso não fica em [Descontos e formas de pagamento](/admin/configuracoes/descontos), e sem ela o Wall-e diz que o parcelamento é definido na contratação.

## Perguntas que o Wall-e não soube responder

A lista mostra o que os clientes perguntaram nos últimos 30 dias e o Wall-e passou para a equipe por falta de informação.

1. Escolha uma pergunta e clique em **Criar resposta**.
2. Escreva a pergunta com as suas palavras, sem dados do cliente, e depois a resposta.
3. Clique em **Salvar configuração**. O Wall-e só passa a usar a resposta depois disso.

Perguntas com dado sensível ou com o nome do cliente não aparecem na lista. Elas ficam só no histórico da conversa.

## Horário da equipe e avisos

- Em cada dia da semana, marque **Atende** e informe o horário. Fora dele, quando o Wall-e passa a conversa para a equipe, ele avisa o cliente quando a equipe responde.
- Em **E-mails que recebem o aviso de conversa passada para a equipe**, escreva até 5 e-mails, um por linha. Só valem e-mails de pessoas com acesso ao Atendimento da empresa.

O aviso traz o motivo e o link da conversa. As mensagens do cliente não vão no e-mail.

## Limite de respostas automáticas

Em **Limites e opções avançadas** você define quantas respostas automáticas uma conversa pode ter em 24 horas. Ao chegar no limite, a conversa vai para a equipe e o cliente não recebe mensagem automática. Acompanhe a fila para ninguém ficar sem resposta.

## Como testar

1. Salve o que mudou. O teste usa só a configuração salva.
2. Em **Testar o Wall-e**, escreva a **Mensagem do cliente**. Exemplo: "Quanto custa o pacote para 50 crianças num sábado?".
3. Clique em **Testar**.

O resultado mostra se o Wall-e responderia, passaria a conversa para a equipe ou não enviaria nada. Mostra também o texto da resposta, de onde veio a informação, em **Fonte**, e o motivo da passagem, quando houver.

Nada é enviado nem gravado, e cada teste é uma conversa nova. Quando a tela diz que a mensagem foi entendida pelo modelo de IA, o teste conta no limite de IA da empresa.

## Se a resposta sair errada

- **Preço ou pacote errado:** confira os [Pacotes](/admin/configuracoes/pacotes) e se a tabela de preços está publicada.
- **Data ou horário errado:** confira a [Agenda](/admin/configuracoes/agenda) nas Configurações.
- **Desconto errado:** confira [Descontos e formas de pagamento](/admin/configuracoes/descontos).
- **Não encontrou resposta:** crie uma resposta aprovada.

Depois de corrigir, teste de novo com a mesma mensagem.

## O que o Wall-e não faz

Ele não reserva data, não dá desconto e não informa o contrato de um cliente. Nesses casos, passa a conversa para a equipe.
