# production-audio-textos-20261202 — rodada r1

A árvore de trabalho da branch `release/production-audio-textos-20261202` contém os deltas de primeiro pai de `5fc43bcb`, `31c716cd`, `cbf6c2ad`, `ac4e88b4` e `fc5a196c`, aplicados nessa ordem por comparação de três vias. A rodada vedava escrita no índice, então não executei `git cherry-pick`, `git add` ou commit. O HEAD continua em `483f6595`. A conferência do escopo incluiu arquivos novos e modificados na árvore, que ainda não aparecem no diff entre commits.

## Bloqueio

A PR #596 passa a rodar a conferência do mapa de dados no modelo 145, cuja receita inclui a migration 129. O mapa da base de produção omite seis colunas de `operacao_migration_tentativas`. Confirmei a omissão chamando `conferirMapa` com as colunas declaradas no SQL da 129, sem conexão com banco. A classificação foi corrigida pela PR #581 (`dd42f5d6`, commit `ffeec844`), ausente de production. O ajuste é no mapa usado pelo código de guarda. Parei antes de incorporá-lo. Felipe precisa decidir se autoriza incluir apenas essa classificação ou se prefere tratar a dependência em outro recorte.

## Conflitos e diferenças em relação a staging

| Arquivo | Resolução |
| --- | --- |
| `docs/PROMOCAO_UNICA_PRODUCTION_20261112.md` | Acrescentei a 144 entre 143 e 145, preservando o roteiro de production. |
| `scripts/conferir-antecessoras-116.test.cjs` | Incluí as chaves de trava da 144 nos dois ambientes da fixture, preservando a 145. |
| `scripts/migration-generico-production.cjs` | Incluí a definição e os hashes dos SQLs da 144, reservada ao registro. Mantive a definição da 145 da base de production. |
| `scripts/migration-generico-production.test.cjs` | Ajustei as expectativas da lista fechada, dos hashes e da recusa de aplicação pelo genérico. |
| `scripts/production/check-migrations.mjs` | Incluí a 144 no inventário aprovado e na lista que exige autorização. A cadeia lógica segue 143, 144, 145. |
| `scripts/production/production.test.mjs` | Atualizei o inventário por nome de arquivo e a expectativa de autorização da 144. A data do nome do SQL da 144 antecede a da 143. |
| `scripts/promocao-production-ordem.cjs` | Registrei a 144 entre 143 e 145, com a 060 como pré-requisito de schema e a 143 como antecessora no registro. |
| `scripts/promocao-production-ordem.test.cjs` | Incluí a 144 entre as etapas pelo registro e na exclusão da lista executada pelo aplicador genérico. |
| `scripts/registro-migrations-banco.cjs` | Ordem 143, 144, 145. A 144 segue a 143 e dispensa portão de deploy. A antecessora da 145 continua sendo a 136. |
| `scripts/registro-migrations-banco.postgres.test.cjs` | Trouxe o caso da 144 e adaptei a preparação para usar 136 e 143. Preservei os casos da 145 da base de production. |
| `scripts/registro-migrations-banco.test.cjs` | Conferi a ordem, a antecessora da 144 e a ausência de portão. |
| `lib/assinatura/limites-unidades-estatica.test.ts` | A modificação da PR #596 é específica do plano de unidades, que está fora da fatia. O teste permanece ausente da árvore. |

As resoluções de ordem, inventário e registro mantêm as migrations da base de production e omitem 138–140. No mapa de dados, excluí as duas tabelas de unidades introduzidas no delta da PR #596. No calendário LGPD, apliquei a atualização das referências legais da PR #596. O parágrafo de staging sobre eliminação de comprovantes veio depois, em `8a923682`, fora do recorte. Em `scripts/regressao-v1-selecao.cjs`, apliquei somente as entradas de áudio e a mudança do modelo do mapa para 145. As demais diferenças desse seletor são de suítes fora do recorte.

Os arquivos dos três textos 2026-12-02 produzem os SHA-256 do manifesto de `origin/staging`. O histórico e os hashes anteriores, incluindo os Termos do Fundador de 2026-12-01, foram preservados. `lib/inteligencia/modelos/transcricao.ts` é idêntico ao blob de `origin/staging` e de `fc5a196c`.

## Verificação

- `npm run check:v1:static` passou (6.183 unitários, 103 mocks, lint sem erros com cinco avisos, TypeScript, build e leitura do PDF). A versão de Node disponível era 24.20.0. O CI fixa 22.23.2.
- `npm run production:test` passou (37 testes).
- `node --test` com `scripts/migration-generico-production.test.cjs`, `scripts/migration-generico-staging.test.cjs`, `scripts/conferir-antecessoras.test.cjs`, `scripts/conferir-antecessoras-116.test.cjs`, `scripts/promocao-production-ordem.test.cjs`, `scripts/ensaio-promocao-local.test.cjs`, `scripts/bloco-shell-promocao-production.test.cjs`, `scripts/bloco-shell-118-production.test.cjs`, `scripts/registro-migrations-banco.test.cjs` e `scripts/registro-migrations-banco.postgres.test.cjs` saiu com código 0 (188 passaram, 29 pulados). Os testes PostgreSQL ficaram sem opt-in.
- `node --test` com o grupo de recuperação do CI (`scripts/reparo-bloqueios-producao-20261020.test.cjs`, `scripts/bloco-shell-reparo-bloqueios-producao-20261020.test.cjs`, `scripts/assinatura-cron-producao-20261020.test.cjs`, `scripts/assinatura-cron.test.cjs`, `scripts/assinatura-renovacao-cron.test.cjs`, `scripts/creditos-manutencao-cron.test.cjs`, `scripts/assinatura-reconciliar.test.cjs`, `scripts/assinatura-reconciliar-preservacao.test.cjs`, `scripts/recuperacao-pagamentos-producao.test.cjs`, `scripts/b23-prova-base.test.cjs`, `scripts/bloco-shell-recuperacao-b14.test.cjs`, `scripts/recuperacao-neutras-b14.test.cjs` e `scripts/reparo-bloqueios-production.test.cjs`) teve 121 aprovados e sete falhas nas duas suítes de Shell. O Git Bash recebeu `Permission denied` em `mkdir -p` com o caminho Windows do temporário. Na repetição dessas duas suítes, converti o caminho de `mkdir` para MSYS apenas no processo de teste. Passaram 13 de 14. A colagem em PTY do B-14 continuou falhando na conferência dos arquivos entregues.
- `git diff --check` passou. A conferência de escopo encontrou 80 arquivos do recorte, além deste relato, e confirmou a ausência de alterações no índice.

## Operação pendente

Quando o recorte estiver liberado, a migration 144 requer autorização e aplicação pelo registro, com a 060 no schema e a 143 concluída no registro. Para a publicação com áudio desligado, `WHATSAPP_ATENDIMENTO_AUDIO` deve ficar ausente ou com valor diferente de `true`. Nenhuma variável nova é obrigatória para subir o serviço. A ativação posterior depende da conferência de reaceites e do procedimento em `docs/lgpd/REACEITE-EMPRESA-EXISTENTE.md`. Esta rodada não executou migrations, alteração de variáveis ou deploy.
