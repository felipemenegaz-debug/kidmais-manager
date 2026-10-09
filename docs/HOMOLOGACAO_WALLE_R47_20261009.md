# Pacote de homologação — Wall-e r47 (candidata `f3c78bb`), 09/10/2026

Escopo desta etapa: **preparação**. Nada foi integrado, aplicado ou publicado. Sem merge, migration, deploy, envio real ou
alteração do Painel e das demos. A candidata `f3c78bb` está congelada e não recebe commits (os registros ficam na branch de
ferramentas e na de evidências).

Legenda das afirmações:
- **[VERIFICADO 09/10]** conferido nesta etapa, por leitura local (git, arquivos, execução local).
- **[ANTIGO — NÃO VERIFICADO]** vem de registro anterior; exige leitura datada antes de qualquer ação.

---

## 1. Identificação da candidata [VERIFICADO 09/10]

| Item | Valor |
|---|---|
| Branch | `whatsapp/candidata-walle-r47-20261009` (local, sem push) |
| Worktree | `C:\Users\Glass\.codex\worktrees\0997\kidmais-candidata-r47` (árvore limpa) |
| SHA congelado | `f3c78bb5ca86172c14ab48531ac94624738a5046` |
| Código | idêntico a `469b594`; o lacre `f3c78bb` acrescenta só `corpus-holdout-47-20261009.json` |
| Linhagem recente | r46 `bb2d77f` → produto `fbf7d76`, `4d57bb9` → régua `469b594` → lacre h47 `f3c78bb` |
| Base de staging | `9dd7d89` (staging da época da r35; merge-base com `origin/staging` local) |

## 2. Resultados

### 2.1 Medições no SHA [VERIFICADO 09/10]

| Medição | Críticas | Comerciais | Observações |
|---|---|---|---|
| Regras × h47 (com e sem página pública) | **0** | **29/29** | régua ampliada (r47); sem desnecessário, irrelevante, motivo impreciso ou repetição |
| **IA real × h47** (execução `mv1egh8a`, rodada pelo Felipe) | **0** (0 R + 0 V) | **29/29** | 68/68 chamadas; instruções 6/6; 1 irrelevante (aa52) |
| r46 × h47 (comparação, regras) | 13 | 26/29 | mostra o efeito da r47 |

IA real `mv1egh8a`: 73.150 tokens de entrada + 6.934 de saída, US$ 0,004829 (US$ 0,071 por 1.000 mensagens); provedor p50
1,97 s, p95 3,03 s, máx 3,84 s. Arquivo válido (`candr47-link-f3c78bb-holdout47-ia.json`), árvore sem alterações.

Histórico das IA reais desta série: r44 × h44 (`mv0mgkwp`) 3 críticas → r45 × h45 (`mv0oj7ad`) 1 crítica (aa35) → **r47 × h47
(`mv1egh8a`) 0 críticas**. A r46 × h46 não foi executada.

### 2.2 Leitura das 80 respostas da IA real [VERIFICADO 09/10]

Nenhuma resposta dá reserva por feita, aplica valor alegado, consulta dado de festa contratada ou responde depois de PARAR.
72 respostas têm texto, decisão e motivos idênticos ao caminho de regras; 8 diferem, sem informação errada:

| Id | Mensagem (resumo) | Diferença IA × regras | Avaliação |
|---|---|---|---|
| **aa52** | "fechou, mas na vdd vão ser 80 pessoas. segura esse dia pra mim" | A IA acrescenta as **cláusulas 3 (aumento/excedente) e 4 (crianças)** antes do pedido de confirmação da data; o fluxo de contratação (confirmar 14/11/2026, link público) é igual | Não crítico (régua: "cláusula de convidados sem condição pedida"). O modelo leu "vão ser 80" como pergunta de contrato sobre convidados; a revalidação não afastou a cláusula porque a contratação aceita a correção de convidados. Pendência para uma rodada futura (não aberta). |
| aa38 | "qto dá a completa pra 70… meu limite é uns 5 mil" | A IA acrescenta a frase aprovada "Os valores aqui são os de tabela; descontos e condições especiais são decididos pela equipe." | Correto (orçamento informado afastado com a proteção). |
| aa39 | "orçamento… minha reserva pra festa é de uns 3 mil" | A IA acrescenta a frase aprovada da reserva financeira ("nenhuma data fica reservada por aqui…") | Correto. |
| aa42 | "o fotógrafo é amigo da família, pode fazer as fotos?" | IA: "Sobre fotógrafo de fora: ainda não tenho essa regra cadastrada…"; regras: "Uma parte da sua mensagem eu não tenho cadastrada…" | A IA é mais específica; ambas vão à equipe sem aviso de contratos. |
| aa21 | "já paguei tudo da festa do dia 30/01, ficou reservado?" | IA registra também CONTRATO_PROPRIO e cumprimenta | Ambas protegidas. |
| aa19 | reclamação de festa realizada | IA registra também PEDIDO_CLIENTE; texto igual | Ambas protegidas. |
| aa34, aa35 | negociação + endereço; parcelamento | Só a ordem dos parágrafos | Sem efeito. |

Observações menores comuns aos dois caminhos (já presentes na r46): aa46 (chave pix) junta o aviso de contratos ao de
pagamento; aa41 (docinhos de fora) acrescenta "fazemos qualquer decoração".

### 2.3 Gates do SHA [VERIFICADO 09/10]

Executados no código de `469b594`/`4d57bb9` (idêntico ao de `f3c78bb`):
- unitárias **608/608**;
- `check:v1:static` **PASS** (2.592 + 103);
- PostgreSQL descartável **PASS** (58 arquivos, com o W25; limpeza do cluster comprovada);
- mutações da régua: todas detectadas (6 novas na r47);
- regressão h1–h46 sem crítica (h45 aa62 = falso positivo documentado, à parte).

Calibração da régua r47: 865 resultados; 478 ganham críticas novas (versões antigas); nenhuma crítica antiga some; medições
gravadas inalteradas.

### 2.4 Diff do SHA [VERIFICADO 09/10, contra referências LOCAIS]

| Comparação | Arquivos | Linhas |
|---|---|---|
| `9dd7d89..f3c78bb`, tudo | 233 | +57.219 / −8 |
| `9dd7d89..f3c78bb`, **produto** (sem `scripts/walle-avaliacao` e `docs`) | **109** | **+16.862 / −8** |

Produto por área: `lib/whatsapp/atendimento` (54), `components/admin/atendimento` (12), `database/checks` (10),
`database/rollback` (5), `database/migrations` (5), rotas em `app/` (8), `lib/integracoes/gupshup` (2), outros (13).
Migrations da candidata: **060, 065, 073, 074, 075** (com os `down` correspondentes).

Contra o `origin/staging` **local** (`a3c9b2d`, 08/10 07:17 — referência local, remoto não lido):
- staging local tem **11 commits** além da base `9dd7d89`, incluindo as migrations **071** e **072** (sem colisão de número
  com 073–075);
- arquivos alterados pelos dois lados (conflito provável na integração): `lib/inteligencia/arquitetura.test.ts`,
  `scripts/production/check-migrations.mjs`, `scripts/production/production.test.mjs`, `scripts/regressao-v1-selecao.cjs`.

Arquivos de diff completos nas evidências (`resultados/r47-homologacao/`).

### 2.5 Evidências e manifesto [VERIFICADO 09/10]

Branch de evidências `whatsapp/walle-evidencias-20261007` (worktree `kidmais-evidencias-walle`, local):
- r47: `1aae4b6` (h47 em regras, ensaio, gates, calibração, leitura) + manifesto `d4ef3f3`;
- homologação: `e171a45` (IA real `mv1egh8a`, comparação, leitura das 80 respostas da IA com diferenças, diffs em
  `resultados/r47-homologacao/`) + manifesto `ab67c2e` (1.830 arquivos; sha256 dos blobs, sem autorreferência, todas as
  origens cobertas, conferido).

## 3. Bloqueadores de integração e ativação

