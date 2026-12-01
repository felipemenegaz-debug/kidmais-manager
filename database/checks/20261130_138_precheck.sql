-- Somente leitura. A 138 exige empresas, usuarios_administrativos e estabelecimentos, e os nomes que ela cria precisam estar
-- livres: a tabela, a função e o nome físico da PK (kidmais_138_pk, que vira restrição e índice). Plano §10.3: não lê
-- estabelecimentos (nenhuma contagem aqui); §10.4: colisão do nome da PK é divergência antes da reserva. A colisão física é
-- só em public (to_regclass: índice ou relação homônima); uma PK com o mesmo nome em outro schema não impede a 138.
DO $$
BEGIN
  IF to_regclass('public.empresas') IS NULL OR to_regclass('public.usuarios_administrativos') IS NULL
     OR to_regclass('public.estabelecimentos') IS NULL THEN
    RAISE EXCEPTION '138 requer empresas, usuarios_administrativos e estabelecimentos';
  END IF;
  IF to_regclass('public.empresa_unidades_liberacao') IS NOT NULL OR to_regprocedure('public.kidmais_138_guarda()') IS NOT NULL THEN
    RAISE EXCEPTION '138 já presente';
  END IF;
  IF to_regclass('public.kidmais_138_pk') IS NOT NULL THEN
    RAISE EXCEPTION '138: o nome kidmais_138_pk já está em uso';
  END IF;
END $$;
