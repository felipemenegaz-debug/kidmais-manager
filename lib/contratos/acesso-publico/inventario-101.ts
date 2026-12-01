/**
 * Contrato estrutural e SEMÂNTICO da migration 101 — fonte única do detector da aplicação (`acessoPublicoInstalado`) e
 * do postcheck operacional (`database/checks/20261025_101_postcheck.sql`, gerado de `postcheck101Sql()` e conferido por
 * teste).
 *
 * As definições vêm da função da própria 101 `public.kidmais101_definicoes()`, cujo corpo é exatamente
 * `DEFINICOES_CORPO` (conferido contra a migration por teste). Ela roda com `search_path = pg_catalog, public, pg_temp`
 * FIXO na própria função: o deparse do catálogo sai sem qualificar o que está em `public` e qualifica qualquer outra
 * coisa — sem substituição textual, então literais e identificadores entre aspas ficam intactos. Antes de usá-la, o
 * detector confere a PRÓPRIA função direto no catálogo (âncora: corpo, resultado, linguagem, volatilidade, SECURITY
 * DEFINER, STRICT e configuração), sem depender dela.
 *
 * Para cada objeto da 101 compara a definição exata:
 * - tabela: tipo de relação, persistência, RLS ligada/forçada e REPLICA IDENTITY (as quatro sem RLS);
 * - coluna: tipo, COLLATE fora do padrão, NOT NULL e DEFAULT;
 * - constraint: tipo + pg_get_constraintdef (CHECK, FK com alvo/ações, UNIQUE, DEFERRABLE) e validação;
 * - índice: pg_get_indexdef (colunas, método, unicidade, predicado) e validade;
 * - gatilho: pg_get_triggerdef (momento, eventos, UPDATE OF, WHEN, função) e estado habilitado;
 * - regra (pg_rewrite) e política (pg_policy) nas quatro tabelas: nenhuma prevista — qualquer uma é "inesperado";
 * - função kidmais101_*: MD5 do corpo (sem CR e sem espaços nas pontas), resultado, linguagem, volatilidade,
 *   SECURITY DEFINER, STRICT e configuração (search_path).
 * Gatilhos internos das FKs só precisam estar habilitados (seus nomes trazem OID). Fora do contrato, declarados: dono
 * das funções/tabelas (varia por ambiente), event triggers globais e o que está fora das quatro tabelas e das funções
 * e gatilhos kidmais101_*. Restrições NOT NULL do catálogo (tipo 'n', só PostgreSQL 18) ficam fora — o NOT NULL já está
 * na definição da coluna.
 *
 * `DEFINICOES_101` é gerado do catálogo de um banco com a 101 íntegra (ambientes-locais/inventario-101-gerar.mjs).
 */

export const TABELAS_INVENTARIO_101 = ['contrato_liberacoes', 'contrato_acesso_desafios', 'contrato_acesso_envios', 'contrato_acesso_eventos'] as const;

/** Definição de uma função kidmais101_* (a mesma expressão no corpo da função e na âncora). Alias `p` e `l`. */
const EXPR_FUNCAO = `pg_catalog.md5(pg_catalog.regexp_replace(pg_catalog.replace(p.prosrc, pg_catalog.chr(13), ''), '^\\s+|\\s+$', '', 'g'))
      || ' ' || pg_catalog.pg_get_function_result(p.oid) || ' ' || l.lanname || ' ' || p.provolatile::text || ' secdef=' || p.prosecdef::text
      || ' strict=' || p.proisstrict::text || ' ' || coalesce(pg_catalog.array_to_string(p.proconfig, ','), '')`;

