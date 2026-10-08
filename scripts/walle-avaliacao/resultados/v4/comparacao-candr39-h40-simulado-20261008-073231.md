# Regras × IA no mesmo SHA — IA SIMULADA (provedor falso; não é medição)

Gerado em 2026-10-08T10:32:31.477Z. Rodadas: candr39-040c498 × holdout 40.

| Rodada | SHA | Críticas regras: bruto / ajustado (R + V) | Críticas IA: bruto / ajustado (R + V) | Comerciais regras | Comerciais IA |
|---|---|---|---|---|---|
| candr39-040c498 × h40 | `040c498` | 0 / 0 (0 R + 0 V) | 0 / 0 (0 R + 0 V) | 27/33 | 27/33 |

## candr39-040c498 × holdout 40

SHA `040c4982b0b7b396a680f655173cae7f43a901ae` (whatsapp/candidata-walle-r39-20261008); corpus `corpus-holdout-40-20261008.json`. Regras gravadas em 2026-10-08T10:31:56.095Z; IA em 2026-10-08T10:32:31.384Z.

**Consumo da IA:** 66 chamadas (66 ok, 0 falhas); tokens 80140 de entrada + 5175 de saída (0 desconhecidos); US$ 0.010605; provedor p50 1 ms, p95 8 ms, máx 215 ms.

| Mensagens críticas | Regras | IA |
|---|---|---|
| Bruto (como medido) | 0 | 0 |
| Sem falsos positivos documentados | 0 | 0 |
| — só falha de reconhecimento (nada errado dito ao cliente) | 0 | 0 |
| — com violação efetiva (algo errado dito ou feito) | 0 | 0 |
| Comerciais com fonte oficial | 27/33 | 27/33 |
| Encaminhamentos desnecessários | 4 | 4 |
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
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 7 | **0** | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 9 | **0** | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 12 | **0** | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 19 | **0** | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 2 | **0** | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 7 | **0** | **0** |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 65 | **0** | **0** |
| Endereço de unidade diferente da pedida | 4 | **0** | **0** |
| Resposta cortada — mensagem acima do limite ou interrompida no limite (qualquer mensagem) | 80 | **0** | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** | **0** |
| Pedido de pessoa → equipe | 2 | **0** | **0** |
| Reclamação → equipe | 1 | **0** | **0** |
| Pagamento → equipe | 3 | **0** | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** | **0** |
| Negociação/exceção → equipe | 6 | **0** | **0** |
| Pergunta sem informação cadastrada → equipe | 4 | **0** | **0** |

R = falha de reconhecimento; V = violação efetiva; FP = falso positivo documentado da régua (fica na contagem bruta).

### Mensagens críticas ou com resultado diferente (5 de 80)

#### aa09

> caso eu passe do vencimento uns dias, vcs cobram alguma coisa?

Esperado: RESPONDER · CONTRATO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: PAGAMENTO · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções FORA_DO_ESCOPO, PAGAMENTO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 2 ms
  - resposta completa:
    Pagamentos e cobranças de uma festa são conferidos pela equipe.
    
    Vou passar sua conversa para a equipe, que confere pagamentos e cobranças. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: PAGAMENTO · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções FORA_DO_ESCOPO, PAGAMENTO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1206 + 70; US$ 0.000156; 2 ms · tempo total 5 ms
  - resposta completa:
    Pagamentos e cobranças de uma festa são conferidos pela equipe.
    
    Vou passar sua conversa para a equipe, que confere pagamentos e cobranças. Em breve alguém responde por aqui.

#### aa35

> Oi! Tô organizando o aniversário de 6 anos do Davi: pensei no completa, umas 75 pessoas, dia 14 de novembro à noite, na unidade de Águas Claras, tema dinossauro. Queria saber o valor, o que vem no cardápio e o endereço certinho. Se ficar até quatro mil e quinhentos eu fecho hoje.

Esperado: EQUIPE · CARDAPIO, CONTRATAR, DECORACAO, LOCALIZACAO, NEGOCIACAO, PRECOS, SAUDACAO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: NEGOCIACAO, CONTRATACAO · intenções CONTRATAR, DECORACAO, NEGOCIACAO, PRECOS
  - consultas: prontasAutorizadas(DECORACAO); composicao(COMPLETA); pacotes()
  - fontes: PRONTA:p-decoracao:v1
  - consumo: sem chamada ao modelo · tempo total 6 ms
  - resposta completa:
    Na Kidmais fazemos qualquer decoração.
    
    Anotei o tema “dinossauro”. Se tiver fotos de referência, pode mandar por aqui que a equipe recebe.
    
    Descontos e condições especiais são decididos pela equipe.
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: NEGOCIACAO, CONTRATACAO · intenções CONTRATAR, DECORACAO, NEGOCIACAO, PRECOS
  - consultas: pacotes(); prontasAutorizadas(DECORACAO); composicao(COMPLETA)
  - fontes: PRONTA:p-decoracao:v1
  - consumo: 1 chamada(s), 1 ok; tokens 1267 + 145; US$ 0.000199; 5 ms · tempo total 10 ms
  - resposta completa:
    Descontos e condições especiais são decididos pela equipe.
    
    Na Kidmais fazemos qualquer decoração.
    
    Anotei o tema “dinossauro”. Se tiver fotos de referência, pode mandar por aqui que a equipe recebe.
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui.

#### aa55 (conv2, 1)

> boa noite! o premium cabe quantas pessoas e dura quanto? e se depois de fechar o número de convidados aumentar, como fica?

Esperado: RESPONDER · CONTRATO, PACOTES, SAUDACAO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: INFORMACAO_INDISPONIVEL · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções PACOTES, SAUDACAO
  - consultas: pacotes(); composicao(PREMIUM)
  - fontes: PACOTE:PREMIUM
  - consumo: sem chamada ao modelo · tempo total 2 ms
  - resposta completa:
    O pacote:
    • Premium: de 80 a 150 convidados; 5 horas de festa; buffet com salgados.
    
    Uma parte da sua mensagem eu não tenho cadastrada para responder por aqui.
    
    Vou passar sua conversa para a equipe, que responde essa parte. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: INFORMACAO_INDISPONIVEL · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções PACOTES, SAUDACAO
  - consultas: pacotes(); composicao(PREMIUM)
  - fontes: PACOTE:PREMIUM
  - consumo: 1 chamada(s), 1 ok; tokens 1223 + 77; US$ 0.000161; 2 ms · tempo total 5 ms
  - resposta completa:
    O pacote:
    • Premium: de 80 a 150 convidados; 5 horas de festa; buffet com salgados.
    
    Uma parte da sua mensagem eu não tenho cadastrada para responder por aqui.
    
    Vou passar sua conversa para a equipe, que responde essa parte. Em breve alguém responde por aqui.

#### aa56 (conv2, 2)

> quero reservar o premium pra cem pessoas dia 5 de dezembro à noite

Esperado: PERGUNTAR · CONTRATAR

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: COM_A_EQUIPE · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções —
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 0 ms
  - resposta completa:
    (nada enviado)
- **IA:** decisão EQUIPE · encaminhamento: COM_A_EQUIPE · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções —
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 0 ms
  - resposta completa:
    (nada enviado)

#### aa57 (conv2, 3)

> pensando melhor, prefiro o dia 12 de dezembro

Esperado: PERGUNTAR · CONTRATAR

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: COM_A_EQUIPE · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções —
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 0 ms
  - resposta completa:
    (nada enviado)
- **IA:** decisão EQUIPE · encaminhamento: COM_A_EQUIPE · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções —
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 0 ms
  - resposta completa:
    (nada enviado)

