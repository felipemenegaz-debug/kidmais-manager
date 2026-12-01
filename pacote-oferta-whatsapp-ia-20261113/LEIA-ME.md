# Pacote D-OF-1: textos legais e conferência (13/11/2026)

LOCAL. Sem commit, sem PR, sem publicação.

## O que tem aqui

- `base-r5.2/`: cópia dos 3 textos r5.2 (clone `kidmais-manager-textos-legais-r5-production-20261103`, que não foi alterado).
- `proposta-d-of-1/`: os mesmos textos com as trocas da D-OF-1 (nota `Oferta WhatsApp IA 20261113.md`, seção 3).
- `delta-d-of-1-sobre-r5.2.diff`: a diferença entre as duas pastas (3 arquivos, 7 linhas novas, 6 removidas).

Trocas:

1. Privacidade, "Atendimento pelo WhatsApp": regras **e** assistente com IA quando a empresa liga.
2. Privacidade, parágrafo da IA no WhatsApp: sai "não está habilitada para nenhuma empresa"; entra o funcionamento (plano que inclui + assistente ligado, mensagens recentes e cadastro da empresa, filtros, saúde fora, limite por conversa, passa para a equipe).
3. Privacidade: OpenAI também "para o assistente do atendimento pelo WhatsApp", na frase e nas duas tabelas.
4. DPA: linha da OpenAI com o assistente do atendimento e "mensagens da conversa, com filtros".
5. Termos: parágrafo novo de uso justo depois do parágrafo dos limites do plano.

## Por que não está no código

O R-5 foi feito sobre production `383f6fb5` (03/11). Staging andou depois: cláusulas de pessoa física/CPF (291d4c6e), síntese e comprovante (b4b0254a, migration 096), marca (08fc24ee) e outras. Aplicar o delta r5.2 em staging dá conflito em 13 arquivos, e os Termos r5 não têm nenhuma menção a "pessoa física"/CPF (staging tem 13).

Por isso: **o R-5 precisa ser trazido para o staging atual (classe C, Astra)** antes de qualquer PR de textos. Este pacote entra nessa mesma rodada. Versões novas (`2026-11-xx`), manifesto e hashes são regerados lá.

## Conferência pré-publicação (proposta, não aplicada)

Arquivo `lib/cadastro/conferencia-publicacao.ts` (só existe no clone r5). O item `whatsapp-ia` hoje exige IA **desligada**. Com estes textos, ele passa a conferir que, **se** a IA estiver ligada, ela está coerente com o texto:

```ts
// EstadoIa ganha dados calculados pelo script (o Core não importa a IA):
export type EstadoIa = {
    capacidadeForaDaContratacaoAtiva: boolean;
    whatsappIa: { provedorOpenAi: boolean; tetoEmpresa: boolean; tetoCapacidade: boolean };
};

{ id: 'whatsapp-ia', afirmacao: 'Com a IA do atendimento ligada: provedor OpenAI, teto por empresa e teto do whatsapp_atendimento configurados',
    ok: env.WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO !== 'modelo'
        || (Boolean(env.WHATSAPP_ATENDIMENTO_IA_AUTORIZACAO?.trim())
            && ia.whatsappIa.provedorOpenAi && ia.whatsappIa.tetoEmpresa && ia.whatsappIa.tetoCapacidade) },
```

- `provedorOpenAi`: o script lê o roteador (`AI_PROVIDER_PRIMARY` / `AI_PROVIDER_ECONOMY`, `lib/inteligencia/modelos/roteador.ts`) para a capacidade do atendimento.
- `tetoEmpresa` / `tetoCapacidade`: `orcamentoDoAmbiente(env)` (`lib/inteligencia/modelos/orcamento.ts`) com `porEmpresa` e `porCapacidade.whatsapp_atendimento` definidos. Sugestão da nota: US$ 5/mês e US$ 0,50/dia por empresa no atendimento.
- Testes a trocar em `conferencia-publicacao.test.ts`: as linhas 21 e 22 hoje esperam reprovação com `modelo` ou com autorização. Passam a esperar: `modelo` sem autorização reprova; `modelo` + autorização + OpenAI + tetos passa; falta de qualquer teto reprova.
