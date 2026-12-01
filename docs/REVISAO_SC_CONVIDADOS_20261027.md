# Revisão independente S-C — 27/10/2026

> **Estado mais recente: rodada 4 APROVADA COM RESSALVAS.** P2-R3 fechado no delta; obstáculos de fixture/transação de P3-T1 corrigidos por inspeção. PG e navegador desktop/mobile pendentes. Ver adendo da rodada 4. Histórico preservado abaixo.

**REPROVADO**, por P2-R1. Revisão local do diff contra `eb1af426` e dos sete arquivos novos, branch `codex/saloes-sc-20261027`, HEAD `eb1af4262b8c18261626354541107f112d5e5e73`. Código de produto preservado; sem commit, banco, navegador, push, PR ou deploy.

## Achados

- **P2-R1 — alteração no Valor não exige cotação/revalidação válida para avançar.** `components/fechamento/FechamentoWizard.tsx:1191` ignora o booleano retornado por `revalidarHorarioAtual(quantidade)`. Na etapa Valor (5), o chip atualiza convidados, mas a guarda de cotação em `:1049` só roda na etapa 0 deste fluxo; `:1073` valida apenas o valor monetário. Exemplo: chegar ao Valor com 80, trocar para 120 ainda aceitos pelo pacote, mas sem salão livre suficiente. A revalidação mostra erro e termina; Continuar volta a ficar habilitado e leva aos dados cadastrais. Também avança com a nova cotação carregando ou em erro. O POST final continua protegido: não é bypass de gravação, mas o cliente atravessa o restante do formulário com uma seleção já recusada. Exigir resultado válido para a nova combinação e aguardar a cotação também no Valor, ou retornar a Pacote quando a revalidação falhar; cobrir erro, demora e recuperação no teste de interação.
- **P3-R2 — datas próximas excluem o mês seguinte previsto no plano.** `components/disponibilidade/DisponibilidadePublica.tsx:61` limita a busca ao último dia do mês visível; `setPorData` substitui os dados e `datasProximas` só usa esse mapa. No fim de um mês sem espaço, uma vaga no primeiro dia do seguinte nunca aparece como sugestão. A seção 5 do plano previa até três sugestões no mês atual e no seguinte, dentro dos 62 dias. Implementar a faixa prevista ou registrar explicitamente a redução de escopo para aceite.
- **P3-T1 — suíte PG não prova os endpoints nem a ausência de todas as escritas prometidas.** `lib/agenda/convidados-primeiro-sc.postgres.test.ts:115` compara apenas contagens de fechamentos e salões; `:118` chama diretamente o serviço de leitura. Não executa cotação/envio reais, não fotografa cotações/auditoria e não cria o controle positivo pela rota. Também não chama `escolherSalaoDestinoRevisao`. Os dublês de rota são úteis, mas rodar a suíte atual verde não encerra esses itens do plano. Acrescentar evidência integrada dos caminhos públicos e da remarcação ou delimitar expressamente o aceite pendente.

## Pontos conferidos e parecer da seção 9

1. **NULL comporta:** aceitável como compatibilidade explícita, sem equivaler a capacidade fisicamente certificada.
2. **Reserva por preferência não estrita:** aceitável para o escopo transitório declarado da S-C. Atual/preferido vence, depois capacidade, ordem e nome; revisão usa convidados da revisão. Continua possível reservar salão menor entre pedido e confirmação. Não considerar a S-C garantia de capacidade até confirmação; S-D deve fechar a lacuna sob lock.
3. **Lista completa com `comporta`:** aceitável; o atributo deriva das faixas já públicas. No delta de disponibilidade saem somente contagem/motivo, sem IDs ou nomes de salão ou dados de outras festas.
4. **Sem flag:** aceitável tecnicamente, condicionado ao aceite funcional. A retrocompatibilidade sem convidados vale para a API; a tela pública muda para todos e precisa de teste de navegador.

A precedência implementada é coerente com o pedido: nenhum candidato comporta → CAPACIDADE; depois bloqueio/limite/nenhum livre → OCUPADO; livre insuficiente → CAPACIDADE. Agregação OK > CAPACIDADE > OCUPADO, com máximo de opções entre horários, sem somar alternativas como reservas simultâneas. Candidato inexistente não recebe SEM_SALAO_PARA_CONVIDADOS; período inexistente conserva TURNO_NAO_CONFIGURADO. URL antiga conserva Convidados; salto e volta do novo fluxo estão coerentes por inspeção. Pacote passa a validar convidados e aguardar cotação; a falha é a edição posterior no Valor.

## Validações desta revisão

