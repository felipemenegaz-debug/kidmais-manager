-- Somente leitura. O registro só instala a 160 sobre a 123 e a 125 com o CHECK de area_familia_eventos.tipo exato da 125,
-- com as colunas que as provas da 160 leem e sem objetos da 160.
DO $$
DECLARE
  item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.area_familia_eventos') IS NULL OR to_regclass('public.festa_pessoas') IS NULL
     OR to_regclass('public.contrato_fluxos') IS NULL OR to_regclass('public.contrato_versoes') IS NULL
     OR to_regclass('public.memberships') IS NULL OR to_regclass('public.usuarios_administrativos') IS NULL
     OR to_regprocedure('public.kidmais_125_evento_pessoas_da_festa()') IS NULL THEN
    RAISE EXCEPTION '160 requer a 123 e a 125';
  END IF;
  IF to_regclass('public.aniversario_lembrete_autorizacoes') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'kidmais160\_%')
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais160\_%') THEN
    RAISE EXCEPTION '160 já presente ou divergente';
  END IF;
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
       WHERE conrelid = 'public.area_familia_eventos'::regclass AND conname = 'area_familia_eventos_tipo_check' AND convalidated)
     IS DISTINCT FROM 'CHECK ((tipo = ANY (ARRAY[''LINK_GERADO''::text, ''LINK_REVOGADO''::text, ''ENTRADA''::text, ''SAIR''::text, ''SAIR_DE_TODOS''::text, ''BUFFET_DESCONECTOU''::text, ''PESSOA_CADASTRADA''::text, ''PESSOA_REMOVIDA''::text, ''CONTATO_ALTERADO''::text, ''SESSOES_DERRUBADAS''::text, ''AVISO_PAGAMENTO''::text, ''AVISO_PAGAMENTO_TRATADO''::text, ''PENDENCIA_FEITA''::text, ''PENDENCIA_DEVOLVIDA''::text, ''PENDENCIA_VISIBILIDADE''::text, ''AVISO_FIXO''::text])))' THEN
    RAISE EXCEPTION '160: CHECK de area_familia_eventos.tipo fora do formato da 125';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('festas', 'contrato_id'), ('festas', 'invalidada_em'), ('contratos', 'fechamento_id'), ('contratos', 'status'),
      ('fechamentos', 'empresa_id'), ('fechamentos', 'cliente_id'), ('fechamentos', 'aniversariante_id'), ('fechamentos', 'data_evento'),
      ('contrato_fluxos', 'contrato_id'), ('contrato_fluxos', 'versao_vigente_id'), ('contrato_versoes', 'contrato_id'),
      ('contrato_versoes', 'snapshot'), ('aniversariantes', 'cliente_id'), ('aniversariantes', 'data_nascimento'),
      ('clientes', 'empresa_id'), ('clientes', 'status'), ('clientes', 'cliente_principal_id'), ('clientes', 'tipo_pessoa'),
      ('festa_pessoas', 'festa_id'), ('festa_pessoas', 'empresa_id'), ('festa_pessoas', 'papel'), ('festa_pessoas', 'cliente_id'),
      ('festa_pessoas', 'removido_em'), ('usuarios_administrativos', 'ativo'), ('memberships', 'empresa_id'),
      ('memberships', 'usuario_id'), ('memberships', 'status'), ('memberships', 'vigente_desde'), ('memberships', 'vigente_ate'),
      ('memberships', 'revogado_em')
    ) AS esperado(tabela, coluna) LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = item.tabela
                    AND column_name = item.coluna) THEN
      RAISE EXCEPTION '160: coluna %.% ausente', item.tabela, item.coluna;
    END IF;
  END LOOP;
END $$;
