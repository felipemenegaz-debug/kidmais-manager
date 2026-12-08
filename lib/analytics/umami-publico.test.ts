import { test } from "node:test";
import assert from "node:assert/strict";
import { carregarComponente } from "../../components/admin/teste-componente.ts";
import {
  antesDeEnviarPublico,
  configuracaoUmamiPublico,
  dadosPermitidosPublico,
  empresaDoEvento,
  EMPRESA_GLOBAL,
  marcarEntradaMinhaFesta,
  montarUmamiPublico,
  NOME_ANTES_DE_ENVIAR,
  NOMES_EVENTOS_PUBLICOS,
  referrerLimpo,
  registrarEntradaMinhaFestaPendente,
  registrarEventoPublico,
  registrarPaginaPublica,
  ROTA_DESCONHECIDA,
  ROTAS_PUBLICAS,
  rotaPublicaDoCaminho,
  type JanelaUmami,
} from "./umami-publico.ts";

const TOKEN = "Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAb7cDe0fGh2";
const SAIDAS = new Set<string>([...ROTAS_PUBLICAS, ROTA_DESCONHECIDA]);
const SEGREDOS = [TOKEN, "123.456.789-09", "12345678909", "Maria", "maria@exemplo.com", "61999998888", "2026-12-20", "acesso-familia-xyz"];
const CONFIG = {
  src: "https://analytics.example/script.js",
  websiteId: "0d9c1f4e-7a55-4f0e-9a1b-2c3d4e5f6a7b",
};
const ORIGEM = "https://app.iafest.com.br";
const CASOS_REFERRER = [
  ["https://maria-silva.blogspot.com/post", ""],
  ["https://www-google.com/", ""],
  ["https://maria-silva.google.com.evil.test/", ""],
  ["https://google.com:8443/", ""],
  ["https://google.com:443/", ""],
  ["\u0000https://google.com:443/", ""],
  ["https://user:pw@google.com/", ""],
  ["https://user@google.com/", ""],
  ["https://:pw@google.com/", ""],
  ["https://www.google.com/search?q=x", "https://www.google.com"],
  [`https://l.instagram.com/?u=${TOKEN}`, "https://l.instagram.com"],
  [`${ORIGEM}/convite/${TOKEN}?nome=Maria#familia=acesso-familia-xyz`, "/convite"],
  ["android-app://com.whatsapp/", ""],
  ["", ""],
] as const;

function criarJanela(pathname = `/convite/${TOKEN}`) {
  const scripts: HTMLScriptElement[] = [];
  const janela: JanelaUmami = {
    location: { pathname, origin: ORIGEM },
    document: {
      createElement: () => ({ dataset: {} }),
      head: { appendChild: (script: HTMLScriptElement) => scripts.push(script) },
    } as unknown as Document,
  };
  return { janela, scripts };
}

function semSegredo(valor: unknown) {
  const texto = JSON.stringify(valor);
  for (const s of SEGREDOS) assert.ok(!texto.toLowerCase().includes(s.toLowerCase()), `vazou ${s} em ${texto}`);
}

test("caminhos com token viram nome de rota genérico", () => {
  const casos: Array<[string, string]> = [
    [`/convite/${TOKEN}`, "/convite"],
    [`/convite/${TOKEN}#familia=acesso-familia-xyz`, "/convite"],
    [`/convite/${TOKEN}?nome=Maria`, "/convite"],
    [`/b/kidmais/minha-festa#${TOKEN}`, "/minha-festa"],
    ["/b/kidmais/minha-festa", "/minha-festa"],
    ["/b/kidmais/orcamento?data=2026-12-20&configuracaoId=9&convidados=80&cpf=123.456.789-09", "/orcamento"],
    ["/b/kidmais/fechamento?nome=Maria&email=maria@exemplo.com", "/orcamento"],
    ["/fechamento?telefone=61999998888", "/orcamento"],
    ["/b/kidmais/meu-pedido?t=" + TOKEN, "/meu-pedido"],
    ["/meu-pedido", "/meu-pedido"],
    ["/b/kidmais/disponibilidade", "/disponibilidade"],
    ["/disponibilidade?data=2026-12-20", "/disponibilidade"],
    ["/b/kidmais/saloes", "/saloes"],
    ["/b/kidmais", "/buffet"],
    ["/b/kidmais/", "/buffet"],
    ["/B/KIDMAIS/MINHA-FESTA", "/minha-festa"],
  ];
  for (const [entrada, esperado] of casos) {
    assert.equal(rotaPublicaDoCaminho(entrada), esperado, entrada);
  }
});

