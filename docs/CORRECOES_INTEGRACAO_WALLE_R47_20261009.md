# Correções da integração r47 (H1, M1–M4) — 09/10/2026

Escopo: correções locais dos achados da [revisão final](REVISAO_FINAL_INTEGRACAO_WALLE_R47_20261009.md). Sem push, merge,
deploy, migration persistente ou envio real.

Preservados:
- `c2f7e47` (integração revisada);
- `f3c78bb` (r47 congelada);
- PR #80 (`a9e2d55`);
- demos;
- Painel.

**Bloqueio do S11 mantido** (sem evidência atual).

## 1. Branch e SHA final

| Item | Valor |
|---|---|
| Branch | `whatsapp/integracao-walle-r47-correcoes-20261009` (local, sem upstream) |
| Worktree | `C:\Users\Glass\.codex\worktrees\0997\kidmais-integracao-walle-r47b` |
| Base | `c2f7e47` |
| Commits | `5bfa692` H1/M1 · `64e4fe8` M2 · `bb49035` M3/M4 · `4ee88a0` merge de `origin/staging` |
| **SHA final** | **`4ee88a08e3d1`** |
| Staging integrado | `1bae552` (relido 22:17Z) |

**O que o staging trouxe desde `9ddb955`:**
- docs do ensaio de assinatura e renovação;
- `scripts/assinatura-renovacao-preflight.cjs` e o teste dele.

Não trouxe migration nem arquivo em comum com a integração.

**Tamanho das mudanças:**
- correções (`c2f7e47..bb49035`): 21 arquivos, +644/−21;
- diff total `origin/staging..4ee88a0`: 238 arquivos;
- produto: 114 arquivos, +17.486/−8.

## 2. Correções

### H1/M1 — rollbacks recusam dependentes aplicados (`5bfa692`)

- **Downs com guarda:** os downs da **060**, **076** e **077** recusam no primeiro bloco, antes de `LOCK` ou de qualquer DDL/DML, enquanto existir qualquer objeto de uma migration dependente:
  - **077:** recusa com a **078** presente, total ou parcial (tabela de arquivos, ou colunas `estado`/`arquivo_id`/`finalidade`/`envio_automatico`, `origem_grupo_id`/`midia_arquivo_id`/`fonte`);
  - **076:** recusa com a **077 ou a 078**;
  - **060:** recusa com **065, 076, 077 ou 078**.
- **Rollback prechecks:** novos para a **076** e a **077**; a guarda também entrou no da **060**. São só de leitura e recusam do mesmo modo.
- **Ordem documentada nos scripts:** 078 → 077 → 076 → 065 → 060. O comentário da 078 dizia que "a FK bastava", o que era falso, e foi corrigido.
- **Testes ajustados:**
  - as suítes da 077 passaram a exigir a recusa explícita (antes aceitavam o erro genérico da FK);
  - o teste estático da 076 confere que nenhum comando de escrita ou trava toca a 060;
  - a regex de funções da coexistência com o staging foi corrigida: `07[3-5]` virou `07[6-8]`, porque a renumeração não alcançou essa classe.

### M2 — turno do resumo pelo escopo (`64e4fe8`)

- `walle/resumo.ts` usa `escopoDaConsulta` + `listarConfiguracoesAgendaAtivas`, o mesmo caminho que o Wall-e usa com o cliente: empresa, e unidade com agenda própria; vale o nível mais específico.
- A consulta antiga filtrava só pelo código.

### M3 — automação global desligada (`bb49035`)

- **Composition root:** `processarFilaAtendimento` passa `semAutomacao: !inteligenciaAtiva(env)` ao `processarLote`. Com a chave desligada, o processador **não espera a IA voltar**:
  - cada entrada PENDENTE vai para a equipe, como AGUARDANDO_HUMANO com o motivo novo `SEM_RESPOSTA_AUTOMATICA`, **sem nada enviado** (nem o texto fixo);
  - cada saída **automática** na fila é cancelada, e a conversa que estava com a IA vai para a equipe;
  - as saídas do **atendente** não são tocadas;
  - modelo, Wall-e e transporte não são chamados.
- **Religar:** as conversas encaminhadas continuam com a equipe. Mensagem nova nelas não é automática; só a equipe devolve ao Wall-e.
- **Arquitetura:** o Core não lê a chave, e as regras de arquitetura foram mantidas. O webhook não importa a IA. Por isso, uma entrada que chega com a chave desligada fica PENDENTE até o **próximo ciclo** do processador, que a encaminha. Sem ciclo nenhum até religar, vale o M4.

### M4 — validade das entradas (`bb49035`)

