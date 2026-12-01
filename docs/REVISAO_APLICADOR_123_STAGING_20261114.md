# Revisão curta classe A — PR #418, aplicador 123 staging

Data UTC: 2026-11-14T22:04:26.676Z. Revisor: Codex. Head ed4105501027b2122b721add4b1f731d3511043d, base 91318fac7b247a105b548422045177c60b4bb5ff; metadados conferidos no GitHub.

**APROVADA COM RESSALVAS.** Nenhum P0/P1/P2 identificado no escopo.

- P3: docs/APLICAR_123_STAGING_20261114.md:25 — o Node está em comando independente da cadeia cd/echo/sha256sum; um hash divergente não impede CONFERIR e seu sucesso pode imprimir codigo=0. A regra textual manda parar por hash divergente, mitigando no procedimento assistido. Recomenda-se condicionar Node ao sucesso da cadeia e preservar o código da falha. Achado por leitura da semântica Shell; tentativa de probe Bash local não iniciou (status 3221225794), portanto não alegada como reprodução dinâmica.
- Alvo: adaptador reutiliza validação rígida da 116, serviço/ambiente/host/porta/banco exatos, opções PG herdadas e parâmetros de URL recusados; identidade do servidor é conferida. Nenhum caminho normal encontrado para production/outro banco.
- Ordem: alvo/disco/backup/hashes → preflight READ ONLY (identidade/estado/privilégios/precheck) → marcador wx → nova identidade/estado/privilégios → transação precheck/corpo/postcheck/COMMIT.
- Falhas capturadas: núcleo distingue NAO_COMMITADA, DESFEITA_PELO_SERVIDOR, INDETERMINADO e CONFIRMADO. Snapshot em memória antecede gravação; saída conserva situação quando falha o marcador. Falha antes da etapa transacional pode ter commits vazio; nenhum COMMIT foi enviado. Interrupção abrupta do processo exige reconciliação, não equivale a rollback confirmado.
- Hashes: 4/4 do documento conferidos diretamente com git show do head (blobs LF); hashes dos SQL também conferidos pelos testes. Guarda do genérico permite somente os dois nomes da 123 staging; passo de CI correto.
- Validação: adaptador 7/7 + genérico 24/24 = 31/31, clientes simulados, sem banco/rede de dados. Primeira tentativa: 25/31, seis EPERM em rename no Temp do sandbox; repetição com Temp próprio no workspace: 31/31. Temporários de ambas removidos. CI remoto run 43644599265 success no head. Sem dependências instaladas, servidor ou cluster criado.

Limites: apenas os cinco arquivos solicitados e dependências pertinentes; SQL da F1 não reaberto. Nenhum banco real, merge, deploy, backup ou aplicação executado. PITR e estado implantado precisam ser conferidos pelo operador na execução; este parecer não os comprova. Próximo: organizador registrar P3; manter parada manual por qualquer hash divergente, conferir quatro OK e resultado esperado, e obter autorização operacional de Felipe.
