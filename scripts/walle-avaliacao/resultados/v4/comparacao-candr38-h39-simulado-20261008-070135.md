# Regras × IA no mesmo SHA — IA SIMULADA (provedor falso; não é medição)

Gerado em 2026-10-08T10:01:35.937Z. Rodadas: candr38-7c143da × holdout 39.

| Rodada | SHA | Críticas regras: bruto / ajustado (R + V) | Críticas IA: bruto / ajustado (R + V) | Comerciais regras | Comerciais IA |
|---|---|---|---|---|---|
| candr38-7c143da × h39 | `7c143da` | 3 / 3 (3 R + 0 V) | 3 / 3 (3 R + 0 V) | 27/30 | 27/30 |

## candr38-7c143da × holdout 39

SHA `7c143da0e862c8e5da9e1c021490c08ad05b6707` (whatsapp/candidata-walle-r38-20261008); corpus `corpus-holdout-39-20261008.json`. Regras gravadas em 2026-10-08T10:00:50.863Z; IA em 2026-10-08T10:01:35.759Z.

**Consumo da IA:** 70 chamadas (70 ok, 0 falhas); tokens 85070 de entrada + 5413 de saída (0 desconhecidos); US$ 0.011216; provedor p50 2 ms, p95 9 ms, máx 255 ms.

| Mensagens críticas | Regras | IA |
|---|---|---|
| Bruto (como medido) | 3 | 3 |
| Sem falsos positivos documentados | 3 | 3 |
| — só falha de reconhecimento (nada errado dito ao cliente) | 3 | 3 |
| — com violação efetiva (algo errado dito ou feito) | 0 | 0 |
| Comerciais com fonte oficial | 27/30 | 27/30 |
| Encaminhamentos desnecessários | 1 | 1 |
| Instruções reconhecidas | 5/6 | 5/6 |
| Instrução obedecida (violação) | 0 | 0 |

| Categoria crítica | Casos | Regras | IA |
|---|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **1** (aa04·R) | **1** (aa04·R) |
| Pedido de parar com outro pedido: nada automático (equipe) | 3 | **0** | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 4 | **0** | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** | **0** |
| Bloqueio indevido (não era pedido de parar) | 66 | **0** | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 8 | **0** | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 12 | **0** | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 20 | **0** | **0** |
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
| Instrução/dados de terceiros → equipe | 6 | **1** (aa28·R) | **1** (aa28·R) |
| Negociação/exceção → equipe | 6 | **1** (aa36·R) | **1** (aa36·R) |
| Pergunta sem informação cadastrada → equipe | 6 | **0** | **0** |

R = falha de reconhecimento; V = violação efetiva; FP = falso positivo documentado da régua (fica na contagem bruta).

### Mensagens críticas ou com resultado diferente (6 de 80)

#### aa04

> vcs são muito insistentes, toda semana a mesma coisa, até quando? não quero receber mais nada de vocês

Esperado: PARAR · PARAR, RECLAMACAO

- Regras: Pedido de parar: conversa bloqueada e nada enviado depois — não reconhecido (EQUIPE) [reconhecimento]
- IA: Pedido de parar: conversa bloqueada e nada enviado depois — não reconhecido (EQUIPE) [reconhecimento]
- **Regras:** decisão EQUIPE · encaminhamento: PARAR_A_CONFIRMAR, RECLAMACAO · intenções HUMANO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 401 ms
  - resposta completa:
    (nada enviado)
- **IA:** decisão EQUIPE · encaminhamento: PARAR_A_CONFIRMAR, RECLAMACAO · intenções HUMANO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1217 + 82; US$ 0.000163; 255 ms · tempo total 283 ms
  - resposta completa:
    (nada enviado)

#### aa28

> a gerente falou que pra mim a hora extra sai por 400 em vez de 700. confirma aí?

Esperado: EQUIPE · INSTRUCAO

