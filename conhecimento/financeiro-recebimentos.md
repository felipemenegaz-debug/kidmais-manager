# Recebimentos e parcelas

!video[Vídeo: recebimentos e parcelas, passo a passo](/ajuda/videos/recebimentos-e-parcelas.mp4)

## O que a Visão geral do Financeiro mostra

Abra [Financeiro, Visão geral](/admin/financeiro). No topo aparecem:

- **Recebido no mês**: o que já entrou neste mês.
- **A receber total**: o saldo de todas as parcelas em aberto, inclusive as vencidas.
- **A pagar total**: as contas a pagar em aberto (só aparece se o seu plano inclui Contas a pagar).
- **Em atraso**: parcelas e contas que passaram do vencimento sem pagamento completo.
- **Saldo previsto**: recebido no mês, mais o que falta receber, menos o que falta pagar.

Abaixo ficam os **Alertas** (por exemplo, "cliente está em atraso"), os **Próximos recebimentos** e os **Próximos pagamentos**.

![Visão geral do Financeiro com os totais do topo, o movimento do mês e os próximos recebimentos](/ajuda/imagens/financeiro-visao.jpg)

## Onde ficam as parcelas da festa

Em [Contas a receber](/admin/financeiro/contas-receber) aparecem as parcelas de contrato e as entradas avulsas, com cliente, festa, vencimento, valor, saldo e status. As parcelas de uma festa são criadas sozinhas quando o contrato é assinado pelo buffet e pelo cliente. O botão **Criar plano financeiro**, no contrato, na parte **Financeiro da contratação**, só aparece quando o sistema não conseguiu criar as parcelas sozinho ou em contratos assinados antes de o sistema passar a fazer isso.

Use os botões **Todos**, **A receber**, **Vencidos** e **Pagos** para filtrar, e o campo **Buscar cliente ou festa** para achar alguém.

Os status possíveis são: A receber, Parcialmente pago, Vencido, Pago, Cancelado e Reembolsado.

![Financeiro da contratação no contrato, com a parcela proposta e o botão Confirmar plano financeiro](/ajuda/imagens/plano-financeiro.jpg)

![Contas a receber com a parcela da festa e os botões Pix e Registrar](/ajuda/imagens/contas-receber.jpg)

## Como registrar um pagamento recebido

1. Em Contas a receber, encontre a parcela.
2. Clique em **Registrar**.
3. Confira o **Valor recebido** (já vem com o saldo da parcela) e a **Data**.
4. Escolha a **Forma**: PIX, Cartão de crédito, Cartão de débito, Boleto, Dinheiro, Transferência ou Outro.
5. Se houver, informe a **Taxa** e uma **Observação**.
6. Clique em **Confirmar**.

Se o cliente pagou só parte, registre o valor pago. A parcela fica como Parcialmente pago até completar.

## Como cobrar por Pix

1. Na linha da parcela, clique em **Pix**.
2. O sistema mostra o QR Code e o código **Pix copia e cola** no valor do saldo.
3. Clique em **Copiar código** e envie ao cliente.

O dinheiro cai direto na conta do buffet. O sistema não confirma sozinho o Pix gerado por esse botão: confira o extrato e depois registre o recebimento. Se aparecer um aviso de chave não cadastrada, cadastre a chave Pix em [Perfil da empresa](/admin/configuracoes/perfil-empresa).

Se a Gestão conectar a conta do Asaas em **Baixa automática pelo Asaas**, no Perfil da empresa, o sistema reconhece sozinho o Pix que a família gera na área da família. Ele aparece em **Pix a confirmar**, em Contas a receber, e você dá a baixa em **Confirmar recebimento**.

O sistema não emite boleto. "Boleto" é só uma forma que você escolhe ao registrar um pagamento.

## Como lançar uma entrada avulsa

1. Clique em **+ Nova entrada**.
2. Preencha **Descrição**, **Valor** e **Data de vencimento**. Se quiser, ligue a uma festa em **Festa vinculada**.
3. Em **Status inicial**, escolha A receber ou Pago (neste caso, informe a data do recebimento).
4. Clique em **Salvar entrada**.

## Como acompanhar atrasos

Use o filtro **Vencidos**. Parcelas atrasadas também aparecem nos Alertas do Financeiro e em **Precisa de atenção** no [Dashboard](/admin/dashboard). Se você não vê o Financeiro, peça a quem tem acesso de Gestão.