- As quatro suítes indicadas foram executadas diretamente com Node, sem variáveis DATABASE/PG/NODE_OPTIONS herdadas: **24 testes node:test PASS**, zero falhas. A contagem não é 81 nessa execução; não foi reconstituída a bateria ampliada declarada pelo implementador.
- Prova sintética independente: extraída por AST e transpilada a função real `validarEtapaAtual`, executada em VM na etapa 5 com valor monetário válido. Retorna `true` tanto com `cotacaoEstado=carregando` quanto `erro`. Dependências externas simuladas; não é prova de navegador.
- `git diff --check eb1af426`: PASS antes do registro documental.
- Static completo, 8/8 mutantes e provas anteriores: informados pelo implementador, não repetidos nesta revisão. PG e navegador não executados.

## Gate

**Não libera pedir commit/PR somente após executar PG e navegador da candidata atual.** Primeiro corrigir P2-R1 e reavaliar o delta com teste de interação. Resolver ou aceitar explicitamente P3-R2 e fechar/delimitar P3-T1. Depois executar PG autorizado, navegador desktop/mobile (incluindo URL antiga, saltos/volta, troca de convidados no Pacote e Valor, cotação lenta/erro e recuperação) e checks pertinentes da candidata final. Com esse conjunto aprovado, pode-se pedir autorização de commit/PR para staging. Isso não autoriza nenhuma publicação.

## Rodada 2 — re-revisão focada, 27/10/2026

**REPROVADO.** Mesmo clone, branch e HEAD; revisão da árvore local. Nenhuma correção no código de produto, commit ou operação externa.

### Achados atuais

- **P2-R3 — respostas de alterações concorrentes não pertencem a uma versão da seleção.** `components/fechamento/FechamentoWizard.tsx:1214-1215`: toda resposta de `revalidarHorarioAtual(quantidade)` pode gravar a recusa, mesmo que o usuário já tenha alterado novamente. A função também limpa a recusa em `:997` e encerra o booleano global de espera em `:1005` sem conferir qual requisição terminou. O chip permanece editável durante a consulta. Reprodução: no Valor, alterar para 120 (resposta lenta), depois para 80; responder 80 como disponível e depois 120 como CAPACIDADE. O estado final é convidados=80, revalidando=false, recusa para 120, apesar da confirmação válida de 80. A trava nova bloqueia o avanço pela recusa obsoleta; aplicar 80 novamente não dispara consulta porque o chip ignora o mesmo número. Correlacionar resposta e estados com a seleção/requisição atual e descartar conclusões antigas, ou impedir sobreposição de alterações. Cobrir respostas invertidas nos dois sentidos com promises controladas. Não há bypass da proteção final no servidor.
- **P3-T1 — cobertura integrada ainda parcial.** `lib/agenda/convidados-primeiro-sc.postgres.test.ts:213-215`: o controle positivo só exige que o código não seja um de dois erros de disponibilidade; 400, 404 ou 500 genérico satisfazem as asserções. Não comprova cotação bem-sucedida e não faz controle positivo do POST de fechamento. Exigir status/resultado positivo explícito com fixture válida e comprovar a criação pela rota. Em `:195`, a chamada fotografia guarda somente contagens: UPDATE ou delete+insert de mesma cardinalidade passam; comparar conteúdo relevante para sustentar a afirmação de ausência de alterações. A parte negativa pela rota e o teste de argumentos SQL da remarcação são avanços válidos, mas ainda não executados em PG no primeiro caso.

### Correções reconhecidas

- **P2-R1 sequencial:** a trava está ligada antes das demais validações, alcança 3–8 e impede avanço com revalidação/cotação pendente ou erro; última etapa não autoenvia. A correção não resolve P2-R3 acima. Os testes da função pura e regex não exercitam a sobreposição assíncrona dos handlers.
- **P3-R2 fechado:** consulta mês visível + seguinte, limite de 62 dias, sugestões no mapa completo e legenda restrita ao mês visível.
- **P3-T1 parcial:** executor falso verifica convidados da revisão, preferido e parâmetro $10; teste PG ampliado usa serviços reais com adaptações do harness. A execução e o controle positivo forte continuam pendentes.
- A afirmação de que somente sucesso limpa a recusa não corresponde literalmente à árvore: `alterarConvidados` também chama `setHorarioRecusado(null)` em `:1213`. Isso, sozinho, não é um achado adicional, pois a espera protege o caso sequencial.

### Provas próprias e limites

