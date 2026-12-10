# Promoções de pacote por data (migration 154), 07/12/2026

**Estado:** aplicada em staging por Felipe em 08/12/2026 (tentativa cca727c6, pelo registro, depois da 153). **Ainda não aplicada em production**: quem aplica é Felipe, pelo registro, depois da 153 e da 146.

Decisão de Felipe em 07/12/2026 (modelo A): a promoção deixa de substituir os percentuais de Pix e cartão (fase 1, ver `PROMOCOES_PAGAMENTO_153.md`). Agora ela é um **desconto no pacote**, somado ao desconto do dia da semana.

## Regras

- **Soma com teto.** O desconto do dia e o da promoção se somam (15% + 10% = 25%). A soma tem teto de 50%.
  - O teto só vale quando há promoção. Uma regra de dia antiga acima de 50%, sem promoção, continua cobrando o próprio percentual. Com promoção, o total nunca fica abaixo do desconto do dia sozinho. Decisão de Felipe (08/12/2026): uma regra do dia de 60% somada a uma promoção de 10% fica em 60%, não em 50%; o teto não reduz o desconto do dia que já passa dele.
- **Cascata.** O desconto da forma de pagamento (Pix, cartão) continua sendo aplicado depois, sobre o valor já com o desconto do pacote, com os percentuais normais da empresa.
- **Base.** Cada promoção escolhe a base:
  - `festa`: vale para festas com data dentro do período;
  - `fechamento`: vale para fechamentos feitos hoje (data do banco em `America/Sao_Paulo`) dentro do período.
- **Dias da semana.** Os dias marcados sempre se referem à data da festa, nas duas bases. Nenhum dia marcado quer dizer todos.
- **Só a maior.** Se uma promoção de festa e uma de fechamento valem para o mesmo negócio, entra só a de maior percentual. No empate, vale a de início mais antigo, depois a de menor id.
- **Sobreposição.** Duas promoções de pacote ativas da mesma empresa conflitam quando têm a mesma base, períodos cruzados e algum dia em comum (lista vazia cruza com tudo). Duas camadas impedem o conflito:
  - o serviço confere antes e responde 409 `PROMOCAO_SOBREPOSTA`;
  - o gatilho `kidmais154_sem_sobreposicao` recusa com 23P01, sob a trava consultiva por empresa da 153, também só em READ COMMITTED.
- **Modelo antigo.** As colunas de Pix e cartão da 153 ficam no banco, sem uso. Linhas antigas (só Pix/cartão, pacote 0):
  - não valem;
  - aparecem na tela como "Modelo antigo: sem efeito";
  - só podem ser desativadas (editar responde 409 `PROMOCAO_MODELO_ANTIGO`).
  - Linha nova grava Pix e cartão em zero; o CHECK `kidmais154_percentuais` impede misturar os dois modelos.

## Pontos únicos

- **Regra pura:** `lib/comercial/promocoes-pacote.ts` (`promocaoDoDia`, `somarDescontos`, `tituloComPromocao`, `promocoesPublicas`).
- **Leitura no banco:** `lib/comercial/promocoes-pacote-db.ts`. Sem a 154 instalada, a lista é vazia e a cotação fica exatamente como antes.
- **Cotação:** `precificarPacote` (`lib/comercial/services/pricing.service.ts`). `desconto.percentual` guarda a soma; `percentualDia` e `promocao {id, nome, percentual}` dizem a origem; o título cita a promoção.
- **Fechamento:** grava a soma em `desconto_percentual` e o título com o nome da promoção no snapshot. A revisão na mesma festa mantém o percentual gravado (`manterDescontoDoDia`).
  - Título da nova fotografia: o da cotação, quando há cotação nova. Quando a revisão mantém o percentual gravado, a origem é a da fotografia vigente: o título dela é reaproveitado se a regra e o percentual não mudaram. Se mudaram, o texto fica neutro ("Desconto de 25% no pacote" ou "… mantido da festa fechada") e não atribui o desconto a outra promoção.
  - Revisão operacional (contrato assinado → nova versão): a preparação grava o título da cotação nova em `fechamento_revisoes.desconto_titulo` (coluna da 154, nula, fora do hash da revisão) e a aplicação o leva para a fotografia. Um salvamento seguinte sem cotação nova (desconto mantido ou preço histórico) conserva o título da preparação. Sem título gravado, vale a regra acima; com a data trocada, o título anterior não é reaproveitado. Copiar a preparação para outra versão leva o título junto (decisão de Felipe em 08/12/2026, "Add column, run r5").
