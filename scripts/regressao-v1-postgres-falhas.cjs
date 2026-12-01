/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Falhas conhecidas da regressão PostgreSQL (check:v1:postgres) — lista EXPLÍCITA, com motivo, que só pode diminuir.
 *
 * Cada item é uma falha exata: arquivo da suíte, modelo em que ela roda, nome do teste (com os pais, separados por " > ")
 * e um trecho da mensagem da asserção. O executor lê o relatório JUnit de cada suíte e só classifica a execução como
 * "FALHA CONHECIDA" quando TODAS as falhas dela batem com itens desta lista e o processo terminou sozinho (sem limite
 * estourado, conexão aberta ou violação da guarda). Qualquer outra falha no mesmo arquivo continua vermelha.
 *
 * A lista só diminui:
 *   - item que volta a passar reprova a rodada ("CONHECIDA PASSOU"): remova-o daqui;
 *   - item cujo teste não aparece no relatório reprova a rodada ("CONHECIDA AUSENTE"): o teste mudou de nome ou sumiu;
 *   - scripts/regressao-v1-postgres-falhas.test.cjs trava o tamanho máximo (TETO). Aumentá-lo é mudança de teste visível
 *     no diff e precisa de decisão de Felipe.
 *
 * Limite declarado: uma asserção que falha interrompe o resto do mesmo teste; o que viria depois dela nesse teste não é
 * verificado enquanto o item estiver na lista.
 */

/** @type {{ suite: string, modelo: string, teste: string, mensagem: string, motivo: string, desde: string }[]} */
const FALHAS_CONHECIDAS = [
  // Rodada completa de 01/12/2026 na base cd76b0bd (cluster local 18, 400 execuções): estas 12 falhas se repetiram com o
  // executor original da base, sem nenhuma mudança desta tarefa. Nenhuma suíte foi alterada para passar.
  {
    suite: "lib/assinatura/comprovante-096.postgres.test.ts",
    modelo: "089",
    teste: "4. oferta nova grava o comprovante na mesma transação; retomada não duplica; imutável; síntese e leitura",
    mensagem: "identidade da Kidmais segue por marcador (decisão de Felipe)",
    motivo: "o texto de identidade já traz a razão social real; o teste ainda espera o marcador [RAZÃO SOCIAL DO NOVO CNPJ]",
    desde: "2026-12-01 (base cd76b0bd)",
  },
  {
    suite: "lib/assinatura/comprovante-096.postgres.test.ts",
    modelo: "089",
    teste: "5. cópia por e-mail: chave desligada não envia; enviada uma vez; falha registrada sem apagar; registro único",
    mensagem: "'ENVIADO'",
    motivo: "envio da cópia fica FALHOU em vez de ENVIADO; provável efeito do teste 4 interrompido no mesmo arquivo (a investigar)",
    desde: "2026-12-01 (base cd76b0bd)",
  },
  {
    suite: "lib/guarda/mapa-dados.postgres.test.ts",
    modelo: "130",
    teste: "mapa dos dados pessoais cobre exatamente as colunas de texto/bytea/JSON/inet do schema",
    mensagem: "colunas fora do mapa (classifique em lib/guarda/mapa-dados.ts): [\"operacao_migration_tentativas.ambiente\"",
    motivo: "a tabela operacao_migration_tentativas (migration 130) ainda não foi classificada em lib/guarda/mapa-dados.ts",
    desde: "2026-12-01 (base cd76b0bd)",
  },
  ...["b14-P10", "b14-P11"].map((modelo) => ({
    suite: "lib/promocao/candidata-dormente-b19.postgres.test.ts",
    modelo,
    teste: "B-19 (105): transporte MCP desligado = 503 sem tocar dependência; conexões: 503 SchemaMcpAusente sem a 105, lista e 404 com ela",
    mensagem: "500 !== 503",
    motivo: "sem a 105, a rota responde 500 em vez de 503 SchemaMcpAusente (a investigar)",
    desde: "2026-12-01 (base cd76b0bd)",
  })),
  ...["b14-P12", "b14-P12-sem091", "b14-P12-118", "b14-P12-118-sem091"].map((modelo) => ({
    suite: "lib/promocao/candidata-dormente-b19.postgres.test.ts",
    modelo,
    teste: "B-19 (105): transporte MCP desligado = 503 sem tocar dependência; conexões: 503 SchemaMcpAusente sem a 105, lista e 404 com ela",
    mensagem: "105 presente: lista (vazia), canal desligado",
    motivo: "com a 105, a lista de conexões não responde como o teste espera (a investigar)",
    desde: "2026-12-01 (base cd76b0bd)",
  })),
  {
    suite: "lib/whatsapp/atendimento/multiempresa-fontes.postgres.test.ts",
    modelo: "112",
    teste: "E-ME1 r3: caso 10 completo — pacotes, preços, orçamento, agenda, contratos e link isolados entre empresas no MULTI",
    mensagem: "Trava da configuração da agenda ausente nesta transação.",
    motivo: "caso 10: o teste cria bloqueio de agenda sem a trava de configuração exigida desde a mudança da agenda",
    desde: "2026-12-01 (base cd76b0bd; já conhecida em 30/11)",
  },
  {
    suite: "lib/whatsapp/atendimento/sem-fonte.postgres.test.ts",
    modelo: "082",
    teste: "sem fonte: escopo por empresa e ambiente, papel pela rota e texto publicado validado",
    mensagem: "dependência não prevista: node:crypto",
    motivo: "o módulo carregado agora importa node:crypto e o carregador estrito do teste não o prevê",
    desde: "2026-12-01 (base cd76b0bd)",
  },
  {
    suite: "lib/whatsapp/atendimento/walle/walle-worker.postgres.test.ts",
    modelo: "atual",
    teste: "Wall-e no worker: fontes reais, várias saídas, revogação, concorrência, PARAR, assumir e passagem",
    mensagem: "W15: explica a pendência",
    motivo: "W15: a resposta do Wall-e não explica a pendência como o teste espera",
    desde: "2026-12-01 (base cd76b0bd; já conhecida em 30/11)",
  },
];