- Seis arquivos de teste: **33/33 PASS**, sendo 30 S-C e 3 vizinhos de pacotes-livres-rotas. Variáveis DATABASE/PG/NODE_OPTIONS removidas apenas do processo de teste; nenhum banco acessado.
- Prova sintética com AST/transpilação das funções reais `alterarConvidados` e `revalidarHorarioAtual`, fetch controlado e setters em memória: após responder 80, `{n:80,recusa:null,revalidando:false}`; após a resposta antiga de 120, `{n:80,recusa:"Recusado para 120",revalidando:false}`. Sem React montado ou navegador; comprova a ausência de correlação no handler real.
- `git diff --check eb1af426`: PASS. Static completo e 15/15 mutantes são evidências declaradas pelo implementador, não repetidas pelo reviewer. PG e navegador não executados.

### Gate da rodada 2

**Não libera pedir commit/PR apenas com PG e navegador verdes nesta candidata.** Corrigir P2-R3 e re-revisar a proteção assíncrona, fortalecer o controle positivo/fotografia de P3-T1 e então executar PG autorizado e navegador desktop/mobile, incluindo duas trocas rápidas com respostas invertidas. Após esses gates e checks pertinentes verdes da candidata final, pode pedir autorização de commit/PR para staging. Os pareceres da seção 9 da rodada 1 continuam válidos.

## Rodada 3 — re-revisão focada, 27/10/2026

**REPROVADO.** Branch codex/saloes-sc-20261027, HEAD eb1af4262b8c18261626354541107f112d5e5e73 + árvore local. Sem alteração de produto, commit, PG, navegador ou operação externa. Nenhum P1 identificado no delta focado.

### Achados

- **P2-R3 parcial — troca incompatível não invalida consulta anterior.** components/fechamento/FechamentoWizard.tsx:1215-1219: quando motivoNaoComporta retorna motivo, alterarConvidados muda a quantidade, volta ao Pacote e retorna ANTES de chamar soAMaisRecente. revalidacaoSeq não muda e a consulta da seleção anterior continua vigente. Reprodução: pacote que comporta até 100, seleção 80; Continuar no Pacote inicia revalidação lenta; durante a espera, o chip (editável em :1473) muda para 120. O handler avisa para escolher outro pacote e fica na etapa 0; o sucesso antigo de 80 chega e continuar (:1185-1187) avança à etapa 3 com 120 e pacote incompatível. Prova sintética com as três funções reais extraídas por AST/transpilação, setters em memória, fetch controlado e regra de limite simulada: após troca {etapa:0,n:120,busy:true,seq:1}; após sucesso antigo {etapa:3,n:120,busy:false}. Sem React montado; não é bypass do servidor. Invalidar consultas pendentes em TODA mudança, inclusive retornos antecipados; acertar também o encerramento da espera quando não houver consulta substituta. Cobrir Continuar pendente + troca incompatível + resposta antiga, além das duas trocas compatíveis.
- **P3-T1 aberto — controle positivo de criação sem fixture/transação válidas.** lib/agenda/convidados-primeiro-sc.postgres.test.ts:207-211 omite telefone e whatsapp, também no POST de 40 em :224. O serviço real exige contato em lib/fechamentos/services/fechamento-publico.service.ts:190-199 e retorna CADASTRO_INCOMPLETO (400), impedindo o 201. Além disso, o carregamento em :180 usa lib/marketing/harness-postgres.ts:103, cujo withTransaction emite SAVEPOINT (:22) e pressupõe transação externa. Este teste não abre BEGIN; festa encerra a sua com COMMIT, e conector/catálogo não deixam transação aberta. Mesmo corrigindo contato, a criação encontrará SAVEPOINT fora de transação. Completar contato sintético e usar transação real no adaptador ou abrir/encerrar explicitamente a externa, validando constraints diferidas. Achado por inspeção do caminho real; PG não executado.

### Correções reconhecidas e evidências

- soAMaisRecente incrementa a sequência e descarta sucesso, recusa e exceção antigos quando há chamada mais nova. revalidarHorarioAtual retorna null em :969 antes de aplicar estados de resposta e antes do try/finally. alterarConvidados usa === false em :1224; continuar e finalizar não avançam com null. Os casos de duas trocas que efetivamente iniciam consultas estão corrigidos.
- Catálogo cotável e asserções positivas explícitas (200/ok/preço e 201/criação) melhoram P3-T1. A fotografia usa conteúdo ordenado, contagem e md5 das tabelas listadas, detectando UPDATE; controle após criação exige mudança. Isso não substitui execução integrada nem corrige os obstáculos acima.
- Reviewer: convidados-trava.test.ts **9/9 PASS**, removendo DATABASE/PG/NODE_OPTIONS apenas do processo de teste; **git diff --check eb1af426 PASS**. Prova AST independente reproduziu o P2. Sem conexão a banco.
- Static 3692 + 103, ESLint/tsc/build e 18/18 mutantes: declarados pelo implementador, não repetidos nesta revisão. Os nove testes usam modelo de chip e regex de ligação; não cobrem retorno incompatível com Continuar pendente.

