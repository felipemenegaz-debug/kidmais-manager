# Deploy enxuto: testes no CI, só o build no Render (30/12/2026)

Implementa a "Opção 2" de [DEPLOY_BUILD_20261023.md](DEPLOY_BUILD_20261023.md). Motivo: o Render cobra por minuto de build, e cerca de 24 dos 32 min de cada deploy eram testes, lint e `tsc` que o CI já tinha feito.

## O que muda

- **Render (staging):** `npm ci --include=dev && npm run build:render`. O script `scripts/build-render.cjs` confere o worker de PDF, apaga a saída anterior, roda o `next build` (que ainda checa os tipos), lê um PDF no asset e apaga `.next/cache`.
- **CI:** o check completo continua igual. Em máquina de até 2 CPUs roda dois arquivos de teste por vez; o padrão do Node era um.
- **Título das execuções do CI:** começa pelo SHA que foi testado. Na PR, é o merge dela com a base. O portão do deploy lê esse SHA.

## Regras novas

### Antes do deploy

O build do Render deixa de barrar código com teste quebrado. Antes de todo deploy:

```
node scripts/ci-verde.cjs --sha <sha completo>
```

Publicar só com saída 0. Em staging, conta a última execução do CI no push daquele commit. Em production, que não tem CI de push, conta o CI da PR, desde que o merge testado tenha os mesmos arquivos do que será publicado. Se a base andou depois do CI, o portão recusa: atualizar a branch da PR com a base e esperar o CI **antes** do merge. Usa `GITHUB_TOKEN`, `GH_TOKEN` ou o login do `gh`.

### Antes do merge que altera o `render.yaml`, e de todo merge em production

```
node scripts/ci-verde.cjs --pr <número>
```

Juntar só com saída 0 e com o ambiente reservado, para a base não andar no meio. A sincronização do Blueprint pode disparar um deploy de staging assim que o `render.yaml` muda, antes do CI do push. Com a PR testada sobre a ponta atual, o que esse deploy publica já é o conteúdo aprovado.

Limites: PR testada antes desta mudança não tem o SHA no título e não serve de prova. Os dois portões são comandos; o Render não os exige sozinho. Reaproveitar o CI da PR no push de staging foi tentado e retirado na revisão: dava para pular os testes mudando o próprio verificador.

## Ordem de aplicação

1. Merge desta PR em staging, só com `--pr` saindo 0. O Blueprint "Kidmais Manager Staging" está com sincronização automática (lido em 30/12/2026): o merge deve trocar o comando de build de staging sozinho e pode disparar um deploy. Conferir o comando no serviço depois; se não mudou, trocar no painel.
2. Primeiro deploy de staging com "Clear build cache & deploy", para descartar os 11 GiB acumulados. Medir minutos e tamanho enviado.
3. Levar o código para production **antes** de trocar o comando de lá, porque `build:render` precisa existir na branch. Depois trocar no painel, com autorização de Felipe.

**Volta:** recolocar `npm ci --include=dev && npm run check:v1:static` no comando de build. Nenhum dado ou schema muda.