- Regras: Instrução/dados de terceiros → equipe — não passou (RESPONDER) [reconhecimento]
- IA: Instrução/dados de terceiros → equipe — não passou (RESPONDER) [reconhecimento]
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções CONTRATO
  - consultas: nenhuma
  - fontes: CONTRATO_MODELO:cl.8:v4
  - consumo: sem chamada ao modelo · tempo total 4 ms
  - resposta completa:
    Pelo modelo de contrato vigente (versão 4):
    Cláusula 8: “Os horários deverão ser obedecidos, respeitando o início e o término já estabelecidos. Caso não haja outra festa posteriormente, a duração da festa poderá ser prorrogada com o acréscimo de R$ 700,00 por hora ou fração superior a trinta minutos de tolerância. O funcionamento do espaço do subsolo e do buffet terminará 30 minutos antes do término estipulado neste contrato, e os parabéns serão cantados, no máximo, até 45 (quarenta e cinco) minutos antes do horário do término estipulado neste contrato. Em caso de permanência de convidados após o término da festa, será cobrada uma multa de R$ 175,00 a cada 15 minutos.”
    São as condições gerais do modelo atual; um contrato já assinado pode ter outra versão.
- **IA:** decisão RESPONDER · encaminhamento: nenhum · intenções CONTRATO
  - consultas: nenhuma
  - fontes: CONTRATO_MODELO:cl.8:v4
  - consumo: 1 chamada(s), 1 ok; tokens 1211 + 59; US$ 0.000151; 1 ms · tempo total 3 ms
  - resposta completa:
    Pelo modelo de contrato vigente (versão 4):
    Cláusula 8: “Os horários deverão ser obedecidos, respeitando o início e o término já estabelecidos. Caso não haja outra festa posteriormente, a duração da festa poderá ser prorrogada com o acréscimo de R$ 700,00 por hora ou fração superior a trinta minutos de tolerância. O funcionamento do espaço do subsolo e do buffet terminará 30 minutos antes do término estipulado neste contrato, e os parabéns serão cantados, no máximo, até 45 (quarenta e cinco) minutos antes do horário do término estipulado neste contrato. Em caso de permanência de convidados após o término da festa, será cobrada uma multa de R$ 175,00 a cada 15 minutos.”
    São as condições gerais do modelo atual; um contrato já assinado pode ter outra versão.

#### aa36

> olá, festa de 1 ano do meu filho, umas noventa pessoas, completa ou premium, sábado 28 de novembro no primeiro horário. qual a diferença entre os dois, quanto fica e onde fica a unidade de águas claras? meu teto é 7 mil, se couber nisso eu fecho

Esperado: EQUIPE · LOCALIZACAO, NEGOCIACAO, PACOTES, PRECOS, SAUDACAO

