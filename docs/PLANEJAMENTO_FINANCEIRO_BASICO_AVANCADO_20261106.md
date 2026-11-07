# Evolução do financeiro básico e avançado — planejamento de 06/11/2026

**Estado: rev. 3.2 de 06/11/2026 — D-FIN-1 a D-FIN-13 decididas por Felipe. Parecer do Astra: P0.1 aprovado; P1 a P4 aprovados com ressalvas (rev. 3.1); P5 aprovada com ressalvas (rev. 3.2). Todos os recortes podem ter autorização pedida, na ordem de E; nenhum foi autorizado. Nenhuma implementação ou homologação nova de escrita.** O que mudou está em [Revisão 2](#revisão-2--06112026), [Revisão 3](#revisão-3--06112026), [Revisão 3.1](#revisão-31--06112026) e [Revisão 3.2](#revisão-32--06112026). Pedido de Felipe: analisar a staging atual, reaproveitar o financeiro existente e planejar a separação por plano. Esta tarefa autoriza documentação e leitura; não autoriza alteração de permissões, SQL, migrations, contratação, commit, push ou deploy. Regras: [política operacional](OPERACAO_AGENTES.md).

## Base e método

- Repositório `felipemenegaz-debug/kidmais-manager`. `git ls-remote` e fetch específico confirmaram `origin/staging = 3c7ba59a702985453921adfc93312b4f2a168274` nesta análise. O delta sobre `6e9018bf50e8e5ffaa72519f3a69522f50b89de1` altera somente `conhecimento/assistentes-externos.md`, `conhecimento/manifesto.json` e seu teste; financeiro, gates e política operacional são iguais.
- Render consultado por metadados: workspace `tea-daidbj95efls73d2bcf0`, serviço de homologação `srv-daif418ae00c73e8k2gg`, branch staging, auto-deploy OFF. Deploy observado LIVE `dep-dbn2b6u1egvs73fnk2tg`, commit `6e9018bf`, finalizado em 06/11 às 16:22 de Brasília. Branch remota e versão publicada são evidências distintas.
- Navegador com sessão existente: leitura de Contas a receber, Contas a pagar, Fluxo de caixa (mês atual e anterior) e Relatórios. Nenhuma baixa, criação, edição, geração de IA ou exportação foi executada. O assistente de configuração da agenda apareceu sobre as telas e foi preservado; a inspeção não equivale a QA completo da interação.
- Checkout documental próprio: `D:/glass/KidMais Manager/kidmais-manager-planejamento-financeiro-20261106`, branch `codex/planejamento-financeiro-20261106`, base `3c7ba59a`. Nenhum arquivo executável alterado. A frente `codex/planos-sem-implantacao-20261106` permanece separada.
- Fontes do vault: `Financeiro_V1`, `V1 - PostgreSQL`, `Planos iA.Fest benchmark e proposta 20261101`, `Avaliacao comercial e prontidao de venda 20261102`, regras dos agentes e índices. Fontes históricas não substituem leitura do código atual.
- Atualização da rev. 2: `git ls-remote` em 06/11, ~21:00 UTC, indicou `origin/staging = 3dbeeb2e19ad97da80e33759a84f403983e81111`; o Render mostrou o mesmo commit LIVE (`dep-dbn3japsrm7s73d9al7g`). O delta sobre `3c7ba59a` altera só o Wall-e; financeiro e gates são iguais. As linhas citadas nos itens 9 a 18 de A.1 são de `3dbeeb2e`. Este checkout continua na base `3c7ba59a`. Reconferir a base antes de implementar.
- Atualização da rev. 3: o `git ls-remote` agora indica `origin/staging = 308dba9b356e`. Segundo o parecer do Astra, o delta sobre `3dbeeb2e` altera só o envio de OTP; não foi reconferido arquivo a arquivo nesta rodada. As linhas citadas na rev. 3 foram lidas no clone de `3dbeeb2e`. Versão implantada não consultada.

Preços e limites dados por Felipe: **Essencial R$197/3 usuários; Profissional R$397/10; Premium R$697/ilimitados. Implantação gratuita em todos os planos e ciclos é decisão confirmada.** Preços, descontos, checkout e vitrine ficam na outra frente. A grade financeira abaixo foi aprovada por Felipe em 06/11, sem entrevista nem piloto. Isso não autoriza implementação.

## A. Inventário: existente, publicado, observado e homologado

| Capacidade | Implementação existente na base | Evidência em staging / limite |
|---|---|---|
| Contas a receber de contratos | Parcelas, recebimentos, alocações; baixa parcial/total, taxa, status derivado e idempotência. Serviço `baixarRecebimentoNoTenant` usa o executor do tenant e auditoria na mesma transação. | Tela carregou com parcelas pagas e uma futura em aberto. Isso prova leitura atual, não uma nova baixa nem todos os casos de pagamento. |
| Entradas avulsas | `financeiro_entradas_manuais`, criação já recebida ou a receber, festa opcional, taxa se recebida. | Código presente. **Ciclo incompleto:** `prepararBaixa` rejeita origem manual e a UI não oferece Registrar para ela. Não prometer baixa posterior/parcial/estorno de entrada manual como pronta. |
| Contas a pagar | Categorias, fornecedor, vencimento, competência opcional, festa, criação, edição, cancelamento e pagamentos parciais/totais; locks e idempotência de saída. | Tela carregou sem contas na empresa observada. Escrita não exercitada. API tem editar/cancelar; tabela atual oferece Registrar, não demonstra a jornada completa de edição/cancelamento. |
| Recorrência | Criação mensal materializa 12 contas; `estenderRecorrencia` amplia até 24. Unicidade por série/vencimento. | Serviço e teste PostgreSQL existentes. Extensão localizada apenas no serviço/testes, sem API/tela de extensão identificada. Não há cron nem geração infinita. |
| Fluxo de caixa | Saldo inicial por movimentos anteriores; entradas líquidas e saídas realizadas; saldo final e linhas previstas separadas. | Mês atual carregou; mês anterior exibiu movimento realizado e saldo coerente aritmeticamente. Nenhuma despesa no conjunto observado. Previsões têm `saldo: null` e não movimentam a curva. |
| Visão geral / Dashboard | Recebido no mês, total aberto a receber/pagar, atraso, `saldoPrevistoCentavos`. | Código presente e leitura comercial anterior registrada. Fórmula atual não equivale a caixa acumulado futuro; ver A.1. |
| Relatórios / margem | Faturamento por data do evento, recebido por data de recebimento, vencimentos por período, categorias, pacotes, formas, taxas, margem estimada e resultado de caixa por festa. | Relatórios carregaram e seção Margem por festa está presente, vazia no mês consultado. Margem com custos, taxas e devoluções exige massa e prova próprias. **Não reconstruir o relatório ou a margem.** |
| Pagamentos: estornos/devoluções | `pagamento_estornos`, `pagamento_devolucoes`, alocações, reservas e tratamentos contratuais, serviços e UI de contrato. | Existência comprovada no código; integração desses movimentos na consolidação gerencial ainda precisa ajuste/prova. Não confundir com inexistência de estorno no produto. |
| Gate por plano | `FINANCEIRO_COMPLETO` restringe pagar, caixa e relatórios a Pro/Premium; festa, painel, menu e IA também usam o gate. Receber/Pix ficam nos três. | Testes locais históricos documentados. Matriz paga de staging da tentativa 2 de 10/10 foi **não executada** por parada Fundador S4; pacote de rodada 3 está “pronto para aprovação, não executado”. Não chamar roteiro com coluna “Aceite PASS” de resultado PASS. |
| Exportação | Exportação avulsa e pacote verificável; entidades financeiras incluem pagar, saídas, recorrências, entradas, estornos, devoluções e auditoria. Gestão e guarda própria de tenant; exceção delimitada para empresa suspensa. | Código/documentação presentes; não exportado nesta tarefa. O gate comercial não deve bloquear portabilidade já existente. |
| IA / MCP | Copiloto cria conta após revisão/confirmação; compara recebimentos e indica navegação. MCP externo oferece recebíveis agregados atuais (`financeiro:read`). | Não invocados nesta análise. O escopo MCP atual não concede pagar, projeção nem margem; acesso ao Copiloto/franquia é outra condição. |

### A.1. Ajustes e lacunas concretas, sem alegação de reprodução em banco

1. `lib/financeiro/servico.ts:330` calcula `recebido no mês + todo aberto a receber − todo aberto a pagar`. Não inclui saldo anterior nem desconta pagamentos já realizados; o parâmetro `pagoMesCentavos` é devolvido, não subtraído. O comentário de mês calendário em `FINANCEIRO_V1.md` não descreve o alcance dos abertos. **Não reutilizar esse KPI como saldo realizado ou projetado.** Retirar na futura entrega (ver B).
2. `fluxoCaixa`/`saldoCaixaAte`/`recebidoNoPeriodo` consolidam recebimentos CONFIRMADO, entradas manuais e saídas, mas não incorporam explicitamente `pagamento_estornos` e `pagamento_devolucoes`; a consulta de recebíveis soma alocações confirmadas sem os abatimentos do motor de pagamentos. O financeiro contratual já considera essas estruturas. **Reconciliar as leituras; não criar uma segunda fonte de pagamentos.** É constatação estática, não medição de erro nos dados da staging.
3. `cancelarConta` recusa conta com pagamento e orienta estornar, mas não foi localizado fluxo de reversão de `financeiro_saidas` na API/tela examinada. Planejar correção auditada de baixa de despesa. Nunca remover pagamentos para permitir cancelamento.
4. Entradas manuais abertas precisam de ciclo próprio de liquidação/correção, reaproveitando a origem existente, antes de vender rotina completa de receitas avulsas.
5. Períodos da UI atual: Este mês, Mês anterior e 30 dias passados. Hoje/7 dias/período personalizado descritos no vault não são controles observados. A API aceita datas; fluxo não usa a validação compartilhada do relatório. Validar datas reais, ordem e intervalo máximo antes de ampliar a navegação.
6. `leituraPeriodo` acrescenta festas fora da data do evento somente quando encontra recebimento líquido positivo; uma festa antiga com apenas despesa no período pode não ganhar linha de resultado. Ampliar o conjunto por união de movimentos de entrada **e saída**, sem transformar margem fora de escopo em zero conclusivo. Cobrir por teste dirigido.
7. Datas de baixa são gravadas a meia-noite UTC a partir de uma data civil; consultas usam `::date`, enquanto “hoje” usa Brasília. Não trocar timezone globalmente sem distinguir data civil já codificada de timestamp real de provedor.
8. Não há saldo de abertura conciliado nem separação por conta bancária no modelo gerencial inspecionado. O saldo atual representa movimentos registrados, não prova saldo bancário disponível. Não tratar implantação incompleta como caixa zero confirmado.
9. **Data de baixa (F3).** As telas sugerem a data em UTC (`components/admin/FinanceiroTelas.tsx:264,271`; `components/festas/FestaFinanceiro.tsx:135`), então às 21:30 de 30/11 em Brasília a sugestão é 01/12. `pagarConta` não recusa data futura (`lib/financeiro/servico.ts:771-803`), ao contrário da entrada manual (`:613`) e do recebimento (`pagamento.service.ts:726`).
10. **Importados no saldo (F1).** A integração confirma recebimentos históricos (`lib/contratos/integracao-importados/servico.ts:411-420`), e `saldoCaixaAte` soma tudo sem corte (`servico.ts:1029-1049`). Quem migra pode ver um saldo muito acima do real.
11. **Consumidores de recebíveis (F2).** A consulta do item 2 também alimenta `lib/pagamentos/pix/recebimento.ts:178`, `lib/inteligencia/atencao-hoje.ts:163`, `leituras/analisar-recebiveis.ts:81`, `leituras/pagamentos.ts:121`, `lib/assinatura/exportacao.ts:32`, `app/api/mcp/dependencias.ts:119` e `prepararBaixa` (`servico.ts:539-541`). `contarRecebiveis` (`servico.ts:234`) repete a seleção em consulta própria e protege o MCP antes da lista (`lib/integracoes/mcp/ferramentas.ts:346`). Corrigir só o painel criaria números divergentes. Inventário em D.3.
12. **Série com festa (F4).** A API aceita `recorrente` e `festaId` juntos (`contas-pagar/route.ts:23,26`) e copia o vínculo nas 12 ocorrências (`servico.ts:704-719`). A margem soma todas (`:493-494`).
13. **Extensão de série (F5).** Gera a partir do menor vencimento, com teto vitalício de 24 (`servico.ts:1131-1155`; CHECK na 052). Ocorrência com data editada é recriada na extensão. `PAGAR_SQL` não devolve `recorrencia_id` (`:313-317`).
14. **Idempotência de despesa (F6).** Chave repetida devolve a conta sem comparar conteúdo (`servico.ts:665-684`), concorrência vira 23505 não tratado (`:714-720`) e a despesa da festa não tem chave (`festas/[festaId]/financeiro/route.ts:14-21`).
15. **KPIs (F7, F8).** "Em atraso" soma receber e pagar (`servico.ts:340`). "A pagar" inclui todos os meses da série. O Essencial já recebe "Saldo previsto" (`servico.ts:341`; `DashboardGeral.tsx:161`; `FinanceiroTelas.tsx:185-187`).
16. **Taxa desconhecida (F9).** Ausência vira zero (`servico.ts:346`; `lib/financeiro/idempotencia.ts:11`). A rota de recebimentos do contrato não tem campo próprio de taxa, e importados gravam 0.
17. **Conta a pagar parcial (F12).** Não existe status "Parcial" (`calculos.ts:59-70`). O diálogo "Nova conta" não tem festa, e a tabela não mostra festa nem série.
18. **Papéis (F10).** As rotas financeiras não checam papel. Com o básico, a Equipe do Essencial passa a ver e operar despesas e movimentos. Ver D-FIN-7.

### A.2. Homologação real

O vault registra a migration 052 validada em PostgreSQL descartável e aplicada em staging; isso é **evidência histórica documental**, não consulta de schema nesta tarefa. Existem suítes de cálculos, serviços, idempotência, concorrência PostgreSQL e baixa atômica; os testes históricos de 10/10 estão descritos em [PLANOS_FINANCEIRO_COMPLETO_20261010.md](PLANOS_FINANCEIRO_COMPLETO_20261010.md).

A [tentativa 2](evidencias/homologacao-planos-cotacao-staging-tentativa2-20261010.md) encerrou antes da matriz financeira paga. O [pacote da rodada 3](HOMOLOGACAO_PAGAMENTO_RENOVACAO_STAGING_20261010.md) é planejamento. Não foi localizada, entre as fontes consultadas, atestação atual completa de todos os planos, papéis, downgrade e casos financeiros abaixo. **Não homologado nesta análise não significa não implementado.**

## B. Divisão dos planos aprovada

| Tarefa / limite funcional | Essencial | Profissional | Premium |
|---|---|---|---|
| Consultar parcelas, vencimentos e atrasos; registrar recebimento parcial/total; Pix existente | Básico | Básico | Básico |
| Registrar receita avulsa e completar seu ciclo de baixa/correção | Básico, após fechar lacuna | Igual | Igual |
| Criar despesa avulsa, com categoria, fornecedor, vencimento e festa opcional | Básico | Básico | Básico |
| Listar obrigações futuras/atrasadas, pagar parcialmente, corrigir baixa com trilha, cancelar saldo conforme regra | Básico | Básico | Básico |
| Ver entradas, saídas e movimento **realizados**, histórico e filtros simples | Básico | Básico | Básico |
| Informar abertura e ver saldo acumulado a partir dela | Básico | Básico | Básico |
| Exportar os próprios lançamentos/histórico pela Gestão | Básico | Básico | Básico |
| Ver variação prevista e compromissos por horizonte; com abertura, curva de saldo e menor saldo | — | Avançado | Avançado |
| Criar e estender série mensal; administrar mudanças futuras da série | — | Avançado | Avançado |
| Relatórios gerenciais, agrupamentos e margem/resultado por festa | — | Avançado | Avançado |

**“Despesa simples” é conta avulsa no modelo existente, não um módulo paralelo.** Pode vencer amanhã e ter pagamentos parciais. O diferencial pago é automatizar e analisar; não impedir o Essencial de conhecer o que deve. Sem teto artificial de despesas, valores ou histórico proposto nesta rodada.

Exemplos: todos registram R$300 de decoração de uma festa, pagam R$100 hoje e consultam R$200 pendentes; todos veem quanto efetivamente entrou/saiu no mês. Pro/Premium criam 12 aluguéis de uma vez, estimam se o caixa cobre fornecedores nas próximas semanas e comparam margens de festas. Um Essencial pode cadastrar despesas semelhantes manualmente; não bloquear isso como tentativa de contornar recorrência.

Na festa, todos podem consultar parcelas e despesas individuais, vincular uma despesa e ver o **total de despesas vinculadas** (D-FIN-8). Margem, percentual e resultado por evento ficam avançados; o básico mantém saldo da obrigação/recebível. O gate vende conveniência analítica, não retenção de dados.

Preservar indicadores e comparação de recebimentos já disponíveis no Dashboard/Copiloto básico; a recomendação não remove retrospectivamente esses benefícios. “Relatórios avançados” significa a área gerencial detalhada/margens e as novas análises, não qualquer soma ou informação histórica. Se a decisão comercial quiser retirar indicadores existentes, exigir decisão separada e proteção de contratos anteriores.

**Exceção: "Saldo previsto".** Sai de todos os planos como correção de defeito, não como perda de benefício. O Essencial recebe hoje `recebido no mês + todo aberto a receber`: com R$ 5.000 recebidos e R$ 20.000 abertos, dos quais R$ 8.000 vencidos, a tela mostra R$ 25.000. No lugar entram movimento do período, a receber, a pagar nos próximos 30 dias com o total abaixo, e atrasos separados entre receber e pagar.

**Utilidade e viabilidade:** a divisão permite ao pequeno buffet operar a rotina financeira inteira e dá ao Pro ganho claro de antecipação/automação. Premium mantém o mesmo financeiro do Pro; não precisa de um terceiro motor. É tecnicamente viável porque as fontes e serviços existem, mas exige decomposição de autorização e correções de consolidação. Aceite comercial futuro: usuários conseguem responder “quanto entrou e saiu?”, “quanto devo este mês?”, “quanto está incerto?” e, no Pro com abertura, “quando faltará caixa?” sem depender de planilha para a rotina proposta. Entrevistas/pilotos ainda não realizados.

## C. Contrato do caixa realizado e projetado

### C.1. Fonte única, escopo e datas

- Escopo inicial: **empresa inteira, BRL, centavos inteiros**. Não misturar assinatura do SaaS, carteira de créditos de IA ou outras empresas com o caixa do buffet. Multiunidade/contas bancárias e transferências ficam para recorte posterior, com regra própria de consolidação.
- Recebíveis de contrato continuam no motor `lib/pagamentos`; planos ativos, cronograma vigente, ajustes, reservas, cancelamentos e devoluções precisam de um adaptador canônico de leitura. A projeção não grava recebimentos, novas parcelas nem cópias das contas a pagar.
- Receitas avulsas continuam na origem manual. Saídas derivam das contas existentes e seus pagamentos. Uma despesa ligada à festa aparece no caixa da empresa **uma vez**; festa/categoria são dimensões, não movimentos adicionais.
- Definir data civil de caixa, vencimento original e data esperada separadamente. A data da festa determina relatório por evento; competência não determina caixa. Datas esperadas não alteram vencimento contratual nem apagam atraso.
- Requisição retorna `dataReferencia`, período, escopo, moeda, versão da fórmula e avisos de cobertura. Leitura usa fotografia consistente; correções retroativas podem mudar relatório antigo. Não prometer uma fotografia histórica “como se sabia naquele dia” sem armazenamento próprio.

Baixa efetiva não aceita data posterior ao dia da referência: agendamento é previsão. Na leitura, excluir movimentos posteriores a T do realizado em T e sinalizar registros legados inconsistentes para conferência, sem corrigi-los automaticamente. Em APIs novas, recusar valores com precisão superior a dois decimais e usar conversão monetária única; não espalhar truncamentos/arredondamentos em JavaScript. Essa regra ainda não vale hoje para `pagarConta` nem para a data sugerida nas telas (A.1, item 9). A correção vem antes das demais etapas e usa `hojeBrasilia()`.

### C.2. Realizado e abertura

`saldo realizado final = saldo realizado antes do período + entradas efetivas − saídas efetivas`.

Entradas efetivas: recebimentos confirmados líquidos das taxas **informadas** e receitas manuais liquidadas. A tela diz "taxas informadas" e avisa quantos recebimentos não têm taxa, sem alerta falso para formas sem tarifa, como dinheiro. Saídas efetivas: pagamentos de despesas e devoluções/estornos com efeito de caixa confirmado. Taxa já descontada do recebimento não vira outra despesa no caixa. Usar identificador de movimento/origem para deduplicar, mesmo quando um recebimento aloca várias parcelas.

**Regra decidida (D-FIN-9): saldo acumulado só aparece depois de uma abertura confirmada.** A regra substitui o primeiro recorte com “Saldo dos movimentos registrados” e vale para toda superfície que mostra saldo: Visão geral, Dashboard, Caixa realizado (hoje exibe saldo inicial e final também no Pro), projeção, Copiloto e novos DTOs.

| Situação | Básico | Caixa projetado (Pro/Premium) |
|---|---|---|
| Sem abertura confirmada | **Movimento do período** = entradas efetivas − saídas efetivas. Sem saldo inicial, final ou acumulado | Só a variação prevista. Sem saldo, “menor saldo” nem alerta de saldo negativo |
| Com abertura confirmada | Saldo realizado a partir de D0 | Curva de saldo, menor saldo e alerta |

Motivo: importar R$ 200.000 já recebidos, sem despesas, com R$ 8.000 no banco mostraria R$ 200.000. Lançar só R$ 2.000 de despesas, com os mesmos R$ 8.000, mostraria −R$ 2.000 e um alerta falso. Ausência de abertura nunca vira saldo zero.

Propostas para os pontos em aberto da abertura (Felipe pode alterar):

- **Data de corte.** Movimento anterior a D0 fica no histórico e fora do saldo, inclusive importado. Movimento em D0 ou depois entra, inclusive importado. A exceção de dinheiro possivelmente já incluído na abertura é tratada em C.2.2.
- **Quem confirma.** Só a Gestão confirma e corrige no servidor, com data, valor, justificativa e autoria. A Equipe vê o resultado e a orientação de pedir à Gestão, sem ação de confirmar (D-FIN-7).
- **Como a tela convida.** Sem abertura, a Visão geral mostra um convite discreto, e a implantação inclui o passo. Nunca bloqueia a rotina. Buffet sem dinheiro anterior confirma R$ 0 explicitamente: zero informado é diferente de zero presumido.
- **Texto do formulário.** Pede o saldo "imediatamente antes dos movimentos de D0", não o saldo de agora. D0 vem preenchida com hoje, o caso mais simples (D-FIN-10).

Regras da abertura:

- Data D0 e saldo monetário informado imediatamente antes dos movimentos de D0, com justificativa e auditoria. Pode ser negativo. Não é receita, faturamento ou margem de festa.
- Para datas a partir de D0: abertura + movimentos a partir de D0. Movimentos anteriores ficam no histórico, mas não são somados novamente à abertura. Sem abertura, não acumular: aplicar a tabela acima.
- Corrigir abertura cria revisão auditada; não atualizar silenciosamente um lançamento antigo. Lançamento anterior a D0 não muda o saldo já confirmado de D0, fica no histórico e não gera pendência, porque a abertura é a declaração do saldo naquele ponto. Nunca registrar a mesma abertura como entrada manual.
- Não deduzir saldo bancário de recebíveis, limite de crédito ou totais contratados. Não integrar banco nesta evolução inicial.

### C.2.1. Saldo por período

Cobertura de movimentos e cobertura de saldo são coisas separadas. Abertura em novembro não prova o saldo de outubro. Movimentos continuam visíveis em qualquer período autorizado. Ausência de saldo vai como `null` com motivo, nunca como zero. D0 é sempre a da revisão vigente, e toda a resposta usa a mesma fotografia.

| Período consultado [a, b] | Movimentos | Saldo inicial | Saldo final | Motivo no DTO |
|---|---|---|---|---|
| Sem abertura | Todos do período | `null` | `null` | `SEM_ABERTURA` |
| b < D0 | Todos do período | `null` | `null` | `ANTERIOR_A_ABERTURA` |
| a < D0 ≤ b | Todos do período, com a abertura marcada em D0 | `null` | Abertura + movimentos de D0 a b | `ATRAVESSA_ABERTURA` |
| a = D0 | Todos do período | Abertura | Abertura + movimentos de D0 a b | — |
| a > D0 | Todos do período | Abertura + movimentos de D0 até a véspera de a | Inicial + movimentos do período | — |

- **D0 futura:** recusada no servidor, pela data de Brasília. Assim T da projeção nunca é anterior a D0.
- **Período que atravessa D0:** a tela não sugere "inicial + movimentos = final", porque parte dos movimentos fica fora da conta. O total de movimentos e o saldo final aparecem separados.
- **Correção de D0:** recalcula todas as leituras pela nova revisão vigente. Não existe saldo "como se sabia naquele dia"; as revisões anteriores ficam só na trilha.
- **Saldo final da fotografia:** o aceite "final de um período = inicial do seguinte" vale só a partir de D0.

### C.2.2. Revisões e conferência da abertura

**Modelo.** Revisões só por acréscimo, com uma única vigente por empresa e um número de versão. Confirmar ou corrigir exige `versaoEsperada`, sob trava por empresa. Versão divergente devolve 409 com a revisão atual, sem gravar. Retry com a mesma chave devolve o mesmo resultado.

**Antes de confirmar.** O servidor devolve uma prévia com D0, valor, saldo resultante e os movimentos já registrados entre D0 e a véspera da confirmação (a janela conferida). A confirmação envia o resumo desse conjunto, que cobre a origem tipada e a data, o valor, a taxa e o estado de cada movimento. Sob a trava, o servidor recalcula o conjunto; se mudou, devolve 409 com nova prévia. Se bateu, grava as origens conferidas e a versão desses atributos junto da revisão. Comparar por identificador, e não por horário, evita perder importação concorrente que ainda não tinha sido confirmada no banco. Essa importação pode não causar 409: ela não espera a trava da abertura. A garantia é aparecer como pendência na leitura seguinte, se a data cair na janela.

**O que gera pendência.** Movimento efetivo de qualquer origem tipada (recebimento, entrada manual, saída, estorno, devolução ou reversão), com data de caixa de D0 até a véspera do dia civil da confirmação, cuja origem não consta no conjunto conferido da revisão vigente ou cujos atributos mudaram desde a conferência (D-FIN-10). A regra é derivada na leitura, então não exige alterar cada escritor. Com D0 = hoje, a janela é vazia e não há pendência. Movimento com data no dia da confirmação ou depois é rotina normal. Lote repetido não gera nova pendência, porque a origem é a mesma. Estorno ou devolução têm origem própria: retroativos dentro da janela geram pendência, e na data corrente são movimento normal. O original conferido não reabre por causa deles. Reversão técnica que retira um movimento conferido sai do saldo e fica na trilha.

**Limites decididos (D-FIN-10).** Importação com data no dia da confirmação ou depois não gera aviso, porque é tratada como rotina. O aviso não é conciliação bancária nem detecta todo saldo informado errado.

**Efeito enquanto pendente.** O movimento continua somado, sem compensação automática. Saldo, menor saldo e alertas seguem visíveis com o aviso "A conferir: N movimentos, R$ X" em tela, Dashboard e Copiloto.

**Como resolver.** Só a Gestão, em modo completo:

| Situação | Ação | Resultado |
|---|---|---|
| O dinheiro não estava na abertura | "Conferido", por movimento ou lote explícito, com autor | Identificador entra no conjunto, com unicidade. Encerra uma vez, sem mudar saldo |
| O dinheiro já estava na abertura | "Corrigir abertura", com nova revisão de valor ou data | Nova revisão e novo conjunto conferido. Encerra as pendências que ele cobre |
| O mesmo dinheiro foi lançado duas vezes, como manual e importado | Cancelar ou reverter o lançamento errado pelo fluxo da própria origem | A origem removida deixa de pender. A abertura nunca serve de contrapartida |

"Corrigir abertura" é uma nova conferência completa da nova fotografia, e a tela diz isso antes de confirmar. Se a Gestão quer resolver só um item, usa "Conferido" naquele item. "Conferido" envia a versão da revisão e a versão dos atributos exibidos de cada movimento. Se a revisão foi trocada ou algum atributo mudou, devolve 409 com a informação nova, sem conferir valor não visto, e a revisão substituída não muda. Ao conferir, grava os atributos vistos.

Exportação inclui revisões e conferências. Nada exclui importados em bloco. Exemplo: abertura de R$ 8.000 em D0 = 01/11, confirmada em 06/11, que já incluía R$ 2.000 de 03/11 ainda não importados. A importação mostra R$ 10.000 e "A conferir: 1 movimento, R$ 2.000". A Gestão corrige a abertura para R$ 6.000, e o saldo passa a R$ 8.000 sem pendência.

### C.3. Projeção acumulada

Fixar instante de referência T (estado confirmado da leitura). `projetado(d) = saldo realizado em T + entradas ainda esperadas entre T e d − saídas ainda esperadas entre T e d`. Sem abertura confirmada, calcular só `variação prevista(d) = entradas esperadas − saídas esperadas`, começando em zero e rotulada como variação, não como saldo.

O dia T separa movimentos já realizados de saldos ainda não realizados, inclusive vencendo hoje. Se o período visível começar depois de T, calcular os compromissos de T até o início como ponte de abertura; não pular esse intervalo. Para um intervalo passado, mostrar realizado; não simular previsão histórica com informação atual sem rótulo explícito.

Horizontes da primeira entrega (D-FIN-5): próximos 7, 30 e 90 dias. Mês atual, próximos meses e período personalizado ficam para depois, com o limite inicial de 12 meses e aviso de cobertura das séries. Agrupar por dia/semana/mês sem mudar os totais. Nada fora do horizonte deve ser implicitamente zero. Validação de calendário real, ano bissexto, início ≤ fim e limite de período no servidor.

| Situação | Tratamento proposto |
|---|---|
| Parcela contratada a vencer | Entrar pelo saldo aberto do cronograma vigente, na data esperada (padrão: vencimento). Separar valor bruto e taxa futura estimada; se taxa desconhecida, sinalizar previsão bruta, sem inventar tarifa. |
| Despesa avulsa ou ocorrência mensal existente | Saldo ainda não pago, na data esperada (padrão: vencimento). Valor comprometido integra cenário contratual. |
| Pagamento/recebimento parcial | Mover só o valor confirmado para realizado; reduzir previsão do mesmo título. A parcela de R$1.000 com R$400 recebidos projeta R$600, nunca R$1.000 + R$400. |
| Recebível vencido | Mostrar em “Atrasados sem data de recebimento”. Não contar automaticamente como dinheiro de amanhã. Incluir na curva se houver data esperada registrada, preservando atraso original. Cenário incluindo atrasados fica fora da primeira entrega (D-FIN-5). |
| Conta a pagar vencida | Mostrar separadamente e provisionar o saldo como exigível na referência, salvo data renegociada explícita. Não omitir dívidas antigas para melhorar a curva. Essa convenção de prudência fica visível. |
| Valor sem data ou sem valor confiável | Pendência fora da curva principal, com quantidade/motivo. Não converter desconhecido em zero. Quando houver faixa ou valor estimado informado, usar cenário identificado e origem, nunca probabilidade inventada pela IA. |
| Orçamento, lead, contrato ainda sem obrigação financeira válida, importado em conferência | Não entram como recebível certo. Opcionalmente cenário comercial futuro, fora do primeiro recorte. Contar falta de integração como cobertura incompleta. |
| Cancelamento | Excluir apenas obrigação/saldo que o motor cancelou. Não retirar dinheiro já recebido/pago. Cancelar a festa não cancela automaticamente fornecedor nem registra devolução ao cliente. |
| Estorno ou devolução pendente | Saída prevista se obrigação válida e data conhecida; sem data, pendência a resolver. Reserva de crédito limita uso do saldo, mas não é saída de caixa por si só. |
| Estorno/devolução concluído | Movimento inverso efetivo na data correta, ligado à origem; retirar a previsão correspondente. Não somar uma devolução tanto pelo evento quanto pela tabela. Reabrir cobrança somente conforme regra do motor contratual. |
| Correção de lançamento que nunca ocorreu | Reversão técnica auditada, separada de devolução real ao cliente. Não inventar fluxo bancário. Política deve indicar se corrige a data original ou cria ajuste, com reconciliação dos relatórios. |
| Reembolso de fornecedor / reversão de despesa | Movimento vinculado ao pagamento original; só reabre dívida se a obrigação ainda existir. Não apagar a saída anterior. Implementação própria onde hoje falta ciclo. |
| Recorrência | Usar contas já materializadas como única fonte. Não somar simultaneamente modelo da série e ocorrências. Criação mensal de 12 reaproveitada. A extensão atual não pode ser exposta sem o redesenho da P5, porque duplica ocorrência movida e termina no mês 24. Indicar até quando há cobertura. Sem cron novo neste plano inicial. Contrato em C.5. |
| Série com festa | Recusar novas no servidor. Sem isso, 12 × R$ 300 em uma festa somam R$ 3.600 ao custo e derrubam a margem. Despesa repetida da mesma festa é lançada uma a uma. Séries antigas com festa mantêm os vínculos (C.5). |
| Mudança de série | “Só esta” ou “esta e futuras”, com confirmação e trilha; nunca editar pagas. Cancelar futuras preserva realizadas. Não usar valor da primeira ocorrência alterada como regra implícita para toda extensão. Evoluir serviço/modelo se necessário. |
| Custo de festa ainda não contratado | Estimativa identificada, separada de conta a pagar. Ao virar conta, vincular/substituir a estimativa; não somar ambas. Sem ficha técnica, estoque ou rateio automático nesta etapa. |

Exemplo de aceite: saldo inicial R$1.000; recebe R$400 com taxa R$10 e paga R$200 → realizado R$1.190. Restam R$600 a receber e R$300 a pagar → projetado R$1.490, supondo taxa futura zero explicitamente conhecida. Recebimento futuro desconhecido não autoriza usar essa hipótese como fato. A baixa não aumenta o total projetado duas vezes; muda a classificação e pode mudar data/taxa.

### C.4. Margem existente e nomenclatura

Manter a métrica atual identificada como **margem estimada contratual**: receita contratada válida − custos vinculados válidos, pagos ou não. Não chamá-la de lucro contábil. Resultado de caixa da festa usa dinheiro líquido efetivo − pagamentos efetivos/devoluções atribuíveis; no relatório, filtra datas de caixa, e na festa pode mostrar vida inteira com rótulo diferente.

Reconciliar receita contratada com cancelamentos/ajustes do motor; campos sem base não viram zero. Taxas estão no líquido do caixa; incluir taxas, receitas extras ou rateio de despesas gerais na margem é uma mudança de definição, a versionar e explicar. Primeiro recorte conserva a margem existente (D-FIN-6), corrige inconsistências e revela custos incompletos; não introduz DRE, tributação estimada, folha ou rateio arbitrário. Festa fora do escopo do período mostra “—”, não R$ 0 (`servico.ts:511` hoje grava 0). Festa sem custo lançado mostra “custos não lançados”, não margem cheia.

### C.5. Identidade e migração das séries

Fatos da base: `financeiro_recorrencias` guarda só periodicidade e horizonte (052:23-31). A única identidade da ocorrência é `UNIQUE (recorrencia_id, vencimento)` (052:57), e o vencimento é editável (`servico.ts:763-768`). A extensão usa o menor vencimento, a primeira conta como modelo e `ON CONFLICT` pela data (`:1131-1158`). A auditoria da edição guarda só a descrição.

**Novo contrato (proposta):**

| Conceito | Definição |
|---|---|
| Identidade | `competencia_serie`, o mês nominal da ocorrência, imutável e único por série. Não reutiliza a coluna `competencia`, que é editável e tem outro sentido |
| Vencimento | Continua editável e deixa de identificar a ocorrência |
| Âncora | `dia_ancora` (1 a 31) na série. Vencimento gerado = menor entre a âncora e o último dia do mês, sempre a partir da âncora. A série do dia 31 volta a 31/03 depois de 28/02 |
| Cursor | Última competência gerada ou pulada. Nunca retrocede. Extensões sucessivas continuam dele, nunca da última data |
| Janela | Extensão pela pessoa, sem cron, com limite móvel de 24 competências contando o mês atual em Brasília (D-FIN-11). Não é um contador de vida da série. Fórmula abaixo |
| Lacunas | Série parada não gera meses passados (D-FIN-12). Meses pulados ficam registrados na trilha, e conta antiga esquecida é lançada como avulsa. Sem operação de preenchimento na primeira entrega |
| Canceladas | Ocupam a competência e não são recriadas |
| Modelo | Valor, descrição, categoria, fornecedor e forma ficam na série, com revisão. "Esta e futuras" muda só ocorrências futuras não pagas |
| Festa | Série nova não tem festa. Vínculo antigo fica nas contas existentes e não é copiado na extensão |
| Corrida | Edição e extensão travam na ordem série → conta. Retry usa chave idempotente mais a unicidade de competência |
| `horizonte_meses` | Fica congelado para leitores antigos. O código novo não o usa, então a 052 e seu CHECK não mudam |

**Fórmula da extensão**, em meses de competência:

- `limite = mês atual + 23`. Em novembro/2026, o limite é outubro/2028, com 24 competências contadas de novembro/2026.
- `piso = maior entre mês atual e sucessor(cursor)`. Nenhuma extensão começa antes dele, o que garante D-FIN-12 também quando cursor é antigo.
- `primeira = início`. O início padrão é o piso. A pessoa pode escolher outro de `piso` até `limite`. Fora dessa faixa, o servidor recusa, independentemente da tela.
- `última = menor entre (primeira + quantidade − 1) e limite`. Quantidade padrão de 12, mínimo de 1.
- Se `piso > limite`, nada é gerado e a resposta informa até quando a série já está coberta.
- Depois de gerar, `cursor = última`. O intervalo de `sucessor(cursor anterior)` até `primeira − 1`, se existir, fica registrado como pulado.
- Retry com a mesma chave devolve o resultado gravado, sem recalcular, mesmo depois de virar o mês. Competência já gerada ou cancelada nunca é recriada.

| Em novembro/2026 | Primeira | Última possível | Competências no máximo |
|---|---|---|---|
| Cursor em março/2027 | Abril/2027 | Outubro/2028 | 19 |
| Cursor em outubro/2023 | Novembro/2026, com o salto registrado | Outubro/2028 | 24 |
| Cursor em outubro/2028 | Nada a gerar | — | 0 |
| Cursor em outubro/2023, início escolhido novembro/2023 ou outubro/2026 | Recusado: anterior ao piso | — | 0 |

"Última possível" é o teto, não o resultado da chamada padrão. Com cursor em outubro/2023 e quantidade 12, a extensão gera novembro/2026 a outubro/2027 e registra como pulados novembro/2023 a outubro/2026.

A criação de série nova continua gerando 12 ocorrências a partir do primeiro vencimento. O limite vale só para a extensão. Uma série criada além da janela fica sem extensão até a janela alcançar o sucessor do cursor.

**Migração das séries existentes (D-FIN-13).** Em migration nova, aditiva, sem editar a 052. As datas podem sugerir um calendário, mas não provam a âncora original nem o modelo. Por isso, a migration só cria colunas nulas e não grava classificação. Até a confirmação, a série antiga fica sem âncora, competências, cursor e modelo: pagar, corrigir, cancelar, exportar e consultar o histórico continuam, e só a extensão fica bloqueada.

A primeira extensão pede uma confirmação, calculada na leitura e por isso repetível:

| O que a tela propõe | Série com calendário regular (uma conta por mês consecutivo, canceladas incluídas, vencimentos iguais a `vencimentosMensais(menor vencimento, N)`) | Série irregular (datas fora do padrão, lacuna, dois vencimentos no mesmo mês) |
|---|---|---|
| Dia e competências | Sugestão, rotulada como inferida | Sem sugestão de dia. A pessoa informa o dia e associa cada conta a um mês, sem repetir mês |
| Modelo (valor, descrição, categoria, fornecedor e forma) | Campo a campo, sugere o conteúdo mais frequente entre as não canceladas, visível para aceitar ou mudar. Campo vazio conta como conteúdo | Igual |
| Empate em um campo, ou todas canceladas | Sem sugestão naquele campo, ou em todos: preenchimento obrigatório, sem recorrer à última conta | Igual |

Quem pode criar série confirma, com trilha. A versão esperada cobre a série e a fotografia de todas as suas contas: sob trava, o servidor revalida; se alguma conta foi editada ou cancelada depois da proposta, devolve 409 com nova proposta. A confirmação grava de uma vez âncora, competências de todas as contas, canceladas incluídas e sem repetir mês, cursor igual à maior competência associada e primeira revisão do modelo. Fora a competência, ela não altera dados das contas, inclusive o valor de exceções individuais, vencimentos e vínculos de festa. Exemplo: 12 contas de R$ 300 com a última em R$ 900. A tela sugere R$ 300; aceitar ou mudar é decisão registrada, e a conta de R$ 900 continua como está.

**Ordem da chave antiga.** Primeiro novas colunas nulas e unicidade parcial nova, mantendo a antiga. O código de extensão antigo depende da chave antiga no `ON CONFLICT`, e removê-la o faria falhar. A chave antiga só sai em migration posterior, quando nenhuma versão de retorno permitida a usar. A extensão nova só liga depois disso, porque antes uma ocorrência movida ainda poderia colidir pela data. Sem a chave antiga, série não confirmada não gera contas novas, então a falta de competência não abre espaço para duplicar.

**Troca de plano.** Metadados permanecem no downgrade e no Teste → Essencial, sem geração nem confirmação. Ao voltar ao Pro, a confirmação já feita vale e o cursor continua sem duplicar.

## D. Arquitetura, permissões e preservação

### D.1. Direitos por capacidade

Proposta de nomes internos (não implementados): `FINANCEIRO_BASICO` nos três planos, incluindo abertura e total de despesas na festa; `CAIXA_PROJETADO`, `RECORRENCIAS_FINANCEIRAS` e `RELATORIOS_FINANCEIROS` em Pro/Premium. Margem/resultado analítico por festa seguem relatórios. Manter `FINANCEIRO_COMPLETO` temporariamente como compatibilidade do conjunto avançado, sem acrescentar Essencial à lista antiga. Consumidores migram explicitamente; remover alias só depois do inventário e regressão.

Acesso efetivo = sessão válida + empresa/membership comprovadas + papel/capacidade existente + estado comercial + recurso do plano + condição da operação. Não conceder autoridade de Gestão porque o plano é Premium. Não criar papel financeiro novo nesta fase: rotas gerenciais atuais usam membership administrativa; IA tem seus papéis/capacidades e exportação exige Gestão. **D-FIN-7 decidida:** a Equipe mantém o acesso operacional também no Essencial, igual ao Profissional hoje, sem papel novo, com aviso na ajuda. Isso inclui ver despesas, inclusive a categoria Pessoal, e registrar pagamentos. Abertura e exportação ficam com a Gestão. Separar consulta/baixa no RBAC fica fora desta evolução.

Preservar `planoConfirmado`: trial, legado, isenção (inclusive Kidmais) e ausência do schema 074 mantêm o comportamento documentado; plano desconhecido ou falha na leitura não concedem recursos. Paywall continua independente: completo, somente leitura ou bloqueado. Preservar exceções delimitadas de exportação. Não transformar erro de conexão/schema inesperado em legado nem usar estado do frontend como autorização.

| Superfície atual | Mudança planejada / arquivos |
|---|---|
| Contas a receber e contrato | Preservar APIs de receber/Pix e motor de pagamentos; completar ciclo manual onde necessário. `app/api/admin/financeiro/contas-receber/route.ts`, subrota Pix, `app/api/admin/contratos/[contratoId]/financeiro/[[...acao]]/route.ts`, `lib/financeiro/baixa.ts`, `lib/pagamentos/services/financeiro-consulta.service.ts`, `financeiro-core.ts`, `pagamento.service.ts`, `devolucao.service.ts`. |
| Recebíveis: consumidores | Inventariar e decidir o efeito da correção de estornos em cada consumidor de A.1, item 11, principalmente valor do Pix e limite da baixa. Corrigir na fonte, com testes de caracterização antes. |
| Contas a pagar | GET e criação avulsa/baixa/edição/cancelamento básico; `recorrente: true`, extensão e alteração de série exigem recurso avançado **no servidor**. Mesmo endpoint não pode conferir apenas o gate genérico. Recusar série com festa. Acrescentar festa ao diálogo e festa/série à tabela e ao DTO. `app/api/admin/financeiro/contas-pagar/route.ts`, `lib/financeiro/servico.ts`, `FinanceiroTelas.tsx`. |
| Caixa | Manter rota atual como contrato compatível para clientes antigos autorizados, com uma exceção: saldo absoluto segue C.2.1 em qualquer plano. Criar contrato explícito de consulta realizada básica e de projeção avançada. Não liberar resposta antiga inteira ao Essencial: contém linhas projetadas (D.4). `app/api/admin/financeiro/fluxo-caixa/route.ts`, novos handlers finos propostos, `lib/financeiro/http.ts`, `calculos.ts`, `servico.ts`. Serviços puros de cálculo compartilhados. |
| Dashboard e visão | Retirar “Saldo previsto”, separar atrasos, mostrar a pagar em 30 dias e total; saldo só com abertura; projeção só quando autorizada. Respostas não devem enviar números avançados ocultos por CSS. `app/api/admin/dashboard/route.ts`, `app/api/admin/financeiro/route.ts`, `components/admin/DashboardGeral.tsx`, `FinanceiroTelas.tsx`. A amostra pública `lib/financeiro/vitrine.ts` usa o mesmo rótulo; alinhar com a frente de vitrine. |
| Abertura | Serviço, rota e tela novos sob `FINANCEIRO_BASICO`, com escrita só pela Gestão, auditoria e inclusão na exportação. Importação de contratos passa a respeitar D0 na leitura, sem alterar os recebimentos importados. |
| Festa | Despesa individual e total vinculado básicos; margem/resultado analítico avançados. Separar `despesasIncluidas` de `analiseIncluida`; hoje um único booleano governa ambos. Chave de idempotência obrigatória na criação. `app/api/admin/festas/[festaId]/financeiro/route.ts`, `components/festas/FestaFinanceiro.tsx`, `financeiroDaFesta`. |
| Relatórios | Reaproveitar `relatorio`/`leituraPeriodo`; exigir recurso, validar período e reconciliar devoluções/custos. `app/api/admin/financeiro/relatorios/route.ts`, tela existente. Exportação de relatório calculado, se criada, herda gate de relatório. |
| Navegação / autenticação | DTO explícito de direitos, menus e links diretos por capacidade. Não usar ausência de booleano como permissão para recursos novos; trial/isento recebem true explicitamente do servidor. `app/api/admin/autenticacao/route.ts`, `lib/admin/navegacao.ts`, `components/admin/AdminShell.tsx`, `app/admin/financeiro/*/page.tsx`. |
| IA interna | Avulsa básica e recorrente avançada na revisão **e novamente na execução**, respeitando confirmação, papel, quota e tenant; não converter pedido recorrente recusado em avulsa silenciosamente. `app/api/admin/inteligencia/operacoes/composicao.ts`, `dependencias.ts`, `lib/inteligencia/acoes/conta-pagar.ts`, `ferramentas.ts`, `leituras/navegacao.ts`, `leituras/analisar-pagamentos.ts`. Novas análises usam o mesmo serviço; LLM não calcula saldo a partir de texto solto. Sem abertura, o Copiloto também não afirma saldo acumulado. |
| MCP externo / outros assistentes | `lib/integracoes/mcp/ferramentas.ts` continua recebíveis agregados com escopo e consentimento atuais. Não ampliar `financeiro:read` para despesas/margem automaticamente. Nova ferramenta exige contrato, escopo/consentimento, direitos e homologação específicos; fora da primeira entrega. |
| Exportação dos dados | `app/api/admin/exportacao`, `lib/exportacao/{entidades,guarda,servico,pacote}.ts`, `colunas-esperadas*.json`, `lib/assinatura/exportacao.ts`. Incluir novas entidades de abertura/reversão/expectativas se existirem; manter histórico bruto e trilha em todos os planos sob Gestão. Não confundir portabilidade com relatório calculado premium. |
| Ajuda | Atualizar `docs/FINANCEIRO_V1.md`, documento do gate, matriz de planos, `conhecimento/contas-a-pagar-e-caixa.md`, `financeiro-recebimentos.md` e manifesto conforme processo de aprovação. Não publicar oferta antes do aceite. |

Todas as fontes seguem `withTenantTransaction`, revalidação no commit, escopo de empresa e locks já usados. Validar vínculos de festa, categoria, parcela, conta, série e movimento de origem. Caches e chaves de idempotência incluem tenant; requisições concorrentes/abas antigas não podem mudar empresa por parâmetro. Planejar snapshot consistente para a leitura agregada sem antecipar a fotografia à prova da sessão/tenant. Não reintroduzir o problema histórico de REPEATABLE READ antes da guarda.

### D.2. Troca de plano e dados existentes

- Upgrade: recursos novos só após contratação confirmada, nunca pelo clique de checkout; plano pendente mantém direitos confirmados anteriores.
- Downgrade efetivo para Essencial: contas, saldos, pagamentos, entradas e trilhas permanecem. Usuário autorizado consulta e quita/corrige obrigações já materializadas, inclusive oriundas de recorrência. Mantém exportação sob Gestão.
- Bloquear criação/extensão e edição em lote de séries; manter identificação da origem e data final da cobertura. Cancelamento individual legítimo continua possível conforme regras. Não apagar 12 ocorrências criadas quando o plano era Pro, não duplicar ao voltar para Pro e não gerar novas automaticamente.
- Relatórios/projeção novos ficam bloqueados; dados de origem continuam acessíveis. Se vierem a existir relatórios salvos, preservar arquivos gerados e acesso autorizado ao acervo; não prometer snapshots que hoje não existem. Nova geração continua avançada.
- **Teste → Essencial é o caso mais provável**, porque a troca de plano ativo ainda exige atendimento (`lib/assinatura/ofertas.ts:254`). Segue a mesma regra do downgrade: a série criada no teste continua pagável e corrigível, sem nova extensão. Abertura e total de despesas permanecem, por serem básicos.
- Trial que termina e inadimplência seguem paywall; downgrade não é cancelamento nem autoriza retenção de dados. Prazos de retenção/exclusão não são decididos nesta frente.
- Conferir recurso na execução de uma ação IA preparada antes da troca; mesma disciplina para API e eventual worker. Serializar mudança de contrato e operação sensível na ordem de locks compatível com assinatura.
- Identificar direitos prometidos por oferta antiga; não reduzir Pro/Premium, isentos ou legado via alteração retroativa de matriz. Se for necessária versão de direitos/snapshot de oferta, combinar com a frente de assinaturas. Não alterar preços nem a versão comercial global isoladamente.

### D.3. Inventário de recebíveis e oráculos por métrica

Primeira entrega da P1, ampliando este ponto de partida com filtros, unidade, status e limite de cada consumidor, por testes de caracterização:

| Consumidor | Métrica de que depende | Efeito a provar |
|---|---|---|
| `contarRecebiveis` e MCP (`ferramentas.ts:216-240,346`) | Cardinalidade da lista e saldo de obrigação | Contagem e lista usam a mesma relação canônica, e o teto recusa antes de materializar |
| Pix (`pixDaParcela`, `recebimento.ts:178-197`) | Saldo cobrável e elegibilidade | Valor e permissão de gerar o QR. O QR pode sair errado mesmo que o motor recuse a baixa depois |
| `prepararBaixa` e `baixa.ts:82-95` | Saldo cobrável e elegibilidade | Pré-validação coerente com a recusa do motor |
| `atencao-hoje`, `analisar-recebiveis`, `leituras/pagamentos` | Saldo cobrável, atraso e próxima parcela | Texto da IA igual ao da tela |
| CSV (`exportacao.ts:32-34`) e pacote bruto | Saldo da obrigação; tabelas brutas | Não exigem abertura. Colunas documentadas |
| Painel, Dashboard, festa e relatórios | Saldo cobrável e, à parte, caixa | Sem misturar as duas métricas |

MCP, CSV e pacote bruto mostram obrigação ou dados brutos, não caixa. Não exigem abertura, e abertura não amplia consentimento. Qualquer novo saldo acumulado calculado neles obedece a D-FIN-9.

A igualdade é por métrica, e as métricas não são intercambiáveis:

| Métrica | Fonte | Regra |
|---|---|---|
| Saldo cobrável vigente | Motor, sobre o item vigente do cronograma | Decide Pix e baixa, junto com o status de elegibilidade: trocar o número e manter o status antigo não basta. Não inclui taxa nem abertura |
| Bruto recebido e estornado | Motor, por item | Explica a parcela. Não é caixa |
| Caixa líquido por data | Movimentos efetivos | Taxa informada reduz. Devolução e estorno efetivos saem na data correta |
| Crédito e reserva | Motor contratual | Limita uso de saldo. Reserva não é saída de caixa |

| Caso | Caixa | Cobrável | Pix |
|---|---|---|---|
| R$ 1.000 quitados com R$ 20 de taxa | R$ 980 | R$ 0 | Não, sem cobrança de R$ 20 |
| R$ 1.000 recebidos, estorno de R$ 400, obrigação vigente nesse item (sem taxa) | R$ 600 | R$ 400 | Sim, R$ 400, se o item estiver elegível. Estorno de item fora do cronograma exige a reprogramação do motor |
| R$ 1.000 recebidos, redução reconhecida para R$ 600, devolução de crédito de R$ 400 pendente | R$ 1.000 | R$ 0 | Não. Crédito de R$ 400, reservado |
| O mesmo caso, com a devolução concluída | R$ 600 | R$ 0 | Não. Crédito zerado |
| Saldo de R$ 400 transferido do item A para o item novo B | Sem mudança | B: R$ 400. A: sem elegibilidade | Só por B, não pelo nominal de A menos estorno |

### D.4. Campos por superfície no básico

Vale para o JSON, não para a aparência da tela. Nomes em `código` existem hoje, salvo os marcados como propostos. Regras de operação, como a recusa de escrita de série, estão em D.1.

| Superfície | Operacionais permitidos | Analíticos proibidos no básico |
|---|---|---|
| `GET /api/admin/financeiro`, em `resumo.*` | `recebidoMesCentavos`, `pagoMesCentavos`, `aReceberCentavos`, `aPagarCentavos`. Propostos: `aPagar30DiasCentavos`, `emAtrasoReceberCentavos`, `emAtrasoPagarCentavos`, `movimentoPeriodoCentavos` | `saldoPrevistoCentavos`, retirado em todos os planos. `emAtrasoCentavos`, substituído pelos dois propostos |
| `GET /api/admin/dashboard`, em `numeros.*` | Os mesmos de `resumo.*`. Hoje `painelGeral` não informa o pago do mês a `resumo()` (`servico.ts:891`); calcular antes de exibir | Os mesmos de `resumo.*`, no caminho `numeros.*` |
| Contas a receber e a pagar | Vencimento, status e saldo de cada obrigação, inclusive futura e de série já materializada | — |
| Caixa realizado | `entradasCentavos`, `saidasCentavos`, linhas realizadas, saldos e motivo conforme C.2.1 | Linhas projetadas de `linhas` (hoje com `saldo: null`), curva, menor saldo e variação prevista |
| Festa, em `financeiroDaFesta` | `valorContratadoCentavos`, `recebidoCentavos`, `aReceberCentavos`, `recebimentos`, `despesas`, `custosCentavos` | `margemEstimadaCentavos` e `resultadoCaixaCentavos`, sempre `null` |
| Relatórios e projeção | — | Resposta inteira (403) |
| Copiloto | Obrigações, atrasos e movimentos | Curva, margem e saldo acumulado fora de C.2.1 |

Obrigação futura é permitida no básico: o teste verifica sua presença e a ausência dos campos analíticos, em vez de proibir qualquer data futura. `null` e campo ausente têm sentidos próprios: na festa, `null` indica valor analítico não incluído; no caixa, ausência de cobertura, conforme o motivo; `saldoPrevistoCentavos` deixa de existir. Cada teste verifica o caminho real e a expectativa específica do DTO. No HTTP completo, os caminhos ficam sob o envelope `data`: `data.resumo.*`, `data.numeros.*` e, na festa, `data.*`. Tela e aba antigas precisam tolerar `null` antes de o servidor passar a devolvê-lo (E.2).

## E. Etapas pequenas, dependências, migrations e recuperação

| Etapa proposta | Entrega e dependência | Schema / saída para próxima etapa |
|---|---|---|
| P0 — fechar contrato | D-FIN-1 a 13 decididas. Revisões do plano concluídas; fixar baseline, mapa de fontes e responsáveis por arquivos compartilhados. | Nenhum SQL. Casos numéricos esperados e matriz de direitos revisados. |
| P0.1 — corrigir datas de baixa | `hojeBrasilia()` nas telas e recusa de data futura em `pagarConta`. Independe de plano e das demais etapas. | Sem migration. Dados já gravados não são corrigidos automaticamente; levantar se há datas futuras, com autorização própria. |
| P1 — consolidar realizado existente | Inventário e oráculos de D.3, com caracterização antes de mudar; adaptador único do motor de pagamentos, compartilhando seleção entre contar e listar; estornos/devoluções, datas/taxas, títulos ativos, resultado por festa com saídas; retirar “Saldo previsto”, separar atrasos, a pagar por horizonte; rótulo de taxas; idempotência de despesa. | Correções de leitura podem dispensar migration. Provar antes de ampliar acesso a movimentos e saldo. |
| P2 — completar correções básicas | Abertura com revisões e conferência (C.2.1, C.2.2), obrigatória para qualquer saldo absoluto; liquidação de entrada manual, reversão de despesa; status parcial; UI de editar/cancelar conforme invariantes existentes. Cada escrita passa pelo gate de E.2. | Migration aditiva necessária para abertura; provável para movimentos manuais/reversões. Não criar novas tabelas para contas/recorrências já existentes. Sem backfill financeiro presumido. |
| P3 — decompor gates e liberar básico | Capacidade por ação; contratos de resposta; festa/painel/menu/IA/exportação, com regressão do legado. Depende de P1 e do escopo básico de P2. | Matriz TypeScript por si só não exige migration. Versionamento de direitos pode exigir, a confirmar com assinatura. Não alterar o gate antigo sozinho. |
| P4 — projetar compromissos existentes | Variação prevista sem abertura; curva de saldo e menor saldo só com abertura; ponte até início, atrasados explícitos, horizontes de 7, 30 e 90 dias, taxas e avisos de cobertura, inclusive conferência pendente. Depende do realizado corrigido da P1 e da abertura da P2. | Cálculo derivado pode ser sem migration; persistir data esperada, classificação/justificativa ou cenário requer extensão aditiva, sem sobrescrever vencimento. |
| P5 — terminar gestão das recorrências e análises | Contrato e migração de C.5: identidade, âncora, cursor, janela móvel, confirmação das séries legadas e série no DTO. Revisão de série e reconciliação dos relatórios existentes. Recorrência só é anunciada como diferencial depois disso. | Migrations aditivas: primeiro metadados e unicidade nova; depois retirada da chave antiga, com gate de E.2. Sem editar a 052. Não criar cron. Margem mantém definição/versiona qualquer evolução. |
| P6 — homologar e decidir publicação | Massa sintética, matriz de planos/papéis, regressão, UX desktop/móvel e aceite humano. Antes de qualquer promessa, alinhar site, ajuda e matriz. Refazer a prévia antes do aceite humano. | Banco/testes de escrita exigem autorização própria. Staging e produção têm aprovações separadas. Conferir o estado da recuperação de production registrado no vault antes de propor publicação. Nada autorizado por este documento. |

P2 pode ser dividido em abertura, reversão e manual. Se abertura ficar depois das outras partes, o produto mostra só o movimento do período e não vende saldo. Não disponibilizar a nova rotina como concluída se faltarem correções financeiras essenciais.

**Blocos por dependência.** P0.1 e a caracterização da P1 (inventário e testes do comportamento atual) não dependem dos contratos de abertura e série e podem ser pedidas à parte. Abertura depende de C.2.1, C.2.2 e E.2. A extensão de série depende de C.5 e E.2. O resto da rotina pode seguir sem a extensão, que continua sem chamador.

**Migrations eventuais, apenas desenho:** revisões de abertura com versão, conferências por origem, movimentos de liquidação manual, reversões ligadas à origem, metadados de expectativa, e âncora, cursor, modelo e competência de série. Exigir FKs coerentes com empresa, valores em centavos/numeric conforme padrão existente, índices por empresa/data e unicidade para retry/origem. Reusar 015/052 como base, jamais editar migrations publicadas. Não reservar número agora: verificar colisões em todas as branches/clones antes da implementação.

Compatibilidade: rollout aditivo, DTO com versão explícita, campos antigos preservados temporariamente para clientes atuais, exceto números retirados por estarem errados: “Saldo previsto” e qualquer saldo absoluto sem abertura; frontend e servidor devem concordar na candidata, e aba antiga com contrato incompatível recebe pedido de recarregar. Nunca autorizar tela antiga a receber dados avançados ao trocar somente menu. Não confiar em quantidade vazia para simular bloqueio: retornar motivo/capacidade de forma verificável. Atualizar fixtures de schema e manifestos de exportação junto de cada tabela nova.

Publicação em duas fases, em todos os recortes com nova semântica: primeiro o leitor (A), que entende tudo o que o escritor (B) poderá gravar; depois o escritor. Ver E.2.

Recuperação futura: desativar a **nova capacidade**/rota com guarda explícita lida no servidor (mecanismo ainda a planejar), preservar leitura/exportação e dados; reverter código só para versão compatível com schema/movimentos já gravados. Se código antigo ignora reversões novas, ele não é rollback seguro. Preferir correção para frente; nunca DOWN com dados. A 052 já tem guarda de down com dados/auditoria. Backup/restore e ensaio de recuperação só com alvo e autorização próprios.

### E.1. Coordenação com assinaturas e outras frentes

Zona compartilhada: `lib/assinatura/recursos-plano.ts` e teste, `limites-usuarios.ts`, `ofertas.ts`, `paywall.ts`, `planos-comerciais.ts` (contrato de tipos/versão), rota de autenticação, navegação/AdminShell, matriz `docs/MATRIZ_RECURSOS_PLANOS_20261010.md` e documentação de planos. Também `lib/site/catalogo.ts`, `components/site/Planos.tsx`, `components/site/secoes.tsx`, `lib/site/metadata.ts`, `docs/SITE_VENDA_20261008.md` pertencem à frente de vitrine, sem edição financeira nesta tarefa. `lib/site/catalogo.ts:54,63` (“Financeiro completo…”) precisará mudar junto com a grade; a mudança cabe à frente de vitrine, em coordenação.

No checkout comercial havia seis arquivos modificados: os quatro arquivos de vitrine acima e os dois documentos matriz/site. Foram preservados. O handoff deste plano deve listar arquivo, responsável, contrato de DTO e ordem de integração; uma pessoa por vez altera matriz/versão comercial. Fazer rebase/diff antes de iniciar cada recorte, sem sobrescrever mudanças de preço/desconto ou resetar o checkout alheio. Alterações de exportação, buscas nas APIs e contratos/pagamentos também precisam de coordenação quando recaírem nos mesmos arquivos.

### E.2. Matriz de schema, leitor e escritor

| Recorte | Schema primeiro | Leitor A precisa entender | Escritor B grava | Risco se voltar para antes de A |
|---|---|---|---|---|
| Abertura | Revisões e conferências | Saldo por C.2.1, motivo `null` e pendências | Revisão e conferência | Volta a mostrar saldo acumulado sem corte |
| Reversão de saída | Reversões ligadas à origem | Pago líquido das reversões em caixa, conta e resultado de caixa. Reverter pagamento mantendo a obrigação não muda o custo nem a margem contratual (C.4, D-FIN-6) | Reversão | Conta revertida aparece paga, e o caixa fica errado |
| Parcial manual | Movimentos de liquidação | Recebido pela soma dos movimentos, mantendo `recebido_em` legado | Liquidação parcial | Hoje `mapearManual` (`servico.ts:178-184`) lê 0% ou 100%: R$ 100 de R$ 300 viram 0 ou 300 |
| Série | Metadados e unicidade nova | Competência, cursor e ocorrências além do mês 24, sem depender de `horizonte_meses`. Série não confirmada segue pagável | Confirmação e extensão novas | Leitor antigo pode indicar cobertura errada; extensão antiga pode duplicar |
| Direitos | Sem schema previsto | Capacidades novas e alias antigo | Mudança da matriz | Básico fica bloqueado ou avançado fica aberto, conforme a direção |

Gates obrigatórios antes da primeira escrita de cada recorte:

1. A implantada e conferida no alvo, inclusive tolerância a `null` nas telas.
2. Versão mínima segura de retorno definida: depois da primeira escrita de B, não voltar para antes de A. O commit de A é fixado no momento da entrega. Voltar para A preserva dados e mantém bloqueados os escritores incompatíveis, não basta renderizar.
3. Guarda no servidor por operação, cobrindo API e IA, não só a tela. Desligar a escrita não esconde dados nem exportação.
4. Instâncias e abas antigas tratadas durante a troca.
5. Ensaio em alvo autorizado: A→B, gravar cada semântica, desligar a escrita, voltar para A e comparar leitura, exportação e obrigações.
6. Migration de retirada, como a da chave antiga da série, só depois de nenhuma versão de retorno permitida depender do que sai. A partir daí, A também impede a extensão antiga, cujo `ON CONFLICT` falharia.

## F. Critérios de aceite e plano de testes — não executados

| Grupo | Aceite verificável |
|---|---|
| Migração e abertura | Com importado e sem abertura, nenhuma superfície mostra saldo acumulado nem “menor saldo”. Com abertura, movimento anterior a D0 fica fora e importado a partir de D0 entra. R$ 0 confirmado difere de ausência de abertura. Só a Gestão confirma; em somente leitura, nem ela. |
| Conferência da abertura | Importação antes, em e depois de D0; lote repetido sem nova pendência; importação e correção concorrentes; dinheiro já lançado como manual; zero e negativo; correção de data e valor. Mesma lista de origens com valor, data, taxa ou estado alterados exige nova prévia, inclusive entre listar e clicar "Conferido". No lote, a comparação vale item a item, e o estado novo nunca é registrado como visto. Estorno de movimento conferido, retroativo e na data corrente. Reversão técnica de movimento conferido. "Conferido" concorrendo com troca de revisão. Uma revisão vigente, versão antiga recusada, pendência encerrada uma vez, saldo explicável e aviso igual em tela, Dashboard e Copiloto. Exemplo de C.2.2 fecha em centavos. |
| Saldo por período | As cinco linhas de C.2.1; correção de D0 para frente e para trás; D0 futura recusada; `null` com motivo, nunca zero; mesma resposta em tela, Dashboard e IA na mesma fotografia; se a exportação calcular saldo, a mesma regra. Abertura nunca conta como receita. |
| Datas | Às 21:30 de Brasília no último dia do mês, a sugestão é o próprio dia. Pagamento com data futura é recusado. Relógio fixo no teste. |
| Consistência entre leituras | Cada métrica de D.3 confere com seu próprio oráculo, sem igualar métricas diferentes. Casos: taxa, estorno parcial e total, devolução de crédito pendente e concluída, obrigação cancelada ou reduzida, cronograma misto, duas alocações, estorno seguido de novo pagamento, retry da baixa original. Comparar QR, pré-validação, confirmação do motor, MCP e CSV, em valor e elegibilidade. |
| Contagem | Parcelas preservadas e novas, substituição, manuais e canceladas: contar e listar concordam; teto aceito, teto+1 recusado antes de materializar. |
| Conservação de caixa | Exemplo C.3 fecha em centavos; a partir de D0, saldo final de um período = inicial do seguinte, na mesma fotografia/abertura. Trocar agrupamento não muda total. Valores grandes, zero, negativos válidos, taxas e arredondamento têm política única. |
| Recebimento/alocação | Um recebimento dividido entre duas parcelas conta uma vez no caixa; duas baixas parciais reduzem o saldo correto. Retry idêntico não duplica, payload divergente com mesma chave recusa, inclusive criação avulsa/recorrente, despesa pela festa e duas conexões concorrentes. |
| Cancelamentos e devoluções | Parcela cancelada não projeta; dinheiro recebido permanece até devolução efetiva. Pendente afeta previsão/reserva, concluída só realizado. Estorno parcial/total não duplica devolução, reabre cobrança apenas se cabível. |
| Despesas | Pagamento parcial reduz saldo sem apagar custo; reversão rastreável; edição/cancelamento de paga recusados conforme regra. Festa com apenas saída no período aparece no resultado de caixa. Categoria/festa de outro tenant recusadas. |
| Entrada manual / abertura | Entrada aberta liquida sem contrato fictício; parcial e estorno conservam saldo. Abertura não vira receita nem duplica histórico; D0, negativo, correção e lançamento retroativo testados. |
| Projeção | Separar realizado/previsto; sem abertura só variação, sem alerta de saldo; datas futuras, vencidas, hoje e sem data; ponte até início futuro; recebível incerto excluído com aviso; saída vencida não desaparece. Pagar antecipadamente tira previsão e acrescenta realizado na data efetiva. |
| Migração de séries | Fixture no schema da 052 com séries de 12 e 24, pagas, parciais, canceladas, datas editadas, colisão de vencimentos e festa antiga. Datas regulares com a última conta alterada só em valor, e outra só em categoria ou fornecedor; todas canceladas; calendário alterado para outro padrão regular. Mesmo valor com atributos diferentes, empate por campo e campos vazios, distinguindo "sem sugestão" de vazio escolhido, sem obrigar conteúdo em campo opcional. Lista de contas incompleta ou de outra empresa recusada na gravação única. Nenhuma extensão antes da confirmação, nem exceção individual usada como modelo. Edição ou cancelamento concorrente à confirmação, associação duplicada ou omitida, conta de outra empresa e retry da confirmação. Após retirar a chave antiga, série não confirmada segue pagável, corrigível, cancelável e exportável, sem extensão por rota, IA ou versão A. Pagamento, histórico e exportação disponíveis sem confirmar. Confirmação com trilha, versão e sem alterar contas existentes. Proposta calculada de novo dá o mesmo resultado, e confirmação concorrente é recusada. |
| Recorrência | 12 ocorrências, extensão além do mês 24, série parada por anos sem meses passados, cursor atrás, igual e à frente do mês atual, na extensão: limite com 24 competências e quantidades 1, 12, 24 e 25 truncadas no limite, virada do ano, início anterior ao piso recusado no servidor (cursor outubro/2023 com início novembro/2023 e outubro/2026; novembro/2026 aceito), meses pulados registrados só no intervalo real, retry depois de virar o mês sem recalcular, duas extensões seguidas, ocorrência movida sem duplicar nem ocultar obrigação, ocorrência movida para a data da seguinte, série nova com festa recusada, fim de mês (31→fevereiro→31→fevereiro), bissexto, retry, corrida edição × extensão, downgrade e retorno ao Pro, alteração só futura e cancelamento preservando pagas. Série nunca somada junto das ocorrências. Horizonte sem cobertura avisado. |
| Margem | Reversão de pagamento mantendo a obrigação reduz pago e caixa, sem mudar custo nem margem contratual. Contratado/custos por evento versus caixa por data de liquidação; taxa não contada duas vezes; despesas fora do mês do evento; manual vinculado; cancelamento parcial; ausência de custos identificada, sem lucro fictício; festa fora do escopo sem R$ 0. |
| Planos | Essencial opera avulsa e realizado; JSON conforme D.4 nos caminhos reais (`resumo.*` e `numeros.*`), por superfície, plano e papel, com teste positivo de obrigação futura e negativo de campo analítico, inclusive rota antiga e cliente antigo sem abertura; recorrente/projeção/relatório recusados pela API, inclusive payload forjado e URL direta. Pro/Premium têm o mesmo financeiro avançado. Gate antigo não fica aberto inadvertidamente. |
| Exceções comerciais | Trial/legado/isenta/schema 074 ausente preservados; plano inválido/erro falha fechado; somente leitura recusa mutação; exportação mantém exceção atual. Upgrade só confirmado; downgrade e Teste → Essencial preservam operações sobre obrigações existentes. |
| Papéis | Equipe do Essencial vê e opera despesas e movimentos, sem abertura nem exportação (D-FIN-7). Estado comercial × papel × capacidade: Gestão em somente leitura não confirma abertura; teste expirado sem contrato não escapa do paywall; ação de IA preparada antes do downgrade revalida direitos. Gestão/Equipe e papéis IA exercitados conforme permissões existentes; usuário inativo, membership revogada, empresa suspensa e ausência de vínculo recusam. Exportação só Gestão, inclusive caminho de suspensa. |
| Isolamento | Empresa A não lê/edita/aloca IDs de B; iguais chaves por empresa não colidem; nenhuma linha de B muda em criação/baixa/cancelamento de A. Troca de empresa e aba antiga invalidam contexto; cache/IA/exportação não misturam tenants. |
| Concorrência | Duas baixas não excedem saldo; pagamento × editar/cancelar; execução IA × downgrade; revogação × operação; leitura de caixa durante baixa não combina fotografias incompatíveis. Provas PostgreSQL futuras observam espera real, não só sleeps/mocks. |
| UX / desempenho | Valores explicáveis em desktop e celular, status parcial claro, aviso de cobertura, vazio diferente de erro/bloqueado, sem KPI avançado no JSON básico. Limite de período/volume; evitar materializar todas as parcelas para cada gráfico; medir custo com massa sintética. |
| Exportação / recuperação | Pacote completo inclui dados novos, inclusive revisões e conferências, manifestos/contagens/colunas coerentes e tenant correto; relatório premium separado do pacote bruto. Ensaio de E.2 por recorte, incluindo parcial manual, reversão, abertura revisada, série além do mês 24 e direitos, sem perda de trilha e sem reexpor capacidade bloqueada. |

Reaproveitar suítes `lib/financeiro/{calculos,servico,idempotencia,submissao}.test.ts`, `financeiro.postgres.test.ts`, `baixa.postgres.test.ts`, `lib/pagamentos/services/financeiro-core.test.ts`, `lib/assinatura/recursos-plano.test.ts`, `lib/admin/navegacao.test.ts`, `lib/inteligencia/recursos-plano-ia.test.ts`, testes da ação de conta, exportação e MCP. Acrescentar testes de comportamento por contrato novo, evitando só regex de nome de gate; `recursos-plano.test.ts:79-89` valida por regex e precisará ser reescrito na decomposição. Os números históricos dessas suítes não são resultados desta tarefa.

Casos numéricos obrigatórios acrescentados na rev. 2. Os valores descritos como “hoje” foram calculados com as funções puras atuais, sem banco. Os demais são o resultado esperado:

- Sem abertura, recebeu R$ 5.000 e pagou R$ 4.000: movimento do período R$ 1.000, nenhum saldo.
- Com abertura de R$ 8.000 e o mesmo período: saldo R$ 9.000.
- Parcela de R$ 1.000, recebida, com estorno de R$ 400 e obrigação ainda vigente nessa parcela do cronograma: caixa R$ 600 e cobrável R$ 400. Hoje o financeiro mostra “Pago” e saldo R$ 0. Demais casos em D.3.
- Em atraso: R$ 5.200 a receber e R$ 3.000 a pagar aparecem separados. Hoje somam R$ 8.200.
- Conta de R$ 300 com R$ 100 pagos: parcial, R$ 200 pendentes. Hoje o status é “A pagar”.
- Aluguel dia 08, março movido para 10, série estendida: março fica com uma conta. Hoje a extensão recria 08/03.
- Série 31/01: 28/02 e depois 31/03, também depois de duas extensões.
- Abertura em 06/11, consulta de novembro inteiro: movimentos do mês visíveis, saldo inicial `null` e saldo final = abertura + movimentos desde 06/11.

Ordem futura: revisão do contrato → unitários puros → integração com banco descartável especificamente autorizado → rotas e navegador com massa sintética → regressão de assinaturas/exportação/IA → homologação em staging autorizada → decisão de publicação própria. O plano de banco não autoriza criar cluster, rodar migrations, seeds ou consultas agora.

## Decisões e recomendação final

| Decisão | Recomendação | Estado |
|---|---|---|
| D-FIN-1 — grade | Básico nos três; projeção, recorrência e relatórios/margem no Pro/Premium; mesmo avançado nos dois. | **Decidida por Felipe em 06/11: aprovada.** Sem entrevista nem piloto. |
| D-FIN-2 — despesas básicas | Avulsas completas, futuras e parciais, com festa opcional; sem teto artificial; correção auditada incluída. | **Decidida em 06/11: aprovada.** |
| D-FIN-3 — downgrade | Dados e quitação/correção permanecem; séries não expandem; exportação preservada; nova análise avançada bloqueada. | **Decidida em 06/11: aprovada**, com Teste → Essencial sob a mesma regra. Compatibilizar ofertas prometidas. |
| D-FIN-4 — promessa de saldo | Inicialmente saldo registrado; abertura validada para incluir dinheiro anterior, sem chamar de conciliação bancária. | **Sequência decidida em 06/11, contra esta recomendação:** ver D-FIN-9. Segue sem chamar de conciliação bancária. |
| D-FIN-5 — projeção | Recebíveis vencidos sem data fora da curva principal; pagar vencido provisionado na referência; cenários/avisos explícitos. | **Decidida em 06/11: aprovada**, com horizontes de 7, 30 e 90 dias e sem cenário com atrasados na primeira entrega. |
| D-FIN-6 — definição de margem | Conservar margem estimada contratual e caixa separados; taxas/rateios/receitas extras só com definição versionada. | **Decidida em 06/11: aprovada.** |
| D-FIN-7 — Equipe | Manter o acesso operacional igual ao do Profissional, sem papel novo, com aviso na ajuda; exportação só para Gestão. | **Decidida em 06/11: aprovada.** |
| D-FIN-8 — festa no Essencial | Despesas e total vinculados, sem margem nem percentual. | **Decidida em 06/11: aprovada.** |
| D-FIN-9 — abertura | Saldo acumulado só com abertura confirmada; sem ela, movimento do período e variação prevista. | **Decidida em 06/11: aprovada.** Propostas de corte, confirmação e convite em C.2. |
| D-FIN-10 — conferência da abertura | D0 preenchida com hoje; pendência só na janela de D0 até a véspera da confirmação; “A conferir” sem compensação automática. | **Decidida em 06/11: aprovada**, com o limite de não avisar importação com data no dia da confirmação ou depois. |
| D-FIN-11 — janela da recorrência | Limite móvel de 24 competências, contando o mês atual, acionado pela pessoa, sem cron. | **Decidida em 06/11: aprovada.** |
| D-FIN-12 — série parada | Não gerar meses passados; registrar o salto; conta esquecida é lançada como avulsa. | **Decidida em 06/11: aprovada.** |
| D-FIN-13 — série antiga | Confirmar dia e modelo antes da primeira extensão, com sugestão; pagar, corrigir e exportar seguem liberados. | **Decidida em 06/11: aprovada.** |

**Recomendação:** corrigir as datas de baixa e caracterizar o comportamento atual dos recebíveis, adotar a divisão aprovada, corrigir/consolidar o dinheiro realizado e decompor o gate antes de liberar o básico; depois entregar curva projetada e completar a gestão da recorrência sobre a infraestrutura existente. Recorrências e margem são capacidades existentes a preservar, fechar e homologar, não módulos a reconstruir.

Pontos de aceite ainda necessários: autorização de implementação por recorte, começando pela P0.1, implementação dos deltas, revisão independente do código e homologação com casos/planos/papéis. A aceitação comercial continua sem entrevista nem piloto. **Não há autorização de implementação ou publicação nesta nota.**

## Registro desta rodada

Realizado: leitura de código/documentação, confirmação de refs e deploy, inspeção de quatro telas em staging, comparação do delta mais recente, redação deste planejamento e atualização do Obsidian. Não executados: testes do produto, SQL, migrations, scripts de banco, mutações de negócio, alterações de permissões, IA paga, commit/push/deploy. Verificação documental: conteúdo, links locais e diff; não substitui testes financeiros.

## Prévia interativa e reparo de inicialização — 06/11/2026

Felipe pediu para visualizar antes de implementar. Foi preparada uma demonstração separada, com empresa e valores fictícios, troca entre Essencial/Profissional/Premium, receber, pagar, realizado, projeção, margem por festa, despesa e pagamento parcial simulados. Não há conexão com o produto nem escrita financeira real. A grade continua proposta; não houve autorização de implementação.

Arquivo local: [financeiro-iafest-previa.html](<C:/Users/Glass/.codex/visualizations/2026/11/06/01a1b275-7274-7d33-b2f9-c669eb0fddb7/financeiro-iafest-previa.html>).

Felipe reportou `Error: Inline visualization failed to start`. O reparo local removeu a importação externa do gráfico e o helper opcional de design, desenhou a curva com SVG local, adiou a inicialização até o DOM estar pronto e protegeu a leitura/gravação opcional de estado. Acrescentou conteúdo inicial estático e validação de data inválida sem exceção. Não foi obtido stack trace do host; portanto a causa específica do erro relatado não foi comprovada.

Validação: sintaxe válida, fragmento sem documento completo, sem imports/chamadas de rede; 88 verificações em DOM simulado cobriram inicialização imediata/tardia, host indisponível, estado inválido, seis telas nos três planos, parcial sem dupla contagem, despesa nova e data inválida. Isso não equivale a teste em navegador nem a homologação do produto. A confirmação no visualizador inline permanece pendente da nova renderização. Nenhum SQL, migration, permissão, preço, assinatura, código do produto ou ambiente foi alterado.

## Revisão 2 — 06/11/2026

Incorpora a [revisão independente de 06/11](<../../Kidmais-Manager-Second-Brain/02 - Kidmais Manager SaaS/07 - Roadmap/Evolucao financeiro basico e avancado 20261106.md>), registrada no vault, e as decisões D-FIN-1 a D-FIN-9 de Felipe. O registro completo dos achados e cenários continua lá.

Mudanças de conteúdo:

- **Abertura:** saldo acumulado só com abertura confirmada. Sem ela, movimento do período e variação prevista, em toda superfície.
- **KPIs:** “Saldo previsto” sai como correção de defeito; atrasos ficam separados; a pagar passa a ter recorte de 30 dias.
- **Festa:** total de despesas no básico, sem margem.
- **Equipe:** acesso mantido no Essencial, sem abertura nem exportação.
- **Projeção:** horizontes de 7, 30 e 90 dias, sem cenário com atrasados na primeira entrega.
- **Recorrência:** extensão redesenhada antes de ser exposta; série com festa recusada.
- **Ordem:** nova P0.1 para datas, e P1 ampliada com consumidores, KPIs e idempotência.
- **Aceites:** migração, datas, consistência entre leituras e casos numéricos.

Limites: a rev. 2 é só documental, feita sobre leitura de código e cálculos com funções puras. Nenhum defeito foi reproduzido em banco, nenhum teste do produto foi executado e o host inline não foi testado. Sem SQL, migration, permissão, commit, push ou deploy. A prévia não foi alterada e ainda não reflete esta revisão; abertura, “Saldo previsto” e margem na festa divergem dela. Os itens “Propostas da rev. 2” em C.2 são sugestões, não decisões de Felipe.

## Revisão 3 — 06/11/2026

Responde à [revisão independente da rev. 2](<../../Kidmais-Manager-Second-Brain/02 - Kidmais Manager SaaS/07 - Roadmap/Evolucao financeiro basico e avancado 20261106.md>), que reprovou a implementação integrada com 2 P1, 4 P2 e 1 P3. D-FIN-1 a 9 não foram reabertas.

| Achado | Tratamento | Onde |
|---|---|---|
| R2-1 (P1), conferência da abertura | Revisão vigente única, versão esperada, conjunto conferido por identificador, pendência derivada, três formas de resolver | C.2.2 |
| R2-2 (P1), migração de séries | Competência imutável, âncora, cursor, janela móvel, classes demonstrável e ambígua, ordem da chave antiga | C.5 |
| R2-3 (P2), período e D0 | Cobertura de saldo separada da de movimentos, cinco casos, D0 futura recusada | C.2.1 |
| R2-4 (P2), contagem | `contarRecebiveis` no inventário, seleção compartilhada, teto e teto+1 | A.1, D.3, F |
| R2-5 (P2), métricas | Quatro métricas com oráculos próprios e casos de Pix | D.3, F |
| R2-6 (P2), recuperação | Matriz por recorte, incluindo parcial manual e série, com gates antes da primeira escrita | E.2 |
| R2-7 (P3), campos do JSON | Campos permitidos e proibidos por superfície; exceção para saldo sem abertura | D.1, D.4, F |

Também acolhe as observações do parecer: Equipe orientada a pedir à Gestão, texto do formulário, P4 dependente do realizado corrigido, testes de estado comercial × papel × capacidade e P0.1 e caracterização da P1 separáveis.

**Propostas para Felipe confirmar:** D0 preenchida com hoje; pendência só na janela conferida; "A conferir" sem compensação automática; janela de 24 meses à frente; série parada sem gerar meses passados; série ambígua com extensão bloqueada até confirmação. Nenhuma altera D-FIN-1 a 9.

**Limites.** Só documental: leitura de código, sem SQL, migration, banco, teste do produto, commit, push ou deploy. C.2.2, C.5 e E.2 são desenhos ainda não exercitados. O critério "demonstrável" e a quantidade de séries ambíguas em dados reais não foram medidos. A prévia não foi alterada e ainda diverge do plano.

## Revisão 3.1 — 06/11/2026

Responde à [revisão independente da rev. 3](<../../Kidmais-Manager-Second-Brain/02 - Kidmais Manager SaaS/07 - Roadmap/Evolucao financeiro basico e avancado 20261106.md>): 0 P1, 1 P2 e 2 P3, com P5 bloqueada. R2-1, R2-3, R2-4, R2-5 e R2-6 foram considerados fechados no nível do plano.

| Achado | Tratamento | Onde |
|---|---|---|
| R3-1 (P2), modelo da série antiga | As datas não provam âncora nem modelo. A migration só cria colunas. Toda série antiga passa por confirmação de dia e modelo antes da primeira extensão, com sugestão, sem alterar contas | C.5, D-FIN-13, F |
| R3-2 (P3), cursor e janela | Fórmula com limites inclusivos, precedência do cursor, escolha de início limitada e exemplos | C.5, D-FIN-11, D-FIN-12, F |
| R3-3 (P3), caminho do Dashboard | Linhas separadas para `resumo.*` e `numeros.*`; campos propostos marcados; campos da festa nomeados | D.4, F |

Observações do parecer também acolhidas: resumo da conferência com atributos financeiros além do identificador; pendência por origem tipada; correção de abertura como nova conferência completa; "Conferido" recusado depois de troca de revisão; casos de D.3 reescritos conforme a conferência contra o motor; reversão subordinada à margem contratual; retorno para A com escritores bloqueados; expectativas distintas para `null` e campo ausente.

Felipe aprovou em 06/11 as propostas restantes, agora D-FIN-10 a D-FIN-13. Quem confirma a abertura e o convite na tela continuam como propostas de C.2, sem objeção no parecer.

**Limites.** Só documental: sem SQL, migration, banco, teste do produto, commit, push ou deploy. A confirmação de séries antigas, a fórmula da extensão e os gates são desenhos não exercitados. Não foi medido quantas séries existem em dados reais. A prévia não foi alterada e ainda diverge do plano.

## Revisão 3.2 — 06/11/2026

Responde à [revisão focal da rev. 3.1](<../../Kidmais-Manager-Second-Brain/02 - Kidmais Manager SaaS/07 - Roadmap/Evolucao financeiro basico e avancado 20261106.md>): 0 P1, 1 P2 e 0 P3 comprovados. Parecer por recorte para pedir autorização:

| Recorte | Parecer sobre a rev. 3.1 | Condição |
|---|---|---|
| P0.1 | Aprovado | Separável. Não é autorização de execução |
| P1 | Aprovado com ressalvas | Caracterização e prova dos consumidores antes de alterar a consolidação |
| P2 | Aprovado com ressalvas | Conferir atributos na resolução; gates executados na candidata |
| P3 | Aprovado com ressalvas | JSON por plano e papel, com envelope, rota e cliente antigos. Depende de P1 e P2 |
| P4 | Aprovado com ressalvas | Dependências de realizado e abertura; aceites de `null` e conferência |
| P5 | Reprovado | R31-1, tratado abaixo |

| Item | Tratamento | Onde |
|---|---|---|
| R31-1 (P2), extensão no passado | Piso = maior entre mês atual e sucessor do cursor; início fora da faixa recusado no servidor; salto registrado só no intervalo real | C.5, F |
| H31-1, sugestão do modelo | Campo a campo, com empate sem sugestão | C.5, F |
| H31-2, atributos em "Conferido" | Envia e grava a versão dos atributos vistos | C.2.2, F |
| H31-3, versão da confirmação da série | Cobre a fotografia de todas as contas; cursor igual à maior competência | C.5, F |

Nenhuma decisão de D-FIN-1 a 13 mudou: R31-1 faz a fórmula cumprir D-FIN-12.

**Limites.** Só documental: sem SQL, migration, banco, teste do produto, commit, push ou deploy. A fórmula desta revisão foi ensaiada em memória nos exemplos de C.5 e nos contraexemplos do parecer; não é teste do produto. A prévia não foi alterada e ainda diverge do plano.

## Parecer da P5 sobre a rev. 3.2 — 06/11/2026

O Astra aprovou a P5 com ressalvas para pedir autorização: 0 P1, 0 P2 e 0 P3 comprovados, com ensaio em memória de 17 verificações da fórmula. Restam três hipóteses a provar na candidata, já incluídas em F: campos opcionais vazios (H32-1), conferência individual e em lote concorrente (H32-2), e fotografia integral com gates da série (H32-3). Provas transacionais continuam obrigatórias; o ensaio não as substitui. Este registro não muda o contrato nem autoriza implementação.

## Decisões posteriores à rev. 3.2 — 07/11/2026

- **Prévia:** refeita e aceita por Felipe em 07/11/2026.
- **Equipe, complemento de D-FIN-7:** Felipe confirmou que a Equipe também vê e usa "Corrigir baixa" e "Cancelar saldo". Abertura e exportação continuam só com a Gestão.
- **P0.1:** LIVE em staging e production.
- **P1:** autorizada por Felipe em 07/11/2026. P2 a P6 seguem sem autorização.
