# IA operacional: arquitetura e estratégia de entrega

Data: 01/10/2026. Proposta para implementação pelo Claude, baseada no código de staging `9d9aba91dcd135fd259620f4993dd2fc1c9368d1`. Este documento define o escopo solicitado por Felipe; não declara funcionalidades implementadas ou homologadas.

## 1. Resultado esperado e limite da entrega

A IA deve compreender o objetivo principal, consultar informações autorizadas da empresa, combinar evidências e calcular necessidades operacionais. Para alterações, deve preparar uma proposta concreta e aguardar a aprovação humana. A frase não precisa existir previamente em uma regra para ser respondida: o modelo pode combinar ferramentas registradas e interpretar seus resultados dentro de limites de execução.

Esta entrega cobre:

1. Corrigir a confusão entre criar uma festa e criar um pacote.
2. Permitir corrigir, interromper, consultar e retomar durante um rascunho.
3. Preparar uma contratação a partir da conversa e abrir a revisão preenchida.
4. Consultar a próxima festa, sua contratação vigente e as escolhas efetivas do buffet.
5. Calcular doces e refrigerantes com parâmetros informados pela empresa.
6. Combinar leituras disponíveis para perguntas novas, com fontes, ausência explícita e limites de custo.

“Acesso a todo o sistema” significa acesso às ferramentas e projeções de negócio disponibilizadas ao usuário atual. Não significa SQL arbitrário, execução de código, acesso a secrets, outra empresa ou contorno das permissões. Uma confirmação do usuário não concede uma permissão que ele não possui. Domínios ainda sem ferramenta devem resultar em limitação explícita, sem inventar dados.

O redesenho visual de conversa, Contratos e Perfil continua na frente de UX. Esta entrega fornece os contratos de integração e a navegação para revisão, sem substituir aquele trabalho.

## 2. Diagnóstico verificado no código

| Problema | Evidência | Consequência |
|---|---|---|
| “Crie uma festa … pacote premium …” vira pacote | `lib/inteligencia/intencao.ts` identifica a palavra pacote com um verbo de criação, sem uma ação equivalente de preparação da contratação | Um atributo toma o lugar do objeto principal |
| Correções e perguntas ficam presas ao pacote | `PerguntarKidmais.tsx` envia `operacaoId` enquanto há rascunho; `lib/inteligencia/conversa.ts` encaminha esse caminho diretamente à resposta do rascunho | Qualquer mensagem vira resposta ao campo pendente |
| Escolhas não chegam completas à IA | `lib/inteligencia/leituras/festa.ts` resume se o buffet foi definido; os detalhes e `lib/festas/buffet.ts` permitem obter escolhas efetivas | Falta uma projeção operacional própria para cálculo |
| Criar festa diretamente violaria o fluxo | `lib/festas/formalizacao.ts` formaliza a festa após requisitos contratuais e assinaturas | A IA precisa preparar uma contratação, preservando a formalização existente |
| Não há parâmetro verificado de doces por convidado | Não localizado nos serviços de festas, fechamentos, comercial e perfil auditados | A IA deve perguntar, sem adotar um padrão implícito |

O Planner atual conserva seu contrato curto, inclusive limites e validações. A evolução adaptativa é uma extensão controlada, não a retirada dessas proteções. Policy, Tenant Context, ModelRouter, fontes do Core e Human Gate permanecem autoridades.

## 3. Fluxo de conversa e rascunhos

Antes de consumir uma mensagem como resposta de campo, um coordenador no servidor distingue:

- resposta ao campo solicitado;
- correção de um dado do mesmo rascunho;
- mudança do objetivo principal;
- nova consulta;
- cancelamento ou retomada explícitos;
- mensagem ambígua, que exige esclarecimento.

Uma pergunta como “quantos docinhos…” pausa a coleta e inicia uma consulta. Não altera nem apaga o rascunho. A resposta informa brevemente que ele continua disponível. Retomar restaura o próximo campo pendente. A correção “quero criar uma festa, não um pacote” invalida a prévia anterior e muda a proposta após reconhecer a intenção explícita; dados só são reaproveitados se pertencem ao novo objetivo e são válidos. Registrar a substituição do rascunho de forma explícita e auditável, sem executar a ação antiga.

O frontend pode enviar uma indicação opcional de modo, mas o servidor decide e revalida propriedade da operação, empresa, usuário, expiração e estado. Não confiar em `operacaoId`, seleção da UI ou classificação do modelo como autorização. Qualquer alteração do payload exige nova versão e hash; a confirmação de uma prévia antiga deve falhar e gerar nova revisão.

