# Backups e cópias de banco: inventário, 90 dias, eliminação e restauração

**Estado (21/10/2026): procedimento LOCAL, documental.** Atende o item 3 de `PLANO-PROCEDIMENTOS.md` do pacote da Astra (tabela de retenção aprovada por Felipe: backups e dumps em até 90 dias, cópias locais incluídas). Nesta entrega nada foi apagado, aberto, restaurado ou consultado em banco ou painel. O inventário local foi feito só com nomes, datas e tamanhos de arquivos.

| Papel | Quem |
|---|---|
| Responsável pela rotina, pela decisão de eliminar e pela execução | Felipe Menegaz (encarregado) |
| Quem pode eliminar cópias no Render (disco, exportações, instâncias) | Só Felipe, no painel ou no Shell. Agentes não apagam nada |
| Quem roda o inventário local | Felipe ou um agente, só com o script de inventário (lê metadados) |

Índice: [INDICE.md](INDICE.md).

## 1. Regra

1. **Toda cópia de banco** (PITR, exportação do Render, `pg_dump`, pasta extraída, cluster PostgreSQL local com dados copiados) é eliminada em **até 90 dias** a partir da data em que foi gerada. Quando o nome traz a data (ex.: `2026-09-21T10_27Z`), vale a mais antiga entre a data do nome e a data do arquivo.
2. **Prazo menor sempre que possível.** Uma cópia feita para uma janela (migration, reparo, homologação) deve ser apagada assim que a janela for encerrada e conferida, sem esperar os 90 dias.
3. **Exceção só por escrito.** Preservar além de 90 dias exige registro (seção 7) com motivo concreto (incidente, disputa, ordem de autoridade), escopo, local isolado e data de revisão (no máximo 90 dias depois). Sem registro, não há exceção.
4. **Na dúvida, tratar como dado real.** As classes são:

| Classe | O que é | Exemplo |
|---|---|---|
| A | Cópia de produção | exportação `kidmais_production`, dump P1 no disco do Render |
| B | Cópia do banco local antigo `kidmais_manager` ou de homologação com dados copiados | `Backup/kidmais-manager/.backups/*.dump` |
| C | Cópia de staging (tem dados de teste e contatos reais da equipe e da lista de permitidos do WhatsApp) | `cutover/*/backup/staging-pre-*.dump`, exportações de staging |
| D | Cluster PostgreSQL local "descartável" | `ambientes-locais/pg-descartavel-*` |
| E | Arquivo sintético gerado por teste automatizado | `teste-local/execucoes/*/staging.dump` |

As classes A, B e C seguem a regra legal. As classes D e E devem ser **sintéticas** pelas regras dos agentes. Ainda assim, entram na mesma limpeza, porque um cluster "descartável" pode ter recebido uma restauração de staging.

## 2. Inventário de onde existem cópias

### 2.1 Render (remoto): o que existe e o prazo efetivo

Dados de documentos e evidências datadas. Nenhum painel foi consultado nesta entrega.

| Cópia | Ambiente | Prazo efetivo | Evidência | Como sai |
|---|---|---|---|---|
| PITR do PostgreSQL `dpg-dak750gae00c73fudmg0-a` (`kidmais_production`) | Produção | **3 dias**, janela móvel (plano sem Pro) | painel lido em 11/10/2026 09:17Z (`docs/evidencias/backup-production-codex-20261011.md:8`) | Automático. Dentro dos 90 dias |
| PITR do PostgreSQL `dpg-daidko3m8hqs73ce4jt0-a` (`kidmais_staging_1z91`) | Staging | **3 dias** | painel lido em 19/10/2026 (vault: Goal Backup Marketing staging) | Automático |
| Exportação lógica do painel (Recovery → Create export, `.dir.tar.gz`) | Ambos | **7 dias** no Render | `docs/ENSAIO_RESTAURACAO_20261007.md:6-8` | Automático no Render. **A cópia baixada passa a ser cópia local** (seção 2.2) |
| Dumps `pg_dump --format=custom` do P1 no disco persistente de produção `/opt/render/project/src/data/lancamento-venda-20261011/` (disco `dsk-dakalm142hec739sqrt0`, 1 GB) | Produção | **Sem rotação**: ficam até alguém apagar | `scripts/backup-lancamento-production.cjs:7,38-43`; `docs/BACKUP_PRODUCTION_LANCAMENTO_20261011.md:13` | Manual (seção 5.3) |
| Snapshots automáticos do disco persistente | Produção | **Não verificado** | — | Conferir na aba Disks do serviço no painel |
| Instâncias PostgreSQL criadas por restauração PITR em ensaios (ex.: o "restore aprovado" de staging em `docs/HANDOFF_V1_PRODUCAO.md:140-151`) | Staging | Enquanto existirem | — | Conferir a lista de bancos no workspace e excluir as que sobraram |

