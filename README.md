# Kidmais Manager (iA.Fest)

Sistema de gestão para buffet infantil, vendido como **iA.Fest**. É multiempresa: cada buffet é uma empresa, e os dados
de uma empresa não aparecem para outra. Cobre venda e agenda, contratos, financeiro das festas, assinatura do próprio
buffet, atendimento por WhatsApp, marketing e assistentes de IA.

O mapa do sistema (camadas, módulos, isolamento, dinheiro, flags, banco, testes e riscos) está em
[docs/arquitetura/README.md](docs/arquitetura/README.md). Este arquivo só diz como começar.

## Pilha

- Node `22.23.2` ([.node-version](.node-version) e `engines` do [package.json](package.json)).
- Next.js `16.3.4` (App Router; o antigo middleware se chama [proxy.ts](proxy.ts)), React `19.2.8`, TypeScript 5.
- PostgreSQL pelo driver `pg`, com SQL escrito à mão e sem ORM.
- `zod`, `sharp`, `qrcode-generator`, SDK do MCP (`@modelcontextprotocol/server`) e `@node-oauth/oauth2-server`.
- Tailwind CSS 4 e ESLint 9 (`eslint-config-next`).

Esta versão do Next.js tem mudanças incompatíveis com versões anteriores: leia [AGENTS.md](AGENTS.md) antes de escrever
código.

## Rodar local

```bash
npm ci
npm run dev
```

A aplicação precisa de um PostgreSQL com as migrations de [database/migrations](database/migrations) e das variáveis de
ambiente do modelo [ENV_PRODUCAO_EXEMPLO.txt](ENV_PRODUCAO_EXEMPLO.txt) (só nomes e valores de exemplo). Os scripts de
integração leem `.env.local`, que não vai para o repositório. Nunca aponte o ambiente local para o banco de staging ou de
production.

## Verificar

```bash
npm run check:v1:static
```

Roda, em ordem: conferência do worker de PDF, todos os `*.test.ts` de `app/`, `components/` e `lib/` (menos os
`*.postgres.test.ts`), o harness de staging só com mocks, ESLint, `tsc --noEmit`, `next build` e a leitura de PDF no
build. É o mesmo comando do job `ci` e do build de staging. Leva vários minutos.

Um teste avulso:

```bash
node --experimental-strip-types --test lib/arquitetura/fronteiras.test.ts
```

Os testes com banco (`*.postgres.test.ts`) só rodam num PostgreSQL descartável: `npm run check:v1:postgres` localmente
ou o workflow noturno [postgres.yml](.github/workflows/postgres.yml).

## Ambientes

- **staging** e **production**, no Render, cada um com banco próprio. A branch `staging` alimenta staging; a branch
  `production` alimenta production.
- Auto-deploy desligado: o merge não publica; o deploy é manual. Em [render.yaml](render.yaml) só está descrito o web de
  staging (`autoDeployTrigger: off`); os crons estão em [infra/](infra). O web de production não está descrito em
  nenhum arquivo do repositório.
- Mudança em ambiente (deploy, variável, migration) segue [docs/OPERACAO_AGENTES.md](docs/OPERACAO_AGENTES.md).

## Leia também

- [docs/arquitetura/README.md](docs/arquitetura/README.md) — mapa de arquitetura.
- [docs/OPERACAO_AGENTES.md](docs/OPERACAO_AGENTES.md) — o que agentes podem fazer em GitHub, Render e banco.
- [AGENTS.md](AGENTS.md) — regras para agentes neste repositório.
- [docs/historico/README.md](docs/historico/README.md) — relatórios antigos que estavam na raiz.