- **Calendários:** a API pública `/api/disponibilidade` e a agenda do painel devolvem `comercial.promocoes {hoje, lista}` só quando há promoção que ainda pode valer. `descontoDoDia`/`descontoEfetivo` somam a promoção do mesmo jeito que a cotação. O preço final é sempre o da cotação.
- **Cadastro:** `lib/comercial/promocoes-pagamento-admin.ts` e `components/admin/PromocoesPagamento.tsx`.

## Desvio do plano aprovado

O plano previa as colunas `promocao_pacote_id` e `promocao_pacote_percentual` em `fechamentos`. Elas **não** foram criadas (a única coluna nova fora de `empresa_promocoes_pagamento` é `fechamento_revisoes.desconto_titulo`, só texto). O caminho de revisão por hash deixaria essas colunas desatualizadas, enquanto `desconto_percentual` já é mantido pela revisão. A origem fica no título gravado no snapshot ("… + Black Friday (10%)").

## Fora do escopo

- O MCP/Wall-e (`kidmais_consultar_datas_livres`) não expõe desconto, então não há o que somar ali.

## Aplicar e desfazer

- Migration: `database/migrations/20261208_154_promocoes_pacote.sql` (exige a 153 íntegra e recusa reaplicação).
- Conferências: `database/checks/20261208_154_precheck.sql` e `database/checks/20261208_154_postcheck.sql`.
- Ordem: só pelo registro. Em production: 152 → 146 → 153 → 154 (a 146 chegou antes da 153 em production; em staging a ordem foi 153 → 146 → 154 → 155). No registro, a antecessora é a 153. Com a 154 aplicada, a 153 passa a ser conferida pelo postcheck inteiro da 154 (`SUCESSORA_DE_POSTCHECK`), porque a 154 remove a função e o CHECK da 153.
- Rollback: `database/rollback/20261208_154_promocoes_pacote_down.sql`. Antes de desfazer, desative as promoções de pacote; o rollback recusa:
  - se houver linha com pacote > 0;
  - se duas promoções antigas ativas da mesma empresa cruzarem o período (a 154 permite, a 153 não). Desative uma delas antes;
  - se a 154 tiver tentativa ativa no registro;
  - se houver revisão operacional pendente (`EM_ELABORACAO` ou `CONGELADA`) com `desconto_titulo` preenchido. Aplique ou descarte a revisão antes. Em revisão já aplicada ou descartada, a coluna sai sem perda: o título já está na fotografia.
- Privilégios: o registro confere, antes de reservar, a posse das tabelas `empresa_promocoes_pagamento` e `fechamento_revisoes` e da função `kidmais153_promocao_sem_sobreposicao()`, que a migration remove.

## Testes

- Puros: `promocoes-pacote.test.ts`, `desconto-tela.test.ts`, `descontos-dia.test.ts`, `promocoes-pagamento.test.ts`.
- PostgreSQL descartável: `lib/comercial/promocoes-pacote-154.postgres.test.ts` (CHECKs, gatilho concorrente, cotação somada com teto, base fechamento vencida, só a maior, admin entre empresas, calendário público, fechamento público gravando 25%).
- Título na revisão operacional: `lib/fechamentos/desconto-revisao.postgres.test.ts`, teste D3 no modelo 154 (mesma festa sem título próprio; data trocada com promoção grava o título da cotação; segundo salvamento só com convidados o mantém; a assinatura leva o título à fotografia).
