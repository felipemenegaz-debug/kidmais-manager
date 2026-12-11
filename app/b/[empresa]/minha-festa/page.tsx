import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import AreaFamilia from "@/components/area-familia/AreaFamilia";
import { MarcaPublicaProvider } from "@/components/fechamento/MarcaPublica";
import { fonteTexto, fonteTitulo } from "@/components/site/fonte";
import { empresaDaArea, lerSessao } from "@/lib/area-familia/acesso";
import { areaFamiliaLigada, pepperIdentidade } from "@/lib/area-familia/http";
import { alvoDaFestaPassada, festaDaSessaoNaLista, listarFestasPassadas, type FestaPassada } from "@/lib/area-familia/festas-passadas";
import { lerMinhaFesta, type MinhaFesta } from "@/lib/area-familia/leitura";
import { listarFestasDoContratante, type FestaDoContratante } from "@/lib/area-familia/varias-festas";
import { CODIGO_EMPRESA_AREA, nomeCookieArea, referenciaDaSessao } from "@/lib/area-familia/tokens";
import { REGRAS_LEGADAS } from "@/lib/comercial/regras-pagamento";
import { marcaDoBuffet } from "@/lib/convites/logo-buffet";
import { db, withTransaction } from "@/lib/db/postgres";
import { hojeBrasilia } from "@/lib/financeiro/calculos";
import { contatoPublicoDaEmpresa } from "@/lib/perfil/contato-publico";
import { nomePublicoDaEmpresa } from "@/lib/perfil/nome-publico";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Minha festa",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
  icons: { icon: [{ url: "/icone-orcamento.svg", type: "image/svg+xml" }] },
};

/**
 * Área "Minha festa" (123, F1). Desligada sem AREA_FAMILIA_ENABLED=true (404). Abre para empresa ATIVA com nome
 * público; não depende do orçamento online. Com sessão válida (F2): as abas de leitura, com os dados lidos aqui, no
 * servidor, a partir da sessão (festa, contrato e versão vigente nunca vêm da URL).
 * Festas passadas (subfatia 2): `?festa=<id>` só ESCOLHE uma festa anterior do mesmo cadastro; a regra inteira é conferida
 * pela sessão revalidada (alvoDaFestaPassada). Qualquer recusa abre a festa da sessão, sem dizer por quê.
 */
export default async function MinhaFestaPage({ params, searchParams }: {
  params: Promise<{ empresa: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { empresa } = await params;
  const pedida = (await searchParams).festa;
  if (!areaFamiliaLigada() || !CODIGO_EMPRESA_AREA.test(empresa)) notFound();
  const empresaId = await empresaDaArea(db(), empresa).catch(() => null);
  if (!empresaId) notFound();
  const nome = await nomePublicoDaEmpresa(db(), empresaId).catch(() => null);
  if (!nome) notFound();
  const contato = await contatoPublicoDaEmpresa(db(), empresaId).catch(() => null);
  // Visual iA.Fest: logo do buffet no topo (o mesmo dos convites); sem logo, só o nome.
  const logo = await marcaDoBuffet(db(), empresaId).then((m) => m.logoDataUrl).catch(() => null);
  const token = (await cookies()).get(nomeCookieArea(empresa))?.value;
  const primeira = await lerSessao(db(), empresa, token).catch(() => null);
  // Revalida a sessão dentro da transação da leitura (mesma regra das APIs): logout ou revogação entre as duas leituras
  // não entrega dados; a página volta para a entrada.
  const lido = primeira
    ? await withTransaction(async (tx) => {
      const atual = await lerSessao(tx, empresa, token);
      if (!atual || atual.sessaoId !== primeira.sessaoId) return { sessao: null, dados: null, festas: [], passadas: [] };
      // 156: as outras festas abertas do mesmo cadastro (só o contratante; sem a 156, lista vazia).
      // A lista é acessória: se falhar, a festa abre sem ela (o ponto de salvamento devolve a transação ao estado de antes).
      await tx.query("SAVEPOINT lista_festas");
      const festas: FestaDoContratante[] = await listarFestasDoContratante(tx, atual).catch(async (error) => {
        console.error("[Kidmais Área da família] falha ao listar as festas", error instanceof Error ? error.name : "erro");
        await tx.query("ROLLBACK TO SAVEPOINT lista_festas");
        return [];
      });
      // Subfatia 2: festas anteriores do mesmo cadastro e, se pedida, a passada escolhida (só leitura, sem sessão nova).
      // Também acessórias: se falharem, a festa da sessão abre sem elas.
      await tx.query("SAVEPOINT lista_passadas");
      const { passadas, passada } = await (async () => {
        const lista: FestaPassada[] = await listarFestasPassadas(tx, atual);
        // Sem a 156 a lista das abertas vem vazia: com passadas, a festa da sessão entra na lista para a volta.
        const daSessao = lista.length && !festas.length ? await festaDaSessaoNaLista(tx, atual) : null;
        const escolhida = pedida === undefined ? null : await alvoDaFestaPassada(tx, atual, pedida);
        if (daSessao) festas.push(daSessao);
        return { passadas: lista, passada: escolhida };
      })().catch(async (error) => {
        console.error("[Kidmais Área da família] falha ao ler as festas anteriores", error instanceof Error ? error.name : "erro");
        await tx.query("ROLLBACK TO SAVEPOINT lista_passadas");
        return { passadas: [] as FestaPassada[], passada: null };
      });
      // A leitura da passada também é acessória: se falhar, volta ao ponto de salvamento e abre a festa da sessão.
      let dados: MinhaFesta | null = null;
      if (passada) {
        await tx.query("SAVEPOINT leitura_passada");
        dados = await lerMinhaFesta(tx, atual, hojeBrasilia(), passada).catch(async (error) => {
          console.error("[Kidmais Área da família] falha ao ler a festa anterior", error instanceof Error ? error.name : "erro");
          await tx.query("ROLLBACK TO SAVEPOINT leitura_passada");
          return null;
        });
      }
      dados ??= await lerMinhaFesta(tx, atual, hojeBrasilia(), null);
      return { sessao: atual, dados, festas, passadas };
    }).catch((error) => {
      console.error("[Kidmais Área da família] falha ao ler a festa", error instanceof Error ? error.name : "erro");
      return { sessao: null, dados: null, festas: [], passadas: [] };
    })
    : { sessao: null, dados: null, festas: [], passadas: [] };
  const { sessao, dados, festas, passadas } = lido;
  // 156: referência opaca desta sessão, conferida na troca de festa (sem o pepper, a troca já responde 503).
  const pepper = pepperIdentidade();
  const referencia = sessao && pepper ? referenciaDaSessao(sessao.sessaoId, pepper) : "";
  return (
    <MarcaPublicaProvider nome={nome} pagamento={{ ...REGRAS_LEGADAS }} contato={contato}>
      <div className={`${fonteTitulo.variable} ${fonteTexto.variable}`}>
        <AreaFamilia empresa={empresa} sessao={sessao ? { papel: sessao.papel, primeiroNome: sessao.primeiroNome, referencia } : null} dados={dados} logo={logo} festas={festas} passadas={passadas} />
      </div>
    </MarcaPublicaProvider>
  );
}