Dumps P1 conhecidos no disco de produção (lista **incompleta**; o diretório não foi listado nesta entrega):

| Arquivo | Criado | Tamanho | Eliminar até | Fonte |
|---|---|---|---|---|
| `backup-eac358bd-fab7-4ff3-b0b9-23a86d4913bc.dump` (+ `.json`) | 11/10/2026 09:18Z | 9.799.207 B | **09/01/2027** | `docs/evidencias/backup-production-codex-20261011.md:20-24` |
| P1 de 19/10/2026 23:42Z (nome não registrado no repositório) | 19/10/2026 | ? | 17/01/2027 | vault: migrations de produção 19/10 |
| `backup-9fe5b220-2840-4d18-b7c3-1d018e954ec3.dump` (+ `.json`) | 20/10/2026 | ? | 18/01/2027 | vault: reparo dos bloqueios 20/10 |
| Eventual P1 da 088 em produção (21/10/2026) | 21/10/2026 | ? | 19/01/2027 | `docs/CONVITES_IA_CONSENTIMENTO_20261021.md:216-221` |

O mesmo diretório guarda marcadores de migration e reparo (`migration-*.json`, `reparo-bloqueios.json`) e `convites-ia-088-producao/migration-088.json`. Eles não são cópias de dados: ficam.

### 2.2 Computador de Felipe (inventário de 21/10/2026, 10:35Z)

Comando: `node scripts/lgpd-inventario-backups.cjs --padrao` mais `--raiz` para `C:/Users/Glass/.codex`, `C:/Users/Glass/AppData/Local/Temp`, `D:/Backup`, `D:/Bakcup 19.08.25` e `D:/Felipe`. São 326 itens e 4,6 GB, **nenhum com mais de 90 dias hoje**. A lista completa (caminho, data, tamanho) está no pacote: `pacote-revisao-juridica-astra-20261020/v2/procedimentos/INVENTARIO-LOCAL-20261021.md`. Nenhum arquivo foi aberto.

