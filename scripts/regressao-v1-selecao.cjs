/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("node:fs");
const path = require("node:path");

const PASTAS = ["app", "components", "lib"];
const OPT_IN = "KIDMAIS_POSTGRES_DESCARTAVEL";
const BANCO = "kidmais_pacotes_v1_descartavel";

function caminhar(diretorio, aceita, encontrados) {
  if (!fs.existsSync(diretorio)) return;
  for (const item of fs.readdirSync(diretorio, { withFileTypes: true })) {
    const caminho = path.join(diretorio, item.name);
    if (item.isDirectory()) caminhar(caminho, aceita, encontrados);
    else if (aceita(item.name)) encontrados.push(caminho);
  }
}

function listar(raiz, aceita) {
  const encontrados = [];
  for (const pasta of PASTAS) caminhar(path.join(raiz, pasta), aceita, encontrados);
  return encontrados.sort();
}

function listarTestesEstaticos(raiz) {
  return listar(
    raiz,
    (nome) => nome.endsWith(".test.ts") && !nome.endsWith(".postgres.test.ts"),
  );
}

function listarTestesPostgres(raiz) {
  return listar(raiz, (nome) => nome.endsWith(".postgres.test.ts"));
}

/**
 * D3 — estado de PostgreSQL declarado por suíte (receita: scripts/regressao-v1-postgres-receita.cjs).
 * Suíte de produto parte do estado canônico ATUAL; suíte de migration declara o estado histórico que testa
 * e aplica/desfaz a própria migration. Antes de CADA suíte o runner recria os bancos de trabalho a partir
 * desses modelos: nenhuma suíte depende de banco deixado por outra. Suíte sem declaração é recusada.
 *   descartavel — estado do banco kidmais_pacotes_v1_descartavel;
 *   rollback    — estado do segundo banco kidmais_pacotes_v1_rollback, quando a suíte usa dois estados;
 *   modelosExtras — modelos que a suíte usa como TEMPLATE de bancos próprios (kidmais_v1_modelo_*), além do estado em que
 *                 roda; o executor os constrói na parte em que a suíte cair, sem criar execução nova (isso é `tambem`);
 *   alvo054     — o banco de trabalho é também o alvo autorizado do harness da 054 (KIDMAIS_054_*);
 *   semGuardaSalao — modelos em que a guarda dinâmica de escritores de salão NÃO é instalada, com o motivo (lista exata).
 */
/**
 * Liberar agenda com mais de um salão (F5): os gatilhos kidmais_teste_* da guarda entram no retrato estrutural que estas
 * suítes comparam com o staging (funções e gatilhos de fechamentos); com eles o retrato diverge sem relação com a escrita
 * de salão. Só aplicadores e instaladores; nenhuma delas exercita escritor da aplicação.
 */
