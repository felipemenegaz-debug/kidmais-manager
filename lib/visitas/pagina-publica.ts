import type { DbExecutor } from '../db/contracts.ts';
import { withTransacaoLeitura } from '../db/postgres.ts';
import { idDaEmpresaPublicaLegada } from '../comercial/empresa-publica-legada.ts';
import { empresaDaPropostaPublica } from '../fechamentos/propostas/empresa-publica.ts';
import { paginaPublica } from '../fechamentos/rota-publica.ts';
import { contatoPublicoDaEmpresa } from '../perfil/contato-publico.ts';
import { visitasLigadas } from './ligada.ts';
import { unidadesParaFamilia } from './service.ts';

/**
 * Convite "Marcar uma visita" da página de datas: só com a chave ligada e o buffet recebendo pedidos agora. Só enfeita: qualquer falha
 * esconde o convite e a página de datas segue igual. Com a chave desligada, nenhuma consulta.
 */
export async function linkParaVisitar(codigo: string | null | undefined): Promise<string | null> {
  if (!codigo || !visitasLigadas()) return null;
  try {
    const abertas = await withTransacaoLeitura(async (tx: DbExecutor) => unidadesParaFamilia(tx, await empresaDaPropostaPublica(tx, codigo), { tipo: 'VISITA' }));
    return abertas.length ? paginaPublica('/visita', codigo) : null;
  } catch { return null; }
}

/** WhatsApp do buffet para o botão "Falar com o buffet". `daKidmais`: número da empresa do endereço antigo, que não tem o cadastro novo. */
export async function whatsappDoBuffet(codigo: string, daKidmais: string): Promise<string | null> {
  try {
    return await withTransacaoLeitura(async (tx: DbExecutor) => {
      const empresaId = await empresaDaPropostaPublica(tx, codigo);
      return (await contatoPublicoDaEmpresa(tx, empresaId))?.whatsapp?.url ?? (empresaId.toLowerCase() === idDaEmpresaPublicaLegada() ? daKidmais : null);
    });
  } catch { return null; }
}
