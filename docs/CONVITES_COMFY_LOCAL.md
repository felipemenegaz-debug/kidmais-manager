# Laboratório local de convites

O editor publicado continua usando Gemini. O laboratório local usa ComfyUI no computador, sem banco, publicação ou alteração de créditos. O servidor Render não consegue acessar o `127.0.0.1` do computador de Felipe.

## Testar pelo botão do editor

Com ComfyUI aberto em `http://127.0.0.1:8188`, executar da raiz deste checkout (sem arquivos `.env`):

```powershell
node scripts/convites-comfy-editor.mjs
```

Abrir `http://127.0.0.1:3070/admin/festas/00000000-0000-4000-8000-000000000001/convite`. Clicar em **Crie uma arte com IA**, escolher **Apenas moldura** ou **Imagem ilustrada**, preparar o pedido e clicar em **Gerar arte no ComfyUI**. Os textos são compostos pelo editor nos dois modos. É possível alternar fundo/topo, salvar rascunho e baixar PNG. A festa e sessão são sintéticas. Rascunho salvo, jobs e artes concluídas sobrevivem ao reinício em `.local-convites-qa/comfy-editor/`; manter o terminal aberto durante o teste.

## Pipeline local — implementação de 11/10/2026

1. Preparação separa os dados da festa do tema, seguida de conferência pelo usuário.
2. Inventário consulta apenas `object_info` do ComfyUI em loopback. Seleção usa exclusivamente workflow instalado e implementado: atualmente FLUX.2 Klein Base 4B. Krea, Z-Image e Wan aparecem como candidatos indisponíveis; não há comparação de qualidade entre modelos nem fallback oculto.
3. Job assíncrono exclusivo na GPU: uma geração, seed registrada, sem reenvio automático. Repetir a mesma chave devolve o mesmo job; payload diferente é recusado. Progresso é mostrado por fase, sem percentual inventado.
4. Correção localizada determinística adiciona painel opaco claro na região dos textos (768×1024); verifica uniformidade do centro. Salva `original.png`, `corrigida.png`, `final.webp` e relatório JSON. A revisão geométrica não verifica tema, anatomia ou letras fora do centro. OCR e revisor visual ainda não estão integrados.
5. **Cancelar entrega** descarta o resultado quando a GPU terminar; não interrompe globalmente outros trabalhos do ComfyUI. Ao reiniciar, jobs incompletos ficam retidos como falha, nunca reenviados. Conferir a fila antes de novo pedido.
6. **Baixar convite animado · 5 segundos** exporta WebM no navegador com estrelas discretas nas laterais e composição textual preservada. Usa a proporção do SVG final; não chama modelo de vídeo. Manter a aba visível para uma animação fluida.

Testes de unidade: `node --test scripts/convites-comfy-pedido.test.mjs scripts/convites-comfy-pipeline.test.mjs`. Teste HTTP explícito, apenas com o laboratório aberto: `$env:COMFY_HTTP_TEST='true'; node --test scripts/convites-comfy-http.test.mjs`. Esse teste usa um pedido de vídeo recusado antes de consumir GPU e verifica origem, festa sintética, requisições concorrentes repetidas e payload alterado.

Próxima etapa técnica: integrar OCR/revisor local e edição guiada por referências; implementar e medir workflows adicionais antes de liberar escolha automática entre eles. Vídeo generativo depende da instalação e validação do Wan. Nenhum modelo adicional foi baixado nesta implementação.

Validação final: 9 testes de unidade e teste HTTP passaram; regressão estática V1 (testes antigos, lint, TypeScript, build) e build final passaram. Revisão independente somente leitura aprovou após correções da persistência e da gravação WebM. Pela interface: moldura e imagem ilustrada geradas, exportação `convite-animado.webm` concluída, rascunho/arte recuperados após restart e cancelamento registrado como CANCELADO sem publicar arte. Cancelamento foi solicitado durante a preparação do workflow; interrupção de uma geração já executando na GPU não foi exercitada. Uma nova geração recebe seed aleatória, conservada nas repetições do mesmo job; workflow API também é salvo para reprodução. Evidência: `.local-convites-qa/comfy-pipeline-interface.png`.

Atualização: antes de gerar, clicar em **Preparar dados e arte**. A preparação determinística aceita pedidos como “Faça um convite do tema de volta para o futuro do aniversario da mariana 10 anos dia 10/10/26”, identifica nome/idade/data e aplica nos campos para conferência. Dois dígitos de ano representam 2000–2099; datas impossíveis ou múltiplas datas/idades são recusadas. Horário/local/endereço permanecem manuais. Não é compreensão geral por LLM nem treinamento: pedidos fora da sintaxe suportada podem exigir correção manual. As orientações da imagem são visíveis em um painel recolhido, com fundo claro, bordas decoradas e área central vazia; não garantem ausência de texto gerado. Trocar a descrição exige preparar novamente. A transformação também acontece no servidor local, sem mudar o Gemini publicado.