const RETRATO_COM_GATILHOS = "retrato do catálogo (funções/gatilhos de fechamentos) comparado com o staging inclui os gatilhos da guarda";
// Liberar agenda com mais de um salão (F5): as suítes funcionais da agenda por salão no modelo 108/109 rodam também no
// 114 (gatilhos da 019 com a verificação da trava da configuração); o classificador dos combinados quebrava só lá.
const ESTADO_POSTGRES = {
  "lib/integracoes/meta/nomes.postgres.test.ts": { descartavel: "atual" },
  "lib/oportunidades/recusar-pedido.postgres.test.ts": { descartavel: "122" },
  "lib/oportunidades/followup.postgres.test.ts": { descartavel: "148" },
  // 148 (04/12/2026, LOCAL): CHECKs sem varredura sob a trava, down que confere sem bloquear leitura, ciclo up/down/up.
  "lib/oportunidades/migration-148.postgres.test.ts": { descartavel: "148" },
  "lib/oportunidades/fila-comercial.postgres.test.ts": { descartavel: "148" },
  // Conversão por campanha (F1, 03/12/2026): lê 122 (ações/marcos/perdas), 130 (pré-reserva) e o WhatsApp — modelo 148.
  "lib/marketing/conversao-campanha.postgres.test.ts": { descartavel: "148" },
  // Funil (10/12/2026): o corte de ambiente do contato vinculado lê a tabela do Wall-e (132) — modelo 148; o 122 segue
  // cobrindo o ramo sem a 132 de consultas.ts.
  "lib/oportunidades/funil.postgres.test.ts": { descartavel: "148", tambem: ["122"] },
    "lib/oportunidades/atribuicao.postgres.test.ts": { descartavel: "122" },
  // Postcheck da 122 reprova os CHECKs de perda ausentes, NOT VALID ou trocados (Astra, 15/11/2026, P2).
  "lib/oportunidades/postcheck-122.postgres.test.ts": { descartavel: "122" },
  // Catálogo do buffet: 063 + 070 + 078 aplicadas pela própria suíte (em transação).
  "lib/comercial/catalogo-ux.postgres.test.ts": { descartavel: "063" },
  // Catálogo do buffet por empresa (078): leitura, escrita, cotação e preservação entre duas empresas; 063 + 070 + 078.
  "lib/comercial/cardapio-publico.postgres.test.ts": { descartavel: "063" },
  "lib/comercial/catalogo-buffet-078.postgres.test.ts": { descartavel: "063" },
  // Disponibilidade do pacote por empresa: tela (cotação pública e administração) = servidor; isolamento; legado Kidmais.
  "lib/comercial/paridade-oferta-publica.postgres.test.ts": { descartavel: "094", tambem: ["165"] },
  // Disponibilidade lenta (20/12/2026): datas_com_preco reescrito = consulta antiga, linha a linha; também no modelo atual.
  "lib/comercial/oferta-intervalo-datas.postgres.test.ts": { descartavel: "094", tambem: ["165"] },
  // 154 (08/12/2026): também no modelo 154, com a volta da promoção de pacote no preço do cartão (igual à cotação).
  "lib/comercial/paridade-preco-minimo.postgres.test.ts": { descartavel: "094", tambem: ["154"] },
  "lib/comercial/disponibilidade-empresa.postgres.test.ts": { descartavel: "063", tambem: ["094", "b14-P10", "b14-P11", "b14-P12", "b14-P12-sem091"] },
  // F-L: script de fixtures da atualização de staging (scripts/fixture-atualizacao-staging.cjs) no schema de staging (até a 078).
  "lib/comercial/fixture-atualizacao-staging.postgres.test.ts": { descartavel: "078" },
  "lib/comercial/hg4-escopo.postgres.test.ts": { descartavel: "atual" },
  "lib/comercial/pacote-empresa.postgres.test.ts": { descartavel: "atual" },
  "lib/comercial/integridade-fechamento-053.postgres.test.ts": { descartavel: "052" },
  "lib/comercial/pacotes-v1-remediacao.postgres.test.ts": { descartavel: "039", rollback: "atual" },
  "lib/comercial/round4-remediacao.postgres.test.ts": { descartavel: "atual" },
  "lib/comercial/round5-remediacao.postgres.test.ts": { descartavel: "atual" },
  "lib/comercial/supersessao-048.postgres.test.ts": { descartavel: "atual" },
  "lib/contratos/migration-057.postgres.test.ts": { descartavel: "atual" },
  "lib/contratos/integracao-importados/integracao.postgres.test.ts": { descartavel: "atual" },
  // 08/11/2026: B1 do P1 monetário (D-P1r4-2) — original pela extração da importação, com duas versões do documento.
  "lib/contratos/integracao-importados/original-por-id.postgres.test.ts": { descartavel: "atual" },
  // 06/11/2026: aniversariante do documento reconhecido sem depender de acento (tabela temporaria, sem migration).
  "lib/contratos/integracao-importados/aniversariante-nome.postgres.test.ts": { descartavel: "atual" },
  // 25/10/2026: lista de contratos (fase 2 da tela) — paridade da versão de referência SQL × TS, números iguais à leitura
  // do contrato com contratos reais da integração (instala 055/061/062 como a suíte acima), isolamento, cursor e volume.
  "lib/contratos/services/lista-contratos.postgres.test.ts": { descartavel: "atual" },
  "lib/disponibilidade/agenda-062.postgres.test.ts": { descartavel: "atual" },
  "lib/fechamentos/migration-054.postgres.test.ts": { descartavel: "053", alvo054: true },
  "lib/financeiro/baixa.postgres.test.ts": { descartavel: "atual" },
  "lib/financeiro/financeiro.postgres.test.ts": { descartavel: "atual", tambem: ["121"] },
  // P2 fase B: concorrência do escritor (liquidação, reversão, abertura); precisa das tabelas da 120 e da 121.
  "lib/financeiro/escritor-p2.postgres.test.ts": { descartavel: "121" },
  // Sinal da pré-reserva como previsto no Fluxo de caixa: precisa da 130 (recebimentos e situações) e do financeiro.
  "lib/financeiro/sinais-pre-reserva.postgres.test.ts": { descartavel: "131" },
  // 062: menor modelo em que o aceite real da V2 roda (concluirFluxoCliente → aplicarRevisaoInicial → referenciaParaCaminho
  // lê fechamentos.estabelecimento_id, criada na 062; no "atual", até a 057, o teste 3 caía em 42703). Sem a 066, instalada
  // pela própria suíte na transação. 114: 066 presente e gatilhos da 019 com KD114.
  "lib/financeiro/titulos-motor.postgres.test.ts": { descartavel: "062", tambem: ["114", "121"] },
  "lib/pagamentos/pix/pix.postgres.test.ts": { descartavel: "atual" },
  "lib/assinatura/assinatura.postgres.test.ts": { descartavel: "atual" },
  "lib/assinatura/cobranca-068.postgres.test.ts": { descartavel: "atual" },
  // E8: cobrança Asaas (sandbox) com provedor falso; aplica 067 + 068 dentro da suíte.
  "lib/assinatura/cobranca-e8.postgres.test.ts": { descartavel: "atual", tambem: ["075"] },
  "lib/assinatura/contratacao-e8.postgres.test.ts": { descartavel: "atual", tambem: ["075"] },
  "lib/assinatura/transacao-com-prazo.postgres.test.ts": { descartavel: "atual", tambem: ["075"] },
  // Observabilidade 6c-1 (15/12/2026): consulta lenta e espera por conexão pelo executor real (pg_sleep), sem schema próprio.
  "lib/log/consulta-lenta.postgres.test.ts": { descartavel: "atual" },
  // Health (15/12/2026): rota real com o sucesso da conferência da Festa guardado por 5 minutos; muda a estrutura só em transação.
  "lib/saude/health-conferencia.postgres.test.ts": { descartavel: "atual" },
  // Também depois da 061 e da 062: módulo Festa, formalização e agenda nativos (código novo em cada etapa).
  "lib/festas/tenant-festa.postgres.test.ts": { descartavel: "atual", tambem: ["061", "062", "063", "094", "b14-P10", "b14-P11", "b14-P12", "b14-P12-sem091"] },
  "lib/ia-persistencia/migration-055.postgres.test.ts": { descartavel: "atual" },
  "lib/ia-persistencia/uso-custos.postgres.test.ts": { descartavel: "atual" },
  "lib/ia-persistencia/migration-058.postgres.test.ts": { descartavel: "atual" },
  "lib/inteligencia/inteligencia.postgres.test.ts": { descartavel: "atual" },
  "lib/operacional/migration-059.postgres.test.ts": { descartavel: "atual" },
  "lib/whatsapp/atendimento/migration-060.postgres.test.ts": { descartavel: "atual" },
  // 080 e concorrência do encerrar: cada suíte aplica a 060 (e a 080) sobre o modelo atual, como a da 060.
  "lib/whatsapp/atendimento/migration-080.postgres.test.ts": { descartavel: "atual" },
  "lib/whatsapp/atendimento/encerrar-concorrencia.postgres.test.ts": { descartavel: "atual" },
  // 065 (nome de perfil) e identificação do contato: aplica a 060 e a 065 sobre o modelo atual; independe da 080.
  "lib/whatsapp/atendimento/migration-065.postgres.test.ts": { descartavel: "atual" },
  // 081 (fotos/vídeos e atalhos novos): aplica a 060 e a 080 sobre o modelo atual; independe da 065.
  "lib/whatsapp/atendimento/migration-081.postgres.test.ts": { descartavel: "atual" },
  "lib/whatsapp/atendimento/migration-082.postgres.test.ts": { descartavel: "atual" },
  "lib/whatsapp/atendimento/walle/walle-worker.postgres.test.ts": { descartavel: "atual" },
  "lib/whatsapp/atendimento/walle/aviso-equipe.postgres.test.ts": { descartavel: "atual" },
  // Fatia 10a (Testar o Wall-e): porta real em modo sem efeito; assinatura de todas as tabelas antes e depois.
  "lib/whatsapp/atendimento/walle/walle-testar.postgres.test.ts": { descartavel: "atual" },
  "lib/whatsapp/atendimento/walle/agenda-escopo.postgres.test.ts": { descartavel: "063", tambem: ["094"] },
  "lib/pagamentos/estorno-completo.postgres.test.ts": { descartavel: "atual", tambem: ["061", "062", "094"] },
  "lib/pagamentos/gates-c2.postgres.test.ts": { descartavel: "atual" },
  // Plano financeiro automático na assinatura (07/12/2026, LOCAL): OTP e papel (124), como a suíte do papel; também no 131 (pré-reserva).
  "lib/pagamentos/plano-automatico.postgres.test.ts": { descartavel: "124", tambem: ["131"] },
  "lib/saas/hg6-kidmais.postgres.test.ts": { descartavel: "045-sem-040" },
  "lib/saas/hg8-catalogo.postgres.test.ts": { descartavel: "atual" },
  "lib/saas/migration-056.postgres.test.ts": { descartavel: "atual" },
  "lib/saas/provar-estabelecimento.postgres.test.ts": { descartavel: "atual" },
  "lib/saas/hg8-empresa.postgres.test.ts": { descartavel: "atual" },
  "lib/saas/hg8-estrutura.postgres.test.ts": { descartavel: "042-sem-040" },
  "lib/saas/hg8-membership.postgres.test.ts": { descartavel: "atual" },
  "lib/saas/hg8-provisionar.postgres.test.ts": { descartavel: "atual" },
  "lib/saas/hg8-tenant.postgres.test.ts": { descartavel: "atual", tambem: ["063"] },
  // Painel do desenvolvedor (063): concessão, interessadas, provisionamento, convites, vínculos, suspensão, senhas.
  "lib/desenvolvedor/painel-063.postgres.test.ts": { descartavel: "063" },
  // Login: limite por origem (IP confiável, só falhas) e por conta, scrypt sem conexão presa; também depois da 063.
  "lib/autenticacao/login-origem.postgres.test.ts": { descartavel: "atual", tambem: ["063"] },
  // #157: rebaixar a última administradora do Perfil com id próprio (≠ empresa SaaS), painel e Configurações > Usuários.
  "lib/desenvolvedor/papel-ultima-administradora.postgres.test.ts": { descartavel: "063" },
  // R2: remover da empresa e desativar o vínculo com Perfis de id próprio (≠ empresa SaaS), duas empresas, ambiguidade.
  "lib/desenvolvedor/remocao-desativacao-perfil.postgres.test.ts": { descartavel: "063" },
  // R2: suspensão e reativação do vínculo (concessões inertes e de volta; remoção de vínculo suspenso revoga).
  "lib/desenvolvedor/suspensao-reativacao-perfil.postgres.test.ts": { descartavel: "063" },
  // Painel comercial (E5): 063 + 067 + 068 aplicadas pela própria suíte.
  "lib/desenvolvedor/comercial.postgres.test.ts": { descartavel: "063" },
  // Cadastro público (E6): 063 + 067 + 068 + 069 aplicadas pela própria suíte.
  "lib/cadastro/cadastro-069.postgres.test.ts": { descartavel: "063" },
  // Adicionais do buffet: 063 + 070 aplicada pela própria suíte.
  "lib/comercial/adicionais-070.postgres.test.ts": { descartavel: "063" },
  // Importação da tabela de preços: 063 + 070 + 071 aplicadas pela própria suíte.
  "lib/comercial/importacao-tabela/importacao-071.postgres.test.ts": { descartavel: "063" },
  // Modelo de contrato da empresa: 063 + 070 + 071 + 072 aplicadas pela própria suíte.
  "lib/contratos/modelo-empresa/modelo-072.postgres.test.ts": { descartavel: "063" },
  // Modelo de contrato v3 (contratada do perfil, envioId, CONTRATADA_MUDOU): mesmo modelo, 070–072 pela própria suíte.
  "lib/contratos/modelo-empresa/modelo-v3.postgres.test.ts": { descartavel: "063" },
  // Corrigir o modelo em uso e deixar de usar o modelo próprio (04/12/2026): mesmo modelo, 070–072 pela própria suíte.
  "lib/contratos/modelo-empresa/modelo-em-uso.postgres.test.ts": { descartavel: "063" },
  // Leitura da tabela pela IA com o id de um rascunho de correção do modelo: recusa antes do modelo (070–072 pela própria suíte).
  "lib/inteligencia/documentos/tabela-precos-correcao.postgres.test.ts": { descartavel: "063" },
  // Integração atendimento × painel: empresa ativa × piloto e coexistência 060/063/065/080 (modelo 063, com a 060).
  "lib/whatsapp/atendimento/empresa-ativa.postgres.test.ts": { descartavel: "063" },
  "lib/whatsapp/atendimento/coexistencia-060-065.postgres.test.ts": { descartavel: "063" },
  // Coexistência da 081 com 060/063/065/080: as duas ordens e rollback cruzado (a 080 não sai com a 081 presente).
  "lib/whatsapp/atendimento/coexistencia-081.postgres.test.ts": { descartavel: "063" },
  // Candidata: coexistência e rollback cruzado do atendimento (060/065/080/081/082) com 064/066/067/068/069/070 de staging.
  "lib/whatsapp/atendimento/coexistencia-staging.postgres.test.ts": { descartavel: "063" },
  // Renumeração de 10/10: coexistência do atendimento com a 076 (CPF por empresa) e a 077 (regras de pagamento) do
  // staging, nas duas ordens; os downs do atendimento preservam objetos e dados sintéticos delas.
  "lib/whatsapp/atendimento/coexistencia-cpf-pagamento.postgres.test.ts": { descartavel: "063" },
  // Revisão final da integração r47: ordem dos rollbacks (H1/M1, recusa de dependentes com e sem dados), turno do resumo
  // pelo escopo da empresa/unidade (M2, precisa da 062) e validade da fila + automação global desligada (M3/M4).
  "lib/whatsapp/atendimento/rollback-ordem.postgres.test.ts": { descartavel: "063" },
  "lib/whatsapp/atendimento/walle/resumo-turno.postgres.test.ts": { descartavel: "063" },
  "lib/whatsapp/atendimento/fila-validade.postgres.test.ts": { descartavel: "atual" },
  // Proteções finais: modo regras em todos os caminhos (sem a 082, Wall-e desligado) e entrada recebida com a IA global
  // desligada nunca respondida depois de religar, sem ciclo intermediário (aplica a 060 e depois 080–082).
  "lib/whatsapp/atendimento/protecoes-finais.postgres.test.ts": { descartavel: "atual" },
  // Correção P1 (revisão da candidata final): pausa reconhecida pelas regras vence o limite diário e os caminhos fixos.
  "lib/whatsapp/atendimento/pausa-limite.postgres.test.ts": { descartavel: "atual" },
  // M1: limite diário esgotado ⇒ equipe em silêncio (sem modelo nem texto fixo, sem inventar pausa); origem das marcas.
  "lib/whatsapp/atendimento/limite-silencio.postgres.test.ts": { descartavel: "atual" },
  // 3b (D-LAN-3): teto mensal de mensagens do número atingido ⇒ Wall-e para e a conversa vai em silêncio para a equipe.
  "lib/whatsapp/atendimento/teto-mensal.postgres.test.ts": { descartavel: "atual" },
  // F2 do Wall-e no Essencial (29/12): medidor do mês, motivo do silêncio e e-mails de 80% e 100% do limite.
  "lib/whatsapp/atendimento/aviso-limite.postgres.test.ts": { descartavel: "atual" },
  // 11/10: ordem da premissa do staging (061…079 presentes; 060/065/080–082 depois) × ordem do inventário (modelo "082", no
  // banco de rollback): mesmo schema; rollback nas duas ordens; downs da 078/079 com o atendimento presente.
  "lib/whatsapp/atendimento/ordem-staging-real.postgres.test.ts": { descartavel: "079-sem-atendimento", rollback: "082" },
  // 11/10: o Wall-e no catálogo do buffet por empresa (078 do staging): cada empresa só vê o próprio buffet.
  "lib/whatsapp/atendimento/walle/catalogo-por-empresa.postgres.test.ts": { descartavel: "082" },
  "lib/whatsapp/atendimento/walle/preco-adicional.postgres.test.ts": { descartavel: "082" },
  // F3 (10/12/2026): o Wall-e diz o valor por convidado; mapeamento porConvidado do fontesPostgres no schema atual.
  "lib/whatsapp/atendimento/walle/preco-por-convidado.postgres.test.ts": { descartavel: "155" },
  "lib/whatsapp/atendimento/walle/turno-do-dia.postgres.test.ts": { descartavel: "155" },
  // 12/10: estado misto (060 aplicada antes de 061…079, 065 ausente) × ordem do inventário; rollback.
  "lib/whatsapp/atendimento/estado-misto.postgres.test.ts": { descartavel: "079-sem-065", rollback: "082" },
  // 12/10 (M2): corrida revogação × envio, determinística (travas do banco como barreiras).
  "lib/whatsapp/atendimento/revogacao-envio.postgres.test.ts": { descartavel: "082" },
  // D2/D3: exclusão (pedido e retenção), PARAR preservado, tarefas pendentes, revogação/troca de link/expiração de arquivos.
  "lib/whatsapp/atendimento/privacidade.postgres.test.ts": { descartavel: "082" },
  // Wall-e A1 (29/11, LOCAL): áudio vira texto — recepção, transcrição, pipeline, falhas para a equipe, reentrega, uso
  // (ia_uso_modelo, por isso o 082) e duas empresas; a 144 é aplicada pela suíte. A 144 sozinha (pré/pós/down) no 131.
  "lib/ia-persistencia/audio-transcrito.postgres.test.ts": { descartavel: "082" },
  "lib/whatsapp/atendimento/migration-144.postgres.test.ts": { descartavel: "131" },
  // 26/11 ecos do app WhatsApp Business (F1): 131 (082+117), 112 (082 sem a 117), 079 (sem a 082: eco não grava); a 135 é aplicada pela suíte no 131.
  // F3 do Wall-e no Essencial (30/12): silêncio depois da resposta pelo celular e volta na virada do mês; a suíte aplica a 135 e a 144.
  "lib/whatsapp/atendimento/silencio-celular.postgres.test.ts": { descartavel: "131" },
  "lib/whatsapp/atendimento/ecos.postgres.test.ts": { descartavel: "131", tambem: ["112", "079"] },
  // Modelo 082: o "atual" não tem as tabelas do atendimento nem ia_uso_modelo (055a).
  "lib/whatsapp/atendimento/resultado.postgres.test.ts": { descartavel: "082" },
  // Fatia 7 do Wall-e: perguntas sem fonte agrupadas (empresa, ambiente, papel, sensíveis, janela de 30 dias) e a rota.
  "lib/whatsapp/atendimento/sem-fonte.postgres.test.ts": { descartavel: "082" },
  // 12/10: correções da revisão independente de 69dc301 (H2, M1, M5, M3, B2, M4, B1).
  "lib/whatsapp/atendimento/revisao-correcoes.postgres.test.ts": { descartavel: "082" },
  // 12/10: correções da revisão independente de 5699dfc (A1 configuração vigente, M1 posse da retenção, M2 callbacks).
  "lib/whatsapp/atendimento/revisao2-correcoes.postgres.test.ts": { descartavel: "082" },
  // 12/10: postcheck da 082 aceita a versão final e recusa variantes antigas/adulteradas (B2 da revisão de aa04387).
  "lib/whatsapp/atendimento/postcheck-082.postgres.test.ts": { descartavel: "082" },
  // 16/10: WhatsApp por empresa (083): conexão, isolamento entre empresas, número único, desconexão, rollback.
  // Também no schema completo (084 de Convites + 085/086 do Marketing), desde a composição de 18/10/2026.
  "lib/whatsapp/conexao-empresa.postgres.test.ts": { descartavel: "083", tambem: ["086"] },
  "lib/whatsapp/renovacao-credencial.postgres.test.ts": { descartavel: "083", tambem: ["086"] },
  // 16/10: Meta (Cloud API) como canal do atendimento: webhook assinado → empresa dona do número; status e envio.
  "lib/whatsapp/atendimento/meta-recepcao.postgres.test.ts": { descartavel: "083", tambem: ["086"] },
  // Recuperação manual de convites (079): valida schema e constraints após reconstruir a cadeia completa.
  "lib/convites/recuperacao.postgres.test.ts": { descartavel: "079", tambem: ["079-sem-atendimento"] },
  // Gratuidade da Kidmais com as chaves de produção ligadas, no schema vigente (até a 079).
  "lib/assinatura/kidmais-gratuidade.postgres.test.ts": { descartavel: "079", tambem: ["079-sem-atendimento"] },
  // Script de fixtures do painel em staging (scripts/fixture-painel-staging.cjs) no schema vigente (até a 079).
  "lib/desenvolvedor/fixture-painel-staging.postgres.test.ts": { descartavel: "079", tambem: ["079-sem-atendimento"] },
  // Marketing (goal local 14/10/2026): 085/086 aplicadas pela suíte sobre a 084 (ordem real em staging: 083 do WhatsApp,
  // 084 de Convites, depois 085/086; reaplicação, gatilhos, rollback). Antes: modelo 082 (até 18/10/2026) e 083 (4e80b81).
  "lib/marketing/migration-085-086.postgres.test.ts": { descartavel: "084" },
  // Entrega A no modelo 086: site, formulário, atribuição até contrato, painel, isolamento A×B, domínio simulado.
  "lib/marketing/marketing-a.postgres.test.ts": { descartavel: "086" },
  // Entrega B no modelo 086: planejamento idempotente, supressões, falha recuperável, retorno e concorrência.
  "lib/marketing/automacoes/automacoes-b.postgres.test.ts": { descartavel: "086" },
  // Correções R1–R4 da revisão de bc379ad (15/10/2026): autorização por destino, aptidão da empresa no worker,
  // receita desconhecida e planejamento além de 500 alvos.
  "lib/marketing/correcoes-r1-r4.postgres.test.ts": { descartavel: "086" },
  // Observações O1/O2 da revisão de 64fcd09 (15/10/2026): número que sai do cadastro revoga a autorização; evidência
  // de confirmação congelada.
  "lib/marketing/correcoes-o1-o2.postgres.test.ts": { descartavel: "086" },
  // F1 da revisão de f917f98 (15/10/2026): formulário × saída do número em transações concorrentes (3 conexões).
  "lib/marketing/correcao-f1.postgres.test.ts": { descartavel: "086" },
  // OBS-2 da revisão de f9d8a63 (18/10/2026): o aplicador real de staging 085/086 sobre o schema anterior ao Marketing
  // (083 + 084): conferência, recusas (parcial, trava concorrente, sem CREATE), falha/retomada, idempotência e downs.
  "lib/marketing/aplicador-085-086.postgres.test.ts": { descartavel: "084" },
  // OBS-2: Convites (084) e WhatsApp (083) com o Marketing presente; downs 086 → 085 → 084 e recusas com dados.
  "lib/marketing/composicao-convites-085-086.postgres.test.ts": { descartavel: "086" },
  // 30/10/2026: primeira negociação sem origem própria conta pela origem do cliente (painel e API), sem gravar nada.
  "lib/marketing/origem-negociacao.postgres.test.ts": { descartavel: "086" },
  // Funil (122, 14/11/2026): a conversão automática também leva a próxima ação e o responsável; sem a 122 esses casos pulam.
  "lib/marketing/conversao.postgres.test.ts": { descartavel: "086", tambem: ["122"] },
  "lib/marketing/pedidos-acoes.postgres.test.ts": { descartavel: "086" },
  // Pesquisa de satisfação (110, PS-1, 30/10/2026): esquema, serviço público, supressões, frequência e bloqueio do
  // WhatsApp; e a concorrência (duas a três conexões: travas NOWAIT × cancelamento, corridas de resposta e de link).
  "lib/satisfacao/satisfacao.postgres.test.ts": { descartavel: "110" },
  "lib/satisfacao/satisfacao-concorrencia.postgres.test.ts": { descartavel: "110" },
  "lib/satisfacao/satisfacao-parar.postgres.test.ts": { descartavel: "110" },
  "lib/satisfacao/satisfacao-cancelamento.postgres.test.ts": { descartavel: "110" },
  // PS-2 (30/10/2026): criação pelo motor e despacho por entrega (dois workers, posse vencida, prazos, consentimento).
  "lib/satisfacao/satisfacao-despacho.postgres.test.ts": { descartavel: "110" },
  // PS-3 (31/10/2026): links de avaliação, retornos das notas baixas, auditoria e instalação da 111 (inclui o ciclo down/111).
  "lib/satisfacao/satisfacao-ps3.postgres.test.ts": { descartavel: "111" },
  "lib/satisfacao/satisfacao-ps3-rotas.postgres.test.ts": { descartavel: "111" },
  // PS-4 (01/11/2026): resultados, menu e retornos pelas rotas reais (métricas, população, escopos, cursor, período).
  // PS-4 rodada 4 (03/11/2026): sobre o modelo 115 (índice das festas por período), como a medição de desempenho.
  "lib/satisfacao/satisfacao-ps4.postgres.test.ts": { descartavel: "115" },
  // 115: subida, reaplicação neutra, homônimo divergente recusado, pré/pós-check, down e nova subida.
  "lib/satisfacao/migration-115.postgres.test.ts": { descartavel: "111" },
  "lib/satisfacao/b5-catalogo-satisfacao.postgres.test.ts": { descartavel: "109", tambem: ["110", "111", "115"] },
  // 21/10/2026: autorização do responsável para Convites com IA (088), aplicada pela suíte sobre o modelo 086 (a 087 é
  // de outro trabalho local, ainda não integrado): checks, isolamento por empresa, imutabilidade, revogação, rollback.
  "lib/convites/avulsos-099.postgres.test.ts": { descartavel: "098" },
  "lib/convites/autorizacoes-088.postgres.test.ts": { descartavel: "086" },
  // Aplicadores reais da 088 (staging e produção) no modelo 086: conferência, privilégios, parcial, falha real e anti-repetição.
  "lib/convites/aplicador-088.postgres.test.ts": { descartavel: "086" },
  // 21/10/2026: cancelamento e devolução da assinatura (089, L1), aplicada pela suíte sobre o modelo 086 (sem a 087 de
  // outro trabalho local); provedor e e-mail falsos; inclui a reconciliação simulada com a regra D-C4.
  "lib/assinatura/devolucao-089.postgres.test.ts": { descartavel: "086" },
  // P2-4 da revisão da devolução: aplicadores reais da 089 (staging e produção) no modelo 086 (089 ausente).
  "lib/assinatura/aplicador-089.postgres.test.ts": { descartavel: "086" },
  // 23/10/2026: aplicador real da 092 → 093 → 094 (staging) no modelo 089 (092–094 ausentes): conferência, privilégios,
  // parcial, falha real no meio (092 commitada), retomada pelo prefixo e anti-repetição.
  // Plano E4 (E4-6, 29/10/2026): também no modelo 108 — PASS_CORPO_108 com a 108 íntegra e avarias recusadas.
  "lib/agenda/aplicador-092-094.postgres.test.ts": { descartavel: "089", tambem: ["108"], semGuardaSalao: { modelos: ["108"], motivo: RETRATO_COM_GATILHOS } },
  // 25/10/2026: aplicador REAL da 100 (agenda com um salão) no estado do staging (097: 093–097, sem a 098) e a recusa no
  // modelo 098 — privilégios, inventário (unidade nula, intervalos nas duas ordens), falhas reais e CONFERIR da 092–094.
  // Plano E4 (E4-6, 29/10/2026): no modelo 108, JA_APLICADA_SUBSTITUIDA_108 sem reaplicar; avarias da 108 recusadas.
  "lib/agenda/aplicador-100.postgres.test.ts": { descartavel: "097", tambem: ["098", "108"] },
  // 21/10/2026: exportação verificável (lib/exportacao) no schema inteiro até a 089 (devolução): completude do inventário, retrato das
  // colunas, pacote (hashes, contagens independentes, PDFs), isolamento A×B, guarda da empresa suspensa e auditoria.
  // 22/10/2026: campanha Fundador em duas fases (090), aplicada pela suíte sobre o modelo 089.
  "lib/assinatura/campanha-090.postgres.test.ts": { descartavel: "089" },
  // 22/10/2026: CPF do contratante (091) e Fundador com CPF (090 aplicada pela própria suíte), sobre o modelo 089.
  "lib/assinatura/documento-091.postgres.test.ts": { descartavel: "089" },
  // Aplicadores reais da 090 e da 091 (staging e produção) no modelo 089: conferência, privilégios/dono, parcial, falha real, preservação e anti-repetição.
  "lib/assinatura/aplicador-090-091.postgres.test.ts": { descartavel: "089" },
  // 22/10/2026 (grupo B): comprovante da contratação e arquivo das versões (096), aplicada pela suíte sobre o modelo 089.
  "lib/assinatura/comprovante-096.postgres.test.ts": { descartavel: "089" },
  // 25/10/2026: situação atual do benefício Fundador (leitura para Gestão e desenvolvedor), 096 e 090 aplicadas pela suíte sobre o modelo 089.
  "lib/assinatura/beneficio-fundador.postgres.test.ts": { descartavel: "089" },
  // 25/10/2026: B-9 — entrada agendada da renovação Fundador (processo filho, repositório real 074a/075, provedor e e-mail falsos), modelo 097.
  // B-9 production (29/10/2026, plano rev. 5): o cron também no modelo 109 (capacidade 109, janela perdida → sucessor → aviso → PUT).
  "lib/assinatura/renovacao-agendada.postgres.test.ts": { descartavel: "097", tambem: ["109", "b14-P10", "b14-P11", "b14-P12", "b14-P12-sem091"] },
  // 109 (renovação substituta): guarda, repositório e rollback; detector do retrato nas duas versões (108 = 075 íntegra, a suíte
  // aplica a 109); concorrência com a trava real, a de linha e sem serialização.
  "lib/assinatura/renovacao-109.postgres.test.ts": { descartavel: "109" },
  // B-25: trava de cobrança (L2) com linha presente, sobre o modelo 109.
  // B-19 ampliado: L2 também no b14-P12. Fora de propósito no b14-P12-sem091: os controles abertos esperam a continuidade
  // (091) funcionando; sem a 091 ela recusa CONTINUIDADE_INDISPONIVEL por desenho (ensaio de 09/11: só esses 2 controles
  // falharam; as recusas da L2 passaram). A L2 sem a 091 fica provada pela própria suíte B-19 nesse modelo.
  "lib/assinatura/trava-cobranca.postgres.test.ts": { descartavel: "109", tambem: ["b14-P12"] },
  // Entrega B (01/11/2026): migration 112 (cliente PJ) aplicada pela suíte sobre o modelo 109; CHECKs, unicidade, corrida e rollback.
  "lib/clientes/migration-112.postgres.test.ts": { descartavel: "109" },
  // Entrega B: serviço PF/PJ com a 112 e, no 109, o código novo sem ela (PJ_INDISPONIVEL/MIGRACAO_PENDENTE).
  "lib/clientes/cliente-pj.postgres.test.ts": { descartavel: "112", tambem: ["109", "b14-P12"] },
  // Entrega B: contrato de cliente PJ (MODELO_INCOMPATIVEL_PJ na emissão e no PDF; snapshot PJ).
  "lib/contratos/contrato-pj.postgres.test.ts": { descartavel: "112" },
  // Entrega B: importação de contrato com contratante PJ (plano, motor, integração); no 109, recusa MIGRACAO_PENDENTE.
  "lib/inteligencia/importacao/importacao-pj.postgres.test.ts": { descartavel: "112", tambem: ["109", "b14-P12"] },
  // Lote L1 (03/11/2026): lista "aguardando revisão", identidades de abertura (limite 200), preservação em dados e trava do
  // documento — sem migration; no modelo 112 (staging) e no 106 (production).
  "lib/importacao-contrato/lote-l1.postgres.test.ts": { descartavel: "112", tambem: ["106"] },
  // L2 (04/11/2026): cota de leitura de documentos (118); a suíte aplica a 118 sobre o modelo 112.
  "lib/importacao-contrato/cota.postgres.test.ts": { descartavel: "112" },
  // Entrega B: identidade pública e assinatura de PJ (R2-1); no 109, CNPJ → PJ_INDISPONIVEL.
  "lib/identidade/identidade-pj.postgres.test.ts": { descartavel: "112", tambem: ["109", "b14-P12"] },
  // 12/11/2026 (LOCAL): reserva por e-mail do código OTP contra as CHECKs da 008/010 (sem migration), corridas reais do botão.
  "lib/identidade/reserva-email.postgres.test.ts": { descartavel: "112" },
  // 25/12/2026 (LOCAL): tetos por cliente do código de identidade (sem migration), com corrida real; antes e depois da 123.
  "lib/identidade/limite-por-cliente.postgres.test.ts": { descartavel: "112", tambem: ["123"] },
  // 14/11/2026 (LOCAL): área "Minha festa" F1 (123): entrada, recusas, limites, sair, painel do buffet e travas do banco.
  "lib/area-familia/area-familia.postgres.test.ts": { descartavel: "123", tambem: ["125", "160", "161"] },
  "lib/area-familia/leitura.postgres.test.ts": { descartavel: "123", tambem: ["125", "160", "161"] },
  // 15/11/2026 (LOCAL): área "Minha festa" F3 (125): ações da família e do painel, travas do banco, down com dados e ciclo.
  "lib/area-familia/acoes.postgres.test.ts": { descartavel: "125", tambem: ["123", "160", "161"] },
  "lib/area-familia/migration-125.postgres.test.ts": { descartavel: "125" },
  "lib/area-familia/migration-156.postgres.test.ts": { descartavel: "125" },
  "lib/area-familia/varias-festas.postgres.test.ts": { descartavel: "125", tambem: ["160", "161"] },
  // 10/12/2026 (LOCAL): festas passadas, só leitura (subfatia 2, sem migration); sem a 156 (125) e com ela (156).
  "lib/area-familia/festas-passadas.postgres.test.ts": { descartavel: "125", tambem: ["156", "160", "161"] },
  // 13/12/2026 (LOCAL): fidelidade 3b (160): ciclo da migration sobre a 159 e o comportamento do lembrete sobre a 160.
  // Astra r3: as suítes de comportamento da área (123/125/156) também rodam sobre a 160 (critério de pronto da 3b).
  "lib/area-familia/migration-160.postgres.test.ts": { descartavel: "159" },
  "lib/area-familia/lembrete.postgres.test.ts": { descartavel: "160", tambem: ["161"] },
  // 14/12/2026 (LOCAL): link do cliente (161): ciclo da migration sobre a 160 e o comportamento (painel, entrada, mescla, corridas).
  "lib/area-familia/migration-161.postgres.test.ts": { descartavel: "160" },
  "lib/area-familia/link-cliente.postgres.test.ts": { descartavel: "161", tambem: ["160"] },
  // 18/11/2026 (LOCAL): MCP etapa 0b (126): ciclo da migration do escopo clientes:read e leitores de festa por nome.
  "lib/integracoes/oauth/migration-126.postgres.test.ts": { descartavel: "126" },
  // 19/11/2026 (LOCAL): guarda dos clientes fase 1a (127): marca de saída por telefone/e-mail.
  "lib/guarda/saidas-contato.postgres.test.ts": { descartavel: "127" },
  // 20/11/2026 (LOCAL): dados fora do disco (128): travas, armazém, PDF pelo banco, script de cópia e ciclo up/down.
  "lib/pre-reserva/agenda.postgres.test.ts": { descartavel: "130" },
  "lib/pre-reserva/devolucao.postgres.test.ts": { descartavel: "131" },
  "lib/pre-reserva/meu-pedido.postgres.test.ts": { descartavel: "131", tambem: ["163", "165"] },
  // Comprovante do sinal (145, LOCAL 01/12/2026): envio, repetição, limite, corrida, Gestão e gatilhos no modelo 145.
  "lib/pre-reserva/comprovante.postgres.test.ts": { descartavel: "145" },
  "lib/pre-reserva/comprovante-avisos.postgres.test.ts": { descartavel: "145" },
  "lib/pre-reserva/comprovante-concorrencia.postgres.test.ts": { descartavel: "145" },
  // Aceite no convite da Gestão (149, LOCAL 03/12/2026): caixa do primeiro representante, gravação, versão e ficha no modelo 149.
  "lib/acessos/aceite-convite.postgres.test.ts": { descartavel: "149" },
  // Wall-e 1a (132, LOCAL 23/11/2026): modelo 131 + a 132 aplicada pela própria suíte (pré, migration e pós).
  "lib/whatsapp/atendimento/walle/oportunidade.postgres.test.ts": { descartavel: "131" },
  // Homologação da origem kidmaisfestas.com → WhatsApp → painel (LOCAL 24/11/2026): modelo 131 + a 132 aplicada pela própria suíte.
  "lib/marketing/site-kidmais-homologacao.postgres.test.ts": { descartavel: "131" },
  // Destino externo da campanha (136, LOCAL 24/11/2026): modelo 131 + a 136 aplicada pela própria suíte (pré, migration, pós, reaplicação e down).
  "lib/marketing/migration-136.postgres.test.ts": { descartavel: "131" },
  // Várias unidades U1 (138, LOCAL 30/11/2026): modelo 131 + a 138 aplicada pela própria suíte (pré, migration, pós, postcheck, down,
  // gatilhos, painel com banco real, concorrência e papel sem SELECT).
  "lib/assinatura/limites-unidades.postgres.test.ts": { descartavel: "131" },
  // U1 §6 (prova dinâmica): oferta, webhook, reconciliação, login e convite com SQL registrado nos três estados da 138.
  "lib/assinatura/limites-unidades-fluxos.postgres.test.ts": { descartavel: "131" },
  // Agenda lenta F3/F6 (133, LOCAL 23/11/2026): modelo 131 + a 133 aplicada pela própria suíte (pré, migration, pós e down).
  "lib/disponibilidade/ocupacoes-133.postgres.test.ts": { descartavel: "131" },
  // Várias unidades U2a (139, LOCAL 30/11/2026, ativação fechada): modelo 131 + 133 e 138 instaladas pela própria suíte e a 139
  // aplicada por ela (pré, migration, pós, down); inércia antes × depois, regime por fixture (guarda desligada só na transação).
  "lib/disponibilidade/unidades-regime-139.postgres.test.ts": { descartavel: "131" },
  // Várias unidades U2b para N (140, LOCAL 01/12/2026): modelo 131 + 133, 138 e 139 instaladas pela própria suíte e a 140 aplicada
  // por ela (pré, migration, pós, down); inércia com o regime vazio, C2′ com três unidades no regime por fixture (guarda da 139
  // desligada só na transação).
  "lib/disponibilidade/unidades-composicao-140.postgres.test.ts": { descartavel: "131" },
  // D1 P1 (150, LOCAL 03/12/2026): bloqueio só da unidade principal no regime; modelo 131 + 133, 138, 139 e 140 instaladas pela
  // própria suíte e a 150 aplicada por ela com o regime vazio (pré, migration, pós, down); regime semeado depois (C5).
  "lib/disponibilidade/bloqueio-so-principal-150.postgres.test.ts": { descartavel: "131" },
  // D1 P2 (LOCAL 03/12/2026): aplicarA TODAS|ESTA na rota, espelho e relatório da 019; modelo 131 + 133, 138, 139, 140 e 150 pela suíte.
  "lib/disponibilidade/bloqueio-alcance-p2.postgres.test.ts": { descartavel: "131" },
  // Etapa A do fechamento negociado (LOCAL 04/12/2026): motivo da indisponibilidade na Agenda; modelo 131 + 133, 138, 139,
  // 140 e 150 pela suíte (pertencimento no regime, origens e regra física).
  "lib/agenda/ocupantes-do-dia.postgres.test.ts": { descartavel: "131" },
  // U2r passo 1 (LOCAL 01/12/2026): resolvedor de unidade no regime; modelo 131 + 133, 138, 139 e 140 instaladas pela própria
  // suíte; inércia do escopo.ts de f1126657 × o novo (idas, saída e textos SQL), principal fora pela identidade, turnos.
  "lib/disponibilidade/unidades-resolvedor-u2r.postgres.test.ts": { descartavel: "131" },
  // U2r passo 2 (LOCAL 01/12/2026): lista de escopos do painel com a principal; mesmo modelo e base do passo 1; inércia de
  // configuracao-unidade.ts e da rota da agenda de 73959dc7 × as novas; GET e escritor no regime; Salões do dia; Pacotes.
  "lib/agenda/escopos-painel-u2r.postgres.test.ts": { descartavel: "131" },
  // U2r passo 3 (LOCAL 01/12/2026): "marcar livre" recusa com bloqueio conflitante remanescente e os escritores legados
  // fechados no regime; mesmo modelo e base dos passos 1 e 2; inércia da rota da disponibilidade de cbd60862 × a nova.
  "lib/disponibilidade/livre-legados-u2r-p3.postgres.test.ts": { descartavel: "131" },
  // U2r passo 4 (LOCAL 02/12/2026): pré-reserva só na principal no regime (I4) em listagem, aceite, Pix, desistência e
  // confirmação da Gestão; mesmo modelo e base dos passos 1 a 3; inércia contra as cópias fixas de 6cfcafea, sem e com a 139.
  "lib/pre-reserva/regime-unidades-u2r-p4.postgres.test.ts": { descartavel: "131" },
  // U2r passo 5 (LOCAL 02/12/2026): importação de contrato no regime (principal = unidade nula com o nome dela); mesmo modelo
  // e base dos passos 1 a 4; API comum e Human Gate do rascunho; inércia contra as cópias fixas de 0bd0ed8c, sem e com a 139.
  "lib/contratos/integracao-importados/regime-unidades-u2r-p5.postgres.test.ts": { descartavel: "131" },
  // U2r passo 6 (LOCAL 02/12/2026): os dois espelhos TS da 139 (escopo.ts) contra o SQL em toda a matriz, com a
  // empresa A no regime por fixture (guarda religada e conferida) e C fora; mesmo modelo e base dos passos 1 a 5.
  "lib/disponibilidade/espelhos-regime-u2r-p6.postgres.test.ts": { descartavel: "131" },
  // U2r passo 7a (LOCAL 02/12/2026): datas livres do MCP no regime (PRINCIPAL, sem nomes, mesmas idas) pela composição
  // real e pelo cliente oficial, e inércia contra as cópias fixas de 575a0b26 sem a 139 e fora do regime.
  "lib/integracoes/mcp/regime-unidades-u2r-p7a.postgres.test.ts": { descartavel: "131" },
  // U2r passo 7b (LOCAL 03/12/2026, decisão de Felipe): Wall-e no regime só passa à equipe. Catálogo mínimo com as idas
  // contadas, porta sem ida depois do catálogo, inércia contra 8a222af3 (sem a 062, sem a 139, fora do regime) e worker
  // real com 132 e 144 (interesse relido sob a trava, aviso do áudio).
  "lib/whatsapp/atendimento/walle/regime-unidades-u2r-p7b.postgres.test.ts": { descartavel: "131" },
  "lib/pre-reserva/modelo.postgres.test.ts": { descartavel: "128" },
  "lib/disponibilidade/migration-128.postgres.test.ts": { descartavel: "128" },
  // 20/11/2026 (LOCAL): guarda fase 3, mapa dos dados pessoais (toda coluna de texto/bytea/JSON/inet classificada).
  // 01/12/2026: modelo 130 -> 145 para cobrir a 144 (áudio do atendimento) e as colunas 131-145.
  // 05/12/2026: modelo 145 -> 151 para cobrir as colunas da 147 a 151 (fechamento negociado: propostas e base_preco).
  // 06/12/2026: modelo 152 para cobrir o fbc em meta_capi_eventos.
  // 07/12/2026 (F4a): modelo 152 -> 146 (a 146 vem depois da 153) para cobrir contrato_reservas_horario.encerramento.
  // 11/12/2026: modelo 146 -> 158 (inventário inteiro): o mapa já classifica ia_eliminacoes (157, #772) e falhava no 146.
  // 13/12/2026 (Astra r3 da fidelidade 3b): modelo 158 -> 160: o mapa classifica a tabela das autorizações do lembrete.
  // 14/12/2026 (161 e 162): o modelo 162 tem as duas; no 160 a suíte espera exatamente as colunas das tabelas das duas a menos.
  "lib/guarda/mapa-dados.postgres.test.ts": { descartavel: "162", tambem: ["160", "161", "167", "168", "169", "170", "172", "171", "177", "176", "178", "180", "175", "185", "186", "187", "188", "189", "190"] },
  // 14/12/2026 (LOCAL): atribuição de anúncios (162): ciclo da migration sobre a 160 e o comportamento sobre a 162.
  "lib/marketing/migration-162.postgres.test.ts": { descartavel: "160" },
  "lib/marketing/canais.postgres.test.ts": { descartavel: "162" },
  "lib/whatsapp/atendimento/origem-chegada.postgres.test.ts": { descartavel: "162" },
  // 16/12/2026 (LOCAL): ocupação por festa (163): ciclo, chamadas da formalização e equivalência, sobre a 160 (sem a 161 e a 162, como
  // production) e sobre a 162. Com o corpo novo (modelo 163) rodam também assinatura em papel, importados, pré-reserva e salões.
  "lib/festas/migration-163.postgres.test.ts": { descartavel: "160", tambem: ["162"] },
  // 16/12/2026 (LOCAL): ordem fixa das junções na formalização (165): ciclo, verificadores, planejamento e equivalência, sobre a 163 (a
  // antecessora, sem a 164) e sobre a 164. As suítes que rodam no modelo 163 rodam também no 165.
  "lib/festas/migration-165.postgres.test.ts": { descartavel: "163", tambem: ["164"] },
  // M02-F1 (17/12): a 167 nasce sobre a 165 (a 166 é de outra frente); a suíte da equipe roda já com a 167.
  "lib/equipe/migration-167.postgres.test.ts": { descartavel: "165" },
  "lib/equipe/equipe.postgres.test.ts": { descartavel: "167", tambem: ["168", "170", "182", "185"] },
  // M02-F1 rodada 1 (18/12): prova 3 pelos fluxos reais (importação, remarcação, cancelamento), sem replica; no 165 (sem a 167) só a prova 1.
  "lib/equipe/equipe-fluxos-reais.postgres.test.ts": { descartavel: "167", tambem: ["165"] },
  // M02-F1 QA r2 (18/12): retomada em concorrência real (leitura × exportação × comando × cancelamento); só existe com a 167.
  "lib/equipe/equipe-retomada.postgres.test.ts": { descartavel: "167" },
  // M02-F1b (19/12): página Equipes, lista das próximas festas pelo serviço real; no 165 (sem a 167) só o 503 da F1.
  // M02-F2 r6 (19/12): também no 168, para provar que a lista convive com as tabelas e os gatilhos dos convites.
  "lib/equipe/equipe-lista-festas.postgres.test.ts": { descartavel: "167", tambem: ["165", "168", "170"] },
  // M02-F2 (18/12): a 168 nasce sobre a 167; os convites rodam com a 168 e, no 167 (sem a 168), só provam que a F1 segue de pé.
  // M02-F2 r7 (19/12): também no 165 (sem a 167): a leitura dos convites responde "não instalado" em vez de 503.
  "lib/equipe/migration-168.postgres.test.ts": { descartavel: "167" },
  "lib/equipe/convites.postgres.test.ts": { descartavel: "168", tambem: ["167", "165", "170", "175"] },
  // M02-F1c.1 (19/12): a 169 nasce sobre a 168; a regra de equipe roda com a 169 e, no 168 (sem a 169) e no 165 (sem a 167),
  // prova a regra "indisponível" e o 503 da F1, sem SQL nas tabelas novas.
  "lib/equipe/migration-169.postgres.test.ts": { descartavel: "168" },
  "lib/equipe/regra.postgres.test.ts": { descartavel: "169", tambem: ["168", "165", "170"] },
  // M02-F1c.2 (21/12): a 170 exige a 169 e só amplia o CHECK de tipos do histórico da equipe; chegou depois da 166 (Pix, independente),
  // então o ciclo da migration parte do modelo 166 (inventário até a 166, que já inclui a 169). A sugestão roda com a 170 e,
  // na 169 (sem a 170) e na 168 (sem a 169), prova a sugestão sem o botão e o catálogo ausente, sem SQL nas tabelas novas.
  "lib/equipe/migration-170.postgres.test.ts": { descartavel: "166" },
  "lib/equipe/sugestao.postgres.test.ts": { descartavel: "170", tambem: ["169", "168"] },
  // M02-F1c.4 (22/12): a regra vale para todas as revisões do pacote, sem migration; a sugestão só existe com a 169 e a 170.
  "lib/equipe/regra-revisoes.postgres.test.ts": { descartavel: "170" },
  // M02-F6 (21/12): a 172 nasce sobre a 170; os fornecedores rodam com a 172 e, no 170 (sem ela), provam o 503 "ainda não disponível"
  // sem SQL nas tabelas novas.
  "lib/fornecedores/migration-172.postgres.test.ts": { descartavel: "170" },
  "lib/fornecedores/fornecedores.postgres.test.ts": { descartavel: "172", tambem: ["170"] },
  // M02-F5a (22/12): a 171 exige só a 167 e cria as cinco tabelas do aplicativo do freelancer; chegou depois da 170, então o
  // ciclo da migration parte do modelo 170.
  "lib/equipe-app/migration-171.postgres.test.ts": { descartavel: "170" },
  // As rotas do aplicativo rodam na 171 e, sem ela (modelo 170), provam "indisponível" sem SQL nas tabelas novas.
  "lib/equipe-app/aplicativo.postgres.test.ts": { descartavel: "171", tambem: ["170", "183"] },
  // M02-F5b (22/12): a 178 exige a 171. O cadastro pelo aplicativo roda na 178 e, no 171, prova "indisponível" sem SQL nas tabelas novas.
  "lib/equipe-app/migration-178.postgres.test.ts": { descartavel: "176" },
  "lib/equipe-app/pedidos.postgres.test.ts": { descartavel: "178", tambem: ["183", "171"] },
  // A 180 exige a 168 e a 171. O histórico roda na 180 e, no 178, prova "indisponível" sem SQL nas tabelas novas.
  "lib/equipe-app/migration-180.postgres.test.ts": { descartavel: "178" },
  "lib/equipe-app/historico.postgres.test.ts": { descartavel: "180", tambem: ["178", "183", "182"] },
  // Tela B (22/12): a 175 chegou depois da 180 (ordem de chegada; exige só a 168). A chamada em lote roda com a 175 e, na 172 e na 168
  // (sem ela), prova o 503 de chamar pessoas e reabrir a espera, com o caminho antigo dos convites intacto.
  "lib/equipe/migration-175.postgres.test.ts": { descartavel: "180" },
  "lib/equipe/chamada.postgres.test.ts": { descartavel: "175", tambem: ["182", "172", "168"] },
  // Tela B B1b (23/12): a 181 exige a 168 e a 171 e chegou depois da 175. O convite pela conta do app roda com a 181 e, na 175
  // (sem ela), prova o 503 do app com o link e a trava de 16 e 17 anos intactos.
  "lib/equipe-app/migration-181.postgres.test.ts": { descartavel: "175" },
  "lib/equipe-app/convite.postgres.test.ts": { descartavel: "181", tambem: ["183", "182", "175"] },
  // Tela B B1b-2 (24/12): a 182 (horário da vaga no minuto cheio) exige só a 167 e chegou depois da 181. Ciclo sobre a 181; a chamada
  // e o convite pela conta do app rodam também com ela (o banco recusa o horário fora do minuto; sem ela, o código compara o minuto).
  "lib/equipe/migration-182.postgres.test.ts": { descartavel: "181" },
  // Excluir a conta do aplicativo (24/12): a 183 exige a 171 e a 181. O ciclo parte da 182; a exclusão roda na 183 e, na 182 (sem
  // ela), prova o 503 com o caminho do e-mail. Entrar, pedir cadastro, histórico e convite pela conta rodam também com a 183.
  "lib/equipe-app/migration-183.postgres.test.ts": { descartavel: "182" },
  "lib/equipe-app/exclusao.postgres.test.ts": { descartavel: "183", tambem: ["182"] },
  // Limpeza por prazo da equipe (25/12): a 185 exige só a 167 e a 170 (ciclo sobre a 183 e sobre a 172, sem o aplicativo, como production).
  // A rotina apaga com a 185 e, sem ela (modelo 183), conta e não apaga nada.
  "lib/equipe/migration-185.postgres.test.ts": { descartavel: "183", tambem: ["172"] },
  "lib/equipe/limpeza-prazo.postgres.test.ts": { descartavel: "185", tambem: ["183"] },
  // Porta da festa (29/12): ciclo da 187 sobre a 185; o serviço roda na 187 e, na 185 (sem ela), prova o 503.
  "lib/porta/migration-187.postgres.test.ts": { descartavel: "185" },
  "lib/porta/porta.postgres.test.ts": { descartavel: "187", tambem: ["185"] },
  // Conferência da festa (31/12): ciclo da 190 sobre a 187; o serviço roda na 190 e, na 187 (sem ela), mostra a conta e responde 503 ao fechar.
  "lib/porta/migration-190.postgres.test.ts": { descartavel: "187" },
  "lib/porta/conferencia.postgres.test.ts": { descartavel: "190", tambem: ["187"] },
  // Visita e degustação (30/12): ciclo da 189 sobre a 187; o serviço roda na 189 e, na 187 (sem ela), prova o 503 e a perda como antes.
  "lib/visitas/migration-189.postgres.test.ts": { descartavel: "187" },
  "lib/visitas/visitas.postgres.test.ts": { descartavel: "189", tambem: ["187"] },
  // 16/12/2026 (LOCAL): contrato com assinaturas (164): ciclo da migration sobre a 162; o aceite real grava o arquivo único na 164 e
  // segue como antes na 162 (código novo sobre schema anterior).
  "lib/contratos/migration-164.postgres.test.ts": { descartavel: "162" },
  // 166 (baixa automática do Pix das parcelas, LOCAL 16/12/2026): ciclo da migration a partir da 165 (a antecessora); comportamento na 166.
  "lib/pagamentos/pix/parcela/migration-166.postgres.test.ts": { descartavel: "165" },
  "lib/pagamentos/pix/parcela/baixa-pix.postgres.test.ts": { descartavel: "166" },
  // Lembretes, fatia 1a (29/12/2026, LOCAL): lista de 30 dias, só leitura, sobre o Pix do Asaas da 166; roda também no modelo mais novo.
  "lib/lembretes/lista.postgres.test.ts": { descartavel: "185", tambem: ["166", "188"] },
  // Fatia 1b (30/12): ciclo da 188 sobre a 187; pausar, voltar e liberar rodam na 188 e, na 187 (sem ela), provam a lista de antes e o 503.
  "lib/lembretes/migration-188.postgres.test.ts": { descartavel: "187" },
  "lib/lembretes/pausas.postgres.test.ts": { descartavel: "188", tambem: ["187"] },
  // 176 (prazo de quitação do Pix parcelado, LOCAL 22/12/2026): ciclo da migration sobre a 177 (a antecessora); o comportamento roda na 176 e,
  // na 177 (sem ela), prova que tudo segue com o limite no dia da festa.
  "lib/pagamentos/pix/migration-176.postgres.test.ts": { descartavel: "177" },
  "lib/pagamentos/pix/prazo-quitacao.postgres.test.ts": { descartavel: "176", tambem: ["177"] },
  "lib/contratos/services/contrato-com-assinaturas.postgres.test.ts": { descartavel: "164", tambem: ["162"] },
  // 12/12/2026 (LOCAL): cliente recorrente (subfatia 3a), só leitura: assinado, cancelado, mescla, outra empresa, importada.
  "lib/clientes/festas-contratadas.postgres.test.ts": { descartavel: "158" },
  // 05/12/2026 (LOCAL): 151 fechamento negociado (dados): CHECKs, FKs, imutabilidade, isolamento e ciclo down/up.
  "lib/fechamentos/migration-151.postgres.test.ts": { descartavel: "151" },
  // 05/12/2026 (LOCAL): Etapa 2 do fechamento negociado: serviço do painel (preparar, publicar, revisar, link, cancelar).
  "lib/fechamentos/propostas/servico-admin.postgres.test.ts": { descartavel: "151", tambem: ["176", "186"], modelosExtras: ["151"] },
  "lib/fechamentos/propostas/servico-publico.postgres.test.ts": { descartavel: "153", tambem: ["186"], modelosExtras: ["151"] },
  // 05/12/2026 (LOCAL): Etapa 5: revisão da proposta concluída (travas, situação do pedido, corridas).
  "lib/fechamentos/propostas/servico-pos-conclusao.postgres.test.ts": { descartavel: "151", tambem: ["186"], modelosExtras: ["151"] },
  // 29/12/2026: orçamento com 2 ou 3 opções (186, exige só a 151): ciclo sobre a 185 e sobre a 151; o serviço roda com ela e, na 185
  // (código publicado antes da migration), prova que a proposta de um pacote segue igual. As três suítes acima rodam também com a 186.
  "lib/fechamentos/propostas/migration-186.postgres.test.ts": { descartavel: "185", tambem: ["151"] },
  "lib/fechamentos/propostas/opcoes.postgres.test.ts": { descartavel: "186", tambem: ["185"], modelosExtras: ["186"] },
  // 20/11/2026 (LOCAL): guarda fase 3, simulação do lote (só leitura, só contagens).
  "lib/guarda/simulacao.postgres.test.ts": { descartavel: "127" },
  // 15/11/2026 (LOCAL): assinatura do cliente em papel (124): registro pela Gestão, travas do banco no COMMIT e down.
  "lib/contratos/assinatura-papel-cliente.postgres.test.ts": { descartavel: "124", tambem: ["123", "131", "163", "165"] },
  // 15/11/2026 (LOCAL): ciclo da 124 — precheck/postcheck, up repetido, down com COMMIT, up/down/up com o mesmo catálogo.
  "lib/contratos/migration-124.postgres.test.ts": { descartavel: "124" },
  // 16/11/2026 (logo do buffet no convite, etapa 3): sessões/ordem da logo, intercalação real com travas, rotas reais,
  // fila com o transporte real, logoOrdem na exportação e 3b com IA dublê, sobre o modelo 124 (estado de staging).
  "lib/convites/logo-3.postgres.test.ts": { descartavel: "124" },
  // Entrega B: fechamento admin/público com contratante PJ e MODELO_INCOMPATIVEL_PJ na revisão; no 109, CNPJ → PJ_INDISPONIVEL.
  "lib/fechamentos/fechamento-pj.postgres.test.ts": { descartavel: "112", tambem: ["109", "b14-P12"] },
  "lib/assinatura/renovacao-schema.postgres.test.ts": { descartavel: "108" },
  "lib/assinatura/renovacao-109-concorrencia.postgres.test.ts": { descartavel: "109" },
  // 30/10/2026 (B-9, aplicador da 109 em staging): modelo 106 (075 íntegra, sem a 109, como o staging de hoje), com uma
  // renovação real; sessão do cron, retrato divergente, papel dono não superusuário, capacidade no catálogo real, deriva,
  // down, falha real de lock e retomada.
  "lib/assinatura/aplicador-109.postgres.test.ts": { descartavel: "106" },
  // 01/11/2026 (Entrega B, aplicador da 112 em staging): modelo 109 (sem a 112), com clientes PF reais e uma mesclagem;
  // parcial, papel dono não superusuário, preservação na transação, postcheck no catálogo real, deriva, down, falha real de
  // lock e retomada.
  "lib/clientes/aplicador-112.postgres.test.ts": { descartavel: "109" },
  // B-14 (27/10/2026): fotografia, idempotência por fotografia nos estados estáveis, proposta/aplicação de caso e validade
  // pela data do pagamento; modelo 097 (inclui os créditos 095).
  // Revisão do HB-3 r4 (P2): estados estáveis da §3.3.1 também em cada prefixo e no PH do staging (combinações aplicáveis;
  // cada teste pula com o motivo onde o prefixo não tem o que exercita).
  "lib/assinatura/recuperacao-pagamentos.postgres.test.ts": { descartavel: "097",
    tambem: ["b14-P0a", "b14-P1", "b14-P2", "b14-P3", "b14-P4", "b14-P5", "b14-P6", "b14-P7", "b14-P8", "b14-P9", "b14-P10", "b14-P11", "b14-PH-staging"] },
  // B-14 incremento 4 (27/10/2026): modos JANELA/RESTORE (inventário, aplicar/conferir caso, liberação, drenagem) e a fila do
  // painel com a situação da cobrança retida (P3-R2-1); modelo 097.
  // 28/10/2026 (D-HML-1 = B): também nos modelos de PH (P11 + neutras, sem a 098), admitido só em sandbox: 103 (P11 +
  // 102/103), 105 (P11 + 102–105: o mais próximo do staging, que tem 102, 103 e 105 aplicadas; a 104 lá ainda não foi
  // confirmada) e 106 (todas as neutras). Revisão do PH (P3): o 103 NÃO é "o staging de hoje" (falta a 105).
  "lib/assinatura/recuperacao-modos.postgres.test.ts": { descartavel: "097", tambem: ["103", "105", "106", "b14-PH-staging"] },
  // B-14 HB-3 (28/10/2026, §3.8): matriz ramo × código × schema com o PACOTE ENTREGUE (árvore mínima fora do checkout), em
  // cada prefixo P0a…P11 e no PH exato do staging.
  "lib/assinatura/recuperacao-prefixos.postgres.test.ts": { descartavel: "b14-P11",
    tambem: ["b14-P0a", "b14-P1", "b14-P2", "b14-P3", "b14-P4", "b14-P5", "b14-P6", "b14-P7", "b14-P8", "b14-P9", "b14-P10", "b14-PH-staging"] },
  // B-23c §6 (03/11/2026): B-14 com a trava dos avisos desligada não muda assinatura_avisos (087 presente e ausente; ANTIGO
  // nos P0a, CANDIDATA nos P11), pelo pacote entregue, com controle positivo da trava ligada sem a guarda.
  "lib/assinatura/recuperacao-avisos-b23c.postgres.test.ts": { descartavel: "b14-P0a", tambem: ["b14-P0a-sem087", "b14-P11", "b14-P11-sem087"] },
  // B-19 (plano de promoção, rodada 18): candidata DORMENTE no schema final da promoção, com (P11) e sem (P10) a 091, sem
  // 098 e 102–109. As suítes de domínio com "b14-P10"/"b14-P11" cobrem os fluxos normais nesses mesmos modelos. Fora de
  // propósito: lista-contratos (instala 055/061/062 sozinha; nos P já aplicadas) e remarcacao-salao-094 (P2-2 exige
  // capacidade 2 em POR_HORARIO, que a 100 proíbe; a regra da 100 nos P é provada pela própria suíte B-19).
  // B-19 AMPLIADO (§9.2.7, rodada 25; ensaio LOCAL 09/11/2026): + b14-P12 (105 presente; sem 102–104, 106–109, 112, 114,
  // 116, 117 e 118), b14-P12-sem091 e b14-P12-118. As suítes de domínio, a da B-25 (L2), as de PJ (sem a 112), a guarda da
  // 114 em TypeScript e a regra da 100 rodam também nos P12.
  // Rodada 2 (parecer r1): + b14-P12-118-sem091; P12-118/-118-sem091 na trajetória (c) da D-ESC-8 (100 → 118 → 091). Os
  // consumidores da 116 (executor do cron, sincronização) e da 117 (recepção, status, tela, limpeza, worker) são cenários
  // PRÓPRIOS desta suíte, adaptados de franquias-116 e multiempresa sem instalar 116/117: essas duas suítes NÃO entram nos
  // P (instalam as migrations e partem do modelo 112).
  "lib/promocao/candidata-dormente-b19.postgres.test.ts": { descartavel: "b14-P11", tambem: ["b14-P10", "b14-P12", "b14-P12-sem091", "b14-P12-118", "b14-P12-118-sem091"] },
  // 23/10/2026 (grupo C): manifestações de arrependimento pela ferramenta (097), aplicada pela suíte sobre o modelo 089.
  "lib/assinatura/arrependimento-097.postgres.test.ts": { descartavel: "089" },
  // Revisão f6b6fbb (P2-N5): controle físico da 097 SEM a 089 (modelo 086: 068 e 074a, sem assinatura_encerramentos).
  "lib/assinatura/arrependimento-097-sem-089.postgres.test.ts": { descartavel: "086" },
  // 22/10/2026: o inventário passou a citar as tabelas da 093 (agenda por unidade): modelo 093 (inclui a 092).
  // 22/10/2026 (gate da agenda): modelo 094 — fechamentos.salao_id e fechamento_revisoes.salao_id no retrato.
  // 23/10/2026: com os créditos de IA (095), o inventário inteiro vai até a 095 (inclui 092–094); a compatibilidade sem a
  // 095 é provada em lib/creditos/creditos-095.postgres.test.ts sobre o modelo 094. Com a 098 (salões, 23/10/2026),
  // o inventário inteiro vai até a 098 (retrato com combinado e membros).
  // 28/10/2026 (retomada 098): também no modelo 108 (cadeia até a 106 + 107 + 108, sem a 098 histórica), com o retrato
  // colunas-esperadas-108.json e o pacote dos salões combinados (membros uuid[] em array JSON).
  "lib/exportacao/exportacao.postgres.test.ts": { descartavel: "098", tambem: ["103", "108", "109", "114", "110", "111", "115", "143", "151", "153", "146", "146-recorte", "154", "155", "155-recorte", "156", "160", "161", "162", "164", "167", "168", "169", "170", "172", "171", "177", "176", "178", "180", "175", "185", "186", "187", "188", "189", "190"] },
  // Revisão independente de 21/10 incorporada (P2-4) + provas da rodada 2: 3 empresas, guarda adversarial, fotografia RR,
  // FK no catálogo, inventário em execução, limite de uso e auditoria das recusas.
  "lib/exportacao/exportacao-adversarial.postgres.test.ts": { descartavel: "098" },
  // 22/10/2026: preço por quantidades cheias (092, PONTO), aplicada pela suíte sobre o modelo 089.
  "lib/comercial/precos-por-quantidade-092.postgres.test.ts": { descartavel: "089" },
  // 22/10/2026: agenda por unidade (093, etapa 2a), aplicada pela suíte sobre o modelo 092.
  "lib/agenda/configuracao-unidade-093.postgres.test.ts": { descartavel: "092" },
  // 22/10/2026: capacidade, limite do dia e intervalo na regra de conflito (094, etapa 2b), aplicada pela suíte sobre o modelo 093.
  "lib/agenda/capacidade-094.postgres.test.ts": { descartavel: "093" },
  // 25/10/2026: agenda com um salão (100) — uma festa por vez no horário POR_HORARIO, qualquer que seja a capacidade
  // gravada; aplicada pela suíte sobre o modelo 097 (staging de hoje) e recusada no modelo 098 (corpo diferente do da 094).
  "lib/agenda/agenda-um-salao-100.postgres.test.ts": { descartavel: "097", tambem: ["098"] },
  // B-13 (revisão do Astra, 31/10/2026, P3-2): remarcação pelos serviços sob a regra da 100 — origem + hold contam uma festa no
  // limite diário; hold adquirido e liberado pelos serviços, com COMMIT e outra conexão. Modelos com o corpo da 100: b14-P11 e b14-P10 (a 108 dos modelos 108/109 troca a regra).
  "lib/agenda/remarcacao-100.postgres.test.ts": { descartavel: "b14-P11", tambem: ["b14-P10", "b14-P12"] },
  // Parecer do Astra (25/10/2026) pelos serviços reais: trava da agenda por salão, volta para um salão com/sem festas
  // sobrepostas, salão obrigatório no pacote só na agenda por salão e duplicação copiando os salões (modelo 097).
  "lib/agenda/agenda-um-salao-servicos.postgres.test.ts": { descartavel: "097", tambem: ["b14-P10", "b14-P11", "b14-P12", "b14-P12-sem091"] },
  // 26/10/2026: concorrência otimista do agregado da agenda (versaoAgenda): projeção única, 409 AGENDA_MUDOU, advisory no
  // cancelamento, regras (b) e corte, rota real e guarda de tenant. Modelos 097 (sem 100), 097 + 100 (variante) e 098.
  "lib/agenda/agenda-versao.postgres.test.ts": { descartavel: "097", tambem: ["108", "114", "143"] },
  "lib/agenda/agenda-versao-100.postgres.test.ts": { descartavel: "097" },
  // H-1 (29/11/2026): ajuste do início por horário (tolerância/passo) pelo serviço real, sem migration nova: gravação,
  // leitura, valor legado mantido, recusa sem gravar, disponibilidade com 0/60/90/120 e isolamento por empresa.
  "lib/agenda/ajuste-inicio.postgres.test.ts": { descartavel: "114", tambem: ["136", "143"] },
  "lib/agenda/ajuste-inicio-h2.postgres.test.ts": { descartavel: "136" },
  // 10/12/2026: o código HORARIO_n do horário novo evita os códigos de horários removidos (inativos) e os já escolhidos no mesmo salvamento.
  "lib/agenda/codigo-horario-novo.postgres.test.ts": { descartavel: "143" },
  "lib/comercial/pacote-horario-removido.postgres.test.ts": { descartavel: "143" },
  "lib/agenda/categoria-dias-novos.postgres.test.ts": { descartavel: "143" },
  // 23/10/2026: salão combinado (098, fase 1 dos salões) aplicado pela suíte sobre o modelo 097 (inventário inteiro antes dela): SQL direto, guardas,
  // concorrência real nas duas ordens, paridade SQL × Core, faixa de 21h–24h de São Paulo, rollback e manifesto.
  "lib/agenda/saloes-combinados-098.postgres.test.ts": { descartavel: "097-sem-087", semGuardaSalao: { modelos: ["097-sem-087"], motivo: RETRATO_COM_GATILHOS } },
  // Decisão de Felipe (29/10/2026, P2-1b): o código só suporta a 108; a 098 histórica é recusada. As suítes de serviço
  // com combinado saíram do modelo 098 para o 108.
  // Caminhos de serviço com combinado (formalização, pagamento, hold, remarcação, edição, proposta, troca, importação).
  "lib/agenda/saloes-caminhos-098.postgres.test.ts": { descartavel: "108", tambem: ["114", "163", "165"] },
  // 23/10/2026: aplicador REAL da 098 para staging (retrato, papéis, parcial, deriva, falhas desfeita/indeterminada, retomada, uso legítimo).
  // Plano E4 (E4-6, 29/10/2026): no modelo 108, COM_108 nos três modos (completa e parcial), sem retrato nem escrita.
  "lib/agenda/aplicador-098.postgres.test.ts": { descartavel: "097-sem-087", tambem: ["108"], semGuardaSalao: { modelos: ["097-sem-087"], motivo: RETRATO_COM_GATILHOS } },
  // 25/10/2026: apresentação do salão (102). Comportamento no modelo 102 (sem a 098, com 099/100/102); aplicação, reaplicação
  // e rollback neutro/com conteúdo no 097; recusa no 098.
  "lib/agenda/saloes-apresentacao-102.postgres.test.ts": { descartavel: "102", tambem: ["097", "098"] },
  // 25/10/2026: serviços da apresentação (102) e serviços comuns (103): agenda real, cópia do site, pacotes e corridas.
  "lib/agenda/salao-apresentacao-servico.postgres.test.ts": { descartavel: "103" },
  "lib/agenda/salao-apresentacao-rotas.postgres.test.ts": { descartavel: "103" },
  // 25/10/2026: aplicador REAL da 098 sobre a 102 recusa nos três modos sem enviar DDL/DML (registro das instruções).
  "lib/agenda/aplicador-098-com-102.postgres.test.ts": { descartavel: "102" },
  // 25/10/2026: migration 103 (categoria Serviços): aplicação/reexecução/divergência/rollback no 102; estado final no 103.
  "lib/comercial/servicos-103.postgres.test.ts": { descartavel: "103", tambem: ["102"] },
  // 16/11/2026: D1 Descontos e formas de pagamento: com a 077 (122) e sem ela (075).
  // 177 (22/12): a tela salva com e sem a coluna da opção de somar o Pix ao desconto do dia; a migration parte do modelo 171.
  "lib/comercial/regras-pagamento-admin.postgres.test.ts": { descartavel: "122", tambem: ["075", "177"] },
  "lib/comercial/migration-177.postgres.test.ts": { descartavel: "171" },
  // 154 (07/12/2026, LOCAL): promoções de pacote — gatilho por base e dias (concorrente), cotação somada com teto, admin entre empresas, fechamento público.
  "lib/comercial/promocoes-pacote-154.postgres.test.ts": { descartavel: "154" },
  // 154 (08/12/2026, r5): o desconto na revisão também no modelo 154, onde a revisão operacional grava fechamento_revisoes.desconto_titulo.
  "lib/fechamentos/desconto-revisao.postgres.test.ts": { descartavel: "122", tambem: ["154"] },
  // 01/12/2026: F2 prévia do fechamento administrativo prova o tenant sem trava (NOWAIT de outra conexão passa).
  "lib/fechamentos/previa-sem-trava.postgres.test.ts": { descartavel: "145" },
  // 18/12/2026: leituras do painel sem trava: sete rotas reais, três conexões, banco exclusivo do modelo 165.
  "lib/autenticacao/leitura-do-tenant.postgres.test.ts": { descartavel: "165" },
  // 22/12/2026: saída por falta de uso: a leitura marcada não renova a sessão, que vence pelo relógio do banco.
  "lib/autenticacao/sessao-sem-uso.postgres.test.ts": { descartavel: "165" },
  // 02/12/2026: F1a retomar/cancelar a contratação sem versão utilizável (banco exclusivo do modelo 145, duas conexões).
  "lib/contratos/services/contrato-retomada.postgres.test.ts": { descartavel: "145" },
  // F3b (05/12/2026): assinar e liberar num só pedido (falha no meio, repetições, chave, capacidade, senha, revisão operacional).
  "lib/contratos/services/assinar-e-liberar.postgres.test.ts": { descartavel: "145" },
  // F4a (07/12/2026): forma da 146 (anterior_id, sucessão adiada, nascimento, prazo, garantia × reserva, FKs depois de X, 019 × destino, multiplicidade da 094/133).
  "lib/contratos/reservas/migration-146.postgres.test.ts": { descartavel: "146", modelosExtras: ["151"] },
  "lib/contratos/reservas/soltar-reservas.postgres.test.ts": { descartavel: "146" },
  "lib/contratos/reservas/servicos-f4a.postgres.test.ts": { descartavel: "146", tambem: ["151"], modelosExtras: ["146", "151"] },
  // 03/12/2026: F3a-1 chave da intenção na criação do fechamento (banco exclusivo do modelo 145, duas conexões).
  "lib/fechamentos/services/fechamento-intencao.postgres.test.ts": { descartavel: "145" },
  // 18/11/2026: D3/D4 desconto por dia da semana (regras_desconto_pacote existe desde a 006; 122 = estado de staging).
  "lib/comercial/descontos-dia-admin.postgres.test.ts": { descartavel: "122" },
  // 28/12/2026: desconto de uma data na Agenda (mesma tabela da 006); no 154 para provar que a promoção não soma.
  "lib/comercial/descontos-data-admin.postgres.test.ts": { descartavel: "154" },
  // Canal MCP (105): persistência OAuth, atomicidade (código, pedido, refresh), revogação entre conexões, trava FOR SHARE.
  "lib/integracoes/oauth/oauth.postgres.test.ts": { descartavel: "105", tambem: ["104"] },
  // Aplicador da 105 em staging (27/10/2026): staging de hoje (103, sem 104/105/106) e com a 104 da S-E.
  "lib/integracoes/oauth/aplicador-105.postgres.test.ts": { descartavel: "103", tambem: ["104"] },
  // Aplicador da 105 de PRODUÇÃO (29/10/2026, plano MCP produção P1): produção depois da promoção geral (b14-P11: até a
  // 100, sem 098 e sem 102–105) e o 103; papel real com SET ROLE, deparse das definições e mutantes reais.
  "lib/integracoes/oauth/aplicador-105-production.postgres.test.ts": { descartavel: "b14-P11", tambem: ["103"] },
  // 26/10/2026 (parecer do Astra, P3-1 da composição; R4-6): 102 antes da 100 (modelo 097) e 100 antes da 102 (modelo 102),
  // com 100_postcheck/100_integridade/094_integridade_apos_100 e a integridade da 102.
  "lib/agenda/saloes-102-ordem-100.postgres.test.ts": { descartavel: "097", tambem: ["102"] },
  // 27/10/2026: aplicador REAL da 102/103 para staging no modelo 097 + 100 (aplica, confere, privilégios, SERVICOS divergente,
  // marcador) e no 098 (recusa COM_098_102 sem escrever).
  "lib/agenda/aplicador-102-103.postgres.test.ts": { descartavel: "097", tambem: ["098"] },
  // 27/10/2026: aplicador REAL da 104/106 para staging no modelo 103 (as duas ausentes: recusas, papel mínimo, atividade,
  // deriva, falha da 106 após a 104 e retomada) e no 105 (já com a 104: só a 106).
  "lib/agenda/aplicador-104-106.postgres.test.ts": { descartavel: "103", tambem: ["105"] },
  // 29/10/2026 (E4-C): aplicador REAL da 107/108 para staging no modelo 106 (as duas ausentes), 107 (só a 108) e 108 (já
  // aplicadas). Os retratos esperados ainda não foram medidos: a suíte MEDE no cluster e injeta (KIDMAIS_RETRATOS_108_TESTE,
  // recusado pelo aplicador de staging). Canônico, deriva exata do staging, falha real da 108 e retomada, parcial, 098
  // histórica, retrato divergente com diff por seção e papel mínimo.
  "lib/agenda/aplicador-107-108.postgres.test.ts": { descartavel: "106", tambem: ["107", "108"], semGuardaSalao: { modelos: ["106", "107", "108"], motivo: RETRATO_COM_GATILHOS } },
  // 27/10/2026 (S-C, convidados primeiro): capacidade do salão na disponibilidade (OK/OCUPADO/CAPACIDADE), revalidação
  // com SEM_SALAO_PARA_CONVIDADOS sem gravar e escolha do salão que comporta; 097, como no staging (103) e com a 098.
  // 27/10/2026 (S-E): migration 104 (hash da revisão com o salão), aplicada pela suíte sobre o modelo 103.
  "lib/agenda/hash-revisao-104.postgres.test.ts": { descartavel: "103" },
  // 27/10/2026 (S-E parte 2): salão fixado na emissão e exigido na assinatura (contratos nativos); sem e com a 104.
  "lib/agenda/salao-contrato-se.postgres.test.ts": { descartavel: "103", tambem: ["104"] },
  // 27/10/2026 (S-D, salão de preferência): 106 (aplicação, rollback condicionado, mutante STABLE), gatilhos e N2 nas duas
  // ordens, leitura pública e fotos, POST real com 409 e concorrência na trava da data, emissão com a preferência.
  "lib/agenda/saloes-publicos-sd.postgres.test.ts": { descartavel: "104" },
  // Plano importados com adicionais (rev. 2): A (pacote integral), B (revisão normalizada de legado) e misto; hash v1 e v2 no 106.
  "lib/contratos/integracao-importados/importados-adicionais.postgres.test.ts": { descartavel: "106", tambem: ["108", "114", "143", "163", "165"] },
  // Retomada 098 (28/10/2026, rev. 2.1): 107 aplicada pela suíte sobre o 106 (base canônica e deriva do staging simulada)
  // e 108 aplicada pela suíte sobre o 107 (instalação, down/up, guardas, interseção, D5, concorrência, filtro público).
  "lib/agenda/reparo-agenda-107.postgres.test.ts": { descartavel: "106" },
  "lib/agenda/saloes-combinados-108.postgres.test.ts": { descartavel: "107" },
  // Liberar agenda com mais de um salão (rev. 7, P3-1): manifesto D das funções SQL que mencionam salao_id.
  "lib/agenda/manifesto-salao-d.postgres.test.ts": { descartavel: "114" },
  // Bateria D': cada helper protegido recusa sem a trava da configuração (TRAVA_CONFIGURACAO_AUSENTE).
  "lib/agenda/trava-configuracao-ausente.postgres.test.ts": { descartavel: "114", tambem: ["b14-P12"] },
  // Bateria C': a ida só muda o tipo, cria salões novos e vínculos; qualquer outra mudança junto recusa sem gravar.
  "lib/agenda/ida-saloes-save.postgres.test.ts": { descartavel: "114", tambem: ["143"] },
  // Bateria C: festa de antes da ida = curinga (S1, S2, combinado); atribuída, só o disjunto livra; SQL × Core.
  "lib/agenda/transicao-ida-saloes.postgres.test.ts": { descartavel: "114" },
  // Bateria D (114): gatilho de fechamentos exige a trava da configuração (KD114); down/up com os corpos do pre/postcheck.
  "lib/agenda/migration-114.postgres.test.ts": { descartavel: "114" },
  // Aplicador real da 114 em staging: parte do modelo 114 e roda o down para voltar aos corpos da cadeia 108/109.
  "lib/agenda/aplicador-114.postgres.test.ts": { descartavel: "114" },
  // Bateria D (concorrência): save exclusivo × entrada compartilhada nas duas ordens, espera observada, sem deadlock.
  "lib/agenda/concorrencia-ida-saloes.postgres.test.ts": { descartavel: "114" },
  // Testes C'' (D-LIB-4) na transição: assinatura/revisão de documento sem salão depois da ida, V3 indisponível, importação.
  "lib/agenda/documental-ida-saloes.postgres.test.ts": { descartavel: "114" },
  // Bateria D'' por entrada: configuração da agenda antes da primeira trava de agenda/linha, SQL gravado na conexão.
  "lib/agenda/ordem-configuracao-entradas.postgres.test.ts": { descartavel: "114" },
  // Rodada 2: D'' pelas entradas reais declaradas só por leitura (rotas, publicação, criação, cancelamento, pagamento).
  "lib/agenda/ordem-configuracao-rotas.postgres.test.ts": { descartavel: "114" },
  // Rodada 2 (rev. 7 P2-2): cada entrada 1–16 invocada pelo teste, escritas comparadas com a expectativa do cenário.
  "lib/agenda/correlacao-entradas.postgres.test.ts": { descartavel: "114" },
  "lib/agenda/saloes-108-publico.postgres.test.ts": { descartavel: "107" },
  // 108 × S-E: revisão V3 trocando simples ↔ combinado (hash v2 com o salão) e a pendência V3 do salão da base.
  "lib/agenda/salao-combinado-revisao-108.postgres.test.ts": { descartavel: "108", tambem: ["114"] },
  // 108 (D-R3): conteúdo próprio do combinado — corrida conteúdo × declaração nas duas ordens, membro × combinado e E2a fora da lista pública.
  "lib/agenda/saloes-108-conteudo-corrida.postgres.test.ts": { descartavel: "108", tambem: ["114"] },
  // E2b (31/10/2026, rev. 2.1): 108 aplicada pela suíte sobre o 107 (helper AUSENTE → NOVA), papéis, universo, preferência e corrida.
  "lib/agenda/saloes-combinados-publicos-e2b.postgres.test.ts": { descartavel: "107" },
  // S-E restante: importação V3 (salão escolhido) e "Desistir da troca". Modelos SEPARADOS: 106 = 094+100 (staging) e 098 = 094+098.
  "lib/contratos/integracao-importados/importacao-v3-desistir.postgres.test.ts": { descartavel: "106", tambem: ["108", "114", "143"] },
  "lib/agenda/convidados-primeiro-sc.postgres.test.ts": { descartavel: "097", tambem: ["103", "108", "114"] },
  // Gate antes de staging (conferência do delta 7): rollback real e adversarial da 094, durações com SQL real, hold da
  // remarcação sob a 094 e concorrência entre conexões, no inventário inteiro até a 094.
  "lib/agenda/duracao-hold-094.postgres.test.ts": { descartavel: "094" },
  // Conferência do gate (Astra): remarcação pelos serviços reais com POR_SALAO e COMMIT, deduplicação origem × hold
  // (capacidade e limite diário) e concorrência determinística (segunda conexão esperando o lock da data).
  "lib/agenda/remarcacao-salao-094.postgres.test.ts": { descartavel: "094" },
  // Correções do navegador (22–23/10): revisão de festa importada/nativa no horário fixo que o modo livre deixou de
  // oferecer, com a regra da 094 (salão com/sem vaga, limite do dia, bloqueio), COMMIT real e outra conexão.
  "lib/agenda/historico-livre-094.postgres.test.ts": { descartavel: "094", tambem: ["b14-P10", "b14-P11", "b14-P12", "b14-P12-sem091"] },
  // 22/10/2026 (base 094 desde 23/10): créditos de IA (095) aplicados pela suíte sobre o modelo 094: pre/postcheck, rollback,
  // ledger, concorrência real (duas conexões, travas observadas), compra/webhook/reconciliação com Asaas dublê, devolução,
  // corte e exportação sem/com 095.
  "lib/creditos/creditos-095.postgres.test.ts": { descartavel: "094" },
  // Aplicadores reais da 095 (staging e produção) no modelo 094 (095 ausente): conferência, privilégios, parcial, falha e anti-repetição.
  "lib/creditos/aplicador-095.postgres.test.ts": { descartavel: "094" },
  // 03/11/2026 (franquias por plano, F1): migration 116 aplicada pela suíte sobre o modelo 112; código compatível sem a 116,
  // categorias, reconstrução do devido, adoção, conflito, corrida de três sessões, pendência pela sincronização e avisos 80/100.
  "lib/creditos/franquias-116.postgres.test.ts": { descartavel: "112" },
  // 04/11/2026 (franquias por plano, aplicador da 116 em staging): modelo 112 (sem a 116), com dados reais nas 4 tabelas
  // travadas (carteira, lote, notificação, contratação); papel mínimo, preservação, postcheck real, deriva, down, falha de
  // trava real e retomada.
  "lib/creditos/aplicador-116.postgres.test.ts": { descartavel: "112" },
  // 04/11/2026 (E-ME1, atendimento multiempresa): migration 117 aplicada pela suíte sobre o modelo 112 (060–083 e 074a
  // presentes); a primeira parte roda SEM a 117 (modo efetivo PILOTO com a chave ligada).
  "lib/whatsapp/atendimento/multiempresa.postgres.test.ts": { descartavel: "112" },
  // E-ME1 r2 (revisão Astra 04/11): corridas, portões/revogações/isolamento e rollback §6, cada uma aplica a 117 sobre o 112.
  "lib/whatsapp/atendimento/multiempresa-corridas.postgres.test.ts": { descartavel: "112" },
  "lib/whatsapp/atendimento/multiempresa-portoes.postgres.test.ts": { descartavel: "112" },
  // 30/11/2026 (LOCAL): Wall-e A1 r3 — áudio de empresa não piloto sem direito no MULTI vai para a equipe (a suíte aplica 117, 135 e 144).
  "lib/whatsapp/atendimento/audio-multiempresa.postgres.test.ts": { descartavel: "112" },
  "lib/whatsapp/atendimento/multiempresa-rollback.postgres.test.ts": { descartavel: "112" },
  "lib/whatsapp/atendimento/multiempresa-fontes.postgres.test.ts": { descartavel: "112" },
  // 30/11/2026 (P3 do Astra, Wall-e no Profissional): teto mensal pelo worker no MULTI, uma empresa por plano (Essencial,
  // Profissional, Premium) com contrato CONFIRMADA; aplica a 135 e a 117 sobre o 112.
  "lib/whatsapp/atendimento/teto-por-plano.postgres.test.ts": { descartavel: "112" },
  // 04/11/2026 (E-ME2, aplicador da 117 em staging): modelo 112 (sem a 117), com empresa e mensagens reais nas 2 tabelas
  // travadas; papel mínimo, preservação, postcheck real, deriva, down, falha de trava real e retomada.
  "lib/whatsapp/atendimento/aplicador-117.postgres.test.ts": { descartavel: "112" },
  // 08/11/2026 (L2, aplicador da 118 em staging): modelo 117 (staging de hoje: 112, 114, 116 e 117, sem a 118), com empresa e
  // documentos reais nas 2 tabelas travadas; papel mínimo, preservação, postcheck real, deriva, down vazio, falha de trava real
  // e retomada; cota (reserva, consumo, liberação), exportação antes e depois e down recusado com histórico.
  "lib/importacao-contrato/aplicador-118.postgres.test.ts": { descartavel: "117" },
  // 10/12/2026 (A1 do plano A, migration 157): eliminação controlada da importação por IA. Modelo 155 (com a 118) e 117
  // (sem a 118; no fim aplica a 118 depois da 157); a suíte aplica a 157, prova down vazio, guardas e a função única.
  // A3 (migration 158): no fim, a mesma suíte aplica a 158 (leitura revisada da importação concluída), prova down e a 064.
  "lib/importacao-contrato/eliminacao.postgres.test.ts": { descartavel: "155", tambem: ["117"] },
  // A2 (rotina de retenção, script a pedido e original eliminado): aplica a 157 no próprio banco; no fim, a 158 (A3).
  "lib/importacao-contrato/retencao.postgres.test.ts": { descartavel: "155", tambem: ["117"] },
  // 22/10/2026: re-salvar pacote mantendo dia/horário com regra aberta (gatilho de vigência da 006 antes do ON CONFLICT);
  // pacote usado e não usado, manter/remover/acrescentar e casos de borda. Schema vigente (089), sem migration.
  "lib/comercial/pacotes-revigencia.postgres.test.ts": { descartavel: "089" },
  "lib/comercial/pacote-excluir.postgres.test.ts": { descartavel: "089" },
  // 22/10/2026: pacote criado em "Novo pacote" (código P_…) na lista/agenda da empresa, na cotação e no fechamento
  // público de /b; ordem de exibição por empresa; revisão mantém o código. Schema vigente (089), sem migration.
  "lib/comercial/pacotes-livres.postgres.test.ts": { descartavel: "089" },
  // 22/10/2026 (fase 1c): fechamento administrativo com pacote P_, regras da Kidmais no preço só para a dona (D2), site de
  // Marketing e limites de convidados na agenda da administração. Schema vigente (089), sem migration.
  // Revisão da integração d6ddbc6 (P2-I1): também no 094 — 089 prova o caminho SEM a 093 (antes abortava a transação), 094 o caminho com salões.
  "lib/comercial/pacotes-1c.postgres.test.ts": { descartavel: "089", tambem: ["094"] },
  // 22/10/2026 (fase 1d): a IA (preparar contratação) resolve o pacote contra os pacotes reais da empresa comprovada
  // (nome ou código P_…); a dona da agenda pública continua só com os sete ids V1. Schema vigente (089), sem migration.
  "lib/inteligencia/acoes/pacotes-1d.postgres.test.ts": { descartavel: "089" },
  // Avisos por e-mail da assinatura (087, local 20/10/2026): a suíte aplica e desfaz a 087 sobre o modelo 086.
  "lib/assinatura/avisos-087.postgres.test.ts": { descartavel: "086" },
  // B-26 r5 (R4-01): a assinatura de estrutura do conferidor mede os gatilhos de fechamentos/fechamento_revisoes como em production,
  // sem a guarda de teste; a própria suíte instala a guarda num negativo e exige FALHA. Usa o banco _rollback como destino de pg_restore.
  "lib/assinatura/conferidor-g-vazio.postgres.test.ts": { descartavel: "b14-P0a", semGuardaSalao: { modelos: ["b14-P0a"], motivo: "assinatura de estrutura do conferidor G-VAZIO (gatilhos de fechamentos) medida como em production, sem a guarda de teste" },
    // D-LAN-4 r2: cada conferência lê os contadores estáveis antes E depois do domínio (2 × ≥1,1 s); a suíte passou de ~12 para ~25 min.
    limiteMs: 40 * 60 * 1000 },
  // Recorte de production (02/11/2026): aplicadores reais da 087 (staging e produção) no modelo 086 (087 ausente), derivados dos da 089.
  "lib/assinatura/aplicador-087.postgres.test.ts": { descartavel: "086" },
};