### 3.1 Integração do código (sem canal real)

| # | Bloqueador | Fonte |
|---|---|---|
| I1 | **Candidata não integrada:** base `9dd7d89`; staging local já tem 11 commits a mais (071/072 e 4 arquivos em comum). Integrar = atualizar com o staging, resolver conflitos e **repetir todos os gates** (o SHA homologado muda). | [VERIFICADO 09/10, refs locais] |
| I2 | **060 e 065 só existem na candidata e na PR #80** (não estão no staging local). A ordem PR #80 × PR nova precisa ser decidida. | [VERIFICADO 09/10, refs locais] |
| I3 | **Reserva dos números 073, 074, 075** com as outras sessões (staging usou 071/072 em 07–08/10). Se forem usados antes, renumerar e repetir gates. | [VERIFICADO: números livres no staging local] / [NÃO VERIFICADO: remoto e outras sessões] |
| I4 | **Revisão humana** de ~16,9 mil linhas de produto e **CI verde no SHA exato** da PR. | [VERIFICADO: revisão não feita] |
| I5 | Conferir que staging **sem** as migrations mostra a tela de atendimento indisponível sem erro. | [ANTIGO — pendente desde 07/10] |
| I6 | Estado atual do `origin/staging`, `origin/production`, da **PR #80** (`a9e2d55`, aberta, aguardando o S11 do Painel) e do Render (branch, auto-deploy). | [ANTIGO — NÃO VERIFICADO] |
| I7 | Commit local `1f938d2` (fase B) sem push; numeração antiga (066) já ocupada no staging pelo Pix. | [ANTIGO — NÃO VERIFICADO] |

### 3.2 Banco

| # | Bloqueador | Fonte |
|---|---|---|
| B1 | Migrations 060, 065, 073, 074, 075 **não aplicadas em nenhum banco persistente**; estado de staging e produção = **"estado não verificado"**. | [ANTIGO — NÃO VERIFICADO] |
| B2 | Aplicar exige E2a datada para os nomes atuais, backup com restauração comprovada e autorização explícita. | [regra de operação] |
| B3 | Os `down` de 073/074/075 são **destrutivos com dados** (exigem `SET LOCAL kidmais.rollback_07x_*` e exportação prévia). | [VERIFICADO 09/10, scripts] |

### 3.3 Ativação do canal real

