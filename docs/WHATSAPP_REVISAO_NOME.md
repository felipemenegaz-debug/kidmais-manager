# Revisão do nome de exibição do WhatsApp

A rota POST /api/integracoes/meta/webhook reconhece [phone_number_name_update](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/phone_number_name_update). A assinatura do corpo continua obrigatória. O recebimento da decisão independe do atendimento, pois a linha de autenticação pode ser exclusiva da plataforma. Nenhuma mensagem, troca de nome ou ativação do número é disparada.

## Consulta

- Em /desenvolvedor, o resumo restrito mostra as últimas 20 linhas com atualização no ambiente e aplicativo atuais, identificadas pelo final do número. Permite acompanhar a linha de autenticação mesmo sem conexão com um buffet.
- Em /admin/configuracoes/meta, a área WhatsApp apresenta a decisão da conexão ativa da empresa após a verificação das permissões de gestão. A associação exige ambiente, app, WABA e número completo normalizado. A conexão deve ser única e anterior ao evento. A leitura reconfere empresa e conexão. Em caso de ambiguidade a decisão fica só na plataforma.
- Recarregue a página após a entrega. A ausência de evento não indica aprovação nem análise pendente. A tela mostra a última notificação recebida, sem consultar o histórico da Meta. Para decisões anteriores à implantação, consulte o Gerenciador do WhatsApp.

## Publicação e recuperação

Preparação local em 22/12/2026. A migração 173 segue a 171 pelo registro. Validar primeiro em homologação com autorização específica. Conferir META_APP_ID, META_APP_SECRET e KIDMAIS_DEPLOY_ENV do ambiente sem expor valores. Aplique a 173 pelo registro antes de liberar o código. A consulta tolera ausência da tabela. Uma falha na gravação de uma atualização válida retorna 503 para nova tentativa da Meta.

Cada ambiente, aplicativo, conta e telefone mantém somente o evento mais recente. Em empate de segundo uma decisão final substitui uma provisória. Repetições da mesma decisão não geram novos registros. Os logs da rota trazem contagens, sem o conteúdo do evento.

Com dados sintéticos, validar aprovação, rejeição, reentrega, linha sem conexão e troca de empresa. Para recuperar, volte primeiro o código e mantenha a tabela com dados. O script de reversão exige tabela vazia, confirmação expressa e ausência de tentativa ativa no registro. Não altere a assinatura da Meta para reverter a interface.
