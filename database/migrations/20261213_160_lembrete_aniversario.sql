-- 160 — Fidelidade 3b: autorização do lembrete de aniversário pela família (plano r4.1, aprovado por Felipe em 13/12/2026).
-- PREPARADA, NÃO APLICADA. Plano: vault "Plano fidelidade 3b lembrete 20261212".
-- A 3b só REGISTRA, MOSTRA e REVOGA a autorização (J-1). Nenhuma consulta de campanha lê esta tabela: as regras de uso
-- (prazo de campanha, saída expressa, 5 anos) são da 3c.
--   1. aniversario_lembrete_autorizacoes: uma linha por adesão, aberta até a família desligar, a equipe registrar o pedido,
--      o vínculo da festa/criança/cadastro se romper ou a data de nascimento ser apagada. Encerrada nunca volta.
--   2. Gatilho BEFORE INSERT (kidmais160_autorizacao_inserir): prova festa → contrato → fechamento da mesma empresa,
--      contratante ativo do mesmo cliente, área aberta (dia do evento + 31, 00:00 em São Paulo), criança do fechamento e
--      do snapshot vigente, cadastro da criança no mesmo grupo (principal final), data de nascimento e pessoa física.
--   3. Gatilho BEFORE UPDATE (kidmais160_autorizacao_encerrar): só aberta → encerrada, uma vez, com o autor e a causa
--      provados; encerrada_em vem do relógio do banco.
--   4. Gatilhos AFTER de encerramento técnico em fechamentos, contratos, festas, aniversariantes, contrato_fluxos e
--      clientes (elo de mescla): encerram as abertas cuja prova falha depois da mudança.
--   5. CHECK de area_familia_eventos.tipo: os 16 da 125 + LEMBRETE_AUTORIZADO e LEMBRETE_DESLIGADO.
-- Eliminação: sem gatilho de DELETE nem função privilegiada; a prova sai pelo procedimento da guarda (docs/lgpd
-- CALENDARIO-DE-ELIMINACOES.md, seção 2, item 8), selecionando pelos dois vínculos. FKs ON DELETE RESTRICT.
-- Antecessora no registro: 159 (ordem da promoção). Exige a 123 e a 125 (conferidas pelo precheck).
-- PORTÃO DE DEPLOY (Astra r1, P1): o gatilho novo em festas muda a assinatura da estrutura de Festa (lib/festas/estrutura-016.ts);
-- um build que não aceita a assinatura da 160 responde 503 no módulo Festa. Só aplicar com o código que a aceita LIVE em todas as
-- instâncias (web e worker), nenhum build anterior vivo; o registro declara isso com --portao-160 e faz, na transação do corpo:
--   SET LOCAL kidmais.portao_160 = 'codigo-com-assinatura-160-live';
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;

DO $$ BEGIN
  IF current_setting('kidmais.portao_160', true) IS DISTINCT FROM 'codigo-com-assinatura-160-live' THEN
    RAISE EXCEPTION '160: portão de deploy não declarado (SET kidmais.portao_160 = ''codigo-com-assinatura-160-live'' só com o código que aceita a assinatura de Festa da 160 LIVE em todas as instâncias)';
  END IF;
  IF to_regclass('public.area_familia_eventos') IS NULL OR to_regclass('public.festa_pessoas') IS NULL
     OR to_regclass('public.contrato_fluxos') IS NULL OR to_regclass('public.memberships') IS NULL
     OR to_regprocedure('public.kidmais_125_evento_pessoas_da_festa()') IS NULL THEN
    RAISE EXCEPTION '160 exige a 123 e a 125.';
  END IF;
  IF to_regclass('public.aniversario_lembrete_autorizacoes') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'kidmais160\_%') THEN
    RAISE EXCEPTION '160 já aplicada.';
  END IF;
END $$;

