# PR #91 — matriz de achados, rodada R5 (correções da revisão de 04/10/2026)

Correções **locais**, sem commit, push, merge, deploy ou banco real. Árvore **local atual, não mesclada** com a #80
(validação da árvore fundida fica separada, com autorização própria).
Diff acumulado: `revisao-r2/correcoes-r2-a-r5.diff`. Pasta de revisão: não entra no commit.

**PostgreSQL: executado em 04/10/2026** no cluster sintético autorizado (`ambientes-locais\pg-descartavel-061`,
127.0.0.1:55498, `kidmais_descartavel`), só com os bancos sintéticos enumerados. Rodada focada final 061 20/20 e
062 20/20; regressão completa **35/35 execuções, 209/209 testes, 0 falhas**; cluster encerrado e removido; relatórios
preservados em `ambientes-locais\pg-descartavel-061-relatorios` (`2026-10-04T02-14-08-045Z` focada 1,
`…T02-25-10-607Z` focada final, `…T02-25-46-059Z` completa, `server.log`).

## Achados

| # | Achado | Correção | Evidência sem banco | Evidência PostgreSQL (04/10) | Status |
|---|---|---|---|---|---|
| N1 | Página pública e resumo em PDF quebravam no contrato histórico (snapshot sem endereço) | `template-v1`: só na versão histórica, ausentes viram "Não informado"; buffet do documento; nada inventado; nativo igual. `montarContextoContratoPublico` decide "papel" antes de ler documento | teste server-side com o snapshot de `avaliarIntegracao` + `montarSnapshotVersao` | `[R5] página pública e resumo em PDF a partir da versão PERSISTIDA`: versão lida do banco (sem endereço, `CONFERENCIA_PAPEL`), PDF `%PDF-` com "Endereço: Não informado" e "assinado em papel", sem `undefined`/aceite eletrônico; contexto PAPEL, sem aceite, sem documento eletrônico lido | **Resolvido** |
| N2 | Detecção de duplicidade sem serialização (scans distintos, slots diferentes) | lock `kidmais:importacao-duplicidade:<empresa>:<data>` em toda confirmação, entre unidade e data; candidatos reconsultados dentro dele e no hash da revisão | unitários (candidato após o lock ⇒ revisão; decisão antiga não cobre candidato novo; ordem unidade → duplicidade → data) | `[R5] duplicidade concorrente`: duas conexões, espera observada em `pg_stat_activity`; evento passado e futuro em slots diferentes; a 2ª recebe `RESUMO_DESATUALIZADO` com o contrato da 1ª (decisão vinculada aos candidatos revisados); sem decisão não integra; "É outro contrato" com motivo integra, passa nas diferidas e audita `POSSIVEL_DUPLICIDADE_DESCARTADA` com o contrato da 1ª | **Resolvido**, com limites documentados (abaixo) |
| N3 | Exceção de vencimento herdável por plano substituto | exceção só no plano histórico (versão 1), no serviço **e no banco** (`kidmais061_excecao_historica`) | estático: mesmo critério no serviço e na função do banco | parcela de plano substituto com mesmo número e vencimento fora da exceção (serviço e banco); planos criados pela resolução nativa fora; parcela histórica mantém; vencimento alterado e parcela nova pós-festa recusados (`PIX_APOS_DATA_FESTA`, com cronograma de soma exata) | **Resolvido** |
| N4 | Caminho pós-revisão testado com v2 inserida direto | cenário pelos serviços reais | TypeScript | `[R5] revisão e assinaturas NATIVAS`: `nova_versao` → `editar_festa` → PDF/revisão/assinatura Kidmais/liberação → assinatura do cliente pela página pública (OTP capturado) → `validarAgora`; v2 vigente e data revisada | **Resolvido** (ver limitação de horário) |
| N5 | Formalização em unidade revogada provada só por INSERT | cenário com proposta nativa (`gerarContrato`) | TypeScript | `[R5] formalização NATIVA`: unidade revogada ⇒ assinatura do cliente (UPDATE real de `contrato_fluxos`) recusada, nada formalizado; reabilitada ⇒ formaliza, `validarAgora`, ocupa | **Resolvido** |
| R4-2 | Preservação do vencimento histórico em edição financeira real | **defeito de produto encontrado e corrigido** (abaixo) | estático novo da 015 | `iniciarTratamento` → `simularAlteracao` → `resolverAlteracao` (MANTER_E_COMPLEMENTAR) → `validarAgora`: pendência sem `CRONOGRAMA_DATA`; parcela histórica preservada com o vencimento depois da festa | **Resolvido** (após correção) |
| Reparos | Locks e concorrência dos reparos | pausa das escritas de agenda documentada; unidades e datas ordenadas travadas antes do UPDATE; `lock_timeout` só limita a espera | estático | regressão completa passa; reparo concorrente com escrita **não testado** | Resolvido (documental + ordem) |
| R3-2 / R3-3 / R4-3 | Página pública e PDF do contrato histórico | ver N1 | — | ver N1 | **Resolvido** |

