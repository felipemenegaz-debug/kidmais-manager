# Proteção do orçamento — evidência da rodada 10 (06/10/2026)

Sem chave, sem rede, sem banco. O livro REAL só foi lido (estado, conferir) e ficou com o mesmo sha256; as recusas de cota e de desvio usaram um livro temporário de teste (copiado o consumo do dia), apagado no fim. Script: `scratchpad\evidencia-orcamento-r10.ps1` (fora do repositório).

```
## 1. Livro único REAL (só leitura)
    Livro: C:\Users\Glass\.kidmais-walle\uso-ia\livro.jsonl
    Dia 2026-10-06: 238229 tokens e US$ 0.012981 de 300000 tokens e US$ 0.20 (restam 61771 tokens e US$ 0.187019).
## 2. Avaliação real pedida agora (rodada 10 x holdout 9, SEM chave): recusada pelo livro antes de qualquer chave/rede
    Recusado: o teto de hoje não comporta esta rodada (usado hoje no livro único: 238229 tokens, US$ 0.01298, 0 em aberto; restam 61771 tokens para 80 mensagens).
    código de saída: 3 (3 = recusado pelo teto/livro)
    resultado gravado? False
## 2b. Medição paga pelo lançador (comparar-ia.ps1, rodadas r10 x h10, r10 x h9, antes x h8): saldo conferido ANTES da chave
    Medição do Wall-e em modo IA REAL
      Rodadas, nesta ordem: rodada 10 x holdout 10, rodada 10 x holdout 9, antes x holdout 8 (80 cada)
      Modelo: OpenAI gpt-6-luna (ECONOMY, reasoning none), timeout 15 s, sem fallback; uma chamada por mensagem
      Teto: US$ 0,20 e 300.000 tokens por dia para TUDO (avaliadores e demonstrações), pelo livro único
      Estimativa: ~80 mil tokens e ~US$ 0,005 por rodada (a rodada só começa se 98 mil tokens couberem); 2-3 min cada
      Ctrl+C interrompe; o que já foi gasto (e a chamada no ar, pelo máximo) fica no livro.
      Rede: só https://api.openai.com/v1/. Banco: nenhum (as demonstrações são só lidas). Nada é enviado a cliente.
    
    Consumo de hoje (antes de pedir a chave):
      demo-original-55524: parada (porta livre); nada lido.
      demo-r2-55530: parada (porta livre); nada lido.
      Livro: C:\Users\Glass\.kidmais-walle\uso-ia\livro.jsonl
      Dia 2026-10-06: 238229 tokens e US$ 0.012981 de 300000 tokens e US$ 0.20 (restam 61771 tokens e US$ 0.187019).
    Recusado: o saldo de hoje não comporta 98000 tokens (usado: 238229 tokens, US$ 0.012981; restam 61771).
    Sem saldo no livro único para uma rodada (98 mil tokens): a chave não é pedida e nenhuma chamada é feita. Rode no dia 
    seguinte.
     
    código de saída: 1 (a chave não foi pedida)
## 3. Desvio do livro por variável de ambiente SEM a marca de teste: recusado (LIVRO_USO_DESVIADO)
    Recusado: LIVRO_USO_DESVIADO: KIDMAIS_WALLE_LIVRO_USO/LEGADO só valem em teste (KIDMAIS_WALLE_LIVRO_TESTE=1); remova-os para usar o livro único.
    código de saída: 3; livro temporário criado? False
## 4. Livro TEMPORÁRIO de teste com o consumo de hoje copiado (238.229 tokens): cota acima do saldo é recusada
    semear: semeado
    a) cota de 98.000 tokens (uma rodada de 80 mensagens):
       Recusado: a cota não cabe no teto de hoje (usado: 238229 tokens, US$ 0.012981).
       código de saída: 3
    b) cota de 50.000 tokens (cabe):
       cota-evidencia-b-muwrub5t
       código de saída: 0
    c) mais 20.000 tokens com a cota b aberta (contando pelo máximo):
       Recusado: a cota não cabe no teto de hoje (usado: 288229 tokens, US$ 0.015981).
       código de saída: 3
    Livro: C:\Users\Glass\AppData\Local\Temp\kidmais-livro-evidencia-f13ecff6\livro.jsonl
    Dia 2026-10-06: 288229 tokens e US$ 0.015981 de 300000 tokens e US$ 0.20 (restam 11771 tokens e US$ 0.184019).
      em aberto cota cota-evidencia-b-muwrub5t (evidencia-b): 50000 tokens, US$ 0.003, desde 2026-10-06T14:26:01.601Z, pid 41064
## 5. Livro REAL intacto
    linhas antes/depois: 862/862; sha256 igual: True
```
