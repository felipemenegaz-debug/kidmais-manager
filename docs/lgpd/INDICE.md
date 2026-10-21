# Procedimentos de proteção de dados (LGPD): índice

**Estado (21/10/2026): LOCAL, documental.** Responde aos itens 3, 5, 8 e 11 de `PLANO-PROCEDIMENTOS.md`, o plano para o gate da Astra (`pacote-revisao-juridica-astra-20261020/v2/`). Insumos:
- parecer da Astra (`10-PARECER-ASTRA-20261021.md`);
- decisões de Felipe (`11-DECISOES-FELIPE-20261021.md`): Felipe é o encarregado; tabela de retenção aprovada; WhatsApp com 12 meses sem atividade.

Base de leitura do código: staging `2139966`. Nada aqui foi publicado nem aplicado em ambiente remoto.

| # | Documento | Para quê | Executável hoje? |
|---|---|---|---|
| 3 | [BACKUPS-E-COPIAS.md](BACKUPS-E-COPIAS.md) | Inventário de PITR, exportações e dumps (Render e computador); regra de 90 dias; eliminação; reaplicar exclusões depois de restaurar | **Sim**, manual + script de inventário |
| 5 | [DIREITOS-DO-TITULAR.md](DIREITOS-DO-TITULAR.md) | Canal, papéis (Kidmais × buffet), prazos, identificação, execução de cada direito com as telas atuais, registro e modelos | **Sim**, manual |
| 8 | [REACEITE-EMPRESA-EXISTENTE.md](REACEITE-EMPRESA-EXISTENTE.md) | Novo aceite dos Termos e do DPA finais pela empresa em produção, com ciência do Aviso | **Não ainda**: depende do novo CNPJ e dos textos finais no ar |
| 11 | [RESPOSTA-A-INCIDENTES.md](RESPOSTA-A-INCIDENTES.md) | Detecção, contenção, avaliação, aviso ao buffet em 24 h, ANPD em 3 dias úteis, registro e modelos | **Sim**, manual |

Ferramenta nova: `scripts/lgpd-inventario-backups.cjs` (só lê nome, data e tamanho; nunca abre nem apaga arquivos), com testes em `scripts/lgpd-inventario-backups.test.cjs`.

## Responsável e agenda

Felipe Menegaz (encarregado) é responsável por todos os procedimentos.

| Quando | O quê |
|---|---|
| Todo dia 1º | Rotina de cópias: script de inventário + conferência no Render ([BACKUPS](BACKUPS-E-COPIAS.md), seção 3) |
| Toda segunda-feira | Pedidos de titulares abertos e prazos ([DIREITOS](DIREITOS-DO-TITULAR.md), seção 5) |
| Até 28/10/2026 | Primeira revisão do INC-20261015-01, IA no WhatsApp ([INCIDENTES](RESPOSTA-A-INCIDENTES.md), seção 6) |
| Novo CNPJ + textos finais no ar | Reaceite ([REACEITE](REACEITE-EMPRESA-EXISTENTE.md)) |
| A cada 6 meses | Exercício de incidente |

## Registros (onde ficam)

| Registro | Onde | Dados pessoais? |
|---|---|---|
| Cópias e eliminações | vault: `Registro de copias e eliminacoes LGPD` | Não |
| Pedidos de titulares | planilha privada fora do Git e do vault + resumo sem nomes no vault (`Registro de pedidos de titulares LGPD`) | Só na planilha |
| Incidentes | vault: `Registro de incidentes LGPD` + pasta privada de evidências | Só nas evidências |
| Reaceite | PDF assinado em pasta privada + resumo no vault | Só no PDF |

**Atenção:** a pasta `D:/glass/KidMais Manager/` é um repositório Git solto. Não guardar planilhas, PDFs ou dumps nela.

## O que ainda é manual e o que precisa de ferramenta futura

| Tema | Manual hoje (aceitável para o gate, se a Astra concordar) | Ferramenta futura (`PLANO-PROCEDIMENTOS.md`) |
|---|---|---|
| Cópias locais e dumps no disco do Render | Inventário mensal + eliminação manual | Rotação automática dos dumps P1; alerta |
| Reaplicar exclusões após restauração | Tela por tela, a partir dos registros | Registro de determinações fora do banco + script de reaplicação |
| Pedidos de titulares | Planilha, telas atuais, CSV filtrado à mão | Protocolo no produto (`pedidos_titulares`), busca e exportação por titular, anonimização de cliente (item 5.2) |
| Eliminação de cliente e de dados de saúde | Inexistente (só inativação e edição manual) | Anonimização; campo de saúde estruturado com limpeza em 30 dias (item 4) |
| Exportação completa da empresa | Só CSV de clientes e contas a receber | ZIP com manifesto e hashes (item 1) |
| Exclusão após 12 meses de suspensão | Não existe | Exclusão programada com aviso de 30 dias (item 2) |
| Retenção do WhatsApp (12 meses) | Rotina existe, sem agendamento | Agendamento diário + alarme (item 9) |
| Reaceite | Documento eletrônico | Aviso de novos termos no login (item 8.2) |
| Incidentes | Detecção manual; sem substituto | Alertas; acesso de emergência; registro de acesso de suporte (item 10) |

## Pendências de decisão (Felipe e Astra)

1. Prazo de guarda da planilha de pedidos (proposta: 5 anos) e do registro de incidentes (mínimo legal de 5 anos).
2. Método de assinatura do reaceite (gov.br ou ICP-Brasil).
3. Aceitar procedimentos manuais no gate onde a ferramenta ainda não existe.
4. Classificação final do INC-20261015-01 e do INC-20261014-01.
5. Destino do banco local antigo `kidmais_manager` (portas 5432/5433) e das cópias da classe B.