function estadoDaSuite(raiz, arquivo) {
  const relativo = path.relative(raiz, arquivo).split(path.sep).join("/");
  const estado = ESTADO_POSTGRES[relativo];
  if (!estado) throw new Error(`Suíte PostgreSQL sem estado declarado: ${relativo}. Declare-a em ESTADO_POSTGRES.`);
  return { relativo, ...estado };
}

/**
 * Modelos que precisam existir no cluster para estas execuções, sem repetir: o estado de cada uma, o do banco de rollback
 * e os `modelosExtras`. O executor constrói exatamente esta lista, por parte da rodada. Pura (testada sem banco).
 */
function modelosDaRodada(planos) {
  return [...new Set(planos.flatMap(({ estado }) => [estado.descartavel, estado.rollback, ...(estado.modelosExtras ?? [])].filter(Boolean)))];
}

function arquivosDoCheckEstatico(raiz) {
  return [
    ...listarTestesEstaticos(raiz),
    path.join(raiz, "components", "admin", "WhatsappConfiguracao.popup.test.mjs"),
    path.join(raiz, "scripts", "regressao-v1-estatica.test.cjs"),
    // Rodada PostgreSQL no CI (01/12/2026): partes, leitura do JUnit e lista de falhas conhecidas (sem banco).
    path.join(raiz, "scripts", "regressao-v1-postgres-falhas.test.cjs"),
    // Regressão do Wall-e com os casos dos holdouts já analisados (sem rede nem banco; usa a composition root da IA).
    path.join(raiz, "scripts", "walle-avaliacao", "regressao-holdouts.test.mjs"),
    // Livro único de uso de IA do Wall-e: teto do dia entre processos (arquivo temporário próprio; sem rede nem banco).
    path.join(raiz, "scripts", "walle-avaliacao", "livro-uso-ia.test.mjs"),
    // Fatia 7: pergunta sem fonte → resposta aprovada mascarada → o Wall-e responde (holdout sintético; sem rede nem banco).
    path.join(raiz, "scripts", "walle-avaliacao", "sem-fonte-holdout.test.mjs"),
  ];
}

