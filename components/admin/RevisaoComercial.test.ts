import assert from "node:assert/strict";
import { createElement, isValidElement, type ReactNode } from "react";
import test from "node:test";
import { carregarModulo } from "../../lib/acessos/teste-carregador.ts";

const fechamentoId = "11111111-1111-4111-8111-111111111111";
const contratoId = "22222222-2222-4222-8222-222222222222";
const versaoId = "33333333-3333-4333-8333-333333333333";
const urlRevisao = `/api/admin/fechamentos/${fechamentoId}/revisao`;
const urlConsulta = `/api/admin/contratos?fechamentoId=${fechamentoId}`;

type Elemento = { children?: ReactNode; href?: string; onClick?: () => Promise<void> };

function encontrar(no: ReactNode, tag: string, texto: string): Elemento | undefined {
  if (Array.isArray(no)) {
    for (const filho of no) {
      const encontrado = encontrar(filho, tag, texto);
      if (encontrado) return encontrado;
    }
  }
  if (!isValidElement<Elemento>(no)) return;
  if (no.type === tag && no.props.children === texto) return no.props;
  return encontrar(no.props.children, tag, texto);
}

function montar({ gerado = false, id = contratoId, recusa, fechamentoExtra, revisarPropostaHref }: { gerado?: boolean; id?: string; recusa?: string; fechamentoExtra?: Record<string, unknown>; revisarPropostaHref?: string } = {}) {
  const estados: unknown[] = [];
  let indice = 0;
  let efeito: (() => unknown) | undefined;
  const dados = {
    fechamento: {
      id: fechamentoId, status: "AGUARDANDO_CONTRATO", dataEvento: "2027-01-01",
      horarioInicio: "14:00", horarioFim: "18:00", condicaoPagamento: { forma: "PIX_AVISTA" }, ...fechamentoExtra,
    },
    aprovacoes: [], recusa, revisarPropostaHref,
  };
  const resposta = {
    ok: true,
    data: { contrato: { id: contratoId }, versao: { id: versaoId, contratoId: id, snapshot: { comercial: { valorFinalContrato: 1000 } } } },
  };
  const { default: RevisaoComercial } = carregarModulo("components/admin/RevisaoComercial.tsx", {
    "react": {
      useState(inicial: unknown) {
        const posicao = indice++;
        if (!(posicao in estados)) estados[posicao] = inicial;
        return [estados[posicao], (valor: unknown) => {
          estados[posicao] = typeof valor === "function" ? valor(estados[posicao]) : valor;
        }];
      },
      useRef(current: unknown) {
        const posicao = indice++;
        if (!(posicao in estados)) estados[posicao] = { current };
        return estados[posicao];
      },
      useCallback: (fn: unknown) => fn,
      // Janela "Cancelar fechamento" (CancelarFechamento.tsx, 05/12/2026): ids do título e do grupo de motivos.
      useId: () => ":r0:",
      useLayoutEffect: (executar: () => unknown) => { efeito ??= executar; },
    },
    "react/jsx-runtime": { jsx: createElement, jsxs: createElement },
    "RevisaoComercial.module.css": {},
    "CancelarFechamento.module.css": {},
    "MotivoPerda.module.css": {},
    "http/admin-fetch": {
      async adminFetch(url: string, init: RequestInit) {
        if (url === urlRevisao && !init.method) return Response.json({ ok: true, data: dados });
        if (url === urlConsulta && !init.method) {
          return gerado ? Response.json(resposta) : Response.json({ ok: false }, { status: 404 });
        }
        assert.equal(url, "/api/admin/contratos");
        assert.equal(init.method, "POST");
        assert.deepEqual(JSON.parse(String(init.body)), { fechamentoId });
        return Response.json(resposta, { status: 201 });
      },
    },
  });
  function render() {
    indice = 0;
    return (RevisaoComercial as (props: { fechamentoId: string }) => ReactNode)({ fechamentoId });
  }
  return {
    async carregar() {
      render();
      efeito?.();
      await new Promise<void>((resolve) => setImmediate(resolve));
      return render();
    },
    render,
  };
}

