# Gate PostgreSQL completo no SHA congelado, com registro: SHA completo, árvore antes/depois, comando, horários e os DOIS
# códigos de saída (B3): o do executor (check:v1:postgres, lido da saída dele) e o do script externo (powershell filho).
$ErrorActionPreference = 'Stop'
$P = 'C:\Users\Glass\.codex\worktrees\0997\kidmais-walle-r47-limite'
$G = "$P\.local-ux\int\gates"
New-Item -ItemType Directory -Force $G | Out-Null
$linhas = @()
$linhas += 'gate: check:v1:postgres (todas as suítes, cluster descartável próprio, porta 55616)'
$linhas += 'comando: powershell -File .local-ux\int\pg-suites.ps1  (executa node scripts/regressao-v1-postgres.cjs)'
$linhas += "sha: $(git -C $P rev-parse HEAD)"
$linhas += "arvore_antes: [$((git -C $P status --short) -join ' | ')]"
$linhas += "inicio_utc: $((Get-Date).ToUniversalTime().ToString('s'))Z"
& powershell -NoProfile -ExecutionPolicy Bypass -File "$P\.local-ux\int\pg-suites.ps1" *> "$G\pg-saida.txt"
$script = $LASTEXITCODE
$linhas += "fim_utc: $((Get-Date).ToUniversalTime().ToString('s'))Z"
$saida = Get-Content "$G\pg-saida.txt"
$executor = ($saida | Select-String -Pattern 'check:v1:postgres: (\d+)' | ForEach-Object { $_.Matches[0].Groups[1].Value }) | Select-Object -Last 1
$linhas += "codigo_executor_check_v1_postgres: $executor"
$linhas += "codigo_script_externo_powershell: $script"
$linhas += "resumo: $(($saida | Select-String -Pattern 'PASS suíte|FALHA suíte' | ForEach-Object { $_.Line.Trim() }) -join ' ')"
$linhas += "sha_depois: $(git -C $P rev-parse HEAD)"
$linhas += "arvore_depois: [$((git -C $P status --short) -join ' | ')]"
[IO.File]::WriteAllLines("$G\pg-registro.txt", $linhas, (New-Object Text.UTF8Encoding($false)))
$log = ($saida | Select-String -Pattern 'log completo: (.+)$' | ForEach-Object { $_.Matches[0].Groups[1].Value.Trim() }) | Select-Object -Last 1
if ($log -and (Test-Path $log)) { Copy-Item $log "$G\pg-suites.log" }