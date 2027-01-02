import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  acompanharAbertura, aplicarCep, provaVencida, trocarCep, type JanelaComEventos,
  CADASTRO_VAZIO, cadastroCompleto, cadastroDoContexto, compararOpcoes, corpoDaConclusao, esquecerAbertura, FORMAS_PROPOSTA, opcaoEmFoco, rotuloForma, tokenDaAbertura,
  type Cadastro, type EntradaCorpo, type JanelaDaAba,
} from "./proposta-cliente-dados.ts";

/** Página da cliente da proposta (151, Etapa 4, r1 do Astra): regras puras do corpo, da credencial da aba e dos rótulos. */

const T1 = "A".repeat(43);
const T2 = "B".repeat(43);

function janela(hash = "", estado: unknown = null) {
  const armazenamento = new Map<string, string>();
  const j = {
    location: { hash, pathname: "/b/buffet-x/proposta", search: "" },
    history: { state: estado, replaceState(e: unknown) { j.history.state = e; } },
    sessionStorage: {
      getItem: (k: string) => armazenamento.get(k) ?? null, setItem: (k: string, v: string) => { armazenamento.set(k, v); },
      removeItem: (k: string) => { armazenamento.delete(k); }, key: (i: number) => [...armazenamento.keys()][i] ?? null,
      get length() { return armazenamento.size; },
    },
  };
  return { j: j as JanelaDaAba & { history: { state: unknown } }, armazenamento };
}
let n = 0;
const novoId = () => `abertura-${++n}`;

test("P2-3: duas propostas da mesma empresa na mesma aba; fragmento inválido depois de um válido = indisponível e a anterior esquecida", () => {
  const { j, armazenamento } = janela(`#t=${T1}`);
  assert.equal(tokenDaAbertura("buffet-x", j, novoId), T1);
  assert.equal(j.location.hash, `#t=${T1}`, "a função não mexe no location; quem limpa a barra é o replaceState");
  // Recarga (sem fragmento): só a abertura registrada nesta entrada do histórico.
  j.location.hash = "";
  assert.equal(tokenDaAbertura("buffet-x", j, novoId), T1);
  // Segunda proposta na mesma aba: a anterior é esquecida e a recarga devolve a NOVA.
  j.location.hash = `#${T2}`;
  assert.equal(tokenDaAbertura("buffet-x", j, novoId), T2);
  assert.deepEqual([...armazenamento.values()], [T2]);
  j.location.hash = "";
  assert.equal(tokenDaAbertura("buffet-x", j, novoId), T2);
  // Fragmento presente e inválido: null, nenhuma credencial anterior sobrevive, e a recarga também não reabre nada.
  for (const ruim of ["#t=curto", "#xyz", `#t=${T1}!`, "#token="]) {
    j.location.hash = ruim;
    assert.equal(tokenDaAbertura("buffet-x", j, novoId), null, ruim);
    assert.equal(armazenamento.size, 0, ruim);
    j.location.hash = "";
    assert.equal(tokenDaAbertura("buffet-x", j, novoId), null, `${ruim}: recarga`);
  }
});

test("P2-3: outra entrada do histórico (outra aba ou estado sem a abertura) não herda a credencial; o legado sem id some", () => {
  const { j, armazenamento } = janela(`#token=${T1}`, { outro: 1 });
  assert.equal(tokenDaAbertura("buffet-x", j, novoId), T1);
  assert.equal((j.history.state as { outro: number }).outro, 1, "preserva o estado de terceiros");
  j.location.hash = "";
  j.history.state = { outro: 1 };
  assert.equal(tokenDaAbertura("buffet-x", j, novoId), null, "sem o id desta abertura no histórico, nada é restaurado");
  armazenamento.set("proposta:buffet-x", T2);
  j.location.hash = `#${T1}`;
  tokenDaAbertura("buffet-x", j, novoId);
  assert.equal(armazenamento.has("proposta:buffet-x"), false);
  // Empresa diferente na mesma aba não é tocada; depois do protocolo a desta empresa some.
  armazenamento.set("proposta:outra:x", T2);
  esquecerAbertura("buffet-x", j);
  assert.deepEqual([...armazenamento.keys()], ["proposta:outra:x"]);
});