test("Gerar contrato abre o contrato do POST e mantém o resumo", async () => {
  const tela = montar();
  const inicial = await tela.carregar();
  assert.equal(encontrar(inicial, "a", "Abrir contrato para assinar"), undefined);
  const gerar = encontrar(inicial, "button", "Gerar contrato");
  assert.ok(gerar?.onClick);
  await gerar.onClick();
  const resultado = tela.render();
  // F3a-2: o contrato recém-gerado abre com o marcador do PDF automático; ao recarregar (teste abaixo), sem ele.
  assert.equal(encontrar(resultado, "a", "Abrir contrato para assinar")?.href, `/admin/contratos?contratoId=${contratoId}&pdf=auto`);
  assert.equal(encontrar(resultado, "a", "Abrir Resumo da Contratação")?.href, `/api/admin/contratos/resumo?fechamentoId=${fechamentoId}`);
});

test("ao recarregar, abre o contrato do fechamento consultado", async () => {
  const resultado = await montar({ gerado: true }).carregar();
  assert.equal(encontrar(resultado, "a", "Abrir contrato para assinar")?.href, `/admin/contratos?contratoId=${contratoId}`);
});

test("usa a lista quando existe contrato, mas o ID não é confiável", async () => {
  const resultado = await montar({ gerado: true, id: "id-invalido" }).carregar();
  assert.equal(encontrar(resultado, "a", "Abrir contrato para assinar")?.href, "/admin/contratos");
});

test("usa a lista se a revisão confirma preparação e a consulta não devolve o ID", async () => {
  const resultado = await montar({ recusa: "COM_PREPARACAO" }).carregar();
  assert.equal(encontrar(resultado, "a", "Abrir contrato para assinar")?.href, "/admin/contratos");
});

test("F3a-2 (Astra r7): o atalho com o PDF automático vale uma vez — a segunda abertura usa o endereço comum", async () => {
  const tela = montar();
  const inicial = await tela.carregar();
  await encontrar(inicial, "button", "Gerar contrato")!.onClick!();
  const primeira = encontrar(tela.render(), "a", "Abrir contrato para assinar")!;
  assert.equal(primeira.href, `/admin/contratos?contratoId=${contratoId}&pdf=auto`);
  (primeira as { onAuxClick?: (e: { button: number }) => void }).onAuxClick?.({ button: 1 });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  assert.equal(encontrar(tela.render(), "a", "Abrir contrato para assinar")?.href, `/admin/contratos?contratoId=${contratoId}`, "aberto em outra aba: o link perde o marcador");
});

test("F3a-2 (Astra r8): abrir o menu do botão direito e fechar não gasta o PDF automático — a primeira abertura ainda o pede", async () => {
  const tela = montar();
  const inicial = await tela.carregar();
  await encontrar(inicial, "button", "Gerar contrato")!.onClick!();
  const link = encontrar(tela.render(), "a", "Abrir contrato para assinar")! as { onContextMenu?: () => void; onAuxClick?: (e: { button: number }) => void; onClick?: () => void; href?: string };
  link.onContextMenu?.();
  link.onAuxClick?.({ button: 2 }); // Chrome entrega auxclick também para o botão direito
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const depoisDoMenu = encontrar(tela.render(), "a", "Abrir contrato para assinar")! as { onClick?: () => void; href?: string };
  assert.equal(depoisDoMenu.href, `/admin/contratos?contratoId=${contratoId}&pdf=auto`, "o menu fechado com Esc não abriu o contrato");
  depoisDoMenu.onClick?.();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  assert.equal(encontrar(tela.render(), "a", "Abrir contrato para assinar")?.href, `/admin/contratos?contratoId=${contratoId}`, "aberto: a próxima abertura usa o endereço comum");
});

