# Erros no cadastro de pacotes — 22/10/2026


## 22/10/2026 — Erros no cadastro de pacotes

Solicitação: aviso visível e identificação dos campos a corrigir. Nas imagens, o máximo do pacote é 50 e a quarta faixa termina em 55. A correção deve permitir ao usuário decidir entre reduzir a faixa e aumentar o limite, sem alterar os valores automaticamente.

Implementação local em D:/glass/KidMais Manager/kidmais-manager-pacotes-erros-20261022, branch codex/pacotes-erros-campos-20261022, base 0420c91. Resumo recebe foco e rolagem ao tentar salvar ou receber erro; links levam aos campos; campos têm borda, mensagem, aria-invalid e aria-describedby. Validação reativa para limites, sobreposição, preço, duração, nome e dias sem horário. Limite de 40 linhas no botão adicionar. Erros operacionais continuam no resumo, sem atribuição artificial a campos.

Validações: 8/8 testes locais, TypeScript e ESLint aprovados. Revisão independente identificou foco durante digitação e confirmação de sucesso antiga; ambos corrigidos. Build tentou compilar, mas a obtenção de Google Fonts falhou com ENOTFOUND fonts.googleapis.com. Validação visual desktop/mobile e homologação permanecem pendentes. Sem banco, push ou deploy. Documentação técnica: docs/evidencias/pacotes-erros-campos-20261022.md no checkout. Próximo passo: validar visualmente e concluir build em ambiente com fontes disponíveis antes de publicar.

Resultado final: build terminou com EPERM ao criar .next/server/app/preview-ux/festa-financeiro, além das falhas DNS de fontes registradas. Revisão independente do delta final sem novos achados; não equivale a validação visual.
