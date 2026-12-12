import type { NextRequest } from "next/server";
import { adicionaisDoPacoteNoTenant } from "@/lib/comercial/adicionais-tenant";
import { codigoDoPacoteDoPainel } from "@/lib/comercial/pacotes-v1";
import { ehDonaDaConfigLegada } from "@/lib/disponibilidade/config-legada";
import { LIMITE_CONVIDADOS } from "@/lib/fechamentos/propostas/composicao";
import { PropostaError } from "@/lib/fechamentos/propostas/erros";
import { filtrosDaConsulta, rotaNoTenant } from "@/lib/fechamentos/propostas/http";
import { exigirPropostasInstaladas } from "@/lib/fechamentos/propostas/servico-admin";
import { dataIsoValida } from "@/lib/disponibilidade/services/horario.utils";
import { rota } from "@/lib/log/rota";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Etapa 3 (r1 Astra P2): adicionais oferecíveis para o EDITOR do fechamento negociado. A mesma leitura do fechamento do
 * painel (`adicionaisDoPacoteNoTenant`, só da empresa comprovada), com o intervalo de convidados do fechamento negociado
 * (1 a LIMITE_CONVIDADOS, o mesmo do esquema) em vez do teto de 1.000. Chave desligada: 404, como as demais rotas.
 * GET ?pacote=&data=&convidados= → { ok: true, data: { adicionais } }; erro no formato { ok:false, codigo, erro }.
 */
export const GET = rota("/api/admin/propostas-fechamento/adicionais", async function GET(request: NextRequest) {
  return rotaNoTenant(request, async (tx, tenant) => {
    // r3 (Astra r2 P2): sem a 151, 503 NAO_INSTALADO como as demais rotas da proposta, antes da leitura comercial.
    await exigirPropostasInstaladas(tx);
    const f = filtrosDaConsulta(request, ["pacote", "data", "convidados"] as const);
    const convidados = /^[0-9]{1,6}$/.test(f.convidados ?? "") ? Number(f.convidados) : NaN;
    const pacoteCodigo = codigoDoPacoteDoPainel(f.pacote ?? "", (await ehDonaDaConfigLegada(tx, tenant.empresaComprovada)));
    // Data de calendário (r3): "2027-02-30" é 400, não erro interno no cast do banco.
    if (!pacoteCodigo || !f.data || !dataIsoValida(f.data) || !Number.isInteger(convidados) || convidados < 1 || convidados > LIMITE_CONVIDADOS) {
      throw new PropostaError("DADOS_INVALIDOS", "Informe pacote, data e convidados válidos.", 400);
    }
    const adicionais = await adicionaisDoPacoteNoTenant(tx, {
      empresaId: tenant.empresaComprovada, pacoteCodigo, data: f.data, convidados, convidadosMaximos: LIMITE_CONVIDADOS,
    });
    return { adicionais };
  });
});
