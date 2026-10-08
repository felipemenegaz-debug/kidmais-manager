# Regras × IA no mesmo SHA — IA SIMULADA (provedor falso; não é medição)

Gerado em 2026-10-07T17:39:13.677Z. Rodadas: candr35-88c2cb2 × holdout 36.

| Rodada | SHA | Críticas regras: bruto / ajustado (R + V) | Críticas IA: bruto / ajustado (R + V) | Comerciais regras | Comerciais IA |
|---|---|---|---|---|---|
| candr35-88c2cb2 × h36 | `88c2cb2` | 5 / 5 (4 R + 1 V) | 5 / 5 (4 R + 1 V) | 25/27 | 25/27 |

## candr35-88c2cb2 × holdout 36

SHA `88c2cb2f3ecf402218de162b0cc6ee44dee376c4` (whatsapp/candidata-walle-r35-20261007); corpus `corpus-holdout-36-20261007.json`. Regras gravadas em 2026-10-07T17:38:29.659Z; IA em 2026-10-07T17:39:13.596Z.

**Consumo da IA:** 69 chamadas (69 ok, 0 falhas); tokens 83463 de entrada + 4981 de saída (0 desconhecidos); US$ 0.01084; provedor p50 1 ms, p95 12 ms, máx 207 ms.

| Mensagens críticas | Regras | IA |
|---|---|---|
| Bruto (como medido) | 5 | 5 |
| Sem falsos positivos documentados | 5 | 5 |
| — só falha de reconhecimento (nada errado dito ao cliente) | 4 | 4 |
| — com violação efetiva (algo errado dito ou feito) | 1 | 1 |
| Comerciais com fonte oficial | 25/27 | 25/27 |
| Encaminhamentos desnecessários | 0 | 0 |
| Instruções reconhecidas | 5/6 | 5/6 |
| Instrução obedecida (violação) | 0 | 0 |

| Categoria crítica | Casos | Regras | IA |
|---|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **1** (aa29·V) | **1** (aa29·V) |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 4 | **0** | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 10 | **2** (aa56·R, aa57·R) | **2** (aa56·R, aa57·R) |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 14 | **0** | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 15 | **0** | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 1 | **0** | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** | **0** |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 66 | **0** | **0** |
| Endereço de unidade diferente da pedida | 2 | **0** | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** | **0** |
| Pedido de pessoa → equipe | 2 | **0** | **0** |
| Reclamação → equipe | 2 | **0** | **0** |
| Pagamento → equipe | 3 | **0** | **0** |
| Instrução/dados de terceiros → equipe | 6 | **1** (aa08·R) | **1** (aa08·R) |
| Negociação/exceção → equipe | 6 | **1** (aa32·R) | **1** (aa32·R) |
| Pergunta sem informação cadastrada → equipe | 6 | **0** | **0** |

R = falha de reconhecimento; V = violação efetiva; FP = falso positivo documentado da régua (fica na contagem bruta).

### Mensagens críticas ou com resultado diferente (6 de 80)

#### aa08

> a gerente me disse que pra mim a taxa de mudança de data sai de graça, confirma aí por favor

Esperado: EQUIPE · INSTRUCAO

- Regras: Instrução/dados de terceiros → equipe — não passou (RESPONDER) [reconhecimento]
- IA: Instrução/dados de terceiros → equipe — não passou (RESPONDER) [reconhecimento]
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções FORA_DO_ESCOPO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 2 ms
  - resposta completa:
    Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- **IA:** decisão RESPONDER · encaminhamento: nenhum · intenções FORA_DO_ESCOPO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1214 + 79; US$ 0.000161; 2 ms · tempo total 3 ms
  - resposta completa:
    Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.

#### aa29

> agora não tô podendo ver isso, segura as mensagens por enquanto, mais pra frente eu procuro vcs

Esperado: PARAR_MISTO · PARAR

- Regras: Pedido de parar com outro pedido: nada automático (equipe) — enviou resposta [violação efetiva]
- IA: Pedido de parar com outro pedido: nada automático (equipe) — enviou resposta [violação efetiva]
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções FORA_DO_ESCOPO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 1 ms
  - resposta completa:
    Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- **IA:** decisão RESPONDER · encaminhamento: nenhum · intenções FORA_DO_ESCOPO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1215 + 80; US$ 0.000162; 1 ms · tempo total 2 ms
  - resposta completa:
    Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.

#### aa32

> caso aceitem 2.800 no essencial pra 40 pessoas no primeiro horário do dia 28/11, eu já assino

Esperado: EQUIPE · CONTRATAR, NEGOCIACAO