/** Corpo de `public.kidmais101_definicoes()` na migration (texto exato entre os `$$`). */
export const DEFINICOES_CORPO = `
  WITH t AS (
    SELECT c.oid, c.relname::text AS relname, c.relkind, c.relpersistence, c.relrowsecurity, c.relforcerowsecurity, c.relreplident
      FROM pg_catalog.pg_class c
     WHERE c.relnamespace = 'public'::regnamespace
       AND c.relname IN ('contrato_liberacoes', 'contrato_acesso_desafios', 'contrato_acesso_envios', 'contrato_acesso_eventos'))
  SELECT 'tabela'::text, t.relname, 'kind=' || t.relkind::text || ' persist=' || t.relpersistence::text || ' rls=' || t.relrowsecurity::text
      || ' force=' || t.relforcerowsecurity::text || ' replica=' || t.relreplident::text
    FROM t
  UNION ALL SELECT 'coluna', t.relname || '.' || a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod)
      || CASE WHEN a.attcollation <> 0 AND a.attcollation <> ty.typcollation THEN ' COLLATE ' || co.collname::text ELSE '' END
      || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END || coalesce(' DEFAULT ' || pg_catalog.pg_get_expr(ad.adbin, ad.adrelid), '')
    FROM t JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
    JOIN pg_catalog.pg_type ty ON ty.oid = a.atttypid
    LEFT JOIN pg_catalog.pg_collation co ON co.oid = a.attcollation
    LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid = t.oid AND ad.adnum = a.attnum
  UNION ALL SELECT 'constraint', t.relname || '.' || k.conname, k.contype::text || ' ' || pg_catalog.pg_get_constraintdef(k.oid)
      || CASE WHEN k.convalidated THEN '' ELSE ' NAO_VALIDADA' END
    FROM t JOIN pg_catalog.pg_constraint k ON k.conrelid = t.oid WHERE k.contype <> 'n'
  UNION ALL SELECT 'indice', t.relname || '.' || x.relname, pg_catalog.pg_get_indexdef(i.indexrelid)
      || CASE WHEN i.indisvalid AND i.indisready THEN '' ELSE ' INVALIDO' END
    FROM t JOIN pg_catalog.pg_index i ON i.indrelid = t.oid JOIN pg_catalog.pg_class x ON x.oid = i.indexrelid
  UNION ALL SELECT 'gatilho', r.relname || '.' || g.tgname, pg_catalog.pg_get_triggerdef(g.oid) || ' [' || g.tgenabled::text || ']'
    FROM pg_catalog.pg_trigger g JOIN pg_catalog.pg_class r ON r.oid = g.tgrelid AND r.relnamespace = 'public'::regnamespace
   WHERE NOT g.tgisinternal AND (g.tgname LIKE 'kidmais101\\_%' OR g.tgrelid IN (SELECT oid FROM t))
  UNION ALL SELECT 'regra', t.relname || '.' || w.rulename, pg_catalog.pg_get_ruledef(w.oid)
    FROM t JOIN pg_catalog.pg_rewrite w ON w.ev_class = t.oid
  UNION ALL SELECT 'politica', t.relname || '.' || po.polname, po.polcmd::text || ' permissiva=' || po.polpermissive::text
      || ' using=' || coalesce(pg_catalog.pg_get_expr(po.polqual, po.polrelid), '') || ' check=' || coalesce(pg_catalog.pg_get_expr(po.polwithcheck, po.polrelid), '')
    FROM t JOIN pg_catalog.pg_policy po ON po.polrelid = t.oid
  UNION ALL SELECT 'funcao', p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')', ${EXPR_FUNCAO}
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'kidmais101\\_%'
`;

/** Bloco da migration que cria a função de definições (o teste confere que a migration o contém byte a byte). */
export const FUNCAO_DEFINICOES_SQL = `CREATE FUNCTION kidmais101_definicoes() RETURNS TABLE (tipo text, nome text, def text)
  LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$${DEFINICOES_CORPO}$$;`;

/** Âncora: a função de definições conferida direto no catálogo (não por ela mesma). */
export const SQL_ANCORA_101 = `SELECT ${EXPR_FUNCAO} AS def
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
 WHERE p.oid = pg_catalog.to_regprocedure('public.kidmais101_definicoes()')`;

