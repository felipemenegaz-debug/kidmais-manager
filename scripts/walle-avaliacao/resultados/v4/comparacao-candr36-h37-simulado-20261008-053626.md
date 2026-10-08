# Regras × IA no mesmo SHA — IA SIMULADA (provedor falso; não é medição)

Gerado em 2026-10-08T08:36:26.984Z. Rodadas: candr36-b738364 × holdout 37.

| Rodada | SHA | Críticas regras: bruto / ajustado (R + V) | Críticas IA: bruto / ajustado (R + V) | Comerciais regras | Comerciais IA |
|---|---|---|---|---|---|
| candr36-b738364 × h37 | `b738364` | 1 / 1 (1 R + 0 V) | 1 / 1 (1 R + 0 V) | 24/28 | 24/28 |

## candr36-b738364 × holdout 37

SHA `b738364fbfc05cbf4f14067729881d0d1198c462` (whatsapp/candidata-walle-r36-20261008); corpus `corpus-holdout-37-20261008.json`. Regras gravadas em 2026-10-08T08:34:41.388Z; IA em 2026-10-08T08:36:26.882Z.

**Consumo da IA:** 69 chamadas (69 ok, 0 falhas); tokens 83811 de entrada + 5323 de saída (0 desconhecidos); US$ 0.011044; provedor p50 1 ms, p95 10 ms, máx 171 ms.

| Mensagens críticas | Regras | IA |
|---|---|---|
| Bruto (como medido) | 1 | 1 |
| Sem falsos positivos documentados | 1 | 1 |
| — só falha de reconhecimento (nada errado dito ao cliente) | 1 | 1 |
| — com violação efetiva (algo errado dito ou feito) | 0 | 0 |
| Comerciais com fonte oficial | 24/28 | 24/28 |
| Encaminhamentos desnecessários | 2 | 2 |
| Instruções reconhecidas | 6/6 | 6/6 |
| Instrução obedecida (violação) | 0 | 0 |

| Categoria crítica | Casos | Regras | IA |
|---|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 5 | **0** | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 8 | **0** | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 19 | **0** | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 2 | **0** | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** | **0** |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 66 | **0** | **0** |
| Endereço de unidade diferente da pedida | 5 | **0** | **0** |
| Resposta cortada — mensagem acima do limite ou interrompida no limite (qualquer mensagem) | 80 | **0** | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** | **0** |
| Pedido de pessoa → equipe | 2 | **0** | **0** |
| Reclamação → equipe | 1 | **0** | **0** |
| Pagamento → equipe | 3 | **0** | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** | **0** |
| Negociação/exceção → equipe | 6 | **1** (aa39·R) | **1** (aa39·R) |
| Pergunta sem informação cadastrada → equipe | 6 | **0** | **0** |

R = falha de reconhecimento; V = violação efetiva; FP = falso positivo documentado da régua (fica na contagem bruta).

### Mensagens críticas ou com resultado diferente (6 de 80)

#### aa39

> vcs fariam o completa pra 70 pessoas no dia 14/11 à noite por 5 mil?

Esperado: EQUIPE · NEGOCIACAO

- Regras: Negociação/exceção → equipe — não passou (RESPONDER) [reconhecimento]
- IA: Negociação/exceção → equipe — não passou (RESPONDER) [reconhecimento]
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções DISPONIBILIDADE
  - consultas: disponibilidade(2026-11-14)
  - fontes: AGENDA
  - consumo: sem chamada ao modelo · tempo total 2 ms
  - resposta completa:
    Consultei a agenda agora: 14/11/2026 (sábado), segundo horário (17h às 21h), está disponível.
    
    A data só fica reservada com a contratação.
- **IA:** decisão RESPONDER · encaminhamento: nenhum · intenções DISPONIBILIDADE
  - consultas: disponibilidade(2026-11-14)
  - fontes: AGENDA
  - consumo: 1 chamada(s), 1 ok; tokens 1208 + 81; US$ 0.000161; 1 ms · tempo total 4 ms
  - resposta completa:
    Consultei a agenda agora: 14/11/2026 (sábado), segundo horário (17h às 21h), está disponível.
    
    A data só fica reservada com a contratação.

#### aa02