test("F3a-2 (navegador real 05/12): no momento do clique o link ainda leva o marcador — o navegador segue o endereço com pdf=auto", async () => {
  const tela = montar();
  const inicial = await tela.carregar();
  await encontrar(inicial, "button", "Gerar contrato")!.onClick!();
  const link = encontrar(tela.render(), "a", "Abrir contrato para assinar")! as { onClick?: () => void; href?: string };
  link.onClick?.();
  // O React aplica o estado ao fim do evento, antes da navegação: o render logo depois do clique é o endereço que o navegador segue.
  assert.equal(encontrar(tela.render(), "a", "Abrir contrato para assinar")?.href, `/admin/contratos?contratoId=${contratoId}&pdf=auto`, "o clique não pode trocar o endereço antes de o navegador seguir o link");
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  assert.equal(encontrar(tela.render(), "a", "Abrir contrato para assinar")?.href, `/admin/contratos?contratoId=${contratoId}`, "depois do clique, a próxima abertura usa o endereço comum");
});

test("Etapa 5: pedido NEGOCIADA mostra \"Revisar proposta\" para a proposta; TABELA, não", async () => {
  const href = "/admin/fechamentos/negociados/aaaaaaaa-0000-4000-8000-0000000000aa";
  const negociado = await montar({ fechamentoExtra: { basePreco: "NEGOCIADA" }, revisarPropostaHref: href }).carregar();
  assert.equal(encontrar(negociado, "a", "Revisar proposta")?.href, href);
  assert.ok(encontrar(negociado, "button", "Gerar contrato"), "a ação principal continua");
  const tabela = await montar({ fechamentoExtra: { basePreco: "TABELA" }, revisarPropostaHref: href }).carregar();
  assert.equal(encontrar(tabela, "a", "Revisar proposta"), undefined);
});

test("r2 (Astra r1 P2): chave desligada (sem endereço): NEGOCIADA não tem link e diz que o fechamento negociado está desligado", async () => {
  const negociado = await montar({ fechamentoExtra: { basePreco: "NEGOCIADA" } }).carregar();
  assert.equal(encontrar(negociado, "a", "Revisar proposta"), undefined);
  const aviso = encontrar(negociado, "p", "As condições negociadas deste pedido só mudam pelo fechamento negociado, que está desligado no momento.");
  assert.ok(aviso, "aviso da chave desligada");
  assert.ok(encontrar(negociado, "button", "Gerar contrato"), "a ação principal continua");
  const tabela = await montar({ fechamentoExtra: { basePreco: "TABELA" } }).carregar();
  assert.equal(encontrar(tabela, "p", "As condições negociadas deste pedido só mudam pelo fechamento negociado, que está desligado no momento."), undefined);
});

test("177: a revisão mostra R$ 6.892,50 e a conta quando a condição soma; sem a marca, R$ 7.030,35 como sempre", async () => {
  const textoDe = (no: ReactNode): string => Array.isArray(no) ? no.map(textoDe).join("") : isValidElement<{ children?: ReactNode }>(no) ? textoDe(no.props.children) : typeof no === "string" || typeof no === "number" ? String(no) : "";
  const valores = { formaPagamentoPretendida: "PIX_AVISTA", valorPacoteBase: 9190, valorDescontoPacote: 1378.5, valorAdicionais: 0, valorTabela: 7811.5, valorNegociado: null, valorAprovado: null };
  const tela = async (extra: object) => textoDe(await montar({ fechamentoExtra: { ...valores, condicaoPagamento: { forma: "PIX_AVISTA", descontoPercentual: 10, pretendida: null, aprovada: null, revisaoStatus: "DISPENSADA", ...extra } } }).carregar()).replace(/\u00a0/g, " ");
  const somada = await tela({ somaDescontoDia: true });
  assert.match(somada, /10% do valor cheio de R\$ 9\.190,00, somado ao desconto do pacote/); assert.match(somada, /Contrato R\$ 6\.892,50/);
  const antiga = await tela({});
  assert.match(antiga, /desconto 10% ·/); assert.match(antiga, /Contrato R\$ 7\.030,35/);
});
