# Copiloto como suporte do sistema

Estado: **F1a implementada em ambiente local, em revisão classe A** (desenho simplificado em 11/12/2026: resposta por seção inteira e ajuda só em conversa limpa). Não publicada. Flag `AI_COPILOTO_AJUDA_ENABLED` desligada por padrão.

Objetivo: o Copiloto responde dúvidas de **uso** do sistema ("como faço uma pré-reserva?", "onde configuro a conexão com a Meta?") a partir dos artigos aprovados da ajuda, mostra a fonte e, quando não sabe, diz que não sabe e encaminha ao suporte.

## O que mudou

### Correção: "Dados inválidos." em perguntas de uso

Quando o modelo escolhia a consulta `onde_encontrar`, a leitura seguia sem o parâmetro `tema` (o modelo não preenche parâmetro) e o gateway devolvia 400 `DADOS_INVALIDOS` ao usuário. Agora, em `responderLeitura` (`lib/inteligencia/conversa.ts`):

- `onde_encontrar` sem tema tira o tema do texto pela mesma regra determinística (`temaNavegacao`); sem tema conhecido, a ajuda responde (flag ligada e conversa limpa) ou vem o "não sei";
- qualquer parâmetro montado por regra ou escolhido por modelo que não passa no schema da ferramenta vira "não sei" (HTTP 200), nunca erro do usuário;
- o 400 continua só para pedido malformado vindo da tela (schema do pedido e endpoint de capacidade).

Esta parte não depende da flag.

### Consulta `consultar_ajuda`

- Ferramenta de leitura em `lib/inteligencia/leituras/ajuda.ts`, registrada em `ferramentas.ts` e no manifesto (`registro-ferramentas.ts`, domínio PLATAFORMA).
- A consulta é o **texto do usuário**, posto pelo servidor. O modelo só escolhe a consulta.
- Fonte: porta `ajuda` montada em `app/api/admin/inteligencia/dependencias.ts`, que lê os artigos `APROVADO`, vigentes e com ACL `PLATAFORMA` de `conhecimento/` (mesma fonte da Central de Ajuda e do MCP) por `trechosParaCopiloto` (`lib/suporte/central.ts`): as seções mais relevantes, cada uma com o texto inteiro (sem corte) e sem as linhas de imagem e vídeo. Seção que o corpus pode ter cortado (teto de 8.000 caracteres em `lib/conhecimento/corpus.ts`) não é entregue. O ranking é percorrido inteiro, na ordem de relevância; só depois de descartar seção cortada, vazia (só mídia) ou maior que o limite é que valem as 3 primeiras.
- Cada seção sai **inteira ou não sai**: a ferramenta nunca corta texto e usa as 3 primeiras seções que cabem. Seção com mais de 1.400 caracteres (`LIMITE_SECAO_AJUDA`) **não é oferecida** (decisão de Felipe, 11/12/2026): se ela for a única que responde, a resposta é o "não encontrei" com o suporte. **Regra de autoria: seção de artigo da ajuda tem até 1.400 caracteres de texto** (hoje a maior aprovada tem cerca de 1.250).
- Resposta: uma seção por fato ("Artigo › Seção:" na primeira linha; fonte `kidmais.ajuda`), artigos como itens com link para `/admin/ajuda/<artigo>#secao-N` e, sempre, o item **Falar com o suporte**.
- Sem a escolha do modelo (sem a Luna, sem modelo no nível configurado, sem orçamento, falha ou escolha inválida), a busca textual não confirma que a seção responde. O texto sai como sugestão: "Não tenho certeza de que isto responde à sua pergunta. Se não for isso, fale com o suporte. O mais próximo que encontrei na ajuda foi:", seguido da primeira seção inteira.
- A ajuda nunca se compõe com dados da empresa. Se a mensagem pede as duas coisas, os dados são respondidos e a resposta avisa que a dúvida de uso fica para a mensagem seguinte. A ajuda também fica fora do Planner e do complemento por modelo do Copiloto.
- Sem trecho, ou com o corpus indisponível: estado `sem_dados`, texto "Não encontrei isso na ajuda…" e o item **Falar com o suporte** (`/admin/ajuda`, onde ficam os canais e o código de suporte).
- Não lê dado de empresa. Mesmo assim passa pelo gateway (flag, Policy, tenant).