| Classe | Onde | Itens | Tamanho | Datas | Eliminar até (90 dias) |
|---|---|---|---|---|---|
| **A** | `D:/glass/KidMais Manager/2026-09-21T10_27Z.dir/2026-09-21T10_27Z/kidmais_production` (exportação em pasta) | 1 | 2,1 MB | 21/09/2026 10:27Z | **20/12/2026** |
| A? | `D:/glass/KidMais Manager/2026-09-21T10_27Z.dir/2026-09-21T10_27Z/kidmais_restore_pre019_test` | 1 | 1,1 MB | 21/09/2026 | 20/12/2026 |
| A | `D:/glass/KidMais Manager/2026-09-21T10_27Z.dir.tar` (pacote da mesma exportação) | 1 | 3,4 MB | 21/09/2026 | 20/12/2026 |
| A? | `D:/glass/KidMais Manager/2026-09-13T07_19Z.dir.tar.gz` (ambiente não identificado pelo nome) | 1 | 184 KB | 13/09/2026 07:19Z | **12/12/2026** |
| **B** | `D:/glass/KidMais Manager/Backup/kidmais-manager/` (`.backups/*`, `.tmp/*`, `.local-festa/*`): dumps do banco local `kidmais_manager` | 25 | ~31 MB | 09–11/09/2026 | 08–10/12/2026 |
| B | `D:/glass/KidMais Manager/Backup/legacy/kidmais-manager/` (cópia idêntica da linha anterior) | 25 | ~31 MB | 09–11/09/2026 | 08–10/12/2026 |
| B | `D:/glass/KidMais Manager/Backup/HOMOLOGACAO-V1/kidmais_manager-POS016-HOMOLOGADO-ATUAL-20260911-200544.dump` e `kidmais_v1_homologacao-anonimizado-20260911-201406.dump` | 2 | 1,5 MB + 447 KB | 11/09/2026 | 10/12/2026 |
| B | `D:/glass/KidMais Manager/kidmais-manager-github/.backups/kidmais_v1_homologacao_before_019_2026-09-20T21-29-27-893Z_1747b1.dump` | 1 | 463 KB | 20/09/2026 | 19/12/2026 |
| **C** | `D:/glass/KidMais Manager/cutover/staging-pre-058-98faef8-20260929-*.dump` | 2 | 1,5 MB cada | 30/09/2026 | 29/12/2026 |
| C | `D:/glass/KidMais Manager/homologacao-painel-063/backup/*.dump` | 3 | 2,1 MB cada | 04–05/10/2026 | 02–03/01/2027 |
| C | `D:/glass/KidMais Manager/homologacao-venda-066/backup/staging-pre066-8fce6db-20261006T160458Z.dump` | 1 | 2,2 MB | 06/10/2026 | 04/01/2027 |
| C | `D:/glass/KidMais Manager/cutover/` (`homologacao-candidata-staging-20261007`, `migracao-067-068-…`, `migracao-070-…`, `migracao-071-…`, `migracao-072-…`), `backup/staging-pre-*.dump` | 9 | 2,2–2,3 MB cada | 07/10/2026 | 05/01/2027 |
| C | `C:/Users/Glass/kidmais-backups-staging/A4-20261014T202052Z/staging.dump` | 1 | 3,7 MB | 14/10/2026 | 12/01/2027 |
| C | `C:/Users/Glass/kidmais-backups-staging/19.10.26 - 04h56/` (`2026-10-19T07_57Z.dir.tar.gz` + pasta `extraido/`) | 2 | 5,4 MB + 11,6 MB | 19/10/2026 07:57Z | 17/01/2027 |
| C | `C:/Users/Glass/kidmais-backups-staging/EXPORT-20261019T0913Z/` (`.dir.tar.gz` + `extraido/`) | 2 | 5,4 MB + 11,6 MB | 19/10/2026 09:13Z | 17/01/2027 |
| **D** | Clusters PostgreSQL locais: `ambientes-locais/` (9), pastas `.local-*` dentro de clones (16), `kidmais-manager-site-venda-20261008/.claude/worktrees/…` (21), `demo-walle-69dc301-20261012/pg-data` (1), `C:/Users/Glass/AppData/Local/Temp/kidmais-demo-*/data` (9) | 56 | 4,4 GB | 29/09–21/10/2026 | 28/12/2026–19/01/2027 |
| **E** | `C:/Users/Glass/.codex/worktrees/0997/a4-backup-staging-20261014*/teste-local/…` e `a5-migrations-staging-20261014*/…` (dumps sintéticos de teste) | 193 | 107 MB | 14/10/2026 | 12/01/2027 |

Procurado e **não encontrado**: `D:/kidmais-tmp-*` (a `D:/kidmais-tmp-20261019` já não existe), `C:/Users/Glass/Downloads`, `Desktop`, `Documents`, `OneDrive`, `D:/glass/_retirado-do-C-20261020`, `D:/KidMais`, `D:/Backup`, `D:/Bakcup 19.08.25`, `D:/Felipe` e `C:/Users/Glass/kidmais-runtime`.

