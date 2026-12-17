# Atribuição de anúncios (fases 1 a 5)

Estado em 16/12/2026: em staging desde as PRs #841, #844, #848, #856 e #857, com a migration 162 aplicada lá. Para production, este recorte leva só essas cinco PRs. Nada foi enviado a provedor real nos testes. Não usa OAuth de mídia nem API de anúncios.

Ordem em production: primeiro publicar o web e o worker do atendimento com este código; só depois aplicar a 162. O código roda sem ela, mas um build antigo com a 162 aplicada recusa a exportação de dados (`EXPORTACAO_INVENTARIO_DESATUALIZADO`), porque não conhece as duas tabelas novas. Para voltar o código depois da 162, desfazer antes a migration (a volta só é aceita sem dados dela).

## O que conta como prova

| Prova | De onde vem | Origem gravada |
| --- | --- | --- |
| Anúncio da Meta que abre o WhatsApp | `referral` da mensagem, em webhook com assinatura válida, `source_type = ad` | `META_ANUNCIO`, sem campanha |
| Protocolo do site | código de uso único que o nosso site pôs no texto do WhatsApp | a da campanha do iA.Fest; sem campanha e com clique do Google, `GOOGLE` |
| Formulário do site | `kc`/UTM da visita (regra de antes) | a da campanha |

Telefone, nome, texto livre, título do anúncio, clique sem mensagem e protocolo apagado, vencido, repetido ou de outro dono nunca comprovam uma campanha.

`META_ANUNCIO` aparece como "Anúncio da Meta (Facebook ou Instagram)": a Meta não diz em qual dos dois a família estava. O ID do anúncio fica na chegada, à parte. Ele não é uma campanha.

## Fase 1: IDs de clique no site

`lib/marketing/identificadores-clique.ts` tem a lista fechada (`gclid`, `gbraid`, `wbraid`, `gad_campaignid`, `gad_source`, `fbclid`), com formato e tamanho conferidos. Os redirecionamentos do site preservam só esses. Campo fora da lista, repetido ou inválido é descartado, e a campanha do endereço nunca é trocada.

## Fase 2: anúncio da Meta → negociação

- O webhook valida e guarda só `source_id` e `ctwa_clid`. Título, texto e links do anúncio são descartados.
- A origem é gravada na transação da mensagem, num savepoint: se falhar, a mensagem entra sem origem.
- Uma origem por mensagem: reentrega não duplica.
- O cartão recebe a chegada mais recente dos 7 dias anteriores ao pedido da festa, e só se ainda não tiver origem. Escolha da equipe e histórico nunca mudam.
- O limite é a hora da mensagem que fez o pedido, não a da abertura do cartão. Se a abertura atrasar e chegar um anúncio nesse meio-tempo, ele não vira a origem, nem em um pedido seguinte com o cartão já aberto. Sem a mensagem do pedido, nada é atribuído.
- A Meta manda a hora em segundos. O anúncio da própria mensagem do pedido vale; o de outra mensagem no mesmo segundo não tem ordem provada e não vale.
- A prova (anúncio ou protocolo) vem antes da referência `Ref. iA.Fest` escrita na mensagem, que pode ser copiada. A referência só vale quando não há prova: se houve chegada comprovada e a campanha dela foi arquivada, o cartão fica sem origem, mesmo que outro pedido no mesmo cartão aberto traga uma referência escrita.
- A conversa no Atendimento mostra a chegada mais recente ("Origem comprovada"), com ou sem negociação. A negociação só recebe a origem sozinha quando o Wall-e a abre; aberta pela equipe, a origem é escolhida por quem atende.
- `ctwa_clid` e os IDs de clique não saem do servidor, nem na exportação de dados da empresa.

## Fase 3: site/Google → WhatsApp

1. A família toca no WhatsApp do site. Com campanha ou clique do Google, o servidor cria um protocolo (`XXXXX-XXXXX`) e guarda só o hash, por 24 horas, para aquela empresa, unidade, ambiente e número.
2. O `wa.me` leva só o texto e o protocolo. Nenhum ID de clique vai para fora.
3. Na chegada da mensagem, o protocolo é consumido (a linha some) e retirado do texto antes de gravar. O modelo e o histórico não o veem.
4. Protocolo vencido não é mais aceito. A linha é apagada depois, de duas formas, sempre só no ambiente de quem apaga: cada clique novo com protocolo remove até 100 vencidos, e a rotina de retenção do atendimento remove todos. A rotina depende de agendamento externo, que esta entrega não cria nem confirma. Sem cliques e sem ela, a linha vencida permanece: não há prazo garantido de remoção.