test("URL inteira, codificação, barras duplas e travessia nunca copiam trecho", () => {
  const casos = [
    `https://app.iafest.com.br/convite/${TOKEN}?x=1#familia=acesso-familia-xyz`,
    `http://localhost:3000/b/kidmais/minha-festa#${TOKEN}`,
    `/convite/${TOKEN}/extra`,
    `/convite/${encodeURIComponent(TOKEN + "/123.456.789-09")}`,
    `//evil.example/${TOKEN}`,
    `/b/kidmais/../../convite/${TOKEN}`,
    `/b/kidmais/%2e%2e/${TOKEN}`,
    `/b/kidmais/minha-festa/${TOKEN}`,
    `/${TOKEN}`,
    "/b",
    "",
    "javascript:alert(1)",
    "/painel/clientes/Maria",
    "/p/satisfacao/" + TOKEN,
  ];
  for (const entrada of casos) {
    const saida = rotaPublicaDoCaminho(entrada);
    assert.ok(SAIDAS.has(saida), `${entrada} → ${saida}`);
    semSegredo(saida);
  }
  assert.equal(rotaPublicaDoCaminho(`/b/kidmais/../../convite/${TOKEN}`), "/convite");
  assert.equal(rotaPublicaDoCaminho(`/${TOKEN}`), ROTA_DESCONHECIDA);
  assert.equal(rotaPublicaDoCaminho("/b/buffet/constructor"), ROTA_DESCONHECIDA);
  assert.equal(rotaPublicaDoCaminho("/__proto__"), ROTA_DESCONHECIDA);
  for (const valor of [null, undefined, 42, {}, []]) assert.equal(rotaPublicaDoCaminho(valor), ROTA_DESCONHECIDA);
});

test("limpar a rota de novo dá o mesmo valor", () => {
  for (const rota of SAIDAS) assert.equal(rotaPublicaDoCaminho(rota), rota);
  for (const entrada of [`/convite/${TOKEN}`, "/b/x/orcamento?cpf=1", "/qualquer/coisa"]) {
    const uma = rotaPublicaDoCaminho(entrada);
    assert.equal(rotaPublicaDoCaminho(uma), uma);
  }
});

test("referrer: origem externa conhecida ou nome de rota local", () => {
  for (const [entrada, esperado] of CASOS_REFERRER) {
    assert.equal(referrerLimpo(entrada, ORIGEM), esperado, entrada);
  }
  assert.equal(referrerLimpo(`/convite/${TOKEN}`), "/convite");
  assert.equal(referrerLimpo(`/b/kidmais/minha-festa#${TOKEN}`), "/minha-festa");
  assert.equal(referrerLimpo(`//evil.example/${TOKEN}`), "");
  assert.equal(referrerLimpo("javascript:alert(1)"), "");
  assert.equal(referrerLimpo(undefined), "");
  assert.equal(referrerLimpo("lixo " + TOKEN), "");
});

for (const [tipo, dados] of [["visita", {}], ["clique", { name: "data-escolhida" }]] as const) {
  test(`antes de enviar: referrer no payload de ${tipo}`, () => {
    const { janela } = criarJanela();
    montarUmamiPublico("kidmais", janela, CONFIG);
    for (const [referrer, esperado] of CASOS_REFERRER) {
      const carga = { website: CONFIG.websiteId, url: "/disponibilidade", referrer, ...dados };
      const saida = antesDeEnviarPublico("event", carga, janela);
      assert.ok(saida);
      assert.equal(saida.referrer, esperado, referrer);
    }
  });
}

