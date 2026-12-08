# Follow-up comercial do iA.Fest

Implementação e validação locais em 02/12/2026. Branch `codex/followup-comercial-20261202`, base `1f3ad9f8`.

## Uso

O Dashboard mostra a quantidade de mensagens aguardando resposta, retornos vencidos, retornos para hoje e propostas a retomar, contadas no banco com a mesma classificação da fila, sem carregar os cartões. Os links abrem as filas em Marketing. A mesma fila pode ser aberta em **Revisar follow-up comercial**, no Copiloto. A pessoa pode abrir a conversa ou o cartão, editar responsável e rascunho, salvar revisão, escolher a data do adiamento ou concluir. A ação atualiza o registro de Oportunidades e seu histórico: salvar a revisão de uma ação aberta registra, quando algo muda, quem revisou, a ação, a troca de responsável (pelo painel, da ação e do contato ou negociação; pelo MCP, só da ação, e o responsável do contato ou negociação não muda) e se o rascunho mudou, sem o texto. Com ação aberta, a fila mostra o responsável da ação, no painel (campo exibido e valor inicial do seletor) e no MCP; sem ação aberta, o do contato ou negociação. Esse responsável entra na versão do cartão: uma troca só da ação pelo MCP faz o painel aberto antes receber conflito ao salvar. O rascunho fica em campo próprio e a equipe continua responsável pelo atendimento.

A atribuição de campanha usa o histórico vigente do Marketing. O botão **Origem e campanha** abre o editor existente, inclusive a correção de atribuição com histórico. A consulta de negociação considera a herança da primeira origem do cliente segundo a regra do relatório.

## Critérios e dependências

- Trabalha com contatos abertos e negociações em etapa de proposta. O vínculo de WhatsApp vem da captura do Wall-e e acompanha o contato convertido com fechamento vinculado. Dados do canal dependem do ambiente e da integração. O acesso à conversa continua protegido pelo Atendimento.
- O rascunho do cartão e a ação vigente são compartilhados entre Marketing, Copiloto e MCP. O rascunho gravado tem até 1000 caracteres. No MCP, o assistente lê o rascunho com os dados ocultos, e essa cópia pode passar de 1000 porque cada marca é maior que o dado; devolvida como foi lida, ela é aceita e mantém o original. Um cartão sem rascunho (por exemplo, ação agendada antes da 148) aparece com rascunho nulo no MCP; devolver nulo mantém o cartão sem rascunho. A escrita exige capacidade de editar campanhas e contatos, plano e assinatura com escrita, usuário ativo e empresa comprovada. Leitura exige acesso de visualização. No consentimento do assistente, atualizar o follow-up só pode ser permitido junto com a consulta do follow-up; a tela e o servidor recusam a atualização sozinha. Responsável selecionável precisa de membership ativa e acesso ao Marketing. Uma negociação sem cliente precisa desse vínculo para registrar histórico.
- Oportunidades com retorno de WhatsApp, ligação ou cobrança agendado respeitam a data. Visitas e tarefas de enviar proposta continuam no funil. A fila considera promessas textuais explícitas, por exemplo “te retorno amanhã” e “me chame sexta-feira”. Vale a promessa mais recente com data válida: uma frase com data impossível (“me ligue dia 31/11/2026”) não ocupa o lugar de uma promessa válida anterior. Usa o dia da conversa em São Paulo. Quem diz a frase do compromisso decide: a promessa da equipe vale numa mensagem enviada, e o pedido do cliente (“me chame”, “pode me ligar”) vale numa mensagem recebida; outra frase da mesma mensagem não muda isso. Quando a frase fica ambígua, a equipe pode registrar a data no cartão.
- A janela inicial para mensagem sem resposta é de uma hora. Proposta sem data combinada fica devida após 48 horas, com evidência de envio pela equipe ou conclusão de “Enviar proposta”. Uma proposta em aprovação interna, por si só, não qualifica. Respostas, conclusão, bloqueio e anonimização afetam a seleção. Respostas dadas pelo aparelho dependem da captura de ecos na integração.
- Quem responde ao cliente: a mensagem da equipe (autor registrado ou eco do app do WhatsApp) sempre fecha a pendência; a resposta automática do Wall-e só conta enquanto a conversa está com o robô (IA), e com a conversa passada para humano (aguardando ou assumida) só a equipe fecha a pendência. Promessa e proposta exigem sempre mensagem da equipe. Limitação conhecida: a regra usa o estado atual da conversa, então, ao devolver a conversa ao robô, uma resposta antiga do Wall-e volta a contar.
- O cartão pode receber campanha já na entrada ou por atribuição manual. Depende de campanha da empresa e origem cadastrada. Conversas sem vínculo explícito não são associadas por semelhança de nome ou telefone. A análise de conversão por campanha é a próxima entrega.

## Canal MCP e banco

Os escopos opcionais `oportunidades:read` e `oportunidades:write` precisam de consentimento explícito. Atualizar exige ambos, com a capacidade atual da membership, concessão vigente e assinatura. A listagem é paginada. A escrita usa a versão lida e rejeita uma oportunidade alterada. Concessões existentes mantêm seus escopos. Os dois comandos são `iafest_listar_followup` e `iafest_atualizar_followup`. Cada cartão da listagem traz a fila classificada pelo banco (Propostas a retomar ou Follow-up). Nome, campanha e rascunho passam pelo mesmo ocultador de dados pessoais da conversão por campanha (`lib/integracoes/mcp/ocultar-texto-livre.ts`): e-mails e números de 8 dígitos ou mais escritos nesses textos são ocultados automaticamente, e por último a camada do Wall-e oculta o que reconhecer de nomes, endereço e nascimento, nas regras e limites da seção seguinte. Na atualização, o rascunho devolvido como foi lido mantém o original; um texto novo com marcas de dado oculto é recusado.

