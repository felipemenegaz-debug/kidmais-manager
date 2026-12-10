# Copiloto como suporte do sistema

Estado: **F1a implementada em ambiente local** (10/12/2026). Não publicada. Flag `AI_COPILOTO_AJUDA_ENABLED` desligada por padrão.

Objetivo: o Copiloto responde dúvidas de **uso** do sistema ("como faço uma pré-reserva?", "onde configuro a conexão com a Meta?") a partir dos artigos aprovados da ajuda, mostra a fonte e, quando não sabe, diz que não sabe e encaminha ao suporte.

## O que mudou

### Correção: "Dados inválidos." em perguntas de uso

Quando o modelo escolhia a consulta `onde_encontrar`, a leitura seguia sem o parâmetro `tema` (o modelo não preenche parâmetro) e o gateway devolvia 400 `DADOS_INVALIDOS` ao usuário. Agora, em `responderLeitura` (`lib/inteligencia/conversa.ts`):

- `onde_encontrar` sem tema tira o tema do texto pela mesma regra determinística (`temaNavegacao`); sem tema conhecido, a ajuda responde (flag ligada) ou vem o "não sei";
- qualquer parâmetro montado por regra ou escolhido por modelo que não passa no schema da ferramenta vira "não sei" (HTTP 200), nunca erro do usuário;
- o 400 continua só para pedido malformado vindo da tela (schema do pedido e endpoint de capacidade).

Esta parte não depende da flag.

### Consulta `consultar_ajuda`

- Ferramenta de leitura em `lib/inteligencia/leituras/ajuda.ts`, registrada em `ferramentas.ts` e no manifesto (`registro-ferramentas.ts`, domínio PLATAFORMA).
- A consulta é o **texto do usuário**, posto pelo servidor. O modelo só escolhe a consulta.
- Fonte: porta `ajuda` montada em `app/api/admin/inteligencia/dependencias.ts`, que lê os artigos `APROVADO`, vigentes e com ACL `PLATAFORMA` de `conhecimento/` (mesma fonte da Central de Ajuda e do MCP) por `trechosParaCopiloto` (`lib/suporte/central.ts`): até 3 seções, com até 1.400 caracteres de cada uma.
- Resposta: trechos como fatos (fonte `kidmais.ajuda`), artigos como itens com link para `/admin/ajuda/<artigo>#secao-N` e, sempre, o item **Falar com o suporte**.
- Sem a redação conferida (sem a Luna, sem modelo no nível configurado, sem orçamento, falha ou redação reprovada), a busca textual não confirma que o trecho responde. O texto sai como sugestão: "Não tenho certeza de que isto responde à sua pergunta. Se não for isso, fale com o suporte. O mais próximo que encontrei…", com o trecho cortado em 700 caracteres.
- A ajuda nunca se compõe com dados da empresa. Se a mensagem pede as duas coisas, os dados são respondidos e a resposta avisa que a dúvida de uso fica para a mensagem seguinte. A ajuda também fica fora do Planner e do complemento por modelo do Copiloto.
- Sem trecho, ou com o corpus indisponível: estado `sem_dados`, texto "Não encontrei isso na ajuda…" e o item **Falar com o suporte** (`/admin/ajuda`, onde ficam os canais e o código de suporte).
- Não lê dado de empresa. Mesmo assim passa pelo gateway (flag, Policy, tenant).

### Redação da resposta de ajuda

- `lib/inteligencia/luna/redacao-ajuda.ts`, workload novo `REDIGIR_AJUDA` (nível `STANDARD` por padrão; `AI_WORKLOAD_TIERS` pode mudar).
- O modelo recebe a pergunta (com dados pessoais mascarados) e só os trechos. Devolve `respondeu` e o texto.
- `respondeu=false` ⇒ a resposta vira o "não encontrei" com o suporte. O modelo é o filtro de relevância da busca textual.
- Conferência no servidor (`conferirRedacaoAjuda`): todo número fora da numeração dos passos existe nos trechos (a pergunta não vale como evidência); todo caminho de menu ("A › B › C", também com `>`) existe inteiro num mesmo trecho; sem link, rota, domínio, HTML ou marcação; até 1.200 caracteres e 14 linhas. Reprovada ⇒ fica o trecho do artigo ("Encontrei isto na ajuda, em …").
- Sem provedor para o nível configurado, sem orçamento ou com falha: mesma saída determinística.

### Quando a ajuda entra

1. A Luna escolhe `consultar_ajuda` (regra nova na instrução: dúvida de uso é CONSULTA com `consultar_ajuda`).
2. O classificador de intenção ou o Planner escolhem `consultar_ajuda` (está no catálogo com a flag ligada).
3. A decisão original foi "intenção desconhecida" (`semRota`) e a mensagem parece dúvida de uso (`pareceDuvidaDeUso`: começa com como/onde/o que/tem como… ou termina em "?"). Recusas de política, ação negada, ambiguidade, falta de dado e o encaminhamento a uma pessoa (`revisao_humana`) não passam por aqui.

### Tela

- O resumo da resposta e os trechos em "Dados usados" preservam quebras de linha (passo a passo), em `inteligencia.module.css`.
- "Dados usados" mostra a fonte "Ajuda do sistema".

## Flags e variáveis

| Nome | Efeito |
| --- | --- |
| `AI_COPILOTO_AJUDA_ENABLED=true` | Liga a consulta de ajuda (exige `INTELIGENCIA_ENABLED` e o grupo READ). Desligada: fora do catálogo e recusada pelo gateway. |
| `AI_WORKLOAD_TIERS` | Opcional: `{"REDIGIR_AJUDA":"ECONOMY"}` rebaixa o nível do modelo da redação de ajuda. |

O nível `STANDARD` exige `AI_OPENAI_MODEL_STANDARD` (ou o equivalente do provedor) configurado; sem ele a resposta sai determinística.

## Testes

- `lib/inteligencia/luna/redacao-ajuda.test.ts`: conferência da redação e heurística de dúvida de uso.
- `lib/inteligencia/operacional/aceite-operacional.test.ts`, seção "Copiloto como suporte (F1)": reprodução do 400 dos prints, flag desligada, resposta com fonte usando o corpus real, sem artigo, trecho que não responde, corpus indisponível, redação reprovada, consulta igual ao texto do usuário.

## Fora desta entrega (F1b e seguintes)

- Registro de perguntas sem resposta (pede migration; D-CS-2).
- Liberação da ajuda ao nível Equipe (D-CS-3): a Policy decide pelo `Papel` (ADMINISTRATIVO e REPRESENTANTE_AUTORIZADO); Equipe e Gestão são níveis de `lib/acessos`. Falta mapear como o nível chega à Policy.
- Conferência na tela com modelo real.
- Catálogo de telas, artigos de regras de negócio, leituras novas e banco de perguntas (F2 a F4).

Plano completo no vault: `02 - Kidmais Manager SaaS/07 - Roadmap/Plano Copiloto suporte universal 20261210.md`.