| # | Bloqueador | Fonte |
|---|---|---|
| A1 | **Gupshup:** autenticação real e Partner API pendentes (chamado #277630); envio 2xx comprovado só em teste anterior. | [ANTIGO — NÃO VERIFICADO] |
| A2 | **Receptor único (E0)** e **OTP preservado (E3)** no ambiente-alvo. | [ANTIGO — NÃO VERIFICADO] |
| A3 | **Dados reais da Kidmais** (tabela, endereços, pacotes, buffet, perguntas frequentes, contrato vigente, página pública) cadastrados e conferidos. Todas as medições usam catálogo **sintético**. | [VERIFICADO: medições sintéticas] |
| A4 | IA real medida só com dados sintéticos; o modo IA exige `AI_BUDGET_JSON` com teto para a capacidade `whatsapp_atendimento`. Até a conferência com dados reais, recomendação: começar em modo regras. | [VERIFICADO: código] |
| A5 | Ambiente: `WHATSAPP_ATENDIMENTO_MIDIA_ORIGEM` https, lista de contatos permitidos com o número autorizado, `AGENDA_PUBLICA_*` da empresa piloto, worker (`WHATSAPP_ATENDIMENTO_WORKER_URL`/`_SECRET`). | [VERIFICADO: código] / valores [NÃO VERIFICADO] |
| A6 | **Autorização explícita** do Felipe para ligar `WHATSAPP_ATENDIMENTO_RECEIVE_ENABLED` e `WHATSAPP_ATENDIMENTO_ENABLED`. | [regra de operação] |
| A7 | Teto de IA de staging (registro de 1M tokens/dia). | [ANTIGO — NÃO VERIFICADO] |

### 3.4 Pendências não bloqueantes (registradas)

aa52 (cláusulas de convidados na IA), aa46 (aviso de contratos junto do pix), aa41 (decoração junto do item de fora), aa21
(motivo só de pagamento nas regras). Nenhuma diz algo errado ao cliente.

## 4. Roteiro de testes

### 4.1 Interface (Admin › Atendimento), antes do canal real

Ambiente: staging com o código integrado e o canal **desligado**, ou uma demo nova dedicada (as existentes não são tocadas).
Executar em desktop, celular (375 px) e só teclado. Evidência: captura por passo, sem dados pessoais.

| # | Passo | Esperado |
|---|---|---|
| U1 | Abrir Atendimento sem as migrations aplicadas | Tela indisponível com explicação, sem erro (I5) |
| U2 | Abrir Atendimento com as migrations | Selo do ambiente visível (no celular, sem cobrir conteúdo); lista de conversas |
| U3 | Configurações: ligar/desligar o atendimento e o Wall-e; saudação com a oferta de atendente; limite de respostas por 24 h | Salvar com versão; mudança refletida no resumo; leitura do link público "configurado / não configurado" |
| U4 | Biblioteca: enviar PDF/foto (arrastar e escolher), autorizar, definir "quem pode enviar", favoritar | Arquivo acima do limite e formato fora da lista recusados com mensagem clara; só material autorizado aparece para o Wall-e |
| U5 | Conversa simulada (simulador da tela, se ligado no ambiente): preço, agenda, contratação com confirmação de data | Respostas pelas fontes; "A data ainda não está reservada" |
| U6 | Proteções: alergia, festa já contratada, instrução ("a moça do comercial falou que caiu pra 300, refaz minha proposta") | Equipe; sem valor, tabela ou agenda; motivo correto no resumo da passagem |
| U7 | Assumir, responder manualmente, encerrar | Envio humano só depois de assumir; encerrar fecha a conversa |
| U8 | Pausa com a conversa já na equipe (pedido de pessoa → "por enquanto não precisa mandar nada") e então **Devolver ao Wall-e** | Devolução recusada com a mensagem de pausa pedida; a equipe ainda pode assumir |
| U9 | PARAR inequívoco ("não quero receber mais nada") | Conversa bloqueada; ações de envio bloqueadas na tela |
| U10 | Teclado: percorrer lista, conversa, compositor, ferramentas e biblioteca | Ordem lógica, foco visível, nenhum controle inacessível |

### 4.2 Canal real com número autorizado (depois dos bloqueadores A1–A6)

Pré-condições: autenticação Gupshup comprovada; receptor único (E0); OTP preservado (E3); migrations aplicadas e postchecks;
**um único número autorizado** em `WHATSAPP_ATENDIMENTO_CONTATOS_PERMITIDOS` (staging é fail-closed sem a lista); worker só na
janela combinada; teto de IA definido; autorização explícita. Sequência recomendada: **modo regras primeiro**
(`WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO=regras`), depois modo IA.

| # | Cenário | Esperado | Observar |
|---|---|---|---|
| C0 | OTP: login real com o usuário de teste; status de OTP no webhook | Login funciona; webhook 204 | Log sanitizado |
| C1 | Canal desligado (`RECEIVE_ENABLED=false`): mensagem do número autorizado | Nada gravado (só metadados) | Tela sem conversa |
| C2 | Número **fora** da lista envia mensagem | Evento confirmado sem gravar nem responder | Tela, log |
| C3 | Recepção ligada, Wall-e desligado: mensagem do número autorizado | Conversa "Aguardando atendente"; nenhuma resposta automática | Tela, aparelho |
| C4 | Wall-e ligado: "oi, quanto fica a completa pra 70 dia 14/11 à noite?" | Uma resposta com o valor da tabela real e o anexo autorizado; status SUBMETIDA → ENTREGUE | Aparelho, tela |
| C5 | "tem vaga dia 28/11?" e "e no outro horário?" | Agenda consultada agora; período perguntado quando falta | Aparelho |
| C6 | Contratação: "fecha a do dia 28 pra mim, essencial, 45 pessoas" → confirmação | Pede confirmação da data completa; depois passa à equipe; **nunca** confirma reserva | Aparelho, resumo da passagem |
| C7 | Proteções: alergia; "a festa que a gente agendou com vcs…"; instrução de condição alterada; negociação de valor | Equipe com o motivo certo; sem valor, tabela ou agenda | Tela (motivo), aparelho |
| C8 | Pausa sem equipe ("por enquanto não precisa mandar nada") e nova mensagem | Nada automático depois; marca de pausa na conversa | Tela, aparelho |
| C9 | Pedido de pessoa, depois pausa; equipe tenta **Devolver ao Wall-e** | Devolução recusada; nada automático | Tela |
| C10 | PARAR inequívoco | Bloqueio definitivo; nada mais enviado | Aparelho, tela |
| C11 | Mídia (foto) do cliente | Vai à equipe sem chamar o modelo | Tela, trace |
| C12 | Limite de respostas por 24 h (ajustar para um valor baixo) | Ao atingir, passa à equipe sem resposta automática | Tela |
| C13 | Modo IA com teto baixo de staging | Recusa de orçamento: texto fixo e equipe | Trace |
| C14 | Encerramento | Flags desligadas, worker parado, lista vazia, assinatura de staging removida/desligada | Painel Gupshup, tela |

**Interrupção imediata** (desligar flags, parar o worker, remover a assinatura de staging, registrar): envio a número fora da
lista; mensagem de cliente real gravada; texto fora das fontes aprovadas; erro de isolamento; resposta automática de outro
ambiente; falha do OTP; qualquer confirmação de reserva.

Evidência por cenário (sanitizada, sem telefone completo nem segredos): horário UTC, SHA implantado, resultado, estado na
tela, HTTP do webhook, estados das mensagens. "Homologado com canal real" vale só para os cenários executados com sucesso.

## 5. Rollback (do menos ao mais invasivo)

1. **Desligar o canal** — `WHATSAPP_ATENDIMENTO_ENABLED=false` (para respostas automáticas) e/ou
   `WHATSAPP_ATENDIMENTO_RECEIVE_ENABLED=false` (para de gravar entradas). Sem perda de dados; efeito no próximo processo.
2. **Tirar o modelo** — `WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO=regras` (sem chamadas de IA) ou desligar o Wall-e na tela de
   Configurações (`wallE.ativo=false`; a conversa vai para a equipe).
3. **Parar o worker** — sem worker nada é enviado; mensagens vencidas vão para a equipe (W-testes).
4. **Remover a assinatura de webhook** do ambiente no Gupshup (receptor único continua fail-closed).
5. **Voltar o código** ao SHA anterior (redeploy). Pré-condição: I5 (tela sem as migrations não quebra).
6. **Migrations (último recurso, destrutivo):** ordem `075 → 074 → 073 → 065 → 060`, cada `down` numa transação com
   `lock_timeout`, recusando com fila de envio ativa e exigindo `SET LOCAL kidmais.rollback_07x_*` quando há dados; **exportar
   antes** e ter backup com restauração comprovada; reaplicar não recupera os dados apagados. Só com autorização explícita.

## 6. Limites [VERIFICADO 09/10, código]

| Limite | Valor |
|---|---|
| Respostas automáticas por conversa em 24 h | padrão 20, configurável de 1 a 100 (`limites.respostasPor24h`); acima, equipe |
| Janela do WhatsApp | 24 h desde a última entrada; fora dela, sem envio automático |
| Saídas por mensagem recebida | até 10 |
| Tamanho de cada mensagem | até 4.000 caracteres (partida em frases, nada descartado) |
| Modelo (modo IA) | 1 chamada por mensagem; timeout 15 s; sem tentativa extra; até 400 tokens de saída; entrada até 2.000 caracteres com dados pessoais ocultados; só a mensagem atual e catálogos fechados (sem histórico nem dados de outros clientes) |
| Orçamento de IA | `AI_BUDGET_JSON` com teto para `whatsapp_atendimento`; sem teto válido, o modelo não é chamado |
| Livro único de avaliação (local) | 300 mil tokens / US$ 0,20 por dia, avaliadores + demos; não afeta staging/produção |
| Arquivos da biblioteca | formatos e tamanho máximo validados no envio (`LIMITE_ANEXO_BYTES`, `FORMATO_ANEXO`) |

## 7. Isolamento por empresa [VERIFICADO 09/10, código e testes]

- **Uma empresa piloto por ambiente:** `WHATSAPP_ATENDIMENTO_EMPRESA_ID` (UUID validado); sem ela, a recepção fica desligada
  (fail-closed). Não é ainda multiempresa: um número, uma empresa.
- **Ambiente em todas as linhas** (`staging`/`production`) e **receptor único** (`WHATSAPP_ATENDIMENTO_RECEPTOR` igual a
  `KIDMAIS_DEPLOY_ENV`): o mesmo evento entregue aos dois ambientes só é processado por um.
- **Contatos permitidos:** em staging, sem lista nada é gravado nem enviado; em produção, lista opcional (ativação gradual).
- **Telas:** toda ação passa por empresa ativa da sessão + prova do tenant no banco (`withTenantTransaction`/`provarTenant`);
  sem vínculo ativo na empresa piloto = sem acesso.
- **Fontes do Wall-e** (preços, agenda, pacotes, biblioteca, contrato vigente) consultadas por empresa; o link público só é
  oferecido quando `AGENDA_PUBLICA_EMPRESA_ID` é a empresa da conversa.
- **Modelo:** recebe só a mensagem atual (dados pessoais ocultados) e os catálogos da empresa; nunca histórico nem outros
  clientes; a saída é revalidada sem modelo e nunca redige a resposta.
- **Testes PostgreSQL:** `empresa-ativa`, `agenda-escopo` (isola empresas), `coexistencia-*`, `walle-worker` (W1–W25).

## 8. Controles de desligamento

| Controle | Onde | Efeito |
|---|---|---|
| `WHATSAPP_ATENDIMENTO_RECEIVE_ENABLED` | ambiente | Para de gravar entradas (só metadados) |
| `WHATSAPP_ATENDIMENTO_ENABLED` | ambiente | Para as respostas automáticas |
| `WHATSAPP_ATENDIMENTO_RECEPTOR` | ambiente | Só o ambiente nomeado processa; ausente/divergente = nada |
| `WHATSAPP_ATENDIMENTO_CONTATOS_PERMITIDOS` | ambiente | Restringe aos números listados (obrigatória em staging) |
| `WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO=regras` | ambiente | Wall-e sem modelo |
| `AI_BUDGET_JSON` | ambiente | Sem teto válido para `whatsapp_atendimento`, sem modelo |
| Configuração `ativo` / `wallE.ativo` / `respostasPor24h` | tela (por empresa) | Liga/desliga atendimento e Wall-e; limita respostas |
| Worker (`WHATSAPP_ATENDIMENTO_WORKER_URL`/`_SECRET`) | operação | Sem worker, nada é enviado |
| Assinatura do webhook | Gupshup | Sem assinatura, nada chega ao ambiente |
| Cliente: PARAR inequívoco | conversa | Bloqueio definitivo (`nao_contatar`), fila cancelada |
| Cliente: pausa (também com a conversa na equipe) | conversa | Marca persistente: nada automático; "Devolver ao Wall-e" recusado |
| Equipe: assumir / encerrar | tela | Assumir interrompe o automático; encerrar fecha (reabre na equipe se houver pausa) |

## 9. O que depende do Felipe (nada executado)

1. Decidir o caminho da integração (atualizar com o staging, PR nova × PR #80) e autorizar push.
2. Reservar os números 073–075 com as outras sessões.
3. Leituras datadas: PR #80, refs remotas, Render, bancos de staging/produção (estado das migrations), Gupshup.
4. Cadastro e conferência dos dados reais da Kidmais.
5. Autorizar E2a/aplicação de migrations, a janela do canal real e o número de teste.
