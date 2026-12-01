# Prompt para Claude — implementação da IA operacional

Felipe autorizou a implementação da IA operacional descrita abaixo. Implemente a entrega completa, com validação, seguindo a arquitetura em:

`D:\glass\KidMais Manager\kidmais-manager-ai-operacao\docs\IA_OPERACIONAL_ARQUITETURA_E_ENTREGA.md`

Leia esse documento inteiro antes de editar. Ele contém diagnóstico do código, contratos, integração com o Core, cálculos, limites, estratégia e matriz de aceite. A base auditada foi staging `9d9aba91dcd135fd259620f4993dd2fc1c9368d1`; confira as mudanças posteriores e adapte os pontos de integração preservando o comportamento exigido.

## Objetivo

Quero uma IA que compreenda o pedido principal, consulte dados permitidos da empresa, combine ferramentas para perguntas novas, calcule necessidades operacionais com parâmetros reais e prepare ações para aprovação. Não quero uma regra ou uma PR nova para cada frase.

Corrija estes casos exatos:

- `crie uma festa do Felipe, pacote premium 50 convidados, beatriz 1 ano; tema unicórnio`: preparar contratação, não criar pacote.
- `Quero criar uma festa e não um pacote`: reconhecer a correção durante o rascunho.
- `quantos docinhos devo fazer para a próxima festa?` e `Quantos refrigerantes a próxima festa vai precisar?`: responder mesmo com um rascunho aberto, preservando sua retomada.

Consulte convidados e escolhas efetivas da festa certa. Sem parâmetro de consumo, pergunte o que a empresa utiliza. Se informar 4 doces por convidado e houver 50 convidados, calcule 200. Sem escolhas, diga que os tipos de doces ainda não foram escolhidos pelo cliente. Não invente distribuição, taxa de refrigerante, embalagem ou margem. Parâmetros informados para um cálculo não viram padrão sem uma proposta e confirmação separadas.

Para criar festa/contrato, respeite o fluxo: prepare a contratação e abra a revisão preenchida com campos faltantes claros. Não formalize festa, simule assinatura ou crie registros auxiliares automaticamente. Preços e disponibilidade vêm dos serviços oficiais. Aprovar uma prévia antiga ou repetir o envio não pode criar duplicação.

## Forma de trabalho

1. Leia AGENTS.md, docs/OPERACAO_AGENTES.md e os guias relevantes da versão instalada do Next antes de programar. Confira branch, worktree e alterações existentes. Desenvolva isoladamente a partir do staging adequado; preserve os documentos locais do usuário e a worktree de UX.
2. Faça uma auditoria curta das diferenças em relação à arquitetura, registre as decisões concretas e implemente os três marcos internos. Não pare a cada ajuste dentro do escopo para pedir nova autorização.
3. Reutilize Tenant Context, Policy, ModelRouter, catálogo, serviços de domínio e Human Gate. O modelo planeja e interpreta; funções determinísticas calculam; apenas o caminho autorizado executa escrita após aprovação. Não exponha SQL, shell, secrets ou acesso irrestrito.
4. Entregue schemas estritos, fontes verificadas, isolamento de empresa, controle de versão/hash, idempotência, orçamento e paradas seguras. Não retire os limites da rota atual para acomodar a nova.
5. Prepare a fonte de parâmetros de consumo e a migration no próximo número livre; a 058 já existe. Não execute migration nem escrita SQL sem autorização operacional explícita para o alvo.
6. Coordene os contratos de rascunho, resposta e navegação com o UX existente. Integre a revisão sem redesenhar as telas pertencentes àquela frente e sem manter dois caminhos de criação concorrentes.
7. Feche toda a matriz de aceite do documento. Verifique fatos, entidades e efeitos, não só FIM. Rode testes pertinentes, TypeScript, ESLint e build com ambiente sintético seguro. Banco somente em ambiente isolado autorizado; não leia .env.local nem use o banco local real kidmais_manager.
8. Apresente uma entrega consolidada: arquivos alterados, funcionalidades completas, evidências, custos/latência medidos, limitações reais e instruções de homologação. Prefira uma PR coesa. Não fragmente em sucessivas PRs por sinônimos; se uma separação estrutural for indispensável, justifique-a.

Esta autorização cobre implementação local e validação permitida. Não autoriza merge, deploy, alterações de env/infraestrutura, migrations executadas ou acesso a produção. Prepare a candidata concreta antes de solicitar qualquer aprovação operacional que ainda seja necessária, conforme a política do repositório.