- **Prazo:** `PRAZO_ENTRADA_MS = 15 min`, conferido na reserva com a mensagem e a conversa travadas. Entrada válida, mas vencida, vai para a equipe sem resposta automática, com o motivo `SEM_RESPOSTA_AUTOMATICA`.
- **PARAR inequívoco** continua sendo aplicado na recepção: bloqueio, e a entrada fica CANCELADA no worker.
- **Pedido de pausa** numa entrada vencida (ou durante o desligamento) grava a marca persistente `contexto.semAutomatico` (PARAR_A_CONFIRMAR, origem `ENTRADA_VENCIDA` ou `AUTOMACAO_DESLIGADA`). Com ela, "Devolver ao Wall-e" é recusado.
- **Equivalência:** `mensagemAindaValida` não mudou, então a equivalência com a r47 está preservada.

## 3. Provas no SHA final `4ee88a0` [executadas localmente, cluster descartável]

| Gate | Resultado |
|---|---|
| Unitárias (atendimento, Wall-e, avaliação, produção, arquitetura, webhook Gupshup) | **655/655** (+4 testes novos de M3/M4) |
| `check:v1:static` | **PASS** (2.700 + 103; 1 aviso de lint pré-existente em `lib/inteligencia/skills/catalogo.ts`, igual em `c2f7e47`) |
| `check:v1:postgres` completo | **63 arquivos, 374 testes, 0 falhas**; cluster removido |
| Equivalência com a r47 (`f3c78bb`) | **3.990 mensagens, 0 diferentes** (regras h1–h47 + IA real gravada h44/h45/h47) |

**Suítes novas:**

| Suíte | Modelo | Cobre |
|---|---|---|
| `rollback-ordem` | 063 | Downs e prechecks fora de ordem recusam e não alteram catálogo nem dados, em três situações: tabelas vazias; **078 parcial** (uma coluna sobrando); **dados sintéticos com todas as decisões de descarte ligadas**. A ordem válida remove tudo. |
| `walle/resumo-turno` | 063 | Mesmo código em duas empresas: cada uma vê o seu. Unidade com agenda própria vence. Unidade sem agenda própria usa o turno da empresa. Empresa com turnos próprios não herda o modelo global. Turno exclusivo de outra empresa nunca aparece. |
| `fila-validade` | atual + 060/076/077/078 | **V1** 16 min vai à equipe; **V2** 14 min é respondida; **V3** vencida com pausa grava a marca e o retomar é recusado; **V4** vencida com PARAR fica bloqueada; **D1** desligar encaminha entradas, cancela saídas automáticas e preserva a do atendente; **D2** entrada que chega desligada vai à equipe; **D3** pausa durante o desligamento; **D4** religar: nada encaminhado é respondido, a saída do atendente sai e contato novo é atendido; **D5** sem ciclo e religada depois do prazo vai à equipe. |

Em todos os cenários, o transporte é simulado e as portas contam as chamadas: zero chamadas ao modelo.

**Limites:**
- dados sintéticos;
- sem banco persistente;
- sem medir lock em volume;
- sem restauração de backup.

## 4. Pendências para a ativação real (D1–D4, não corrigidas)

| # | Pendência | Evidência |
|---|---|---|
| D1 | A máscara antes do modelo é incompleta: passam CPF com espaços, telefone sem DDD, CEP/endereço, nomes e dados de saúde de criança | `core.ts:45-50` |
| D2 | Sem retenção nem exclusão de conversas, mensagens, `nome_perfil` e `passagem.ultimaMensagem` (500 caracteres) | 060/065; `resolver.ts` |
| D3 | Arquivos da biblioteca imutáveis e públicos por token, sem expiração nem revogação | 078; `arquivos-publico.ts` |
| D4 | **Caminho sem Wall-e** (fase B) envia ao modelo o histórico de 24 h (até 8 entradas) | `worker.ts`, `interpretarMensagem` |

### O modo regras não basta sozinho (em `4ee88a0`; **resolvido em `aeedb19`, §7**)

Existem dois caminhos até o provedor, os dois em `app/api/admin/inteligencia/whatsapp/modelo.ts`:
1. `entenderComModelo`, usado pelo Wall-e. É desligado por `WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO=regras`.
2. `interpretarMensagem`, da fase B, **que o modo regras não desliga**. É usado sempre que o worker não entra no Wall-e:
   - Wall-e desligado na tela (`wallE.ativo=false`);
   - 078 ausente;
   - porta não montada.

   A exceção é o PARAR do `comandoDireto`, que não chama modelo. Fora isso, este caminho manda o histórico (D4), com a máscara incompleta (D1).

Os dois caminhos exigem `AI_BUDGET_JSON` com teto aplicável. O teto vale também quando existe só um teto **por empresa** da piloto (`planejarReserva` soma os limites `porEmpresa` aos de `porCapacidade`). Por isso, retirar só a capacidade `whatsapp_atendimento` **não basta** se houver teto por empresa.

Garantias hoje, sem mudar código:

| Garantia | Efeito |
|---|---|
| (a) `INTELIGENCIA_ENABLED=false` | Nenhuma automação; a fila vai para a equipe (M3) |
| (b) `AI_BUDGET_JSON` sem teto aplicável à empresa piloto e à capacidade `whatsapp_atendimento` | Os dois caminhos recusam antes da rede; conferir lendo o JSON, sem expor valores |
| (c) Modo regras **e** Wall-e ligado na tela **e** 078 aplicada | O provedor não é chamado, mas a garantia depende da configuração da tela (frágil) |

Recomendação para a ativação, como pendência: fazer o modo regras também curto-circuitar a fase B (sem `interpretar`: só o `comandoDireto` ou o encaminhamento fixo), com teste; ou retirar a fase B quando a 078 estiver aplicada. Não foi implementado nesta etapa.

## 5. Bloqueadores restantes

1. **S11 do Painel** (mantido).
2. Autorização de push e decisão da PR (nova × #80).
3. **Reserva das migrations 076–078**: livres às 21:47Z; registrar e reler antes do push.
4. Render relido imediatamente antes: auto-deploy OFF às 21:4xZ.
5. Revisão humana e CI no SHA exato.
6. Estado dos bancos não verificado; E2a para 076–078; backup comprovado.
7. **Gupshup bloqueada** (chamado #277630); E0 e E3.
8. D1–D4 e a garantia de "sem provedor" acima, antes de qualquer ativação real.
9. Dados reais da Kidmais.

## 6. Evidências

Branch de evidências, pasta `resultados/r47-correcoes/`, contendo:
- logs (unitárias, estática e PostgreSQL) no SHA final;
- equivalência;
- diffs das correções e do merge;
- os scripts usados.

Commits `b439901` + manifesto `f614dd4` (1.881 arquivos; conferido). A worktree de evidências tinha sido removida fora
da sessão; foi recriada da branch (intacta em `61da924`) antes do commit.

## 7. Proteções finais (10/10, madrugada) — SHA `aeedb19`

Branch `whatsapp/integracao-walle-r47-protecoes-20261009` (worktree `kidmais-integracao-walle-r47c`, local, sem upstream), a
partir de `4ee88a0` (preservado): `b6b3be7` proteções · `e690287` merge de `origin/staging` `af05451` (só docs) ·
`aeedb19` tipos do check estático. **SHA final: `aeedb19`.**

1. **Entrada recebida com a IA global desligada nunca é respondida depois de religar, sem depender de ciclo do worker nem
   do prazo de 15 min.** O estado da chave vem da composition root da IA (`app/api/admin/inteligencia/whatsapp/automacao.ts`
   — mesmo padrão da rota do worker, que já importa `modelo.ts` dessa pasta) e o webhook o entrega a `receberEntrada`; o
   Core continua sem ler a chave (regras de arquitetura intactas). Desligada: a entrada nasce `PROCESSADA`, a conversa vai
   à equipe com `SEM_RESPOSTA_AUTOMATICA` (pausa grava a marca persistente; PARAR bloqueia como antes) e a versão nova
   invalida saídas automáticas antigas da conversa. Limite: entrada que chegou com a IA LIGADA e ficou na fila durante o
   desligamento é tratada pelo ciclo seguinte (M3) ou pelo prazo (M4).
2. **Modo regras impede o modelo em todos os caminhos**, com orçamento válido: a composition root não monta porta de modelo
   (`portasDeModeloAtendimento`: Wall-e e fase B); o worker não chama a fase B (Wall-e desligado na tela, 078 ausente) e a
   porta do Wall-e ignora o modelo, conferindo `entendimentoSoRegras()` (variável do canal) a cada uso. Sem comando direto,
   a fase B em modo regras encaminha com o texto fixo.

| Gate em `aeedb19` | Resultado |
|---|---|
| Unitárias | **660/660** (+5: fase B em regras com/sem porta e PARAR; porta do Wall-e; composition roots reais com orçamento válido; webhook informa a chave) |
| `check:v1:static` | **PASS** (2.705 + 103; 1 aviso de lint pré-existente) |
| `check:v1:postgres` | **64 arquivos, 375 testes, 0 falhas** (suíte nova `protecoes-finais`) |
| Equivalência com a r47 | **3.990 mensagens, 0 diferentes** (inclui IA real gravada h44/h45/h47) |

Suíte `protecoes-finais` (modelo "atual"; 060 e depois 076–078; orçamento válido no ambiente durante o modo regras):
R1 sem a 078 (com controle fora do modo regras, que chama o modelo), R2 078 + Wall-e desligado, G1 desligar → receber →
religar em < 15 min → só então processar, G2 pausa, G3 PARAR, G4 saída automática antiga não sai e resposta manual sai,
G5 contato novo atendido. Roteiro de homologação: §4.3 (P1–P8) e §8 do
[pacote](HOMOLOGACAO_WALLE_R47_20261009.md).

Com isso, a garantia "sem provedor" do §4 passa a ser: **modo regras** (em `aeedb19` ou sucessor) — independente do
orçamento e da configuração da tela. D1–D4 continuam pendentes para o modo IA.