Todos os cenários só foram considerados aprovados depois de `validarAgora` (verificações diferidas imediatas).

## Defeito de produto encontrado nesta rodada (destacar na revisão)

**015 × exceção histórica.** O gatilho financeiro diferido `kidmais_015_validar` recusa no commit qualquer item de
cronograma PIX parcelado com vencimento depois da festa. O serviço (R4) aceitava preservar a parcela histórica, mas o
commit falhava com "Item incompatível com cronograma" — só as verificações diferidas mostraram.

Correção (migration 061, local, não aplicada em banco real):
- nova função `kidmais061_excecao_historica(parcela, vencimento)` (STABLE, `search_path` fixo), mesmo critério do
  serviço: plano versão 1 do pagamento integrado, confirmação `aposFestaConfirmada` para aquele número e vencimento;
- `kidmais_015_validar` substituída com **uma única** mudança: `AND NOT kidmais061_excecao_historica(...)`;
- precheck (migration e `database/checks/…061_precheck.sql`) exige o corpo exato da 015; rollback gerado restaura a 015
  byte a byte antes de remover a função nova e confere o hash; postcheck confere o corpo da 061 e a função nova;
- gerador `scripts/migration-061-manifest.mjs` recusa qualquer diferença além da condição; teste estático novo
  (`migration-061.test.ts`, "[R5] 015").

## Ajustes de fixture (nenhuma asserção afrouxada)

1. Tabela de preço publicada só com `publicada_em` (caminho real; a 035 exige tabela inativa na publicação).
2. Escopo comercial declarado (047) igual ao único preço do cenário.
3. Elegibilidade comercial do pacote no turno (`regras_disponibilidade_pacote`).
4. Evento do N4 em horário candidato do turno (10:00–22:00) — ver limitação abaixo.
5. Pedidos financeiros com o saldo novo calculado por `posicaoEconomica` (parcela histórica + complemento antes da
   festa) e base negociada R$ 6.000 (com R$ 5.000 o novo valor, R$ 4.850 com desconto PIX, ficava abaixo do total
   histórico e não cabia "manter e complementar"). As recusas 4a/4b passaram a usar cronograma de soma exata, de modo
   que o único motivo possível é o vencimento.
6. `substituido_em` ao marcar plano substituído (restrição da 011).

Asserções **reforçadas**: planos da resolução nativa fora da exceção; função do banco com o mesmo resultado do serviço.

## Limitações registradas (decisão pendente)

> **Atualização (R6):** a limitação "Revisão nativa × horário histórico" foi resolvida na R6 (revisão no mesmo destino
> exato permitida; cenários PostgreSQL [R6] executados). A de duplicados por empresa/data foi substituída pela busca
> complementar entre datas e pela trava por empresa. Ver `matriz-achados-r6.md`.

- **Revisão nativa × horário histórico:** a revisão nativa só aceita destino entre os horários candidatos do turno.
  Contrato histórico com horário fora deles (ex.: 14:00–18:00 em turno 10:00–22:00) recebe "Destino da revisão
  indisponível" ao abrir nova versão, mesmo sem mudar de horário. Regra nativa preexistente, não alterada.
- **Serialização de duplicados por empresa/data:** scans do mesmo contrato com **datas diferentes** (leitura errada,
  correção divergente, remarcação no papel) não se serializam nem se veem como candidatos; a conferência humana da
  data é a defesa. Também não aparece candidato sem nenhum sinal (cliente, aniversariante, valor ou documento).

## Validações sem banco (depois da correção)

| Validação | Resultado |
|---|---|
| `npm run check:v1:static` (testes, lint, TypeScript, build, PDF no asset) | **PASS** — 1812/1812 e 103/103, 0 falhas |
| `node scripts/importacao-revisao.ui.cjs` | **PASS** — 10 cenários |
| Estáticos 061/062 | 26/26 |

## Deadlock

0 `ERROR: deadlock detected` / `40P01` nos relatórios desta rodada e no `server.log` (as ocorrências textuais são o
aviso dos reparos registrado junto com o SQL). Ausência de deadlock comprovada **só** para os cenários testados: os
três de 04/10 (reserva × revogação) e as duas confirmações concorrentes de scans distintos desta rodada.

## Fora desta rodada

Árvore fundida com a #80 (validação separada, autorização própria); commit, push, merge, configuração remota e deploy.
