-- Somente leitura. Pré-condições da 146 (reserva do horário ao liberar o contrato, F4a): as mesmas do bloco de abertura da
-- migration, repetidas fora dela para o registro e o genérico recusarem antes do BEGIN. Exige a 130, a 139 e a 150; os corpos
-- de origem da 094 (como a 131 deixou) e da 133 (como a 139 deixou); nada com o nome kidmais146_*.

DO $$
DECLARE item record;
BEGIN
  SET LOCAL search_path = public, pg_catalog;
  SET LOCAL quote_all_identifiers = off;
  IF to_regclass('public.pre_reserva_recebimentos') IS NULL OR to_regclass('public.pre_reserva_aceites') IS NULL
     OR to_regclass('public.pre_reserva_fechamento_titular') IS NULL OR to_regclass('public.pre_reserva_contrato_pedido') IS NULL THEN
    RAISE EXCEPTION '146: exige a 130 (pré-reserva e os índices únicos pre_reserva_fechamento_titular e pre_reserva_contrato_pedido)';
  END IF;
  IF to_regclass('public.empresa_unidades_regime') IS NULL OR to_regprocedure('public.kidmais150_principal_ou_fora(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION '146: exige a 139 e a 150';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.contrato_versoes') AND conname = 'contrato_versoes_contrato_id_id_uk' AND contype = 'u')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.agenda_saloes') AND conname = 'agenda_saloes_empresa_id_uk' AND contype = 'u')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.memberships') AND conname = 'kidmais_043_memberships_empresa_usuario_uk' AND contype = 'u')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.estabelecimentos') AND conname = 'kidmais_043_estabelecimentos_empresa_id_uk' AND contype = 'u') THEN
    RAISE EXCEPTION '146: exige as chaves únicas contrato_versoes(contrato_id, id), agenda_saloes(empresa_id, id), memberships(empresa_id, usuario_id) e estabelecimentos(empresa_id, id)';
  END IF;
  IF to_regprocedure('public.kidmais094_conflito_ocupacao(uuid,date,time,time,uuid,uuid,uuid,uuid)') IS NULL
     OR to_regprocedure('public.kidmais098_salao_elegivel(uuid)') IS NULL
     OR to_regprocedure('public.kidmais062_travar_habilitacao(uuid)') IS NULL
     OR to_regprocedure('public.kidmais062_unidade_agendavel(uuid,uuid)') IS NULL
     OR to_regprocedure('public.kidmais062_bloqueio_aplica(uuid,uuid,uuid,uuid)') IS NULL
     OR to_regprocedure('public.kidmais062_mesmo_recurso(uuid,uuid,uuid,uuid)') IS NULL
     OR to_regprocedure('public.kidmais019_ocupa(uuid)') IS NULL THEN
    RAISE EXCEPTION '146: função de agenda exigida ausente (094, 098, 062 ou 019)';
  END IF;
  IF to_regclass('public.contrato_reservas_horario') IS NOT NULL OR to_regclass('public.contrato_reservas_controle') IS NOT NULL THEN
    RAISE EXCEPTION '146: tabela de reservas já existe';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname LIKE 'kidmais146\_%') OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname LIKE 'kidmais146\_%')
     OR EXISTS (SELECT 1 FROM pg_class WHERE relname LIKE 'kidmais146\_%') OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'kidmais146\_%') THEN
    RAISE EXCEPTION '146: função, gatilho, restrição ou índice kidmais146_* já existe';
  END IF;
  FOR item IN SELECT * FROM (VALUES
      ('kidmais094_ocupacoes(date,date)', '2fd9540c61c1d30bd64e53e912b90799e3cd6ab48d38f04ea82efe3f21385646', 'da 131'),
      ('kidmais133_ocupacoes_escopo(date,date,uuid,uuid)', 'd164f7447f337558a3e4b8974fc5fbb65ad4c438c9d86cb317f09d75828c51d5', 'da 139')
    ) AS esperado(assinatura, hash, origem) LOOP
    IF (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = to_regprocedure('public.' || item.assinatura)) IS DISTINCT FROM item.hash THEN
      RAISE EXCEPTION '146: definição divergente ou ausente da função % (esperada a %)', item.assinatura, item.origem;
    END IF;
  END LOOP;
END $$;
