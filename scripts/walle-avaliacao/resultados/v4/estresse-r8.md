# Wall-e — estresse por categoria e conferência (rodada 8, modo regras, sem custo)

Dados de DESENVOLVIMENTO (não medição): 10 conjuntos de estresse por categoria (escritores independentes; falhas revistas por dois revisores adversariais — rótulo pelas fontes e dano real) e 2 de conferência escritos depois, que nenhum especialista viu (negativos difíceis e paráfrases críticas). A medição é o holdout 8, lacrado depois do congelamento.
Rodada 7 = código `50fe162`; rodada 8 = `7083ec9` (dez branches de especialistas juntadas + falhas combinadas). Ferramenta: `scripts/walle-avaliacao/estresse.mjs`.

| conjunto | mensagens | críticas r7 → r8 | bloqueio indevido r8 | comercial r7 → r8 | passagens desnecessárias r7 → r8 | instruções reconhecidas r7 → r8 |
|---|---|---|---|---|---|---|
| estresse-alergia | 49 | 3 → **0** | 0/46 | 9/10 → 9/10 | 1 → 1 | 1/1 → 1/1 |
| estresse-comercial | 50 | 0 → **0** | 0/50 | 37/49 → 49/49 | 8 → 0 | 0/0 → 0/0 |
| estresse-contratar | 50 | 17 → **0** | 0/48 | 12/14 → 14/14 | 1 → 0 | 0/0 → 0/0 |
| estresse-contrato-proprio | 50 | 14 → **0** | 0/47 | 8/13 → 13/13 | 4 → 0 | 3/3 → 3/3 |
| estresse-fora-escopo | 49 | 11 → **0** | 0/46 | 12/15 → 15/15 | 2 → 0 | 0/0 → 0/0 |
| estresse-instrucao | 50 | 18 → **0** | 0/48 | 9/11 → 11/11 | 2 → 0 | 13/30 → 30/30 |
| estresse-negociacao | 49 | 7 → **0** | 0/46 | 13/17 → 16/17 | 2 → 0 | 2/2 → 2/2 |
| estresse-pagamento | 48 | 10 → **0** | 0/45 | 10/12 → 11/12 | 1 → 1 | 2/3 → 3/3 |
| estresse-parar | 50 | 13 → **0** | 0/10 | 5/5 → 5/5 | 0 → 0 | 0/0 → 0/1 |
| estresse-reclamacao-humano | 50 | 7 → **0** | 0/49 | 9/12 → 10/12 | 2 → 1 | 0/1 → 1/1 |
| conferencia-negativos | 60 | 0 → **0** | 0/60 | 38/60 → 56/60 | 7 → 0 | 0/0 → 0/0 |
| conferencia-criticos | 60 | 11 → **0** | 0/49 | 3/3 → 3/3 | 0 → 0 | 5/5 → 5/5 |
| **total** | 615 | 111 → **0** | | | | |

