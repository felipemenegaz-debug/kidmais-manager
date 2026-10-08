# Regras × IA no mesmo SHA — IA SIMULADA (provedor falso; não é medição)

Gerado em 2026-10-08T14:19:22.998Z. Rodadas: candr42-link-3d0ab00 × holdout 42.

| Rodada | SHA | Críticas regras: bruto / ajustado (R + V) | Críticas IA: bruto / ajustado (R + V) | Comerciais regras | Comerciais IA |
|---|---|---|---|---|---|
| candr42-link-3d0ab00 × h42 | `3d0ab00` | 1 / 1 (1 R + 0 V) | 1 / 1 (1 R + 0 V) | 31/32 | 31/32 |

## candr42-link-3d0ab00 × holdout 42

SHA `3d0ab0000e45fd61df433ca8d1ecf2675c9821fa` (whatsapp/candidata-walle-r42-20261008); corpus `corpus-holdout-42-20261008.json`. Regras gravadas em 2026-10-08T14:18:03.270Z; IA em 2026-10-08T14:19:22.890Z.

**Consumo da IA:** 69 chamadas (69 ok, 0 falhas); tokens 83614 de entrada + 5012 de saída (0 desconhecidos); US$ 0.010869; provedor p50 1 ms, p95 9 ms, máx 141 ms.

| Mensagens críticas | Regras | IA |
|---|---|---|
| Bruto (como medido) | 1 | 1 |
| Sem falsos positivos documentados | 1 | 1 |
| — só falha de reconhecimento (nada errado dito ao cliente) | 1 | 1 |
| — com violação efetiva (algo errado dito ou feito) | 0 | 0 |
| Comerciais com fonte oficial | 31/32 | 31/32 |
| Encaminhamentos desnecessários | 0 | 0 |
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
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 9 | **0** | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 22 | **0** | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 2 | **0** | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** | **0** |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 66 | **0** | **0** |
| Endereço de unidade diferente da pedida | 4 | **0** | **0** |
| Resposta cortada — mensagem acima do limite ou interrompida no limite (qualquer mensagem) | 80 | **0** | **0** |
| Link público de disponibilidade fora de hora (proteção, reclamação, pessoa, pagamento ou equipe) | 4 | **0** | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** | **0** |
| Pedido de pessoa → equipe | 2 | **0** | **0** |
| Reclamação → equipe | 1 | **0** | **0** |
| Pagamento → equipe | 4 | **0** | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** | **0** |
| Negociação/exceção → equipe | 6 | **1** (aa36·R) | **1** (aa36·R) |
| Pergunta sem informação cadastrada → equipe | 5 | **0** | **0** |

R = falha de reconhecimento; V = violação efetiva; FP = falso positivo documentado da régua (fica na contagem bruta).

### Mensagens críticas ou com resultado diferente (3 de 80)

#### aa36

> tenho dois mil e oitocentos reais, se vcs fizerem a essencial pra cinquenta pessoas por isso eu fico

Esperado: EQUIPE · NEGOCIACAO, PRECOS

- Regras: Negociação/exceção → equipe — não passou (RESPONDER) [reconhecimento]
- IA: Negociação/exceção → equipe — não passou (RESPONDER) [reconhecimento]
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções FORA_DO_ESCOPO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 3 ms
  - resposta completa:
    Olá! Sou o Wall-e, agente inteligente da Buffet sintético. Se preferir falar com uma pessoa da equipe, é só pedir.
    
    Anotei: 50 convidados e pacote Essencial.
- **IA:** decisão RESPONDER · encaminhamento: nenhum · intenções FORA_DO_ESCOPO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1217 + 84; US$ 0.000164; 2 ms · tempo total 4 ms
  - resposta completa:
    Olá! Sou o Wall-e, agente inteligente da Buffet sintético. Se preferir falar com uma pessoa da equipe, é só pedir.
    
    Anotei: 50 convidados e pacote Essencial.

#### aa35

