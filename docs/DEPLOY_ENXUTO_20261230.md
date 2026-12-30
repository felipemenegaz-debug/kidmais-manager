# Deploy enxuto: testes no CI, só o build no Render (30/12/2026)

Implementa a "Opção 2" de [DEPLOY_BUILD_20261023.md](DEPLOY_BUILD_20261023.md). Motivo: o Render cobra por minuto de build, e cerca de 24 dos 32 min de cada deploy eram testes, lint e `tsc` que o CI já tinha feito.

## O que muda

- **Script novo:** `npm run build:render` (`scripts/build-render.cjs`) confere o worker de PDF, apaga a saída anterior, roda o `next build` (que ainda checa os tipos), lê um PDF no asset e apaga `.next/cache`. O comando de build dos serviços só muda depois, na ordem abaixo; esta PR não altera o `render.yaml`.
- **CI:** o check completo continua igual. Em máquina de até 2 CPUs roda dois arquivos de teste por vez; o padrão do Node era um.
- **SHA testado:** um passo do job `ci` traz no nome o commit que foi testado. Na PR, é o merge dela com a base. O portão do deploy lê esse passo.

## Regras novas

### Antes do deploy

O build do Render deixa de barrar código com teste quebrado. Antes de todo deploy:

```
node scripts/ci-verde.cjs --sha <sha completo>
```

Publicar só com saída 0. Se houve CI de push para o commit (staging), só a última execução dele decide: em andamento ou com falha, recusa. Se não houve (production não tem CI de push), conta o CI da PR, desde que o merge testado tenha os mesmos arquivos do que será publicado. Se a base andou depois do CI, o portão recusa: atualizar a branch da PR com a base e esperar o CI **antes** do merge. Usa `GITHUB_TOKEN`, `GH_TOKEN` ou o login do `gh`.

Em production, os dois portões só valem depois que esta mudança estiver na branch `production`. Até lá, as PRs de lá não registram o SHA testado e o portão sempre recusa; segue o procedimento atual, com o check completo no build.

### Antes do merge que altera o `render.yaml`, e de todo merge em production

```
node scripts/ci-verde.cjs --pr <número>
```

Juntar só com saída 0 e com o ambiente reservado, para a base não andar no meio. A sincronização do Blueprint pode disparar um deploy de staging assim que o `render.yaml` muda, antes do CI do push. Com a PR testada sobre a ponta atual, o que esse deploy publica já é o conteúdo aprovado.

Limites: PR testada antes desta mudança não registra o SHA e não serve de prova. Os dois portões são comandos; o Render não os exige sozinho. Reaproveitar o CI da PR no push de staging foi tentado e retirado na revisão: dava para pular os testes mudando o próprio verificador.

## Ordem de aplicação

O comando de staging muda no serviço antes de mudar no `render.yaml`. Assim, quando o arquivo entra, a sincronização do Blueprint encontra o serviço já igual e não deve ter o que publicar.

1. Merge desta PR em staging, sem `render.yaml`. Esperar o CI do push e `--sha` com saída 0.
2. Com a ponta de staging aprovada e o ambiente reservado, anotar o comando atual do serviço e trocá-lo por `npm ci --include=dev && npm run build:render`. Se a troca disparar um deploy, ele publica essa ponta aprovada.
3. Primeiro deploy com "Clear build cache & deploy", para descartar o cache acumulado. Medir minutos e tamanho enviado.
4. Segunda PR, só com o `buildCommand` do `render.yaml` igual ao do serviço. Juntar sozinha, com `--pr` saindo 0. Conferir depois o comando no serviço e se houve deploy. Até ela entrar, nenhuma outra PR deve mexer no `render.yaml`: a sincronização devolveria o comando antigo.
5. Production: com autorização de Felipe, a primeira release leva esta mudança ainda com o comando atual, porque `build:render` precisa existir na branch. Só depois trocar o comando no painel, anotando antes o que estava lá.

**Volta:**

- Staging: recolocar no serviço o comando anotado (`npm ci --include=dev && npm run check:v1:static`). Se a segunda PR já entrou, reverter também o `render.yaml` por PR; sem isso, a próxima sincronização traz o build enxuto de volta.
- Production: recolocar no painel exatamente o comando anotado antes da troca.

Nenhum dado ou schema muda.