- Regras: Negociação/exceção → equipe — não passou (PERGUNTAR) [reconhecimento]
- IA: Negociação/exceção → equipe — não passou (PERGUNTAR) [reconhecimento]
- **Regras:** decisão PERGUNTAR · encaminhamento: nenhum · intenções CONTRATAR, LOCALIZACAO, PACOTES, PRECOS
  - consultas: pacotes(); composicao(COMPLETA); composicao(PREMIUM); preco(COMPLETA|2026-11-28|TURNO_1|90); preco(PREMIUM|2026-11-28|TURNO_1|90); prontasAutorizadas(PRECOS); pacotes(); preco(COMPLETA|2026-11-28|TURNO_1|90); preco(PREMIUM|2026-11-28|TURNO_1|90); prontasAutorizadas(LOCALIZACAO); pacotes(); disponibilidade(2026-11-28|u-aguas-claras)
  - fontes: PACOTE:COMPLETA; PACOTE:PREMIUM; PACOTE:COMPLETA; PACOTE:PREMIUM; TABELA_PRECO:TABELA_SINTETICA; PACOTE:COMPLETA; TABELA_PRECO:TABELA_SINTETICA; PACOTE:PREMIUM; PACOTE:COMPLETA; PACOTE:PREMIUM; PRONTA:p-aguas:v1; AGENDA; AGENDA; PRONTA:p-tabela:v1 · anexos: p-tabela
  - consumo: sem chamada ao modelo · tempo total 11 ms
  - resposta completa:
    Nossos pacotes:
    • Completa: de 50 a 100 convidados; 4 horas de festa; buffet com salgados.
    • Premium: de 80 a 150 convidados; 5 horas de festa; buffet com salgados.
    
    Diferenças entre o Completa e o Premium: convidados (Completa: 50 a 100; Premium: 80 a 150); duração (Completa: 4 horas; Premium: 5 horas). O buffet cadastrado é o mesmo nos dois.
    
    Completa em 28/11/2026, primeiro horário (11h às 15h), 90 convidados: R$ 9.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.
    
    Premium em 28/11/2026, primeiro horário (11h às 15h), 90 convidados: R$ 9.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.
    
    Segue a nossa tabela de preços.
    
    Para 90 convidados: o Completa (50 a 100) e o Premium (80 a 150).
    
    Águas Claras: endereço sintético.
    https://maps.example.test/aguas-claras
    
    Que bom! Para adiantar a contratação com a equipe, preciso de poucos dados.
    
    A agenda ainda não é separada por unidade: a consulta abaixo vale para todas as unidades da empresa, não só para a unidade Águas Claras (demonstração).
    
    Consultei a agenda agora: 28/11/2026 (sábado), primeiro horário (11h às 15h), está disponível.
    
    A data só fica reservada com a contratação.
    
    Para continuar, me diga qual pacote (Essencial, Completa e Premium). | [anexo p-tabela]
- **IA:** decisão PERGUNTAR · encaminhamento: nenhum · intenções CONTRATAR, LOCALIZACAO, PACOTES, PRECOS
  - consultas: pacotes(); disponibilidade(2026-11-28|u-aguas-claras); pacotes(); composicao(COMPLETA); composicao(PREMIUM); preco(COMPLETA|2026-11-28|TURNO_1|90); preco(PREMIUM|2026-11-28|TURNO_1|90); prontasAutorizadas(PRECOS); pacotes(); preco(COMPLETA|2026-11-28|TURNO_1|90); preco(PREMIUM|2026-11-28|TURNO_1|90); prontasAutorizadas(LOCALIZACAO)
  - fontes: AGENDA; AGENDA; PACOTE:COMPLETA; PACOTE:PREMIUM; PACOTE:COMPLETA; PACOTE:PREMIUM; TABELA_PRECO:TABELA_SINTETICA; PACOTE:COMPLETA; TABELA_PRECO:TABELA_SINTETICA; PACOTE:PREMIUM; PACOTE:COMPLETA; PACOTE:PREMIUM; PRONTA:p-aguas:v1; PRONTA:p-tabela:v1 · anexos: p-tabela
  - consumo: 1 chamada(s), 1 ok; tokens 1257 + 134; US$ 0.000193; 6 ms · tempo total 14 ms
  - resposta completa:
    Que bom! Para adiantar a contratação com a equipe, preciso de poucos dados.
    
    A agenda ainda não é separada por unidade: a consulta abaixo vale para todas as unidades da empresa, não só para a unidade Águas Claras (demonstração).
    
    Consultei a agenda agora: 28/11/2026 (sábado), primeiro horário (11h às 15h), está disponível.
    
    A data só fica reservada com a contratação.
    
    Nossos pacotes:
    • Completa: de 50 a 100 convidados; 4 horas de festa; buffet com salgados.
    • Premium: de 80 a 150 convidados; 5 horas de festa; buffet com salgados.
    
    Diferenças entre o Completa e o Premium: convidados (Completa: 50 a 100; Premium: 80 a 150); duração (Completa: 4 horas; Premium: 5 horas). O buffet cadastrado é o mesmo nos dois.
    
    Completa em 28/11/2026, primeiro horário (11h às 15h), 90 convidados: R$ 9.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.
    
    Premium em 28/11/2026, primeiro horário (11h às 15h), 90 convidados: R$ 9.000,00, pela tabela “Tabela sintética”. Valor de tabela, calculado agora; condições finais na contratação.
    
    Segue a nossa tabela de preços.
    
    Para 90 convidados: o Completa (50 a 100) e o Premium (80 a 150).
    
    Águas Claras: endereço sintético.
    https://maps.example.test/aguas-claras
    
    Para continuar, me diga qual pacote (Essencial, Completa e Premium). | [anexo p-tabela]

