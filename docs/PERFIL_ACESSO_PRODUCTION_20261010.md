# Perfil da Kidmais — acesso negado à Mary

## Evidência atual

Felipe informou que antes via os dados e a logo e forneceu captura da URL `https://manager.kidmaisfestas.com/admin/configuracoes/perfil-empresa`. A imagem mostra conta Mary, empresa ativa Kidmais, papel Gestão, erro “Sem concessão ativa para esta capacidade do perfil” e mensagem “Outra conta administra as concessões deste perfil”. Não exibe os dados do cadastro; isso não comprova exclusão ou preservação dos dados/logo.

Leitura do painel Render confirmou esse domínio no serviço `srv-dak77m2d0e5s73b8rkkg`, branch production, commit LIVE `4af8b38e52c8b8c5724ade980d900face0c73562`. [Captura dos metadados](evidencias/perfil-domain-production-20261010.png). Nenhum domínio ou configuração alterado.

O componente publicado `components/admin/PerfilEmpresa.tsx` só exibe a mensagem sobre outra conta quando a resposta de elegibilidade retorna `ADMINISTRADOR_EXISTENTE`. `lib/perfil/criacao.ts` define administrador elegível como conta ativa, Gestão ativa no tenant e concessão ativa `PERFIL_ADMINISTRAR_CONCESSOES`. `lib/perfil/autorizacao.ts` exige concessão explícita `PERFIL_CONSULTAR` além da Gestão. Portanto, Gestão por si só não autoriza consultar esse perfil. A causa imediata mostrada é autorização negada; ainda não foi conferido qual administrador existe, se Mary perdeu uma concessão, ou se mudou a associação perfil/tenant.

Dez testes locais existentes de autorização/criação/tenant passaram com executores simulados, sem banco ou rede. Não comprovam o estado de produção. Nenhum código de aplicação foi alterado ou permissão relaxada.

## Leitura concreta preparada — aguardando autorização

Uma única sessão Shell do web existente `srv-dak77m2d0e5s73b8rkkg`, workspace `tea-daidbj95efls73d2bcf0`, até cinco minutos; pode haver cobrança por duração no plano atual. Banco privado fixo `kidmais_production`, host `dpg-dak750gae00c73fudmg0-a:5432`, identidade/TLS conferidos antes da consulta. Guardas do comando anterior preservadas, transação somente leitura, timeouts e fechamento/rollback. Nenhum novo serviço, deploy ou alteração de rede/env/segredos.

[SQL de diagnóstico](../database/checks/20261010_kidmais_perfil_acesso_production.sql) e [comando exato](evidencias/kidmais-perfil-acesso-production-comando-20261010.txt) prontos. Sintaxe e aspas conferidas offline. Alvo pelo código legado exato `kidmais`, usado pela associação da aplicação; esse diagnóstico não confirma identidade fiscal para isenção. Não pesquisa outros códigos ou nomes aproximados.

Saída limitada aos IDs/nome/status da empresa alvo e perfil associado; booleanos de CNPJ preenchido/conferente, logo vigente presente e rascunho presente; permissões ativas e quantidade revogada das contas Mary (nome exato mostrado) e Felipe (e-mail previamente confirmado); IDs e nomes dos administradores elegíveis desse perfil. Não retorna e-mails, CNPJ alternativo, imagem, JSON integral, endereços, senhas, tokens, faturas ou dados de outras empresas. Conta chamada Mary não é tratada como identidade inequívoca para conceder acesso; duplicidade exige confirmação posterior.

Zero resultado, múltiplos perfis/empresas, conexão/fonte divergente ou falha: registrar e fechar, sem repetir ou ampliar o SQL. Após salvar saída sanitizada, exit e fechar a aba, sem reabrir. Nenhuma concessão, revogação, recriação de cadastro, aplicação de rascunho, alteração de logo/CNPJ, isenção, cobrança ou teste de funcionalidade em produção.

O próximo ajuste depende do resultado: se falta somente consulta, preparar concessão mínima auditada para a conta inequivocamente conferida; se associação está incorreta, corrigir sua origem com teste isolado; se dados/logo não estão no perfil vigente, investigar histórico/recuperação em escopo posterior. Nenhuma dessas hipóteses autoriza escrita antecipada. Não recriar perfil sobre dados existentes.

A aprovação dessa nova leitura decorre de `OPERACAO_AGENTES.md`: “Acesso direto a banco deve estar explicitamente no escopo e ter o destino validado”. As autorizações anteriores eram consultas únicas pelo CNPJ, já encerradas, e não abrangiam diagnóstico de permissões.

## Resultado autorizado

Felipe aprovou o diagnóstico somente leitura. Uma execução encontrou empresa Kidmais ATIVA, um único perfil associado, código EMP-e9123ab8. [Resultado](evidencias/kidmais-perfil-acesso-production-resultado-20261010.json) e [captura](evidencias/kidmais-perfil-acesso-production-resultado-20261010.png). Mary: conta e Gestão ativas, nenhuma capacidade do perfil, zero concessões revogadas encontradas. Felipe: conta e Gestão ativas, quatro capacidades ativas, administrador elegível único retornado. Não é evidência de concessão anterior à Mary nem de quando o acesso mudou.

O CNPJ atual não está preenchido; não há rascunho; a última revisão aplicada não tem logoDataUrl preenchida, ou não existe revisão aplicada. Não foi consultado histórico de conteúdo para distinguir esses casos. O perfil existe, mas não se comprova preservação/exclusão histórica dos dados. Não recriar cadastro ou repor CNPJ/logo por inferência.

O comando concluiu, fechou a conexão SQL; exit enviado e aba fechada dentro do limite de cinco minutos. Uma tentativa de enviar exit pelo índice antigo falhou sem enviar input; índice atualizado pela árvore e exit enviado, sem executar novamente a consulta. Lista de abas vazia. Nenhuma permissão, dado, cobrança, rede, credencial ou deploy alterado.

Próximos caminhos: Felipe pode abrir o perfil usando a própria conta administradora e conferir Histórico/concessões na interface. Para correção automática, primeiro definir as capacidades pretendidas da Mary e preparar concessão mínima auditada, com autorização própria. Para recuperar dados anteriores, preparar leitura do histórico somente do UUID do perfil confirmado; identificar a revisão de origem antes de propor qualquer restauração.

Leitura seguinte preparada, ainda não executada: [SQL](../database/checks/20261010_kidmais_perfil_historico_production.sql) e [comando](evidencias/kidmais-perfil-historico-production-comando-20261010.txt). Mesmo serviço/host/banco/TLS/READ ONLY, uma nova sessão única até cinco minutos; só últimas 30 revisões do UUID ef9fc17a-d1e5-4ed3-b7ff-043f8eb6c3c8 / código EMP-e9123ab8, empresa UUID 7e990a2b-e64b-4630-9aae-4646fe936ede / código kidmais. Saída número/edição/estado/aplicado_em e booleanos de nome/CNPJ/logo presentes e correspondência do CNPJ conhecido. Sem conteúdo completo, imagem, CNPJ alternativo, outros perfis ou escrita. Zero/falha/alvo divergente encerra sem ampliar. Sintaxe/aspas conferidas offline; autorização solicitada para esse escopo novo. Não pressupõe que o histórico exista ou esteja completo. Não concede isenção ou acesso à Mary.
