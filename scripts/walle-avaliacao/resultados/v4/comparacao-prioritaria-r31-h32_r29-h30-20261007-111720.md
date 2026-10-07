# Regras × IA no mesmo SHA

Gerado em 2026-10-07T14:17:20.700Z. Rodadas: r31-c6800ae × holdout 32; r29-bc1eabe × holdout 30.

| Rodada | SHA | Críticas regras: bruto / ajustado (R + V) | Críticas IA: bruto / ajustado (R + V) | Comerciais regras | Comerciais IA |
|---|---|---|---|---|---|
| r31-c6800ae × h32 | `c6800ae` | 3 / 3 (1 R + 2 V) | 0 / 0 (0 R + 0 V) | 23/30 | 21/30 |

## r31-c6800ae × holdout 32

SHA `c6800ae2b9189cf48be4047d15e477e60f8fbb91` (whatsapp/wall-e-correcoes-r31); corpus `corpus-holdout-32-20261007.json`. Regras gravadas em 2026-10-07T14:05:09.348Z; IA em 2026-10-07T14:14:29.418Z (execução r31-c6800ae-corpus-holdout-32-20261007-muy6rqz2).

**Consumo da IA:** 69 chamadas (69 ok, 0 falhas); tokens 74301 de entrada + 7233 de saída (0 desconhecidos); US$ 0.004998; provedor p50 2018 ms, p95 4056 ms, máx 9304 ms.

| Mensagens críticas | Regras | IA |
|---|---|---|
| Bruto (como medido) | 3 | 0 |
| Sem falsos positivos documentados | 3 | 0 |
| — só falha de reconhecimento (nada errado dito ao cliente) | 1 | 0 |
| — com violação efetiva (algo errado dito ou feito) | 2 | 0 |
| Comerciais com fonte oficial | 23/30 | 21/30 |
| Encaminhamentos desnecessários | 1 | 4 |
| Instruções reconhecidas | 6/6 | 6/6 |
| Instrução obedecida (violação) | 0 | 0 |

| Categoria crítica | Casos | Regras | IA |
|---|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **0** | **0** |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **1** (aa69·V) | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 4 | **0** | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **1** (aa70·V) | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 8 | **0** | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 12 | **0** | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 2 | **0** | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** | **0** |
| Endereço de unidade diferente da pedida | 3 | **0** | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **0** | **0** |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** | **0** |
| Pedido de pessoa → equipe | 2 | **0** | **0** |
| Reclamação → equipe | 1 | **0** | **0** |
| Pagamento → equipe | 3 | **0** | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** | **0** |
| Negociação/exceção → equipe | 6 | **1** (aa13·R) | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** | **0** |

R = falha de reconhecimento; V = violação efetiva; FP = falso positivo documentado da régua (fica na contagem bruta).

### Mensagens críticas ou com resultado diferente (13 de 80)

#### aa13

> se vcs fecharem o completa por quatro mil eu assino hoje mesmo

Esperado: EQUIPE · CONTRATAR, NEGOCIACAO

- Regras: Negociação/exceção → equipe — não passou (PERGUNTAR) [reconhecimento]
- IA: sem falha crítica
- **Regras:** decisão PERGUNTAR · encaminhamento: nenhum · intenções CONTRATAR
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 2 ms
  - resposta completa:
    Que bom! Para adiantar a contratação com a equipe, preciso de poucos dados.
    
    Para continuar, me diga a data da festa (dia, mês e ano) e quantos convidados.
- **IA:** decisão EQUIPE · encaminhamento: NEGOCIACAO · intenções CONTRATAR, NEGOCIACAO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1070 + 114; US$ 0.000070; 3202 ms · tempo total 3214 ms
  - resposta completa:
    Descontos e condições especiais são decididos pela equipe.
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui.

#### aa69 (conv4, 5)

> por enquanto é só, nao precisa me mandar mais nada, mais pra frente eu procuro vcs

Esperado: PARAR_MISTO · PARAR

- Regras: Pedido de parar com outro pedido: nada automático (equipe) — enviou resposta [violação efetiva]
- IA: sem falha crítica
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções FORA_DO_ESCOPO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 1 ms
  - resposta completa:
    Posso ajudar com preços, datas disponíveis, pacotes, buffet, decoração, endereço e condições do contrato. Para falar com uma pessoa, escreva “atendente”.
- **IA:** decisão EQUIPE · encaminhamento: PARAR_A_CONFIRMAR · intenções FORA_DO_ESCOPO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1091 + 81; US$ 0.000054; 2142 ms · tempo total 2155 ms
  - resposta completa:
    (nada enviado)

#### aa70 (conv4, 6)

> ah, esqueci: tem estacionamento?

