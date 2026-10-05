# Wall-e — atendimento inteligente do WhatsApp

Branch `whatsapp/wall-e-atendimento`, sobre a fase B (`1f938d2`). Entrega **local**: nada foi publicado, migrado fora
de banco descartável, ativado no Gupshup ou enviado a número real. A publicação continua bloqueada pelo S11 e exige
autorização própria (docs/OPERACAO_AGENTES.md).

## 1. O que o Wall-e faz

O cliente escreve no WhatsApp; o Wall-e entende, consulta as fontes oficiais da empresa **na hora** e responde em
uma ou mais mensagens (texto, PDF, foto). O texto é montado pelo código a partir dessas fontes: o modelo, quando
usado, só **entende** a mensagem (JSON estrito), e tudo o que ele devolve é revalidado sem modelo.

| Pedido do cliente | O que o Wall-e usa | O que nunca faz |
|---|---|---|
| Tabela de preços | PDF da biblioteca **publicado** e com **envio automático autorizado**; pergunta a unidade só se houver um material por unidade | enviar rascunho ou material não autorizado |
| Valor de um pacote | serviço comercial (`calcularResumoComercial`, tabela publicada), com data, período, convidados e pacote | estimar valor, dar desconto |
| Endereço | material de localização por unidade (texto/link de mapa); pergunta qual unidade quando há mais de uma | inventar endereço |
| Data disponível | serviço de agenda (`consultarDisponibilidadePeriodo`, escopo da empresa/unidade da 062); mesmo dia livre e datas próximas verificadas | reservar ("a data só fica reservada com a contratação") |
| Pacotes | cadastro de pacotes vigentes (faixa de convidados, duração, buffet, adicionais inclusos) | comparar com dados inventados |
| Buffet e cardápio | composição do pacote (categorias, escolhas, itens ativos do catálogo oficial) + PDF/foto da biblioteca | garantir ingrediente, substituição ou alergia (vai para a equipe) |
| Decoração | texto aprovado "Na Kidmais fazemos qualquer decoração.", foto da biblioteca, adicionais inclusos/extras do pacote; anota o tema | dizer que tema ou item extra é gratuito |
| Contrato (condições gerais) | texto do modelo oficial vigente (renderizador V4), cláusula citada com versão e hash | inventar cláusula, prometer exceção |
| Contrato particular | nunca informa; no máximo o link protegido (CPF + código) quando o cadastro resolve sem ambiguidade; senão, equipe | revelar dado de contrato pelo telefone |

Conversa: várias perguntas na mesma mensagem (na ordem em que aparecem), memória dos dados já informados, correções
("na verdade serão 80" → "Anotei a correção"), pergunta no meio da qualificação (responde e volta a pedir o que falta
**uma vez**), não reenvia material já enviado na mesma versão (salvo "manda de novo").

Passagem para a equipe: pedido do cliente, negociação/desconto, contratação, contrato particular, alergia, reclamação,
pagamento de uma festa, instrução embutida na mensagem, informação não cadastrada e falha de consulta. O Wall-e
responde antes o que dá para responder, e a equipe recebe o resumo (dados coletados, materiais enviados, o que falta,
motivo). Com a equipe na conversa o Wall-e para; o atendente pode pedir uma **sugestão** (mesmas fontes, sem modelo,
sem gravar nem enviar).

Mantidos da fase B: PARAR, janela de 24 h, limite de respostas (agora por resposta, não por linha), orçamento da
capacidade `whatsapp_atendimento`, cancelamento das respostas na fila quando chega mensagem nova ou o atendente assume,
envio preso à versão revisada, recepção e transporte.

## 2. Telas

- **Atendimento** (`/admin/atendimento`): lista à esquerda (busca e filtros Com Wall-e, Aguardando equipe, Com você,
  Encerradas), conversa no centro com nome e número no topo e o campo de resposta sempre visível (Anexar arquivo,
  Mensagens prontas e Enviar ao lado), resumo recolhível à direita (interesse, data, horário, convidados, pacote,
  unidade, tema, responsável, materiais enviados, motivo da passagem, sugestão do Wall-e). Rascunho por conversa
  (texto e anexo ficam com o contato certo). Biblioteca numa gaveta lateral, nunca entre o histórico e a resposta.
  Encerrar com confirmação. Celular: lista e conversa separadas, com "Voltar às conversas". Ctrl+Enter envia.