function exigirOptInDescartavel(env) {
  const valor = env[OPT_IN];
  if (valor !== BANCO || String(valor).includes("://")) {
    throw new Error(
      `Suíte PostgreSQL descartável recusada: defina ${OPT_IN}=${BANCO}. DATABASE_URL não autoriza esta suíte e não abre conexão.`,
    );
  }
  return BANCO;
}

function exigirListaPostgres(arquivos) {
  if (!arquivos.length) {
    throw new Error(
      "Suíte PostgreSQL descartável recusada: nenhum teste descartável encontrado.",
    );
  }
  return arquivos;
}

/** Configuração de conexão herdada (DATABASE_URL e qualquer PG*): nunca chega a uma suíte nem ao runner. */
function variavelDeConexaoHerdada(nome) {
  return nome === "DATABASE_URL" || /^PG/i.test(nome);
}

const VARIAVEIS_054 = ["KIDMAIS_054_PG_HOST", "KIDMAIS_054_PG_PORT", "KIDMAIS_054_PG_DATABASE", "KIDMAIS_054_PG_USER", "KIDMAIS_054_AUTORIZACAO"];

/**
 * Ambiente EXPLÍCITO de cada suíte: remove DATABASE_URL e toda variável PG* (PGPORT, PGOPTIONS, PGSERVICEFILE,
 * PGPASSFILE...), remove o alvo da 054 de quem não o declara e repassa a porta autorizada com a autorização literal —
 * a porta não depende de PGPORT nem de padrão implícito. Pura (testada sem processo).
 */