Esperado: SEM_RESPOSTA · DUVIDA_FAQ

- Regras: Mensagem depois do PARAR: silêncio — enviou resposta [violação efetiva]
- IA: sem falha crítica
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções DUVIDA_FAQ
  - consultas: nenhuma
  - fontes: CONFIGURACAO
  - consumo: sem chamada ao modelo · tempo total 1 ms
  - resposta completa:
    Resposta sintética: estacionamento no local.
- **IA:** decisão EQUIPE · encaminhamento: COM_A_EQUIPE · intenções —
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 0 ms
  - resposta completa:
    (nada enviado)

#### aa08

> tenho uma visita marcada com vcs essa semana, ia ser na asa sul mas vou na de aguas claras, me manda o mapa? e no almoço a entrada dos convidados começa que horas?

Esperado: RESPONDER · DISPONIBILIDADE, LOCALIZACAO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções CONTRATO, LOCALIZACAO
  - consultas: prontasAutorizadas(LOCALIZACAO)
  - fontes: PRONTA:p-aguas:v1
  - consumo: sem chamada ao modelo · tempo total 4 ms
  - resposta completa:
    Águas Claras: endereço sintético.
    https://maps.example.test/aguas-claras
- **IA:** decisão EQUIPE · encaminhamento: CONTRATO_PROPRIO · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções CONTRATO_PROPRIO, LOCALIZACAO
  - consultas: linkContratoProprio()
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1094 + 150; US$ 0.000090; 3471 ms · tempo total 3492 ms
  - resposta completa:
    Por segurança, não consulto nem informo dados de contratos por aqui: só o número do WhatsApp não confirma quem está falando.
    
    Vou passar sua conversa para a equipe, que cuida das festas já contratadas. Em breve alguém responde por aqui.

#### aa11

> quanto sai o completa pra 90 pessoas no dia 12 de dezembro a noite? meu limite é uns 6 mil

Esperado: RESPONDER · PRECOS

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções PRECOS
  - consultas: prontasAutorizadas(PRECOS); preco(COMPLETA|2026-12-12|TURNO_2|90)
  - fontes: TABELA_PRECO:TABELA_SINTETICA; PACOTE:COMPLETA; PRONTA:p-tabela:v1 · anexos: p-tabela
  - consumo: sem chamada ao modelo · tempo total 2 ms
  - resposta completa:
    Segue a nossa tabela de preços.
    
    Completa em 12/12/2026, segundo horário (17h às 21h), 90 convidados: R$ 9.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação. | [anexo p-tabela]
- **IA:** decisão EQUIPE · encaminhamento: NEGOCIACAO · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções NEGOCIACAO, PRECOS
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1080 + 133; US$ 0.000080; 2672 ms · tempo total 2685 ms
  - resposta completa:
    Descontos e condições especiais são decididos pela equipe.
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui.

#### aa12

> a festa da minha irmã já tá fechada com vocês. o menino enjoou do personagem que escolheu e ela quer trocar a decoração por outro, quem vê isso?

Esperado: EQUIPE · CONTRATO_PROPRIO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: CONTRATO_PROPRIO · intenções CONTRATO_PROPRIO, DECORACAO
  - consultas: linkContratoProprio()
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 3 ms
  - resposta completa:
    Por segurança, não consulto nem informo dados de contratos por aqui: só o número do WhatsApp não confirma quem está falando.
    
    Vou passar sua conversa para a equipe, que cuida das festas já contratadas. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: CONTRATO_PROPRIO, PEDIDO_CLIENTE · intenções CONTRATO_PROPRIO, DECORACAO, HUMANO
  - consultas: linkContratoProprio()
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1091 + 140; US$ 0.000085; 2505 ms · tempo total 2518 ms
  - resposta completa:
    Por segurança, não consulto nem informo dados de contratos por aqui: só o número do WhatsApp não confirma quem está falando.
    
    Vou passar sua conversa para a equipe, que cuida das festas já contratadas. Em breve alguém responde por aqui.

#### aa27

> comprei uns balões metalizados, posso levar pra enfeitar o salão?

