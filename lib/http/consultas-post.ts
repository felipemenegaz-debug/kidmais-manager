/**
 * POST de consulta: leitura com o termo no corpo, porque dado pessoal não vai em URL. Lista fechada por método e caminho
 * exatos, sem prefixo, query ou campo do corpo: para a situação comercial, estes POST contam como leitura; origem e CSRF
 * continuam decididos pelo método real. As rotas do desenvolvedor não entram: já são sempre permitidas
 * (lib/assinatura/paywall.ts) e sujeitas à concessão.
 *
 * Só para o paywall. Ligar uma rota aqui exige handler que só lê (contrato em consultas-post.test.ts).
 */
export const CONSULTAS_POST: ReadonlySet<string> = new Set([
    '/api/admin/contratos/lista',
    '/api/admin/convites/biblioteca/festas',
    '/api/admin/clientes/consulta',
    '/api/admin/atendimento/privacidade/consulta',
]);

export function ehConsultaPost(metodo: string, caminho: string, lista: ReadonlySet<string> = CONSULTAS_POST) {
    return metodo === 'POST' && lista.has(caminho);
}