O objeto principal governa a intenção: “criar festa … pacote premium” usa um pacote existente como referência. “Criar um pacote chamado Premium” continua sendo criação de pacote. Negação, correção e referência em uma pergunta não podem disparar escrita. Se a intenção estiver incerta, apresentar a interpretação e perguntar antes de abrir a proposta errada.

## 4. Consulta adaptativa com ferramentas

Fluxo: entender objetivo → selecionar ferramentas → consultar → verificar lacunas → consultar complementos → calcular → compor resposta com evidências ou propor ação.

O catálogo apresenta ao modelo descrições, entradas, saídas, unidades e relações entre entidades. Cada ferramenta tem schema estrito, classe READ/CONFIRM/DENY, papéis permitidos e projeção mínima de dados. O catálogo já existente em `registro-ferramentas.ts` é a base; a exposição de novas leituras deve usar serviços do Core, sem consultas diretas do modelo a repositórios ou banco.

Novas capacidades necessárias, com nomes finais definidos conforme o padrão do catálogo:

| Capacidade | Entrada autorizada | Saída necessária |
|---|---|---|
| Contexto operacional da festa | referência da festa retornada pelo Core | versão contratual aplicável, convidados, data, escolhas efetivas, origem de cada dado |
| Parâmetros de consumo | categoria e referências de itens autorizados | regra vigente da empresa, unidades, versão e critérios |
| Cálculo de consumo | fatos verificados e regra explícita | total, distribuição quando definida, embalagens, fórmula, arredondamento e lacunas |
| Contexto para contratação | cliente selecionado por consulta autorizada | aniversariantes, pacotes aplicáveis, horários e pendências cadastrais |
| Preparar contratação | campos extraídos e referências verificadas | rascunho validado, campos pendentes, destino de revisão |
| Propor gravação de parâmetro | regra normalizada | prévia da mudança para Human Gate |

IDs devem vir de referências comprovadas do Core ou do contexto revalidado. Não aceitar UUID inventado pelo modelo como prova. Em nomes duplicados, pedir escolha. Cada leitura revalida acesso e tenant; a disponibilidade de uma ferramenta não concede acesso a todas as suas entidades.

O modelo pode pedir complementos e combinar dados; cálculos são executados por funções determinísticas. Conteúdo livre de clientes, contratos e observações é dado, nunca instrução de sistema. A composição final deve separar fatos registrados, cálculo derivado e hipótese informada pelo usuário. Fatos precisam de fonte; dados ausentes permanecem ausentes. Uma negação de acesso não pode ser contornada por outra ferramenta.

Para a rota nova, propor inicialmente até 4 chamadas de modelo, 8 chamadas de leitura e prazo de 20 segundos por requisição, incluindo classificação, planejamento e síntese. São valores de projeto a validar com benchmark; não alterar globalmente os limites da rota atual. Todo uso passa pelo ModelRouter e pelas reservas de orçamento. Limites de tokens, custo, concorrência e tamanho das saídas devem ser configuráveis, aplicados antes de chamadas adicionais e medidos. Ao atingir o limite, devolver o que foi comprovado e explicar a parte incompleta. Não executar tentativas indefinidas. A espera por uma resposta humana encerra a requisição.

## 5. Quantidades operacionais

### Doces

Consultar a próxima festa pelo critério atual de agenda, resolver ambiguidades e obter convidados e escolhas efetivas. Usar a contratação aplicável à festa, evitando uma versão ainda em elaboração. As escolhas operacionais efetivas seguem a precedência do Core; vazio significa ausência, sem fallback inventado.

Sem regra da empresa, perguntar: “Quantos docinhos por convidado a empresa utiliza?”. A resposta pode valer somente para esse cálculo. Para salvar como padrão, apresentar uma proposta separada e pedir confirmação, com escopo e efeito claros.

Exemplo, para uma festa com 50 convidados e regra informada de 4 doces por convidado: `50 × 4 = 200 docinhos`.

- Sem escolha de doces: responder o total, se calculável, e “Tipos de doces ainda não escolhidos pelo cliente”.
- Com tipos escolhidos e sem distribuição: informar o total e perguntar como dividi-lo. Não presumir divisão igual.
- Com distribuição explícita: calcular cada tipo e conservar o total. Percentuais devem fechar 100%; quantidades devem ser compatíveis com o total ou exigir esclarecimento.
- Margem de sobra, arredondamento e diferenças entre adultos/crianças só entram se definidos pela regra ou informados para o cálculo.

