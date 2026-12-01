## Integração de contratos históricos ao Core + agenda por empresa e unidade (061/062)

Branch: `feat/contratos-importados-integracao-20261002` → `staging` (base `6ee59c9`). Commits: `8fa23d5`, `c9ac322`, **`1f7afed`** (correções das revisões independentes R2–R6). Head atual: `1f7afed`.
**Para revisão independente antes de qualquer publicação.** Esta PR não aplica migration, não altera configuração e não faz deploy.

### O que entra

**Integração de contrato importado (migration 061)**
- Contrato histórico assinado em papel vira contrato do Core com **conferência histórica**: versão 1 `CONFERENCIA_PAPEL`, sha256 do original e operador autorizado. Não há assinatura digital, OTP ou comprovante fabricado.
- Festa, agenda, contas a receber e fluxo de caixa pelos serviços nativos, numa só transação, com idempotência (vínculo único por importação; repetição devolve o resultado gravado).
- Fluxo em etapas (contrato e cliente → festa e agenda → pagamentos → revisão do servidor), com "Integrar ao sistema" para importações existentes, sem backfill.
- Evento passado vai ao Histórico sem ocupar a agenda; remarcado, volta a ocupar e a ser validado.
- Pagamentos: não pago, parcial, pago ou "não conferido", este último vira pendência visível. "À vista/entrada/30%" não comprova pagamento. Reconciliação em centavos.

**Agenda por empresa e unidade (migration 062)**
- Conflito e bloqueio por recurso (empresa/unidade), com as mesmas regras e mensagens da 019/061. O lock por data continua global: só causa espera.
- **Habilitação explícita de unidade (D6 = opção A):**
  - a unidade só recebe agenda depois de habilitada pelo **Representante autorizado** da empresa, com motivo e auditoria;
  - o banco confere de novo o operador e guarda um histórico imutável;
  - **nenhuma unidade é habilitada automaticamente**;
  - o status `SUSPENSO` da 043 nunca vale como permissão.
- **Revogação = suspensão administrativa:**
  - reservas existentes ficam e continuam ocupando;
  - novas contratações, mudanças de data/horário, bloqueios e turnos na unidade passam a ser recusados;
  - correções sem mudança de horário, operações financeiras e cancelamento continuam permitidos.
- Disponibilidade pública só com `AGENDA_PUBLICA_EMPRESA_ID` (e unidade opcional) configurados no servidor. Sem contexto, a consulta pública fica indisponível; ela nunca mostra a agenda de todas as empresas.
- Painel de Disponibilidade com prova de tenant, seletor de unidade e seção "Unidades na agenda".

### Flag
`CONTRACT_IMPORT_INTEGRATION_ENABLED` fica **desligada por padrão**. Ela só controla a API de integração e **não protege os módulos nativos** contra as migrations.

### Legado sem escopo (atenção)
Depois da 062, **continuam bloqueando todas as empresas** até reparo explícito:
- contratações sem `empresa_id`;
- bloqueios sem dono (todos os existentes).

O levantamento (somente leitura) e os reparos estão em `database/repairs/`. **Não anunciar isolamento completo da agenda** enquanto houver esses registros.

### Compatibilidade
| Código \ schema | 057 | 061 | 062 |
|---|---|---|---|
| Anterior a esta PR | como hoje | **Festa e assinatura pública 503** | **503** |
| Esta PR | como hoje (agenda global) | agenda global; integração indisponível | isolamento por empresa/unidade |

**Publicar o código em todas as instâncias antes de aplicar a 061.** Nunca voltar ao código anterior com 061/062 aplicadas.

### Rollback
- **061:** só antes de qualquer integração (restaura 019/057 byte a byte). Com integrações: desligar a flag e corrigir para frente.
- **062:**
  - recusa com turno ativo por empresa;
  - **recusa com reservas simultâneas em recursos diferentes** (empresas ou unidades habilitadas diferentes no mesmo horário). Nesse caso não há volta para a agenda global;
  - é **suave** com escopo ou habilitação gravados: remove as regras, preserva os dados e mantém a guarda do histórico de habilitação. A 062 pode ser reaplicada.

### Testes
**Locais (03/10/2026)**
- `npm run check:v1:static`: 1773/1773 testes unitários, 103/103 do harness, ESLint (1 aviso preexistente), `tsc` e `next build` aprovados.
- Roteiro de UI `scripts/importacao-revisao.ui.cjs`: 10/10.
- `production.test.mjs`: 37/37, e 37/37 na simulação 060 + 061 + 062.

**Banco real: cluster PostgreSQL 18 sintético local, autorizado**
- Ambiente: `127.0.0.1:55498`, `kidmais_descartavel`. Criado, usado e **removido**. Não acessou 5432, `kidmais_manager`, staging nem produção.
- **Rodada final: 35/35 execuções** (31 arquivos; Festa e estorno também com 061 e com 062 aplicadas).
- Revalidação antes desta PR: `agenda-062` 14/14.
- Cobertura:
  - compatibilidade antes da 061, depois da 061 e depois da 062;
  - duas unidades habilitadas no mesmo horário, conflito na mesma unidade e recusa de unidade não habilitada;
  - revogação com reservas preservadas, revogação concorrente e unidade revogada aceitando correção, financeiro e cancelamento;
  - isolamento por empresa, bloqueios por alcance e concorrência entre fluxo nativo e importação;
  - remarcação histórica, rollback suave/reaplicação e repetição sem duplicar financeiro.
- Guardas do cluster:
  - conexões explícitas, sem `PG*` herdado e sem carregar senha;
  - identidade que aborta em qualquer divergência;
  - pré-condições de diretório e porta;
  - limpeza que valida caminho e junction.

**Homologação:** não iniciada.

