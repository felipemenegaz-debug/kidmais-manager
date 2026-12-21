/**
 * Predicado de vigência da sessão administrativa: fonte ÚNICA. consultarSessao o usa (pelo token) e quem relê a mesma
 * sessão por id dentro da transação que grava (Pix das parcelas, autorizacao.ts) usa exatamente o mesmo texto, então os
 * dois não podem divergir. Aliases obrigatórios: s = sessoes_administrativas, u = usuarios_administrativos (JOIN pelo
 * usuario_id). Não revogada, usuário ativo, expiração absoluta no futuro, atividade nos últimos 30 minutos e autenticada
 * depois da última troca de senha, tudo pelo relógio do PostgreSQL. Só leitura: não renova a atividade.
 */
export const PREDICADO_SESSAO_VIGENTE = `s.revogado_em IS NULL AND u.ativo AND s.expira_em>clock_timestamp()
    AND s.ultima_atividade_em>clock_timestamp()-interval '30 minutes' AND s.autenticado_em>=u.senha_alterada_em`;
