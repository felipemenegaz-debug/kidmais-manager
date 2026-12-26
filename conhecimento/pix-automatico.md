# Pix automático pelo Asaas

Com a conta do Asaas conectada, o iA.Fest reconhece sozinho o Pix que a família paga pela área da família. Você só confere e confirma com um clique. O dinheiro cai direto na sua conta do Asaas.

## Antes de conectar

No site do Asaas:

1. Abra a conta da empresa, se ainda não tiver.
2. Cadastre uma chave Pix nessa conta. Sem ela, a conexão não é aceita.
3. Em **Minha conta › Integrações**, gere uma chave de API e copie.

A chave de API dá acesso à sua conta. Não envie por WhatsApp ou e-mail, nem ao suporte. O Asaas cobra uma tarifa por Pix recebido. Consulte o valor com eles.

## Como conectar

1. Abra o [Perfil da empresa](/admin/configuracoes/perfil-empresa) e vá até **Baixa automática pelo Asaas**.
2. Cole a chave em **Chave de API do Asaas**.
3. Clique em **Conectar conta** e confirme com sua senha.

O selo muda para **Conectado**. Se aparecer **Com erro**, desconecte e conecte de novo.

## O que muda para a família

Na área da família, o botão **Pagar com Pix** passa a gerar um QR Code da sua conta do Asaas, no valor do saldo da parcela. Depois do pagamento, a família vê que o Pix foi recebido e que o buffet está confirmando.

O botão **Pix** em Contas a receber continua usando a chave do Perfil da empresa. Esse Pix não é reconhecido sozinho: confira no extrato e registre o recebimento.

## Como confirmar um Pix

O sistema consulta o Asaas a cada poucos minutos. Os pagamentos aparecem em **Pix a confirmar**, no alto de [Contas a receber](/admin/financeiro/contas-receber).

1. Se estiver **Pronto para confirmar**, clique em **Confirmar recebimento**.
2. Confira o valor pago, a data, a tarifa e quanto entra na sua conta.
3. Clique em **Confirmar**. A parcela recebe a baixa.

A baixa não acontece sem esse clique. Na hora de confirmar, o sistema consulta o Asaas de novo. Se algo mudou, ele não registra nada e avisa.

## Quando aparece "Precisa conferir"

O sistema achou algo que você precisa olhar, como uma devolução, uma disputa ou um pagamento numa cobrança antiga. Leia o motivo e abra o Asaas.

- Se o dinheiro entrou e ainda não foi registrado, registre o recebimento na parcela.
- Se houve devolução de um Pix já confirmado, veja se o estorno está registrado na parcela.
- Depois clique em **Já conferi**. Esse botão só tira o aviso da lista. Não dá baixa.

## Como desconectar

Em **Baixa automática pelo Asaas**, clique em **Desconectar conta** e confirme com sua senha. As famílias voltam a pagar pela chave Pix do Perfil da empresa.

As cobranças já criadas não são canceladas no Asaas. Se alguém pagar uma delas depois, o sistema só percebe se você conectar a mesma conta de novo. Até lá, confira no Asaas.

## O que ele não faz

- Não emite boleto e não cobra cartão.
- Não devolve dinheiro. Faça a devolução no Asaas e registre o estorno no iA.Fest.
- Não confirma o sinal da pré-reserva. Veja o artigo Pré-reserva e sinal.

## Quem pode usar

Só a Gestão conecta e desconecta a conta. Se a seção do Asaas não aparece no Perfil da empresa, o recurso não está disponível para você.