function ambienteDaSuite(base, estado, porta, banco) {
  const env = { ...base, NEXT_TELEMETRY_DISABLED: "1" };
  for (const nome of Object.keys(env)) if (variavelDeConexaoHerdada(nome) || VARIAVEIS_054.includes(nome)) delete env[nome];
  env[OPT_IN] = BANCO;
  env.KIDMAIS_DESCARTAVEL_PORTA = String(porta);
  env.KIDMAIS_DESCARTAVEL_AUTORIZACAO = `127.0.0.1:${porta}/${BANCO}`;
  // B-14 (28/10/2026): o nome do modelo restaurado (a mesma suíte em vários estados decide o esperado por ele).
  if (typeof estado.descartavel === "string") env.KIDMAIS_POSTGRES_MODELO = estado.descartavel;
  if (estado.alvo054) {
    Object.assign(env, {
      KIDMAIS_054_PG_HOST: "127.0.0.1",
      KIDMAIS_054_PG_PORT: String(porta),
      KIDMAIS_054_PG_DATABASE: banco,
      KIDMAIS_054_PG_USER: "kidmais_descartavel",
      KIDMAIS_054_AUTORIZACAO: `127.0.0.1:${porta}/${banco}`,
    });
  }
  return env;
}

/** Repetição de suítes pertinentes: KIDMAIS_POSTGRES_SOMENTE="lib/a.postgres.test.ts,lib/b.postgres.test.ts" (caminhos exatos). */
function filtrarSuites(planos, env) {
  const texto = env.KIDMAIS_POSTGRES_SOMENTE;
  if (!texto) return planos;
  const pedidas = texto.split(",").map((s) => s.trim()).filter(Boolean);
  const desconhecidas = pedidas.filter((p) => !Object.hasOwn(ESTADO_POSTGRES, p));
  if (desconhecidas.length) throw new Error(`KIDMAIS_POSTGRES_SOMENTE com suíte desconhecida: ${desconhecidas.join(", ")}`);
  return planos.filter((p) => pedidas.includes(p.estado.relativo));
}

