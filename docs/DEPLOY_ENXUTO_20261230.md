# Deploy enxuto: testes no CI, só o build no Render (30/12/2026)

Implementa a "Opção 2" de [DEPLOY_BUILD_20261023.md](DEPLOY_BUILD_20261023.md). Motivo: o Render cobra por minuto de build. No deploy de staging `dep-dcqfcvflk1mc73b3ehdg` (30/12/2026), pelos logs, cerca de 24 dos 32 min de build foram testes (21), lint (2) e `tsc` (1), que o CI já tinha feito.

## O que muda

- **Script novo:** `npm run build:render` (`scripts/build-render.cjs`) confere o worker de PDF, apaga a saída anterior, roda o `next build` (que ainda checa os tipos), lê um PDF no asset e apaga `.next/cache`. O comando de build dos serviços só muda depois, na ordem abaixo; esta PR não altera o `render.yaml`.
- **CI:** o check completo continua igual. Em máquina de até 2 CPUs roda dois arquivos de teste por vez; o padrão do Node era um.
- **CI de push em production:** o CI passa a rodar também depois do merge em `production`, como já roda em `staging`.

## Regra nova antes do deploy

O build do Render deixa de barrar código com teste quebrado. Antes de todo deploy:

```
node scripts/ci-verde.cjs --sha <sha completo>
```

Publicar só com saída 0: a última execução do CI de push para aquele commit terminou com sucesso. Sem execução, em andamento, com falha, cancelada ou sem resposta do GitHub, recusa. Um push mais novo cancela o CI do anterior: publicar a ponta da branch, que é a que tem o CI completo. O CI da PR não conta, porque testa a PR com a base daquela hora, e não o commit que vai ao ar. Usa `GITHUB_TOKEN`, `GH_TOKEN` ou o login do `gh`.

Em production, vale depois que esta mudança chegar à branch `production`. Até lá não há CI de push e o portão recusa; segue o procedimento atual, com o check completo no build.

Limites: o portão é um comando; o Render não o exige sozinho. Se o GitHub Actions estiver parado, o portão recusa tudo: esperar, ou voltar ao comando com o check completo (ver "Volta").

## Ordem de aplicação

O comando de staging muda no serviço antes de mudar no `render.yaml`. Assim, quando o arquivo entra, a sincronização do Blueprint encontra o serviço já igual e não deve ter o que publicar.

1. Merge desta PR em staging, sem `render.yaml`. Esperar o CI do push e `--sha` com saída 0.
2. Com a ponta de staging aprovada e o ambiente reservado, anotar o comando atual do serviço e trocá-lo por `npm ci --include=dev && npm run build:render`. Se a troca disparar um deploy, ele publica essa ponta aprovada.
3. Primeiro deploy com "Clear build cache & deploy", para descartar o cache acumulado. Medir minutos e tamanho enviado.
4. Segunda PR, só com o `buildCommand` do `render.yaml` igual ao do serviço. Juntar sozinha, com o ambiente reservado, o CI da PR verde e a branch atualizada com a ponta de staging. Conferir depois o comando no serviço e se houve deploy; se houve, esperar o CI do push e, se ele falhar, voltar à versão anterior no Render. Até ela entrar, nenhuma outra PR deve mexer no `render.yaml`: a sincronização devolveria o comando antigo.
5. Production: com autorização de Felipe, a primeira release leva esta mudança ainda com o comando atual, porque `build:render` precisa existir na branch. Só depois trocar o comando no painel, anotando antes o que estava lá.

**Volta:**

- Staging: recolocar no serviço o comando anotado (`npm ci --include=dev && npm run check:v1:static`). Se a segunda PR já entrou, reverter também o `render.yaml` por PR; sem isso, a próxima sincronização traz o build enxuto de volta.
- Production: recolocar no painel exatamente o comando anotado antes da troca.

Nenhum dado ou schema muda.