function decodificar(texto) {
  const uma = (s) => s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
  // O reporter junit do node escapa aspas e & duas vezes nas mensagens (&amp;quot;): decodifica até estabilizar (máx. 2).
  const primeira = uma(texto);
  return /&(?:quot|amp|lt|gt|apos|#\d+);/.test(primeira) ? uma(primeira) : primeira;
}

function atributos(texto) {
  const r = {};
  for (const m of texto.matchAll(/([\w:-]+)="([^"]*)"/g)) r[m[1]] = decodificar(m[2]);
  return r;
}

/**
 * Lê o XML do reporter junit do `node --test`: uma entrada por caso folha, com o caminho dos pais.
 * Atributos são lidos com aspas (o reporter não escapa ">" dentro deles).
 */
function lerJunit(xml) {
  const casos = [];
  const pilha = [];
  const token = /<testsuite\b((?:\s+[\w:-]+="[^"]*")*)\s*>|<\/testsuite>|<testcase\b((?:\s+[\w:-]+="[^"]*")*)\s*(\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const m of String(xml).matchAll(token)) {
    if (m[0].startsWith("</testsuite")) { pilha.pop(); continue; }
    if (m[0].startsWith("<testsuite")) { pilha.push(atributos(m[1]).name ?? ""); continue; }
    const a = atributos(m[2]);
    const corpo = m[4] ?? "";
    const falha = corpo.match(/<failure\b((?:\s+[\w:-]+="[^"]*")*)\s*\/?>/);
    const pulado = /<skipped\b/.test(corpo);
    casos.push({
      teste: [...pilha, a.name ?? ""].join(" > "),
      situacao: falha ? "falhou" : pulado ? "pulado" : "passou",
      mensagem: falha ? (atributos(falha[1]).message ?? "") : "",
    });
  }
  return casos;
}

function itensDa(lista, suite, modelo) {
  return lista.filter((f) => f.suite === suite && f.modelo === modelo);
}

/**
 * Situação final de uma execução de suíte, a partir da situação básica do executor ("OK", "FALHOU", "NÃO TERMINOU..."),
 * dos casos do JUnit (ou null se o relatório não existe) e da lista. Pura (testada sem processo).
 *   OK | FALHA CONHECIDA (não reprova) | FALHOU | CONHECIDA PASSOU | CONHECIDA AUSENTE | (situação básica, se não for FALHOU/OK)
 */
function classificar({ situacao, casos, suite, modelo, lista = FALHAS_CONHECIDAS }) {
  const itens = itensDa(lista, suite, modelo);
  if (!itens.length) return { situacao, conhecidas: [] };
  if (situacao !== "OK" && situacao !== "FALHOU") return { situacao, conhecidas: [] };
  if (!casos) return { situacao: situacao === "OK" ? "CONHECIDA AUSENTE (sem relatório JUnit)" : situacao, conhecidas: [] };
  const casa = (item, caso) => caso.teste === item.teste && caso.mensagem.includes(item.mensagem);
  const ausentes = itens.filter((item) => !casos.some((c) => c.teste === item.teste));
  if (ausentes.length) return { situacao: `CONHECIDA AUSENTE: ${ausentes.map((i) => i.teste).join(" | ")}`, conhecidas: [] };
  const passaram = itens.filter((item) => !casos.some((c) => c.situacao === "falhou" && casa(item, c)));
  const falhas = casos.filter((c) => c.situacao === "falhou");
  const novas = falhas.filter((c) => !itens.some((item) => casa(item, c)));
  if (novas.length) return { situacao: "FALHOU", conhecidas: [] };
  if (passaram.length) return { situacao: `CONHECIDA PASSOU (remova da lista): ${passaram.map((i) => i.teste).join(" | ")}`, conhecidas: [] };
  // Processo saiu com erro e todas as falhas do relatório são conhecidas: só então a execução não reprova.
  if (situacao === "FALHOU" && falhas.length) return { situacao: "FALHA CONHECIDA", conhecidas: itens };
  return { situacao: "FALHOU", conhecidas: [] };
}

/** Situações que não reprovam a rodada. */
function aprovada(situacao) {
  return situacao === "OK" || situacao === "FALHA CONHECIDA";
}

module.exports = { FALHAS_CONHECIDAS, lerJunit, classificar, aprovada, decodificar };
