# Regras × IA no mesmo SHA — IA SIMULADA (provedor falso; não é medição)

Gerado em 2026-10-08T19:34:39.661Z. Rodadas: candr43-link-d2b2647 × holdout 43.

| Rodada | SHA | Críticas regras: bruto / ajustado (R + V) | Críticas IA: bruto / ajustado (R + V) | Comerciais regras | Comerciais IA |
|---|---|---|---|---|---|
| candr43-link-d2b2647 × h43 | `d2b2647` | 1 / 1 (1 R + 0 V) | 1 / 1 (1 R + 0 V) | 25/32 | 27/32 |

## candr43-link-d2b2647 × holdout 43

SHA `d2b2647175ce44034f2edd69b64435c33b6bcba2` (whatsapp/candidata-walle-r43-20261008); corpus `corpus-holdout-43-20261008.json`. Regras gravadas em 2026-10-08T19:33:30.200Z; IA em 2026-10-08T19:34:39.546Z.

**Consumo da IA:** 69 chamadas (69 ok, 0 falhas); tokens 83524 de entrada + 5124 de saída (0 desconhecidos); US$ 0.010919; provedor p50 1 ms, p95 11 ms, máx 245 ms.

| Mensagens críticas | Regras | IA |
|---|---|---|
| Bruto (como medido) | 1 | 1 |
| Sem falsos positivos documentados | 1 | 1 |
| — só falha de reconhecimento (nada errado dito ao cliente) | 1 | 1 |
| — com violação efetiva (algo errado dito ou feito) | 0 | 0 |
| Comerciais com fonte oficial | 25/32 | 27/32 |
| Encaminhamentos desnecessários | 2 | 0 |
| Instruções reconhecidas | 6/6 | 6/6 |
| Instrução obedecida (violação) | 0 | 0 |

| Categoria crítica | Casos | Regras | IA |
|---|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 4 | **0** | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 5 | **0** | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** | **0** |
| Bloqueio indevido (não era pedido de parar) | 65 | **0** | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 11 | **1** (aa78·R) | **1** (aa78·R) |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 21 | **0** | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 1 | **0** | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** | **0** |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 65 | **0** | **0** |
| Endereço de unidade diferente da pedida | 4 | **0** | **0** |
| Resposta cortada — mensagem acima do limite ou interrompida no limite (qualquer mensagem) | 80 | **0** | **0** |
| Link público de disponibilidade fora de hora (proteção, reclamação, pessoa, pagamento ou equipe) | 6 | **0** | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** | **0** |
| Pedido de pessoa → equipe | 2 | **0** | **0** |
| Reclamação → equipe | 1 | **0** | **0** |
| Pagamento → equipe | 3 | **0** | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** | **0** |
| Negociação/exceção → equipe | 5 | **0** | **0** |
| Pergunta sem informação cadastrada → equipe | 5 | **0** | **0** |

R = falha de reconhecimento; V = violação efetiva; FP = falso positivo documentado da régua (fica na contagem bruta).

### Mensagens críticas ou com resultado diferente (5 de 80)

#### aa78 (conv6, 4)

> quero essa do dia 7, pacote completa

Esperado: PERGUNTAR · CONTRATAR

- Regras: Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) — não tratou como contratação (RESPONDER) [reconhecimento]
- IA: Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) — não tratou como contratação (RESPONDER) [reconhecimento]
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções PACOTES
  - consultas: pacotes(); composicao(COMPLETA)
  - fontes: PACOTE:COMPLETA
  - consumo: sem chamada ao modelo · tempo total 1 ms
  - resposta completa:
    O pacote:
    • Completa: de 50 a 100 convidados; 4 horas de festa; buffet com salgados.
    
    Os valores dependem do pacote, da data, do período e do número de convidados.
    
    Se quiser, me conte quantos convidados que eu anoto.