### Resposta de ajuda: a seção inteira

- `lib/inteligencia/luna/redacao-ajuda.ts`, workload `REDIGIR_AJUDA` (nível `ECONOMY` por padrão; `AI_WORKLOAD_TIERS` pode mudar).
- **O modelo não escreve.** Ele recebe a pergunta (com dados pessoais mascarados) e as seções numeradas, e devolve `respondeu` e o número da `secao` que responde.
- O servidor mostra a seção escolhida exatamente como a ferramenta a entregou (`montarRespostaAjuda`): o mesmo texto do fato, sem recorte e sem remontagem. Não existe mais escolha de passos ou frases, nem lógica de completar listas.
- `respondeu=false` ⇒ a resposta vira o "não encontrei" com o suporte. O modelo é o filtro de relevância da busca textual.
- Número fora das seções oferecidas ou saída fora do formato (por exemplo, com texto livre) ⇒ sai a sugestão incerta descrita acima, com o item Falar com o suporte.
- Um segundo pedido na mesma mensagem é avisado pelo servidor.
- Histórico das decisões de Felipe: 10/12/2026, resposta extrativa (conferir texto livre não impede o modelo de inventar um botão ou um prazo); 11/12/2026, seção inteira (escolher passos e frases dentro do artigo exigia o servidor completar listas, aberturas e sub-itens, e cada formato novo de artigo abria um defeito). A D-CS-4 (nível STANDARD) valia para a redação livre.

### Ajuda só em conversa limpa

- Decisão de Felipe em 11/12/2026, para esta fatia: pedido que chega com rascunho apontado (`operacaoId`) ou com cálculo pendente (`continuacao`) segue **exatamente como era antes da ajuda existir**.
- Em `atenderConversa` (`lib/inteligencia/conversa.ts`), esse pedido é atendido com `AI_COPILOTO_AJUDA_ENABLED` desligada para o pedido inteiro. Não há caminho próprio: catálogos, classificador, Luna (catálogo e instrução), Planner e gateway se comportam como com a flag desligada, que já é o estado de produção. `responderLeitura` ainda devolve o "não sei" se algo pedir a ajuda com ela desligada.
- Consequência conhecida: com um rascunho aberto ou logo depois de uma pergunta de cálculo, uma dúvida de uso recebe a resposta de antes (o "não sei", a consulta que a regra escolher ou a retomada do cálculo). O usuário é atendido pela ajuda quando a conversa não tem rascunho nem cálculo pendente. Reabrir isso pede fatia e revisão próprias.

### Quando a ajuda entra

Sempre em conversa limpa (seção acima):

1. A Luna escolhe `consultar_ajuda` (regra nova na instrução: dúvida de uso é CONSULTA com `consultar_ajuda`).
2. O classificador de intenção escolhe `consultar_ajuda` (está no catálogo com a flag ligada; fica fora do Planner).
3. A Luna escolhe `onde_encontrar` e o texto não tem tema de navegação conhecido, ou classifica uma dúvida de uso como FORA_DO_ESCOPO.
4. A decisão original foi "intenção desconhecida" (`semRota`) e a mensagem parece dúvida de uso (`pareceDuvidaDeUso`: começa com como/onde/o que/tem como… ou termina em "?"). Recusas de política, ação negada, ambiguidade, falta de dado e o encaminhamento a uma pessoa (`revisao_humana`) não passam por aqui.

### Tela

- O resumo da resposta e os trechos em "Dados usados" preservam quebras de linha (passo a passo), em `inteligencia.module.css`.
- "Dados usados" mostra a fonte "Ajuda do sistema".

## Indicação pelo índice de títulos (F1c, 11/12/2026)

O operador pergunta "Como faço para cadastrar um pacote?" e o artigo diz "Como criar um pacote". A busca compara palavras e não acha a seção. Entender que as duas frases querem dizer a mesma coisa é trabalho de modelo.

A busca (`lib/conhecimento/busca.ts`), a Central de Ajuda e o MCP não mudam. O caminho novo fica atrás de `AI_COPILOTO_AJUDA_INDICE_ENABLED` e só entra nos dois casos em que a resposta seria "não encontrei":

- a busca não trouxe nenhuma seção; ou
- a Luna recusou as seções que a busca trouxe.

Nesses casos:

1. O servidor monta a lista de seções a partir do índice da porta de ajuda (`indiceParaCopiloto`, em `lib/suporte/central.ts`), que usa os mesmos filtros da busca: artigo aprovado, vigente e público, seção não cortada, texto não vazio e de até 1.400 caracteres. Seção que a Luna já recusou nesta pergunta não entra na lista.
2. **Indicar** (`lib/inteligencia/luna/indice-ajuda.ts`, workload `INDICAR_AJUDA`, nível ECONOMY): o modelo recebe a pergunta, com os dados pessoais mascarados, e os títulos "Artigo › Seção" dessa lista, numerados. Ele não recebe o texto das seções. Devolve até 3 números, ou nenhum.
3. **Confirmar**: a seleção de sempre (`REDIGIR_AJUDA`) roda sobre o texto inteiro das seções indicadas. Se confirmar uma, a resposta é essa seção inteira, com os links das seções indicadas e o do suporte. Se não confirmar, a resposta é "não encontrei", com o suporte.

O que não muda:

- Pergunta que a busca já responde: mesma resposta e mesmas chamadas de modelo. O índice nem é lido.
- O modelo nunca escreve. Número repetido ou fora da lista é descartado; dos válidos, só os 3 primeiros contam. O texto mostrado é o do artigo aprovado.
- O "não encontrei" já é a resposta quando a indicação começa. Ela é um passo à parte da orquestradora (`lib/inteligencia/demerzel/adaptativo.ts`), que confere o saldo do pedido imediatamente antes de cada uma das duas chamadas: quantas chamadas ao provedor ainda cabem e quanto tempo resta. Índice e empresa provada ficam prontos antes dessa conferência. Sem chamadas sobrando, ou com menos que a folga de redação (3 segundos) de prazo, a indicação não começa. Se o teto ou o prazo acabar no meio, sai o "não encontrei", nunca a seção que a Luna recusou.
- Cada envio leva esse saldo ao roteador (`maxTentativas` e `prazoTotalMs`). Os dois campos são opcionais; sem eles, o roteador se comporta como antes. Com eles: retry e fallback contam no teto de chamadas; cada chamada é limitada ao tempo que resta; e com o prazo vencido nenhuma chamada nova começa, nem logo após a reserva de orçamento (a reserva é liberada sem envio).
- Flag desligada, modelo indisponível, orçamento esgotado, porta sem índice ou saída inválida: "não encontrei" com o suporte, como antes.
- Nenhum dado da empresa vai ao modelo além da pergunta já mascarada. Títulos e seções são conteúdo público da plataforma.

Custo: até 2 pedidos de modelo a mais (indicar e confirmar), no nível ECONOMY por padrão, só quando a resposta seria "não encontrei". Retry e fallback de cada pedido cabem no teto de chamadas do pedido do operador, nunca além dele. A indicação lê a lista de títulos (139 seções em 11/12/2026, cerca de 6.200 caracteres de títulos e perto de 10 mil no JSON enviado).

Confirmação mais exigente (12/12/2026): na medição com o modelo real na staging, "Como eu faço uma pré reserva?" recebeu "Como uma festa é criada", que ensina o fechamento e não fala de pré-reserva. O modelo tinha indicado a seção pelo título e confirmado um processo parecido. Por isso a confirmação das seções indicadas leva uma instrução a mais (`INSTRUCAO_INDICADAS`, em `lib/inteligencia/luna/redacao-ajuda.ts`). Ela vale nos dois casos da indicação (busca vazia ou seções recusadas pela Luna) e diz ao modelo que a busca por palavras não respondeu a pergunta e que as seções foram escolhidas só pelo título. Se a pergunta nomeia um recurso ou termo que a seção não trata, o modelo devolve `respondeu=false` e a resposta ao usuário fica o "não encontrei", mesmo que o processo seja vizinho; sinônimo direto ("funcionário" e "usuário") continua valendo; na dúvida, recusa. A seleção das seções que vêm da busca por palavras não mudou. O erro original não era estável (a mesma pergunta repetida deu "não encontrei"), então a regra reduz a chance de erro, não a elimina; por isso o critério abaixo pede repetição.

Limites conhecidos:

- Quando a busca traz seções de outro assunto e a Luna aceita uma delas, a indicação não é chamada. Isso já era assim antes desta entrega.
- A indicação só vale para a pergunta que é só dúvida de uso. Ajuda combinada com dados da empresa continua como antes.

Antes de ligar em production: medir na staging, com o modelo real, as 51 perguntas do banco e os 20 controles de assunto que a ajuda não tem, os controles três vezes cada (o erro não é estável). Critério: nenhuma resposta errada confirmada nos controles, em nenhuma das repetições.

## Flags e variáveis

| Nome | Efeito |
| --- | --- |
| `AI_COPILOTO_AJUDA_ENABLED=true` | Liga a consulta de ajuda (exige `INTELIGENCIA_ENABLED` e o grupo READ). Desligada: fora do catálogo e recusada pelo gateway. |
| `AI_COPILOTO_AJUDA_INDICE_ENABLED=true` | Liga a indicação pelo índice de títulos (exige `AI_COPILOTO_AJUDA_ENABLED`). Desligada: dúvida sem resposta na busca vai para o suporte. |
| `AI_WORKLOAD_TIERS` | Opcional: `{"REDIGIR_AJUDA":"STANDARD"}` sobe o nível do modelo da seleção de ajuda; `INDICAR_AJUDA` aceita o mesmo ajuste. |

## Testes

- `lib/inteligencia/luna/redacao-ajuda.test.ts`: seção escolhida sem alteração, número inválido, mensagens ao modelo e heurística de dúvida de uso.
- `lib/inteligencia/operacional/aceite-operacional.test.ts`, seção "Copiloto como suporte (F1)": reprodução do 400 dos prints, flag desligada, resposta com fonte usando o corpus real, sem artigo, trecho que não responde, corpus indisponível, saída do modelo fora do formato, consulta igual ao texto do usuário, ajuda + dados da empresa (nas duas ordens, com `onde_encontrar` e com o resumo do dia), encaminhamento a uma pessoa, caminho sem a Luna, FORA_DO_ESCOPO, seção no limite, seção acima do limite ou cortada pelo corpus (não oferecidas) e conversa limpa (rascunho aberto e cálculo pendente sem ajuda).
- `lib/inteligencia/luna/indice-ajuda.test.ts`: o modelo recebe só títulos numerados e a pergunta mascarada; números inválidos são descartados.
- `lib/suporte/central.test.ts`, teste "índice para o Copiloto": mesmos filtros da busca, ordem estável, corpus real.
- `lib/inteligencia/operacional/aceite-operacional.test.ts`, seção "Copiloto como suporte (F1c)": busca vazia com indicação confirmada, recusa da Luna seguida de indicação, indicação inválida ou não confirmada, flag desligada, porta sem índice, conversa sem modelo, pergunta já respondida, texto de injeção, teto de chamadas, prazo esgotado e a instrução mais exigente só no caminho da indicação.
- `lib/inteligencia/modelos/hardening-jev.test.ts`, testes de teto de chamadas e prazo total do pedido: retry e fallback somados não passam de `maxTentativas`, teto zero não reserva nem envia, e com `prazoTotalMs` vencido nenhuma chamada começa, nem depois da reserva.

## Fora desta entrega (F1b e seguintes)

- **Pedido de explicação lido como comando** (decisão de Felipe, 11/12/2026): "Me explique como criar uma conta a pagar", sem interrogação, abre o rascunho de conta a pagar. A regra (`pedeContaPagar`, e as regras de ação de `interpretarDeterministico` para pacote, festa e item) é anterior a esta entrega e se comporta igual em staging. Uma correção por regra de texto foi tentada e retirada na revisão (falsos positivos em comandos reais). Fica para uma entrega própria, com revisão própria.

- Registro de perguntas sem resposta (pede migration; D-CS-2).
- Liberação da ajuda ao nível Equipe (D-CS-3): a Policy decide pelo `Papel` (ADMINISTRATIVO e REPRESENTANTE_AUTORIZADO); Equipe e Gestão são níveis de `lib/acessos`. Falta mapear como o nível chega à Policy.
- Conferência na tela com modelo real.
- Catálogo de telas, artigos de regras de negócio, leituras novas e banco de perguntas (F2 a F4).

Plano completo no vault: `02 - Kidmais Manager SaaS/07 - Roadmap/Plano Copiloto suporte universal 20261210.md`.
