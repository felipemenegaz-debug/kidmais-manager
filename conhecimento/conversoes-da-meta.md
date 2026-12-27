# Conversões dos anúncios da Meta

## Para que serve

Quem anuncia no Facebook e no Instagram pode avisar a Meta quando um anúncio vira pedido, sinal ou contrato. Com isso, o Gerenciador de Eventos da Meta recebe os resultados do buffet, e não só os cliques.

A tela fica em Configurações, [Meta](/admin/configuracoes/meta), na parte **Conversões dos anúncios**. Só a Gestão tem acesso. Se você não anuncia na Meta, não precisa configurar nada.

Esta parte é separada do **WhatsApp Business**, que fica no alto da mesma tela.

## O que é enviado

- **Pré-reserva enviada**: o cliente enviou o pedido pela página de contratação do buffet.
- **Sinal confirmado**: o sinal desse pedido foi confirmado.
- **Contrato fechado**: o contrato desse pedido foi assinado.

O sinal e o contrato vão com o valor.

## Quando nada é enviado

- **O cliente não aceitou.** Na última etapa do pedido há uma caixa opcional, que começa desmarcada. Sem o aceite, nem o pedido, nem o sinal, nem o contrato dele são enviados.
- **O pedido veio por outro caminho**, como o formulário do site do buffet, um pedido aberto pela equipe ou uma festa importada.
- **O pedido é de antes de você ligar a integração.**

Por isso, os números da Meta podem ser menores que os do iA.Fest. Para saber quanto o buffet vendeu, use [Resultados](/admin/marketing).

O e-mail e o telefone do cliente vão codificados, nunca em texto aberto. Se ele chegou por um anúncio, vai também o código do clique.

## O que é preciso ter

- O **ID do conjunto de dados**, também chamado de pixel. Tem só números.
- O **token da Conversions API**, gerado no Gerenciador de Eventos da Meta.
- A sua senha do iA.Fest.

Quem cuida dos seus anúncios costuma ter o ID e o token. O token funciona como uma senha: cole direto na tela e não mande por mensagem.

## Como ligar

1. Em **ID do conjunto de dados (pixel)**, cole o número. Não use o ID da conta de anúncios nem o do portfólio.
2. Em **Token da Conversions API**, cole o token. Depois de salvo, ele não aparece de novo.
3. Marque **Integração ligada**.
4. Digite a sua senha em **Sua senha para salvar**.
5. Clique em **Salvar**.

O iA.Fest confere o ID e o token com a Meta. Se estiver certo, a tela mostra o nome do conjunto de dados. Se a Meta recusar, nada é salvo e a tela diz o que corrigir.

## Como testar

1. No Gerenciador de Eventos da Meta, abra **Eventos de teste** e copie o código.
2. Cole em **Código de teste (opcional)**, digite a sua senha e salve.
3. Faça um pedido de teste na página do buffet e marque a caixa de aceite.
4. Veja se o evento aparece na Meta.
5. **Apague o código de teste** e salve de novo. Cancele o pedido de teste.

Se a tela disser que os envios são simulados, nada chega à Meta. Fale com o suporte pela [Ajuda](/admin/ajuda).

## Como acompanhar

**Status dos envios** mostra o último evento, quantos estão na fila e os que deram erro. Quando um envio falha, o iA.Fest tenta de novo sozinho. Se as tentativas acabarem, a tela avisa.

- **A Meta recusou o token:** ele venceu ou não tem permissão. Gere outro na Meta e cole na tela.
- **O ID do conjunto de dados está errado:** confira o número na Meta.
- **Sem conexão ou demora da Meta:** espere, porque há nova tentativa.

## Como trocar ou desligar

- **Trocar o ID ou o token:** cole o novo, digite a senha e clique em **Salvar**. A tela pede para **Confirmar troca**. Os eventos que estavam na fila não são enviados.
- **Desligar:** desmarque **Integração ligada**, digite a senha e salve. Os pedidos continuam chegando normalmente ao iA.Fest.
- **Apagar o token guardado:** desligue e salve primeiro. Depois marque **Apagar o token guardado** e salve de novo.