-- 1. Tabela.
CREATE TABLE public.aniversario_lembrete_autorizacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  cliente_id uuid NOT NULL,
  aniversariante_id uuid NOT NULL,
  aniversariante_cliente_id uuid NOT NULL,
  festa_id uuid NOT NULL,
  contrato_id uuid NOT NULL,
  autorizada_por_pessoa_id uuid NOT NULL,
  aviso_versao text NOT NULL,
  autorizada_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  encerrada_em timestamptz,
  motivo_encerramento text,
  encerrada_por_pessoa_id uuid,
  encerrada_por_usuario_id uuid,
  encerrada_na_festa_id uuid,
  CONSTRAINT kidmais160_autorizacoes_empresa_fk FOREIGN KEY (empresa_id) REFERENCES public.empresas(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais160_autorizacoes_cliente_fk FOREIGN KEY (cliente_id) REFERENCES public.clientes(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais160_autorizacoes_aniversariante_fk FOREIGN KEY (aniversariante_id) REFERENCES public.aniversariantes(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais160_autorizacoes_aniv_cliente_fk FOREIGN KEY (aniversariante_cliente_id) REFERENCES public.clientes(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais160_autorizacoes_festa_fk FOREIGN KEY (festa_id) REFERENCES public.festas(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais160_autorizacoes_contrato_fk FOREIGN KEY (contrato_id) REFERENCES public.contratos(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais160_autorizacoes_pessoa_fk FOREIGN KEY (autorizada_por_pessoa_id) REFERENCES public.festa_pessoas(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais160_autorizacoes_enc_pessoa_fk FOREIGN KEY (encerrada_por_pessoa_id) REFERENCES public.festa_pessoas(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais160_autorizacoes_enc_usuario_fk FOREIGN KEY (encerrada_por_usuario_id) REFERENCES public.usuarios_administrativos(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais160_autorizacoes_enc_festa_fk FOREIGN KEY (encerrada_na_festa_id) REFERENCES public.festas(id) ON DELETE RESTRICT,
  CONSTRAINT kidmais160_autorizacoes_aviso_check CHECK (aviso_versao ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9]{1,30}$'),
  CONSTRAINT kidmais160_autorizacoes_encerramento_check CHECK (
    (encerrada_em IS NULL AND motivo_encerramento IS NULL AND encerrada_por_pessoa_id IS NULL
      AND encerrada_por_usuario_id IS NULL AND encerrada_na_festa_id IS NULL)
    OR (encerrada_em IS NOT NULL AND encerrada_em >= autorizada_em AND (
      (motivo_encerramento = 'FAMILIA' AND encerrada_por_pessoa_id IS NOT NULL AND encerrada_na_festa_id IS NOT NULL
        AND encerrada_por_usuario_id IS NULL)
      OR (motivo_encerramento = 'EQUIPE_A_PEDIDO' AND encerrada_por_usuario_id IS NOT NULL
        AND encerrada_por_pessoa_id IS NULL AND encerrada_na_festa_id IS NULL)
      OR (motivo_encerramento IN ('VINCULO_ROMPIDO', 'DATA_APAGADA') AND encerrada_por_pessoa_id IS NULL
        AND encerrada_por_usuario_id IS NULL AND encerrada_na_festa_id IS NULL))))
);
CREATE UNIQUE INDEX kidmais160_autorizacoes_aberta_idx ON public.aniversario_lembrete_autorizacoes (empresa_id, aniversariante_id)
  WHERE encerrada_em IS NULL;
CREATE INDEX kidmais160_autorizacoes_cliente_idx ON public.aniversario_lembrete_autorizacoes (empresa_id, cliente_id);
CREATE INDEX kidmais160_autorizacoes_aniv_cliente_idx ON public.aniversario_lembrete_autorizacoes (empresa_id, aniversariante_cliente_id);
CREATE INDEX kidmais160_autorizacoes_contrato_idx ON public.aniversario_lembrete_autorizacoes (contrato_id) WHERE encerrada_em IS NULL;
CREATE INDEX kidmais160_autorizacoes_festa_idx ON public.aniversario_lembrete_autorizacoes (festa_id) WHERE encerrada_em IS NULL;

-- 2. Provas.
-- Área aberta no instante: antes de 00:00 (São Paulo) do dia do evento + 31 (o mesmo SQL de SQL_FECHAMENTO_AREA).
CREATE FUNCTION public.kidmais160_area_aberta(p_data_evento date, p_instante timestamptz) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = public, pg_catalog AS $f$
  SELECT p_data_evento IS NOT NULL AND p_instante < (((p_data_evento + 31)::timestamp) AT TIME ZONE 'America/Sao_Paulo')
$f$;

-- Principal final do cadastro dentro da empresa (a regra de lib/guarda/marcos.ts): sobe só por MESCLADO, trava cada elo
-- FOR SHARE; ciclo, outro tenant, cadastro ausente ou cadeia interrompida (MESCLADO sem principal) dão NULL.
CREATE FUNCTION public.kidmais160_principal_final(p_empresa uuid, p_cliente uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
DECLARE
  atual uuid := p_cliente;
  caminho uuid[] := ARRAY[]::uuid[];
  elo record;
BEGIN
  IF p_empresa IS NULL OR p_cliente IS NULL THEN
    RETURN NULL;
  END IF;
  LOOP
    IF atual = ANY (caminho) THEN
      RETURN NULL;
    END IF;
    caminho := caminho || atual;
    SELECT c.empresa_id, c.status, c.cliente_principal_id INTO elo FROM clientes c WHERE c.id = atual FOR SHARE;
    IF NOT FOUND OR elo.empresa_id IS DISTINCT FROM p_empresa THEN
      RETURN NULL;
    END IF;
    IF elo.status IS DISTINCT FROM 'MESCLADO' THEN
      RETURN atual;
    END IF;
    IF elo.cliente_principal_id IS NULL THEN
      RETURN NULL;
    END IF;
    atual := elo.cliente_principal_id;
  END LOOP;
END $f$;

-- Criança exibida no contrato: o id do aniversariante no snapshot da versão vigente (NULL sem fluxo, sem versão ou sem id).
CREATE FUNCTION public.kidmais160_crianca_exibida(p_contrato uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
DECLARE
  vigente uuid;
  texto text;
BEGIN
  SELECT f.versao_vigente_id INTO vigente FROM contrato_fluxos f WHERE f.contrato_id = p_contrato FOR SHARE;
  IF vigente IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT v.snapshot -> 'aniversariante' ->> 'id' INTO texto FROM contrato_versoes v
   WHERE v.id = vigente AND v.contrato_id = p_contrato FOR SHARE;
  IF texto IS NULL OR texto !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN NULL;
  END IF;
  RETURN texto::uuid;
END $f$;

-- Vínculo da adesão: devolve o código da primeira prova que falha agora, ou NULL se tudo confere. Trava FOR SHARE.
CREATE FUNCTION public.kidmais160_vinculo_falha(p_empresa uuid, p_cliente uuid, p_aniversariante uuid,
  p_aniversariante_cliente uuid, p_festa uuid, p_contrato uuid) RETURNS text
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
DECLARE
  fe_row record;
  cliente_crianca uuid;
  principal_cliente uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM festas f WHERE f.id = p_festa AND f.contrato_id = p_contrato AND f.invalidada_em IS NULL FOR SHARE) THEN
    RETURN 'FESTA';
  END IF;
  SELECT fe.empresa_id, fe.cliente_id, fe.aniversariante_id INTO fe_row
    FROM contratos c JOIN fechamentos fe ON fe.id = c.fechamento_id
   WHERE c.id = p_contrato AND c.status IS DISTINCT FROM 'CANCELADO'
   FOR SHARE OF c, fe;
  IF NOT FOUND THEN
    RETURN 'CONTRATO';
  END IF;
  IF fe_row.empresa_id IS DISTINCT FROM p_empresa THEN
    RETURN 'EMPRESA';
  END IF;
  IF fe_row.cliente_id IS DISTINCT FROM p_cliente THEN
    RETURN 'CLIENTE';
  END IF;
  IF fe_row.aniversariante_id IS DISTINCT FROM p_aniversariante THEN
    RETURN 'CRIANCA_FECHAMENTO';
  END IF;
  IF public.kidmais160_crianca_exibida(p_contrato) IS DISTINCT FROM p_aniversariante THEN
    RETURN 'CRIANCA_EXIBIDA';
  END IF;
  SELECT a.cliente_id INTO cliente_crianca FROM aniversariantes a WHERE a.id = p_aniversariante FOR SHARE;
  IF cliente_crianca IS NULL OR cliente_crianca IS DISTINCT FROM p_aniversariante_cliente THEN
    RETURN 'CADASTRO_CRIANCA';
  END IF;
  principal_cliente := public.kidmais160_principal_final(p_empresa, p_cliente);
  IF principal_cliente IS NULL
     OR public.kidmais160_principal_final(p_empresa, p_aniversariante_cliente) IS DISTINCT FROM principal_cliente THEN
    RETURN 'GRUPO';
  END IF;
  RETURN NULL;
END $f$;

-- 3. INSERT: nasce aberta, com o relógio do banco e todas as provas.
CREATE FUNCTION public.kidmais160_autorizacao_inserir() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
DECLARE
  falha text;
  data_evento date;
  nascimento date;
  tipo text;
BEGIN
  IF NEW.encerrada_em IS NOT NULL OR NEW.motivo_encerramento IS NOT NULL OR NEW.encerrada_por_pessoa_id IS NOT NULL
     OR NEW.encerrada_por_usuario_id IS NOT NULL OR NEW.encerrada_na_festa_id IS NOT NULL THEN
    RAISE EXCEPTION '160: a autorização nasce aberta' USING ERRCODE = '23514';
  END IF;
  NEW.autorizada_em := clock_timestamp();
  falha := public.kidmais160_vinculo_falha(NEW.empresa_id, NEW.cliente_id, NEW.aniversariante_id,
    NEW.aniversariante_cliente_id, NEW.festa_id, NEW.contrato_id);
  IF falha IS NOT NULL THEN
    RAISE EXCEPTION '160: vínculo da autorização não confere (%)', falha USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM festa_pessoas p WHERE p.id = NEW.autorizada_por_pessoa_id AND p.festa_id = NEW.festa_id
                  AND p.empresa_id = NEW.empresa_id AND p.papel = 'CONTRATANTE' AND p.removido_em IS NULL
                  AND p.cliente_id = NEW.cliente_id FOR SHARE) THEN
    RAISE EXCEPTION '160: só o contratante ativo da festa autoriza' USING ERRCODE = '23514';
  END IF;
  SELECT fe.data_evento INTO data_evento FROM contratos c JOIN fechamentos fe ON fe.id = c.fechamento_id WHERE c.id = NEW.contrato_id;
  IF NOT public.kidmais160_area_aberta(data_evento, NEW.autorizada_em) THEN
    RAISE EXCEPTION '160: a área da festa está fechada' USING ERRCODE = '23514';
  END IF;
  SELECT a.data_nascimento INTO nascimento FROM aniversariantes a WHERE a.id = NEW.aniversariante_id;
  IF nascimento IS NULL THEN
    RAISE EXCEPTION '160: a criança não tem data de nascimento' USING ERRCODE = '23514';
  END IF;
  SELECT c.tipo_pessoa INTO tipo FROM clientes c WHERE c.id = NEW.cliente_id;
  IF tipo IS NOT DISTINCT FROM 'PJ' THEN
    RAISE EXCEPTION '160: cliente pessoa jurídica não autoriza lembrete' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER kidmais160_autorizacoes_inserir_trg BEFORE INSERT ON public.aniversario_lembrete_autorizacoes
  FOR EACH ROW EXECUTE FUNCTION public.kidmais160_autorizacao_inserir();

-- 4. UPDATE: só aberta → encerrada, uma vez, com autor e causa provados.
CREATE FUNCTION public.kidmais160_autorizacao_encerrar() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
DECLARE
  principal uuid;
  fe_row record;
  nascimento date;
BEGIN
  IF OLD.encerrada_em IS NOT NULL THEN
    RAISE EXCEPTION '160: autorização encerrada não muda' USING ERRCODE = '23514';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.empresa_id IS DISTINCT FROM OLD.empresa_id OR NEW.cliente_id IS DISTINCT FROM OLD.cliente_id
     OR NEW.aniversariante_id IS DISTINCT FROM OLD.aniversariante_id
     OR NEW.aniversariante_cliente_id IS DISTINCT FROM OLD.aniversariante_cliente_id
     OR NEW.festa_id IS DISTINCT FROM OLD.festa_id OR NEW.contrato_id IS DISTINCT FROM OLD.contrato_id
     OR NEW.autorizada_por_pessoa_id IS DISTINCT FROM OLD.autorizada_por_pessoa_id
     OR NEW.aviso_versao IS DISTINCT FROM OLD.aviso_versao OR NEW.autorizada_em IS DISTINCT FROM OLD.autorizada_em THEN
    RAISE EXCEPTION '160: só o encerramento muda a autorização' USING ERRCODE = '23514';
  END IF;
  IF NEW.motivo_encerramento IS NULL THEN
    RAISE EXCEPTION '160: o encerramento exige o motivo' USING ERRCODE = '23514';
  END IF;
  NEW.encerrada_em := clock_timestamp();

  IF NEW.motivo_encerramento = 'FAMILIA' THEN
    IF NEW.encerrada_por_usuario_id IS NOT NULL OR NEW.encerrada_na_festa_id IS NULL OR NEW.encerrada_por_pessoa_id IS NULL THEN
      RAISE EXCEPTION '160: a família desliga numa festa, pela pessoa' USING ERRCODE = '23514';
    END IF;
    SELECT fe.empresa_id, fe.cliente_id, fe.aniversariante_id, fe.data_evento, c.id AS contrato_id INTO fe_row
      FROM festas f JOIN contratos c ON c.id = f.contrato_id JOIN fechamentos fe ON fe.id = c.fechamento_id
     WHERE f.id = NEW.encerrada_na_festa_id AND f.invalidada_em IS NULL AND c.status IS DISTINCT FROM 'CANCELADO'
     FOR SHARE OF f, c, fe;
    IF NOT FOUND OR fe_row.empresa_id IS DISTINCT FROM NEW.empresa_id THEN
      RAISE EXCEPTION '160: festa do desligamento inválida ou de outra empresa' USING ERRCODE = '23514';
    END IF;
    IF NOT public.kidmais160_area_aberta(fe_row.data_evento, NEW.encerrada_em) THEN
      RAISE EXCEPTION '160: a área da festa do desligamento está fechada' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM festa_pessoas p WHERE p.id = NEW.encerrada_por_pessoa_id AND p.festa_id = NEW.encerrada_na_festa_id
                    AND p.empresa_id = NEW.empresa_id AND p.papel = 'CONTRATANTE' AND p.removido_em IS NULL
                    AND p.cliente_id = fe_row.cliente_id FOR SHARE) THEN
      RAISE EXCEPTION '160: só o contratante ativo da festa desliga' USING ERRCODE = '23514';
    END IF;
    principal := public.kidmais160_principal_final(NEW.empresa_id, NEW.cliente_id);
    IF principal IS NULL OR public.kidmais160_principal_final(NEW.empresa_id, fe_row.cliente_id) IS DISTINCT FROM principal THEN
      RAISE EXCEPTION '160: a festa do desligamento é de outro grupo de cadastro' USING ERRCODE = '23514';
    END IF;
    IF fe_row.aniversariante_id IS DISTINCT FROM NEW.aniversariante_id
       OR public.kidmais160_crianca_exibida(fe_row.contrato_id) IS DISTINCT FROM NEW.aniversariante_id THEN
      RAISE EXCEPTION '160: a festa do desligamento exibe outra criança' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.motivo_encerramento = 'EQUIPE_A_PEDIDO' THEN
    IF NEW.encerrada_por_usuario_id IS NULL OR NEW.encerrada_por_pessoa_id IS NOT NULL OR NEW.encerrada_na_festa_id IS NOT NULL THEN
      RAISE EXCEPTION '160: o pedido registrado pela equipe exige só o usuário' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM usuarios_administrativos u JOIN memberships m ON m.usuario_id = u.id
                    WHERE u.id = NEW.encerrada_por_usuario_id AND u.ativo AND m.empresa_id = NEW.empresa_id
                      AND m.status = 'ATIVA' AND m.revogado_em IS NULL
                      AND m.vigente_desde <= NEW.encerrada_em
                      AND (m.vigente_ate IS NULL OR m.vigente_ate > NEW.encerrada_em)
                    FOR SHARE OF u, m) THEN
      RAISE EXCEPTION '160: usuário sem vínculo ativo com a empresa' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.motivo_encerramento = 'DATA_APAGADA' THEN
    IF NEW.encerrada_por_usuario_id IS NOT NULL OR NEW.encerrada_por_pessoa_id IS NOT NULL OR NEW.encerrada_na_festa_id IS NOT NULL THEN
      RAISE EXCEPTION '160: encerramento técnico não tem autor' USING ERRCODE = '23514';
    END IF;
    SELECT a.data_nascimento INTO nascimento FROM aniversariantes a WHERE a.id = NEW.aniversariante_id FOR SHARE;
    IF nascimento IS NOT NULL THEN
      RAISE EXCEPTION '160: a data de nascimento não foi apagada' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.motivo_encerramento = 'VINCULO_ROMPIDO' THEN
    IF NEW.encerrada_por_usuario_id IS NOT NULL OR NEW.encerrada_por_pessoa_id IS NOT NULL OR NEW.encerrada_na_festa_id IS NOT NULL THEN
      RAISE EXCEPTION '160: encerramento técnico não tem autor' USING ERRCODE = '23514';
    END IF;
    IF public.kidmais160_vinculo_falha(NEW.empresa_id, NEW.cliente_id, NEW.aniversariante_id, NEW.aniversariante_cliente_id,
         NEW.festa_id, NEW.contrato_id) IS NULL THEN
      RAISE EXCEPTION '160: o vínculo da autorização continua íntegro' USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION '160: motivo de encerramento desconhecido' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER kidmais160_autorizacoes_encerrar_trg BEFORE UPDATE ON public.aniversario_lembrete_autorizacoes
  FOR EACH ROW EXECUTE FUNCTION public.kidmais160_autorizacao_encerrar();

-- 5. Encerramento técnico: revalida as abertas tocadas pela mudança (na mesma transação, depois dela).
CREATE FUNCTION public.kidmais160_revalidar(p_ids uuid[]) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
DECLARE
  a record;
  nascimento date;
BEGIN
  FOR a IN SELECT * FROM aniversario_lembrete_autorizacoes WHERE id = ANY (p_ids) AND encerrada_em IS NULL ORDER BY id FOR UPDATE LOOP
    IF public.kidmais160_vinculo_falha(a.empresa_id, a.cliente_id, a.aniversariante_id, a.aniversariante_cliente_id,
         a.festa_id, a.contrato_id) IS NOT NULL THEN
      UPDATE aniversario_lembrete_autorizacoes SET motivo_encerramento = 'VINCULO_ROMPIDO', encerrada_em = clock_timestamp()
       WHERE id = a.id;
    ELSE
      SELECT an.data_nascimento INTO nascimento FROM aniversariantes an WHERE an.id = a.aniversariante_id;
      IF nascimento IS NULL THEN
        UPDATE aniversario_lembrete_autorizacoes SET motivo_encerramento = 'DATA_APAGADA', encerrada_em = clock_timestamp()
         WHERE id = a.id;
      END IF;
    END IF;
  END LOOP;
END $f$;

CREATE FUNCTION public.kidmais160_encerramento_tecnico() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_catalog AS $f$
DECLARE
  ids uuid[];
  empresa uuid;
BEGIN
  IF TG_TABLE_NAME = 'fechamentos' THEN
    SELECT array_agg(a.id) INTO ids FROM aniversario_lembrete_autorizacoes a JOIN contratos c ON c.id = a.contrato_id
     WHERE c.fechamento_id = NEW.id AND a.encerrada_em IS NULL;
  ELSIF TG_TABLE_NAME = 'contratos' THEN
    SELECT array_agg(a.id) INTO ids FROM aniversario_lembrete_autorizacoes a WHERE a.contrato_id = NEW.id AND a.encerrada_em IS NULL;
  ELSIF TG_TABLE_NAME = 'festas' THEN
    SELECT array_agg(a.id) INTO ids FROM aniversario_lembrete_autorizacoes a WHERE a.festa_id = NEW.id AND a.encerrada_em IS NULL;
  ELSIF TG_TABLE_NAME = 'aniversariantes' THEN
    SELECT array_agg(a.id) INTO ids FROM aniversario_lembrete_autorizacoes a WHERE a.aniversariante_id = NEW.id AND a.encerrada_em IS NULL;
  ELSIF TG_TABLE_NAME = 'contrato_fluxos' THEN
    IF TG_OP = 'DELETE' THEN
      SELECT array_agg(a.id) INTO ids FROM aniversario_lembrete_autorizacoes a WHERE a.contrato_id = OLD.contrato_id AND a.encerrada_em IS NULL;
    ELSE
      SELECT array_agg(a.id) INTO ids FROM aniversario_lembrete_autorizacoes a
       WHERE a.contrato_id IN (OLD.contrato_id, NEW.contrato_id) AND a.encerrada_em IS NULL;
    END IF;
  ELSIF TG_TABLE_NAME = 'clientes' THEN
    -- Um elo de mescla mudou: revalida as abertas da empresa (as duas pontas são recalculadas pela cadeia inteira).
    empresa := COALESCE(NEW.empresa_id, OLD.empresa_id);
    SELECT array_agg(a.id) INTO ids FROM aniversario_lembrete_autorizacoes a
     WHERE a.empresa_id IN (empresa, OLD.empresa_id) AND a.encerrada_em IS NULL;
  END IF;
  IF ids IS NOT NULL THEN
    PERFORM public.kidmais160_revalidar(ids);
  END IF;
  RETURN NULL;
END $f$;

CREATE TRIGGER kidmais160_fechamentos_trg AFTER UPDATE OF aniversariante_id, cliente_id, empresa_id ON public.fechamentos
  FOR EACH ROW WHEN (OLD.aniversariante_id IS DISTINCT FROM NEW.aniversariante_id OR OLD.cliente_id IS DISTINCT FROM NEW.cliente_id
    OR OLD.empresa_id IS DISTINCT FROM NEW.empresa_id)
  EXECUTE FUNCTION public.kidmais160_encerramento_tecnico();
CREATE TRIGGER kidmais160_contratos_trg AFTER UPDATE OF status, fechamento_id ON public.contratos
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.fechamento_id IS DISTINCT FROM NEW.fechamento_id)
  EXECUTE FUNCTION public.kidmais160_encerramento_tecnico();
CREATE TRIGGER kidmais160_festas_trg AFTER UPDATE OF invalidada_em, contrato_id ON public.festas
  FOR EACH ROW WHEN (OLD.invalidada_em IS DISTINCT FROM NEW.invalidada_em OR OLD.contrato_id IS DISTINCT FROM NEW.contrato_id)
  EXECUTE FUNCTION public.kidmais160_encerramento_tecnico();
CREATE TRIGGER kidmais160_aniversariantes_trg AFTER UPDATE OF cliente_id, data_nascimento ON public.aniversariantes
  FOR EACH ROW WHEN (OLD.cliente_id IS DISTINCT FROM NEW.cliente_id OR (OLD.data_nascimento IS NOT NULL AND NEW.data_nascimento IS NULL))
  EXECUTE FUNCTION public.kidmais160_encerramento_tecnico();
CREATE TRIGGER kidmais160_contrato_fluxos_trg AFTER UPDATE OF versao_vigente_id, contrato_id ON public.contrato_fluxos
  FOR EACH ROW WHEN (OLD.versao_vigente_id IS DISTINCT FROM NEW.versao_vigente_id OR OLD.contrato_id IS DISTINCT FROM NEW.contrato_id)
  EXECUTE FUNCTION public.kidmais160_encerramento_tecnico();
CREATE TRIGGER kidmais160_contrato_fluxos_apagar_trg AFTER DELETE ON public.contrato_fluxos
  FOR EACH ROW EXECUTE FUNCTION public.kidmais160_encerramento_tecnico();
CREATE TRIGGER kidmais160_clientes_trg AFTER UPDATE OF status, cliente_principal_id, empresa_id ON public.clientes
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.cliente_principal_id IS DISTINCT FROM NEW.cliente_principal_id
    OR OLD.empresa_id IS DISTINCT FROM NEW.empresa_id)
  EXECUTE FUNCTION public.kidmais160_encerramento_tecnico();

-- 6. Eventos da área: os 16 tipos da 125 + os dois do lembrete.
ALTER TABLE public.area_familia_eventos DROP CONSTRAINT area_familia_eventos_tipo_check;
ALTER TABLE public.area_familia_eventos ADD CONSTRAINT area_familia_eventos_tipo_check CHECK (tipo IN (
  'LINK_GERADO', 'LINK_REVOGADO', 'ENTRADA', 'SAIR', 'SAIR_DE_TODOS', 'BUFFET_DESCONECTOU',
  'PESSOA_CADASTRADA', 'PESSOA_REMOVIDA', 'CONTATO_ALTERADO', 'SESSOES_DERRUBADAS',
  'AVISO_PAGAMENTO', 'AVISO_PAGAMENTO_TRATADO', 'PENDENCIA_FEITA', 'PENDENCIA_DEVOLVIDA', 'PENDENCIA_VISIBILIDADE', 'AVISO_FIXO',
  'LEMBRETE_AUTORIZADO', 'LEMBRETE_DESLIGADO'));
COMMIT;