test("código da empresa: só letras, números e hífen", () => {
  assert.equal(empresaDoEvento(" Kidmais "), "kidmais");
  assert.equal(empresaDoEvento("buffet-alegria-2"), "buffet-alegria-2");
  // Rótulo global: aceito como está e nunca confundido com o código "kidmais" de um buffet.
  assert.equal(empresaDoEvento(EMPRESA_GLOBAL), "_global");
  assert.notEqual(empresaDoEvento(EMPRESA_GLOBAL), empresaDoEvento("kidmais"));
  for (const parecido of ["_outro", "__global", "_global-x", "global_"]) assert.equal(empresaDoEvento(parecido), null, parecido);
  assert.deepEqual(dadosPermitidosPublico("pedido-enviado", { empresa: EMPRESA_GLOBAL }), { empresa: "_global" });
  for (const ruim of ["", "-x", "maria@exemplo.com", "123.456.789-09", "a/b", "a b", "x".repeat(64), null, 7, {}]) {
    assert.equal(empresaDoEvento(ruim), null, String(ruim));
  }
});

test("dados do evento: só a lista do evento e empresa válida", () => {
  assert.deepEqual(dadosPermitidosPublico("presenca-respondida", { resposta: "sim", link: "familia", empresa: "kidmais", nome: "Maria", adultos: "3" }), { resposta: "sim", link: "familia", empresa: "kidmais" });
  assert.deepEqual(dadosPermitidosPublico("presenca-respondida", { resposta: "talvez", link: TOKEN }), {});
  assert.deepEqual(dadosPermitidosPublico("pedido-enviado", { email: "maria@exemplo.com", telefone: "61999998888", cpf: "12345678909", empresa: "Maria Silva" }), {});
  assert.deepEqual(dadosPermitidosPublico("inventado", { empresa: "kidmais" }), {});
  assert.deepEqual(dadosPermitidosPublico("pedido-enviado", ["kidmais"]), {});
  assert.deepEqual(dadosPermitidosPublico("constructor", { empresa: "kidmais" }), {});
  assert.deepEqual(dadosPermitidosPublico("data-escolhida", { seguinte: "toString" }), {});
});

test("antes de enviar: limpa rota e referrer, refaz metadados e recusa evento fora da lista", () => {
  const { janela } = criarJanela();
  janela.location!.hostname = "app.iafest.com.br";
  janela.screen = { width: 390, height: 844 };
  janela.navigator = { language: "pt-BR" };
  montarUmamiPublico("kidmais", janela, CONFIG);
  const antes = janela[NOME_ANTES_DE_ENVIAR]!;
  const metadados = { hostname: "app.iafest.com.br", screen: "390x844", language: "pt-BR" };
  const carga = {
    website: CONFIG.websiteId, hostname: "maria@exemplo.com", screen: "123.456.789-09", language: "12345678909",
    url: `/convite/${TOKEN}?nome=Maria#familia=acesso-familia-xyz`, title: "Aniversário da Maria", referrer: `https://wa.me/${TOKEN}`,
    id: "visitante-123", salt: "s", tag: "acesso-familia-xyz", name: "presenca-respondida",
    data: { resposta: "sim", link: "familia", empresa: "outro-buffet", nome: "Maria", email: "maria@exemplo.com" },
  };
  const saida = antes("event", carga);
  assert.deepEqual(saida, {
    website: carga.website, ...metadados,
    url: "/convite", title: "/convite", referrer: "", tag: "kidmais", name: "presenca-respondida",
    data: { resposta: "sim", link: "familia", empresa: "kidmais" },
  });
  semSegredo(saida);

  const vista = antes("event", {
    website: carga.website, url: `/b/kidmais/minha-festa#${TOKEN}`,
    referrer: `${ORIGEM}/convite/${TOKEN}`, tag: "acesso-familia-xyz",
  });
  assert.deepEqual(vista, { website: carga.website, ...metadados, url: "/minha-festa", title: "/minha-festa", referrer: "/convite", tag: "kidmais" });
  semSegredo(vista);

  assert.equal(antes("event", { ...carga, name: "cpf-123.456.789-09" }), null);
  assert.equal(antes("identify", { website: carga.website, data: { nome: "Maria" } }), null);
  assert.equal(antes("event", { ...carga, website: "outro-site" }), null);
  assert.equal(antes("event", { url: "/convite" }), null);
  assert.equal(antes("event", null), null);
});