Teste real pelo editor em 11/10/2026: o pedido acima identificou Mariana, 10 anos e 2026-10-10. Gerou uma borda clara com carro e engrenagens, sem tipografia observada na ilustração, e manteve os textos legíveis no centro. Salvar rascunho e baixar PNG funcionaram. Ainda faltam horário/local/endereço; a prévia atual mostra placeholders para esses campos, inclusive 00:00. Quatro testes da preparação, regressão estática V1 (testes/lint/TypeScript/build) e revisão independente aprovados. Uma geração não comprova qualidade de todos os temas. Evidência local: `.local-convites-qa/comfy-pedido-interface.png`.

O servidor escuta somente no loopback; Next dev usa a porta 3067. APIs reais nunca são encaminhadas, e publicação, upload, exclusão, referências e gestão de convidados não estão disponíveis. O mesmo identificador de pedido não dispara outra geração. Não expor essas portas à internet.

Em 11/10/2026, o botão gerou uma ilustração de Wall-E/EVE; salvar rascunho e baixar PNG 1080×1800 com imagem no topo funcionaram. Como fundo, os personagens coincidiram com data/endereço: geração funcional não garante composição final, que precisa de inspeção visual.

## Imagem validada em 11/10/2026

- ComfyUI 0.39.2 em `http://127.0.0.1:8188`, RTX 5080 com 16 GB.
- FLUX.2 Klein Base 4B, Qwen3 4B e flux2-vae instalados.
- Workflow nativo: 768×1024, 20 passos, seed fixa; moldura botânica concluída em 17 segundos. Esse tempo é uma medição única, não SLA.
- Resultado em `.local-convites-qa/comfy/`, fora do versionamento.

Da raiz do checkout:

```powershell
node scripts/convites-comfy-local.mjs
node scripts/convites-comfy-local.mjs --prompt "Watercolor invitation border with pale blue stars, completely empty center, no text or logos"
```

O script recusa destino remoto, redirecionamentos e fila ocupada. Não reenvia um pedido após erro/timeout; confira o Console e a fila antes de tentar novamente. O teste consome GPU/energia local, não API paga.

## Vídeo: preparação pendente

Usar o template local **Wan2.2 5B** da biblioteca do ComfyUI. Instalar os três arquivos indicados na documentação oficial:

- `wan2.2_ti2v_5B_fp16.safetensors` em `models/diffusion_models`.
- `umt5_xxl_fp8_e4m3fn_scaled.safetensors` em `models/text_encoders`.
- `wan2.2_vae.safetensors` em `models/vae`.

Fonte: https://docs.comfy.org/tutorials/video/wan/wan2_2

Começar com uma imagem de fundo, clipe curto de 3–5 segundos e resolução pequena suportada pelo workflow. Medir tempo/VRAM antes de aumentar. Usar nós locais; Partner Nodes e Comfy Cloud podem consumir créditos externos. Vídeo ainda não foi gerado ou validado neste laboratório.

Depois de validar o workflow no ComfyUI, exportar em **formato API** e executar:

```powershell
node scripts/convites-comfy-local.mjs --workflow caminho\video-api.json --permitir-workflow-externo
```

O argumento de permissão reconhece que um workflow externo pode conter serviços pagos. O script não muda prompt, seed ou dimensões de arquivos externos; editar esses valores no workflow. Receber MP4/WebM não comprova qualidade visual nem compatibilidade com o editor.

## Motion graphics e integração

No laboratório, o botão de animação exporta o convite composto com estrelas nas bordas. Suporte de mídia de vídeo no produto e geração de cenas animadas continuam pendentes (hoje upload aceita apenas PNG/JPEG/WebP).

O botão já funciona no laboratório sintético descrito acima. Para integração com festas reais e staging remoto, ainda falta um worker local autenticado que busca tarefas autorizadas, valida tenant e envia resultados; não expor a API ComfyUI diretamente à internet. Somente depois dessa integração tratar quotas/créditos e timeout do provedor em testes isolados e revisão independente.

## Comparação de modelos

FLUX instalado permanece como referência. Krea 2 Turbo é candidato para comparação de estilo; usar os mesmos prompts e comparar qualidade da borda, espaço para textos, consistência, tempo e VRAM. Não declarar vencedor sem resultados. Consultar a licença vigente antes de incorporar outro modelo ao serviço comercial.