### Gate da rodada 3

**Não libera pedir commit/PR apenas com PG e navegador verdes nesta candidata.** Corrigir P2 e preparo do controle positivo PG; re-revisar o delta. Depois, com PG autorizado (S-C e vizinhas) e navegador desktop/mobile verdes da candidata corrigida — incluindo duas trocas invertidas, erro/recuperação e Continuar pendente + troca incompatível — e checks pertinentes válidos, fica liberado PEDIR autorização de commit/PR para staging. Nenhuma autorização de commit, push, merge ou deploy é concedida por este parecer. Ressalvas da seção 9 original permanecem.

## Rodada 4 — re-revisão focada, 27/10/2026

**APROVADO COM RESSALVAS para o delta.** Branch `codex/saloes-sc-20261027`, HEAD `eb1af4262b8c18261626354541107f112d5e5e73` + árvore local. Revisão focada em P2-R3/P3-T1 e suas ligações. **Nenhum novo achado P1, P2 ou P3 identificado.** Código de produto preservado; somente registros documentais atualizados, sem commit ou operação externa.

### Achados anteriores

- **P2-R3 fechado no código:** `components/fechamento/convidados-trava.ts:59-60` incrementa a sequência. `components/fechamento/FechamentoWizard.tsx:1214-1216` invalida a consulta, encerra a espera e cancela o avanço automático antes do retorno incompatível em `:1219-1223`. A troca compatível inicia outra consulta em `:1226`. Respostas obsoletas retornam null em `:969`, sem aplicar estados/finally; Continuar não avança com null em `:1186`.
- **P3-T1: obstáculos da rodada 3 corrigidos por inspeção:** `lib/agenda/convidados-primeiro-sc.postgres.test.ts:179` sobrescreve o adaptador padrão com `db: () => executor(a)` e `withTransaction: porTransacao(a)`. O spread de extras no carregador substitui o SAVEPOINT; `lib/marketing/harness-postgres.ts:29-33` executa BEGIN/COMMIT reais e ROLLBACK na falha. Contatos sintéticos em `:215` do teste, herdados pelo envio positivo em `:229`; verificação prévia de transação em `:200`. Permanecem asserções fortes de 200/preço, 201/criação e fotografia por conteúdo. Isto fecha os defeitos de preparação apontados, mas **não comprova execução integrada bem-sucedida**.

### Evidências próprias e limites

- `node --test components/fechamento/convidados-trava.test.ts`: **12/12 PASS**. DATABASE/PG/NODE_OPTIONS removidos apenas do processo de teste.
- Prova independente: extração por AST/transpilação dos três handlers reais (`continuar`, `alterarConvidados`, `revalidarHorarioAtual`), helper real e fetch/setters controlados em memória: **4/4 PASS**. Continuar com 80 → troca incompatível 120 → sucesso antigo ou erro antigo: etapa 0, quantidade 120, espera false, aviso preservado. Troca compatível 90, resposta antiga antes ou depois da nova: etapa 0, quantidade 90, espera final false; quando a antiga chega primeiro, a espera da nova permanece true.
- Esta prova isola os handlers; não monta React nem cobre efeitos/renderizações reais. Os testes existentes combinam modelo assíncrono e verificações textuais de ligação.
- `git diff --check eb1af426`: PASS antes e depois dos registros documentais.
- Static 3695 + 103, ESLint/tsc/build e 21/21 mutantes: evidências **declaradas pelo implementador**, não reexecutadas nesta revisão.
- PG, navegador, serviços externos e banco real não acessados. A compatibilidade completa do catálogo/constraints no controle positivo segue dependente do PG.

### Gate da rodada 4

**Sim: com PG e navegador verdes nesta mesma candidata, fica liberado PEDIR autorização de commit/PR para staging**, desde que os checks pertinentes continuem válidos e as evidências sejam registradas. PG autorizado deve incluir a suíte S-C (controles positivos e negativos pelas rotas, COMMIT/constraints diferidas) e vizinhas de capacidade/remarcação/098. Navegador desktop/mobile deve cobrir URL antiga, saltos/volta, chip no Pacote e Valor, cotação lenta/erro/recuperação, trocas rápidas com respostas invertidas e Continuar pendente + troca incompatível/compatível.

Se a validação exigir mudanças de código, revisar o novo delta e repetir os checks afetados antes do pedido. As ressalvas da seção 9 original continuam válidas, especialmente reserva não estrita até S-D. Este parecer não autoriza commit, push, merge, deploy, criação de cluster ou operações de banco. A candidata ainda não está homologada nem publicada.

