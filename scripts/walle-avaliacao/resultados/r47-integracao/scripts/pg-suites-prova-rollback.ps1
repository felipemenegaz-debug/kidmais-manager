# Suítes PostgreSQL da PROVA DE ROLLBACK (código do staging 9ddb955 + schema integrado) (check:v1:postgres oficial, todas as suítes por padrão) num cluster descartável PRÓPRIO (adaptado da fase B):
# diretório próprio (diretorio-proprio.ps1 da integração de staging), 127.0.0.1:55616, cluster_name kidmais_descartavel,
# locale C, max_connections 60. Sem DATABASE_URL nem PG*; nenhum outro cluster é tocado. Parada e remoção comprovadas.
param([string]$Somente = '', [switch]$SoCatalogo)
$ErrorActionPreference = 'Stop'
$SI = 'C:\Users\Glass\.codex\worktrees\0997\kidmais-prova-rollback-r47\.local-ux\prova'
. (Join-Path $SI 'diretorio-proprio.ps1')
$W = 'C:\Users\Glass\.codex\worktrees\0997\kidmais-prova-rollback-r47'
$NODE = 'C:\Users\Glass\AppData\Local\Temp\claude\D--glass-KidMais-Manager-kidmais-manager-ai-master\d4796071-ef3c-4c91-a3b8-c836972d8bb6\scratchpad\node22\node-v22.23.2-win-x64\node.exe'
$BIN = 'C:\Program Files\PostgreSQL\18\bin'; $PORTA = 55616
foreach ($n in @(Get-ChildItem Env: | Where-Object { $_.Name -eq 'DATABASE_URL' -or $_.Name -like 'PG*' } | Select-Object -ExpandProperty Name)) { Remove-Item "Env:$n" }
if (Get-NetTCPConnection -LocalPort $PORTA -State Listen -ErrorAction SilentlyContinue) { throw "porta $PORTA ocupada" }
$log = Join-Path $W ".local-ux\prova\pg-suites-$(Get-Date -Format 'yyyyMMdd-HHmmss').log"
$proprio = $null; $subiu = $false; $data = $null; $codigo = $null
try {
  $proprio = New-StDiretorioProprio 'C:\Users\Glass\AppData\Local\Temp' 'kidmais-pg-prova-r47-'
  $data = Join-Path $proprio.base 'data'
  & { $ErrorActionPreference = 'Continue'; & "$BIN\initdb.exe" -D $data -U kidmais_descartavel --auth=trust --locale=C --encoding=UTF8 *> $null }
  [IO.File]::AppendAllText((Join-Path $data 'postgresql.conf'), "`nlisten_addresses = '127.0.0.1'`nport = $PORTA`ncluster_name = 'kidmais_descartavel'`nmax_connections = 60`ndatestyle = 'iso, mdy'`n", (New-Object Text.UTF8Encoding($false)))
  $subiu = $true
  $p = Start-Process "$BIN\pg_ctl.exe" -ArgumentList @('-D', "`"$data`"", '-l', "`"$($proprio.base)\s.log`"", '-w', 'start') -WindowStyle Hidden -PassThru; $null = $p.Handle; $null = $p.WaitForExit(90000)
  $env:KIDMAIS_POSTGRES_DESCARTAVEL = 'kidmais_pacotes_v1_descartavel'
  $env:KIDMAIS_DESCARTAVEL_PORTA = "$PORTA"
  $env:KIDMAIS_DESCARTAVEL_AUTORIZACAO = "127.0.0.1:$PORTA/kidmais_pacotes_v1_descartavel"
  # Candidata: sem filtro = TODAS as suítes PostgreSQL do repositório (as de staging inclusive).
  if ($Somente) { $env:KIDMAIS_POSTGRES_SOMENTE = $Somente }
  $env:PATH = "$(Split-Path $NODE);$env:PATH"
  Push-Location $W
  try {
    & { $ErrorActionPreference = 'Continue'; & $NODE .local-ux/prova/prova-catalogo.cjs *>&1 | ForEach-Object { "$_" } | Tee-Object -FilePath ($log -replace 'pg-suites', 'prova-catalogo') }
    "código de saída da prova de catálogo: $LASTEXITCODE"
    if (-not $SoCatalogo) { & { $ErrorActionPreference = 'Continue'; & $NODE scripts/regressao-v1-postgres.cjs *>&1 | ForEach-Object { "$_" } | Tee-Object -FilePath $log | Select-String -Pattern '^(---|# (pass|fail)|not ok|ok \d|=== |receita|PASS|FALHA|Error)' | ForEach-Object { "  $_" } } }
    $codigo = $LASTEXITCODE
  } finally { Pop-Location }
} finally {
  if ($subiu) { $p = Start-Process "$BIN\pg_ctl.exe" -ArgumentList @('-D', "`"$data`"", '-m', 'fast', '-w', 'stop') -WindowStyle Hidden -PassThru; $null = $p.Handle; $null = $p.WaitForExit(90000) }
  if ($proprio) {
    $limite = (Get-Date).AddSeconds(30)
    do { $par = Test-StClusterParado $BIN $data $PORTA; if ($par.parado) { break }; Start-Sleep -Milliseconds 500 } while ((Get-Date) -lt $limite)
    "  limpeza: " + (Remove-StDiretorioProprio $proprio $par.parado ($par.motivos -join '; '))
  }
}
"código de saída do check:v1:postgres: $codigo; log completo: $log"





