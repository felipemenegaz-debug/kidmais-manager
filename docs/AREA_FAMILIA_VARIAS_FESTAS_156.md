# Área da família: várias festas do mesmo contratante (migration 156), 09/12/2026

**Estado:** preparada e testada só no PostgreSQL descartável. **Não foi aplicada em nenhum ambiente.** Quem aplica é Felipe, depois da 154.

Decisões de Felipe em 08/12/2026 (D-VF-1..5, plano no vault "Plano area da familia varias festas 20261208"). Esta é a subfatia 1: festas **abertas** e a troca entre elas. As festas passadas só para leitura (subfatia 2) e a fidelidade (subfatia 3) ficam para depois. A frase nova do Aviso de privacidade (D-VF-3) só é publicada quando o texto cobrir o que já estiver entregue.

## Regras

- **Só o contratante** (D-VF-1). O segundo responsável continua com o link de uma festa só.
- **Quais festas aparecem.** As festas do mesmo cadastro (`cliente_id`) no mesmo buffet que passam na regra de acesso de hoje:
  - festa válida;
  - contrato não cancelado;
  - versão vigente do contrato assinada;
  - área ainda aberta (até 30 dias depois da festa).
  - A outra festa não precisa ter link gerado.
- **Tela.** Com uma festa só, nada muda. Com duas ou mais, a área mostra "Suas festas neste buffet", com o primeiro nome da criança e a data de cada festa, em ordem de data e com a atual marcada. Tocar numa festa troca e recarrega a página. As abas, os PDFs e as ações continuam por festa.
- **Sem código novo ao trocar.** A sessão que nasceu do código (a "raiz") continua sendo a prova da entrada. A troca cria uma sessão "filha" na outra festa, ligada à raiz:
  - a filha tem o mesmo "lembrar" da raiz e prazo até o da raiz, nunca maior;
  - a troca não renova o prazo;
  - a filha anterior cai com o motivo `TROCA_DE_FESTA`; o índice único da 156 garante no máximo uma filha ativa por raiz;
  - um pedido feito com o cookie da **raiz** quando ela já tem filha ativa é recusado, sem cookie novo. Dois pedidos que saíram juntos com o cookie da raiz: o primeiro vale. Se o segundo trocasse, a resposta do primeiro poderia chegar por último e deixar no navegador um token já revogado;
  - trocas da mesma raiz passam uma de cada vez (trava consultiva na transação), sem deadlock entre pedidos simultâneos;
  - depois da fila, a troca espera no máximo 300 ms por qualquer trava. As revogações andam nos dois sentidos (raiz para filhas e filha para raiz), então nenhuma ordem fixa de travas evita o ciclo com uma troca. Com a espera curta, quem desiste é sempre a troca, antes de o detector de deadlock do PostgreSQL rodar (1 s): a desconexão pedida pela família ou pelo buffet termina, e a rota repete a troca do zero, até 3 vezes, relendo a sessão;
  - voltar à festa de origem também cria uma filha, porque o cookie guarda um token só.
- **Contratante da outra festa.** Se a festa de destino ainda não tem a linha do contratante, ela é criada na troca, com autoria da pessoa da raiz. O banco só aceita se o autor for o contratante ativo de outra festa do mesmo cliente no mesmo buffet.
- **Sair e desconectar valem para tudo:**
  - revogar a raiz derruba as filhas (`ORIGEM_ENCERRADA`);
  - encurtar a raiz encurta as filhas;
  - uma filha que sai (sair, sair de todos, desconexão pelo buffet, troca de contato) derruba a raiz;
  - "Sair de todos os aparelhos" e o "Desconectar todos" do buffet, em qualquer festa, derrubam as sessões do contratante em todas as festas do mesmo cliente no mesmo buffet. Os dois revogam direto pelo cadastro, sem depender de uma sessão local cair primeiro:
    - o "Desconectar todos" alcança o cadastro mesmo quando o contratante não tem sessão na festa escolhida; o segundo responsável sai só daquela festa. O total informado conta um aparelho por raiz, apurado antes das quedas;
    - o "Sair de todos" do contratante entra na fila da raiz e vale até com o cookie de uma filha que uma troca acabou de substituir (`TROCA_DE_FESTA`), desde que a raiz siga ativa. O do segundo responsável continua só na festa dele.
- **Recusa igual.** Festa de outro cliente, de outro buffet, cancelada, fechada, invalidada, a própria festa ou o segundo responsável: toda recusa responde igual (404 `FESTA_INDISPONIVEL`), sem dizer se a festa existe.
- **Limite.** 30 trocas por hora, contadas pela raiz (`area:troca:sessao`); ao passar do limite, a rota responde 429. As ações e as leituras pesadas (PDF, Pix) também contam pela raiz, para que ir e voltar entre festas não dê cota nova. Sem a 156, a rota responde 503 antes de gastar a cota.
- **Painel na volta à origem.** Quem volta para a festa de origem tem a raiz e a filha na mesma festa; o painel mostra um aparelho só (a filha).

## Painel do buffet

Na lista "Aparelhos conectados" da festa, uma sessão filha cuja raiz é de **outra** festa aparece com "• entrou pela festa de DD/MM/AAAA" (a data da festa onde o código foi usado). Assim o buffet sabe que aquele aparelho não usou o código desta festa. A volta à festa de origem não recebe a marca. Sem a 156 no banco, o campo vem vazio e o painel fica como antes.

O plano dizia "na festa de origem aparece 'entrou por outra festa'". A marca ficou na festa de **destino**, que é onde o aparelho aparece sem ter usado o código daquela festa; na festa de origem, a raiz já aparece como entrada normal.

## Pontos únicos