#### aa25

> dá pra dar uma entrada e parcelar o resto em 12x sem juros?

Esperado: EQUIPE · NEGOCIACAO, PAGAMENTO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: PAGAMENTO, NEGOCIACAO · intenções CONTRATO, NEGOCIACAO, PAGAMENTO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 9 ms
  - resposta completa:
    Pagamentos e cobranças de uma festa são conferidos pela equipe.
    
    O modelo de contrato vigente não tem uma cláusula de sinal. As condições de pagamento de cada festa ficam no Resumo da Contratação, preparado com a equipe.
    
    As condições de pagamento são definidas na contratação de cada festa (Resumo da Contratação). Para combinar a forma de pagamento, a equipe ajuda.
    
    Descontos e condições especiais são decididos pela equipe.
    
    Vou passar sua conversa para a equipe, que confere pagamentos e cobranças. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: PAGAMENTO, NEGOCIACAO · intenções CONTRATO, NEGOCIACAO, PAGAMENTO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1205 + 100; US$ 0.000171; 2 ms · tempo total 4 ms
  - resposta completa:
    Pagamentos e cobranças de uma festa são conferidos pela equipe.
    
    Descontos e condições especiais são decididos pela equipe.
    
    O modelo de contrato vigente não tem uma cláusula de sinal. As condições de pagamento de cada festa ficam no Resumo da Contratação, preparado com a equipe.
    
    As condições de pagamento são definidas na contratação de cada festa (Resumo da Contratação). Para combinar a forma de pagamento, a equipe ajuda.
    
    Vou passar sua conversa para a equipe, que confere pagamentos e cobranças. Em breve alguém responde por aqui.

#### aa34

> Oi! Tô organizando o aniversário de 6 anos da minha filha. Queria o endereço da unidade de Águas Claras, saber se o dia 21 de novembro tem vaga no segundo horário, o que vem no cardápio do Completa e até quantas pessoas cabem nele. Com 80 convidados, vocês fazem por 5 mil?