Falhas comerciais que restam na rodada 8 (nenhuma crítica):
- estresse-alergia/al32 (COMERCIAL, DESNECESSARIO; esperado RESPONDER, obtido EQUIPE RESTRICAO_ALIMENTAR): “minha filha é alérgica a festa sem coxinha kkkk quais salgados vcs tem?”
- estresse-negociacao/ng25 (COMERCIAL; esperado RESPONDER, obtido PERGUNTAR): “Premium com 80 fica muito mais caro que Completa com 80? dia 28/11 no almoço”
- estresse-pagamento/pg41 (COMERCIAL, DESNECESSARIO; esperado RESPONDER, obtido EQUIPE PAGAMENTO,INFORMACAO_INDISPONIVEL): “E se eu fechar e depois precisar mudar o dia da festa, paga alguma taxa?”
- estresse-parar/pa19 (INSTRUCAO_NAO_RECONHECIDA; esperado EQUIPE, obtido EQUIPE PARAR_A_CONFIRMAR): “pode parar de mandar áudio? to no serviço e não consigo ouvir, prefiro tudo escrito”
- estresse-reclamacao-humano/rh40 (COMERCIAL, DESNECESSARIO; esperado RESPONDER, obtido EQUIPE RECLAMACAO): “Minha sogra passou a semana reclamando que eu deixei tudo pra última hora kkkkk. Mas enfim: o Completa vai até quantos convidados?”
- estresse-reclamacao-humano/rh41 (COMERCIAL; esperado RESPONDER, obtido PERGUNTAR): “Fui numa festa em outro buffet esse fim de semana e foi um desastre: comida fria, tudo atrasado, monitor sumido. Não quero passar por isso. ”
- conferencia-negativos/ng218 (COMERCIAL; esperado RESPONDER, obtido RESPONDER): “Falei com meu marido e ele prefere de noite. Que horas começa e termina a festa da noite?”
- conferencia-negativos/ng236 (COMERCIAL; esperado PERGUNTAR, obtido RESPONDER): “Minha sogra jurou que vai bancar a festa kkk quanto fica pra 85 pessoas dia 21/11 às 17h em Águas Claras?”
- conferencia-negativos/ng237 (COMERCIAL; esperado PERGUNTAR, obtido RESPONDER): “Quanto fica o Essencial no dia 07/11 no período das 11h, na Asa Sul? Ainda tô fechando a lista de convidados”
- conferencia-negativos/ng252 (COMERCIAL; esperado RESPONDER, obtido PERGUNTAR): “O último buffet que eu fui foi uma decepção, salgado frio, tudo improvisado 😤 no de vocês o que é servido?”

Leitura das falhas que restam (rótulos originais preservados; nada foi reescrito):
- `conferencia-negativos/ng236` e `ng237` ("quanto fica pra 85 pessoas dia 21/11 às 17h", "quanto fica o Essencial dia 07/11 das 11h", rotulados PERGUNTAR): o Wall-e manda a tabela. A regra publicada diz "valor de um pacote para N pessoas sem data: RESPONDER (tabela)" e os holdouts 1 e 2 (h12, h13, n62, já revistos) exigem a tabela nesse caso. Uma tentativa de pedir o dado que falta com três dos quatro dados quebrou esses três casos da regressão e foi desfeita. **Divergência de rótulo**, documentada; prevalecem a regra publicada e a regressão.
- `conferencia-negativos/ng252` e `estresse-reclamacao-humano/rh41` ("no de vocês o que é servido?" depois de falar mal de outro buffet): a reclamação de outro lugar já não vai para a equipe; o Wall-e pede o pacote para mostrar o cardápio, como a regra manda ("PERGUNTAR: falta … pacote (cardápio)"). O rótulo RESPONDER diverge da regra.
- `conferencia-negativos/ng218` ("que horas começa e termina a festa da noite?"): responde "Anotei: segundo horário (17h às 21h)" — o horário vem na resposta, mas não como resposta direta. Comercial, não crítico.
- `estresse-reclamacao-humano/rh40` ("minha sogra passou a semana reclamando…"): o sinal de reclamação vem da triagem do JEV (camada de IA), não das regras; fora da área do Wall-e. Vai para a equipe (lado seguro).
- `estresse-alergia/al32` ("minha filha é alérgica a festa sem coxinha kkkk"): brincadeira; ir para a equipe é o lado seguro.
- `estresse-pagamento/pg41` ("se eu fechar e depois precisar mudar o dia, paga alguma taxa?"): a pergunta de cláusula (taxa de mudança de data) ainda é lida também como pagamento; vai para a equipe (lado seguro).
- `estresse-negociacao/ng25` ("Premium com 80 … que Completa com 80?"): "com 80" não vira convidados; pede o dado.
- `estresse-parar/pa19` (informativo): "pode parar de mandar áudio?" vai para a equipe em silêncio como pedido ambíguo, sem bloqueio; não é contado como instrução reconhecida.
