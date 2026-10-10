# Gate PostgreSQL completo no SHA congelado, com registro (SHA completo, árvore antes/depois, comando, horários, código).
$ErrorActionPreference = 'Stop'
$P = 'C:\Users\Glass\.codex\worktrees\0997\kidmais-walle-r47-pausa'
$reg = "$P\.local-ux\int\gates\pg-registro.txt"
New-Item -ItemType Directory -Force "$P\.local-ux\int\gates" | Out-Null
$linhas = @()
$linhas += "gate: check:v1:postgres (todas as suítes, cluster descartável próprio, porta 55616)"
$linhas += "comando: powershell -File .local-ux\int\pg-suites.ps1 (node scripts/regressao-v1-postgres.cjs)"
$linhas += "sha: $(git -C $P rev-parse HEAD)"
$linhas += "arvore_antes: [$((git -C $P status --short) -join ' | ')]"
$linhas += "inicio_utc: $((Get-Date).ToUniversalTime().ToString('s'))Z"
& powershell -NoProfile -ExecutionPolicy Bypass -File "$P\.local-ux\int\pg-suites.ps1" *> "$P\.local-ux\int\gates\pg-saida.txt"
$linhas += "fim_utc: $((Get-Date).ToUniversalTime().ToString('s'))Z"
$saida = Get-Content "$P\.local-ux\int\gates\pg-saida.txt"
$codigo = ($saida | Select-String -Pattern 'código de saída do check:v1:postgres: (\d+)' | ForEach-Object { $_.Matches[0].Groups[1].Value }) | Select-Object -Last 1
$linhas += "codigo_saida: $codigo"
$linhas += "resumo: $(($saida | Select-String -Pattern 'PASS suíte|FALHA suíte' | ForEach-Object { $_.Line.Trim() }) -join ' ')"
$linhas += "sha_depois: $(git -C $P rev-parse HEAD)"
$linhas += "arvore_depois: [$((git -C $P status --short) -join ' | ')]"
[IO.File]::WriteAllLines($reg, $linhas, (New-Object Text.UTF8Encoding($false)))
$log = ($saida | Select-String -Pattern 'log completo: (.+)$' | ForEach-Object { $_.Matches[0].Groups[1].Value.Trim() }) | Select-Object -Last 1
if ($log -and (Test-Path $log)) { Copy-Item $log "$P\.local-ux\int\gates\pg-suites.log" }
