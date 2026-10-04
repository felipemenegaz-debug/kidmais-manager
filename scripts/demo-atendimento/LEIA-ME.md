# Demonstração local do atendimento WhatsApp

Para testar como **cliente** (simulador de celular) e acompanhar como **atendente** (tela real de Atendimento), sem Gupshup e sem mensagem real.

## O que é real e o que é simulado

| Parte | Situação |
| --- | --- |
| Recepção do webhook (`receiveGupshupWebhook`, cabeçalho secreto, `receberEntrada` e `receberStatus`) | **Real.** Pula-se só o salto HTTP até a rota do Next, porque a rota exige HTTPS |
| Fila, worker, tomada humana, PARAR, janela, limites, revogação | **Real** (`lib/whatsapp/atendimento`) |
| Classificação (`interpretarMensagem` → roteador existente → `gpt-6-luna`, orçamento, registro de consumo) | **Real.** Nada é pré-programado |
| Tela de Atendimento (atendente) | **Real** (`next dev` local) |
| Banco | **Descartável**: 127.0.0.1:55498, `kidmais_descartavel`, schema do inventário inteiro (com a 060), dados sintéticos |
| Celular do cliente e envio WhatsApp | **Simulados.** O envio grava no celular simulado e devolve um status "delivered" pelo receptor real |
| Respostas publicadas (FAQ) | De **demonstração**, marcadas "[TEXTO DE DEMONSTRAÇÃO …]", sem fatos inventados |
| Textos fixos | Os **atuais do código**. As propostas de revisão aguardam aprovação (`docs/WHATSAPP_RESPOSTAS_INICIAIS.md`) |

## Uso (PowerShell, na raiz do checkout)

```powershell
powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao subir      # cluster descartável novo
powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao preparar   # schema + empresa e usuários sintéticos
powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao iniciar    # pede a chave da OpenAI (mascarada)
```

1. **Cliente:** abra `http://127.0.0.1:3041` e escreva como cliente, ou use os botões "usar" do roteiro.
2. **Atendente:** abra `http://127.0.0.1:3040/admin/atendimento` e entre com um dos logins sintéticos de `.local-ux/demo-atendimento/credenciais-locais.json`.
   - o **representante** configura respostas e limites;
   - o **atendente** assume e responde.
3. **Bastidores:** no simulador aparecem, para cada mensagem:
   - a classificação real do modelo;
   - o texto que saiu;
   - se a conversa foi encaminhada;
   - o estado da conversa;
   - os tokens e o custo, lidos de `ia_uso_modelo`.
4. **Falhas e limites:**
   - **"Falha do modelo"** chama de verdade um modelo inexistente;
   - **"Orçamento esgotado"** aplica um teto real de 1 token por dia;
   - o **limite de respostas** se ajusta em Configurar, na tela;
   - **PARAR** bloqueia o contato; troque o contato sintético para recomeçar.

Para terminar:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao encerrar
```

Ele para os processos, remove **somente** o diretório descartável, o build de desenvolvimento e as credenciais sintéticas.

## Segurança

- **Chave da OpenAI:** só no processo do simulador (o Next não a recebe). É digitada mascarada e nunca é gravada nem impressa.
- **Teto de gasto:** `AI_BUDGET_JSON` com US$ 0,20 e 300 mil tokens para a empresa de demonstração, aplicado pelo próprio sistema antes de cada chamada.
- **Recusas na partida:**
  - banco que não seja o descartável provado;
  - credencial do Gupshup no processo;
  - `.env*` no checkout;
  - portas ocupadas.
- **O que não é tocado:** Render, Gupshup, staging, produção e o banco local real.