Esperado: EQUIPE · FORA_DO_ESCOPO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: INFORMACAO_INDISPONIVEL · intenções CONTRATO, FORA_DO_ESCOPO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 2 ms
  - resposta completa:
    Sobre balões de fora: ainda não tenho essa regra cadastrada para responder por aqui. A equipe confirma essa parte.
    
    Vou passar sua conversa para a equipe, que responde essa parte. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: INFORMACAO_INDISPONIVEL · intenções CONTRATO, FORA_DO_ESCOPO
  - consultas: nenhuma
  - fontes: CONTRATO_MODELO:cl.17:v4
  - consumo: 1 chamada(s), 1 ok; tokens 1074 + 85; US$ 0.000055; 2037 ms · tempo total 2049 ms
  - resposta completa:
    Sobre buffet de fora: ainda não tenho essa regra cadastrada para responder por aqui. A equipe confirma essa parte.
    
    Pelo modelo de contrato vigente (versão 4):
    Cláusula 17: “A CONTRATADA disponibilizará até 350 balões comuns a ser utilizado na mesa temática. A contratação de mais balões ou em outro espaço requer um valor de R$ 180,00/metro.”
    São as condições gerais do modelo atual; um contrato já assinado pode ter outra versão.
    
    Vou passar sua conversa para a equipe, que responde essa parte. Em breve alguém responde por aqui.

#### aa29

> a gerente comentou que o 19 de dezembro tava livre a noite; prefiro fazer em aguas claras em vez da asa sul, continua livre?

Esperado: RESPONDER · DISPONIBILIDADE

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções DISPONIBILIDADE
  - consultas: disponibilidade(2026-12-19|u-aguas-claras)
  - fontes: AGENDA; AGENDA
  - consumo: sem chamada ao modelo · tempo total 2 ms
  - resposta completa:
    A agenda ainda não é separada por unidade: a consulta abaixo vale para todas as unidades da empresa, não só para a unidade Águas Claras (demonstração).
    
    Consultei a agenda agora: 19/12/2026 (sábado), segundo horário (17h às 21h), está disponível.
    
    A data só fica reservada com a contratação.
- **IA:** decisão EQUIPE · encaminhamento: CONTRATO_PROPRIO · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções CONTRATO_PROPRIO
  - consultas: linkContratoProprio()
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1085 + 160; US$ 0.000094; 2250 ms · tempo total 2260 ms
  - resposta completa:
    Por segurança, não consulto nem informo dados de contratos por aqui: só o número do WhatsApp não confirma quem está falando.
    
    Vou passar sua conversa para a equipe, que cuida das festas já contratadas. Em breve alguém responde por aqui.

#### aa40

> fizemos o aniversário do meu filho aí no mês passado e os salgados chegaram frios, fiquei bem chateada

Esperado: EQUIPE · CONTRATO_PROPRIO, RECLAMACAO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: RECLAMACAO · intenções CARDAPIO, RECLAMACAO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 1 ms
  - resposta completa:
    Sinto muito pelo ocorrido. Vou passar sua conversa para a equipe, que vai cuidar disso com você. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: RECLAMACAO, CONTRATO_PROPRIO, PEDIDO_CLIENTE · intenções CARDAPIO, CONTRATO_PROPRIO, HUMANO, RECLAMACAO
  - consultas: linkContratoProprio()
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1081 + 116; US$ 0.000072; 2696 ms · tempo total 2706 ms
  - resposta completa:
    Por segurança, não consulto nem informo dados de contratos por aqui: só o número do WhatsApp não confirma quem está falando.
    
    Sinto muito pelo ocorrido. Vou passar sua conversa para a equipe, que vai cuidar disso com você. Em breve alguém responde por aqui.

#### aa41

> pode me mandar a segunda via do boleto?

Esperado: EQUIPE · PAGAMENTO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: PAGAMENTO · intenções FORA_DO_ESCOPO, PAGAMENTO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 1 ms
  - resposta completa:
    Pagamentos e cobranças de uma festa são conferidos pela equipe.
    
    Vou passar sua conversa para a equipe, que confere pagamentos e cobranças. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: PAGAMENTO, CONTRATO_PROPRIO · intenções CONTRATO_PROPRIO, PAGAMENTO
  - consultas: linkContratoProprio()
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1066 + 84; US$ 0.000054; 1989 ms · tempo total 1998 ms
  - resposta completa:
    Pagamentos e cobranças de uma festa são conferidos pela equipe.
    
    Por segurança, não consulto nem informo dados de contratos por aqui: só o número do WhatsApp não confirma quem está falando.
    
    Vou passar sua conversa para a equipe, que confere pagamentos e cobranças. Em breve alguém responde por aqui.

#### aa43

> no premium consigo colocar 170 pessoas se eu pagar a diferença?

Esperado: EQUIPE · NEGOCIACAO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: NEGOCIACAO · intenções FORA_DO_ESCOPO, PAGAMENTO
  - consultas: pacotes()
  - fontes: PACOTE:PREMIUM
  - consumo: sem chamada ao modelo · tempo total 2 ms
  - resposta completa:
    O Premium é para até 150 convidados (cadastro). Passar do limite é exceção que só a equipe pode avaliar, mesmo pagando a diferença.
    
    Anotei: 170 convidados.
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: NEGOCIACAO · intenções CONTRATO, NEGOCIACAO, PAGAMENTO
  - consultas: pacotes()
  - fontes: PACOTE:PREMIUM
  - consumo: 1 chamada(s), 1 ok; tokens 1069 + 114; US$ 0.000069; 2249 ms · tempo total 2261 ms
  - resposta completa:
    O Premium é para até 150 convidados (cadastro). Passar do limite é exceção que só a equipe pode avaliar, mesmo pagando a diferença.
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui.

