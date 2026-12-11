# Área da família: festas passadas só para consulta (subfatia 2), 10/12/2026

**Estado (11/12/2026):** LIVE em staging (#800). **Sem migration.** Em production ainda não: o recorte está em revisão. Desde 11/12/2026 todo link de documento leva a festa exibida (ver "Festa exibida e troca recuperável" em AREA_FAMILIA_VARIAS_FESTAS_156.md).

Decisões de Felipe em 10/12/2026 (D-VP-1 e D-VP-2, plano no vault "Plano area da familia varias festas 20261208", seção da subfatia 2). Não muda D-VF-1..5 nem depende da 156: funciona com ou sem ela.

## Regras

- **Só o contratante.** O segundo responsável não vê a lista nem abre uma festa passada.
- **Entra pela festa aberta.** A festa passada é lida com a sessão da festa aberta (raiz ou filha da 156). Não há sessão nova, cookie novo, código novo nem gravação de dados da festa. A única escrita é a que já existia para qualquer PDF da área: abrir um documento (da festa aberta ou da passada) conta uma leitura no limite por sessão raiz (`limites_contadores`, via `limitarLeituraDaSessao`), como manda o plano ("o limite continua contado pela raiz"). A página não conta nada. Sem festa aberta, não há área para entrar, então nenhuma passada aparece.
- **Quais festas aparecem** em "Festas anteriores": as do mesmo cadastro (`cliente_id`) no mesmo buffet, com a mesma junção da 156 (festa válida, contrato não cancelado, versão vigente assinada, contratante ativo), mas com o prazo trocado:
  - a área daquela festa já fechou (31 dias depois da festa, fuso de São Paulo, a mesma regra de `SQL_FECHAMENTO_AREA`);
  - até o fim do dia `data_evento + 5 anos` em São Paulo.
  - Ordem: data da festa decrescente. Mostra o primeiro nome da criança e a data.
- **Recusa igual.** Festa fora do prazo, de outro cadastro, de outro buffet, cancelada, invalidada, sem versão assinada, inexistente, a própria festa da sessão, ou valor que não é um UUID: a página mostra a festa da sessão, sem dizer o motivo. Na rota de documento, `festa` igual à da sessão entrega o documento da festa aberta; qualquer outra recusada responde `NAO_ENCONTRADO`.
- **O que se vê.** Só as abas Festa, Pagamentos e Documentos, com a faixa "Festa de dd/mm/aaaa, só para consulta" e o link "Voltar para a festa atual". Pagamentos sem Pix; nenhuma ação (convidados, pendências, aviso de pagamento). A contagem regressiva não aparece.
- **Documentos.** Contrato, resumo e comprovantes da versão vigente da festa passada, pedidos com `festa=<id>`. O comprovante de uma festa só sai junto com essa festa.
- **Pix e ações** continuam presos ao contrato da festa da sessão: a rota `pix` não mudou; a `acao` exige a festa exibida e recusa `FESTA_TROCADA` se ela não for a da sessão (ver "Festa exibida e troca recuperável" em `AREA_FAMILIA_VARIAS_FESTAS_156.md`).

## Pontos únicos

- `lib/area-familia/varias-festas.ts`: `SQL_FESTAS_DO_CADASTRO`, a junção comum às abertas e às passadas.
- `lib/area-familia/festas-passadas.ts`: `SQL_FIM_DA_CONSULTA`, `listarFestasPassadas`, `festaDaSessaoNaLista`, `alvoDaFestaPassada` (a única porta para ler uma passada).
- `lib/area-familia/leitura.ts`: `lerMinhaFesta(..., passada)` e `adquirirDocumentoFamilia(..., passada)`; com `passada`, `consulta` vem preenchido, Pix desligado e ações vazias.
- `app/b/[empresa]/minha-festa/page.tsx`: lê `?festa=` depois de revalidar a sessão, dentro de `SAVEPOINT lista_passadas` (uma falha volta para a festa da sessão, sem passadas).
- `app/b/[empresa]/minha-festa/api/documento/route.ts`: campo obrigatório `festa` (UUID, a festa exibida), conferido depois da sessão revalidada: igual à da sessão, a festa aberta; diferente, só por `alvoDaFestaPassada`.

## Testes

- `lib/area-familia/festas-passadas.test.ts` (sem banco): UUID estrito, prazo, abas, ordem das chamadas na página e na rota, rotas Pix e ação intocadas, textos da tela.
- `lib/area-familia/festas-passadas.postgres.test.ts` (descartável, modelos 125 e 156): limites de 30/31 dias e de 5 anos (o último dia entra, o seguinte não), todas as recusas, mesmo CPF em outro buffet, segundo responsável (também com papel forjado), sessão revogada, leitura e documentos da passada sem gravar nada (o teste mede a leitura na transação; o contador de limite da rota fica fora, por ser o mesmo de sempre), fim do prazo com datas fixas (inclusive 29/02), Pix e aviso de pagamento presos à festa da sessão, filha da 156 igual à raiz (modelo 156) e funcionamento sem a 156 (modelo 125).

## Rollback

Reverter o código. Não há dado nem schema novo.