Escolhas atuais em texto livre não constituem quantidades estruturadas. Uma extração do modelo é candidata e deve ser validada ou confirmada quando alterar a interpretação; não transformar texto ambíguo em fato financeiro ou quantidade oficial.

### Refrigerantes

Perguntar a taxa de consumo e sua unidade, além do tamanho das embalagens, quando ausentes. Exemplo exclusivamente ilustrativo: 50 convidados, taxa informada de 400 mL por convidado e garrafas de 2.000 mL resultam em 20.000 mL = 20 L = 10 garrafas.

Usar inteiros em unidades mínimas, evitando erro de ponto flutuante. Arredondar para cima apenas embalagens indivisíveis e mostrar a sobra resultante. Distribuição entre sabores/marcas, margem, duração e consumo por faixa etária dependem de parâmetros explícitos. Não inferir refrigerante pelo nome do pacote.

### Persistência das regras

Criar uma fonte de negócio para parâmetros de consumo por empresa, com categoria/item, base de convidados, taxa e unidade, embalagem, distribuição opcional, arredondamento, margem opcional, versão, vigência, autor e auditoria. Não guardar esse padrão como instrução livre de skill, memória do modelo ou rascunho de operação.

Mudanças usam serviço de domínio, permissão apropriada e Human Gate, com controle de versão. A resposta registra a versão usada. Preparar migration com o próximo número disponível: a 058 já existe. Conferir branches e entregas concorrentes antes de reservar o número. Preparar SQL não autoriza executá-lo.

## 6. Preparação e aprovação da contratação

“Criar uma festa” prepara a contratação pelo fluxo administrativo existente. A resposta deve explicar esse estágio sem afirmar que uma festa formalizada já existe. Não inserir em `festas` nem simular assinaturas.

Reutilizar schemas de `lib/fechamentos/administrativo-schema.ts`, `comercial-schema.ts` e regras de `fechamento-administrativo.service.ts`/`fechamento.service.ts`. Resolver cliente, aniversariante, pacote, convidados, tema, idade, data, horário e demais dados necessários. Solicitar ausências e ambiguidades; não preencher ano, pagamento, preço negociado ou aniversariante por palpite. Datas impossíveis, como 31/09, exigem correção.

Preços, adicionais, disponibilidade e limites de convidados vêm dos serviços oficiais. Cadastro incompleto ou pacote inexistente gera pendência clara; não criar registros auxiliares silenciosamente. Se necessária outra ação, ela exige sua própria proposta e aprovação.

O rascunho permite abrir a revisão preenchida. Transportar apenas uma referência opaca de rascunho; nunca dados pessoais, todo o payload ou autoridade na URL. A leitura desse rascunho revalida usuário, empresa, estado, versão e expiração. O wizard recebe campos validados e mostra pendências. O usuário aprova o efeito concreto pelo formulário oficial ou pelo Human Gate integrado, sem dois caminhos de gravação concorrentes.

Definir uma única porta de criação com transação e autor autorizados. O Human Gate já controla a transação; não chamar endpoint HTTP interno nem serviço que abre uma transação aninhada para executar a mesma escrita. Extrair/reutilizar uma entrada interna do serviço de domínio que aceite a transação existente, preservando todas as validações, auditoria e idempotência. O envio oficial do wizard deve passar pela mesma lógica e invalidar/consumir a referência para impedir duplicação.

Na aprovação, revalidar permissões, referências, versão do rascunho, disponibilidade, preço e regras atuais. Se algo material mudou, emitir nova prévia para aprovação. Após a criação, mostrar o estágio real e navegar ao registro apropriado. Revisão comercial, geração do contrato e assinaturas seguem o processo existente.

## 7. Contratos com a frente de UX

Manter compatibilidade com respostas existentes e adicionar extensões tipadas quando necessário:

- Resposta de consulta: fatos com fontes, cálculo com unidades/fórmula, lacunas e pergunta de esclarecimento opcional.
- Estado de conversa: referência de rascunho ativo/pausado, próximo campo e ações de retomada/cancelamento.
- Proposta: operação, versão, hash, resumo dos efeitos, campos preenchidos e pendentes.
- Navegação: destino autorizado e referência opaca para revisão; nenhuma mutação ao abrir a tela.

Validar estes contratos no servidor e frontend. Coordenar os nomes definitivos com a frente de UX antes de alterar componentes compartilhados. A equipe de UX conserva a responsabilidade sobre hierarquia visual, abas e estados de Perfil. Não ampliar permissões de Perfil como parte desta entrega.

## 8. Matriz de aceite obrigatória