test("P3: rótulo público de cada forma do domínio, CARTAO_CIELO incluído; desconhecida = texto neutro", () => {
  assert.deepEqual(Object.keys(FORMAS_PROPOSTA).sort(), ["CARTAO_CIELO", "PIX_AVISTA", "PIX_PARCELADO"]);
  assert.equal(rotuloForma("CARTAO_CIELO"), "Cartão");
  assert.equal(rotuloForma("PIX_AVISTA"), "Pix à vista");
  assert.equal(rotuloForma("BOLETO"), "Conforme combinado com o buffet");
});

const completo: Cadastro = {
  ...CADASTRO_VAZIO, nomeCompleto: "Escola Sintética Ltda", email: "escola@example.invalid", telefone: "", whatsapp: "(11) 99999-8888",
  cep: "01001-000", logradouro: "Rua Sintética", numero: "1", bairro: "Centro", cidade: "São Paulo", uf: "sp",
  nomeFantasia: "Escolinha", representanteNome: "Ana Representante", representanteCpf: "",
};
const base = (extra: Partial<EntradaCorpo> = {}): EntradaCorpo => ({
  token: T1, versaoId: "v", conteudoHash: "h", chave: "c", documento: "11.222.333/0001-81", pj: true, identidade: { tipo: "NOVO_CLIENTE" },
  cadastro: completo, aniversarianteId: "", aniversarianteNome: "Lia", idade: "6", tema: "", observacoes: "", buffet: { modo: "DEPOIS" }, ...extra,
});

test("P1-2: PJ nova envia a RAZÃO SOCIAL em nomeCompleto e o representante no campo próprio; representante é opcional", () => {
  const corpo = corpoDaConclusao(base());
  assert.equal(corpo.cliente.nomeCompleto, "Escola Sintética Ltda");
  assert.equal((corpo.cliente as { representanteNome?: string }).representanteNome, "Ana Representante");
  assert.equal((corpo.cliente as { cnpj?: string }).cnpj, "11222333000181");
  assert.equal(corpo.cliente.cpf, "");
  assert.equal(corpo.cliente.uf, "SP");
  assert.equal(cadastroCompleto({ ...completo, representanteNome: "" }), true, "sem representante continua completo, como no CRM");
  assert.equal((corpoDaConclusao(base({ cadastro: { ...completo, representanteNome: "" } })).cliente as { representanteNome?: string | null }).representanteNome, null);
  // PF: sem campos de PJ.
  const pf = corpoDaConclusao(base({ pj: false, documento: "123.456.789-09" }));
  assert.equal(pf.cliente.cpf, "12345678909");
  assert.equal("representanteNome" in pf.cliente, false);
});

test("data de nascimento: só vai no corpo quando foi informada aqui", () => {
  assert.equal("dataNascimento" in corpoDaConclusao(base()).aniversariante, false);
  assert.equal("dataNascimento" in corpoDaConclusao(base({ nascimento: null })).aniversariante, false);
  assert.equal((corpoDaConclusao(base({ nascimento: "2021-05-20" })).aniversariante as { dataNascimento?: string }).dataNascimento, "2021-05-20");
});

test("P1-3: cliente existente com alteração AUTORIZADA envia atualizarCadastro=true; sem decisão, recusada ou sem alteração = false", () => {
  const comprovado = cadastroDoContexto({ nomeCompleto: "Maria Sintética", email: "m@example.invalid", telefone: "1133334444", whatsapp: "11999998888" });
  assert.equal(cadastroCompleto(comprovado), false, "endereço parcial");
  const preenchido = { ...comprovado, cep: "01001000", logradouro: "Rua Nova", numero: "2", bairro: "Centro", cidade: "São Paulo", uf: "SP" };
  const corpo = (atualizar: boolean | null, cadastro = preenchido) => corpoDaConclusao(base({ pj: false, documento: "12345678909", cadastro,
    identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: "p".repeat(43), base: comprovado, atualizar } }));
  assert.deepEqual(corpo(true).identidade, { tipo: "CLIENTE_EXISTENTE", provaToken: "p".repeat(43), atualizarCadastro: true });
  assert.equal(corpo(true).cliente.telefone, "1133334444", "telefone do cadastro preservado");
  assert.equal(corpo(null).identidade.tipo === "CLIENTE_EXISTENTE" && (corpo(null).identidade as { atualizarCadastro: boolean }).atualizarCadastro, false);
  assert.equal((corpo(false).identidade as { atualizarCadastro: boolean }).atualizarCadastro, false);
  assert.equal((corpo(true, comprovado).identidade as { atualizarCadastro: boolean }).atualizarCadastro, false, "sem alteração não atualiza");
});

