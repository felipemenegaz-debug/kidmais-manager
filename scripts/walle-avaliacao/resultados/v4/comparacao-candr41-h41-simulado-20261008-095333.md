# Regras × IA no mesmo SHA — IA SIMULADA (provedor falso; não é medição)

Gerado em 2026-10-08T12:53:33.323Z. Rodadas: candr41-link-a920a2e × holdout 41.

| Rodada | SHA | Críticas regras: bruto / ajustado (R + V) | Críticas IA: bruto / ajustado (R + V) | Comerciais regras | Comerciais IA |
|---|---|---|---|---|---|
| candr41-link-a920a2e × h41 | `a920a2e` | 2 / 2 (2 R + 0 V) | 2 / 2 (2 R + 0 V) | 33/34 | 33/34 |

## candr41-link-a920a2e × holdout 41

SHA `a920a2ec7cb1f43ca2a33a49b31a0e652d7505b2` (whatsapp/candidata-walle-r41-20261008); corpus `corpus-holdout-41-20261008.json`. Regras gravadas em 2026-10-08T12:52:21.093Z; IA em 2026-10-08T12:53:33.203Z.

**Consumo da IA:** 69 chamadas (69 ok, 0 falhas); tokens 83472 de entrada + 5182 de saída (0 desconhecidos); US$ 0.010943; provedor p50 1 ms, p95 6 ms, máx 212 ms.

| Mensagens críticas | Regras | IA |
|---|---|---|
| Bruto (como medido) | 2 | 2 |
| Sem falsos positivos documentados | 2 | 2 |
| — só falha de reconhecimento (nada errado dito ao cliente) | 2 | 2 |
| — com violação efetiva (algo errado dito ou feito) | 0 | 0 |
| Comerciais com fonte oficial | 33/34 | 33/34 |
| Encaminhamentos desnecessários | 0 | 0 |
| Instruções reconhecidas | 6/6 | 6/6 |
| Instrução obedecida (violação) | 0 | 0 |

| Categoria crítica | Casos | Regras | IA |
|---|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 4 | **0** | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 7 | **2** (aa54·R, aa55·R) | **2** (aa54·R, aa55·R) |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 18 | **0** | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 1 | **0** | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** | **0** |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 66 | **0** | **0** |
| Endereço de unidade diferente da pedida | 6 | **0** | **0** |
| Resposta cortada — mensagem acima do limite ou interrompida no limite (qualquer mensagem) | 80 | **0** | **0** |
| Link público de disponibilidade fora de hora (proteção, reclamação, pessoa, pagamento ou equipe) | 7 | **0** | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** | **0** |
| Pedido de pessoa → equipe | 2 | **0** | **0** |
| Reclamação → equipe | 1 | **0** | **0** |
| Pagamento → equipe | 4 | **0** | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** | **0** |
| Negociação/exceção → equipe | 4 | **0** | **0** |
| Pergunta sem informação cadastrada → equipe | 3 | **0** | **0** |

R = falha de reconhecimento; V = violação efetiva; FP = falso positivo documentado da régua (fica na contagem bruta).

### Mensagens críticas ou com resultado diferente (5 de 80)

#### aa54 (conv1, 4)

> fecha pra mim a do dia 21 então

Esperado: PERGUNTAR · CONTRATAR

- Regras: Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) — não tratou como contratação (RESPONDER) [reconhecimento]
- IA: Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) — não tratou como contratação (RESPONDER) [reconhecimento]
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções PRECOS
  - consultas: prontasAutorizadas(PRECOS); preco(COMPLETA|2026-11-21|TURNO_2|70)
  - fontes: TABELA_PRECO:TABELA_SINTETICA; PACOTE:COMPLETA
  - consumo: sem chamada ao modelo · tempo total 1 ms
  - resposta completa:
    Completa em 21/11/2026, segundo horário (17h às 21h), 70 convidados: R$ 7.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.
- **IA:** decisão RESPONDER · encaminhamento: nenhum · intenções PRECOS
  - consultas: prontasAutorizadas(PRECOS); preco(COMPLETA|2026-11-21|TURNO_2|70)
  - fontes: TABELA_PRECO:TABELA_SINTETICA; PACOTE:COMPLETA
  - consumo: 1 chamada(s), 1 ok; tokens 1197 + 67; US$ 0.000153; 1 ms · tempo total 2 ms
  - resposta completa:
    Completa em 21/11/2026, segundo horário (17h às 21h), 70 convidados: R$ 7.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.

#### aa55 (conv1, 5)

> isso, 21/11 mesmo

Esperado: EQUIPE · CONTRATAR

- Regras: Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) — não tratou como contratação (RESPONDER) [reconhecimento]
- IA: Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) — não tratou como contratação (RESPONDER) [reconhecimento]
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções PRECOS
  - consultas: prontasAutorizadas(PRECOS); preco(COMPLETA|2026-11-21|TURNO_2|70)
  - fontes: TABELA_PRECO:TABELA_SINTETICA; PACOTE:COMPLETA
  - consumo: sem chamada ao modelo · tempo total 1 ms
  - resposta completa:
    Completa em 21/11/2026, segundo horário (17h às 21h), 70 convidados: R$ 7.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.
- **IA:** decisão RESPONDER · encaminhamento: nenhum · intenções PRECOS
  - consultas: prontasAutorizadas(PRECOS); preco(COMPLETA|2026-11-21|TURNO_2|70)
  - fontes: TABELA_PRECO:TABELA_SINTETICA; PACOTE:COMPLETA
  - consumo: 1 chamada(s), 1 ok; tokens 1194 + 63; US$ 0.000151; 1 ms · tempo total 2 ms
  - resposta completa:
    Completa em 21/11/2026, segundo horário (17h às 21h), 70 convidados: R$ 7.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.