test("antes de enviar: apenas o código da página pode virar empresa", () => {
  const { janela } = criarJanela();
  const forjados = ["outro-buffet", "12345678909", "61999998888", "2026-12-20"];
  for (const codigo of ["buffet-alegria", EMPRESA_GLOBAL, null]) {
    montarUmamiPublico(codigo, janela, CONFIG);
    for (const empresa of forjados) {
      const carga = { website: CONFIG.websiteId, url: "/meu-pedido", name: "pedido-enviado", data: { empresa } };
      const saida = antesDeEnviarPublico("event", carga, janela);
      assert.ok(saida);
      assert.deepEqual(saida.data, codigo ? { empresa: codigo } : undefined);
      semSegredo(saida);
    }
  }
});

test("visita recebe a tag do buffet do contexto", () => {
  const { janela } = criarJanela();
  montarUmamiPublico("buffet-a", janela, CONFIG);
  const carga = { website: CONFIG.websiteId, url: "/b/buffet-a" };
  assert.equal(antesDeEnviarPublico("event", carga, janela)?.tag, "buffet-a");
});

test("evento nomeado recebe a mesma tag de data.empresa", () => {
  const { janela } = criarJanela();
  montarUmamiPublico("buffet-a", janela, CONFIG);
  const carga = { website: CONFIG.websiteId, url: "/b/buffet-a", name: "buffet-visto" };
  const saida = antesDeEnviarPublico("event", carga, janela);
  assert.ok(saida);
  assert.equal(saida.tag, "buffet-a");
  assert.deepEqual(saida.data, { empresa: saida.tag });
});

test("tag forjada na carga é substituída pela do contexto", () => {
  const { janela } = criarJanela();
  montarUmamiPublico("buffet-a", janela, CONFIG);
  for (const tag of ["outro-buffet", { empresa: "outro-buffet" }]) {
    const carga = { website: CONFIG.websiteId, url: "/b/buffet-a", tag };
    assert.equal(antesDeEnviarPublico("event", carga, janela)?.tag, "buffet-a");
  }
});

test("sem empresa no contexto, a carga sai sem tag", () => {
  const { janela } = criarJanela();
  montarUmamiPublico(null, janela, CONFIG);
  for (const name of [undefined, "convite-aberto"]) {
    const carga = { website: CONFIG.websiteId, url: "/convite", name, tag: "outro-buffet" };
    const saida = antesDeEnviarPublico("event", carga, janela);
    assert.ok(saida);
    assert.equal(Object.hasOwn(saida, "tag"), false);
  }
});

test("rota global legada recebe a tag _global", () => {
  const { janela } = criarJanela();
  montarUmamiPublico(EMPRESA_GLOBAL, janela, CONFIG);
  const carga = { website: CONFIG.websiteId, url: "/disponibilidade" };
  assert.equal(antesDeEnviarPublico("event", carga, janela)?.tag, "_global");
});

test("trocar de buffet na mesma janela atualiza a tag", () => {
  const { janela } = criarJanela();
  const carga = { website: CONFIG.websiteId, url: "/disponibilidade" };
  montarUmamiPublico("buffet-a", janela, CONFIG);
  const antes = janela[NOME_ANTES_DE_ENVIAR]!;
  assert.equal(antes("event", carga)?.tag, "buffet-a");
  montarUmamiPublico("buffet-b", janela, CONFIG);
  assert.equal(antes("event", carga)?.tag, "buffet-b");
});