### Coordenação
- **#80 (WhatsApp/060): fora desta entrega (decisão de 04/10/2026); a #91 segue sozinha.** Referência para quando a #80 vier: conflito só de inventário (`check-migrations.mjs`, `production.test.mjs`, `regressao-v1-selecao.cjs`). Resolução por união, 060 antes de 061/062; simulada com 37/37. O conflito em `arquitetura.test.ts` já existe entre a #80 e `staging`.
- **#84:** nenhum conflito novo; os conflitos dela (`conversa.ts`, `aceite-operacional.test.ts`) já existem contra `staging`. Ao resolver `aceite-operacional.test.ts`, manter o novo parâmetro `empresaId` da porta `horarios`.

### Correções das revisões R2–R6 (commit `1f7afed`)
- **Exceção histórica de vencimento** (parcela posterior à festa que consta do contrato original, confirmada pelo operador): só para as parcelas do **plano histórico comprovado** (versão 1 do pagamento da integração, confirmação por número e vencimento). Vale no serviço e no banco: a 061 troca **uma única condição** de `kidmais_015_validar` (`AND NOT kidmais061_excecao_historica(...)`); precheck exige o corpo exato da 015, o rollback o restaura byte a byte, o postcheck confere. Contratos nativos inalterados (a função devolve falso).
- **Revisão de contrato histórico no horário original fora dos turnos atuais:** permitida só com o destino exato (data, início, fim e turno); intervalo conferido na própria transação contra reservas e bloqueios do recurso. Destino novo (inclusive duração) segue as regras oficiais.
- **Duplicidade:** busca complementar entre datas (mesmo documento; data lida no documento; dia/mês trocados; até 90 dias com dois sinais; mesmo CPF/telefone em outro cadastro). Nada é unido nem recusado automaticamente: "É outro contrato" com motivo, auditado com data, alcance e sinais. Candidatos no hash da revisão.
- **Nova ordem de locks da integração:** unidade → **trava de duplicidade por empresa** (`kidmais:importacao-duplicidade:<empresa>`) → reconsulta → data → contratação. Fluxos nativos não usam essa trava.
- Página pública e resumo PDF do contrato histórico sem dados inventados ("Não informado"); caminho financeiro oficial depois de revisão; testes PostgreSQL só com opt-in e identidade validada; reparos 062 com pausa de escritas documentada e locks em ordem.

### Resultados R6 (04/10/2026, árvore local = `1f7afed`, não mesclada com a #80)
- **Sem banco:** `check:v1:static` 1826/1826 + 103/103, ESLint (1 aviso preexistente), `tsc`, `next build`; UI 10/10.
- **Cluster PostgreSQL sintético** (`127.0.0.1:55498`, `kidmais_descartavel`; criado, usado e removido; sem 5432, `kidmais_manager`, staging ou produção): rodada focada 061 24/24 e 062 21/21; **regressão completa 35/35 execuções, 214/214 testes, 0 falhas, 0 deadlock** (relatórios e `server.log`).
- Comprovado: revisão e assinaturas nativas no horário histórico; remarcação válida, conflito e mudança de duração recusados; duplicados entre datas e nova revisão quando surge candidato; confirmações concorrentes em datas e unidades diferentes com revogação; empresas diferentes sem compartilhar a trava; sem regressão na exceção financeira nem nos nativos.
- Defeito de produto encontrado na R5 e corrigido: o gatilho diferido da 015 recusava no commit a parcela histórica preservada.

### Validação final da candidata (04/10/2026)
- Candidata: head `1f7afed1d845888b0815c822b45a7308a524a2fa` sobre `origin/staging` `6ee59c91d263d2059323e7adf41a21f8a80ca874` (staging inalterado e contido no head; merge sem conflito, árvore final = `1f7afed`).
- **Sem a 060 (#80 fora desta entrega):** inventário 059 → 061 → 062; a 061 exige 043, 054, 055c/055d e 057; a 062 exige 061 e 043; nenhuma dependência de WhatsApp. Verificadores operacionais 37/37.
- `check:v1:static` 1826/1826 + 103/103, ESLint (1 aviso preexistente), `tsc`, `next build`; UI 10/10.
- Cluster sintético (inventário real a partir do schema vazio, sem 060): focada 061 24/24 e 062 21/21; **completa 35/35 execuções, 214/214, 0 falhas, 0 deadlock**; cluster removido.
- CI `ci` em `1f7afed`: sucesso (https://github.com/felipemenegaz-debug/kidmais-manager/actions/runs/37173245213).

### Limitações conhecidas
- Ausência de deadlock comprovada **só** nos cenários executados; não comprovada para revogação da unidade de quem já segura a trava da empresa (sem ciclo pela análise), filas longas com revogações sucessivas e reparos concorrentes com escrita.
- **Duplicidade concorrente entre fechamento nativo e importação histórica não é serializada** (só a integração usa a trava): fechamento nativo não commitado em outra data/horário não é visto; o mesmo horário segue protegido pela agenda.
- Data divergente além de 90 dias (que não seja a lida nem dia/mês trocados, sem o mesmo arquivo) não aparece como candidata; na janela, um sinal não basta.
- Confirmações de contratos históricos da mesma empresa ficam em fila.
- Capacidade = limite de convidados do pacote (preço), conferida de forma estática.
- O teste de conflito do horário preservado não exercitou especificamente o gatilho do hold da revisão.
- A #80 não entra nesta entrega; quando entrar, o inventário (060) e os verificadores precisarão de validação própria.

### Plano de staging
Em `docs/CONTRATOS_IMPORTADOS_INTEGRACAO.md`, seção 9, de S1 a S17: cada operação com a autorização necessária (merge, deploy, ensaio em clone, migrations, levantamento, reparos, habilitação de unidades, env e homologação).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
