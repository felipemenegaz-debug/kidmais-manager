/**
 * F4a, só para testes sem banco que carregam um serviço com dependências simuladas: os módulos de reserva como ficam
 * com a tabela 146 ausente (caminho de hoje). Nada é lido nem gravado; o comportamento real fica nos testes PG.
 * As chaves são os caminhos exatos dos imports nos serviços que usam as reservas.
 */
const encerrar = { encerrarReservaPorCancelamento: async () => false, encerrarReservaPorDescarte: async () => false };
const liberacao = { planejarReservaDaLiberacao: async () => null, concluirReservaDaLiberacao: async () => null };
const preTravas = { preTravasDaReserva: async () => ({ modo: 'HOJE', instalada: false }) };
const proprias = { excluirPropriasDaConsulta: async () => null };

export const RESERVAS_SEM_TABELA: Record<string, unknown> = {
    '../reservas/encerrar': encerrar,
    '../reservas/liberacao': liberacao,
    '../reservas/pre-travas': preTravas,
    '../reservas/proprias': proprias,
    '../../contratos/reservas/proprias': proprias,
};