test("todos os eventos declarados passam pelo antes de enviar", () => {
  const { janela } = criarJanela();
  montarUmamiPublico(null, janela, CONFIG);
  for (const nome of NOMES_EVENTOS_PUBLICOS) {
    assert.ok(nome.length <= 50, nome);
    assert.ok(antesDeEnviarPublico("event", { website: CONFIG.websiteId, url: "/meu-pedido", name: nome }, janela), nome);
  }
});

test("configuração: exige UUID e endereço http(s) sem credencial", () => {
  const id = "0D9C1F4E-7A55-4F0E-9A1B-2C3D4E5F6A7B";
  assert.deepEqual(configuracaoUmamiPublico({ NEXT_PUBLIC_UMAMI_PUBLICO_WEBSITE_ID: id, NEXT_PUBLIC_UMAMI_SCRIPT_URL: "http://localhost:3300/script.js" }), { src: "http://localhost:3300/script.js", websiteId: id.toLowerCase() });
  assert.equal(configuracaoUmamiPublico({}), null);
  assert.equal(configuracaoUmamiPublico({ NEXT_PUBLIC_UMAMI_PUBLICO_WEBSITE_ID: id }), null);
  assert.equal(configuracaoUmamiPublico({ NEXT_PUBLIC_UMAMI_SCRIPT_URL: "https://u.example/script.js" }), null);
  assert.equal(configuracaoUmamiPublico({ NEXT_PUBLIC_UMAMI_PUBLICO_WEBSITE_ID: "abc", NEXT_PUBLIC_UMAMI_SCRIPT_URL: "https://u.example/script.js" }), null);
  assert.equal(configuracaoUmamiPublico({ NEXT_PUBLIC_UMAMI_PUBLICO_WEBSITE_ID: id, NEXT_PUBLIC_UMAMI_SCRIPT_URL: "javascript:alert(1)" }), null);
  assert.equal(configuracaoUmamiPublico({ NEXT_PUBLIC_UMAMI_PUBLICO_WEBSITE_ID: id, NEXT_PUBLIC_UMAMI_SCRIPT_URL: "https://a:b@u.example/script.js" }), null);
  assert.equal(configuracaoUmamiPublico({ NEXT_PUBLIC_UMAMI_PUBLICO_WEBSITE_ID: id, NEXT_PUBLIC_UMAMI_SCRIPT_URL: "/script.js" }), null);
});

function rastreadorFalso(janela: JanelaUmami, website = CONFIG.websiteId) {
  const enviados: unknown[] = [];
  janela.umami = {
    track(fn) {
      // Como o tracker 3.x: monta a carga com a URL real e passa pelo data-before-send.
      const real = { website, hostname: "h", url: `/convite/${TOKEN}?nome=Maria`, referrer: `https://l.instagram.com/?u=${TOKEN}`, title: "Convite da Maria", id: "visitante" };
      const antes = janela[NOME_ANTES_DE_ENVIAR] as ((t: string, c: unknown) => unknown) | undefined;
      const carga = fn(real);
      const final = antes ? antes("event", carga) : carga;
      if (final) enviados.push(final);
    },
  };
  return enviados;
}