**Fora do script, mas no escopo:**
- O PostgreSQL local "real" (portas 5432/5433, banco `kidmais_manager`) não foi tocado; a política dos agentes proíbe acessá-lo. Felipe decide se ele ainda guarda dados reais e se deve ser eliminado ou anonimizado. Os dumps da classe B vêm dele.
- `D:/glass/KidMais Manager/backups-obsidian/` (9 cópias do vault de 25/09/2026) são notas, não banco. Conferir se trazem dado pessoal; se não trouxerem, ficam fora da regra.
- A pasta `D:/glass/KidMais Manager/` é ela própria um repositório Git solto (branch `master`). Nunca rodar `git add` nela: os dumps acima entrariam no histórico.

## 3. Rotina mensal (Felipe, todo dia 1º, cerca de 15 minutos)

1. Em um clone atualizado, rodar:
   ```bash
   node scripts/lgpd-inventario-backups.cjs --padrao --markdown --falhar-se-vencido
   ```
   Código 0: nada vencido. Código 3: há cópia com mais de 90 dias. A coluna "Situação" mostra `VENCIDO`.
2. No Render (painel, só leitura): conferir a janela PITR dos dois bancos, as exportações listadas, os bancos extras no workspace e o diretório do disco de produção (seção 5.3, passo 1).
3. Para cada item `VENCIDO`, ou que vença nos próximos 30 dias e já não sirva: eliminar (seção 5) ou registrar a exceção (seção 7).
4. Registrar a rodada na nota do vault `Registro de copias e eliminacoes LGPD` (seção 7): data, totais, o que saiu e o que ficou com exceção.
5. A cada trimestre, ampliar a busca com `--raiz` para HDs externos, pendrives e outras pastas onde houver download do painel.

Ao **criar** uma cópia nova (exportação, P1, dump de janela), anotar no mesmo registro: onde, quando, por que e a data-limite. Fechada a janela, apagar.

## 4. Quando apagar antes (recomendação para a próxima rodada)

Com o inventário de hoje:
- **Classe B (banco local antigo):** as 50 cópias de `Backup/kidmais-manager` e `Backup/legacy` são duplicadas entre si e anteriores à operação em nuvem. Se não forem necessárias para nenhuma prova, apagar já.
- **Classe C:** os dumps "pre-migration" de staging de 29/09 a 07/10 serviram a janelas já concluídas. A exportação mais recente de staging (19/10 09:13Z) cobre a recuperação de staging. Apagar as anteriores e as pastas `extraido/`.
- **Classe A:** a exportação de produção de 21/09 e o `.tar.gz` de 13/09 são anteriores às migrations 074a–088 e não servem mais para restaurar. Apagar, salvo exceção registrada.
- **Classes D e E:** apagar os clusters de tarefas encerradas e as pastas `teste-local` (antes, parar cada cluster; ver 5.2). Não apagar o cluster de uma tarefa em andamento: em 21/10, `ambientes-locais/pg-descartavel-exportacao-20261021` estava em uso.
- **Disco de produção:** manter só o P1 mais recente enquanto uma janela precisar dele (os aplicadores exigem P1 com menos de 24 horas). Os anteriores podem sair.

## 5. Como eliminar

Antes de apagar, para cada item, confirmar que:
- não há restauração em andamento;
- não há exceção registrada;
- não é o único ponto de recuperação de uma janela aberta.

Depois de apagar, registrar.

### 5.1 Arquivo ou pasta local (dump, `.tar.gz`, pasta de exportação, pasta `extraido/`)

PowerShell (Felipe), um item por vez:

```powershell
$alvo = 'D:\glass\KidMais Manager\cutover\migracao-070-staging-20261007\backup\staging-pre-070-2026-10-07T15-48-50-650Z.dump'
Get-Item -LiteralPath $alvo | Select-Object FullName, Length, LastWriteTime
Remove-Item -LiteralPath $alvo -Recurse -Confirm
```

- `Remove-Item` não passa pela Lixeira. Se apagar pelo Explorer, esvaziar a Lixeira em seguida.
- Pastas sincronizadas (OneDrive, Google Drive): apagar também da lixeira on-line.
- O disco deve ter BitLocker ligado, para que sobras no SSD não sejam legíveis por quem pegar o disco.

### 5.2 Cluster PostgreSQL local

