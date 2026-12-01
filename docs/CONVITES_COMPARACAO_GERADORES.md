# Comparação local: cinco temas e três geradores

Somente local. OpenAI GPT Image 2.5 Flare; Gemini Nano Banana 2.1;
ComfyUI FLUX.2 Klein Base 4B, 50 passos / CFG 4 / 768x1024 / uma imagem.
O ajuste de passos segue o exemplo oficial do checkpoint Base, não significa
que ele tenha qualidade equivalente aos modelos de nuvem.

Editor mantém moldura e dados reais editáveis. A geração produz somente a
ilustração. Avaliação de formato não é avaliação de fidelidade temática nem OCR.
Não existe regeneração automática, upscale generativo ou cobrança de correção.
Mantemos imagem e manifesto para comparação humana, sem chaves no arquivo.

## Iniciar com chaves ocultas

Pare o laboratório anterior com Ctrl+C na janela que o iniciou. No PowerShell:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "D:\glass\KidMais Manager\kidmais-manager-convites-simplificar-20261009\scripts\iniciar-convites-apis-local.ps1"
```

OpenAI e o gerador padrao local. Informe a chave OpenAI na entrada oculta; Enter deixa a API desabilitada. Para incluir Gemini opcionalmente, acrescente -IncluirGemini ao comando. O servidor fica
aberto nesta janela, apenas em 127.0.0.1. Não grave chaves no Git ou no chat.
O processo Next recebe ambiente sintético sem essas chaves ou banco real.

Abra http://127.0.0.1:3070/admin/festas/00000000-0000-4000-8000-000000000001/convite
e selecione o gerador. APIs não habilitadas deixam Gerar desativado.

## Rodar os cinco testes

## Teste de convite completo

No editor local, selecione OpenAI e marque “Testar convite completo”. Esse modo
usa GPT Image 2.5 Sunburst com qualidade alta, uma imagem de 768x1024, preservando
o pedido original e acrescentando apenas os dados preenchidos e a instrução de
não inventar campos ausentes. Não passa pela reescrita temática do laboratório.
Os textos e a moldura ficam incorporados à imagem; a prévia não sobrepõe textos.
Confira previamente nome, idade, data, horário, local e endereço. Alterar campos
depois não altera a imagem. Em 12/10/2026 foram autorizados mais cinco testes
OpenAI: o limite total passou a dez pedidos, incluindo falhas anteriores.
Depois, no mesmo dia, o usuário autorizou retirar o limite de quantidade da
OpenAI somente no laboratório local. Cada envio pode ser cobrado pelo provedor.
O histórico é preservado e não há retry ou geração automática ao liberar o limite.
Uma mudança no servidor do laboratório exige reiniciar pelo iniciador seguro.
Não é uma garantia de reproduzir o modelo ou o resultado do ChatGPT web.

## Comparação dos cinco temas

### Foto e conferência de dados no editor local

No modo convite completo OpenAI, “Foto do aniversariante” permite escolher uma
foto ou solicitar captura no celular (conforme suporte do navegador). Aceita
PNG, JPEG e WebP de até 5 MB. A autorização de envio é obrigatória; a foto é
normalizada, sem metadados, e enviada na mesma chamada `/images/edits`.
O laboratório não grava a foto original no disco nem no rascunho: a assinatura
persistida contém apenas seu hash. A imagem final continua na galeria.
A foto fica na memória da página até remover ou fechar; a retenção do provedor
segue suas políticas. Não há identificação biométrica ou garantia de semelhança.

Menções comuns de nome e idade são comparadas aos campos da festa antes de
reservar um teste. Repetições equivalentes são aceitas; divergências pedem uma
escolha. “Usar dados da festa” corrige as menções reconhecidas no prompt;
“Usar dados do pedido” atualiza os campos. Nenhuma opção inicia geração sozinha.
Múltiplos nomes/idades diferentes exigem corrigir o pedido ou usar os dados da
festa. A conferência é determinística e não interpreta toda forma de texto livre.
Para experimentar a câmera em um celular, o endereço 127.0.0.1 do PC não é
acessível pelo aparelho; este laboratório continua restrito a loopback.

Com ComfyUI aberto e fila vazia, em outro PowerShell:

```powershell
Set-Location -LiteralPath "D:\glass\KidMais Manager\kidmais-manager-convites-simplificar-20261009"
node --experimental-strip-types scripts/convites-comparar-geradores.mjs
```

Temas: astronauta, jardim, dinossauros, safari, viagem no tempo. Mesmos pedidos
visuais e tratamento geométrico; API e modelos têm parâmetros próprios e seeds
não são comparáveis entre fornecedores. Cada combinação tem um UUID fixo.
Executar novamente recupera o pedido, nunca gera uma segunda imagem.
Uma falha suspende os demais casos daquele provedor nesta execução, para evitar
gastar pedidos em uma conta sem saldo ou sem acesso ao modelo.
Erros, cancelamentos e pedidos interrompidos também ficam reservados. O limite
persistente de cinco pedidos Gemini inclui testes manuais no editor; a OpenAI
está sem limite de quantidade por autorização explícita para o laboratório local;
se usar manualmente antes do lote, o lote pode ficar incompleto.

`--somente-comfy` executa apenas os cinco testes locais. Fornecedor sem chave
é marcado pendente. Nenhum resultado é apresentado como aprovado por IA.
Compare imagem, tema, composição e tempo; confira custo real no painel do
fornecedor. A comparação salva HTML, WebP e JSON em
`.local-convites-qa/comparacao-geradores/`. Os campos de notas no HTML são
temporários; imprimir salva sua avaliação. JSON mantém resultados de execução.

Limite de pedidos não é um limite monetário do fornecedor. Não se compra saldo
ou se ativa faturamento automaticamente. Nenhum deploy ou migration nesta tarefa.

Fonte do workflow: https://huggingface.co/black-forest-labs/FLUX.2-klein-base-4B
Fontes das APIs: docs/CONVITES_OPENAI.md e documentação oficial Gemini.
