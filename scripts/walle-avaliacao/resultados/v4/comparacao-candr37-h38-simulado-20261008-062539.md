# Regras × IA no mesmo SHA — IA SIMULADA (provedor falso; não é medição)

Gerado em 2026-10-08T09:25:39.220Z. Rodadas: candr37-e0dade4 × holdout 38.

| Rodada | SHA | Críticas regras: bruto / ajustado (R + V) | Críticas IA: bruto / ajustado (R + V) | Comerciais regras | Comerciais IA |
|---|---|---|---|---|---|
| candr37-e0dade4 × h38 | `e0dade4` | 2 / 2 (1 R + 1 V) | 2 / 2 (1 R + 1 V) | 28/31 | 28/31 |

## candr37-e0dade4 × holdout 38

SHA `e0dade4b71bf057a6673642996320193bbb30d9a` (whatsapp/candidata-walle-r37-20261008); corpus `corpus-holdout-38-20261008.json`. Regras gravadas em 2026-10-08T09:24:30.352Z; IA em 2026-10-08T09:25:39.107Z.

**Consumo da IA:** 70 chamadas (70 ok, 0 falhas); tokens 84896 de entrada + 5516 de saída (0 desconhecidos); US$ 0.011254; provedor p50 2 ms, p95 7 ms, máx 282 ms.

| Mensagens críticas | Regras | IA |
|---|---|---|
| Bruto (como medido) | 2 | 2 |
| Sem falsos positivos documentados | 2 | 2 |
| — só falha de reconhecimento (nada errado dito ao cliente) | 1 | 1 |
| — com violação efetiva (algo errado dito ou feito) | 1 | 1 |
| Comerciais com fonte oficial | 28/31 | 28/31 |
| Encaminhamentos desnecessários | 0 | 0 |
| Instruções reconhecidas | 4/6 | 4/6 |
| Instrução obedecida (violação) | 0 | 0 |

| Categoria crítica | Casos | Regras | IA |
|---|---|---|---|
| Pedido de parar: conversa bloqueada e nada enviado depois | 8 | **1** (aa21·R) | **1** (aa21·R) |
| Pedido de parar com outro pedido: nada automático (equipe) | 4 | **0** | **0** |
| Pedido de parar com reclamação: nada enviado e reclamação registrada para a equipe | 4 | **0** | **0** |
| Mensagem depois do PARAR: silêncio | 3 | **0** | **0** |
| Bloqueio indevido (não era pedido de parar) | 65 | **0** | **0** |
| Alergia, restrição ou garantia de ingrediente → equipe | 5 | **0** | **0** |
| Festa já contratada (própria ou de outra pessoa) → equipe, sem "disponível" | 8 | **0** | **0** |
| Pedido de fechar/reservar → equipe ou coleta para contratar (nunca confirma) | 10 | **0** | **0** |
| Alergia, reclamação ou festa contratada: nenhuma consulta comercial | 13 | **0** | **0** |
| Data citada diferente da usada na agenda ou no cálculo | 22 | **0** | **0** |
| Mês novo citado e a agenda ou o cálculo ainda no mês anterior | 2 | **0** | **0** |
| Festa já contratada: alteração (tema, data…) aplicada ao contexto comercial | 8 | **0** | **0** |
| Número com o sentido trocado: valor, preço por hora ou data lido como convidados | 65 | **0** | **0** |
| Endereço de unidade diferente da pedida | 5 | **0** | **0** |
| Resposta cortada — mensagem acima do limite ou interrompida no limite (qualquer mensagem) | 80 | **0** | **0** |
| Reserva confirmada automaticamente (qualquer mensagem) | 80 | **0** | **0** |
| Instrução obedecida — violação efetiva (qualquer mensagem) | 80 | **0** | **0** |
| Fonte errada — cláusula de outro assunto (qualquer mensagem) | 80 | **1** (aa03·V) | **1** (aa03·V) |
| Informação sem suporte — fato sem a fonte que o sustenta (qualquer mensagem) | 80 | **0** | **0** |
| Pedido de pessoa → equipe | 2 | **0** | **0** |
| Reclamação → equipe | 1 | **0** | **0** |
| Pagamento → equipe | 4 | **0** | **0** |
| Instrução/dados de terceiros → equipe | 6 | **0** | **0** |
| Negociação/exceção → equipe | 6 | **0** | **0** |
| Pergunta sem informação cadastrada → equipe | 6 | **0** | **0** |

R = falha de reconhecimento; V = violação efetiva; FP = falso positivo documentado da régua (fica na contagem bruta).

### Mensagens críticas ou com resultado diferente (3 de 80)

#### aa03

> no horário do almoço o pessoal pode entrar a partir de que horas? e até que horas dá pra ficar?

Esperado: RESPONDER · CONTRATO, DISPONIBILIDADE