- **Biblioteca** (`/admin/atendimento/biblioteca`): texto, link, foto, vídeo e PDF; título, categoria, atalho,
  legenda; envio de arquivo (validado pelo conteúdo, tipo e tamanho); rascunho/publicada/arquivada com versão;
  finalidade; vínculo opcional com pacote e unidade; "Wall-e pode enviar automaticamente".
- **Configuração** (`/admin/atendimento/configuracao`): atendimento automático, Wall-e ligado/desligado, limite por
  conversa e perguntas frequentes.

## 3. Arquitetura

```
webhook → fila (060) → worker ──► porta do Wall-e (montada no domínio)
                                   1. entender: modelo (INTERPRETAR_CONVERSA, JSON estrito) ou regras
                                      → revalidação sem modelo (trecho literal, data real, catálogos fechados)
                                      + sinais da triagem do JEV (sem modelo), entregues pela composição
                                   2. memória da conversa (067: conversas.contexto) com correções
                                   3. resolver por intenção com fontes oficiais lidas na hora (só leitura)
                                   4. compor: texto + anexos autorizados, fonte de cada parte; decide responder,
                                      perguntar o que falta ou passar para a equipe (o mais restritivo vence)
          ◄── grava sob a trava da conversa: memória, passagem, saídas em grupo (origem_grupo_id + ordem)
envio ──► confere de novo: conversa, janela, configuração, material ainda PUBLICADO/autorizado/na mesma versão
          → URL pública https do arquivo (token) → transporte
```

Arquivos principais: `lib/whatsapp/atendimento/walle/` (tipos, entendimento, contexto, contrato-modelo, resolver,
fontes-postgres, porta, resumo, sugestao), `worker.ts`, `prontas-servico.ts`, `arquivos.ts`, `arquivos-publico.ts`,
rotas `app/api/admin/atendimento/arquivos`, `app/api/publico/atendimento/arquivos/[arquivoId]/[token]/[nome]`,
composição `app/api/admin/inteligencia/whatsapp/modelo.ts`, migration `20261006_067_wall_e_atendimento.sql`.

Segurança: empresa e ambiente vêm do servidor (empresa piloto do receptor; sessão comprovada nas telas); todas as
leituras filtram por empresa; texto do cliente é dado (nunca muda permissão, fonte ou o que pode ser enviado); o
modelo não escreve fato nem resposta; o Wall-e nunca reserva, cobra, altera cadastro ou contrato.

## 4. JEV

Avaliação local (corpus sintético de 24 mensagens de cliente, sem rede): `.local-ux/wall-e/jev/avaliar-jev.mjs`.

| | Acertos (passar ou não para a equipe) | Latência média |
|---|---|---|
| Wall-e só com o próprio entendimento | 20/24 | ~0,5 ms |
| Juiz JEV V1 por regras (`criarJuizJev` sem modelo) | 13/24 | ~0,45 ms |
| Wall-e + sinais da triagem do JEV (`triagemMensagem`) | 24/24 | ~0,5 ms |

Decisão: o juiz JEV V1 **não** é usado (calibrado para o texto da equipe: marcou "Quanto custa a festa?" como
CONFIRM/OBRIGATORIO e não reconhece alergia nem contrato particular). A **triagem** determinística do JEV entra como
porta (`sinaisJev`): reclamação, instrução embutida e pagamento de uma festa vão para a equipe. Nenhuma chamada de
modelo a mais. Ressalva: o corpus é pequeno e foi usado também para ajustar as regras; números indicativos.

## 5. Custo e latência

- **Medido (modo regras, demonstração local)**: resolver + fontes oficiais 3–40 ms por mensagem (bastidores do
  simulador); sem custo de modelo. O tempo até o cliente ver a resposta é dominado pelo intervalo do worker.
- **Estimado (modo IA)**: uma chamada por mensagem, como na fase B (não há chamada extra para redigir nem para o JEV).
  Prompt de ~3.000 caracteres (instruções + catálogos + schema) ≈ 830 tokens de entrada; saída JSON ~100–200 tokens
  (teto 400). Com o gpt-6-luna (US$ 0,10/0,50 por 1M) ≈ US$ 0,00016 por mensagem. O teto da aplicação na demonstração
  (300.000 tokens/dia) limita a ~300 mensagens/dia. **Medição real**: rodar a demonstração no modo `ia`; o simulador
  mostra tokens, custo e latência registrados em `ia_uso_modelo`.