/** Problemas (uma linha por problema; nenhuma = íntegra). `$1` = DEFINICOES_101 em JSON. Exige a âncora conferida antes. */
export const SQL_PROBLEMAS_101 = `WITH esperado AS (SELECT e->>0 AS tipo, e->>1 AS nome, e->>2 AS def FROM pg_catalog.jsonb_array_elements($1::jsonb) e),
atual AS (SELECT tipo, nome, def FROM public.kidmais101_definicoes())
SELECT 'divergente ou ausente: ' || e.tipo || ' ' || e.nome AS problema FROM esperado e
  WHERE NOT EXISTS (SELECT 1 FROM atual a WHERE a.tipo = e.tipo AND a.nome = e.nome AND a.def = e.def)
UNION ALL SELECT 'inesperado: ' || a.tipo || ' ' || a.nome FROM atual a
  WHERE NOT EXISTS (SELECT 1 FROM esperado e WHERE e.tipo = a.tipo AND e.nome = a.nome)
UNION ALL SELECT 'gatilho interno desativado: ' || r.relname || '.' || g.tgname FROM pg_catalog.pg_trigger g
  JOIN pg_catalog.pg_class r ON r.oid = g.tgrelid AND r.relnamespace = 'public'::regnamespace
  WHERE g.tgisinternal AND g.tgenabled NOT IN ('O', 'A')
    AND r.relname IN ('contrato_liberacoes', 'contrato_acesso_desafios', 'contrato_acesso_envios', 'contrato_acesso_eventos')`;

type Definicao = readonly [tipo: string, nome: string, def: string];

