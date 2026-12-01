# PR #91 — matriz de achados, rodada R3 (complementa a R2)

Correções **locais**, sem commit, push, banco, reparo real, merge, deploy ou operação remota. Diff acumulado (R2 + R3):
`revisao-r2/correcoes-r2-r3.diff`. Pasta de revisão: não entra no commit.

**PostgreSQL: nada executado.** Os cenários `[R2]` e `[R3]` estão escritos; a receita completa está na seção 16 do doc
e aguarda aprovação. **A ausência de deadlock continua hipótese não comprovada** até os cenários concorrentes rodarem.

| # | Pedido / achado | Evidência (antes) | Correção | Teste | Status |
|---|---|---|---|---|---|
| R3-1 | Parcela histórica depois da festa (exceção) | regra nativa bloqueava qualquer parcela pós-festa | flag por parcela `aposFestaConfirmada` (confirmação explícita, "consta do contrato original"); demais regras nativas mantidas; vencimento nunca alterado; auditoria `EXCECAO_HISTORICA_VENCIMENTO_APOS_FESTA`; gatilho da 061 recusa parcela pós-festa sem a confirmação gravada para a mesma parcela e vencimento; contrato nativo inalterado | unitário (serviço: sem/negada/confirmada, auditoria, vencimentos gravados; regras nativas continuam); UI (caixa por parcela, só pós-festa); estático (gatilho); PG [R3] (3 recusas + controle positivo) | Resolvido, PG pendente |
| R3-2 | Página pública com falso fluxo de assinatura | v1 histórica: 409 (pacote com modelo) ou "✓ assinado" + aba de contrato eletrônico | contexto `assinatura: PAPEL`, sem documento, sem aceite, sem comprovante; PDF e aceite recusam com `CONTRATO_ASSINADO_EM_PAPEL` antes de qualquer etapa; tela "Contrato assinado em papel" | estático do serviço e da tela | Resolvido (sem teste de renderização da página pública) |
| R3-3 | "Assinado em papel" nas telas | resumo listava "Não registrada"; IA dizia "Falta assinatura" | regra única `versaoAssinadaEmPapel`; resumo (tela e PDF: texto nativo byte a byte igual), aba Documentos, leitura da IA, Central de Festas | unitário (resumo, template do PDF nativo × histórico, leitura da IA) | Resolvido |
| R3-4 | Teste de rota para os códigos de erro | inexistente | rota carregada de verdade: domínio (409/403/422), banco (062, 061, 23503, 23505, P0001, 40P01, 55P03), erro desconhecido = 500, contexto com `autenticadoEm` e `ip: null`, id inválido = 400 | `rota-integracao.test.ts` | Resolvido |
| R3-5 | Contratações legadas sem empresa | "script ainda não escrito" | D7: bloqueio global conservador, listadas no levantamento, sem reparo automático; S18 = nenhuma operação | estático (regra de recurso, levantamento, nenhuma atribuição de empresa) | Resolvido (definição) |
| R3-6 | Caminho oficial depois de revisão | auditoria só leitura: nenhum caminho (criação nativa exigia `CONTRATO_ASSINADO`; a tela sempre mostrava a integração) | decisão única `fluxoInicialDoPagamento`: histórico revisado cria o plano nativo na versão vigente, fechamento segue CONFIRMADO e reserva confirmada; na v1, `CONFERENCIA_HISTORICA_PENDENTE`; tela escolhe por `caminhoFinanceiro`; mensagens apontam o caminho | unitário (decisão + uso no serviço + tela); PG [R3] (v1 recusa, v2 cria obrigação com valor revisado, recebimento passado) | Resolvido, PG pendente |
| R3-7 | Isolamento dos testes PostgreSQL | 18 suítes conectavam na porta padrão sem opt-in (ocorrência de 03/10: ECONNREFUSED) | conector exige opt-in + porta explícita + autorização literal antes do socket; identidade (banco, 127.0.0.1, porta, papel, `cluster_name`) antes de qualquer SQL; sem porta padrão; runner passa o opt-in por suíte; orquestrador remove `*DATABASE_URL` | unitário + estático do runner; prova local: suíte rodada direto falha com "nenhuma conexão tentada", mesmo com a variável herdada | Resolvido |
| R3-8 | Receita da seção 16 completa | resumo sem caminhos/efeitos | caminho absoluto, binários, bancos, host/porta, ambiente, 6 comandos com efeito e condição de parada, limpeza validada, critério de aprovação | — | Pronta para aprovação |

**Contestado / mantido:** IP nulo na auditoria (padrão do Admin, ver R2-C1).

**Pendências:**

- Execução da receita PostgreSQL (R2 + R3) e, depois, nova rodada na árvore mesclada com a #80.
- Deadlock: hipótese não comprovada até os cenários concorrentes.
- `opcoesIntegracao` ainda oferece "Conferir pagamentos" quando já existe obrigação nativa (a conferência é recusada com o motivo, sem escrita).
- Plano histórico com parcela pós-festa: edições nativas futuras com PIX parcelado podem exigir reprogramar essa parcela.
- Página pública: sem teste de renderização (cobertura estática).
