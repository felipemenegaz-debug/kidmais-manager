# Área da família: várias festas do mesmo contratante (migration 156), 09/12/2026

**Estado (11/12/2026):** LIVE em staging (#750, #780, #800 e #812) e em production (recorte #815, LIVE em 11/12/2026 20:59Z). A 156 foi aplicada pelo registro, com postcheck PASS, em staging em 10/12/2026 16:56Z e em production em 11/12/2026 21:37Z. A correção da festa exibida e da troca recuperável (seção no fim) é de 11/12/2026.

Decisões de Felipe em 08/12/2026 (D-VF-1..5, plano no vault "Plano area da familia varias festas 20261208"). Esta é a subfatia 1: festas **abertas** e a troca entre elas. As festas passadas só para leitura (subfatia 2) foram entregues depois, na #800; a fidelidade (subfatia 3) fica para depois. A frase nova do Aviso de privacidade (D-VF-3) entrou na versão `2026-12-11-privacidade`, publicada em production com o recorte #815.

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
  - **trava do cadastro** (trava consultiva da transação, por cliente e buffet): a troca, o "Sair deste aparelho", o "Sair de todos" e o "Desconectar todos" do buffet pegam essa trava logo depois da empresa e antes de qualquer festa, pessoa ou sessão. Operações do mesmo cadastro passam uma de cada vez e não cruzam travas entre si;
  - **empresa antes do cadastro.** As transações do painel travam a empresa (FOR UPDATE) antes de tudo. A troca e as saídas da família pegam a empresa em FOR KEY SHARE antes da trava do cadastro, e as ações da família (convidar, marcar pendência, avisar pagamento) a pegam antes de travar a festa. Assim, de um lado ou do outro, quem chega depois espera sem segurar nada;
  - **sessão conferida antes do destino.** Logo depois das travas da empresa e do cadastro, a troca confere que a sessão e a raiz seguem ativas. Uma sessão encerrada pelo painel no meio do pedido recebe sempre "entre de novo", seja qual for a festa pedida, então a resposta não revela se o destino é do cadastro;
  - **festas antes das sessões.** As ações da família travam a festa e depois a sessão. A troca, as saídas e o "Desconectar todos" gravam sessões e eventos nas festas do cadastro. Por isso, antes de qualquer sessão, travam em FOR KEY SHARE, em ordem de id, todas as festas do cadastro no buffet e a festa de destino da troca. O "Desconectar todos" trava primeiro a festa escolhida (FOR UPDATE) e depois as demais do cadastro, sempre sob a trava do cadastro;
  - **ordem das travas contra os gatilhos da 123** (troca de contato, pessoa removida, contrato cancelado), que não pegam a trava do cadastro. A troca trava primeiro, como os gatilhos: as festas (FOR KEY SHARE), o cliente e os contratantes do cadastro (FOR SHARE). Só depois trava as sessões. Uma troca de contato que chega no meio espera a troca terminar e derruba também a filha criada nela;
  - **sessões travadas de uma vez.** As revogações andam nos dois sentidos (raiz para filhas e filha para raiz), e não existe ordem fixa de sessões que evite o ciclo com elas. Por isso, a troca, as saídas e o "Desconectar todos" pegam todas as sessões que vão mexer num SELECT ... FOR UPDATE só, com teto de 300 ms para o comando inteiro (`statement_timeout`), antes de derrubar qualquer uma. Quem espera por uma sessão travada nesse SELECT começou a esperar depois que ele começou, e o detector de deadlock do PostgreSQL só age depois de 1 s. Se houver ciclo, quem desiste é a operação daqui, nunca o gatilho. A rota então repete a transação inteira, até 3 vezes;
  - voltar à festa de origem também cria uma filha, porque o cookie guarda um token só.
- **Contratante da outra festa.** Se a festa de destino ainda não tem a linha do contratante, ela é criada na troca, com autoria da pessoa da raiz. O banco só aceita se o autor for o contratante ativo de outra festa do mesmo cliente no mesmo buffet.
- **Sair e desconectar valem para tudo:**
  - revogar a raiz derruba as filhas (`ORIGEM_ENCERRADA`);
  - encurtar a raiz encurta as filhas;
  - uma filha que sai (sair, sair de todos, desconexão pelo buffet, troca de contato) derruba a raiz;
  - "Sair de todos os aparelhos" e o "Desconectar todos" do buffet, em qualquer festa, derrubam as sessões do contratante em todas as festas do mesmo cliente no mesmo buffet. Os dois revogam direto pelo cadastro, sem depender de uma sessão local cair primeiro:
    - o "Desconectar todos" alcança o cadastro mesmo quando o contratante não tem sessão na festa escolhida; o segundo responsável sai só daquela festa. O total informado conta um aparelho por raiz e só as sessões que esta operação derrubou ainda no prazo, contadas depois das quedas. Uma sessão já vencida cai junto, mas não conta;
    - a saída primeiro autentica o cookie: sessão ativa e no prazo. Um cookie substituído por uma troca, ou vencido, não sai de nada; a rota só apaga o cookie. Já autenticada, a saída usa o cadastro e a raiz lidos na autenticação, mesmo que uma troca termine no meio;
    - o "Sair de todos" do contratante derruba o cadastro inteiro no buffet. O do segundo responsável continua só na festa dele;
    - o "Sair deste aparelho" do contratante derruba a **raiz** do aparelho e, com ela, a filha que uma troca tenha acabado de criar. Os outros aparelhos do cadastro continuam. O do segundo responsável continua igual.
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
  - `trocarFesta`: empresa e trava do cadastro, festas, cliente e pessoas, sessões de uma vez; confere de novo sessão, cliente, buffet e área aberta; cria a filha. Responde `SESSAO` se a sessão caiu antes;
  - `cadastroDaSessao`: raiz, pessoa da raiz e cliente de uma sessão de contratante (nulo sem a 156 ou para o segundo responsável);
  - `travarEmpresaECadastro`, `travarCadastro`, `travarFestasDoCadastro`, `travarSessoes` (teto `ESPERA_TRAVA_SESSOES` = 300 ms) e `repetirSeTravaOcupada` (repete a transação em 55P03/40P01, até 3 vezes);
  - `sairDesteAparelho` e `sairDeTodosDoCadastro`: as saídas do contratante pela sessão autenticada (usadas em `api/sair`);
  - `raizDaSessao`: acha a raiz, para o limite;
  - `admin.ts` `desconectarTodos`: empresa (pela prova de tenant da rota), trava do cadastro, a festa, as outras festas do cadastro, sessões de uma vez; a rota do buffet repete a transação inteira se a trava estiver ocupada.
  - `acoes.ts` `agirComSessao` (ações da família, já existente): pega a empresa em FOR KEY SHARE antes de travar a festa;
  - Sem a 156, a lista é vazia e a troca responde 503 `TROCA_INDISPONIVEL`.
- **Rota:** `app/b/[empresa]/minha-festa/api/trocar/route.ts`. Ordem dos passos:
  1. área ligada;
  2. origem do pedido;
  3. corpo `{ festa: uuid, chave: uuid, origem, soRecuperar? }` (origem: `referenciaDaSessao`, HMAC opaco da sessão que a tela mostra, enviado pela página), validado no modo estrito;
  4. pepper (sem ele, 503 `INDISPONIVEL`);
  5. recuperação da mesma troca já gravada (`recuperarTroca`: não grava nada, nem a marca de uso, e não conta no limite; ver "Festa exibida e troca recuperável"); com `soRecuperar`, para aqui (404 `NADA_A_RECUPERAR`); depois, a sessão, lida sem marcar uso (caiu: tenta recuperar mais uma vez antes do 401);
  6. 156 aplicada (sem ela, 503 `TROCA_INDISPONIVEL`, sem gastar a cota); cookie que já é o da festa pedida responde ok sem cookie novo; cookie de outra sessão que não a da `origem` (troca feita em outra aba, mesmo de volta à mesma festa) responde 409 `FESTA_TROCADA`, sem trocar;
  7. limite pela raiz;
  8. transação da troca, repetida até 3 vezes se desistir de uma trava: empresa e trava do cadastro, festas, travas na ordem dos gatilhos, sessões de uma vez e nova conferência da sessão (caiu: 401 `SESSAO_ENCERRADA`);
  9. troca (recusa o cookie da raiz com filha ativa e a chave já usada, derruba a filha anterior, cria a nova com o token derivado) e cookie novo; recusada por sessão ou filha ativa, tenta de novo `recuperarTroca`.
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
- **Ordem:** só pelo registro (`scripts/registro-migrations-banco.cjs --aplicar-156-autorizado`; o genérico recusa), com a 154 como antecessora no registro (sem portão). Na lista ORDEM do registro, a mesma para os dois ambientes, a sequência é 154, 155, 156, 157, 158.
  - Não há sucessora de postcheck: os pós congelados da 123 e da 125 continuam passando com a 156 presente (provado no PostgreSQL descartável).
  - A 155 (página do buffet) está antes da 156 na lista, sem trocar de antecessora.
  - A 157 e a 158 (importação por IA) vêm depois na lista, mas não dependem da 156: a antecessora da 157 é a 155, então podem ser aplicadas antes dela. Em production foi assim: a 157 e a 158 foram aplicadas antes, e a 156 só em 11/12/2026 21:37Z.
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
  - `lib/area-familia/varias-festas.postgres.test.ts`, 15 testes:
    - lista e troca, com o painel (inclui o cookie da raiz recusado com filha ativa);
    - recusas iguais;
    - cascatas: "Sair de todos" e "Sair deste aparelho" autenticados antes de uma troca que termina no meio; cookie substituído ou vencido não autentica; total do "Desconectar todos" (sessão já vencida não conta);
    - travas do banco;
    - o down recusa;
    - duas conexões, troca concluída contra revogação da raiz: a revogação espera e derruba também a filha nova;
    - duas conexões, revogação que prende a filha e pede a raiz contra a troca: a troca desiste pelo próprio teto (55P03, não 40P01) e a revogação termina;
    - duas conexões, "Desconectar todos" pelas festas A e B do mesmo cadastro: as duas terminam e os dois segundos responsáveis caem;
    - duas conexões, transação do painel com a empresa travada contra a troca: a troca espera na empresa, sem deadlock, e a sessão encerrada recebe "entre de novo" para qualquer destino;
    - duas conexões, ação da família com a festa travada contra "Sair deste aparelho": a saída espera na festa antes de prender sessões;
    - duas conexões, troca sem COMMIT contra "Sair deste aparelho" e contra "Sair de todos": a saída espera e derruba também a filha nova;
    - duas conexões, ação da família na festa B contra o "Desconectar todos" da festa A, com a prova de tenant real e o contratante também em B (o painel trava B): a ação espera na empresa sem segurar B e termina;
    - duas conexões, entrada por código em B sem COMMIT contra o "Desconectar todos" de A, com a prova de tenant real: o painel espera, derruba e conta a raiz nova;
    - todas as esperas dos testes de duas conexões são conferidas no PostgreSQL (pg_blocking_pids), nenhuma pelo relógio;
    - repetição só em 55P03/40P01;
  - `scripts/registro-migrations-banco.postgres.test.cjs`: caso da 156 no registro;
  - exportação com o modelo "156".
- **Regressão:** `lib/area-familia/area-familia.postgres.test.ts` (modelos 123 e 125) e `lib/area-familia/acoes.postgres.test.ts`.
- **Sem banco:** `lib/area-familia/painel-rota.test.ts` e os testes dos scripts de registro e promoção.

## Festa exibida e troca recuperável (11/12/2026)

O cookie é um por empresa e vale para todas as abas. Por isso:

- **Ações** (`/api/acao`) levam `festa`, a festa que a tela mostra, obrigatória. `agirComSessao` compara com a festa da sessão já presa e, se outra aba trocou de festa, recusa com `FESTA_TROCADA` (409, "Atualize a página") sem gravar nada.
- **Documentos** (`/api/documento`) levam sempre `festa`. Igual à da sessão: a festa aberta; diferente: só uma festa passada do mesmo cadastro. Outra festa recebe o mesmo 404; um link da festa A nunca entrega o documento da festa B.
- **Troca** (`/api/trocar`) leva `chave`, sorteada pela tela e guardada no localStorage (vale para todas as abas) até a resposta chegar. O token da sessão nova é `derivarTokenTroca` (HMAC com o pepper do cookie que pediu e da chave), não sorteado. Se a resposta se perde, a mesma troca repetida recupera a sessão já criada (`recuperarTroca`, sem gravar), seja com o cookie da raiz, seja com o da filha que a troca derrubou (`TROCA_DE_FESTA` há menos de 10 minutos). Chave já usada é recusada antes de gravar. A tela faz um pedido de troca por vez entre as abas (Web Locks; sem eles, navegador antigo, a troca não é feita e a tela pede para atualizar o navegador) e, recusada com outra troca guardada sem resposta, tenta só recuperar aquela (`soRecuperar`, nunca grava uma troca nova). Limite conhecido: sem localStorage (bloqueado), a chave não sobrevive a recarregar; a troca gravada sem resposta só se resolve entrando de novo. A rota de ação lê a sessão sem marcar uso e recusa `FESTA_TROCADA` antes da cota. Sem migration.