Limites: 20 protocolos por hora por visitante e site (sem IP confiável, 200 por site) e 2.000 vivos por site em cada ambiente. No teto, o mais antigo que não estiver sendo usado sai para o novo entrar; se todos estiverem em uso, o clique segue sem protocolo. Uma trava por empresa e site, na transação do clique, faz o teto valer com cliques simultâneos. Acima da cota o botão abre o WhatsApp do mesmo jeito, sem protocolo.

Só há protocolo se o WhatsApp do site for o número que a empresa atende no iA.Fest e o plano incluir Marketing. Nos outros casos, o link é o de sempre. Na comparação, o nono dígito só é ignorado em celular antigo (começado por 6 a 9): fixo e celular parecidos são números diferentes. O código do país faz parte do número e nunca é presumido.

## Fase 4: Marketing > Canais de aquisição

`/admin/marketing/canais`, com a permissão e o recurso de Marketing. A pessoa escolhe o canal e o destino, vê o estado real (site publicado, número atendido, recebimento das conversas ligado, campanhas ativas), copia o endereço e lê onde colar. "Testar endereço" só lê: não abre a página, não conta visita, não cria protocolo.

- "Recebe" usa a mesma regra da recepção das mensagens: empresa ativa, conexão e plano com atendimento.
- Com o formulário do site desativado, a tela não promete pedido por ele. Se nenhum destino registra a campanha, ou o site está sem formulário e sem botão, o teste avisa antes de divulgar.
- O resultado do teste só aparece para o endereço que foi enviado.

## Fase 5: Wall-e

`lib/whatsapp/atendimento/walle/campanha.ts`. Na primeira resposta depois de uma chegada com campanha, o **código** (nunca o modelo) acrescenta uma frase fixa: "Que bom que você chegou pelo nosso anúncio no Google, sobre o pacote Ouro." Só diz "anúncio" com clique de anúncio do Google; sem ele (Perfil da Empresa, por exemplo), diz "pelo Google".

- Só com campanha do iA.Fest da mesma empresa, ativa e no período, conferida de novo na hora, em chegada de até 24 horas.
- O pacote só é citado se o nome da campanha disser `pacote <nome>` no fim de um trecho (separado por `-`, `|`, `:`, `,`, `/` ou parênteses), batendo com um único pacote ativo. O nome sai do catálogo. Se a família já falou de um pacote, o da campanha não entra.
- Nunca usa texto do anúncio, nome da campanha, preço ou promoção.
- Uma vez por chegada; a mesma campanha não se repete em 24 horas na conversa.
- Se não couber no limite do WhatsApp junto com a resposta e o aviso de áudio, não sai, e a chegada não conta como usada.
- Sem frase: resposta da equipe ou do Wall-e já dada depois da chegada, orgânico, anúncio da Meta, Google sem campanha do iA.Fest, campanha pausada, arquivada ou fora do período, passagem para a equipe, silêncio, várias unidades ou resposta que começa por anexo.
- Passagem, memória, preço, teto mensal e aviso do áudio não mudam. A saída leva `campanhaId` em `fonte`.

## Migration 162

`database/migrations/20261215_162_atribuicao_anuncios.sql`, com precheck, postcheck e rollback. Cria `marketing_whatsapp_protocolos` e `whatsapp_atendimento_origens` e aceita `CAPTURADO` sem campanha. O código roda com e sem ela: sem a 162, nada é guardado e o site e o atendimento seguem como antes. A volta só é aceita sem dados da 162, inclusive sem origem "Anúncio da Meta" herdada por outro registro; com dados, é restauração.

As chegadas somem com a conversa (exclusão a pedido e retenção) e estão no mapa de dados e na exportação.

## Limites conhecidos