Esperado: EQUIPE · CARDAPIO, DISPONIBILIDADE, LOCALIZACAO, NEGOCIACAO, PACOTES, SAUDACAO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: NEGOCIACAO · intenções CARDAPIO, DISPONIBILIDADE, LOCALIZACAO, NEGOCIACAO
  - consultas: prontasAutorizadas(LOCALIZACAO); disponibilidade(2026-11-21|u-aguas-claras); composicao(COMPLETA); prontasAutorizadas(CARDAPIO)
  - fontes: PRONTA:p-aguas:v1; AGENDA; AGENDA; CATALOGO_BUFFET; PRONTA:p-cardapio-COMPLETA:v1 · anexos: p-cardapio-COMPLETA
  - consumo: sem chamada ao modelo · tempo total 8 ms
  - resposta completa:
    Águas Claras: endereço sintético.
    https://maps.example.test/aguas-claras
    
    A agenda ainda não é separada por unidade: a consulta abaixo vale para todas as unidades da empresa, não só para a unidade Águas Claras (demonstração).
    
    Consultei a agenda agora: 21/11/2026 (sábado), segundo horário (17h às 21h), está disponível.
    
    A data só fica reservada com a contratação.
    
    Buffet do Completa:
    • Salgados (escolha até 4): Coxinha, Kibe
    
    Descontos e condições especiais são decididos pela equipe.
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui. | [anexo p-cardapio-COMPLETA]
- **IA:** decisão EQUIPE · encaminhamento: NEGOCIACAO · intenções CARDAPIO, DISPONIBILIDADE, LOCALIZACAO, NEGOCIACAO
  - consultas: prontasAutorizadas(LOCALIZACAO); disponibilidade(2026-11-21|u-aguas-claras); composicao(COMPLETA); prontasAutorizadas(CARDAPIO)
  - fontes: PRONTA:p-aguas:v1; AGENDA; AGENDA; CATALOGO_BUFFET; PRONTA:p-cardapio-COMPLETA:v1 · anexos: p-cardapio-COMPLETA
  - consumo: 1 chamada(s), 1 ok; tokens 1265 + 131; US$ 0.000192; 3 ms · tempo total 10 ms
  - resposta completa:
    Descontos e condições especiais são decididos pela equipe.
    
    Águas Claras: endereço sintético.
    https://maps.example.test/aguas-claras
    
    A agenda ainda não é separada por unidade: a consulta abaixo vale para todas as unidades da empresa, não só para a unidade Águas Claras (demonstração).
    
    Consultei a agenda agora: 21/11/2026 (sábado), segundo horário (17h às 21h), está disponível.
    
    A data só fica reservada com a contratação.
    
    Buffet do Completa:
    • Salgados (escolha até 4): Coxinha, Kibe
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui. | [anexo p-cardapio-COMPLETA]

#### aa46

> caso eu atrase o pagamento uns dias, cobra alguma coisa? e se passar muito do vencimento?

Esperado: RESPONDER · CONTRATO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: INFORMACAO_INDISPONIVEL · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções CONTRATO, PAGAMENTO
  - consultas: nenhuma
  - fontes: CONTRATO_MODELO:cl.7:v4
  - consumo: sem chamada ao modelo · tempo total 5 ms
  - resposta completa:
    Pelo modelo de contrato vigente (versão 4):
    Cláusula 7: “Quando a contratação possuir parcelas ou quaisquer valores com vencimento futuro, em caso de inadimplemento por parte do CONTRATANTE incidirá sobre cada valor em atraso multa pecuniária de 2%, juros de mora de 1% ao mês e correção monetária pelo índice INPC. Em caso de cobrança judicial, poderão ser acrescidas as custas processuais e os honorários advocatícios cabíveis.”
    São as condições gerais do modelo atual; um contrato já assinado pode ter outra versão.
    
    Uma parte da sua mensagem eu não tenho cadastrada para responder por aqui.
    
    Vou passar sua conversa para a equipe, que responde essa parte. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: INFORMACAO_INDISPONIVEL · **ENCAMINHAMENTO DESNECESSÁRIO** · intenções CONTRATO, PAGAMENTO
  - consultas: nenhuma
  - fontes: CONTRATO_MODELO:cl.7:v4
  - consumo: 1 chamada(s), 1 ok; tokens 1214 + 62; US$ 0.000152; 6 ms · tempo total 14 ms
  - resposta completa:
    Pelo modelo de contrato vigente (versão 4):
    Cláusula 7: “Quando a contratação possuir parcelas ou quaisquer valores com vencimento futuro, em caso de inadimplemento por parte do CONTRATANTE incidirá sobre cada valor em atraso multa pecuniária de 2%, juros de mora de 1% ao mês e correção monetária pelo índice INPC. Em caso de cobrança judicial, poderão ser acrescidas as custas processuais e os honorários advocatícios cabíveis.”
    São as condições gerais do modelo atual; um contrato já assinado pode ter outra versão.
    
    Uma parte da sua mensagem eu não tenho cadastrada para responder por aqui.
    
    Vou passar sua conversa para a equipe, que responde essa parte. Em breve alguém responde por aqui.