1. Parar o cluster, se estiver rodando: `"C:\Program Files\PostgreSQL\18\bin\pg_ctl.exe" -D "<pasta do cluster>" stop -m fast`.
2. Apagar a pasta do cluster (5.1).
3. **Nunca** tocar os serviços das portas 5432/5433 nem o banco `kidmais_manager` por esta rotina.

### 5.3 Dumps no disco de produção do Render

Felipe, no Shell do web de produção `srv-dak77m2d0e5s73b8rkkg`. A sessão Shell pode ser cobrada.

1. Listar, só leitura:
   ```bash
   ls -la --time-style=+%Y-%m-%dT%H:%M /opt/render/project/src/data/lancamento-venda-20261011/
   df -h /opt/render/project/src/data
   ```
2. Anotar no registro nome, data e tamanho de cada `backup-*.dump`.
3. Apagar o dump vencido ou desnecessário, um por vez, com confirmação:
   ```bash
   rm -i /opt/render/project/src/data/lancamento-venda-20261011/backup-eac358bd-fab7-4ff3-b0b9-23a86d4913bc.dump
   ```
4. O `backup-*.json` correspondente tem só hash, datas e identificadores, sem dado pessoal. Pode ficar como prova de que a cópia existiu e de quando saiu.
5. Repetir a listagem e registrar. Se o disco tiver snapshots automáticos, o arquivo apagado ainda existe neles até expirarem. Anotar esse prazo quando ele for conferido.

### 5.4 Exportações e instâncias no Render

- Exportações expiram sozinhas em 7 dias. Se o painel oferecer exclusão, pode apagar antes.
- Instância criada por PITR para ensaio: excluir no painel no mesmo dia do ensaio (ela também gera custo) e registrar.

## 6. Depois de uma restauração: reaplicar as exclusões

Restaurar (PITR ou dump) volta o banco a um instante **T**. Tudo o que foi excluído, revogado ou descadastrado **depois de T** volta a existir. O texto prometido aos titulares diz que, havendo restauração, as exclusões já determinadas serão reaplicadas. Antes de devolver o banco restaurado ao uso:

1. Anotar **T** e o motivo da restauração no registro de incidentes ([RESPOSTA-A-INCIDENTES.md](RESPOSTA-A-INCIDENTES.md)).
2. Levantar as determinações feitas depois de T, nas fontes abaixo. Se o banco antigo ainda puder ser lido, a leitura dele exige autorização própria e é só de leitura.

| Determinação | Onde está registrada | Como reaplicar hoje |
|---|---|---|
| Conversa de WhatsApp excluída (a pedido ou por retenção) | `whatsapp_atendimento_privacidade` (`acao='CONVERSA_EXCLUIDA'`, `conversa_id`, `criada_em`; migration 082 `:128-153`) e o protocolo do pedido ([DIREITOS-DO-TITULAR.md](DIREITOS-DO-TITULAR.md)) | Tela Atendimento → Privacidade, excluir de novo (`lib/whatsapp/atendimento/privacidade.ts:142`). Depois rodar a retenção uma vez (`scripts/whatsapp-atendimento-retencao.mjs`) |
| Arquivo revogado, link trocado | `whatsapp_atendimento_privacidade` (`acao LIKE 'ARQUIVO_%'`) | Mesma tela: revogar ou trocar o link de novo (`privacidade.ts:316,338`) |
| PARAR, pausa e "com equipe" do WhatsApp | `whatsapp_atendimento_controles_contato` (082 `:160-171`) | Hoje não há tela para regravar. Anotar os números no protocolo e conferir antes de religar o canal (ferramenta futura) |
| Descadastro de Marketing | `marketing_contato_preferencias_eventos` (086 `:194-203`) | Tela de Marketing do cliente: descadastrar de novo (`lib/marketing/automacoes/preferencias.ts:144`) |
| Autorização de IA de convite revogada | `convite_ia_autorizacoes.revogada_em` (088) | Editor do convite: revogar de novo (`lib/convites/service.ts:191-195`) |
| Cliente enviado à lixeira (inativado) | `auditoria` (ação de lixeira; `lib/clientes/services/lixeira.ts:20-36`) | Lixeira: mover de novo |
| Pedido de titular atendido com eliminação ou anonimização | Planilha de protocolos ([DIREITOS-DO-TITULAR.md](DIREITOS-DO-TITULAR.md), seção 7) | Repetir a medida registrada |
| Exclusão programada de empresa (futura, item 2 do plano) | Futura tabela `empresa_exclusoes_programadas` | Ferramenta futura |