// ---------------------------------------------------------------------------------------------------------------------
// r2 do Astra

/** Janela com eventos e o replaceState de verdade: URL sem `#` tira o fragmento da barra. */
function janelaComEventos(hash: string) {
  const { j } = janela(hash);
  const ouvintes = new Map<string, Set<() => void>>();
  const jj = j as unknown as JanelaComEventos & { history: { state: unknown } };
  jj.history.replaceState = (e: unknown, _t: string, url: string) => { jj.history.state = e; if (!url.includes("#")) jj.location.hash = ""; };
  jj.addEventListener = (t, f) => { if (!ouvintes.has(t)) ouvintes.set(t, new Set()); ouvintes.get(t)!.add(f); };
  jj.removeEventListener = (t, f) => { ouvintes.get(t)?.delete(f); };
  /** Navegação de fragmento no mesmo documento: o navegador dispara popstate e depois hashchange. */
  const navegarPara = (novo: string) => { jj.location.hash = novo; for (const t of ["popstate", "hashchange"]) for (const f of ouvintes.get(t) ?? []) f(); };
  return { j: jj, navegarPara, ouvintes };
}

test("r2 (P2): A → B e A → fragmento inválido na MESMA aba, sem recarregar: uma troca por navegação; B abre só B; inválido = indisponível", () => {
  const { j, navegarPara, ouvintes } = janelaComEventos(`#t=${T1}`);
  let atual = tokenDaAbertura("buffet-x", j, novoId);
  assert.equal(atual, T1);
  const trocas: Array<string | null> = [];
  const parar = acompanharAbertura("buffet-x", j, novoId, () => atual, (t) => { atual = t; trocas.push(t); });
  navegarPara(`#t=${T2}`);
  assert.deepEqual(trocas, [T2], "popstate + hashchange do mesmo fragmento = UMA troca");
  assert.equal(j.location.hash, "", "fragmento sai da barra");
  navegarPara("#lixo");
  assert.deepEqual(trocas, [T2, null], "fragmento inválido = abertura nova sem token (indisponível), nunca B");
  navegarPara(`#t=${T2}`);
  assert.deepEqual(trocas, [T2, null, T2], "o mesmo link de novo é uma abertura nova (tela do zero)");
  parar();
  assert.equal([...ouvintes.values()].reduce((n, s) => n + s.size, 0), 0, "desmontar remove os ouvintes");
});

test("r2 (P2): o componente usa o acompanhamento na montagem e reinicia a tela inteira a cada troca", () => {
  const fonte = readFileSync(new URL("./PropostaCliente.tsx", import.meta.url), "utf8");
  assert.ok(fonte.includes("return acompanharAbertura(empresa, window, () => crypto.randomUUID(), () => token.current, trocarAbertura);"));
  const reiniciar = fonte.slice(fonte.indexOf("const reiniciar = useCallback"), fonte.indexOf("}, [abrir]);"));
  for (const parte of ["geracao.current += 1", "token.current = novo", "contextoIdentificacao.current = null", "setEstado({ tipo: \"CARREGANDO\" })",
    "setIdentidade({ status: \"INICIO\" })", "setCadastro(CADASTRO_VAZIO)", "setEscolhas({})", "setChaveIntencao(null)", "setProtocolo(null)", "setDocumento(\"\")",
    "cadastroCarregado.current = false", "trocaEmEspera.current = null", "setOutraAbertura(null)"]) {
    assert.ok(reiniciar.includes(parte), parte);
  }
});