/**
 * Rodada em partes (CI, 01/12/2026): KIDMAIS_POSTGRES_PARTE="k/n" roda só a k-ésima de n partes. As execuções são
 * ordenadas pelo modelo (descartável e rollback) e cortadas em n blocos contíguos de tamanho quase igual, para que cada
 * parte construa poucos modelos. As partes são disjuntas e, juntas, cobrem a rodada inteira. Sem a variável: tudo, na
 * ordem original. Aplica-se depois de KIDMAIS_POSTGRES_SOMENTE. Pura (testada sem processo).
 */
function parteDaRodada(planos, env) {
  const texto = env.KIDMAIS_POSTGRES_PARTE;
  if (texto === undefined || texto === "") return planos;
  const m = /^([1-9][0-9]?)\/([1-9][0-9]?)$/.exec(texto);
  if (!m || Number(m[1]) > Number(m[2])) throw new Error(`KIDMAIS_POSTGRES_PARTE inválida: ${texto} (use k/n, com 1 ≤ k ≤ n ≤ 99)`);
  const [k, n] = [Number(m[1]), Number(m[2])];
  const chave = (p) => `${p.estado.descartavel ?? ""}|${p.estado.rollback ?? ""}|${p.estado.relativo}`;
  const ordenados = planos.map((p, i) => ({ p, i })).sort((a, b) => (chave(a.p) < chave(b.p) ? -1 : chave(a.p) > chave(b.p) ? 1 : a.i - b.i));
  const inicio = Math.floor(((k - 1) * ordenados.length) / n);
  const fim = Math.floor((k * ordenados.length) / n);
  return ordenados.slice(inicio, fim).map((x) => x.p);
}

module.exports = {
  variavelDeConexaoHerdada,
  ambienteDaSuite,
  filtrarSuites,
  parteDaRodada,
  modelosDaRodada,
  OPT_IN,
  BANCO,
  PASTAS,
  listarTestesEstaticos,
  listarTestesPostgres,
  arquivosDoCheckEstatico,
  exigirOptInDescartavel,
  exigirListaPostgres,
  ESTADO_POSTGRES,
  estadoDaSuite,
};