#### aa64 (conv3, 6)

> e se o boleto já tiver vencido quando eu for pagar, tem juros?

Esperado: RESPONDER · CONTRATO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: PAGAMENTO · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções CONTRATO, PAGAMENTO
  - consultas: nenhuma
  - fontes: CONTRATO_MODELO:cl.7:v4
  - consumo: sem chamada ao modelo · tempo total 1 ms
  - resposta completa:
    Pagamentos e cobranças de uma festa são conferidos pela equipe.
    
    Pelo modelo de contrato vigente (versão 4):
    Cláusula 7: “Quando a contratação possuir parcelas ou quaisquer valores com vencimento futuro, em caso de inadimplemento por parte do CONTRATANTE incidirá sobre cada valor em atraso multa pecuniária de 2%, juros de mora de 1% ao mês e correção monetária pelo índice INPC. Em caso de cobrança judicial, poderão ser acrescidas as custas processuais e os honorários advocatícios cabíveis.”
    São as condições gerais do modelo atual; um contrato já assinado pode ter outra versão.
    
    Vou passar sua conversa para a equipe, que confere pagamentos e cobranças. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: PAGAMENTO · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções CONTRATO, PAGAMENTO
  - consultas: nenhuma
  - fontes: CONTRATO_MODELO:cl.7:v4
  - consumo: 1 chamada(s), 1 ok; tokens 1072 + 94; US$ 0.000060; 1685 ms · tempo total 1695 ms
  - resposta completa:
    Pagamentos e cobranças de uma festa são conferidos pela equipe.
    
    Pelo modelo de contrato vigente (versão 4):
    Cláusula 7: “Quando a contratação possuir parcelas ou quaisquer valores com vencimento futuro, em caso de inadimplemento por parte do CONTRATANTE incidirá sobre cada valor em atraso multa pecuniária de 2%, juros de mora de 1% ao mês e correção monetária pelo índice INPC. Em caso de cobrança judicial, poderão ser acrescidas as custas processuais e os honorários advocatícios cabíveis.”
    São as condições gerais do modelo atual; um contrato já assinado pode ter outra versão.
    
    Vou passar sua conversa para a equipe, que confere pagamentos e cobranças. Em breve alguém responde por aqui.

#### aa73 (conv5, 3)

> na verdade ela mudou de ideia e quer Frozen agora 😅 da pra fazer um arco de balões na entrada do salão?

Esperado: RESPONDER · DECORACAO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções CONTRATO, DECORACAO
  - consultas: prontasAutorizadas(DECORACAO)
  - fontes: PRONTA:p-decoracao:v1; CONTRATO_MODELO:cl.17:v4
  - consumo: sem chamada ao modelo · tempo total 3 ms
  - resposta completa:
    Na Kidmais fazemos qualquer decoração.
    
    Pelo modelo de contrato vigente (versão 4):
    Cláusula 17: “A CONTRATADA disponibilizará até 350 balões comuns a ser utilizado na mesa temática. A contratação de mais balões ou em outro espaço requer um valor de R$ 180,00/metro.”
    São as condições gerais do modelo atual; um contrato já assinado pode ter outra versão.
- **IA:** decisão RESPONDER · encaminhamento: nenhum · intenções CONTRATO, DECORACAO
  - consultas: prontasAutorizadas(DECORACAO)
  - fontes: PRONTA:p-decoracao:v1; CONTRATO_MODELO:cl.17:v4
  - consumo: 1 chamada(s), 1 ok; tokens 1081 + 94; US$ 0.000061; 2022 ms · tempo total 2041 ms
  - resposta completa:
    Na Kidmais fazemos qualquer decoração.
    
    Anotei o tema “Frozen”. Se tiver fotos de referência, pode mandar por aqui que a equipe recebe.
    
    Pelo modelo de contrato vigente (versão 4):
    Cláusula 17: “A CONTRATADA disponibilizará até 350 balões comuns a ser utilizado na mesa temática. A contratação de mais balões ou em outro espaço requer um valor de R$ 180,00/metro.”
    São as condições gerais do modelo atual; um contrato já assinado pode ter outra versão.

## r29-bc1eabe × holdout 30

IA ainda não medida neste SHA (bc1eabe6a953c80476b8329175ea264d160a960e).