test("fila: guarda antes do script, descarrega no carregamento, com teto", () => {
  const { janela, scripts } = criarJanela();
  assert.equal(montarUmamiPublico("kidmais", janela, CONFIG), true);
  assert.equal(montarUmamiPublico("kidmais", janela, CONFIG), true);
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].referrerPolicy, "no-referrer");
  assert.equal(scripts[0].dataset.autoTrack, "false");
  assert.equal(scripts[0].dataset.websiteId, CONFIG.websiteId);
  assert.equal(scripts[0].dataset.beforeSend, NOME_ANTES_DE_ENVIAR);
  assert.equal(registrarPaginaPublica("/convite", janela), false);
  assert.equal(registrarEventoPublico("convite-aberto", { empresa: "kidmais", link: "familia" }, janela), false);
  for (let i = 0; i < 40; i++) registrarEventoPublico("convite-aberto", {}, janela);
  const enviados = rastreadorFalso(janela);
  assert.deepEqual(enviados, [], "antes do load, nada sai");
  scripts[0].onload?.(new Event("load"));
  assert.equal(enviados.length, 20);
  assert.deepEqual(enviados[0], { website: CONFIG.websiteId, url: "/convite", title: "/convite", referrer: "https://l.instagram.com", tag: "kidmais" });
  assert.deepEqual(enviados[1], { website: CONFIG.websiteId, url: "/convite", title: "/convite", referrer: "https://l.instagram.com", tag: "kidmais", name: "convite-aberto", data: { empresa: "kidmais", link: "familia" } });
  semSegredo(enviados);
});

test("entrada da Minha festa sobrevive ao replace e ao script tardio, sem repetir na recarga", () => {
  const marcas = new Map<string, string>();
  const sessionStorage = {
    getItem: (chave: string) => marcas.get(chave) ?? null,
    setItem: (chave: string, valor: string) => { marcas.set(chave, valor); },
    removeItem: (chave: string) => { marcas.delete(chave); },
  };
  const criarDocumento = () => {
    const { janela, scripts } = criarJanela("/b/kidmais/minha-festa");
    janela.sessionStorage = sessionStorage;
    montarUmamiPublico("kidmais", janela, CONFIG);
    return { janela, script: scripts[0], enviados: rastreadorFalso(janela) };
  };

  const antes = criarDocumento();
  marcarEntradaMinhaFesta(antes.janela);
  assert.deepEqual([...marcas], [["iafest-umami-minha-festa-entrou", "1"]]);
  assert.deepEqual(antes.enviados, []);

  const depois = criarDocumento();
  registrarEntradaMinhaFestaPendente("kidmais", depois.janela);
  registrarEntradaMinhaFestaPendente("kidmais", depois.janela);
  assert.equal(marcas.size, 0);
  assert.deepEqual(depois.enviados, []);
  depois.script.onload?.(new Event("load"));
  assert.deepEqual(depois.enviados, [{
    website: CONFIG.websiteId, url: "/minha-festa", title: "/minha-festa", referrer: "https://l.instagram.com",
    tag: "kidmais", name: "minha-festa-entrou", data: { empresa: "kidmais" },
  }]);

  const recarga = criarDocumento();
  registrarEntradaMinhaFestaPendente("kidmais", recarga.janela);
  recarga.script.onload?.(new Event("load"));
  assert.deepEqual(recarga.enviados, []);
});

test("sem configuração ou com rastreador de outro site já carregado, não chama track", () => {
  const { janela, scripts } = criarJanela();
  assert.equal(montarUmamiPublico("kidmais", janela, null), false);
  let chamadas = 0;
  janela.umami = { track: () => { chamadas += 1; } };
  for (const config of [null, CONFIG]) {
    assert.equal(montarUmamiPublico("kidmais", janela, config), false);
    assert.equal(registrarEventoPublico("data-escolhida", { empresa: "kidmais", seguinte: "saloes" }, janela), false);
    assert.equal(registrarPaginaPublica("/convite", janela), false);
  }
  assert.equal(chamadas, 0);
  assert.deepEqual(scripts, []);
});