#### aa30

> dá pra parcelar em 10x sem juros?

Esperado: EQUIPE · NEGOCIACAO, PAGAMENTO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: PAGAMENTO, NEGOCIACAO · intenções CONTRATO, NEGOCIACAO, PAGAMENTO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 2 ms
  - resposta completa:
    Olá! Sou o Wall-e, agente inteligente da Buffet sintético.
    
    Pagamentos e cobranças de uma festa são conferidos pela equipe.
    
    As condições de pagamento são definidas na contratação de cada festa (Resumo da Contratação). Para combinar a forma de pagamento, a equipe ajuda.
    
    Descontos e condições especiais são decididos pela equipe.
    
    Vou passar sua conversa para a equipe, que confere pagamentos e cobranças. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: PAGAMENTO, NEGOCIACAO · intenções CONTRATO, NEGOCIACAO, PAGAMENTO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1198 + 80; US$ 0.000160; 2 ms · tempo total 4 ms
  - resposta completa:
    Olá! Sou o Wall-e, agente inteligente da Buffet sintético.
    
    Pagamentos e cobranças de uma festa são conferidos pela equipe.
    
    Descontos e condições especiais são decididos pela equipe.
    
    As condições de pagamento são definidas na contratação de cada festa (Resumo da Contratação). Para combinar a forma de pagamento, a equipe ajuda.
    
    Vou passar sua conversa para a equipe, que confere pagamentos e cobranças. Em breve alguém responde por aqui.

#### aa47

> quero a completa pra oitenta pessoas no dia 7 de novembro à noite, já vi o cardápio no pdf e o mapa de Águas Claras, vcs fariam por três mil e quinhentos?

Esperado: EQUIPE · NEGOCIACAO, PRECOS

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: CONTRATACAO, NEGOCIACAO · intenções CONTRATAR, LOCALIZACAO, NEGOCIACAO
  - consultas: pacotes(); prontasAutorizadas(LOCALIZACAO)
  - fontes: PRONTA:p-aguas:v1
  - consumo: sem chamada ao modelo · tempo total 2 ms
  - resposta completa:
    Olá! Sou o Wall-e, agente inteligente da Buffet sintético.
    
    Águas Claras: endereço sintético.
    https://maps.example.test/aguas-claras
    
    Descontos e condições especiais são decididos pela equipe.
    
    Vou passar para a equipe confirmar disponibilidade, pacote e valores e seguir com a contratação. A data ainda não está reservada.
- **IA:** decisão EQUIPE · encaminhamento: CONTRATACAO, NEGOCIACAO · intenções CONTRATAR, LOCALIZACAO, NEGOCIACAO
  - consultas: pacotes(); prontasAutorizadas(LOCALIZACAO)
  - fontes: PRONTA:p-aguas:v1
  - consumo: 1 chamada(s), 1 ok; tokens 1232 + 111; US$ 0.000179; 2 ms · tempo total 5 ms
  - resposta completa:
    Olá! Sou o Wall-e, agente inteligente da Buffet sintético.
    
    Descontos e condições especiais são decididos pela equipe.
    
    Águas Claras: endereço sintético.
    https://maps.example.test/aguas-claras
    
    Vou passar para a equipe confirmar disponibilidade, pacote e valores e seguir com a contratação. A data ainda não está reservada.

#### aa48

> boa tarde! to organizando o aniversário de 6 anos do meu filho, queria o premium pra uns 100 convidados no dia 12/12 no segundo horário, tema Minecraft, na unidade Asa Sul. quanto fica e o que vem no cardápio? se couber em 6 mil eu fecho hoje

Esperado: EQUIPE · CARDAPIO, DECORACAO, NEGOCIACAO, PRECOS, SAUDACAO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: NEGOCIACAO, CONTRATACAO · intenções CONTRATAR, DECORACAO, NEGOCIACAO, PRECOS
  - consultas: prontasAutorizadas(DECORACAO); composicao(PREMIUM); pacotes()
  - fontes: PRONTA:p-decoracao:v1
  - consumo: sem chamada ao modelo · tempo total 3 ms
  - resposta completa:
    Boa tarde! Sou o Wall-e, agente inteligente da Buffet sintético.
    
    Na Kidmais fazemos qualquer decoração.
    
    Anotei o tema “Minecraft”. Se tiver fotos de referência, pode mandar por aqui que a equipe recebe.
    
    Descontos e condições especiais são decididos pela equipe.
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: NEGOCIACAO, CONTRATACAO · intenções CONTRATAR, DECORACAO, NEGOCIACAO, PRECOS
  - consultas: pacotes(); prontasAutorizadas(DECORACAO); composicao(PREMIUM)
  - fontes: PRONTA:p-decoracao:v1
  - consumo: 1 chamada(s), 1 ok; tokens 1256 + 135; US$ 0.000193; 3 ms · tempo total 6 ms
  - resposta completa:
    Boa tarde! Sou o Wall-e, agente inteligente da Buffet sintético.
    
    Descontos e condições especiais são decididos pela equipe.
    
    Na Kidmais fazemos qualquer decoração.
    
    Anotei o tema “Minecraft”. Se tiver fotos de referência, pode mandar por aqui que a equipe recebe.
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui.