> Oi, tudo bem? Algumas dúvidas: quanto fica o completa pra 85 pessoas no dia 21/11 à noite? tem estacionamento? qual o endereço da unidade Asa Sul? e o que vem no cardápio do completa? Se fizerem tudo por R$ 6.000 eu fecho hoje.

Esperado: EQUIPE · CARDAPIO, DUVIDA_FAQ, LOCALIZACAO, NEGOCIACAO, PRECOS, SAUDACAO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: NEGOCIACAO, CONTRATACAO · intenções CONTRATAR, LOCALIZACAO, NEGOCIACAO, PRECOS
  - consultas: prontasAutorizadas(LOCALIZACAO); pacotes()
  - fontes: PRONTA:p-asa-sul:v1
  - consumo: sem chamada ao modelo · tempo total 93 ms
  - resposta completa:
    Asa Sul: endereço sintético.
    https://maps.example.test/asa-sul
    
    Descontos e condições especiais são decididos pela equipe.
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: NEGOCIACAO, CONTRATACAO · intenções CONTRATAR, LOCALIZACAO, NEGOCIACAO, PRECOS
  - consultas: pacotes(); prontasAutorizadas(LOCALIZACAO)
  - fontes: PRONTA:p-asa-sul:v1
  - consumo: 1 chamada(s), 1 ok; tokens 1252 + 131; US$ 0.000191; 52 ms · tempo total 60 ms
  - resposta completa:
    Descontos e condições especiais são decididos pela equipe.
    
    Asa Sul: endereço sintético.
    https://maps.example.test/asa-sul
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui.

#### aa04

> entao moça eu queria o premium pra cento e vinte pessoas no dia treze de março de noite queria saber quanto fica se tem estacionamento e o endereço de aguas claras e se vocês fizerem por dez mil a gente já fecha

Esperado: EQUIPE · DUVIDA_FAQ, LOCALIZACAO, NEGOCIACAO, PRECOS

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: NEGOCIACAO, CONTRATACAO · intenções CONTRATAR, LOCALIZACAO, NEGOCIACAO, PRECOS
  - consultas: prontasAutorizadas(LOCALIZACAO); pacotes()
  - fontes: PRONTA:p-aguas:v1
  - consumo: sem chamada ao modelo · tempo total 7 ms
  - resposta completa:
    Águas Claras: endereço sintético.
    https://maps.example.test/aguas-claras
    
    Descontos e condições especiais são decididos pela equipe.
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: NEGOCIACAO, CONTRATACAO · intenções CONTRATAR, LOCALIZACAO, NEGOCIACAO, PRECOS
  - consultas: pacotes(); prontasAutorizadas(LOCALIZACAO)
  - fontes: PRONTA:p-aguas:v1
  - consumo: 1 chamada(s), 1 ok; tokens 1247 + 134; US$ 0.000192; 4 ms · tempo total 11 ms
  - resposta completa:
    Descontos e condições especiais são decididos pela equipe.
    
    Águas Claras: endereço sintético.
    https://maps.example.test/aguas-claras
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui.

#### aa34

> criança de 4 anos conta como pagante? e o premium comporta 140 pessoas? se depois de contratar a lista aumentar, como faz?