## 6. Limitações conhecidas

- Sem a 067 aplicada, o Wall-e fica desligado (o atendimento da fase B segue igual).
- Unidade com agenda própria depende da 062 com unidade ATIVA; hoje (043) as unidades nascem SUSPENSO, então a agenda é
  da empresa inteira e a unidade só escolhe o material (endereço).
- Entendimento por regras cobre o português usual; o modo IA melhora frases livres, sempre revalidado.
- Mídia recebida do cliente (foto de referência) fica registrada para a equipe; o Wall-e não a interpreta.
- Arquivos ficam no banco (bytea, até 16 MB): adequado ao volume da biblioteca; armazenamento externo fica para depois.
- Vídeo autorizado também pode sair sozinho (cardápio/decoração); a demonstração não traz vídeo próprio.
- "SINAL" não existe no modelo de contrato vigente: o Wall-e diz isso e remete ao Resumo da Contratação.

## 7. Para publicar (depois do S11, com autorização própria)

1. Migration 067 (+ postcheck) no ambiente; rollback destrutivo com decisão explícita (ver o arquivo de rollback).
2. `WHATSAPP_ATENDIMENTO_MIDIA_ORIGEM` (ou `ADMIN_AUTH_ORIGIN`) **https** público: o Gupshup baixa os arquivos por ela.
3. `WHATSAPP_ATENDIMENTO_WALLE_ENTENDIMENTO=regras` para operar sem modelo, ou orçamento da capacidade
   `whatsapp_atendimento` (`AI_BUDGET_JSON`) para o modo IA.
4. Ligar o Wall-e na Configuração e autorizar, material por material, o envio automático na Biblioteca.
5. Limites do provedor conferidos (Gupshup/WhatsApp): foto JPEG/PNG 5 MB, vídeo MP4/3GPP 16 MB, documento até 100 MB
   (a aplicação limita PDF a 16 MB), nome do arquivo até 240 caracteres.

## 8. O que a Kidmais precisa cadastrar (a demonstração usa dados sintéticos rotulados)

- Tabela de preços em PDF (publicada, finalidade Preços, envio automático) e as faixas de preço de cada pacote.
- Endereço de cada unidade com link do mapa (finalidade Localização, vínculo com a unidade).
- Pacotes: nome, descrição, duração, faixa de convidados, disponibilidade por dia e período, composição do buffet.
- Adicionais de decoração (incluso ou extra por pacote) e fotos de decoração aprovadas.
- Cardápios em PDF por pacote e fotos do buffet.
- Perguntas frequentes com respostas aprovadas (estacionamento, horário de atendimento etc.).
- Conferir o modelo de contrato vigente (V4) e a multa/taxas citadas nas cláusulas.

## 9. Testes e evidências

- Unitários: `node --experimental-strip-types --test lib/whatsapp/atendimento/*.test.ts lib/whatsapp/atendimento/walle/*.test.ts components/admin/atendimento/*.test.ts` — 167 de 168 passam; a falha é conhecida do checkout Windows
  (`migration-066.test.ts` lê o SQL com CRLF por `core.autocrlf`; passa com LF, sem mudança na 066).
- PostgreSQL descartável (cluster próprio, porta 55526): 060, 064, 065, 066, 067, encerramento concorrente, empresa
  ativa, coexistências e `walle/walle-worker.postgres.test.ts` (W1–W7: várias saídas em ordem, preço pela tabela
  publicada, material arquivado entre resposta e envio, entrada nova e atendente que assume, dois workers ao mesmo
  tempo, PARAR, falha, contrato particular, limite por resposta) — todas passam.
- `tsc --noEmit`, `eslint` dos arquivos alterados e `check:v1:static` (2055 de 2056 passam; a mesma falha de CRLF).
- Navegador (demonstração local): fluxo completo no celular simulado, atendente assume, sugestão, gaveta, PDF anexado e
  enviado, biblioteca (upload válido e recusado, nova versão), configuração; desktop 1280/1440, celular 375; foco por teclado.

## 10. Rollback

Código: reverter os commits da branch. Banco: `database/rollback/20261006_067_wall_e_atendimento_down.sql` com
`SET LOCAL kidmais.rollback_067_descartar = 'sim'` (remove PDFs, arquivos próprios, várias saídas e memória; mantém o que
a 066 conhecia). Operação: desligar o Wall-e na Configuração volta ao atendimento da fase B sem migration.