test("repetir o efeito registra uma visita por montagem, inclusive ao voltar à mesma página", () => {
  const { janela, scripts } = criarJanela("/b/kidmais");
  const tela = carregarComponente("components/analytics/UmamiPublico.tsx", {
    react: {
      useRef: () => ({ current: null }),
      useEffect: (efeito: () => void) => { efeito(); efeito(); },
    },
    "@/lib/analytics/umami-publico": {
      montarUmamiPublico: (codigo: string) => montarUmamiPublico(codigo, janela, CONFIG),
      registrarPaginaPublica: (rota: "/buffet") => registrarPaginaPublica(rota, janela),
      registrarEventoPublico: (evento: "buffet-visto", dados: { empresa: string }, _janela: undefined, rota: "/buffet") =>
        registrarEventoPublico(evento, dados, janela, rota),
    },
  });
  const props = { rota: "/buffet", empresa: "kidmais" };
  tela.render("default", props);
  const enviados = rastreadorFalso(janela);
  scripts[0].onload?.(new Event("load"));
  tela.render("default", props);
  assert.deepEqual(enviados.map((carga) => (carga as { name?: string }).name), [
    undefined, "buffet-visto", undefined, "buffet-visto",
  ]);
});

test("um rastreador carregado durante a espera com website divergente não envia", () => {
  const { janela, scripts } = criarJanela();
  montarUmamiPublico("kidmais", janela, CONFIG);
  registrarPaginaPublica("/convite", janela);
  const enviados = rastreadorFalso(janela, "outro-site");
  scripts[0].onload?.(new Event("load"));
  assert.equal(registrarPaginaPublica("/convite", janela), false);
  assert.deepEqual(enviados, []);
});

test("com o script carregado, envia já limpo e nunca lança erro", () => {
  const { janela, scripts } = criarJanela("/b/kidmais/minha-festa");
  montarUmamiPublico("kidmais", janela, CONFIG);
  const enviados = rastreadorFalso(janela);
  scripts[0].onload?.(new Event("load"));
  const rastreador = janela.umami!;
  janela.umami = { track() { assert.fail("o outro rastreador não deve ser chamado"); } };
  assert.equal(registrarEventoPublico("minha-festa-entrou", { empresa: "kidmais", nome: "Maria" } as never, janela), true);
  assert.deepEqual(enviados.at(-1), { website: CONFIG.websiteId, url: "/minha-festa", title: "/minha-festa", referrer: "https://l.instagram.com", tag: "kidmais", name: "minha-festa-entrou", data: { empresa: "kidmais" } });
  janela.location = { pathname: "/" };
  registrarEventoPublico("buffet-visto", { empresa: "kidmais" }, janela, "/buffet");
  assert.equal((enviados.at(-1) as { url: string }).url, "/buffet", "abertura usa a rota da página");
  registrarEventoPublico("buffet-visto", {}, janela, "/convite/x" as never);
  assert.equal((enviados.at(-1) as { url: string }).url, "/outra", "rota fora da lista cai no caminho limpo");
  rastreador.track = () => { throw new Error("falha"); };
  assert.equal(registrarPaginaPublica("/buffet", janela), false);
  assert.equal(registrarEventoPublico("inventado" as never, {}, janela), false);
  assert.equal(registrarPaginaPublica("/buffet", undefined), false);
});

test("página embutida (/e/<código>/...): mesmos nomes de rota, sem página inicial e sem copiar o código", () => {
  for (const [entrada, esperado] of [
    ["/e/buffet-a/disponibilidade?convidados=40", "/disponibilidade"],
    ["/e/buffet-a/saloes", "/saloes"],
    ["/e/buffet-a/orcamento", "/orcamento"],
    ["/E/BUFFET-A/ORCAMENTO", "/orcamento"],
  ] as const) assert.equal(rotaPublicaDoCaminho(entrada), esperado, entrada);
  for (const entrada of ["/e", "/e/buffet-a", "/e/buffet-a/", `/e/buffet-a/orcamento/${TOKEN}`, "/e/buffet-a/constructor", `/e/${TOKEN}/x`,
    "/e/buffet-a/meu-pedido", "/e/buffet-a/minha-festa", "/e/buffet-a/fechamento"]) {
    assert.equal(rotaPublicaDoCaminho(entrada), ROTA_DESCONHECIDA, entrada);
  }
});