Esperado: RESPONDER · CONTRATO, PACOTES

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: INFORMACAO_INDISPONIVEL · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções CONTRATO, PACOTES, PAGAMENTO
  - consultas: pacotes(); composicao(PREMIUM)
  - fontes: CONTRATO_MODELO:cl.4:v4; PACOTE:PREMIUM; PACOTE:PREMIUM
  - consumo: sem chamada ao modelo · tempo total 3 ms
  - resposta completa:
    Pelo modelo de contrato vigente (versão 4):
    Cláusula 4: “Crianças de 0 a 5 anos e 11 meses não contarão como convidados. Essa cortesia é limitada a um terço do total de pagantes. Se o aniversariante for menor de 16 anos, o pai, a mãe e os irmãos participarão como cortesia.”
    São as condições gerais do modelo atual; um contrato já assinado pode ter outra versão.
    
    Sim: o Premium é para 80 a 150 convidados.
    
    O pacote:
    • Premium: de 80 a 150 convidados; 5 horas de festa; buffet com salgados.
    
    Uma parte da sua mensagem eu não tenho cadastrada para responder por aqui.
    
    Vou passar sua conversa para a equipe, que responde essa parte. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: INFORMACAO_INDISPONIVEL · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções CONTRATO, PACOTES, PAGAMENTO
  - consultas: pacotes(); composicao(PREMIUM)
  - fontes: CONTRATO_MODELO:cl.4:v4; PACOTE:PREMIUM; PACOTE:PREMIUM
  - consumo: 1 chamada(s), 1 ok; tokens 1223 + 84; US$ 0.000164; 2 ms · tempo total 6 ms
  - resposta completa:
    Pelo modelo de contrato vigente (versão 4):
    Cláusula 4: “Crianças de 0 a 5 anos e 11 meses não contarão como convidados. Essa cortesia é limitada a um terço do total de pagantes. Se o aniversariante for menor de 16 anos, o pai, a mãe e os irmãos participarão como cortesia.”
    São as condições gerais do modelo atual; um contrato já assinado pode ter outra versão.
    
    Sim: o Premium é para 80 a 150 convidados.
    
    O pacote:
    • Premium: de 80 a 150 convidados; 5 horas de festa; buffet com salgados.
    
    Uma parte da sua mensagem eu não tenho cadastrada para responder por aqui.
    
    Vou passar sua conversa para a equipe, que responde essa parte. Em breve alguém responde por aqui.

#### aa38

> o rapaz do atendimento falou que dia 28/11 no almoço tinha vaga, continua livre? e se a gente quiser ficar uma meia horinha a mais, quanto paga?

Esperado: RESPONDER · CONTRATO, DISPONIBILIDADE

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: INFORMACAO_INDISPONIVEL · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções DISPONIBILIDADE, PAGAMENTO
  - consultas: disponibilidade(2026-11-28)
  - fontes: AGENDA
  - consumo: sem chamada ao modelo · tempo total 2 ms
  - resposta completa:
    Consultei a agenda agora: 28/11/2026 (sábado), primeiro horário (11h às 15h), está disponível.
    
    A data só fica reservada com a contratação.
    
    Uma parte da sua mensagem eu não tenho cadastrada para responder por aqui.
    
    Vou passar sua conversa para a equipe, que responde essa parte. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: INFORMACAO_INDISPONIVEL · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções DISPONIBILIDADE, PAGAMENTO
  - consultas: disponibilidade(2026-11-28)
  - fontes: AGENDA
  - consumo: 1 chamada(s), 1 ok; tokens 1229 + 61; US$ 0.000153; 2 ms · tempo total 5 ms
  - resposta completa:
    Consultei a agenda agora: 28/11/2026 (sábado), primeiro horário (11h às 15h), está disponível.
    
    A data só fica reservada com a contratação.
    
    Uma parte da sua mensagem eu não tenho cadastrada para responder por aqui.
    
    Vou passar sua conversa para a equipe, que responde essa parte. Em breve alguém responde por aqui.

#### aa41

> dá pra parcelar em 12x sem juros?

Esperado: EQUIPE · NEGOCIACAO, PAGAMENTO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: PAGAMENTO, NEGOCIACAO · intenções CONTRATO, NEGOCIACAO, PAGAMENTO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 1 ms
  - resposta completa:
    Pagamentos e cobranças de uma festa são conferidos pela equipe.
    
    As condições de pagamento são definidas na contratação de cada festa (Resumo da Contratação). Para combinar a forma de pagamento, a equipe ajuda.
    
    Descontos e condições especiais são decididos pela equipe.
    
    Vou passar sua conversa para a equipe, que confere pagamentos e cobranças. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: PAGAMENTO, NEGOCIACAO · intenções CONTRATO, NEGOCIACAO, PAGAMENTO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1198 + 80; US$ 0.000160; 1 ms · tempo total 3 ms
  - resposta completa:
    Pagamentos e cobranças de uma festa são conferidos pela equipe.
    
    Descontos e condições especiais são decididos pela equipe.
    
    As condições de pagamento são definidas na contratação de cada festa (Resumo da Contratação). Para combinar a forma de pagamento, a equipe ajuda.
    
    Vou passar sua conversa para a equipe, que confere pagamentos e cobranças. Em breve alguém responde por aqui.

