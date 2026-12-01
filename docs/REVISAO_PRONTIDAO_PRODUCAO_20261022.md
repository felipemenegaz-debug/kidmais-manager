# Revisão de prontidão para produção — 22/10/2026

## Parecer e limites

**Não há evidência suficiente para liberar tudo nem abrir autoatendimento comercial irrestrito.** O núcleo já está publicado; a pendência é fechar a candidata comercial e sua operação. Oferta inicial apenas com o núcleo continua sendo a decisão registrada. Marketing/WhatsApp/IA precisam de aceite específico antes de serem prometidos como operação completa.

Revisão de prontidão por leitura de código, CI, pareceres, Obsidian e metadados atuais GitHub/Render. Não é auditoria integral de cada linha nem nova execução da regressão. Nenhum banco, secret, envio, cobrança, migration ou deploy foi operado. Testes históricos abaixo pertencem aos respectivos autores/revisores. HTTP health tentou ser lido por PowerShell (falha de resolução de host) e ferramenta web (inacessível); disponibilidade HTTP atual ficou **não verificada**, sem concluir indisponibilidade do serviço.

## Estado reconciliado

| Área | Evidência atual | Interpretação |
|---|---|---|
| Produção web | Render `srv-dak77m2d0e5s73b8rkkg`, `aeca2c274b061ceaa1e61b3309e86c163ced4d0f`, deploy `dep-dbc8q7navr4c73f7sojg` LIVE | PR #200 publicada; inclui consentimento IA e código D-C4. Não prova schema aplicado |
| Staging web | Render `srv-daif418ae00c73e8k2gg`, `326895eaef59eb926e34397220df333cdf754b4e`, deploy `dep-dbcoc2brjlhs73e5r2k0` LIVE | #201 exportação e #202 devolução integradas e publicadas; produção ainda não tem essas entregas |
| Configuração de deploy | Branches production/staging corretas; auto-deploy OFF nos dois | Não reutilizar a antiga alegação de produção apontando para staging |
| Cron produção | Existe, `crn-dbbjbt0u01pc73e0a3m0`; deploy `dep-dbbjbtgu01pc73e0a4h0`, SHA `7ce0916` | Versão anterior à D-C4. Histórico diz modo aguardando; env efetiva não consultada. Atualizar versão e comprovar conferência antes de depender dele |
| CI #202 | Run 39717637101, SHA de integração `de49c75`, success | Workflow executa unitários, lint, TS, build e verificadores simulados; não executa PG nem Playwright |
| S3 cadastro | Registro de 20/10 PASS | Não tratar como nunca homologado |
| S4 pagamento/renovação | #197 e nota da nova janela: PASS; S4-N pela tela PASS, restauração confirmada | Antigo 401 foi superado. Prova de sandbox; não de cobrança real nem do novo estorno |
| E-mail produção | Nota V6: envio único e recebimento confirmado por Felipe em 20/10 | Transporte comprovado historicamente. Não equivale aos avisos automáticos de cobrança |
| Bloqueios globais | Nota do reparo: cinco reparados, CONFERIR final positivo | Não reaplicar o reparo por causa de checklist antigo |
| 088 / 089 | #200 registra 088 aplicada em staging. Não localizada prova operacional da 088 em produção nem da 089 em staging nesta revisão | Confirmar registros/postchecks, sem presumir aplicação ou ausência pelo deploy |

## Bloqueios e decisões