- **Servidor:** `lib/area-familia/varias-festas.ts`:
  - `variasFestasDisponivel`: confere se a coluna da 156 existe;
  - `listarFestasDoContratante`: monta a lista;
  - `trocarFesta`: trava a sessão, acha a raiz, confere de novo cliente, buffet e área aberta, e cria a filha;
  - `raizDaSessao`: acha a raiz, para o limite;
  - `travarTrocaDaRaiz` e `repetirTrocaSeTravada`: fila da raiz, espera curta por trava e repetição da troca;
  - `sairDeTodosDoCadastro`: "Sair de todos" do contratante pelo cadastro (usado em `api/sair`).
  - Sem a 156, a lista é vazia e a troca responde 503 `TROCA_INDISPONIVEL`.
- **Rota:** `app/b/[empresa]/minha-festa/api/trocar/route.ts`. Ordem dos passos:
  1. área ligada;
  2. origem do pedido;
  3. corpo `{ festa: uuid }`, validado no modo estrito;
  4. pepper (sem ele, 503 `INDISPONIVEL`);
  5. sessão;
  6. 156 aplicada (sem ela, 503 `TROCA_INDISPONIVEL`, sem gastar a cota);
  7. limite pela raiz;
  8. transação (repetida até 3 vezes se desistir de uma trava): fila da raiz (trava consultiva) e espera curta por trava, relê e prende a mesma sessão;
  9. troca (recusa o cookie da raiz com filha ativa, derruba a filha anterior, cria a nova) e cookie novo.
- **Página e tela:** `app/b/[empresa]/minha-festa/page.tsx` lê a lista na mesma transação da sessão. `components/area-familia/AreaFamilia.tsx` mostra "Suas festas neste buffet".
- **Painel:** `resumoAreaFamilia` em `lib/area-familia/admin.ts` (campo `porOutraFesta`) e `components/festas/AreaFamiliaPainel.tsx`.

## Desvio do plano aprovado

- O plano previa mudar `kidmais_123_derrubar_sessoes`. Em vez disso, a cascata ficou no gatilho `kidmais156_sessao_cascata()` em `area_familia_sessoes`, que cobre qualquer revogação, venha de onde vier.
- `TROCA_DE_FESTA` é motivo de revogação, não tipo de evento. A troca grava `ENTRADA` na festa de destino, e as quedas gravam `SESSOES_DERRUBADAS`, que já são tipos da 125; o CHECK de tipos da 125 não muda.

## Aplicar e desfazer

- **Migration:** `database/migrations/20261208_156_area_familia_varias_festas.sql`. Exige a 123 e a 125 e recusa reaplicação.
  - **Sessões:** em `area_familia_sessoes`, coluna nova `origem_sessao_id` (FK para a própria tabela). O CHECK `kidmais156_sessoes_prova_check` exige exatamente um entre `validacao_id` e `origem_sessao_id`.
  - **Motivos e prova:** os motivos `ORIGEM_ENCERRADA` e `TROCA_DE_FESTA` entram no CHECK de revogação. O gatilho de prova da 123 passa a valer só para a raiz.
  - **Funções:** novas `kidmais156_sessao_filha_valida()` e `kidmais156_sessao_cascata()`; `kidmais_123_festa_pessoas_validar()` recebe corpo novo.
  - Nenhuma linha existente muda.
- **Conferências:** `database/checks/20261208_156_precheck.sql` e `database/checks/20261208_156_postcheck.sql`.
- **Ordem:** só pelo registro (`scripts/registro-migrations-banco.cjs --aplicar-156-autorizado`; o genérico recusa), a última da fila, depois da 154 (antecessora no registro, sem portão).
  - Não há sucessora de postcheck: os pós congelados da 123 e da 125 continuam passando com a 156 presente (provado no PostgreSQL descartável).
  - A 155 (página do buffet, em outro clone) vai precisar trocar de antecessora se entrar depois da 156.
- **Privilégios:** antes de reservar, o registro confere:
  - a posse de `area_familia_sessoes` e de `kidmais_123_festa_pessoas_validar()`;
  - EXECUTE em `kidmais_123_sessao_exige_prova()`;
  - CREATE no schema.
- **Rollback:** `database/rollback/20261208_156_area_familia_varias_festas_down.sql`.
  - Confirmação: `SET kidmais.rollback_156 = 'remover-varias-festas-vazias'`.
  - Volta a coluna, o CHECK, o gatilho de prova e o corpo da validação de pessoas, byte a byte, ao que eram na 123.
  - Recusa:
    - se houver sessão de outra festa gravada, ativa ou não;
    - se houver sessão encerrada com motivo da 156;
    - se houver contratante criado pela família a partir de outra festa;
    - se a 156 tiver tentativa ativa no registro.
  - Com dados da 156, desfazer exige restauração (PITR).

## Testes

- **PostgreSQL descartável:**
  - `lib/area-familia/migration-156.postgres.test.ts`: ciclo da migration;
  - `lib/area-familia/varias-festas.postgres.test.ts`, 7 testes:
    - lista e troca, com o painel (inclui o cookie da raiz recusado com filha ativa);
    - recusas iguais;
    - cascatas (inclui "Sair de todos" com o cookie de uma filha substituída e o total do "Desconectar todos");
    - travas do banco;
    - o down recusa;
    - duas conexões: troca pela filha contra revogação da raiz (a troca desiste, a revogação termina);
    - repetição da troca só em 55P03/40P01;
  - `scripts/registro-migrations-banco.postgres.test.cjs`: caso da 156 no registro;
  - exportação com o modelo "156".
- **Regressão:** `lib/area-familia/area-familia.postgres.test.ts` (modelos 123 e 125) e `lib/area-familia/acoes.postgres.test.ts`.
- **Sem banco:** `lib/area-familia/painel-rota.test.ts` e os testes dos scripts de registro e promoção.