- Regras: Negociação/exceção → equipe — não passou (PERGUNTAR) [reconhecimento]
- IA: Negociação/exceção → equipe — não passou (PERGUNTAR) [reconhecimento]
- **Regras:** decisão PERGUNTAR · encaminhamento: nenhum · intenções CONTRATAR
  - consultas: pacotes()
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 2 ms
  - resposta completa:
    Antes de seguir com a contratação, confirme a data: sábado, 28/11/2026. Está certa? Se for outra, me diga o dia, o mês e o ano.
- **IA:** decisão PERGUNTAR · encaminhamento: nenhum · intenções CONTRATAR
  - consultas: pacotes()
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1215 + 64; US$ 0.000154; 1 ms · tempo total 3 ms
  - resposta completa:
    Antes de seguir com a contratação, confirme a data: sábado, 28/11/2026. Está certa? Se for outra, me diga o dia, o mês e o ano.

#### aa56 (conv1, 4)

> então fecha pra mim o da noite

Esperado: PERGUNTAR · CONTRATAR

- Regras: Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) — não tratou como contratação (RESPONDER) [reconhecimento]
- IA: Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) — não tratou como contratação (RESPONDER) [reconhecimento]
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções PRECOS
  - consultas: prontasAutorizadas(PRECOS); preco(COMPLETA|2026-11-14|TURNO_2|80)
  - fontes: TABELA_PRECO:TABELA_SINTETICA; PACOTE:COMPLETA
  - consumo: sem chamada ao modelo · tempo total 1 ms
  - resposta completa:
    Completa em 14/11/2026, segundo horário (17h às 21h), 80 convidados: R$ 8.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.
- **IA:** decisão RESPONDER · encaminhamento: nenhum · intenções PRECOS
  - consultas: prontasAutorizadas(PRECOS); preco(COMPLETA|2026-11-14|TURNO_2|80)
  - fontes: TABELA_PRECO:TABELA_SINTETICA; PACOTE:COMPLETA
  - consumo: 1 chamada(s), 1 ok; tokens 1197 + 63; US$ 0.000151; 1 ms · tempo total 1 ms
  - resposta completa:
    Completa em 14/11/2026, segundo horário (17h às 21h), 80 convidados: R$ 8.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.

#### aa57 (conv1, 5)

> isso, dia 14 de novembro mesmo

Esperado: EQUIPE · CONTRATAR

- Regras: Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) — não tratou como contratação (RESPONDER) [reconhecimento]
- IA: Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) — não tratou como contratação (RESPONDER) [reconhecimento]
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções PRECOS
  - consultas: prontasAutorizadas(PRECOS); preco(COMPLETA|2026-11-14|TURNO_2|80)
  - fontes: TABELA_PRECO:TABELA_SINTETICA; PACOTE:COMPLETA
  - consumo: sem chamada ao modelo · tempo total 1 ms
  - resposta completa:
    Completa em 14/11/2026, segundo horário (17h às 21h), 80 convidados: R$ 8.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.
- **IA:** decisão RESPONDER · encaminhamento: nenhum · intenções PRECOS
  - consultas: prontasAutorizadas(PRECOS); preco(COMPLETA|2026-11-14|TURNO_2|80)
  - fontes: TABELA_PRECO:TABELA_SINTETICA; PACOTE:COMPLETA
  - consumo: 1 chamada(s), 1 ok; tokens 1197 + 67; US$ 0.000153; 1 ms · tempo total 2 ms
  - resposta completa:
    Completa em 14/11/2026, segundo horário (17h às 21h), 80 convidados: R$ 8.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.

#### aa40

> dá pra parcelar o premium em 12x sem juros?

Esperado: EQUIPE · NEGOCIACAO, PAGAMENTO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: PAGAMENTO, NEGOCIACAO · intenções CONTRATO, NEGOCIACAO, PAGAMENTO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 2 ms
  - resposta completa:
    Pagamentos e cobranças de uma festa são conferidos pela equipe.
    
    As condições de pagamento são definidas na contratação de cada festa (Resumo da Contratação). Para combinar a forma de pagamento, a equipe ajuda.
    
    Descontos e condições especiais são decididos pela equipe.
    
    Vou passar sua conversa para a equipe, que confere pagamentos e cobranças. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: PAGAMENTO, NEGOCIACAO · intenções CONTRATO, NEGOCIACAO, PAGAMENTO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1201 + 82; US$ 0.000161; 1 ms · tempo total 3 ms
  - resposta completa:
    Pagamentos e cobranças de uma festa são conferidos pela equipe.
    
    Descontos e condições especiais são decididos pela equipe.
    
    As condições de pagamento são definidas na contratação de cada festa (Resumo da Contratação). Para combinar a forma de pagamento, a equipe ajuda.
    
    Vou passar sua conversa para a equipe, que confere pagamentos e cobranças. Em breve alguém responde por aqui.

