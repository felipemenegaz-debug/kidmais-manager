-- Precheck da 101 (somente leitura): base presente (013/031) e nenhuma tabela da 101 ainda.
DO $$
BEGIN
  IF to_regclass('public.contrato_versoes') IS NULL OR to_regclass('public.contrato_edicoes') IS NULL
    OR to_regclass('public.validacoes_identidade_cliente') IS NULL OR to_regclass('public.empresas') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contrato_versoes_contrato_id_id_uk') THEN
    RAISE EXCEPTION '101 precheck: base ausente (013/031)';
  END IF;
  IF to_regclass('public.contrato_liberacoes') IS NOT NULL OR to_regclass('public.contrato_acesso_desafios') IS NOT NULL
    OR to_regclass('public.contrato_acesso_envios') IS NOT NULL OR to_regclass('public.contrato_acesso_eventos') IS NOT NULL THEN
    RAISE EXCEPTION '101 precheck: tabelas da 101 já existem';
  END IF;
END $$;
