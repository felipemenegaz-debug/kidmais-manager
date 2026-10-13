# S11 — disponibilidade e W0, 13/10/2026

Reserva da frente de lancamento: 13/10/2026, 06:00–08:00 America/Sao_Paulo (09:00–11:00 UTC). Sem push/merge, deploy web ou cron, mudanca de variaveis, migration ou testes concorrentes. Bloco 2 do lancamento nao iniciou e fica aguardando a conclusao/liberacao do S11. A reserva nao executa nem aprova o plano S11 v5. Nao retomar operacoes automaticamente se a E6/conclusao nao estiver entregue ao fim das duas horas.

Consulta Render/Git em torno de 05:45–05:47 BRT:

- Web srv-daif418ae00c73e8k2gg LIVE 19b08b1933214b3f32392a36cdf248e71a9eed68, deploy dep-db6ucuij9qps73aj3420, finalizado 05:12:52 BRT. origin/staging mesmo SHA, sem deploy em andamento na lista consultada.
- Cron crn-db493i142hec73ahmoe0 LIVE e819772dcf71ebd2b47c02ed38fcf5ade49d0b9d, deploy dep-db67115ckfvc73ccg9lg. Log 08:45:19Z confirma APLICAR. Execucao automatica a cada cinco minutos continua; a reserva nao suspende cron, nem promete ausencia de reconciliacao automatica. Se o S11 exigir parar essa rotina, preparar/autorizar a mudanca antes da janela, sem agir por inferencia.

Frente Módulo de convite virtual: confirmacao lida no thread 01a11deb-a7a0-7a00-ab41-54c5198eb7fb, resposta de 13/10 05:42 BRT: sem merges, deploys, variaveis ou testes em staging ate liberacao de Felipe. Nenhuma mensagem enviada a outro thread por esta frente.

Shell unico do web staging, instancia gjsqj, aberto somente para leitura de configuracao. Executado:

```text
node scripts/configuracao-homologacao-staging.cjs --conferir-restauracao
{"resultado":"RESTAURADA","registro":{"COTACAO_PUBLICA_POR_EMPRESA":{"presente":false,"valor":null},"ASSINATURA_PLANOS_ATIVOS":{"presente":false,"valor":null}},"divergencias":[]}
```

Outra leitura apenas de presenca confirmou CADASTRO_PUBLICO_ATIVO, USUARIOS_CRIACAO_DIRETA, ASSINATURA_PLANOS_ATIVOS e COTACAO_PUBLICA_POR_EMPRESA ausentes; SHA da instancia igual ao web LIVE e serviceId igual ao staging fixado. Sem valores de secrets, sem banco, sem escrita/configuracao/deploy. Screenshot s11-w0-restaurada-20261013.png; Shell encerrado antes de 05:47 BRT.

Nao existe deploy de restauracao do Bloco 2: ele nao iniciou. O deploy LIVE atual e de Convites V1, e o W0 prova a configuracao conferida. Nao gerar redeploy/rollback apenas para preencher esse item. O alvo do S11 deve ser confirmado pela frente do painel antes de executar, pois web e cron possuem SHAs distintos.
