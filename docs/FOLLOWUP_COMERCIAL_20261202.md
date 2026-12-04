# Follow-up comercial do iA.Fest

Implementação e validação locais em 02/12/2026. Branch `codex/followup-comercial-20261202`, base `1f3ad9f8`.

## Uso

O Dashboard mostra a quantidade de mensagens aguardando resposta, retornos vencidos, retornos para hoje e propostas a retomar. Os links abrem as filas em Marketing. A mesma fila pode ser aberta em **Revisar follow-up comercial**, no Copiloto. A pessoa pode abrir a conversa ou o cartão, editar responsável e rascunho, salvar revisão, escolher a data do adiamento ou concluir. A ação atualiza o registro de Oportunidades e seu histórico. O rascunho fica em campo próprio e a equipe continua responsável pelo atendimento.

A atribuição de campanha usa o histórico vigente do Marketing. O botão **Origem e campanha** abre o editor existente, inclusive a correção de atribuição com histórico. A consulta de negociação considera a herança da primeira origem do cliente segundo a regra do relatório.

## Critérios e dependências

- Trabalha com contatos abertos e negociações em etapa de proposta. O vínculo de WhatsApp vem da captura do Wall-e e acompanha o contato convertido com fechamento vinculado. Dados do canal dependem do ambiente e da integração. O acesso à conversa continua protegido pelo Atendimento.
- O rascunho do cartão e a ação vigente são compartilhados entre Marketing, Copiloto e MCP. A escrita exige capacidade de editar campanhas e contatos, plano e assinatura com escrita, usuário ativo e empresa comprovada. Leitura exige acesso de visualização. Responsável selecionável precisa de membership ativa e acesso ao Marketing. Uma negociação sem cliente precisa desse vínculo para registrar histórico.
- Oportunidades com retorno de WhatsApp, ligação ou cobrança agendado respeitam a data. Visitas e tarefas de enviar proposta continuam no funil. A fila considera promessas textuais explícitas, por exemplo “te retorno amanhã” e “me chame sexta-feira”. Usa o dia da conversa em São Paulo. Quando a frase fica ambígua, a equipe pode registrar a data no cartão.
- A janela inicial para mensagem sem resposta é de uma hora. Proposta sem data combinada fica devida após 48 horas, com evidência de envio pela equipe ou conclusão de “Enviar proposta”. Uma proposta em aprovação interna, por si só, não qualifica. Respostas, conclusão, bloqueio e anonimização afetam a seleção. Respostas dadas pelo aparelho dependem da captura de ecos na integração.
- O cartão pode receber campanha já na entrada ou por atribuição manual. Depende de campanha da empresa e origem cadastrada. Conversas sem vínculo explícito não são associadas por semelhança de nome ou telefone. A análise de conversão por campanha é a próxima entrega.

## Canal MCP e banco

Os escopos opcionais `oportunidades:read` e `oportunidades:write` precisam de consentimento explícito. Atualizar exige ambos, com a capacidade atual da membership, concessão vigente e assinatura. A listagem é paginada. A escrita usa a versão lida e rejeita uma oportunidade alterada. Concessões existentes mantêm seus escopos. Os dois comandos são `iafest_listar_followup` e `iafest_atualizar_followup`. Cada cartão da listagem traz a fila classificada pelo banco (Propostas a retomar ou Follow-up). Nome, campanha e rascunho passam pelo mesmo ocultador de dados pessoais da conversão por campanha (`lib/integracoes/mcp/ocultar-texto-livre.ts`): telefone, e-mail, CPF, CNPJ e RG escritos nesses textos são ocultados automaticamente, mas a ocultação pode não reconhecer todos os formatos. Na atualização, o rascunho devolvido como foi lido mantém o original; um texto novo com marcas de dado oculto é recusado.

Migration candidata 148 acrescenta o rascunho e amplia os três CHECKs de escopos OAuth. O precheck, o postcheck e o rollback estão no repositório. Para desfazer o código, retornar à revisão anterior. O rollback do banco tem três fases, aplicadas uma depois da outra: a fase 1 instala as restrições do estado anterior sem varrer tabela; a fase 2 as valida sem bloquear escrita (emissão e renovação de token seguem); a fase 3 troca os CHECKs e remove a coluna, só no catálogo. Se houver linha com escopo de oportunidades ou rascunho gravado, a fase 2 recusa no comando que encontra a linha: as linhas são preservadas, as validações dos comandos anteriores permanecem confirmadas e é possível repetir a fase depois de decidir sobre essas linhas ou aplicar o arquivo de desistência, que devolve o estado da 148. A fase 3 confere, sob a trava, a expressão exata de cada restrição da fase 1 e recusa se alguma tiver sido trocada.

## Validação local

- PostgreSQL 18 descartável, modelo 148. Rotas e dados sintéticos cobriram as duas filas, mensagens e ecos, compromisso textual, opt-out, campanha, revisão pelo serviço do MCP e releitura pelo painel, versão antiga, adiamento, conclusão, outra empresa, perfil de leitura e rollback.
- Cliente MCP oficial com OAuth em loopback. A listagem distingue concessões de leitura das de leitura e escrita. As chamadas usam a empresa e o usuário da concessão.
- Componentes React renderizados com dados sintéticos. O teste cobre contadores, rascunho, links e controles de leitor e editor. Regressão estática V1 com 6.281 testes unitários e 103 testes adicionais aprovados, lint sem erros, TypeScript e build aprovados.
- Pendente revisão independente e homologação visual em navegador logado. A promoção, a migration em ambiente compartilhado e os envios a clientes ficaram fora da execução.
