# Gate PostgreSQL com registro completo: SHA e árvore antes/depois, comando, horários e os DOIS códigos de saída (o do
# executor check:v1:postgres, lido da saída dele, e o do script externo, powershell filho). -Info acrescenta linhas
# (ex.: blob e sha256 do teste). Saídas em -Saida: <Rotulo>-registro.txt, <Rotulo>-saida.txt, <Rotulo>-suites.log.
param([Parameter(Mandatory = $true)][string]$W, [Parameter(Mandatory = $true)][string]$Saida, [Parameter(Mandatory = $true)][string]$Rotulo,
      [string]$Somente = '', [string[]]$Info = @())
$ErrorActionPreference = 'Stop'
$SI = 'C:\Users\Glass\.codex\worktrees\0997\kidmais-walle-r47-renumera\.local-ux\int'
New-Item -ItemType Directory -Force $Saida | Out-Null
$linhas = @()
$linhas += "gate: check:v1:postgres ($(if ($Somente) { "somente $Somente" } else { 'todas as suítes' }); cluster descartável próprio, porta 55616)"
$linhas += "comando: powershell -File .local-ux\int\pg-suites.ps1 -W $W$(if ($Somente) { " -Somente $Somente" })  (executa node scripts/regressao-v1-postgres.cjs na worktree)"
$linhas += "worktree: $W"
$linhas += "sha: $(git -C $W rev-parse HEAD)"
$linhas += "arvore_antes: [$((git -C $W status --short) -join ' | ')]"
$linhas += $Info
$linhas += "inicio_utc: $((Get-Date).ToUniversalTime().ToString('s'))Z"
$saidaArq = Join-Path $Saida "$Rotulo-saida.txt"
$argsPg = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "$SI\pg-suites.ps1", '-W', $W)
if ($Somente) { $argsPg += @('-Somente', $Somente) }  # -File não aceita -Somente vazio ("falta um argumento")
& powershell @argsPg *> $saidaArq
$script = $LASTEXITCODE
$linhas += "fim_utc: $((Get-Date).ToUniversalTime().ToString('s'))Z"
$txt = Get-Content $saidaArq
$executor = ($txt | Select-String -Pattern 'check:v1:postgres: (\d+)' | ForEach-Object { $_.Matches[0].Groups[1].Value }) | Select-Object -Last 1
$linhas += "codigo_executor_check_v1_postgres: $executor"
$linhas += "codigo_script_externo_powershell: $script"
$linhas += "resumo: $(($txt | Select-String -Pattern 'PASS suíte|FALHA suíte' | ForEach-Object { $_.Line.Trim() }) -join ' ')"
$linhas += "sha_depois: $(git -C $W rev-parse HEAD)"
$linhas += "arvore_depois: [$((git -C $W status --short) -join ' | ')]"
[IO.File]::WriteAllLines((Join-Path $Saida "$Rotulo-registro.txt"), $linhas, (New-Object Text.UTF8Encoding($false)))
$log = ($txt | Select-String -Pattern 'log completo: (.+)$' | ForEach-Object { $_.Matches[0].Groups[1].Value.Trim() }) | Select-Object -Last 1
if ($log -and (Test-Path $log)) { Copy-Item $log (Join-Path $Saida "$Rotulo-suites.log") }
