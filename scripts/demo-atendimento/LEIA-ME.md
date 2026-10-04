# Demonstração local do atendimento WhatsApp

Para testar como **cliente** (simulador de celular) e acompanhar como **atendente** (tela real de Atendimento), sem Gupshup e sem mensagem real.

## O que é real e o que é simulado

| Parte | Situação |
| --- | --- |
| Recepção do webhook (`receiveGupshupWebhook`, cabeçalho secreto, `receberEntrada` e `receberStatus`) | **Real.** Pula-se só o salto HTTP até a rota do Next, porque a rota exige HTTPS |
| Fila, worker, tomada humana, PARAR, janela, limites, revogação | **Real** (`lib/whatsapp/atendimento`) |
| Classificação (`interpretarMensagem` → roteador existente → `gpt-6-luna`, orçamento, registro de consumo) | **Real.** Nada é pré-programado |
| Tela de Atendimento (atendente) | **Real** (`next dev` local, build exclusivo `.next-demo-atendimento`) |
| Banco | **Descartável**: 127.0.0.1:55498, `kidmais_descartavel`, schema do inventário inteiro (com a 060), dados sintéticos |
| Celular do cliente e envio WhatsApp | **Simulados.** O envio grava no celular simulado e devolve um status "delivered" pelo receptor real |
| Respostas publicadas (FAQ) | De **demonstração**, marcadas "[TEXTO DE DEMONSTRAÇÃO …]", sem fatos inventados |
| Textos fixos | Os **atuais do código**. As propostas de revisão aguardam aprovação (`docs/WHATSAPP_RESPOSTAS_INICIAIS.md`) |

## Uso (PowerShell, na raiz do checkout)

```powershell
powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao verificar  # offline: ambiente, portas, build; não inicia nada
powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao subir -Cluster C:\Users\Glass\AppData\Local\Temp\kidmais-demo-atendimento-AAAAMMDD-xxxxxx   # cluster novo, caminho exclusivo
powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao preparar   # schema + empresa e usuários sintéticos
powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao iniciar    # pede a chave da OpenAI (mascarada)
```

Variantes de `iniciar` e de parada:

- `-Acao iniciar -SemSimulador`: sobe só a tela, sem pedir chave.
- `-Acao simulador`: acrescenta o simulador (pede a chave) à execução em curso, se o Next registrado estiver vivo com a identidade conferida.
- `-Acao parar`: para só os processos e mantém o cluster e os dados.

1. **Cliente:** abra `http://127.0.0.1:3041` e escreva como cliente, ou use os botões "usar" do roteiro.
2. **Atendente:** abra `http://localhost:3040/admin/atendimento` (**localhost**, não 127.0.0.1) e entre com um dos logins sintéticos de `.local-ux/demo-atendimento/credenciais-locais.json`.
   - O `next dev` monta `request.nextUrl` com `localhost` mesmo ligado em 127.0.0.1 (conferido no Next 16.3.4). Por isso a origem administrativa configurada é `http://localhost:3040`.
   - A proteção de origem do app não muda; o servidor continua ouvindo só em 127.0.0.1.
   - o **representante** configura respostas e limites;
   - o **atendente** assume e responde.
3. **Bastidores:** no simulador aparecem, para cada mensagem:
   - a classificação real do modelo;
   - o texto que saiu;
   - se a conversa foi encaminhada;
   - o estado da conversa;
   - os tokens e o custo, lidos de `ia_uso_modelo`;
   - a configuração de IA fixada (endpoint, tier, modelo), sem a chave.
4. **Falhas e limites:**
   - **"Falha do modelo"** chama de verdade um modelo inexistente;
   - **"Orçamento esgotado"** aplica um teto real de 1 token por dia;
   - o **limite de respostas** se ajusta em Configurar, na tela;
   - **PARAR** bloqueia o contato; troque o contato sintético para recomeçar.

