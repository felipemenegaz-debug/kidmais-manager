/**
 * Linhas de log do Pix das parcelas (166): só pares literais da tabela de lib/log/eventos.ts e só códigos (nunca ids,
 * valores, documento ou corpo do provedor). O serviço chama `deps.log(evento, dados)`; aqui cada evento vira uma linha.
 */
import { registrar } from '../../../log/registro';

const codigo = (dados: Record<string, unknown>, chave: string) => {
  const v = dados[chave];
  return typeof v === 'string' && /^[A-Z][A-Z0-9_]{0,59}$/.test(v) ? v : 'ERRO';
};

export function registrarEventoPixParcela(evento: string, dados: Record<string, string | number | boolean | null>) {
  switch (evento) {
    case 'pix_parcela_baixada':
      registrar('[Pix parcelas]', 'parcela baixada', {}, 'info');
      return;
    case 'pix_parcela_baixa_recusada':
      registrar('[Pix parcelas]', 'baixa recusada - vai para conferir', { codigo: codigo(dados, 'motivo') }, 'aviso');
      return;
    case 'pix_parcela_credito_tardio':
      registrar('[Pix parcelas]', 'crédito tardio a conferir', {}, 'aviso');
      return;
    case 'pix_parcela_emissao_falhou':
      registrar('[Pix parcelas]', 'emissão falhou', { codigo: codigo(dados, 'classe') }, 'aviso');
      return;
    case 'pix_parcela_conciliacao_erro':
      registrar('[Pix parcelas]', 'conciliação falhou', { codigo: codigo(dados, 'codigo') }, 'erro');
      return;
    case 'pix_parcela_ciclo_erro':
      registrar('[Pix parcelas]', 'ciclo falhou', { codigo: codigo(dados, 'codigo') }, 'erro');
      return;
    default:
      registrar('[Pix parcelas]', 'evento sem linha própria', {}, 'info');
  }
}
