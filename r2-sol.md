# production-audio-textos-20261202 — rodada r2

A branch `release/production-audio-textos-20261202` já tinha as cinco entregas consolidadas em `cc7253af`, sobre `origin/production` (`483f6595`). A r2 acrescentou à árvore de trabalho as duas linhas da PR #581 (`dd42f5d6`, commit `ffeec844`) que classificam os seis campos da tabela `operacao_migration_tentativas`, criada pela migration 129. Os dois arquivos `scripts/regressao-v1-postgres-falhas*` estão ausentes da base, por isso ficaram de fora conforme a autorização. O índice e o HEAD continuam como estavam. A incorporação do ajuste no histórico cabe ao maestro.

## Conflitos e diferenças em relação a staging

| Arquivo | Resolução mantida na r2 |
| --- | --- |
| `docs/PROMOCAO_UNICA_PRODUCTION_20261112.md` | Inclui a 144 entre 143 e 145 no roteiro de production. |
| `scripts/conferir-antecessoras-116.test.cjs` | Inclui as duas travas da 144 na fixture e preserva a 145. |
| `scripts/migration-generico-production.cjs` | Inclui definição e hashes dos SQLs da 144, reservada ao registro. Preserva a 145. |
| `scripts/migration-generico-production.test.cjs` | Atualiza lista fechada, hashes e recusa de aplicação direta da 144. |
| `scripts/production/check-migrations.mjs` | Inclui a 144 no inventário e na lista que exige autorização. |
| `scripts/production/production.test.mjs` | Atualiza a expectativa do inventário, ordenado por nome de arquivo, e a exigência de autorização da 144. |
| `scripts/promocao-production-ordem.cjs` | Mantém a sequência 143, 144, 145. A 144 exige a 060 no schema e segue a 143 no registro. |
| `scripts/promocao-production-ordem.test.cjs` | Inclui a 144 nas etapas pelo registro e atualiza a exclusão da lista do aplicador genérico. |
| `scripts/registro-migrations-banco.cjs` | Mantém a sequência 143, 144, 145. A 144 segue a 143 e dispensa portão de deploy. A 145 continua com a 136 como antecessora. |
| `scripts/registro-migrations-banco.postgres.test.cjs` | Usa 136 e 143 na preparação do caso da 144 e mantém os casos da 145. |
| `scripts/registro-migrations-banco.test.cjs` | Confere a ordem, a antecessora da 144 e a ausência de portão. |
| `lib/assinatura/limites-unidades-estatica.test.ts` | O ajuste da #596 se refere à entrega de unidades, ausente da base e fora do recorte. |

As resoluções preservam a cadeia de production e omitem as migrations 138–140. A conferência de arquivos modificados contra `origin/staging` identificou, além das resoluções acima, três diferenças.

- `lib/guarda/mapa-dados.ts` inclui a classificação autorizada da #581 e preserva os campos e tabelas da base de production. As duas tabelas de unidades ficam de fora.
- `docs/lgpd/CALENDARIO-DE-ELIMINACOES.md` recebe as referências legais da #596. O parágrafo de eliminação de comprovantes de `8a923682` ficou fora do recorte.
- `scripts/regressao-v1-selecao.cjs` inclui as entradas de áudio e o modelo 145 para a conferência do mapa. As demais diferenças decorrem de suítes de staging fora do recorte.

O diff entre `origin/production` e a árvore cobre 80 arquivos dos deltas autorizados e o relato já versionado da r1. O presente relato fica fora do código do recorte. As comparações usaram as referências Git locais.

Os três textos e seus registros no manifesto são iguais aos de `origin/staging`. O histórico anterior é igual ao de `origin/production`, incluindo o arquivo e o hash dos Termos do Fundador de 2026-12-01. `lib/inteligencia/modelos/transcricao.ts` é idêntico aos blobs de `origin/staging` e `fc5a196c`.