### Limite do ocultador (decisão de 07/12/2026, simplificada após o Astra r8)

O ocultador é proteção de melhor esforço sobre texto livre digitado pela própria equipe. Não é garantia de anonimização. Ocultar a mais é custo aceito. Depois de normalizar o texto (NFKC e remoção de caracteres invisíveis), valem só duas regras e uma exceção, nesta ordem:
1. E-mail: o token inteiro em volta de cada `@`, isto é, tudo o que não é espaço em branco dos dois lados, vira um só `[e-mail omitido]`. Nenhum `@` sai.
2. Números: toda sequência de grupos de dígitos (`\p{Nd}`, qualquer sistema de algarismos, misto inclusive) que some 8 dígitos ou mais vira um só `[número omitido]`. Dois grupos se unem quando entre eles há de 1 a 4 caracteres que não são letra (`\p{L}`) nem dígito (`\p{Nd}`). Qualquer outro caractere conta, inclusive espaço de qualquer tipo, quebra de linha, traço, pontuação, símbolo, `_` e `#`.
3. Única exceção: data civil completa e válida dd/mm/aaaa, ou com `-` ou `.` no lugar das duas barras, isolada, isto é, quando a sequência da regra 2 é exatamente a data. Data inexistente (31/11, 29/02 fora de ano bissexto, ano 0000: o calendário vai de 0001 a 9999) ou unida a outro grupo de dígitos é ocultada com a sequência inteira.

Camada adicional: o ocultador do Wall-e (nomes, endereço, nascimento) roda por último, como melhor esforço e sem garantia própria; o que ele deixar passar é limitação aceita. A camada adicional é repetida até estabilizar, com teto de 5 passadas. Ela só oculta a mais: uma data com rótulo de nascimento sai mesmo isolada, e um endereço pode levar junto um marcador vizinho.

Não há regra própria para telefone, CPF, CNPJ, RG, CEP, valor em reais, hora ou e-mail por extenso. Hora, dd/mm, quantidades e valores pequenos ficam à vista só porque têm menos de 8 dígitos. As regras são conferidas por um verificador independente da expressão de produção (`ocultar-texto-livre-bateria.test.ts`), sobre entradas aleatórias com semente fixa e sobre os casos das revisões.

Custos aceitos:
- valores a partir de R$ 100.000,00 são ocultados;
- um número curto vizinho de um número longo, a até 4 caracteres dele, é ocultado junto ("34567890 2 adultos" vira "[número omitido] adultos");
- o marcador não informa o tipo do dado;
- data inválida, unida a outro número ou em outro formato com 8 dígitos (aaaa-mm-dd) é ocultada.

Limitações conhecidas e aceitas, que não são defeito:
- número por extenso ou com letras no meio ("nove nove um dois...");
- grupos de dígitos separados por mais de 4 caracteres;
- ofuscação deliberada;
- e-mail sem `@`, inclusive por extenso ("ana arroba ...");
- dados em imagem ou áudio;
- nomes próprios que essa camada não reconhecer; a descrição de `oportunidades:read` já diz isso.

Migration candidata 148 acrescenta o rascunho e amplia os três CHECKs de escopos OAuth. O precheck, o postcheck e o rollback estão no repositório. Para desfazer o código, retornar à revisão anterior. O rollback do banco tem três fases, aplicadas uma depois da outra: a fase 1 instala as restrições do estado anterior sem varrer tabela; a fase 2 as valida sem bloquear escrita (emissão e renovação de token seguem); a fase 3 troca os CHECKs e remove a coluna, só no catálogo. Se houver linha com escopo de oportunidades ou rascunho gravado, a fase 2 recusa no comando que encontra a linha: as linhas são preservadas, as validações dos comandos anteriores permanecem confirmadas e é possível repetir a fase depois de decidir sobre essas linhas ou aplicar o arquivo de desistência, que devolve o estado da 148. A fase 3 confere, sob a trava, a expressão exata de cada restrição da fase 1 e recusa se alguma tiver sido trocada.

## Validação local

- PostgreSQL 18 descartável, modelo 148. Rotas e dados sintéticos cobriram as duas filas, mensagens e ecos, compromisso textual, opt-out, campanha, revisão pelo serviço do MCP e releitura pelo painel, versão antiga, adiamento, conclusão, outra empresa, perfil de leitura e rollback.
- Cliente MCP oficial com OAuth em loopback. A listagem distingue concessões de leitura das de leitura e escrita. As chamadas usam a empresa e o usuário da concessão.
- Componentes React renderizados com dados sintéticos. O teste cobre contadores, rascunho, links e controles de leitor e editor. Regressão estática V1 com 6.281 testes unitários e 103 testes adicionais aprovados, lint sem erros, TypeScript e build aprovados.
- Pendente revisão independente e homologação visual em navegador logado. A promoção, a migration em ambiente compartilhado e os envios a clientes ficaram fora da execução.