test("r3: troca de fragmento com conclusão em voo espera a resposta (protocolo de A antes de B); sem envio em voo, reinicia na hora", () => {
  const fonte = readFileSync(new URL("./PropostaCliente.tsx", import.meta.url), "utf8");
  const trocar = fonte.slice(fonte.indexOf("const trocarAbertura = useCallback"), fonte.indexOf("}, [reiniciar]);"));
  assert.ok(trocar.includes("if (enviando.current) { trocaEmEspera.current = { token: novo }; return; }"), trocar);
  assert.ok(trocar.includes("reiniciar(novo);"));
  const concluir = fonte.slice(fonte.indexOf("setProtocolo(corpo.protocolo);"), fonte.indexOf("setProtocolo(corpo.protocolo);") + 900);
  assert.ok(concluir.includes("if (espera) setOutraAbertura(espera); else esquecerAbertura(empresa, window);"), "com troca pendente: protocolo de A + oferta de B");
  assert.ok(fonte.includes("if (espera) reiniciar(espera.token);"), "sem protocolo (recusa/queda): a troca pendente vale ao fim do envio");
  assert.ok(fonte.includes("onClick={() => reiniciar(outraAbertura.token)}>Abrir o outro link</button>"));
});

test("r3 (P2): sem selo a página vai direto ao formulário de cliente NOVA, sem consultar o documento; nenhuma chamada à rota removida", () => {
  const fonte = readFileSync(new URL("./PropostaCliente.tsx", import.meta.url), "utf8");
  assert.ok(!fonte.includes("/api/propostas/documento"), "rota de consulta removida");
  assert.ok(fonte.includes("if (!contextoIdentificacao.current) { trocarCadastro(CADASTRO_VAZIO); setIdentidade({ status: \"NOVO\" }); return; }"));
});

test("r3 (P3): o formulário só é preservado no novo código se já houve carga do cadastro deste documento", () => {
  const fonte = readFileSync(new URL("./PropostaCliente.tsx", import.meta.url), "utf8");
  const pedir = fonte.slice(fonte.indexOf("function pedirNovoCodigo("), fonte.indexOf("function pedirNovoCodigo(") + 400);
  assert.ok(pedir.includes("reconfirmando.current = cadastroCarregado.current;"), pedir);
  assert.ok(fonte.includes("reconfirmando.current = false;\n      cadastroCarregado.current = true;"), "carga bem-sucedida marca o cadastro carregado");
  assert.ok(fonte.includes("cadastroCarregado.current = false; }}"), "trocar o documento esquece a carga");
});

test("r2 (P2): PJ EXISTENTE não leva nome fantasia nem representante no corpo (só se definem na criação)", () => {
  const comprovado = cadastroDoContexto({ nomeCompleto: "Escola Sintética Ltda", email: "e@example.invalid", whatsapp: "11999998888", cep: "01001000",
    logradouro: "Rua", numero: "1", bairro: "Centro", cidade: "São Paulo", uf: "SP" });
  const corpo = corpoDaConclusao(base({ cadastro: { ...comprovado, nomeFantasia: "Outro", representanteNome: "Rep Novo", representanteCpf: "52998224725" },
    identidade: { tipo: "CLIENTE_EXISTENTE", provaToken: "p".repeat(43), base: comprovado, atualizar: null } }));
  const cliente = corpo.cliente as Record<string, unknown>;
  assert.equal(cliente.cnpj, "11222333000181");
  for (const k of ["nomeFantasia", "representanteNome", "representanteCpf"]) assert.equal(k in cliente, false, k);
  assert.equal(provaVencida("PROVA_INVALIDA_OU_EXPIRADA"), true);
  assert.equal(provaVencida("IDENTIDADE_OBRIGATORIA"), false);
});

// ---------------------------------------------------------------------------------------------------------------------
// Orçamento com 2 ou 3 opções (186)