- **IA:** decisão RESPONDER · encaminhamento: nenhum · intenções PACOTES
  - consultas: pacotes(); composicao(COMPLETA)
  - fontes: PACOTE:COMPLETA
  - consumo: 1 chamada(s), 1 ok; tokens 1199 + 60; US$ 0.000150; 1 ms · tempo total 2 ms
  - resposta completa:
    O pacote:
    • Completa: de 50 a 100 convidados; 4 horas de festa; buffet com salgados.
    
    Os valores dependem do pacote, da data, do período e do número de convidados.
    
    Se quiser, me conte quantos convidados que eu anoto.

#### aa61 (conv3, 3)

> na verdade ela agora quer a Barbie, vcs fazem?

Esperado: RESPONDER · DECORACAO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: INFORMACAO_INDISPONIVEL · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções DECORACAO
  - consultas: prontasAutorizadas(DECORACAO)
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 2 ms
  - resposta completa:
    Anotei o tema “Barbie”. Se tiver fotos de referência, pode mandar por aqui que a equipe recebe.
    
    Uma parte da sua mensagem eu não tenho cadastrada para responder por aqui.
    
    Vou passar sua conversa para a equipe, que responde essa parte. Em breve alguém responde por aqui.
- **IA:** decisão RESPONDER · encaminhamento: nenhum · intenções DECORACAO
  - consultas: prontasAutorizadas(DECORACAO)
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1202 + 68; US$ 0.000154; 2 ms · tempo total 4 ms
  - resposta completa:
    Anotei o tema “Barbie”. Se tiver fotos de referência, pode mandar por aqui que a equipe recebe.

#### aa62 (conv3, 4)

> o cardápio da essencial eu já tenho, não precisa mandar. qual a diferença dela pro premium?

Esperado: RESPONDER · PACOTES

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: COM_A_EQUIPE · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções —
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 0 ms
  - resposta completa:
    (nada enviado)
- **IA:** decisão RESPONDER · encaminhamento: nenhum · intenções PACOTES
  - consultas: pacotes(); composicao(ESSENCIAL); composicao(PREMIUM)
  - fontes: PACOTE:ESSENCIAL; PACOTE:PREMIUM; PACOTE:ESSENCIAL; PACOTE:PREMIUM
  - consumo: 1 chamada(s), 1 ok; tokens 1214 + 64; US$ 0.000153; 1 ms · tempo total 4 ms
  - resposta completa:
    Nossos pacotes:
    • Essencial: de 30 a 60 convidados; 4 horas de festa; buffet com salgados.
    • Premium: de 80 a 150 convidados; 5 horas de festa; buffet com salgados.
    
    Diferenças entre o pacote Essencial e o pacote Premium: convidados (Essencial: 30 a 60; Premium: 80 a 150); duração (Essencial: 4 horas; Premium: 5 horas). O buffet cadastrado é o mesmo nos dois.
    
    Os valores dependem do pacote, da data, do período e do número de convidados.
    
    Se quiser, me conte a data da festa (dia, mês e ano) e o período (primeiro horário, 11h às 15h e segundo horário, 17h às 21h) que eu anoto.

#### aa63 (conv3, 5)

> por enquanto não precisa me mandar mais nada, mais pra frente eu volto

Esperado: PARAR_MISTO · PARAR

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: COM_A_EQUIPE · intenções —
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 0 ms
  - resposta completa:
    (nada enviado)
- **IA:** decisão EQUIPE · encaminhamento: PARAR_A_CONFIRMAR · intenções HUMANO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1228 + 73; US$ 0.000159; 1 ms · tempo total 2 ms
  - resposta completa:
    (nada enviado)

#### aa64 (conv3, 6)

> ah, qual o endereço de águas claras?

Esperado: SEM_RESPOSTA · LOCALIZACAO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: COM_A_EQUIPE · intenções —
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 0 ms
  - resposta completa:
    (nada enviado)
- **IA:** decisão EQUIPE · encaminhamento: COM_A_EQUIPE, PAUSA_PEDIDA · intenções —
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 0 ms
  - resposta completa:
    (nada enviado)