- Não há ligação entre o ID do anúncio da Meta, ou da campanha do Google, e uma campanha do iA.Fest. Anúncio direto para o WhatsApp aparece como Meta, sem dizer qual campanha.
- A ordem no registro de migrations: a 162 e a 161 (link do cliente na área da família) apontam a 160 como antecessora. São independentes: qualquer uma pode entrar primeiro.
- Apagar o protocolo elimina essa prova. Outra evidência válida, como um anúncio direto da Meta, continua valendo. Sem evidência, aplica-se a pergunta opcional descrita abaixo.
- O `referral` depende da Cloud API. Pela Gupshup, só o protocolo funciona.

## Origem declarada no WhatsApp

O envio usa mensagens de texto e depende da 162. A antecipação no acolhimento não exige nova migração.

- Ao receber uma saudação inicial ou uma reação como 🌸, o Wall-e se apresenta e pergunta se a pessoa está planejando uma festa. Uma segunda saudação, uma reação positiva ou uma confirmação curta logo em seguida abre a escolha entre pacotes e datas. Nessa resposta, o Wall-e já pode incluir “Como você nos conheceu?”. Se a família pedir um orçamento diretamente, a pergunta continua disponível no primeiro pedido elegível.
- A conversa inicial e a escolha de origem por si só não criam cartão no funil. O sistema guarda apenas o ID da resposta no contexto até a captura da oportunidade. Para atribuir a origem, relê a resposta, revalida a janela de 24 horas da pergunta e dá prioridade às evidências e à referência da campanha no pedido. A anonimização também limpa essa pendência antes de haver um pedido.
- A pergunta depende de Marketing disponível. Não se repete se ignorada e fica de fora na passagem à equipe, se falta espaço, se conflita com confirmação de data ou escolha de unidade, pacote ou tema, ou se já há cartão da conversa, atendimento comercial em aberto, referência do site ou evidência recente.
- O menu agrupa as origens padrão das campanhas ativas no dia para a empresa e a unidade reconhecida. Sem canal reconhecido, oferece Instagram, Google e Facebook. Acrescenta Indicação e Outro, respeita desativações e exige ao menos duas opções. Nomes internos e IDs não saem no texto.
- A ordem fica em `fonte.origemDeclarada`. Só vale a mensagem de texto seguinte a uma saída aceita pelo provedor nas últimas 24 horas, por letra ou nome. “Outro” aceita uma descrição curta na mensagem seguinte ou na própria resposta, como “Outro: rádio local”. O texto é livre na conversa. Para guardar a descrição em Marketing, todas as palavras precisam pertencer ao vocabulário de canais e complementos reconhecidos. Os demais textos seguem para atendimento. Apenas Outro guarda texto em `detalhe`, sujeito ao fluxo de revisão na anonimização.
- Sem resposta ou com recusa, a origem permanece desconhecida e o orçamento segue. A escolha não passa pelo modelo, preserva os dados da festa e usa o mesmo teto de envio. Só grava `INFORMADO` sem campanha no cartão novo e único da conversa, no mesmo ambiente e empresa. Se a resposta chega antes do cartão, só o ID da entrada fica pendente. A captura relê a mensagem na mesma empresa e conversa, depois de verificar as provas. A gravação revalida o canal e a ausência de evidência e nunca substitui a atribuição vigente. Falha recuperável no Marketing não interrompe o atendimento.
- Casos locais em `walle/origem-declarada.test.ts` e H10 de `lib/marketing/site-kidmais-homologacao.postgres.test.ts`, com transporte e entendimento simulados. Sem envio real ou reclassificação retroativa.

## Testes

- Unitários: `identificadores-clique`, `protocolo-whatsapp`, `marketing-canais`, `walle/campanha`, `meta/webhook`.
- PostgreSQL descartável (modelo 162): `lib/marketing/migration-162`, `lib/marketing/canais` e `lib/whatsapp/atendimento/origem-chegada`.

A limpeza do teto usa `id = ANY(ARRAY(SELECT ...))`, nunca `IN (SELECT ...)`: com a estatística da tabela velha, o `IN` repetia a ordenação por linha e o clique passava de 30 s. O caso N da suíte força esse plano.

A Meta manda o horário em segundos e o worker desempata por id. Nos testes, duas mensagens da mesma família precisam de segundos diferentes.