const pacoteDe = (inclusos: string[], buffet: Array<[string, number]> = [], adicionais: string[] = []) => ({
  pacoteComposicao: { inclusos: inclusos.map((nome) => ({ nome })), itensEspecificos: [], buffet: buffet.map(([nome, escolhasMax]) => ({ nome, escolhasMax })) },
  adicionais: adicionais.map((nome) => ({ nome })),
});

test("186: o que é igual em todas, o que cada opção tem a mais e a comparação saem do pacote congelado", () => {
  const r = compararOpcoes([
    pacoteDe(["Decoração", "Monitores"], [["Salgados", 1]], ["Bolo decorado"]),
    pacoteDe(["Decoração", "Monitores", "Bolo decorado"], [["Salgados", 2]]),
  ]);
  assert.deepEqual(r.comuns, ["Decoração", "Monitores", "Salgados (1 escolha)"]);
  assert.deepEqual(r.aMais, [[], ["Bolo decorado", "Salgados (até 2 escolhas)"]]);
  assert.deepEqual(r.linhas, [{ item: "Salgados", celulas: ["1 escolha", "até 2 escolhas"] }],
    "bolo pago numa e incluído na outra não aparece como falta");
  assert.deepEqual(compararOpcoes([pacoteDe(["A"]), pacoteDe(["A"])]), { comuns: ["A"], aMais: [[], []], linhas: [] });
});

test("186: em foco fica a marcada; versão que não existe mais (revisão) volta para a recomendada", () => {
  const opcoes = [{ versaoId: "a", recomendada: false }, { versaoId: "b", recomendada: true }];
  assert.equal(opcaoEmFoco(opcoes, null).versaoId, "b");
  assert.equal(opcaoEmFoco(opcoes, "a").versaoId, "a");
  assert.equal(opcaoEmFoco(opcoes, "antiga").versaoId, "b");
});

test("CEP: preenche o endereço, respeita o que a pessoa escreveu e nunca mexe em número e complemento", () => {
  const achado = { cep: "70390045", logradouro: "SHCS 713", bairro: "Asa Sul", cidade: "Brasília", uf: "DF" };
  const novo = { ...CADASTRO_VAZIO, cep: "70390-045", numero: "10", complemento: "Casa" };
  assert.deepEqual(aplicarCep(novo, achado, false, new Set()), { ...novo, logradouro: "SHCS 713", bairro: "Asa Sul", cidade: "Brasília", uf: "DF" });
  assert.equal(aplicarCep({ ...novo, logradouro: "Quadra 713" }, achado, false, new Set(["logradouro"] as const)).logradouro, "Quadra 713", "escrito durante a busca fica");
  const salvo = { ...novo, logradouro: "Quadra 713 Bloco H" };
  const completo = aplicarCep(salvo, achado, true, new Set());
  assert.deepEqual([completo.logradouro, completo.bairro], ["Quadra 713 Bloco H", "Asa Sul"], "mesmo CEP: só completa o vazio");
  assert.equal(aplicarCep({ ...novo, cep: "01001-000" }, achado, false, new Set()).logradouro, "", "CEP que já não está na tela não muda nada");
});

test("CEP: outro CEP tira na hora o endereço do anterior; voltar ao do cadastro traz o endereço salvo", () => {
  const base = { ...CADASTRO_VAZIO, cep: "18200-000", logradouro: "Rua do Sítio", numero: "10", complemento: "Casa", bairro: "Zona Rural", cidade: "Itapetininga", uf: "SP" };
  const outro = trocarCep(base, "70390-045", "18200000", base);
  assert.deepEqual(outro, { ...base, cep: "70390-045", logradouro: "", bairro: "", cidade: "", uf: "" });
  assert.deepEqual(trocarCep(outro, "18200-000", "70390045", base), base);
  assert.deepEqual(trocarCep(base, "18200000", "18200000", null), { ...base, cep: "18200000" }, "o mesmo CEP não apaga nada");
  assert.equal(trocarCep({ ...CADASTRO_VAZIO, logradouro: "Rua A" }, "70390-045", "", null).logradouro, "Rua A", "sem CEP antes, o que foi escrito fica");
});
