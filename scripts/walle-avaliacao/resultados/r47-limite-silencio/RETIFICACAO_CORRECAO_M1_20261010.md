# Retificação de `CORRECAO_M1_LIMITE_SILENCIO_20261010.md` (10/10/2026)

O relatório original foi **preservado sem alteração**. Esta retificação corrige o que ele dizia sobre migrations e sobre a prova "antes". As correções vêm da revisão de `62497b1` e foram aplicadas em `1fed2e09aafa4e4db64f29bf3ef4a19d8a84d8a0`. Ver `../r47-textos-limite/`.

## 1. Migrations (§9, item 4 do relatório, e descrição da PR em `62497b1`)

**Onde se lê** "deploy e migrations 060–078 com backup (E2a)", e onde a PR dizia "as migrations 060–078 entram juntas", "nenhuma aplicada" ou "migrations não aplicadas", **leia-se:**

- **Migrations desta entrega:** 060, 065, 076, 077 e 078. Nunca o intervalo 060–078, que incluiria migrations que não são desta entrega.
- **Esta entrega não aplica migrations.**
- **Estado do banco de staging: não verificado.** Os arquivos na branch não provam o estado do banco, e nesta entrega não houve E2a nem leitura remota.
- **O E2a antigo é histórico.** O de 04/10, às 23:47 ("aplicar 060/064/065"), não autoriza aplicação atual:
  - a 064 da #80 virou a 076;
  - o staging andou.

  Só um E2a novo e datado, contra o commit final, define quais das cinco faltam. A aplicação exige autorização própria, backup e restauração comprovada.
- **Números livres não comprovam reserva entre sessões.** 076–078 estavam livres na última leitura local; é preciso reconferir antes do push e antes de aplicar.

## 2. Prova "antes" (§4 do relatório)

- **Onde se lê** que a suíte falhou em `e66f727`: o resultado está correto, mas a prova era insuficiente. Ela rodou antes do commit `cdbad2c` e não registrou blob nem sha256 do teste, nem árvore e SHA depois.
- **Substituída por** `../r47-textos-limite/prova-antes-depois/`:
  - mesmo blob `5e726c27`;
  - mesmo sha256 `6117b553…`;
  - **falha** em `e66f727` (S1, esperado 1, obtido 2; código do executor 1);
  - **passa** em `1fed2e0` (código do executor 0).
- Detalhes em `../r47-textos-limite/NOTA_INSUFICIENCIA_ANTES_M1.md`.

## 3. Textos do limite diário

- **Onde a tela e os documentos ainda diziam** que o limite esgotado envia uma mensagem fixa de encaminhamento, isso estava desatualizado desde `cdbad2c`.
- **Corrigido em `1ec01b4`**: tela de configuração, roteiro H9a2, ativação em staging, respostas iniciais e comentários de `core.ts`/`worker.ts`.
- **Comportamento:** a conversa vai para a equipe **em silêncio**, sem mensagem automática.