1. **Devolução:** código revisado e no staging; falta comprovar 089 aplicada, executar ensaio sandbox do §6 de `CANCELAMENTO_DEVOLUCAO_20261021.md`, definir vaga Fundador e fechar fila/aviso de tratamento manual. Manter estorno automático desligado até aprovação do ensaio. Promover código integrado com exportação antes da 089; conferir depois.
2. **Exportação:** revisão rodada 2 aprovada com ressalvas. Fechar P2-2 (procedimento de suspensão por segurança), P2-5 (inventário/linhas sem empresa, execução autorizada) e homologar no staging. A integração da tabela 089 já foi feita (#202). Testar capacidade do processo web real: revisão mediu 430 MB com PDFs grandes; produção dispõe de 512 MB. É risco de capacidade a medir, não OOM comprovado.
3. **E-mails de cobrança:** pacote local 087, revisão com P2-1: aviso já no dia do vencimento pode induzir pagamento duplicado. Corrigir para o dia seguinte e explicar compensação do boleto. Integrar com os novos avisos de cancelamento para evitar duplicidade; revisar delta, publicar/homologar o job e reconciliar a 087 fora da ordem numérica com 088/089. No checkout publicado não foi encontrado `ASSINATURA_AVISOS_EMAIL` em `lib/assinatura`.
4. **Textos e controles de privacidade:** v2 continua minuta/local; novo CNPJ, identificação, evidências de prestadores, reaceite e validação final pendentes. Decisões sobre encarregado, retenção e IPCA já constam como tomadas: não pedi-las de novo. Controles ainda descritos como ausentes: exclusão após suspensão, tratamento de saúde em texto livre, exclusão de documentos importados e execução periódica da retenção WhatsApp. Procedimentos de backups, direitos e incidentes existem localmente; precisam ser operacionalizados. Distinguir procedimento manual aceito de automação implementada. Isto relata o gate existente, não constitui parecer jurídico novo.
5. **Cobrança real:** comprovar configuração da conta vendedora, credenciais próprias, webhook, parâmetros fiscais e fluxo operacional. Estado atual não foi inspecionado por valores de env nem por API do Asaas. O cron existe, mas seu código está atrasado e a habilitação efetiva não foi comprovada.
6. **Marketing/WhatsApp/IA completos:** fechamento funcional Marketing ainda aguarda revisão/execução dos planos v3, PG e staging. Restam prova positiva da automação, idempotência, origem/campanha, permissões e isolamento nos três filtros do motor. Conexão/onboarding WhatsApp por empresa, recebimento, transporte e retenção exigem prova própria; OTP ready não atesta atendimento operacional. Podem ficar fora da primeira oferta do núcleo, conforme decisão registrada.
7. **Consolidação documental:** os índices ainda dizem LOCAL/sem PR para entregas publicadas e alguns roteiros antigos sugerem repetir passos já concluídos. Usar este retrato com fontes, revalidar antes de operar e preservar o histórico.

## Matriz dos testes que faltam

Legenda: **pendente comprovado** = roteiro/parecer declara não concluído; **revalidar candidata** = já há provas anteriores, mas a composição final mudou; **evidência não localizada** = não implica que nunca tenha sido feito.

| Prioridade | Teste / estado | Critério de aprovação e destino |
|---|---|---|
| P0 | Devolução — pendente comprovado | Sandbox: garantia integral, anual proporcional, mensal fim de ciclo, Pix/cartão e boleto manual; valores/juros/descontos/refunds anteriores; saldo insuficiente e timeout; sem estorno duplicado, sem reativação indevida por webhook e sem renovação remanescente; protocolo e avisos corretos |
| P0 | Migrations e exportação — evidência operacional incompleta | Conferir 088 em produção e 089 em staging pelos registros; pre/postcheck 089; código antigo com schema novo e novo sem 089 já têm provas locais, repetir apenas se delta invalidar. P2-5: `NAO_CLASSIFICADAS NENHUMA`, linhas sem tenant avaliadas, pacote/manifesto/contagens coerentes |
| P0 | E-mails cobrança — pendente comprovado | Relógio de teste: antes/no/depois do vencimento, fim de teste, bloqueio/suspensão, pagamento e cancelamento; falha/retentativa, concorrência, bounce e duplicatas. Validar links corretos e recebimento com destinatários sintéticos autorizados em staging |
| P0 | Regressão integrada comercial — revalidar candidata | Após integrar deltas: cadastro → confirmação → empresa → teste → contratação → pagamento → renovação → atraso → restrição → regularização → cancelamento/devolução → exportação. Rodar PG descartável e navegador sobre SHA congelado; preservar cenários do S3/S4 já aprovados |
| P0 | Isolamento e permissões — revalidar candidata | Gestão/Equipe, duas empresas/unidades, troca de sessão e revogação de vínculo; chamadas diretas a API, CSRF, links vencidos e acesso à exportação de suspensa. Nenhum dado/arquivo/ação cruzado; logs e ZIP sem segredos |
| P0 | Privacidade e ciclo dos dados — pendente de controles | Provar exportação, pedido de titular, eliminação/anonimização por escopo, retenção, reaceite e reaplicação de exclusões após restore; procedimento manual precisa ter responsável, registro e aceite no gate |
| P1 | Capacidade da exportação — lacuna de ambiente | Build de produção com limite equivalente a 512 MB, app e tráfego simultâneos, PDFs grandes, disco/tempo/limites e cancelamento do download. Sem OOM, vazamento de temporários ou indisponibilidade; se falhar, limitar PDF ou mudar estratégia/capacidade |
| P1 | Recuperação operacional — revalidar candidata | Backup recente restaurado em destino isolado autorizado, schema/conteúdo/arquivos conferidos, tempo registrado; demonstrar compatibilidade do rollback de código. Dump validado não equivale a restore aprovado |
| P1 | Interface — revalidar candidata | Build final em desktop/mobile: assinatura, ajuda, erro, exportação, consentimento IA e textos finais. Incluir teclado e navegadores alternativos onde o histórico/diálogo depende de API do navegador |
| P1 | Marketing completo — pendente comprovado | PG R1/R2, controles positivos A/B no planejamento/reserva/recuperação, mutantes válidos, alvo realmente processado, tarefa única, origem/campanha e matriz de plano/papel; staging com inventário completo e simulação imediatamente antes de cada ciclo |
| P1 | WhatsApp/IA completo — evidência atual não localizada | Número de teste, conexão por empresa, ida/volta autorizada, webhooks repetidos, transferência humana, revogação, retenção e recusa de dados/contextos proibidos. Convites: foto/galeria, autorização por geração, revogação, quota e falha do provedor |
| P0 na abertura | Smoke e conferência operacional | Health HTTP, SHA exato web/cron, flags e domínios/links corretos, alertas recebidos e plano de recuperação. Produção: somente verificações permitidas; primeira venda real assistida é operação comercial explicitamente autorizada, nunca teste sintético em banco de produção |

## Ordem proposta

1. Fixar escopo núcleo e candidata; reconciliar registros 088/089 sem repetir aplicação.
2. Fechar devolução sandbox e exportação (segurança/capacidade/inventário).
3. Corrigir e integrar avisos 087 com o novo cancelamento.
4. Fechar textos, identificação e controles/procedimentos de privacidade com evidências.
5. Rodar regressão integrada e revisão independente do delta final.
6. Preparar plano único da produção: backup/recuperação, código/schema, cobrança real, cron atualizado e flags; obter autorizações específicas antes da operação.
7. Primeira venda assistida e conferência do dia seguinte; depois ampliar autoatendimento e módulos opcionais.

## Fontes

- [PR #200](https://github.com/felipemenegaz-debug/kidmais-manager/pull/200), [#201](https://github.com/felipemenegaz-debug/kidmais-manager/pull/201), [#202](https://github.com/felipemenegaz-debug/kidmais-manager/pull/202), [CI da integração](https://github.com/felipemenegaz-debug/kidmais-manager/actions/runs/39717637101).
- Render MCP `list_services` / `list_deploys`, workspace `tea-daidbj95efls73d2bcf0`, consultado em 22/10/2026. Identidades completas acima.
- `docs/CANCELAMENTO_DEVOLUCAO_20261021.md`, `docs/EXPORTACAO_DADOS_20261021.md`, `.github/workflows/ci.yml`, `scripts/assinatura-cron.cjs`, checkout no SHA de staging `326895e` (sem alterações prévias observadas).
- Workspace: `revisao-devolucao-20261021/PARECER.md`, `revisao-exportacao-20261021/PARECER.md`, pacote jurídico v2 `PLANO-PROCEDIMENTOS.md`.
- Obsidian: notas S3/S4 nova janela, V6 e-mail, reparo/cron, e-mails cobrança, devolução, exportação, textos v2, procedimentos LGPD e fechamento funcional Marketing.

Documento local, sem commit/push. A revisão não executou testes novos nem concedeu autorização operacional.
