/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Receita canônica do PostgreSQL descartável das suítes `*.postgres.test.ts` (D3).
 *
 * A base NUNCA vem de um banco deixado por uma execução anterior: a receita recria, a partir do schema
 * vazio, um modelo por estado declarado, aplicando as migrations do inventário oficial
 * (scripts/production/check-migrations.mjs) em ordem, com os checks exigidos por esse mesmo inventário.
 * Antes de cada suíte, o runner restaura o banco de trabalho a partir do modelo que ela declara
 * (`CREATE DATABASE ... TEMPLATE`), então nenhuma suíte depende de outra.
 *
 * Estados:
 *   atual — 001→054 + 056 + 057: o estado corrente do produto (055a–d exigem autorização e ficam fora; as
 *           suítes da 055 instalam e removem a 055 em transação/limpeza própria).
 *   053   — 001→053: o estado imediatamente anterior à 054 (a suíte da migration 054 aplica a 054).
 *   061   — inventário inteiro até a 061 (com 055a–d, 058 e 059): etapa da integração sem a agenda por unidade.
 *   062   — inventário inteiro até a 062: etapa final (agenda por empresa e unidade).
 *   063   — inventário inteiro até a 063: painel do desenvolvedor (concessão, interessadas, convites, recuperação).
 *   075   — inventário inteiro até a 075: cobrança com as travas comerciais da 074a e a renovação 075 (suítes da #147).
 *   078   — inventário inteiro até a 078 (planos, regras de pagamento, catálogo por empresa).
 *   079   — inventário inteiro até a 079 (recuperação manual de convites).
 *           Desde a integração do atendimento (11/10/2026), os modelos 061…079 incluem a 060 e a 065, que ficam antes
 *           delas na ordem do inventário (como o 063 já incluía a 060).
 *   079-sem-atendimento — inventário até a 079 SEM a 060 e a 065: a PREMISSA do banco de staging antes das
 *           migrations do atendimento (076–078 com evidência datada; 079 sem evidência datada; estado real só por E2a novo).
 *   079-sem-065 — inventário até a 079 sem a 065 (060 presente): o estado misto possível do staging.
 *   082   — inventário inteiro até a 082: atendimento completo (060, 065, 080, 081, 082) na ordem do inventário.
 *   084   — inventário inteiro até a 084 (Convites, geração sem resultado; PR #176).
 *   086   — inventário inteiro até a 086 (inclui a 084): Marketing (085) e automações de Marketing (086), goal local de 14/10/2026.
 *
 * Segurança (fail-closed, antes de qualquer escrita):
 *   - host 127.0.0.1, usuário kidmais_descartavel, porta autorizada pela mesma regra de
 *     lib/comercial/alvo-descartavel.ts (padrão 55498; outra porta só com a autorização literal);
 *   - o servidor precisa se identificar com cluster_name = 'kidmais_descartavel', na porta e no
 *     endereço esperados, e o cluster não pode conter o banco real `kidmais_manager`;
 *   - só os nomes de banco desta lista são criados ou removidos; DATABASE_URL e PG* nunca participam.
 *
 * Fixture da 046: a única pré-condição que as migrations não semeiam é a identidade administrativa
 * aprovada. A receita cria um usuário SINTÉTICO com o e-mail que a própria 046 declara (nunca impresso),
 * papel REPRESENTANTE_AUTORIZADO e senha_hash de bytes aleatórios no formato exigido (não autentica).
 */
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { pathToFileURL } = require("node:url");

const raiz = path.resolve(__dirname, "..");
const HOST = "127.0.0.1";
const USUARIO = "kidmais_descartavel";
const CLUSTER = "kidmais_descartavel";
// Sem porta padrão: a porta vem sempre de KIDMAIS_DESCARTAVEL_PORTA com a autorização literal (cluster autorizado: 55498).
const BANCO_REAL = "kidmais_manager";

const MODELOS = {
  "122": { banco: "kidmais_v1_modelo_122", ate: "122", sem: ["098"] },
  atual: { banco: "kidmais_v1_modelo_atual", ate: "057", sem: ["055a", "055b", "055c", "055d"] },
  "053": { banco: "kidmais_v1_modelo_053", ate: "053", sem: [] },
  "052": { banco: "kidmais_v1_modelo_052", ate: "052", sem: [] },
  "039": { banco: "kidmais_v1_modelo_039", ate: "039", sem: [] },
  "042-sem-040": { banco: "kidmais_v1_modelo_042_sem_040", ate: "042", sem: ["040"] },
  "045-sem-040": { banco: "kidmais_v1_modelo_045_sem_040", ate: "045", sem: ["040"] },
  // Etapas da publicação da integração/agenda (061 e 062), com todo o inventário anterior: provam os módulos nativos
  // DEPOIS de cada migration (as suítes que declaram `tambem` rodam também nesses estados).
  "061": { banco: "kidmais_v1_modelo_061", ate: "061", sem: [] },
  "062": { banco: "kidmais_v1_modelo_062", ate: "062", sem: [] },
  // Painel do desenvolvedor (063): inventário inteiro até a 063.
  "063": { banco: "kidmais_v1_modelo_063", ate: "063", sem: [] },
  // Migrations atuais (073–075): a cobrança roda também com a trava comercial e os gatilhos da 074a instalados.
  "075": { banco: "kidmais_v1_modelo_075", ate: "075", sem: [] },
  // Schema de staging depois da 078 (074a, 077, 078): fixtures de homologação (F-L) no mesmo schema do alvo.
  "078": { banco: "kidmais_v1_modelo_078", ate: "078", sem: [] },
  // Recuperação manual de convites (079): cadeia completa do schema vigente, incluindo 064–079.
  "079": { banco: "kidmais_v1_modelo_079", ate: "079", sem: [] },
  // Premissa do staging antes do atendimento: 061…079 presentes, 060/065 ausentes (base da suíte ordem-staging-real).
  "079-sem-atendimento": { banco: "kidmais_v1_modelo_079_sem_atendimento", ate: "079", sem: ["060", "065"] },
  // Estado misto (12/10): a 060 aplicada antes de 061…079 e a 065 ausente (base da suíte estado-misto).
  "079-sem-065": { banco: "kidmais_v1_modelo_079_sem_065", ate: "079", sem: ["065"] },
  // Atendimento completo na ordem do inventário (060 antes da 061, 065 antes da 064, 080–082 depois da 079).
  "082": { banco: "kidmais_v1_modelo_082", ate: "082", sem: [] },
  // WhatsApp por empresa (083): inventário inteiro até a 083.
  "083": { banco: "kidmais_v1_modelo_083", ate: "083", sem: [] },
  // Convites — geração sem resultado (084, PR #176): inventário inteiro até a 084 (schema de staging antes do Marketing).
  "084": { banco: "kidmais_v1_modelo_084", ate: "084", sem: [] },
  // Marketing (goal local 14/10/2026): 085 (base) e 086 (automações) com prechecks e postchecks do inventário.
  "086": { banco: "kidmais_v1_modelo_086", ate: "086", sem: [] },
  // Exportação verificável (21/10/2026): inventário inteiro até a 088 (autorização dos Convites com IA) e, desde a integração
  // com a devolução (22/10/2026), até a 089 (assinatura_encerramentos); a 087 não existe
  // neste repositório (trabalho local de cobrança, não integrado).
  "088": { banco: "kidmais_v1_modelo_088", ate: "088", sem: [] },
  "089": { banco: "kidmais_v1_modelo_089", ate: "089", sem: [] },
  // Preço por quantidades cheias (22/10/2026): inventário inteiro até a 092 (sem 087, 090 e 091, que não existem aqui).
  "092": { banco: "kidmais_v1_modelo_092", ate: "092", sem: [] },
  // Agenda por unidade (etapa 2a, 22/10/2026): inventário inteiro até a 093.
  "093": { banco: "kidmais_v1_modelo_093", ate: "093", sem: [] },
  // Capacidade da agenda (etapa 2b, 22/10/2026): inventário inteiro até a 094.
  "094": { banco: "kidmais_v1_modelo_094", ate: "094", sem: [] },
  // Créditos de IA (095, 22/10/2026): inventário inteiro até a 095 (inclui 092–094); exportação verificável no 095.
  "095": { banco: "kidmais_v1_modelo_095", ate: "095", sem: [] },
  // Salões fase 1 (23/10/2026): inventário inteiro ANTES da 098 (inclui 090, 091 e 095–097), base da suíte da 098.
  "097": { banco: "kidmais_v1_modelo_097", ate: "097", sem: [] },
  // Salão combinado (fase 1 dos salões, 23/10/2026): inventário inteiro até a 098.
  // r7 (receita qualificada): a 087 entrou no inventário depois do retrato da 098; o staging recebeu a 098 ANTES da 087.
  "098": { banco: "kidmais_v1_modelo_098", ate: "098", sem: [], depois: ["087"] },
  // r7: o staging ANTES da 098 (o retrato da 098): inventário até a 097 sem a 087. Base das suítes que aplicam a 098.
  "097-sem-087": { banco: "kidmais_v1_modelo_097_sem_087", ate: "097", sem: ["087"] },
  // Apresentação do salão (102, 25/10/2026): inventário SEM a 098 (incompatível com a 100 e recusada pela 102), com 099,
  // 100 e 102 — o estado suportado pela 102 (staging de hoje + 100 + 102).
  "102": { banco: "kidmais_v1_modelo_102", ate: "102", sem: ["098"] },
  // Serviços nos adicionais (103, 25/10/2026): o mesmo estado com a 103.
  "103": { banco: "kidmais_v1_modelo_103", ate: "103", sem: ["098"] },
  // Hash da revisão com o salão (104, fase S-E, 27/10/2026): o mesmo estado da 103 com a 104.
  "104": { banco: "kidmais_v1_modelo_104", ate: "104", sem: ["098"] },
  // Canal MCP por assinatura (105, 27/10/2026, LOCAL; era 104): o estado da 104 (staging) com a 105 (persistência OAuth).
  "105": { banco: "kidmais_v1_modelo_105", ate: "105", sem: ["098"] },
  // Salão de preferência (106, fase S-D, 27/10/2026): o estado do staging (104 e 105, sem a 098) com a 106.
  "106": { banco: "kidmais_v1_modelo_106", ate: "106", sem: ["098"] },
  // Retomada 098 (28/10/2026, plano rev. 2.1): 107 = reparo da deriva da agenda (no-op na cadeia recriada do zero);
  // 108 = salões combinados rebaseados. A 098 histórica fica FORA da cadeia nova (nunca aplicada em staging/produção).
  "107": { banco: "kidmais_v1_modelo_107", ate: "107", sem: ["098"] },
  "108": { banco: "kidmais_v1_modelo_108", ate: "108", sem: ["098"] },
  // B-9 production (29/10/2026, plano rev. 5): renovação substituta (109) sobre o estado da 108.
  "109": { banco: "kidmais_v1_modelo_109", ate: "109", sem: ["098"] },
  // Entrega B (01/11/2026): cliente pessoa jurídica (112) sobre o estado da 109. O par 109 × 112 prova o código com e sem a 112.
  "112": { banco: "kidmais_v1_modelo_112", ate: "112", sem: ["098"] },
  // Liberar agenda com mais de um salão (D-LIB-6, 31/10/2026): a 114 (gatilhos da 019 verificam a trava da configuração)
  // sobre o estado da 109. a cadeia até a 114 passa pela 112 (cliente PJ, staging).
  "114": { banco: "kidmais_v1_modelo_114", ate: "114", sem: ["098"] },
  // Aplicador da 118 (08/11/2026): o esquema do staging ANTES da 118 — inventário até a 117 sem a 098 (114, 112, 116 e 117
  // aplicadas, na ordem do inventário). Base do ensaio do aplicador da 118 com 116 e 117 presentes.
  "117": { banco: "kidmais_v1_modelo_117", ate: "117", sem: ["098"] },
  // Financeiro P2 (09/11/2026): o estado do staging (inventário até a 118 sem a 098) com 120 e 121. Os modelos sem a 121
  // provam o leitor sem abertura (saldo null); os oráculos de saldo absoluto rodam aqui.
  "121": { banco: "kidmais_v1_modelo_121", ate: "121", sem: ["098"] },
  // Satisfação (110/111/115): no inventário aprovado vêm DEPOIS da 118, da 120 e da 121. Os modelos tiram a 120 e a 121
  // (financeiro P2; 110/111/115 não dependem delas) para manter o estado de antes da sincronização com staging (12/11/2026):
  // inventário até a respectiva migration, sem a 098 e sem o financeiro P2. Assim as suítes de exportação (retratos
  // colunas-esperadas-110/111) e da satisfação seguem provando o mesmo schema. O modelo "121" continua sem 110/111/115.
  // Pesquisa de satisfação (110, PS-1 LOCAL, 30/10/2026): o estado da 109 com a 110 (mais 112, 114 e 116–118 do inventário).
  "110": { banco: "kidmais_v1_modelo_110", ate: "110", sem: ["098", "120", "121"] },
  // Pesquisa de satisfação PS-3 (111, LOCAL, 31/10/2026): o estado da 110 com links de avaliação e auditoria.
  "111": { banco: "kidmais_v1_modelo_111", ate: "111", sem: ["098", "120", "121"] },
  // PS-4 rodada 4 (115, LOCAL, 03/11/2026): o estado da 111 com o índice (empresa_id, data_evento) em fechamentos.
  "115": { banco: "kidmais_v1_modelo_115", ate: "115", sem: ["098", "120", "121"] },
  // Área "Minha festa" (123, F1 LOCAL, 14/11/2026): o estado do staging (inventário inteiro sem a 098) com a 123.
  "123": { banco: "kidmais_v1_modelo_123", ate: "123", sem: ["098"] },
  // Assinatura do cliente em papel (124, LOCAL 15/11/2026): o estado anterior (123 e 122) com a 124.
  "124": { banco: "kidmais_v1_modelo_124", ate: "124", sem: ["098"] },
  // Ações da área "Minha festa" (125, F3 LOCAL 15/11/2026): o estado da 124 com a 125.
  "125": { banco: "kidmais_v1_modelo_125", ate: "125", sem: ["098"] },
  // Escopo MCP `clientes:read` (126, etapa 0b LOCAL 18/11/2026): o estado da 125 com a 126.
  "126": { banco: "kidmais_v1_modelo_126", ate: "126", sem: ["098"] },
  // Marca de saída por contato (127, guarda fase 1a LOCAL 19/11/2026): o estado da 126 com a 127.
  "127": { banco: "kidmais_v1_modelo_127", ate: "127", sem: ["098"] },
  // Dados fora do disco (128, LOCAL 20/11/2026): o estado da 127 com a 128.
  "130": { banco: "kidmais_v1_modelo_130", ate: "130", sem: ["098"] },
  "131": { banco: "kidmais_v1_modelo_131", ate: "131", sem: ["098"] },
  // Agenda H-2 (143, LOCAL 30/11/2026): a cadeia até a 136 (sem a 137, que não está no inventário) e o inventário até a 143 (com a 138 e a 139 da staging e a 140 da U2b-N).
  "136": { banco: "kidmais_v1_modelo_136", ate: "136", sem: ["098"] },
  "143": { banco: "kidmais_v1_modelo_143", ate: "143", sem: ["098"] },
  // Comprovante do sinal (145, LOCAL 01/12/2026): o inventário inteiro até a 145.
  "148": { banco: "kidmais_v1_modelo_148", ate: "148", sem: ["098"] },
  "145": { banco: "kidmais_v1_modelo_145", ate: "145", sem: ["098"] },
  // Aceite no convite da Gestão (149, LOCAL 03/12/2026): o inventário inteiro até a 149.
  "149": { banco: "kidmais_v1_modelo_149", ate: "149", sem: ["098"] },
  // Fechamento negociado por link (151, LOCAL 05/12/2026): o inventário inteiro até a 151.
  "151": { banco: "kidmais_v1_modelo_151", ate: "151", sem: ["098"] },
  // fbc da Meta CAPI: modelo para conferir a classificação da nova coluna.
  "152": { banco: "kidmais_v1_modelo_152", ate: "152", sem: ["098"] },
  "153": { banco: "kidmais_v1_modelo_153", ate: "153", sem: ["098"] },
  // Reserva do horário ao liberar o contrato (146, F4a, LOCAL 07/12/2026): o inventário inteiro até a 146 (depois da 153).
  "146": { banco: "kidmais_v1_modelo_146", ate: "146", sem: ["098"] },
  // Recorte de production da 146 (f4a-r1 P2-14): a 150 e a 146 sem a 147, a 148, a 151, a 152 e a 153 (a 146 só exige a 150 no registro).
  "146-recorte": { banco: "kidmais_v1_modelo_146_recorte", ate: "146", sem: ["098", "147", "148", "151", "152", "153"] },
  // Promoção no pacote (fase 2): modelo para o retrato da exportação com as colunas novas (o inventário inteiro até a 154, depois da 146).
  "154": { banco: "kidmais_v1_modelo_154", ate: "154", sem: ["098"] },
  // Página embutida (155, LOCAL 08/12/2026): o inventário inteiro até a 155 (depois da 146 e da 154).
  "155": { banco: "kidmais_v1_modelo_155", ate: "155", sem: ["098"] },
  // Recorte de production com a 155 (r3 P2): o recorte da 146 mais a 155 (a 155 só exige a 146 no registro; a 154 exige a 153 e fica fora).
  "155-recorte": { banco: "kidmais_v1_modelo_155_recorte", ate: "155", sem: ["098", "147", "148", "151", "152", "153", "154"] },
  // Área da família, várias festas (156, LOCAL 08/12/2026): o inventário inteiro até a 156, depois da 154 e da 155.
  "156": { banco: "kidmais_v1_modelo_156", ate: "156", sem: ["098"] },
  // Guarda do mapa dos dados pessoais (11/12/2026): o inventário inteiro até a 158 (depois da 156), para o mapa conferir as
  // colunas da 157 (ia_eliminacoes), que ele já classifica desde a A2 da importação (#772).
  "158": { banco: "kidmais_v1_modelo_158", ate: "158", sem: ["098"] },
  // Fidelidade 3b (160, LOCAL 13/12/2026): o inventário inteiro até a 159 (a suíte da 160 aplica a 160 no próprio banco) e
  // até a 160 (o mapa dos dados pessoais confere as colunas da tabela nova).
  "159": { banco: "kidmais_v1_modelo_159", ate: "159", sem: ["098"] },
  "160": { banco: "kidmais_v1_modelo_160", ate: "160", sem: ["098"] },
  // Área da família, link do cliente (161, LOCAL 14/12/2026): o inventário inteiro até a 161.
  "161": { banco: "kidmais_v1_modelo_161", ate: "161", sem: ["098"] },
  // Atribuição de anúncios (162, LOCAL 14/12/2026): o inventário inteiro até a 162 (a suíte da migration parte da 160).
  "162": { banco: "kidmais_v1_modelo_162", ate: "162", sem: ["098"] },
  // 16/12/2026: ocupação por festa (163, LOCAL): as suítes de agenda e contratos com o corpo novo de kidmais019_ocupa.
  "163": { banco: "kidmais_v1_modelo_163", ate: "163", sem: ["098"] },
  // Contrato com assinaturas (164, LOCAL 16/12/2026): o inventário inteiro até a 164 (a suíte da migration parte da 162).
  "164": { banco: "kidmais_v1_modelo_164", ate: "164", sem: ["098"] },
  // Ordem fixa das junções na formalização (165, LOCAL 16/12/2026): o inventário inteiro até a 165 (a suíte parte da 163 e da 164).
  "165": { banco: "kidmais_v1_modelo_165", ate: "165", sem: ["098"] },
  // Equipe da festa (167, LOCAL 17/12/2026): o inventário inteiro até a 167 (a suíte da migration parte da 165).
  "167": { banco: "kidmais_v1_modelo_167", ate: "167", sem: ["098"] },
  // Convites da equipe (168, LOCAL 18/12/2026): o inventário inteiro até a 168 (a suíte da migration parte da 167).
  "168": { banco: "kidmais_v1_modelo_168", ate: "168", sem: ["098"] },
  // Regra de equipe por pacote (169, LOCAL 19/12/2026): o inventário inteiro até a 169 (a suíte da migration parte da 168).
  "169": { banco: "kidmais_v1_modelo_169", ate: "169", sem: ["098"] },
  // Baixa automática do Pix das parcelas (166): o inventário inteiro até a 166, que chegou depois da 169 (ordem de chegada).
  "166": { banco: "kidmais_v1_modelo_166", ate: "166", sem: ["098"] },
  // Recibo da equipe sugerida (170, LOCAL 21/12/2026): o inventário inteiro até a 170, com a 166 antes dela (ordem de chegada; a suíte da migration parte do modelo 166).
  "170": { banco: "kidmais_v1_modelo_170", ate: "170", sem: ["098"] },
  // Fornecedores da festa (172, LOCAL 21/12/2026): o inventário inteiro até a 172 (a suíte da migration parte do modelo 170).
  "172": { banco: "kidmais_v1_modelo_172", ate: "172", sem: ["098"] },
  // Aplicativo do freelancer (171, LOCAL 22/12/2026): o inventário inteiro até a 171 (a suíte da migration parte da 170).
  "171": { banco: "kidmais_v1_modelo_171", ate: "171", sem: ["098"] },
  // Pix à vista somado ao desconto do dia (177, LOCAL 22/12/2026): o inventário inteiro até a 177 (a suíte da migration parte do 171).
  "177": { banco: "kidmais_v1_modelo_177", ate: "177", sem: ["098"] },
  // Prazo de quitação do Pix parcelado (176, LOCAL 22/12/2026): o inventário inteiro até a 176 (a suíte da migration parte do modelo 177).
  "176": { banco: "kidmais_v1_modelo_176", ate: "176", sem: ["098"] },
  // Cadastro pelo aplicativo (178, LOCAL 22/12/2026): o inventário inteiro até a 178 (a suíte da migration parte da 176).
  "178": { banco: "kidmais_v1_modelo_178", ate: "178", sem: ["098"] },
  // Histórico e nota (180, LOCAL 22/12/2026): o inventário inteiro até a 180 (a suíte da migration parte da 178).
  "180": { banco: "kidmais_v1_modelo_180", ate: "180", sem: ["098"] },
  // Chamada em lote da equipe (175, LOCAL 22/12/2026): o inventário inteiro até a 175 (a suíte da migration parte do modelo 180).
  "175": { banco: "kidmais_v1_modelo_175", ate: "175", sem: ["098"] },
  // Convite pela conta do aplicativo (181, LOCAL 23/12/2026): o inventário inteiro até a 181 (a suíte da migration parte do modelo 175).
  "181": { banco: "kidmais_v1_modelo_181", ate: "181", sem: ["098"] },
  // Horário da vaga em minuto cheio (182, LOCAL 24/12/2026): o inventário inteiro até a 182 (a suíte da migration parte do modelo 181).
  "182": { banco: "kidmais_v1_modelo_182", ate: "182", sem: ["098"] },
  // Excluir a conta do aplicativo (183, LOCAL 24/12/2026): o inventário inteiro até a 183 (a suíte da migration parte do modelo 182).
  "183": { banco: "kidmais_v1_modelo_183", ate: "183", sem: ["098"] },
  // Evento da limpeza por prazo sem autor (185, LOCAL 25/12/2026): o inventário inteiro até a 185 (a suíte da migration parte do modelo 183).
  "185": { banco: "kidmais_v1_modelo_185", ate: "185", sem: ["098"] },
  // Orçamento com opções (186, LOCAL 29/12/2026): o inventário inteiro até a 186 (a suíte da migration parte do modelo 185 e do 151).
  "186": { banco: "kidmais_v1_modelo_186", ate: "186", sem: ["098"] },
  // Porta da festa (187, LOCAL 29/12/2026): o inventário inteiro até a 187 (a suíte da migration parte do modelo 185).
  "187": { banco: "kidmais_v1_modelo_187", ate: "187", sem: ["098"] },
  // Pausas dos lembretes (188, LOCAL 30/12/2026): o inventário inteiro até a 188 (a suíte da migration parte do modelo 187).
  "188": { banco: "kidmais_v1_modelo_188", ate: "188", sem: ["098"] },
  // Visita e degustação (189, LOCAL 30/12/2026): o inventário inteiro até a 189 (a suíte da migration parte do modelo 187).
  "189": { banco: "kidmais_v1_modelo_189", ate: "189", sem: ["098"] },
  // Conferência da festa (190, LOCAL 31/12/2026): o inventário inteiro até a 190 (a suíte da migration parte do modelo 187).
  "190": { banco: "kidmais_v1_modelo_190", ate: "190", sem: ["098"] },
  "128": { banco: "kidmais_v1_modelo_128", ate: "128", sem: ["098"] },
  // B-14 (28/10/2026, HB-3, plano rev. 8.1 §3.8): um modelo por prefixo da promoção, com o CONJUNTO exato de migrations
  // além da 088 aplicado na ORDEM DO RUNBOOK (`runbook: true`: 089, 092, 093, 099 → 090, 094, 095, 096, 097, 100, 091 —
  // revisão do HB-3, P3: a ordem numérica diferia também na 099), e o PH exato do staging (P11 + 102, 103 e 105, sem a
  // 104/106), na ordem em que o staging as recebeu (numérica).
  "b14-P0a": { banco: "kidmais_v1_modelo_b14_p0a", ate: "088", sem: [], runbook: true },
  "b14-P1": { banco: "kidmais_v1_modelo_b14_p1", ate: "089", sem: [], runbook: true },
  "b14-P2": { banco: "kidmais_v1_modelo_b14_p2", ate: "092", sem: ["090", "091"], runbook: true },
  "b14-P3": { banco: "kidmais_v1_modelo_b14_p3", ate: "093", sem: ["090", "091"], runbook: true },
  "b14-P4": { banco: "kidmais_v1_modelo_b14_p4", ate: "099", sem: ["090", "091", "094", "095", "096", "097", "098"], runbook: true },
  "b14-P5": { banco: "kidmais_v1_modelo_b14_p5", ate: "099", sem: ["091", "094", "095", "096", "097", "098"], runbook: true },
  "b14-P6": { banco: "kidmais_v1_modelo_b14_p6", ate: "099", sem: ["091", "095", "096", "097", "098"], runbook: true },
  "b14-P7": { banco: "kidmais_v1_modelo_b14_p7", ate: "099", sem: ["091", "096", "097", "098"], runbook: true },
  "b14-P8": { banco: "kidmais_v1_modelo_b14_p8", ate: "099", sem: ["091", "097", "098"], runbook: true },
  "b14-P9": { banco: "kidmais_v1_modelo_b14_p9", ate: "099", sem: ["091", "098"], runbook: true },
  "b14-P10": { banco: "kidmais_v1_modelo_b14_p10", ate: "100", sem: ["091", "098"], runbook: true },
  "b14-P11": { banco: "kidmais_v1_modelo_b14_p11", ate: "100", sem: ["098"], runbook: true },
  "b14-PH-staging": { banco: "kidmais_v1_modelo_b14_ph_staging", ate: "105", sem: ["098", "104"] },
  // B-23c §6 (03/11/2026): os mesmos prefixos SEM a 087 (production antes de 03/11; staging), para provar o B-14 com a 087
  // presente (b14-P0a/b14-P11, que a incluem pelo inventário) e ausente.
  "b14-P0a-sem087": { banco: "kidmais_v1_modelo_b14_p0a_sem087", ate: "088", sem: ["087"], runbook: true },
  "b14-P11-sem087": { banco: "kidmais_v1_modelo_b14_p11_sem087", ate: "100", sem: ["087", "098"], runbook: true },
  // B-19 ampliado (plano de promoção §9.2.7, rodada 25; ensaio LOCAL de 09/11/2026): MODELOS DE ESTADO FINAL do ramo
  // G-VAZIO com a 105 PRESENTE (já aplicada em production) e SEM 098, 102–104, 106–109, 112, 114, 116 e 117. P12 = com a
  // 091; P12-sem091 = sem ela (D-OP-4 adiar); ambos sem a 118 = estado final da opção (d) da D-ESC-8 (adiar).
  // Rodada 2 (parecer r1, B19A-R4): P12-118 e P12-118-sem091 seguem a TRAJETÓRIA da opção (c) da D-ESC-8 (E6: 100 → 118 →
  // 091; no segundo a 091 fica adiada). As opções (a) A-118 (antes da promoção) e (b) E3 (depois da 093) NÃO são ensaiadas
  // (D-ESC-8 pendente). Receita local: não prova o schema real nem a ordem real de production.
  "b14-P12": { banco: "kidmais_v1_modelo_b14_p12", ate: "118", sem: ["098", "102", "103", "104", "106", "107", "108", "109", "112", "114", "116", "117", "118"], runbook: "producao" },
  "b14-P12-sem091": { banco: "kidmais_v1_modelo_b14_p12_sem091", ate: "118", sem: ["091", "098", "102", "103", "104", "106", "107", "108", "109", "112", "114", "116", "117", "118"], runbook: "producao" },
  "b14-P12-118": { banco: "kidmais_v1_modelo_b14_p12_118", ate: "118", sem: ["098", "102", "103", "104", "106", "107", "108", "109", "112", "114", "116", "117"], runbook: "producao-e6-118" },
  "b14-P12-118-sem091": { banco: "kidmais_v1_modelo_b14_p12_118_sem091", ate: "118", sem: ["091", "098", "102", "103", "104", "106", "107", "108", "109", "112", "114", "116", "117"], runbook: "producao-e6-118" },
};
/** Modelo dos roteiros de navegador: 063 (padrão) ou 075 (migrations atuais, com 067/068/074a/075). Outro valor é recusado. */
function modeloE2E(env = process.env) {
  const m = env.KIDMAIS_E2E_MODELO ?? "063";
  if (m !== "063" && m !== "075") throw new Error(`KIDMAIS_E2E_MODELO inválido: ${m}`);
  return m;
}
/** Bancos de trabalho que o runner pode restaurar. */
const TRABALHO = ["kidmais_pacotes_v1_descartavel", "kidmais_pacotes_v1_rollback"];
const GERENCIAVEIS = new Set([...TRABALHO, ...Object.values(MODELOS).map((m) => m.banco)]);

/** Mesma regra de lib/comercial/alvo-descartavel.ts (espelhada; um teste estático confere as duas). */
function portaAutorizada(env = process.env) {
  if (env.KIDMAIS_POSTGRES_DESCARTAVEL !== "kidmais_pacotes_v1_descartavel") throw new Error("suíte PostgreSQL sem opt-in explícito (KIDMAIS_POSTGRES_DESCARTAVEL): nenhuma conexão tentada.");
  const texto = env.KIDMAIS_DESCARTAVEL_PORTA;
  if (texto === undefined || texto === "") throw new Error("KIDMAIS_DESCARTAVEL_PORTA ausente: sem porta padrão");
  if (!/^[0-9]{4,5}$/.test(texto)) throw new Error("KIDMAIS_DESCARTAVEL_PORTA inválida");
  const porta = Number(texto);
  if (porta < 1024 || porta > 65535) throw new Error("KIDMAIS_DESCARTAVEL_PORTA fora do intervalo");
  const esperada = `127.0.0.1:${porta}/kidmais_pacotes_v1_descartavel`;
  if (env.KIDMAIS_DESCARTAVEL_AUTORIZACAO !== esperada) throw new Error(`porta descartável ${porta} exige KIDMAIS_DESCARTAVEL_AUTORIZACAO=${esperada}`);
  return porta;
}

function exigirGerenciavel(banco) {
  if (!GERENCIAVEIS.has(banco) || banco === BANCO_REAL) throw new Error(`banco recusado pela receita: ${banco}`);
  return banco;
}

/** Conecta e prova a identidade do servidor antes de qualquer outro SQL. */
async function conectar(porta, banco) {
  const pg = require("pg");
  const { variavelDeConexaoHerdada } = require("./regressao-v1-selecao.cjs");
  const herdadas = Object.keys(process.env).filter(variavelDeConexaoHerdada);
  if (herdadas.length) throw new Error(`receita recusada: configuração de conexão herdada (${herdadas.join(", ")})`);
  // Tudo explícito; senha nunca é carregada (trust local: pedido de senha = destino divergente).
  const client = new pg.Client({
    host: HOST, port: porta, user: USUARIO, database: banco, application_name: "kidmais-receita",
    password: () => Promise.reject(new Error("receita: o servidor pediu senha; nenhuma credencial é carregada")),
  });
  await client.connect();
  try {
    const r = await client.query(
      `SELECT current_setting('cluster_name') AS cluster, host(inet_server_addr()) AS addr, inet_server_port() AS port,
              current_user AS usuario, current_database() AS banco,
              EXISTS (SELECT 1 FROM pg_database WHERE lower(datname) = $1) AS tem_real`,
      [BANCO_REAL],
    );
    const id = r.rows[0];
    if (id.cluster !== CLUSTER || id.addr !== HOST || Number(id.port) !== porta || id.usuario !== USUARIO || id.banco !== banco || id.tem_real) {
      throw new Error("identidade do cluster descartável não confirmada; nada foi escrito");
    }
  } catch (erro) {
    await client.end();
    throw erro;
  }
  return client;
}

async function carregarInventario() {
  const inventario = await import(pathToFileURL(path.join(raiz, "scripts/production/check-migrations.mjs")).href);
  return { arquivos: [...inventario.approvedFiles], checks: inventario.requiredChecks };
}

const ler = (relativo) => fs.readFileSync(path.join(raiz, relativo), "utf8");

/** Usuário sintético da 046 (e-mail da própria migration; bytes aleatórios no formato scrypt do CHECK). */
async function fixture046(client, arquivo046) {
  const email = (ler(`database/migrations/${arquivo046}`).match(/email_alvo text := '([^']+)'/) ?? [])[1];
  if (!email) throw new Error("046: e-mail da identidade aprovada não encontrado na migration");
  const b64 = (n) => randomBytes(n).toString("base64").replace(/=+$/, "");
  const hash = `scrypt$v=1$N=131072$r=8$p=1$${b64(16)}==$${b64(64)}==`;
  await client.query(
    `INSERT INTO usuarios_administrativos (email, nome, cargo, senha_hash, papel, ativo)
     VALUES (lower(btrim($1)), 'Representante Fixture Sintética', 'Fixture de teste', $2, 'REPRESENTANTE_AUTORIZADO', true)`,
    [email, hash],
  );
}

const PORTOES_MODELO = Object.freeze({
  "135": Object.freeze({ nome: "portao_135", valor: "deploy-novo-live-sem-gravador-antigo" }),
  "160": Object.freeze({ nome: "portao_160", valor: "codigo-com-assinatura-160-live" }),
  "161": Object.freeze({ nome: "portao_161", valor: "codigo-com-inventario-161-live" }),
  "163": Object.freeze({ nome: "portao_163", valor: "codigo-com-conjunto-163-live" }),
});

/** Aplica uma migration com os checks do inventário: prechecks antes; o resto (backfill, postcheck) depois. */
async function aplicarMigration(client, arquivo, checks) {
  const exigidos = checks(arquivo);
  if (arquivo.split("_")[1] === "046") await fixture046(client, arquivo);
  for (const c of exigidos.filter((x) => x.includes("precheck"))) await client.query(ler(`database/checks/${c}`));
  // 135, 160, 161 e 163: o portão de deploy é declarado só na sessão do modelo descartável (como as suítes do Wall-e); some no RESET.
  const portao = PORTOES_MODELO[arquivo.split("_")[1]];
  if (portao) await client.query(`SET kidmais.${portao.nome} = '${portao.valor}'`);
  // Astra r1 (P3): se a migration falhar dentro do BEGIN dela, a transação fica abortada; o RESET do finally falharia e
  // esconderia o erro original. Então: ROLLBACK (sem efeito fora de transação), RESET e o erro original segue.
  try {
    await client.query(ler(`database/migrations/${arquivo}`));
  } catch (erro) {
    if (portao) {
      await client.query("ROLLBACK").catch(() => undefined);
      await client.query(`RESET kidmais.${portao.nome}`).catch(() => undefined);
    }
    throw erro;
  }
  if (portao) await client.query(`RESET kidmais.${portao.nome}`);
  for (const c of exigidos.filter((x) => !x.includes("precheck"))) await client.query(ler(`database/checks/${c}`));
}

async function removerBanco(admin, banco) {
  await admin.query(`DROP DATABASE IF EXISTS ${exigirGerenciavel(banco)}`);
}

/** Recria o modelo do schema vazio: nada herdado de execução anterior. */
/** Ordem de aplicação da promoção (runbook do plano de promoção, §5): usada pelos modelos com `runbook: true`. */
const ORDEM_RUNBOOK = ["089", "092", "093", "099", "090", "094", "095", "096", "097", "100", "091"];
/**
 * B-19 ampliado (`runbook: "producao"`): 099 (31/10) e 105 antes da promoção, grupo A no E3 (089, 092, 093), o resto no
 * E6 (090, 094, 095, 096, 097, 100, 091). Modelo de ESTADO FINAL sem a 118 (opção (d) da D-ESC-8).
 * Rodada 2 (`runbook: "producao-e6-118"`): o mesmo com a 118 no E6 depois da 100 e antes da 091 — opção (c) da D-ESC-8.
 * Nenhuma das duas reproduz o histórico exato de production (receita local); (a) e (b) da D-ESC-8 não estão modeladas.
 */
const ORDEM_PRODUCAO_E3 = ["099", "105", "089", "092", "093", "090", "094", "095", "096", "097", "100", "091"];
const ORDEM_PRODUCAO_E6_118 = ["099", "105", "089", "092", "093", "090", "094", "095", "096", "097", "100", "118", "091"];

async function construirModelo(admin, porta, nome, log = () => {}) {
  const modelo = MODELOS[nome];
  if (!modelo) throw new Error(`estado desconhecido: ${nome}`);
  const { arquivos, checks } = await carregarInventario();
  const fim = arquivos.findIndex((a) => a.split("_")[1] === modelo.ate);
  if (fim < 0) throw new Error(`checkpoint ${modelo.ate} fora do inventário`);
  await removerBanco(admin, modelo.banco);
  await admin.query(`CREATE DATABASE ${exigirGerenciavel(modelo.banco)} TEMPLATE template0`);
  const client = await conectar(porta, modelo.banco);
  try {
    let lista = arquivos.slice(0, fim + 1).filter((a) => !modelo.sem.includes(a.split("_")[1]));
    if (modelo.runbook) {
      // As da promoção vão por último, na ordem do runbook; as anteriores (até a 088) mantêm a ordem do inventário.
      const ordem = modelo.runbook === "producao" ? ORDEM_PRODUCAO_E3 : modelo.runbook === "producao-e6-118" ? ORDEM_PRODUCAO_E6_118 : ORDEM_RUNBOOK;
      const pos = (a) => ordem.indexOf(a.split("_")[1]);
      lista = [...lista.filter((a) => pos(a) < 0), ...lista.filter((a) => pos(a) >= 0).sort((x, y) => pos(x) - pos(y))];
    }
    if (modelo.depois) {
      // r7: migrations do conjunto movidas para o fim, na ordem dada (ordem real do staging).
      const pos = (a) => modelo.depois.indexOf(a.split("_")[1]);
      lista = [...lista.filter((a) => pos(a) < 0), ...lista.filter((a) => pos(a) >= 0).sort((x, y) => pos(x) - pos(y))];
    }
    for (const arquivo of lista) {
      await aplicarMigration(client, arquivo, checks);
      log(`  ${nome}: ${arquivo}`);
    }
  } finally {
    await client.end();
  }
}

/**
 * B-14 (revisão do HB-3 r2): aplica migrations do inventário aprovado, na ordem dada, num banco JÁ conectado (a suíte leva
 * um banco de trabalho de um prefixo a outro, com dados: trajetória S0 → S2 na ordem do runbook). Só números do inventário.
 */
async function aplicarMigracoes(client, numeros) {
  const { arquivos, checks } = await carregarInventario();
  for (const n of numeros) {
    const arquivo = arquivos.find((a) => a.split("_")[1] === n);
    if (!arquivo) throw new Error(`migration ${n} fora do inventário`);
    await aplicarMigration(client, arquivo, checks);
  }
}

/** Banco de trabalho novo, clonado do modelo do estado declarado. */
async function restaurar(admin, destino, nome) {
  const modelo = MODELOS[nome];
  if (!modelo || !TRABALHO.includes(destino)) throw new Error(`restauração recusada: ${destino} ← ${nome}`);
  await removerBanco(admin, destino);
  await admin.query(`CREATE DATABASE ${exigirGerenciavel(destino)} TEMPLATE ${exigirGerenciavel(modelo.banco)}`);
}

/** Conexão administrativa no banco de manutenção do MESMO cluster provado. */
async function conectarAdmin(env = process.env) {
  const porta = portaAutorizada(env);
  return { porta, admin: await conectar(porta, "postgres") };
}

async function principal() {
  const { porta, admin } = await conectarAdmin();
  try {
    for (const nome of Object.keys(MODELOS)) {
      const inicio = Date.now();
      await construirModelo(admin, porta, nome);
      console.log(`modelo ${nome} (${MODELOS[nome].banco}) construído em ${Math.round((Date.now() - inicio) / 1000)}s`);
    }
  } finally {
    await admin.end();
  }
}

if (require.main === module) {
  principal().catch((erro) => {
    console.error(erro instanceof Error ? erro.message : String(erro));
    process.exit(1);
  });
}

module.exports = { modeloE2E, MODELOS, ORDEM_RUNBOOK, TRABALHO, portaAutorizada, conectar, conectarAdmin, construirModelo, restaurar, removerBanco, aplicarMigracoes, aplicarMigration };