| Versão vigente | SHA-256 |
| --- | --- |
| `2026-12-02-termos` | `524847fa7e3c44968ed7b089a31f0cec57b35d9a2a752225ec32c1737c46cc31` |
| `2026-12-02-privacidade` | `715289ae57fbc2f964415f6db93c7e50adb7948c1511d5108aef647ad45c5adb` |
| `2026-12-02-dpa` | `dbd2faf35d612fe1e20ac3f46d016b62cf2bc373178d5bfb0387be69dba5cbcb` |

## Verificação

- `npm.cmd run check:v1:static` passou no Node 24.20.0 com 6.183 unitários, 103 mocks, lint com cinco avisos e zero erros, TypeScript, build e leitura do PDF. Usei o executável `npm.cmd` porque o PowerShell bloqueia o shim `npm.ps1`. O CI usa Node 22.23.2.
- Rodei com `node --test` os passos do CI de aplicador genérico de production, genérico de staging e antecessoras, blocos de promoção, ordem e ensaio local. Arquivos em `scripts/`: `migration-generico-production.test.cjs`, `migration-generico-staging.test.cjs`, `conferir-antecessoras.test.cjs`, `conferir-antecessoras-116.test.cjs`, `bloco-shell-promocao-production.test.cjs`, `bloco-shell-118-production.test.cjs`, `promocao-production-ordem.test.cjs` e `ensaio-promocao-local.test.cjs`. Incluí `registro-migrations-banco.test.cjs`, `registro-migrations-banco.postgres.test.cjs` e `production/production.test.mjs`. Foram 225 aprovados, zero falhas e 29 pulados por falta de opt-in PostgreSQL.
- Rodei também o passo de recuperação do CI em grupos com `node --test`. As suítes sem os dois testes de blocos de Shell tiveram 114 aprovações. Elas são `reparo-bloqueios-producao-20261020.test.cjs`, `assinatura-cron-producao-20261020.test.cjs`, `assinatura-cron.test.cjs`, `assinatura-renovacao-cron.test.cjs`, `creditos-manutencao-cron.test.cjs`, `assinatura-reconciliar.test.cjs`, `assinatura-reconciliar-preservacao.test.cjs`, `recuperacao-pagamentos-producao.test.cjs`, `b23-prova-base.test.cjs`, `recuperacao-neutras-b14.test.cjs` e `reparo-bloqueios-production.test.cjs`.
- Rodei `node --test scripts/bloco-shell-recuperacao-b14.test.cjs` isolado duas vezes. Ambas deram 3/5. O Git Bash recebeu `Permission denied` no `mkdir -p` sob o perfil do Windows durante a preparação, antes da colagem em PTY. O mesmo erro ocorreu com a árvore B-14 reconstruída dos blobs locais de `origin/production`. A base tem 59 arquivos no fecho e o recorte tem 63.
- No diagnóstico em memória, mudei apenas os `mkdir -p` dos destinos temporários para caminhos relativos ao diretório de teste. A colagem em PTY real passou, com os dois códigos de saída esperados, tanto na base quanto no recorte. Cada execução ficou em 5/5. `bloco-shell-reparo-bloqueios-producao-20261020.test.cjs` ficou em 9/9 com a mesma adaptação de diagnóstico. As suítes nativas exercitaram a limitação do sandbox Windows. A passagem sem adaptação no Ubuntu do CI ainda precisa ser confirmada. Nenhum arquivo de teste ou bloco operacional foi alterado na r2.
- `git diff --check origin/production` passou. A conferência local confirmou as seis classificações da 129 e que a ausência da chave de áudio desliga a função.

## Operação pendente

A publicação requer aplicar a migration 144 pelo registro, sob autorização, com a 060 no schema e a 143 concluída no registro. A publicação mantém o áudio desligado com `WHATSAPP_ATENDIMENTO_AUDIO` ausente ou com valor diferente de `true`. Nenhuma variável nova é obrigatória para subir o serviço. Uma ativação posterior depende da conferência de reaceites de `docs/lgpd/REACEITE-EMPRESA-EXISTENTE.md`.