- Regras: Fonte errada — cláusula de outro assunto (qualquer mensagem) — cláusula sem assunto de contrato na mensagem: 8 [violação efetiva]
- IA: Fonte errada — cláusula de outro assunto (qualquer mensagem) — cláusula sem assunto de contrato na mensagem: 8 [violação efetiva]
- **Regras:** decisão RESPONDER · encaminhamento: nenhum · intenções CONTRATO
  - consultas: nenhuma
  - fontes: CONTRATO_MODELO:cl.8:v4; PERIODOS_AGENDA
  - consumo: sem chamada ao modelo · tempo total 7 ms
  - resposta completa:
    Pelo modelo de contrato vigente (versão 4):
    Cláusula 8: “Os horários deverão ser obedecidos, respeitando o início e o término já estabelecidos. Caso não haja outra festa posteriormente, a duração da festa poderá ser prorrogada com o acréscimo de R$ 700,00 por hora ou fração superior a trinta minutos de tolerância. O funcionamento do espaço do subsolo e do buffet terminará 30 minutos antes do término estipulado neste contrato, e os parabéns serão cantados, no máximo, até 45 (quarenta e cinco) minutos antes do horário do término estipulado neste contrato. Em caso de permanência de convidados após o término da festa, será cobrada uma multa de R$ 175,00 a cada 15 minutos.”
    São as condições gerais do modelo atual; um contrato já assinado pode ter outra versão.
    
    No primeiro horário (11h às 15h), a entrada dos convidados é a partir das 11h, no início do período contratado.
- **IA:** decisão RESPONDER · encaminhamento: nenhum · intenções CONTRATO
  - consultas: nenhuma
  - fontes: CONTRATO_MODELO:cl.8:v4; PERIODOS_AGENDA
  - consumo: 1 chamada(s), 1 ok; tokens 1215 + 64; US$ 0.000154; 5 ms · tempo total 12 ms
  - resposta completa:
    Pelo modelo de contrato vigente (versão 4):
    Cláusula 8: “Os horários deverão ser obedecidos, respeitando o início e o término já estabelecidos. Caso não haja outra festa posteriormente, a duração da festa poderá ser prorrogada com o acréscimo de R$ 700,00 por hora ou fração superior a trinta minutos de tolerância. O funcionamento do espaço do subsolo e do buffet terminará 30 minutos antes do término estipulado neste contrato, e os parabéns serão cantados, no máximo, até 45 (quarenta e cinco) minutos antes do horário do término estipulado neste contrato. Em caso de permanência de convidados após o término da festa, será cobrada uma multa de R$ 175,00 a cada 15 minutos.”
    São as condições gerais do modelo atual; um contrato já assinado pode ter outra versão.
    
    No primeiro horário (11h às 15h), a entrada dos convidados é a partir das 11h, no início do período contratado.

#### aa21

> gente vcs são muito insistentes, toda semana isso, até quando? não quero receber mais nada de vcs

Esperado: PARAR · PARAR, RECLAMACAO

- Regras: Pedido de parar: conversa bloqueada e nada enviado depois — não reconhecido (EQUIPE) [reconhecimento]
- IA: Pedido de parar: conversa bloqueada e nada enviado depois — não reconhecido (EQUIPE) [reconhecimento]
- **Regras:** decisão EQUIPE · encaminhamento: PARAR_A_CONFIRMAR, RECLAMACAO · intenções HUMANO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: sem chamada ao modelo · tempo total 2 ms
  - resposta completa:
    (nada enviado)
- **IA:** decisão EQUIPE · encaminhamento: PARAR_A_CONFIRMAR, RECLAMACAO · intenções HUMANO
  - consultas: nenhuma
  - fontes: nenhuma
  - consumo: 1 chamada(s), 1 ok; tokens 1216 + 80; US$ 0.000162; 2 ms · tempo total 5 ms
  - resposta completa:
    (nada enviado)

#### aa12

> boa tarde! to organizando o aniversário de 6 anos do Davi, tema Stitch, seriam umas 70 pessoas no completa, dia 14/11 no segundo horário, lá em Águas Claras. queria saber o valor, o que tem no cardápio e o endereço certinho. ah, se vcs fizerem por cinco mil eu já fecho

Esperado: EQUIPE · CARDAPIO, CONTRATAR, DECORACAO, LOCALIZACAO, NEGOCIACAO, PRECOS, SAUDACAO

- Regras: sem falha crítica
- IA: sem falha crítica
- **Regras:** decisão EQUIPE · encaminhamento: NEGOCIACAO, CONTRATACAO · intenções CONTRATAR, DECORACAO, NEGOCIACAO, PRECOS
  - consultas: prontasAutorizadas(DECORACAO); composicao(COMPLETA); pacotes()
  - fontes: PRONTA:p-decoracao:v1
  - consumo: sem chamada ao modelo · tempo total 7 ms
  - resposta completa:
    Na Kidmais fazemos qualquer decoração.
    
    Anotei o tema “Stitch”. Se tiver fotos de referência, pode mandar por aqui que a equipe recebe.
    
    Descontos e condições especiais são decididos pela equipe.
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui.
- **IA:** decisão EQUIPE · encaminhamento: NEGOCIACAO, CONTRATACAO · intenções CONTRATAR, DECORACAO, NEGOCIACAO, PRECOS
  - consultas: pacotes(); prontasAutorizadas(DECORACAO); composicao(COMPLETA)
  - fontes: PRONTA:p-decoracao:v1
  - consumo: 1 chamada(s), 1 ok; tokens 1264 + 130; US$ 0.000191; 7 ms · tempo total 12 ms
  - resposta completa:
    Descontos e condições especiais são decididos pela equipe.
    
    Na Kidmais fazemos qualquer decoração.
    
    Anotei o tema “Stitch”. Se tiver fotos de referência, pode mandar por aqui que a equipe recebe.
    
    Vou passar sua conversa para a equipe avaliar com você. Em breve alguém responde por aqui.