3. Conferir, por amostra, que cada item reaplicado está correto, e registrar a reaplicação: T, número de itens por tipo, quem fez e quando.
4. Só então religar a recepção do WhatsApp e as automações de Marketing, se tiverem sido desligadas para a restauração.

**Limitação de hoje:** não existe um "registro de exclusões" fora do banco. Se o banco antigo for perdido, a única fonte é a planilha de protocolos. Por isso, todo pedido de titular atendido deve ser registrado ali (com a medida tomada) **no mesmo dia**.

## 7. Registros

Nota do vault (sem dados pessoais): `02 - Kidmais Manager SaaS/07 - Roadmap/Registro de copias e eliminacoes LGPD.md`, criada com esta entrega. Uma linha por cópia:

| Campo | Exemplo |
|---|---|
| Identificador | `COP-20261019-01` |
| Local exato | `C:/Users/Glass/kidmais-backups-staging/EXPORT-20261019T0913Z/` |
| Classe e ambiente | C, staging |
| Criada em / por quê | 19/10/2026 09:13Z, janela H1 do Marketing |
| Eliminar até | 17/01/2027 |
| Situação | ATIVA, ELIMINADA em dd/mm (por Felipe) ou EXCEÇÃO |
| Exceção | motivo, escopo, revisão em dd/mm |

## 8. Script de inventário

`scripts/lgpd-inventario-backups.cjs`, com testes em `scripts/lgpd-inventario-backups.test.cjs` (`node --test scripts/lgpd-inventario-backups.test.cjs`).

- **Só metadados:** usa `readdirSync` (nomes) e `lstatSync` (data e tamanho). Não abre, não lê, não copia e não apaga arquivos. Não segue atalhos e não conecta a banco nem à rede. O teste injeta um sistema de arquivos que só permite essas duas chamadas e confere que o conteúdo nunca aparece na saída.
- **O que reconhece:**
  - `.dump`, `.backup`, `.pgdump`;
  - `backup-*.json` (registros do P1);
  - `.sql`, `.sql.gz` e `.bak` com nome sugestivo ou com 5 MB ou mais;
  - `.tar`, `.tar.gz`, `.zip`, `.7z` com nome de backup ou exportação, ou com a data no padrão do Render;
  - pastas com `toc.dat` (exportação em pasta);
  - pastas com `PG_VERSION` e `base/` (cluster PostgreSQL).
- **O que ignora:** `node_modules`, `.git`, `.next`.
- **Opções:**
  - `--raiz <pasta>` (repetível);
  - `--padrao`: pastas conhecidas do computador de Felipe; é o padrão quando não há `--raiz`;
  - `--dias 90`;
  - `--json` ou `--markdown`;
  - `--falhar-se-vencido`: termina com código 3 quando há item vencido.
- A idade usa a data mais antiga entre o nome e o arquivo.
- Arquivos sem padrão reconhecido não aparecem: o script reduz a busca manual, mas não a substitui (ex.: um dump renomeado para `.dat`).

## 9. O que ainda é manual e o que precisa de ferramenta

| Item | Hoje | Futuro |
|---|---|---|
| Inventário local | Script + rotina mensal | Lembrete no cron (sem acesso ao PC) ou tarefa agendada local |
| Disco de produção | Listagem e `rm` manuais no Shell | Rotação no próprio P1: apagar `backup-*.dump` com mais de N dias ao criar um novo, com registro |
| Snapshots do disco e instâncias de ensaio | Conferência manual no painel | — |
| Reaplicação após restauração | Manual, tela por tela | Tabela de determinações fora do banco restaurável + script de reaplicação |
| Controles de contato do WhatsApp depois do restore | Sem tela | Tela ou script de reaplicação |