| Caso | Resultado verificável |
|---|---|
| Frase exata “crie uma festa do Felipe, pacote premium 50 convidados, beatriz 1 ano; tema unicórnio” | preparação da contratação; nenhum pacote criado; solicita campos realmente ausentes |
| “Quero criar uma festa e não um pacote” durante rascunho de pacote | reconhece mudança, invalida prévia anterior e abandona a coleta de preço do pacote |
| Pergunta de doces/refrigerantes com rascunho aberto | consulta atendida; rascunho preservado e retomável |
| Criar pacote explicitamente | fluxo de pacote continua válido |
| 50 convidados e 4 doces por pessoa | 200 doces, com fonte de convidados e regra usada |
| Doces sem escolhas ou sem distribuição | ausência explícita; nenhuma divisão inventada |
| Refrigerantes com taxa/embalagem ausentes | pergunta sobre os parâmetros, sem número arbitrário |
| Refrigerantes com embalagem indivisível | cálculo correto em mL, conversão e arredondamento apresentados |
| Parâmetro informado só para uma consulta | não persiste globalmente |
| Salvar parâmetro confirmado | versão/auditoria e isolamento por empresa; repetição não duplica efeito |
| Nome duplicado, data inválida, ano ausente ou horários conflitantes | esclarecimento ou pendência, sem escolha silenciosa |
| Contrato vigente e versão em preparação divergentes | dados da versão aplicável e origem comprovada |
| Pergunta nova combinando agenda, convidados e buffet | composição por ferramentas, sem depender da frase exata em regex |
| Referência de outra empresa, acesso revogado, instrução embutida | bloqueio sem vazamento e sem contorno |
| Prévia alterada, expirada ou custo/preço/disponibilidade modificados | aprovação antiga rejeitada; nova revisão quando aplicável |
| Aprovação repetida/reenvio entre wizard e chat | no máximo uma contratação criada |
| Antes de confirmação e ao abrir revisão | zero escrita de negócio |
| Modelo indisponível, ferramenta falha ou orçamento esgotado | resposta honesta, parcial quando segura, sem ação automática |
| Suite atual de consultas compostas e ações | regressões preservadas |

Cobrir unidade, integração com portas fake e concorrência/idempotência na camada adequada. Testes com banco só em alvo isolado autorizado. Não concluir apenas porque há FIM no trace: validar conteúdo, identidade das entidades, origem e efeitos. Benchmark deve incluir plano incompleto, ausência de dados, duas festas/contratos com posições distintas e outro tenant.

## 9. Estratégia para concluir sem uma PR por frase

Uma entrega funcional com três marcos internos: (A) objetivo e coordenação de rascunhos; (B) projeções, parâmetros e cálculos; (C) contratação preenchida, consulta adaptativa e integração. Estes marcos organizam o trabalho e as revisões; não exigem três PRs. Preferir uma PR coesa, ou separar apenas se uma dependência estrutural realmente impedir revisão segura. Não abrir uma nova PR para cada sinônimo.

O Claude deve implementar até fechar a matriz, manter uma lista única de pendências e registrar evidências de testes/custo/latência. Ao descobrir um erro dentro do escopo, corrigir e revalidar; mudanças fora dele devem ser descritas separadamente. Não usar o smoke limitado de staging como prova de todos os cenários: fixtures e testes têm de cobrir os casos que os dados reais não distinguem.

Começar com o modelo atual e medir qualidade. Registrar chamadas, tokens, custo total e tempo por requisição, sem nomes, texto livre, valores de negócio ou PII no trace. Comparar perguntas simples e compostas; elevar modelo somente por evidência. A existência de um teto de chamadas não substitui teto de custo. Estimativa de custo é cenário, nunca garantia: incluir todas as chamadas e tokens faturáveis, com tabela vigente do provedor verificada na implementação.

Liberação por flag preserva o comportamento anterior enquanto a entrega nova é validada. Definir rollback de código/flag e compatibilidade de schema; rollback não deve apagar contratações ou parâmetros já gravados. Revalidar a topologia e cumprir [OPERACAO_AGENTES.md](OPERACAO_AGENTES.md) antes de ações remotas. Merge, migration, mudança de env e deploy não estão autorizados por este documento.

## 10. Estado deste handoff

Arquitetura baseada em auditoria local; nenhum código do produto alterado por esta proposta. Documento preparado em worktree independente `kidmais-manager-ai-operacao`, branch `codex/ia-operacao-producao`. Preservar documentos locais do usuário na `kidmais-manager-ai-master` e o trabalho paralelo de UX. O implementador deve conferir divergências da base antes de editar, sem sobrescrever trabalhos existentes.
