-- =============================================================================
-- Kidmais Manager / iA.Fest — Migration 163: a ocupação avalia a formalização só do contrato da própria festa
-- Arquivo: 20261216_163_ocupa_por_festa.sql — LOCAL, PREPARADA, não aplicada em staging nem em production.
--
-- Diagnóstico: vault "Agenda publica lenta diagnostico 20261216". No corpo da 019, o EXISTS dos contratos compara com f.id, e o
-- PostgreSQL transforma a subconsulta numa tabela de dispersão (hashed SubPlan): para cada festa não confirmada, avalia
-- kidmais019_formalizacao em TODOS os contratos do sistema. Comparar com o parâmetro (fid) tira a correlação com f, e a
-- formalização só é avaliada no contrato da própria festa. Como a linha de f é sempre a de id = fid, o resultado é o mesmo.
--
-- Troca UM corpo (CREATE OR REPLACE, mesma assinatura, linguagem, volatilidade, search_path, dono e privilégios):
-- kidmais019_ocupa(uuid), com c.fechamento_id=fid no lugar de c.fechamento_id=f.id nas duas ocorrências. Nada mais muda.
-- Nenhuma tabela, linha, gatilho ou GRANT.
--
-- Antecessora no registro: 160, por ordem de aplicação. Independente da 161 e da 162. O corpo anterior é o da 019, conferido pelo hash.
-- Rollback (só cluster descartável): database/rollback/20261216_163_ocupa_por_festa_down.sql.
-- PORTÃO DE DEPLOY: o módulo Festa confere o conjunto de corpos (lib/festas/estrutura-019.ts); um build sem o conjunto 163 responde
-- 503 assim que esta função muda. Só aplicar com o código que aceita os conjuntos 124 e 163 LIVE em TODAS as instâncias (web e
-- worker), com nenhum build anterior vivo, e depois dela nunca voltar a um build sem o conjunto 163. O registro declara o portão por
-- SET LOCAL na mesma transação (--portao-163).
-- =============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public, pg_catalog;
SET LOCAL quote_all_identifiers = off;

DO $$
DECLARE atual text;
BEGIN
  IF current_setting('kidmais.portao_163', true) IS DISTINCT FROM 'codigo-com-conjunto-163-live' THEN
    RAISE EXCEPTION '163: portão de deploy não declarado nesta sessão (código com o conjunto 163 LIVE em todas as instâncias, nenhum build anterior vivo)';
  END IF;
  -- O corpo substituído exatamente como a 019 o deixou (sha256 do pg_get_functiondef sem CR).
  atual := (SELECT encode(sha256(convert_to(replace(pg_get_functiondef(p.oid), chr(13), ''), 'UTF8')), 'hex')
              FROM pg_proc p WHERE p.oid = to_regprocedure('public.kidmais019_ocupa(uuid)'));
  IF atual IS NOT DISTINCT FROM 'a1c9649f72ec05c50a8788b427bdb13a895fbd821ed20d36255f8329b2e638e4' THEN
    RAISE EXCEPTION '163: já aplicada (kidmais019_ocupa(uuid) já tem o corpo da 163)';
  END IF;
  IF atual IS DISTINCT FROM '5ab176bb20ce2a4d9f407f71edd3a8996696bf7fb1eb7e0183312b42de03f67f' THEN
    RAISE EXCEPTION '163: definição divergente ou ausente da função kidmais019_ocupa(uuid) (esperada a da 019)';
  END IF;
END $$;

-- fid (o parâmetro), e não f.id: ver o cabeçalho.
CREATE OR REPLACE FUNCTION public.kidmais019_ocupa(fid uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM fechamentos f WHERE f.id=fid AND f.status<>'CANCELADO'
 AND NOT EXISTS(SELECT 1 FROM contratos c WHERE c.fechamento_id=fid AND c.status='CANCELADO')
 AND (f.status='CONFIRMADO' OR EXISTS(SELECT 1 FROM contratos c JOIN contrato_fluxos cf ON cf.contrato_id=c.id
 WHERE c.fechamento_id=fid AND kidmais019_formalizacao(c.id,cf.versao_vigente_id))));
$$;

COMMIT;