Para terminar:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao encerrar
```

Ele encerra só os processos registrados desta execução, depois de conferir a identidade de cada um. Em seguida remove **somente**:

- o build `.next-demo-atendimento`, e só se esta execução o criou;
- a base do cluster registrado, depois de conferir a identidade dele (veja abaixo);
- as credenciais sintéticas.

Também devolve `next-env.d.ts` e `tsconfig.json` ao conteúdo de antes da execução, porque o `next dev` os reescreve para o build ativo.

Um processo só conta como encerrado se:

- o `taskkill` sair com código 0;
- a árvore inteira (o processo e seus descendentes, cada um identificado por PID e horário de criação) for confirmada terminada no prazo.

Se algum processo não conferir ou não terminar, build, arquivos gerados, registro, cluster e credenciais ficam **preservados** para inspeção, e o `encerrar` para com erro.

## Cluster exclusivo por execução

- **`subir` exige `-Cluster`** com uma base nova, que:
  - fica diretamente em `C:\Users\Glass\AppData\Local\Temp`;
  - tem o nome `kidmais-demo-atendimento-AAAAMMDD-xxxxxx` (6 hexadecimais);
  - ainda não existe. A demonstração nunca reutiliza diretório.
- **Identidade:** a base recebe um marcador (`cluster-demo.json`) e um id aleatório, registrados também em `.local-ux\demo-atendimento\cluster.json`. O `postgresql.conf` expõe o id como `kidmais.demo_id`.
- **Conferência nas outras ações:** `preparar`, `iniciar`, o simulador e `encerrar` exigem que o servidor na porta 55498 devolva o **mesmo** `data_directory` e o **mesmo** `kidmais.demo_id`.
- **Porta:** é conferida livre antes do `initdb` e de novo antes do `pg_ctl start`.
- **Encerrar:** para o servidor pelo próprio diretório registrado e remove **só** a base registrada. Antes, confere:
  - porta livre;
  - nenhum `postmaster.pid`;
  - o id presente no `postgresql.conf`.
- **Diretório preservado:** `C:\Users\Glass\AppData\Local\Temp\kidmais-pg-demo-atendimento` foi encontrado em 04/10/2026, criado fora desta demonstração. É recusado como base, como registro e como alvo de remoção.
- **Registro:** cada ação grava sua transcrição em `.local-ux\demo-atendimento\logs\<ação>-<data>.log`. Os logs do `initdb` e do `postgres` levam o nome da base.

## Segurança

- **Ambiente isolado:** os processos filhos **não herdam** o ambiente de quem chama. Cada um recebe:
  - as variáveis essenciais do Windows (lista fixa);
  - as variáveis explícitas da demonstração (`-Acao verificar` mostra todas, com segredos mascarados).

  Assim, `AI_*`, `OPENAI_*`, `DEEPSEEK_*`, `GUPSHUP_*`, `DATABASE_*`, `PG*`, `NODE_OPTIONS` e afins da sessão não entram.
- **IA fixada:**
  - endpoint oficial `https://api.openai.com/v1`;
  - FAQ no tier ECONOMY via OPENAI, modelo `gpt-6-luna`, esforço `none`;
  - sem fallback, sem nova tentativa, timeout de 15 s.

  O simulador confere de novo, valor a valor, e recusa qualquer outra variável de IA. Também confere a política efetiva montada pelo roteador real (`politicaDoAmbiente`), antes de qualquer conexão.
- **Chave da OpenAI:** só no processo do simulador (o Next não a recebe). É digitada mascarada e nunca é gravada nem impressa.
- **Teto de gasto:** `AI_BUDGET_JSON` com US$ 0,20 e 300 mil tokens para a empresa de demonstração, aplicado pelo próprio sistema antes de cada chamada.
- **Processos com identidade:**
  - cada processo é registrado com PID, horário de criação, executável e marcador da execução;
  - o encerramento exige os quatro, nunca só o PID;
  - um processo que não confere não é encerrado;
  - "encerrado" exige `taskkill` com código 0 e o término confirmado de toda a árvore;
  - qualquer falha preserva build, arquivos gerados e registro.
- **Falha na inicialização** (inclusive Ctrl+C durante a espera):
  - encerra, com a mesma conferência, o que esta execução iniciou;
  - remove o build que ela criou;
  - devolve os arquivos gerados.
- **Build preexistente:** se `.next-demo-atendimento` já existe, `iniciar` para sem tocar em nada. A demonstração nunca apaga um build que não criou.
- **Recusas na partida:**
  - banco que não seja o descartável provado;
  - credencial do Gupshup no processo;
  - `.env*` no checkout;
  - portas ocupadas;
  - configuração de IA diferente da fixada, variável de IA extra ou `NODE_OPTIONS`;
  - contato que não seja sintético (`55619000000NN`).
- **O que não é tocado:** Render, Gupshup, staging, produção e o banco local real.

## Verificações offline (sem banco, sem modelo, sem rede)

```powershell
powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\verificacao-offline.ps1
```

Roda todas as etapas e salva o resultado em `.local-ux\demo-atendimento\verificacoes\offline-<data>-<commit>.log`, com HEAD e SHA-256 dos arquivos verificados:

- sintaxe dos scripts PowerShell;
- `demo.ps1 -Acao verificar`;
- recusas reais do `demo.ps1` sem banco, conferindo que nada foi criado e que o diretório preservado não mudou;
- `teste-offline.ps1`, com processos Node inofensivos e build e clusters falsos numa pasta temporária:
  - ambiente dos filhos;
  - identidade e término confirmado da árvore;
  - `taskkill` com falha ou com código 0 sem encerrar;
  - limpeza preservada ou concluída;
  - execução sem herança de handles (como o `pg_ctl start`), com o controle do padrão antigo, que ficava preso;
  - caminho exclusivo, registro e marcador do cluster, e remoção só do cluster parado e coerente;
- `teste-guardas.mjs`: guardas do simulador;
- ESLint e TypeScript;
- checkout inalterado.

O teste de guardas usa uma chave fictícia e um `DATABASE_URL` numa porta sem servidor. Se uma guarda falhar em recusar, o pior caso é "conexão recusada".