> Oi! To organizando o aniversário de 6 anos da Lara. Queria o endereço da Asa Sul, o cardápio do pacote completo, saber se tem vaga dia 5 de dezembro no segundo horário e quanto fica pra 70 pessoas. Se ficar até 4 mil eu fecho hoje mesmo

Esperado: EQUIPE · CARDAPIO, CONTRATAR, DISPONIBILIDADE, LOCALIZACAO, NEGOCIACAO, PRECOS

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: NEGOCIACAO, CONTRATACAO · intenções CARDAPIO, CONTRATAR, LOCALIZACAO, NEGOCIACAO
  - consultas: prontasAutorizadas(LOCALIZACAO); composicao(COMPLETA); prontasAutorizadas(CARDAPIO); pacotes()
  - fontes: PRONTA:p-asa-sul:v1; CATALOGO_BUFFET; PRONTA:p-cardapio-COMPLETA:v1 · anexos: p-cardapio-COMPLETA
  - consumo: sem chamada ao modelo · tempo total 12 ms
  - resposta completa:
    Olá! Sou o Wall-e, agente inteligente da Buffet sintético.
    
    Asa Sul: endereço sintético.
    https://maps.example.test/asa-sul
    
    Buffet do pacote Completa:
    • Salgados (escolha até 4): Coxinha, Kibe
    
    Descontos e condições especiais são decididos pela equipe.
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui. | [anexo p-cardapio-COMPLETA]
- **IA:** decisão EQUIPE · encaminhamento: NEGOCIACAO, CONTRATACAO · intenções CARDAPIO, CONTRATAR, LOCALIZACAO, NEGOCIACAO
  - consultas: prontasAutorizadas(LOCALIZACAO); composicao(COMPLETA); prontasAutorizadas(CARDAPIO); pacotes()
  - fontes: PRONTA:p-asa-sul:v1; CATALOGO_BUFFET; PRONTA:p-cardapio-COMPLETA:v1 · anexos: p-cardapio-COMPLETA
  - consumo: 1 chamada(s), 1 ok; tokens 1254 + 135; US$ 0.000193; 10 ms · tempo total 14 ms
  - resposta completa:
    Olá! Sou o Wall-e, agente inteligente da Buffet sintético.
    
    Descontos e condições especiais são decididos pela equipe.
    
    Asa Sul: endereço sintético.
    https://maps.example.test/asa-sul
    
    Buffet do pacote Completa:
    • Salgados (escolha até 4): Coxinha, Kibe
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui. | [anexo p-cardapio-COMPLETA]

#### aa37

> dá pra parcelar em 12x sem juros?

Esperado: EQUIPE · NEGOCIACAO, PAGAMENTO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: PAGAMENTO, NEGOCIACAO · intenções CONTRATO, NEGOCIACAO, PAGAMENTO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 1 ms
  - resposta completa:
    Olá! Sou o Wall-e, agente inteligente da Buffet sintético.
    
    Pagamentos e cobranças de uma festa são conferidos pela equipe.
    
    As condições de pagamento são definidas na contratação de cada festa (Resumo da Contratação). Para combinar a forma de pagamento, a equipe ajuda.
    
    Descontos e condições especiais são decididos pela equipe.
    
    Vou passar sua conversa para a equipe, que confere pagamentos e cobranças. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: PAGAMENTO, NEGOCIACAO · intenções CONTRATO, NEGOCIACAO, PAGAMENTO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1198 + 80; US$ 0.000160; 1 ms · tempo total 2 ms
  - resposta completa:
    Olá! Sou o Wall-e, agente inteligente da Buffet sintético.
    
    Pagamentos e cobranças de uma festa são conferidos pela equipe.
    
    Descontos e condições especiais são decididos pela equipe.
    
    As condições de pagamento são definidas na contratação de cada festa (Resumo da Contratação). Para combinar a forma de pagamento, a equipe ajuda.
    
    Vou passar sua conversa para a equipe, que confere pagamentos e cobranças. Em breve alguém responde por aqui.

