import fs from 'node:fs';
import path from 'node:path';
import { result, cli, isMain } from './common.mjs';
import { readDatabase } from './check-database-target.mjs';
// Explicit V1 inventory, not a numeric range: Foundation 020 belongs to another
// branch and is deliberately absent. Any new/renamed file requires review.
// Recognizing a file here never means it was applied (appliedState stays unknown);
// 055a–d additionally require explicit authorization before any apply.
const approvedFiles = [
  '20260907_001_crm_extensions.sql',
  '20260907_002_crm_people.sql',
  '20260907_003_crm_history_audit.sql',
  '20260907_004_crm_duplicates_merge.sql',
  '20260907_005_disponibilidade_base.sql',
  '20260907_006_comercial_base.sql',
  '20260907_006a_comercial_precos_patch.sql',
  '20260908_007_fechamento_base.sql',
  '20260908_008_identidade_cliente.sql',
  '20260908_009_contrato_base.sql',
  '20260908_010_contrato_documento_aceite.sql',
  '20260908_011_pagamentos_base.sql',
  '20260909_012_condicao_pagamento.sql',
  '20260909_013_autenticacao_contrato.sql',
  '20260909_014_revisao_operacional.sql',
  '20260910_015_tratamento_financeiro.sql',
  '20260911_016_festa.sql',
  '20260912_017_pocket_sexta.sql',
  '20260912_018_whatsapp_onboarding.sql',
  '20260915_019_festa_formalizacao.sql',
  '20260923_021_catalogo_configuravel_estrutura.sql',
  '20260923_022_catalogo_itens_iniciais.sql',
  '20260923_023_adicionais_por_pacote.sql',
  '20260923_024_taxa_rolha_versionada.sql',
  '20260923_025_extras_unitarios_pizza.sql',
  '20260925_026_perfil_empresa_estrutura.sql',
  '20260925_027_perfil_empresa_cadastro.sql',
  '20260925_028_perfil_empresa_revisao_aplicacao.sql',
  '20260926_029_fechamento_pacote_snapshot.sql',
  '20260926_030_preco_utilizado.sql',
  '20260926_031_empresas_comercial.sql',
  '20260926_032_pacote_revisao.sql',
  '20260926_033_tabela_preco_publicacao.sql',
  '20260926_034_integridade_tenant_comercial.sql',
  '20260926_035_publicacao_tabela_invariantes.sql',
  '20260926_036_empresa_pai_imutavel.sql',
  '20260926_037_publicacao_concorrencia.sql',
  '20260926_038_integridade_tenant_atomica.sql',
  '20260926_039_publicacao_serial_completa.sql',
  '20260926_040_integridade_sem_excecao_nominal.sql',
  '20260926_041_revisao_mesmo_tenant.sql',
  '20260926_042_reativacao_faixa_publicada.sql',
  '20260926_043_estrutura_tenant.sql',
  '20260926_044_ciclo_empresa.sql',
  '20260926_045_ciclo_membership.sql',
  '20260926_046_kidmais_legado_controlado.sql',
  '20260926_047_escopo_comercial_tabela.sql',
  '20260927_048_supersessao_tabela_publicada.sql',
  '20260927_049_publicacao_insert_e_trava.sql',
  '20260927_050_item_sem_categoria.sql',
  '20260927_051_snapshot_item_especifico.sql',
  '20260927_052_financeiro_gerencial.sql',
  '20260928_053_integridade_tenant_fechamento.sql',
  '20260928_054_empresa_id_clientes_fechamentos.sql',
  '20260928_055a_inteligencia_uso.sql',
  '20260928_055b_inteligencia_operacoes.sql',
  '20260928_055c_inteligencia_documentos.sql',
  '20260928_055d_inteligencia_importacoes.sql',
  '20260929_056_membership_papel_festa_tenant.sql',
  '20260929_057_assinatura_contrato_empresa.sql',
  '20260929_058_inteligencia_skills.sql',
  '20261001_059_operacional_parametros_consumo.sql',
  '20261001_060_whatsapp_atendimento.sql',
  '20261002_061_contratos_importados_integracao.sql',
  '20261002_062_agenda_empresa_unidade.sql',
  '20261004_063_painel_desenvolvedor.sql',
  '20261004_065_whatsapp_nome_perfil.sql',
  '20261006_064_reimportacao_apos_cancelamento.sql',
  '20261006_066_pix_recebimento_empresa.sql',
  '20261006_067_modelo_comercial_empresa.sql',
  '20261007_068_cobranca_assinatura.sql',
  '20261007_069_cadastro_publico.sql',
  '20261007_070_adicionais_do_buffet.sql',
  '20261007_071_importacoes_comerciais.sql',
  '20261007_072_modelos_contrato_empresa.sql',
  '20261008_073_convites.sql',
  '20261009_074_convite_familias.sql',
  '20261009_074a_planos_comerciais.sql',
  '20261009_075_renovacao_fundador.sql',
  // 076–079 (staging). Este inventário só reconhece arquivos e nunca lê o banco (appliedState = unknown). Aplicação em
  // staging registrada em evidências datadas, não confirmada aqui: 076/077 em 10/10/2026; 078 (catálogo do buffet por
  // empresa) em 11/10/2026, PASS em docs/evidencias/atualizacao-staging-20261011.md (S5b); 079 em 11/10/2026
  // (scripts/migration-079-staging.cjs). O estado atual de um banco só se afirma por leitura própria e datada (E2a).
  // Produção exige autorização explícita própria para cada uma.
  '20261010_076_cpf_por_empresa.sql',
  '20261010_077_regras_pagamento_empresa.sql',
  '20261010_078_catalogo_buffet_por_empresa.sql',
  '20261011_079_convite_recuperacao_manual.sql',
  // 080–082: atendimento WhatsApp/Wall-e (antes 077a/077b/078; renumeradas em 11/10/2026, escolha local provisória, não
  // reserva coordenada). Nunca aplicadas em banco remoto segundo os registros desta linha; E2a novo antes de aplicar.
  // Ordem de aplicação num banco que já tem 061–079: 060 → 065 → 080 → 081 → 082 (provada em ordem-staging-real).
  '20261011_080_whatsapp_mensagens_prontas.sql',
  '20261011_081_whatsapp_prontas_midia.sql',
  '20261011_082_wall_e_atendimento.sql',
  // 083: WhatsApp por empresa (empresa_id em whatsapp_conexoes/tentativas). Aditiva; precheck e postcheck externos
  // (padrão). Aplicação em staging registrada em evidência datada fora deste inventário (16/10/2026, ~09:52Z, aplicador
  // scripts/migration-083-staging.cjs, PASS; nota do vault "Plano WhatsApp por empresa"), não confirmada aqui. Por isso o
  // número 083 não muda: o Marketing foi renumerado (18/10/2026).
  '20261016_083_whatsapp_conexao_empresa.sql',
  // 084: etapas duráveis da geração de IA de convites (envio, recebimento, classe da falha) e estado NAO_ENVIADA.
  // Aditiva; precheck e postcheck externos (padrão). Aplicação em staging registrada fora deste inventário (18/10/2026
  // ~08:33Z, aplicador scripts/migration-084-staging.cjs, H1 PASS segundo a sessão de Convites), não confirmada aqui.
  '20261018_084_convite_geracao_pendencias.sql',
  // A 084 é de Convites (PR #176, mergeada em staging em 18/10/2026 segundo o fetch local de 05:50); por isso o
  // Marketing passou de 084/085 para 085/086 (18/10/2026).
  // 085: Marketing (goal local de 14/10/2026). Precheck e postcheck externos (forma padrão). 085/086: aplicação
  // registrada fora deste inventário, não confirmada aqui (staging em 19/10/2026, H1 PASS; produção na promoção de
  // 20/10/2026).
  '20261018_085_marketing_base.sql',
  // 086: automações de Marketing (mesmo goal local; exige a 085).
  '20261018_086_marketing_automacoes.sql',
  // 087: fila de avisos por e-mail da assinatura (recorte de production de 02/11/2026; implementada localmente em
  // 20/10/2026). Aditiva; precheck e postcheck externos (padrão); aplicador manual scripts/migration-087-production.cjs.
  // Validada só em PostgreSQL descartável local; nunca aplicada fora dele.
  '20261019_087_assinatura_avisos.sql',
  // 088: autorização do responsável legal para Convites com IA (parecer da Astra de 21/10/2026). Aditiva; precheck e
  // postcheck externos (padrão). A 087 (avisos de assinatura por e-mail) foi integrada em 03/11/2026 (recorte de
  // production). Validada primeiro em PostgreSQL descartável local. Aplicação em staging
  // registrada pela #200, não confirmada aqui; em produção os registros divergem (só leitura própria e datada decide).
  '20261021_088_convite_ia_autorizacoes.sql',
  // 089–097. Este inventário só reconhece arquivos e nunca lê o banco (appliedState = unknown). Aplicação em staging
  // registrada fora deste inventário, não confirmada aqui: 089 (CONFERIR de 23/10/2026, JA_APLICADA_POSTCHECK_PASS);
  // 090, 091, 096 e 097 em 23/10/2026; 092–094 pela #215; 095 em 23/10/2026 (CONFERIR final PASS em 24/10/2026).
  // Produção: nenhuma tem aplicação registrada (a #209, de 22/10/2026, saiu sem a 089). O estado atual de um banco só se
  // afirma por leitura própria e datada (conferência B-5 do plano de promoção). Produção exige autorização explícita
  // própria para cada uma.
  // 089: pedidos de cancelamento e devolução da assinatura, com protocolo (L1 do parecer da Astra, decisão de Felipe de
  // 21/10/2026). Aditiva; precheck e postcheck externos (padrão). Validada primeiro em PostgreSQL descartável local.
  '20261021_089_assinatura_encerramentos.sql',
  // 090: campanha Fundador em duas fases (janela de 30 dias + lote de 20; plano CPF/Fundador de 22/10/2026).
  // Precheck e postcheck externos (padrão). Não cria nem ativa campanha. Validada primeiro em PostgreSQL descartável local.
  '20261022_090_campanha_fundador.sql',
  // 091: documento fiscal CPF/CNPJ do contratante (plano CPF/Fundador de 22/10/2026). Troca os CHECKs de formato por
  // CHECKs validados que aceitam também 11 dígitos (sem NOT VALID) e exige o DV só no INSERT, por gatilho, em
  // empresa_assinaturas e assinatura_fundadores; cria empresa_documento_continuidades; não atualiza linhas. Independente
  // da 090. Validada primeiro em PostgreSQL descartável local.
  '20261022_091_documento_fiscal_contratante.sql',
  // 092: preço do pacote por quantidades cheias (tipo_calculo PONTO; decisão de Felipe de 22/10/2026). Aditiva; precheck
  // e postcheck externos (padrão). Validada primeiro em PostgreSQL descartável local.
  '20261022_092_precos_por_quantidade.sql',
  // 093: configuração da agenda por unidade (etapa 2a; decisões de Felipe de 22/10/2026). Aditiva; precheck e postcheck
  // externos (padrão). Validada primeiro em PostgreSQL descartável local.
  '20261022_093_agenda_configuracao_unidade.sql',
  // 094: capacidade, limite do dia e intervalo na regra de conflito (etapa 2b; decisões de Felipe de 22/10/2026). Troca o
  // corpo de três funções da 062 (manifesto da Festa com o conjunto 094). Validada primeiro em PostgreSQL descartável local.
  '20261022_094_agenda_capacidade.sql',
  // 095: créditos de IA (Convites e Wall-e: carteiras, lotes, extrato imutável, compra avulsa, devolução e corte do
  // legado), implementação local de 22/10/2026. Aditiva; precheck e postcheck externos (padrão). Validada primeiro em
  // PostgreSQL descartável local (a 087 é a dos avisos de cobrança, integrada em 03/11/2026).
  '20261022_095_ia_creditos.sql',
  // 096: comprovante da contratação e arquivo das versões dos documentos legais (grupo B do parecer de apoio, 22/10/2026).
  // Só cria tabelas novas; não altera linhas. Validada primeiro em PostgreSQL descartável local.
  '20261022_096_comprovante_contratacao.sql',
  // 097: manifestações do direito de arrependimento pela ferramenta (grupo C do parecer de apoio, 23/10/2026). Só cria
  // uma tabela nova; não altera linhas. Validada primeiro em PostgreSQL descartável local.
  '20261023_097_assinatura_arrependimentos.sql',
  // 098: salão combinado ("salão inteiro"), fase 1 dos salões (proposta rev. 3 aprovada com ressalvas pelo Astra em
  // 23/10/2026). Troca o corpo de três funções da 094 (manifesto da Festa com o conjunto 098) e protege contratos contra
  // DELETE/TRUNCATE e troca de festa. 095–097 citadas por outros trabalhos locais; 098 conferida livre em 23/10 (clones,
  // refs e PRs abertas), o que não é reserva. Validada só em PostgreSQL descartável local; nunca aplicada fora dele.
  '20261023_098_saloes_combinados.sql',
  // 099: convites avulsos; schema deve preceder o código, sem backfill nem alteração de créditos.
  '20261024_099_convites_avulsos.sql',
  // 100: agenda com um salão — uma festa por vez no horário POR_HORARIO, qualquer que seja a capacidade gravada (decisão
  // de Felipe e parecer do Astra, 25/10/2026). Troca só o corpo de kidmais094_conflito_ocupacao; exige o corpo da 094.
  '20261025_100_agenda_um_salao.sql',
  // 102: apresentação do salão (fase S-A, plano rev. 4 aprovado com ressalvas pelo Astra em 25/10/2026): campos de
  // apresentação, catálogo imutável, itens e fotos com declaração versionada. Depende só da 093 e recusa a 098 (101 está
  // reservada no vault para o envio do link de contrato). Validada só em PostgreSQL descartável local.
  '20261025_102_saloes_apresentacao.sql',
  // 103: categoria global "Serviços" nos adicionais (fase S-A2, mesmo plano): só dados; os itens são por empresa.
  '20261025_103_adicionais_servicos.sql',
  // 104: versão do hash da revisão operacional com o salão do destino (fase S-E, plano S-E/S-D rev. 4.1 aprovado pelo
  // Astra em 27/10/2026). Substitui o corpo da função de hash da 016 (v1 idêntica) e acrescenta hash_versao (1/2, imutável).
  '20261027_104_revisao_hash_salao.sql',
  // 105: canal MCP por assinatura (27/10/2026, LOCAL; era 104, renumerada porque staging tomou a 104 na #251): só tabelas mcp_* de segurança (clientes CIMD, pedidos, concessões,
  // códigos, tokens por hash e auditoria sanitizada); nenhuma tabela de negócio alterada. Revisada pelo Astra (5ª revisão:
  // pronta para P4), validada só em PostgreSQL descartável local; NÃO aplicada em staging/produção.
  '20261027_105_mcp_assinaturas.sql',
  // 106: salão de preferência do cliente (fase S-D, plano S-E/S-D rev. 4.1): fechamentos.salao_preferido_id com FK
  // composta, dois gatilhos VOLATILE (escopo da preferência × escopo do salão) e índice parcial. Aditiva.
  '20261027_106_salao_preferido.sql',
  // 107: reparo da deriva conhecida da agenda (plano "Retomada 098" rev. 2.1, D-R2a): renomeia índices/CHECKs ix_/ck_ para
  // os nomes da 005 e cria os gatilhos atualizado_em e CHECKs nao_vazio ausentes; no-op na base canônica; proveniência em
  // kidmais107_reparos (o down desfaz só o registrado). 107 e 108 conferidas livres em 28/10 (clones, vault).
  '20261028_107_reparo_deriva_agenda.sql',
  // 108: salões combinados — a 098 rebaseada sobre 100/102/104/106/107 (regra da 100 + interseção; validações idênticas
  // ao conjunto '098' do manifesto da Festa; marcador kidmais108_instalada()). A 098 histórica fica fora da cadeia nova.
  '20261028_108_saloes_combinados.sql',
  // 109: renovação substituta do B-9 (plano docs/PLANO_B9_PRODUCAO_PUTS_JANELA_20261029.md rev. 5, aprovado pelo Astra; D-JP-5
  // de Felipe, 29/10/2026): estado SUBSTITUIDA, substitui_id imutável com FK composta, uma renovação vigente por contratação
  // (índice parcial), sucessor obrigatório por gatilho diferido. Quebra o código anterior: código compatível antes (§3).
  // Postcheck GERADO do contrato lib/assinatura/renovacao-schema.ts. 109 conferida livre em 29/10 (clones, vault).
  '20261029_109_renovacao_substituta.sql',
  // 114: D-LIB-6 do plano "liberar agenda com mais de um salão" (rev. 3; aprovado pelo Astra na rev. 7; Felipe 31/10/2026):
  // os gatilhos da 019 (lock_ocupacao e agenda da revisão) VERIFICAM a trava da configuração da agenda da empresa antes das
  // datas (kidmais114_exigir_configuracao, KD114). Corpos recriados do pg_get_functiondef atual (cadeia 109); pré e
  // pós-check inline por hash do prosrc. Só depois do código que trava as entradas. 110/111 reservadas pela satisfação; 112 é a PJ (staging, ordem por
  // nome de arquivo: 114 antes da 112); 114 conferida livre em 31/10 (clones, vault).
  '20261031_114_trava_configuracao_gatilhos.sql',
  // 112: cliente pessoa jurídica (Entrega B do plano "importação de contrato com dados completos", rev. 2.1 aprovado pelo
  // Astra): tipo_pessoa, cnpj com DV no banco, razão social, nome fantasia e representante; CNPJ único por empresa (molde da
  // 076). Aditiva; rollback recusa qualquer dado de PJ. Código compatível antes (sem a 112 recusa PJ). 110/111 reservadas pela
  // satisfação (só locais); 112 conferida livre em 01/11 (clones, vault).
  '20261101_112_clientes_pessoa_juridica.sql',
  '20261103_116_franquias_ciclo.sql',
  // 117: Atendimento WhatsApp multiempresa (E-ME1; plano "Plano Atendimento WhatsApp multiempresa 20261104" r6.1, aprovado
  // pelo Astra; D-ME-1..5 de Felipe, 04/11/2026): rodízio do worker e marca de colisão de status. Aditiva; código compatível
  // antes (sem a 117 o modo efetivo é PILOTO). 117 conferida livre em 04/11 (clones, vault).
  '20261104_117_atendimento_multiempresa.sql',
  // 118: cota de leitura de documentos da importação de contratos (L2 do plano "Importação de contratos em lote 20261031",
  // rev. 5.1 + delta D-LOTE-8 rev. 6.1 aprovados pelo Astra). Aditiva e isolada. 113–115 e 117 tomadas por trabalho local;
  // 118 conferida livre em 04/11 (clones locais).
  '20261104_118_importacao_cotas.sql',
  // 120 e 121: financeiro P2 (plano de execução FINANCEIRO_P2_PLANO_20261109, sobre o plano rev. 3.2). Aditivas.
  // 119 está reservada pela troca de empresa (vault); 120 e 121 conferidas livres em 09/11 (branches remotas e clones).
  '20261109_120_financeiro_movimentos.sql',
  '20261109_121_financeiro_abertura.sql',
  // 110: pesquisa de satisfação pós-festa (PS-1 LOCAL; plano rev. 6 APROVADO pelo Astra, D-PS1..D-PS8 de Felipe, 30/10/2026):
  // ação PESQUISA_SATISFACAO no POS_FESTA, estado PESQUISA_CRIADA (086), envios/respostas/tarefas/entregas, saídas,
  // capacidades por unidade, agregados e expurgos (sem escritor até a PS-6). 110 conferida livre em 30/10 (origin, clones).
  '20261030_110_satisfacao_pesquisa.sql',
  // 111: pesquisa de satisfação PS-3 LOCAL (plano rev. 2 + 2.1 LIBERADO pelo Astra, D-PS3-1..4 de Felipe, 31/10/2026): link
  // de avaliação do Google por empresa/unidade e auditoria só de acréscimo. Exige a 110 e PostgreSQL 15+. 111 conferida
  // livre em 31/10 (origin fetch + clones), número proposto, não reserva global.
  '20261031_111_satisfacao_links_auditoria.sql',
  // 115: índice (empresa_id, data_evento) em fechamentos para os resultados da pesquisa de satisfação (PS-4 rodada 4
  // LOCAL; P-114 aprovada como desenho pelo Astra, D-PS4-R3-2 de Felipe, 03/11/2026). Só caminho de acesso; remove o 054
  // (empresa_id), redundante com o prefixo do 115 (decisão de Felipe 03/11, investigação 115 × 054). 112–114 tomadas
  // por outros trabalhos locais; na sincronização com staging (12/11/2026) 110/111/115 entram no fim do inventário aprovado, depois da 120 e da 121
  // (que staging já havia publicado depois da 118); a lista ordenada por nome, `files`, continua com a 121 como última; 115 conferida livre em 03/11 (refs do GitHub, clones, vault), número proposto.
  '20261103_115_fechamentos_empresa_data.sql',
  // 123: área "Minha festa" da família, F1 base de segurança (LOCAL, plano aprovado por Felipe em 14/11/2026, vault
  // "Area da familia proposta 20261114"). Aditiva. 123 conferida livre em 14/11 (origin/* e clones); 122 é do Funil (local).
  '20261114_123_area_familia.sql',
  // 122: Funil de oportunidades (PR #415). Entra DEPOIS da 123 por decisão de Felipe (14/11/2026): Área da família antes do Funil.
  '20261114_122_oportunidades.sql',
  // 124: assinatura do cliente em papel (PAPEL_CLIENTE; plano r3 + r3.1, vault "Contrato assinado em papel e botao de
  // pacotes 20261114"; classe A, LOCAL 15/11/2026). Substitui os corpos da 061 de kidmais_validar_fluxo_contrato e
  // kidmais019_formalizacao (precheck confere os hashes). Entra DEPOIS da 122: cadeia 123 -> 122 -> 124.
  '20261115_124_assinatura_papel_cliente.sql',
  // 125: área "Minha festa", F3 ações da família (já paguei, pendências para a família, aviso fixo, autoria do
  // segundo responsável). Aditiva sobre a 123; LOCAL 15/11/2026, vault "Area da familia proposta 20261114". 125 conferida livre.
  '20261115_125_area_familia_acoes.sql',
  // 126: escopo OAuth `clientes:read` do canal MCP (etapa 0b, LOCAL 18/11/2026, vault "Plano acoes confirmadas MCP 20261116").
  // Só troca o CHECK de escopos das 3 tabelas da 105 por um mais largo; 126 conferida livre (Fila única). Exige a 105.
  '20261118_126_mcp_escopo_clientes.sql',
  // 127: marca de saída das campanhas por telefone/e-mail (guarda dos clientes, fase 1a, LOCAL 19/11/2026, vault
  // "Guarda e anonimizacao dos clientes 20261119"). Tabela nova + gatilhos + carga inicial; 127 conferida livre. Exige 086 e 060.
  '20261119_127_marketing_saidas_contato.sql',
  // 128: dados do disco persistente no banco (regras legadas da agenda e bytes do PDF da tabela de pacotes), LOCAL 20/11/2026,
  // vault "Convites geracao sobrevive ao deploy 20261120". Tabela nova + coluna opcional; 128 conferida livre. Exige 021.
  '20261120_128_dados_fora_do_disco.sql',
  // 129: registro de tentativas de migration no banco (troca o marcador do disco), LOCAL 21/11/2026, vault "Registro de
  // migrations no banco 20261120". Só pelo bootstrap de scripts/registro-migrations-banco.cjs; 130+ passam a exigi-la.
  '20261121_129_registro_migrations.sql',
  '20261120_130_pre_reserva_manual.sql',
  '20261120_131_pre_reserva_agenda.sql',
  // 132: Wall-e fatia 1a (vínculo contato do funil x conversa, pendência da captura), LOCAL 23/11/2026, vault "Plano melhoria Wall-e atendimento 20261122". Exige 082 e 085.
  '20261123_132_walle_oportunidades.sql',
  // 133: ocupações do recurso filtradas por empresa (Agenda lenta F3/F6), LOCAL 23/11/2026, vault "Agenda lentidao diagnostico 20261122". Exige 062, 094 e 131.
  '20261123_133_ocupacoes_por_empresa.sql',
  // 134: marca Cliente/Interna da contratante (Contratantes fase 2, D-INT-1), LOCAL 23/11/2026, vault "Contratantes desativadas 20261123".
  // Tabela nova; sem ela tudo conta como Cliente. Exige 063 (e a 133 no registro).
  '20261123_134_empresas_uso.sql',
  // 135: consumo mensal do atendimento WhatsApp pela Cloud API (teto do Wall-e, 3b/D-LAN-3), LOCAL 23/11/2026, vault "Quem paga a
  // Meta no WhatsApp do buffet 20261123". Tabela nova sem dado pessoal + carga inicial do mês; 135 conferida livre. Exige 060.
  '20261123_135_whatsapp_consumo_mensal.sql',
  // 136: destino externo explícito por campanha (origem kidmaisfestas.com → WhatsApp, Astra r1 P2), LOCAL 24/11/2026,
  // vault "Origem kidmaisfestas.com → WhatsApp". Coluna nova com padrão falso; sem ela nenhuma campanha é externa. Exige 085 (e a 134 no registro).
  '20261124_136_campanha_destino_externo.sql',
  // 138: liberação de unidades por empresa pelo painel do desenvolvedor (U1), LOCAL 30/11/2026, vault "Várias unidades Premium".
  // Tabela nova com gatilho de guarda; sem ela o código não mostra unidades. Exige empresas, usuarios_administrativos e estabelecimentos (e a 136 no registro).
  '20261130_138_unidades_liberacao.sql',
  // 139: regime de várias unidades por empresa (U2a, ATIVAÇÃO FECHADA), LOCAL 30/11/2026, vault "Várias unidades Premium".
  // Tabela vazia com guarda por instrução; os predicados da agenda passam a ler o regime e, vazio, devolvem o mesmo. Exige a 138 no registro.
  '20261130_139_unidades_regime.sql',
  // 140: composição das unidades no regime (U2b para N unidades), LOCAL 01/12/2026. Uma função e um gatilho BEFORE INSERT na
  // habilitação da 062 (no regime, qualquer unidade própria menos a principal); com o regime vazio nada muda. Exige a 139 no registro.
  '20261130_140_unidades_composicao.sql',
  // 143: minutos "depois" do ajuste do início da festa (agenda H-2, D-H2-1), LOCAL 30/11/2026, vault "Agenda ajuste do inicio H-2
  // plano 20261130". Coluna nova nula sem padrão (NULL = igual ao antes) + dois CHECKs; 137, 141 e 142 fora daqui. Exige 005 (e a 136 no registro).
  '20261130_143_ajuste_inicio_depois.sql',
  // 144: áudio do cliente no WhatsApp vira texto (Wall-e A1), LOCAL 29/11/2026. Três colunas novas nulas e um gatilho em
  // whatsapp_atendimento_mensagens; sem elas o áudio vai para a equipe como antes. Exige 060 (e a 143 no registro).
  '20261129_144_whatsapp_audio_transcrito.sql',
  // 145: comprovante do sinal enviado pela família com conferência pela Gestão (plano r3.1 S1), LOCAL 01/12/2026, vault "Plano tecnico
  // sinal com comprovante assistido 20261201". Duas tabelas novas com gatilhos de guarda; o código funciona sem elas. Exige 130 e 131 (e a 136 no registro).
  '20261201_145_pre_reserva_comprovantes.sql',
  // 147: Conversions API (CAPI) da Meta por empresa, LOCAL 02/12/2026. Três tabelas novas (configurações, cursores e eventos)
  // com RLS forçada. Adiciona uma chave única a fechamentos (ACCESS EXCLUSIVE até o commit) e índices em pre_reserva_recebimentos,
  // contratos e contrato_versoes. O código funciona sem as novas tabelas. Aplicação pelo registro, com a 145 concluída.
  '20261202_147_meta_capi.sql',
  // 149: origem CONVITE_GESTAO no aceite dos textos legais (F1 do aceite no convite), LOCAL 03/12/2026, vault "Plano aceite
  // no convite F1 F2 20261203". Troca só o CHECK aceites_origem_check da 069 (mais largo); o código funciona sem ela.
  '20261203_149_aceite_convite_gestao.sql',
  // 150: bloqueio só da unidade principal no regime de várias unidades (D1, passo P1), LOCAL 03/12/2026, plano
  // orquestracao/loop/unidades-d1-20261203/plano-tecnico.md §7. Cria o helper kidmais150_principal_ou_fora e troca dois
  // corpos (predicado e kidmais062_unidade_ativa()); com o regime vazio nada muda. Exige a 139 e a 140 (e a 140 no registro).
  '20261203_150_bloqueio_so_principal.sql',
  // 148: follow-up comercial no MCP (rascunho do cartão e escopos OAuth), LOCAL 02/12/2026. Entra DEPOIS da 150 na lista por ordem
  // de chegada (como a 123 antes da 122); pelo nome fica entre a 147 e a 149, e a última por nome continua a 150. Exige a 122 e a 126.
  '20261202_148_mcp_followup.sql',
  // 151: fechamento negociado por link (dados), LOCAL 05/12/2026, vault "Plano fechamento negociado por link 20261204" Etapa 1.
  // Quatro tabelas novas (proposta, versões e filhos) com gatilhos de guarda; base_preco/proposta_id/proposta_versao_id em
  // fechamentos (padrão TABELA) e base_preco na fotografia; origem PROPOSTA_NEGOCIADA. O código funciona sem ela. Exige 043, 053,
  // 061, 078 e 147 (e a 148 no registro).
  '20261205_151_fechamento_negociado.sql',
  '20261206_152_meta_capi_fbc.sql',
  // 153: promoções de pagamento por empresa (Black Friday), LOCAL 07/12/2026, vault "Promoções no fechamento 20261207".
  // Tabela nova com gatilho sem sobreposição; o código funciona sem ela. Exige a 031 (e a 152 no registro).
  '20261207_153_promocoes_pagamento.sql',
  // 146: reserva do horário ao liberar o contrato (F4a), LOCAL 07/12/2026, vault "Plano fluxo de contratos simplificado 20261201"
  // seção 21. Duas tabelas novas (reserva e controle) com gatilhos de guarda e quatro funções kidmais146_; troca os corpos de
  // kidmais094_ocupacoes (da 131) e kidmais133_ocupacoes_escopo (da 139) com o ramo RESERVA_CONTRATO; tabela vazia = nada muda
  // na agenda. Entra DEPOIS da 153 por ordem de chegada (pelo número fica antes da 147). Exige a 150 no registro.
  '20261207_146_reserva_ao_liberar.sql',
  // 154: promoção como desconto no pacote por data (fase 2), LOCAL 07/12/2026, depois da 146 por ordem de chegada. Três colunas com padrão em empresa_promocoes_pagamento,
  // troca o CHECK de percentuais e o gatilho/função da 153 pelos dela; nenhuma linha muda. Exige, no registro, a 153.
  '20261208_154_promocoes_pacote.sql',
  // 155: sites onde o buffet embute a página pública (iframe), LOCAL 08/12/2026, vault "Plano pagina do buffet no site dele 20261208".
  // Tabela nova (até 3 origens por empresa); o código funciona sem ela (ninguém embute). Exige a 031 (e a 146 no registro).
  '20261208_155_pagina_embutida_origens.sql',
  // 156: área da família, várias festas do mesmo contratante (subfatia 1), LOCAL 08/12/2026, vault "Plano area da familia varias festas
  // 20261208". Em area_familia_sessoes: origem_sessao_id nula, validacao_id nulo só com origem, motivos novos, dois gatilhos novos e o corpo
  // novo da validação de pessoas da 123; nenhuma linha muda. Vem depois da 155 na ordem; exige, no registro, a 154 (e a 123 e a 125 pelo precheck).
  '20261208_156_area_familia_varias_festas.sql',
  // 157: eliminação controlada da importação de contratos por IA (fatia A1), LOCAL 10/12/2026, vault "Importacao por IA em
  // production plano A 20261210". Colunas de eliminação, registro ia_eliminacoes e uma função única; troca as guardas da
  // 055c/064 por versões com o ramo de eliminação; nenhuma linha muda. Exige 055c, 055d, 061 e 064; independe da 118.
  // Vem depois da 156 (área da família) só pela ordem de chegada; não depende dela.
  '20261210_157_importacao_eliminacao.sql',
  // 158: a leitura revisada da importação concluída também é eliminada em 30 dias (fatia A3), LOCAL 10/12/2026, vault
  // "Importacao por IA em production plano A 20261210". Duas funções novas e troca dos corpos da transição e da função única
  // da 157 e do CHECK de eliminação de ia_importacoes; nenhuma linha muda. Exige a 157.
  '20261210_158_importacao_concluida_eliminacao.sql',
  '20261212_159_triagem_oportunidades.sql',
  // 160: autorização do lembrete de aniversário na área da família (fidelidade 3b), LOCAL 13/12/2026, vault
  // "Plano fidelidade 3b lembrete 20261212". Só pelo registro, com autorização de Felipe.
  '20261213_160_lembrete_aniversario.sql',
  // 161: link do contratante por cliente e buffet na área da família (sem data), com trilha de quem gerou/viu/revogou, LOCAL
  // 14/12/2026, vault "Plano area da familia link do cliente 20261214". Só pelo registro, com autorização de Felipe.
  '20261214_161_area_familia_link_cliente.sql',
  // 162: atribuição de anúncios no WhatsApp (anúncio da Meta e clique no site), LOCAL 14/12/2026,
  // docs/MARKETING_ATRIBUICAO_ANUNCIOS.md. Independente da 161. Só pelo registro, com autorização de Felipe.
  '20261215_162_atribuicao_anuncios.sql',
  // 163: kidmais019_ocupa avalia a formalização só do contrato da própria festa (agenda pública lenta), LOCAL 16/12/2026, vault
  // "Agenda publica lenta diagnostico 20261216". Independente da 161 e da 162. Só pelo registro, com autorização de Felipe.
  '20261216_163_ocupa_por_festa.sql',
  // 164: contrato com a página das assinaturas num arquivo só, LOCAL 16/12/2026.
  // Só pelo registro, com autorização de Felipe.
  '20261216_164_contrato_com_assinaturas.sql',
  // 165: ordem fixa das junções nas três funções da formalização (agenda pública lenta, planejamento), LOCAL 16/12/2026, vault
  // "Agenda publica lenta diagnostico 20261216". Independente da 164. Só pelo registro, com autorização de Felipe.
  '20261216_165_ordem_juncoes_formalizacao.sql',
  // 167: equipe da festa (M02-F1), LOCAL 17/12/2026, vault "Plano equipe e fornecedores 20261217". Só tabelas novas.
  // Só pelo registro, com autorização de Felipe.
  '20261217_167_equipe_festa.sql',
  // 168: reservas e convites da equipe (M02-F2), LOCAL 18/12/2026, mesmo plano. Tabelas novas e, em tabelas existentes,
  // quatro gatilhos e uma chave única (escopo e travas em scripts/migration-generico-production.cjs). Só pelo registro, com
  // autorização de Felipe.
  '20261218_168_equipe_convites.sql',
  // 169: regra de equipe por pacote (M02-F1c.1), LOCAL 19/12/2026, mesmo plano. Quatro tabelas novas, a extensão btree_gist
  // (IF NOT EXISTS) e a chave única de apoio (empresa_id, id) em pacotes. Só pelo registro, com autorização de Felipe.
  '20261219_169_equipe_regras.sql',
  // 166: baixa automática do Pix das parcelas pela conta Asaas do buffet (L1), LOCAL 16/12/2026, vault
  // "Plano baixa automatica do Pix das festas 20261216". Classe A. Só pelo registro, com autorização de Felipe. Chegou depois
  // da 169 (ordem de chegada, não a do nome); independente da 167, da 168 e da 169.
  '20261216_166_pix_parcela_provedor.sql',
  // 170: recibo da equipe sugerida (M02-F1c.2), LOCAL 21/12/2026, mesmo plano. Só troca, com o mesmo nome, o CHECK de tipos de
  // festa_equipe_eventos (mais SUGESTAO_APLICADA). Só pelo registro, com autorização de Felipe. Chegou depois da 166 (ordem de
  // chegada); independente dela.
  '20261221_170_equipe_sugestao_aplicada.sql',
  // 172: fornecedores da festa (M02-F6), LOCAL 21/12/2026, vault "Modelo equipe e freelancers 20261217". Só tabelas novas (três),
  // duas funções e dois gatilhos nelas. Só pelo registro, com autorização de Felipe. Segue a 170 no registro.
  '20261221_172_fornecedores_festa.sql',
  // 171: aplicativo do freelancer (M02-F5a), LOCAL 22/12/2026. Cinco tabelas novas vazias (pessoa, link, vínculo, sessão e
  // histórico); nenhuma tabela existente alterada. Só pelo registro, com autorização de Felipe.
  '20261222_171_equipe_app_freelancer.sql',
  '20261222_173_whatsapp_nome.sql',
  // 177: opção do buffet de somar o Pix à vista ao desconto do dia, LOCAL 22/12/2026, vault "Plano Pix somado ao desconto do dia
  // 20261222". Só uma coluna com padrão falso. Só pelo registro, com autorização de Felipe. Segue a 173 no registro.
  '20261222_177_pix_soma_dia.sql',
  // 176: prazo de quitação do Pix parcelado (D-BX-5), LOCAL 22/12/2026, vault "Plano baixa automatica do Pix das festas
  // 20261216". Tabela nova por empresa e coluna anulável em contrato_versoes. Só pelo registro, com autorização de Felipe.
  '20261222_176_prazo_quitacao_pix.sql',
  // 178: cadastro do freelancer pelo aplicativo (M02-F5b), LOCAL 22/12/2026. Três tabelas novas vazias; exige a 171. Só pelo registro; segue a 176.
  '20261222_178_equipe_cadastro_app.sql',
  // 180: histórico de festas e base da nota (M02-F5b), LOCAL 22/12/2026. Três tabelas novas; exige a 168 e a 171. Só pelo registro.
  '20261222_180_equipe_historico_nota.sql',
  // 175: chamada em lote da equipe (tela B, B1a), LOCAL 22/12/2026, vault "Modelo equipe e freelancers 20261217". Coluna nova e
  // restrições das tabelas da 168, uma função e um gatilho. Só pelo registro, com autorização de Felipe. Segue a 180 no registro.
  '20261222_175_equipe_chamada.sql',
  // 181: origem SESSAO_APP no convite da equipe (tela B, B1b), LOCAL 23/12/2026, vault "Modelo equipe e freelancers 20261217". Troca só os
  // dois CHECKs de origem da 168 por versões mais largas. Só pelo registro, com autorização de Felipe. Segue a 175 no registro.
  '20261223_181_equipe_convite_pela_conta.sql',
  // 182: horário da vaga em minuto cheio (tela B, B1b-2), LOCAL 24/12/2026, vault "Modelo equipe e freelancers 20261217". Só um CHECK
  // novo em festa_vagas (da 167). Só pelo registro, com autorização de Felipe. Segue a 181 no registro.
  '20261224_182_equipe_vaga_minuto_exato.sql',
  // 183: excluir a própria conta no aplicativo do freelancer (M02-F5b, melhoria 4), LOCAL 24/12/2026, vault "Proposta excluir conta do
  // freelancer 20261224". equipe_pessoas aceita dados nulos só na conta excluída e dois CHECKs da 171 ficam mais largos. Só pelo
  // registro, com autorização de Felipe. Segue a 182 no registro.
  '20261224_183_equipe_app_excluir_conta.sql',
  // 185: evento da limpeza por prazo dos profissionais sem autor (D-EF-8), LOCAL 25/12/2026, vault "Plano limpeza por prazo da Equipe
  // 20261225". Só festa_equipe_eventos (da 167): usuario_id aceita nulo e um CHECK novo. Só pelo registro, com autorização de Felipe.
  // Segue a 170 no registro.
  '20261225_185_equipe_limpeza_sem_autor.sql',
  // 186: orçamento com 2 ou 3 opções no mesmo link, LOCAL 29/12/2026, vault "Orcamento com opcoes telas e regras 20261229".
  // Só a tabela nova proposta_fechamento_opcoes (com gatilhos próprios). Só pelo registro, com autorização de Felipe. Segue a 151.
  '20261229_186_proposta_opcoes.sql',
  // 187: porta da festa (chegada dos convidados), LOCAL 29/12/2026, vault "Porta da festa plano e telas 20261229". Só três tabelas
  // novas (com gatilhos próprios). Só pelo registro, com autorização de Felipe. Segue a 185. A 186 é do orçamento com opções.
  '20261229_187_porta_festa.sql',
  // 188: pausas e liberações dos lembretes, LOCAL 30/12/2026, vault "Lembretes automaticos plano e telas 20261229". Só duas tabelas novas
  // (com gatilhos próprios). Só pelo registro, com autorização de Felipe. Segue a 187.
  '20261230_188_lembretes_pausas.sql',
  // 189: visita e degustação marcadas pelo cliente, LOCAL 30/12/2026, vault "Visita marcada pelo cliente plano e telas 20261229". Cinco
  // tabelas novas e uma UNIQUE em oportunidades_acoes. Só pelo registro, com autorização de Felipe. Segue a 147. A 188 é dos lembretes.
  '20261230_189_visitas.sql',
  // 190: conferência da contagem da festa e cobrança separada, LOCAL 31/12/2026, vault "Porta da festa plano e telas 20261229". Só uma tabela
  // nova (com gatilhos próprios). Só pelo registro, com autorização de Felipe. Segue a 187.
  '20261231_190_festa_conferencias.sql',
];
// From 013 on each migration has database/checks/<date>_<id>_precheck.sql and _postcheck.sql,
// except these explicit, reviewed shapes (anything else falls back to the default and fails closed):
// - 049–051 and 114 carry their prechecks (and 114 its postcheck) inline (DO $$ ... RAISE) and have no external check files;
// - 052 names its checks with the "financeiro" suffix;
// - 054 needs its immediate backfill between precheck and postcheck;
// - 055a–d, 058, 059, 060, 065, 080, 081 and 082 (WhatsApp atendimento: 065 kept, reserved by staging; the original
//   064/066/067 became 070/071/072, then 073/074/075 on 07/10 (staging took 070, another branch 071), then 076/077/078 on
//   09/10 (staging took 073, 074, 074a and 075), on 10/10 076/077 became 077a/077b while 078 was kept (staging took
//   076 cpf_por_empresa and 077 regras_pagamento_empresa), and on 11/10 077a/077b/078 became 080/081/082 (staging took
//   078 catalogo_buffet_por_empresa and 079 convite_recuperacao_manual; 080–082 stay after every migration of the
//   inventory, in list and file-name order). 080–082 are a provisional local choice, not a coordinated reservation:
//   a number being free in one reading is never a reservation across sessions)
//   carry the precheck inline and have an external postcheck.
const checkFiles = {
  '049': [], '050': [], '051': [], '114': [],
  '052': ['20260927_052_financeiro_precheck.sql', '20260927_052_financeiro_postcheck.sql'],
  '054': ['20260928_054_precheck.sql', '20260928_054_backfill_imediato.sql', '20260928_054_postcheck.sql'],
  '055a': ['20260928_055a_postcheck.sql'], '055b': ['20260928_055b_postcheck.sql'],
  '055c': ['20260928_055c_postcheck.sql'], '055d': ['20260928_055d_postcheck.sql'],
  '058': ['20260929_058_postcheck.sql'],
  '059': ['20261001_059_postcheck.sql'],
  '060': ['20261001_060_postcheck.sql'],
  '065': ['20261004_065_postcheck.sql'],
  '080': ['20261011_080_postcheck.sql'],
  '081': ['20261011_081_postcheck.sql'],
  '082': ['20261011_082_postcheck.sql'],
};
const requiresExplicitAuthorization = ['055a', '055b', '055c', '055d', '056', '057', '058', '059', '060', '061', '062', '063', '064', '065', '066', '067', '068', '069', '070', '071', '072', '073', '074', '074a', '075', '076', '077', '078', '079', '080', '081', '082', '083', '084', '085', '086', '087', '088', '089', '090', '091', '092', '093', '094', '095', '096', '097', '098', '099', '100', '102', '103', '104', '105', '106', '107', '108', '109', '112', '114', '116', '117', '118', '120', '121', '110', '111', '115', '123', '122', '124', '125', '126', '127', '128', '129', '130', '131', '132', '133', '134', '135', '136', '138', '139', '140', '143', '144', '145', '147', '149', '150', '148', '151', '152', '153', '146', '154', '155', '156', '157', '158', '159', '160', '161', '162', '163', '164', '165', '167', '168', '169', '166', '170', '172', '171', '173', '177', '176', '178', '180', '175', '181', '182', '183', '185', '186', '187', '188', '189', '190'];
const idLabel = id => /^\d+$/.test(id) ? String(Number(id)) : id.replace(/^0+/, '');
const requiredChecks = file => {
  const id = file.split('_')[1];
  if (Object.hasOwn(checkFiles, id)) return checkFiles[id];
  return Number.parseInt(id, 10) >= 13 ? ['precheck', 'postcheck'].map(kind => file.split('_').slice(0, 2).join('_') + '_' + kind + '.sql') : [];
};
function inspectInventory(entries, hasCheck) {
  const r = result('migrations');
  // Only this existing rollback is excluded; an arbitrary *_down.sql is not approved.
  const files = entries.filter(x => x !== '20260907_999_crm_core_down.sql').sort();
  const ids = files.map(x => x.split('_')[1]);
  if (ids.filter(x => x === '006a').length !== 1) r.blockers.push('MIGRATION_006A_MISSING');
  if (!hasCheck('20260908_011_pagamentos_postcheck.sql')) r.blockers.push('CHECK_FILE_MISSING_011_postcheck');
  for (const file of approvedFiles.filter(x => x.split('_')[1] !== '006a')) {
    const id = file.split('_')[1];
    if (files.filter(x => x === file).length !== 1 || ids.filter(x => x === id).length !== 1)
      r.blockers.push('MIGRATION_SEQUENCE_INVALID_' + idLabel(id));
  }
  if (files.some(x => !approvedFiles.includes(x))) r.blockers.push('MIGRATION_BASELINE_REVIEW_REQUIRED');
  for (const file of approvedFiles) {
    for (const check of requiredChecks(file)) if (!hasCheck(check)) r.blockers.push('CHECK_FILE_MISSING_' + check.slice(9, -4));
  }
  r.evidence.push({ source: 'code', scope: 'REPOSITORY', status: r.status, migrations: files, latest: files.at(-1), appliedState: 'unknown',
    deliberatelyAbsent: [{ id: '020', reason: 'FOUNDATION_SAAS_SEPARATE_BRANCH_NOT_REQUIRED_BY_CATALOG' }],
    requiresExplicitAuthorization: files.filter(x => requiresExplicitAuthorization.includes(x.split('_')[1])) });
  r.pending.push('014_OLD_POSTCHECK_CAN_FALSE_NEGATIVE_ON_EVOLVED_SCHEMA');
  r.pending.push('055A_D_NOT_APPLIED_REQUIRE_EXPLICIT_AUTHORIZATION');
  r.pending.push('056_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('057_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('058_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('059_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('060_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('061_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('062_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('063_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('064_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('065_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('066_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('067_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('068_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('069_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('070_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('071_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('072_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('073_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  for (const id of ['074', '074A', '075', '076', '077', '078']) r.pending.push(id + '_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  r.pending.push('079_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  for (const id of ['080', '081', '082', '083', '084', '085', '086', '087', '088', '089', '090', '091', '092', '093', '094', '095', '096', '097', '098', '099', '100', '102', '103', '104', '105', '106', '107', '108', '109', '112', '114', '110', '111', '115', '123', '124', '125', '126', '127', '128', '129', '130', '131', '132', '133', '134', '135', '136', '138', '139', '140', '143', '144', '145', '147', '149', '150', '148', '151', '152', '153', '146', '154', '155', '156', '157', '158', '159', '160', '161', '162', '163', '164', '165', '167', '168', '169', '166', '170', '172', '171', '173', '177', '176', '178', '180', '175', '181', '182', '183', '185', '186', '187', '188', '189', '190']) r.pending.push(id + '_NOT_APPLIED_REQUIRES_EXPLICIT_AUTHORIZATION');
  return r;
}
async function check(env, options = {}) {
  const root = path.resolve(import.meta.dirname, '../..');
  const r = inspectInventory(fs.readdirSync(path.join(root, 'database/migrations')),
    file => fs.existsSync(path.join(root, 'database/checks', file)));
  if (options['inspect-db']) {
    try { const data = await readDatabase(env, "SELECT count(*)::int AS count FROM pg_tables WHERE schemaname='public'"); r.evidence.push({ source: 'script', publicTables: Number(data.rows[0].count), appliedState: 'unknown' }); }
    catch { r.unknown.push('OPERATIONAL:MIGRATION_INSPECTION_NOT_VERIFIED'); }
  }
  return r;
}
if (isMain(import.meta.url)) cli('migrations', { 'inspect-db': 'boolean' }, check);
export { check, inspectInventory, approvedFiles, requiredChecks };