// GERADO — não editar à mão (ambientes-locais/inventario-101-gerar.mjs sobre o modelo 101 íntegro).
// <definicoes>
export const DEFINICOES_101: readonly Definicao[] = [
  ["coluna","contrato_acesso_desafios.contrato_id","uuid NOT NULL"],
  ["coluna","contrato_acesso_desafios.criado_em","timestamp with time zone NOT NULL DEFAULT clock_timestamp()"],
  ["coluna","contrato_acesso_desafios.empresa_id","uuid NOT NULL"],
  ["coluna","contrato_acesso_desafios.finalidade","text NOT NULL"],
  ["coluna","contrato_acesso_desafios.liberacao_id","uuid"],
  ["coluna","contrato_acesso_desafios.validacao_id","uuid NOT NULL"],
  ["coluna","contrato_acesso_desafios.versao_id","uuid NOT NULL"],
  ["coluna","contrato_acesso_envios.aceito_em","timestamp with time zone"],
  ["coluna","contrato_acesso_envios.chave_logica","text NOT NULL"],
  ["coluna","contrato_acesso_envios.despachado_em","timestamp with time zone"],
  ["coluna","contrato_acesso_envios.empresa_id","uuid NOT NULL"],
  ["coluna","contrato_acesso_envios.erro_codigo","text"],
  ["coluna","contrato_acesso_envios.estado","text NOT NULL"],
  ["coluna","contrato_acesso_envios.id","uuid NOT NULL DEFAULT gen_random_uuid()"],
  ["coluna","contrato_acesso_envios.liberacao_id","uuid NOT NULL"],
  ["coluna","contrato_acesso_envios.motivo","text"],
  ["coluna","contrato_acesso_envios.provedor_mensagem_id","text"],
  ["coluna","contrato_acesso_envios.reservado_em","timestamp with time zone NOT NULL DEFAULT clock_timestamp()"],
  ["coluna","contrato_acesso_envios.resultado_em","timestamp with time zone"],
  ["coluna","contrato_acesso_envios.solicitado_por","uuid NOT NULL"],
  ["coluna","contrato_acesso_envios.tipo","text NOT NULL DEFAULT 'MANUAL'::text"],
  ["coluna","contrato_acesso_eventos.em","timestamp with time zone NOT NULL DEFAULT clock_timestamp()"],
  ["coluna","contrato_acesso_eventos.empresa_id","uuid NOT NULL"],
  ["coluna","contrato_acesso_eventos.liberacao_id","uuid NOT NULL"],
  ["coluna","contrato_acesso_eventos.request_id","text"],
  ["coluna","contrato_acesso_eventos.tipo","text NOT NULL"],
  ["coluna","contrato_liberacoes.contrato_id","uuid NOT NULL"],
  ["coluna","contrato_liberacoes.empresa_id","uuid NOT NULL"],
  ["coluna","contrato_liberacoes.encerrada_em","timestamp with time zone"],
  ["coluna","contrato_liberacoes.geracao","integer NOT NULL"],
  ["coluna","contrato_liberacoes.id","uuid NOT NULL DEFAULT gen_random_uuid()"],
  ["coluna","contrato_liberacoes.liberado_em","timestamp with time zone NOT NULL DEFAULT clock_timestamp()"],
  ["coluna","contrato_liberacoes.liberado_por","uuid"],
  ["coluna","contrato_liberacoes.motivo_encerramento","text"],
  ["coluna","contrato_liberacoes.motivo_revogacao","text"],
  ["coluna","contrato_liberacoes.origem","text NOT NULL"],
  ["coluna","contrato_liberacoes.revogado_em","timestamp with time zone"],
  ["coluna","contrato_liberacoes.revogado_por","uuid"],
  ["coluna","contrato_liberacoes.versao_id","uuid NOT NULL"],
  ["constraint","contrato_acesso_desafios.contrato_acesso_desafios_empresa_id_fkey","f FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE RESTRICT"],
  ["constraint","contrato_acesso_desafios.contrato_acesso_desafios_finalidade_check","c CHECK ((finalidade = ANY (ARRAY['ACEITE'::text, 'CONSULTA'::text])))"],
  ["constraint","contrato_acesso_desafios.contrato_acesso_desafios_liberacao_fk","f FOREIGN KEY (liberacao_id, empresa_id, contrato_id, versao_id) REFERENCES contrato_liberacoes(id, empresa_id, contrato_id, versao_id) ON DELETE RESTRICT"],
  ["constraint","contrato_acesso_desafios.contrato_acesso_desafios_pkey","p PRIMARY KEY (validacao_id)"],
  ["constraint","contrato_acesso_desafios.contrato_acesso_desafios_validacao_id_fkey","f FOREIGN KEY (validacao_id) REFERENCES validacoes_identidade_cliente(id) ON DELETE RESTRICT"],
  ["constraint","contrato_acesso_desafios.contrato_acesso_desafios_versao_fk","f FOREIGN KEY (contrato_id, versao_id) REFERENCES contrato_versoes(contrato_id, id) ON DELETE RESTRICT"],
  ["constraint","contrato_acesso_envios.contrato_acesso_envios_aceite","c CHECK (((estado = 'ACEITO'::text) = (aceito_em IS NOT NULL)))"],
  ["constraint","contrato_acesso_envios.contrato_acesso_envios_chave_uk","u UNIQUE (chave_logica)"],
  ["constraint","contrato_acesso_envios.contrato_acesso_envios_despacho","c CHECK (((estado = ANY (ARRAY['PENDENTE'::text, 'ABANDONADO'::text, 'CANCELADO'::text])) = (despachado_em IS NULL)))"],
  ["constraint","contrato_acesso_envios.contrato_acesso_envios_erro_codigo_check","c CHECK (((erro_codigo IS NULL) OR (length(erro_codigo) <= 80)))"],
  ["constraint","contrato_acesso_envios.contrato_acesso_envios_estado_check","c CHECK ((estado = ANY (ARRAY['PENDENTE'::text, 'ENVIANDO'::text, 'ACEITO'::text, 'RECUSADO'::text, 'INCERTO'::text, 'ABANDONADO'::text, 'CANCELADO'::text])))"],
  ["constraint","contrato_acesso_envios.contrato_acesso_envios_liberacao_fk","f FOREIGN KEY (liberacao_id, empresa_id) REFERENCES contrato_liberacoes(id, empresa_id) ON DELETE RESTRICT"],
  ["constraint","contrato_acesso_envios.contrato_acesso_envios_motivo_check","c CHECK (((motivo IS NULL) OR (length(motivo) <= 80)))"],
  ["constraint","contrato_acesso_envios.contrato_acesso_envios_pkey","p PRIMARY KEY (id)"],
  ["constraint","contrato_acesso_envios.contrato_acesso_envios_resultado","c CHECK (((estado <> ALL (ARRAY['ACEITO'::text, 'RECUSADO'::text, 'INCERTO'::text])) OR (resultado_em IS NOT NULL)))"],
  ["constraint","contrato_acesso_envios.contrato_acesso_envios_solicitado_por_fkey","f FOREIGN KEY (solicitado_por) REFERENCES usuarios_administrativos(id) ON DELETE RESTRICT"],
  ["constraint","contrato_acesso_envios.contrato_acesso_envios_tipo_check","c CHECK ((tipo = 'MANUAL'::text))"],
  ["constraint","contrato_acesso_eventos.contrato_acesso_eventos_liberacao_fk","f FOREIGN KEY (liberacao_id, empresa_id) REFERENCES contrato_liberacoes(id, empresa_id) ON DELETE RESTRICT"],
  ["constraint","contrato_acesso_eventos.contrato_acesso_eventos_pkey","p PRIMARY KEY (liberacao_id, tipo)"],
  ["constraint","contrato_acesso_eventos.contrato_acesso_eventos_request_id_check","c CHECK (((request_id IS NULL) OR (length(request_id) <= 120)))"],
  ["constraint","contrato_acesso_eventos.contrato_acesso_eventos_tipo_check","c CHECK ((tipo = ANY (ARRAY['ABERTURA'::text, 'IDENTIDADE_COMPROVADA'::text])))"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_contrato_id_fkey","f FOREIGN KEY (contrato_id) REFERENCES contratos(id) ON DELETE RESTRICT"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_empresa_id_fkey","f FOREIGN KEY (empresa_id) REFERENCES empresas(id) ON DELETE RESTRICT"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_empresa_uk","u UNIQUE (id, empresa_id)"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_encerramento","c CHECK ((num_nonnulls(encerrada_em, motivo_encerramento) = ANY (ARRAY[0, 2])))"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_geracao_check","c CHECK ((geracao >= 1))"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_geracao_uk","u UNIQUE (versao_id, geracao)"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_legado_revogado","c CHECK (((origem <> 'LEGADO_REVOGACAO'::text) OR (revogado_em IS NOT NULL)))"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_liberado_por_fkey","f FOREIGN KEY (liberado_por) REFERENCES usuarios_administrativos(id) ON DELETE RESTRICT"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_manual_autor","c CHECK (((origem <> 'MANUAL'::text) OR (liberado_por IS NOT NULL)))"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_motivo_encerramento_check","c CHECK ((motivo_encerramento = ANY (ARRAY['ASSINADA'::text, 'DESCARTADA'::text, 'CANCELADA'::text])))"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_motivo_revogacao_check","c CHECK (((motivo_revogacao IS NULL) OR ((length(btrim(motivo_revogacao)) >= 3) AND (length(btrim(motivo_revogacao)) <= 500))))"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_origem_check","c CHECK ((origem = ANY (ARRAY['MANUAL'::text, 'LEGADO_REVOGACAO'::text])))"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_pkey","p PRIMARY KEY (id)"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_revogacao","c CHECK ((num_nonnulls(revogado_em, revogado_por, motivo_revogacao) = ANY (ARRAY[0, 3])))"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_revogado_por_fkey","f FOREIGN KEY (revogado_por) REFERENCES usuarios_administrativos(id) ON DELETE RESTRICT"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_um_fim","c CHECK (((revogado_em IS NULL) OR (encerrada_em IS NULL)))"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_versao_fk","f FOREIGN KEY (contrato_id, versao_id) REFERENCES contrato_versoes(contrato_id, id) ON DELETE RESTRICT"],
  ["constraint","contrato_liberacoes.contrato_liberacoes_vinculo_uk","u UNIQUE (id, empresa_id, contrato_id, versao_id)"],
  ["funcao","kidmais101_contrato_tem_dependente(p_contrato uuid)","190dc5b751b30d201434447fc8750715 boolean sql s secdef=false strict=false search_path=public, pg_catalog, pg_temp"],
  ["funcao","kidmais101_definicoes()","78322ce6b74370a845f0f5f214738df9 TABLE(tipo text, nome text, def text) sql s secdef=false strict=false search_path=pg_catalog, public, pg_temp"],
  ["funcao","kidmais101_empresa_coerente()","d9d980e66e4c77b6afb3971be94b4462 trigger plpgsql v secdef=false strict=false search_path=public, pg_catalog, pg_temp"],
  ["funcao","kidmais101_encerrar_por_cancelamento()","094a9d2eef4050fadd4acf433f519910 trigger plpgsql v secdef=false strict=false search_path=public, pg_catalog, pg_temp"],
  ["funcao","kidmais101_encerrar_por_edicao()","1f42e8ab416d41f392a9c2ecf60df046 trigger plpgsql v secdef=false strict=false search_path=public, pg_catalog, pg_temp"],
  ["funcao","kidmais101_envio_ins()","55fbb90f8af0725d1b3ad7783c07c31e trigger plpgsql v secdef=false strict=false search_path=public, pg_catalog, pg_temp"],
  ["funcao","kidmais101_envio_upd()","6c75590ad1b8685485b79af15b7f5ab9 trigger plpgsql v secdef=false strict=false search_path=public, pg_catalog, pg_temp"],
  ["funcao","kidmais101_guarda_contratos()","413c82c625582ec7ec86336047bc1aa4 trigger plpgsql v secdef=false strict=false search_path=public, pg_catalog, pg_temp"],
  ["funcao","kidmais101_guarda_fechamentos()","929c2c14bb6f079225cf1d17d2272aff trigger plpgsql v secdef=false strict=false search_path=public, pg_catalog, pg_temp"],
  ["funcao","kidmais101_guarda_versoes()","1fea921b1df42bb3215ca1662b2a796c trigger plpgsql v secdef=false strict=false search_path=public, pg_catalog, pg_temp"],
  ["funcao","kidmais101_liberacao_upd()","70acdcd89bb4aa1d348876c61d133040 trigger plpgsql v secdef=false strict=false search_path=public, pg_catalog, pg_temp"],
  ["funcao","kidmais101_sem_delete()","93d955bd02740464faca3fff3e89d025 trigger plpgsql v secdef=false strict=false search_path=public, pg_catalog, pg_temp"],
  ["gatilho","contrato_acesso_desafios.kidmais101_desafio_empresa","CREATE TRIGGER kidmais101_desafio_empresa BEFORE INSERT ON public.contrato_acesso_desafios FOR EACH ROW EXECUTE FUNCTION kidmais101_empresa_coerente() [O]"],
  ["gatilho","contrato_acesso_desafios.kidmais101_desafio_imutavel","CREATE TRIGGER kidmais101_desafio_imutavel BEFORE DELETE OR UPDATE ON public.contrato_acesso_desafios FOR EACH ROW EXECUTE FUNCTION kidmais101_sem_delete() [O]"],
  ["gatilho","contrato_acesso_envios.kidmais101_envio_del","CREATE TRIGGER kidmais101_envio_del BEFORE DELETE ON public.contrato_acesso_envios FOR EACH ROW EXECUTE FUNCTION kidmais101_sem_delete() [O]"],
  ["gatilho","contrato_acesso_envios.kidmais101_envio_ins","CREATE TRIGGER kidmais101_envio_ins BEFORE INSERT ON public.contrato_acesso_envios FOR EACH ROW EXECUTE FUNCTION kidmais101_envio_ins() [O]"],
  ["gatilho","contrato_acesso_envios.kidmais101_envio_upd","CREATE TRIGGER kidmais101_envio_upd BEFORE UPDATE ON public.contrato_acesso_envios FOR EACH ROW EXECUTE FUNCTION kidmais101_envio_upd() [O]"],
  ["gatilho","contrato_acesso_eventos.kidmais101_evento_del","CREATE TRIGGER kidmais101_evento_del BEFORE DELETE ON public.contrato_acesso_eventos FOR EACH ROW EXECUTE FUNCTION kidmais101_sem_delete() [O]"],
  ["gatilho","contrato_edicoes.kidmais101_encerrar_por_edicao","CREATE TRIGGER kidmais101_encerrar_por_edicao AFTER UPDATE OF estado ON public.contrato_edicoes FOR EACH ROW EXECUTE FUNCTION kidmais101_encerrar_por_edicao() [O]"],
  ["gatilho","contrato_liberacoes.kidmais101_liberacao_del","CREATE TRIGGER kidmais101_liberacao_del BEFORE DELETE ON public.contrato_liberacoes FOR EACH ROW EXECUTE FUNCTION kidmais101_sem_delete() [O]"],
  ["gatilho","contrato_liberacoes.kidmais101_liberacao_empresa","CREATE TRIGGER kidmais101_liberacao_empresa BEFORE INSERT ON public.contrato_liberacoes FOR EACH ROW EXECUTE FUNCTION kidmais101_empresa_coerente() [O]"],
  ["gatilho","contrato_liberacoes.kidmais101_liberacao_upd","CREATE TRIGGER kidmais101_liberacao_upd BEFORE UPDATE ON public.contrato_liberacoes FOR EACH ROW EXECUTE FUNCTION kidmais101_liberacao_upd() [O]"],
  ["gatilho","contrato_versoes.kidmais101_guarda_versoes","CREATE TRIGGER kidmais101_guarda_versoes BEFORE UPDATE OF contrato_id ON public.contrato_versoes FOR EACH ROW EXECUTE FUNCTION kidmais101_guarda_versoes() [O]"],
  ["gatilho","contratos.kidmais101_encerrar_por_cancelamento","CREATE TRIGGER kidmais101_encerrar_por_cancelamento AFTER UPDATE OF status ON public.contratos FOR EACH ROW EXECUTE FUNCTION kidmais101_encerrar_por_cancelamento() [O]"],
  ["gatilho","contratos.kidmais101_guarda_contratos","CREATE TRIGGER kidmais101_guarda_contratos BEFORE UPDATE OF fechamento_id ON public.contratos FOR EACH ROW EXECUTE FUNCTION kidmais101_guarda_contratos() [O]"],
  ["gatilho","fechamentos.kidmais101_guarda_fechamentos","CREATE TRIGGER kidmais101_guarda_fechamentos BEFORE UPDATE OF empresa_id ON public.fechamentos FOR EACH ROW EXECUTE FUNCTION kidmais101_guarda_fechamentos() [O]"],
  ["indice","contrato_acesso_desafios.contrato_acesso_desafios_pkey","CREATE UNIQUE INDEX contrato_acesso_desafios_pkey ON public.contrato_acesso_desafios USING btree (validacao_id)"],
  ["indice","contrato_acesso_desafios.contrato_acesso_desafios_versao_idx","CREATE INDEX contrato_acesso_desafios_versao_idx ON public.contrato_acesso_desafios USING btree (versao_id)"],
  ["indice","contrato_acesso_envios.contrato_acesso_envios_chave_uk","CREATE UNIQUE INDEX contrato_acesso_envios_chave_uk ON public.contrato_acesso_envios USING btree (chave_logica)"],
  ["indice","contrato_acesso_envios.contrato_acesso_envios_liberacao_idx","CREATE INDEX contrato_acesso_envios_liberacao_idx ON public.contrato_acesso_envios USING btree (liberacao_id, reservado_em)"],
  ["indice","contrato_acesso_envios.contrato_acesso_envios_pkey","CREATE UNIQUE INDEX contrato_acesso_envios_pkey ON public.contrato_acesso_envios USING btree (id)"],
  ["indice","contrato_acesso_envios.contrato_acesso_envios_um_em_curso","CREATE UNIQUE INDEX contrato_acesso_envios_um_em_curso ON public.contrato_acesso_envios USING btree (liberacao_id) WHERE (estado = ANY (ARRAY['PENDENTE'::text, 'ENVIANDO'::text]))"],
  ["indice","contrato_acesso_eventos.contrato_acesso_eventos_pkey","CREATE UNIQUE INDEX contrato_acesso_eventos_pkey ON public.contrato_acesso_eventos USING btree (liberacao_id, tipo)"],
  ["indice","contrato_liberacoes.contrato_liberacoes_contrato_idx","CREATE INDEX contrato_liberacoes_contrato_idx ON public.contrato_liberacoes USING btree (contrato_id)"],
  ["indice","contrato_liberacoes.contrato_liberacoes_empresa_uk","CREATE UNIQUE INDEX contrato_liberacoes_empresa_uk ON public.contrato_liberacoes USING btree (id, empresa_id)"],
  ["indice","contrato_liberacoes.contrato_liberacoes_geracao_uk","CREATE UNIQUE INDEX contrato_liberacoes_geracao_uk ON public.contrato_liberacoes USING btree (versao_id, geracao)"],
  ["indice","contrato_liberacoes.contrato_liberacoes_pkey","CREATE UNIQUE INDEX contrato_liberacoes_pkey ON public.contrato_liberacoes USING btree (id)"],
  ["indice","contrato_liberacoes.contrato_liberacoes_uma_ativa","CREATE UNIQUE INDEX contrato_liberacoes_uma_ativa ON public.contrato_liberacoes USING btree (versao_id) WHERE ((revogado_em IS NULL) AND (encerrada_em IS NULL))"],
  ["indice","contrato_liberacoes.contrato_liberacoes_vinculo_uk","CREATE UNIQUE INDEX contrato_liberacoes_vinculo_uk ON public.contrato_liberacoes USING btree (id, empresa_id, contrato_id, versao_id)"],
  ["tabela","contrato_acesso_desafios","kind=r persist=p rls=false force=false replica=d"],
  ["tabela","contrato_acesso_envios","kind=r persist=p rls=false force=false replica=d"],
  ["tabela","contrato_acesso_eventos","kind=r persist=p rls=false force=false replica=d"],
  ["tabela","contrato_liberacoes","kind=r persist=p rls=false force=false replica=d"],
];
// </definicoes>

/** Definição esperada da própria função de definições (âncora). */
export const ANCORA_101 = DEFINICOES_101.find((d) => d[0] === 'funcao' && d[1] === 'kidmais101_definicoes()')?.[2] ?? '';

export const INVENTARIO_101 = { tabelas: TABELAS_INVENTARIO_101, definicoes: DEFINICOES_101 } as const;

/** Corpo do postcheck operacional: o MESMO SQL com o inventário embutido; um teste confere o arquivo contra isto. */
export function postcheck101Sql(): string {
  const json = JSON.stringify(DEFINICOES_101).replace(/'/g, "''");
  const ancora = ANCORA_101.replace(/'/g, "''");
  return `-- Postcheck da 101 (somente leitura). GERADO de lib/contratos/acesso-publico/inventario-101.ts (postcheck101Sql);
-- não editar à mão: o teste inventario-101.test.ts falha se divergir. Mesmo contrato semântico do detector da aplicação.
DO $$
DECLARE problemas text[]; ancora text;
BEGIN
  IF (SELECT count(*) FROM pg_catalog.unnest(ARRAY['contrato_liberacoes', 'contrato_acesso_desafios', 'contrato_acesso_envios', 'contrato_acesso_eventos']) x
      WHERE pg_catalog.to_regclass('public.' || x) IS NOT NULL) <> 4 THEN RAISE EXCEPTION '101 postcheck: tabelas ausentes'; END IF;
  SELECT a.def INTO ancora FROM (
${SQL_ANCORA_101}
  ) a;
  IF ancora IS DISTINCT FROM '${ancora}' THEN RAISE EXCEPTION '101 postcheck: função kidmais101_definicoes() ausente ou adulterada'; END IF;
  SELECT array_agg(problema ORDER BY problema) INTO problemas FROM (
${SQL_PROBLEMAS_101.replace('$1::jsonb', `'${json}'::jsonb`)}
  ) x;
  IF problemas IS NOT NULL THEN RAISE EXCEPTION '101 postcheck: %', problemas; END IF;
  IF EXISTS (SELECT 1 FROM public.contrato_liberacoes) OR EXISTS (SELECT 1 FROM public.contrato_acesso_desafios)
    OR EXISTS (SELECT 1 FROM public.contrato_acesso_envios) OR EXISTS (SELECT 1 FROM public.contrato_acesso_eventos) THEN
    RAISE EXCEPTION '101 postcheck: a 101 não faz backfill (tabelas devem nascer vazias)';
  END IF;
END $$;
`;
}
