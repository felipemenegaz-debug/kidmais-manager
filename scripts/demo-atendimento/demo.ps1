# Demonstração local do atendimento WhatsApp (transporte simulado; IA, fila, worker, recepção e banco descartável reais).
#
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao subir      # cluster descartável novo
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao preparar   # schema (062, com a 060) + dados sintéticos
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao iniciar    # Next (tela) + simulador; pede a chave mascarada
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao encerrar   # para tudo e remove SÓ o diretório descartável
#
# Alvo fixo: 127.0.0.1:55498, cluster_name kidmais_descartavel, diretório $DIR abaixo. Nunca usa 5432, kidmais_manager,
# DATABASE_URL/PG* herdados, .env*, Render ou Gupshup. A chave de IA é digitada mascarada, só entra no processo do
# simulador (o Next não a recebe) e nunca é gravada ou impressa.
param([Parameter(Mandatory = $true)][ValidateSet('subir', 'preparar', 'iniciar', 'encerrar')][string]$Acao)
$ErrorActionPreference = 'Stop'
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$bin = 'C:\Program Files\PostgreSQL\18\bin'
$DIR = 'C:\Users\Glass\AppData\Local\Temp\kidmais-pg-demo-atendimento\data'
$PORTA = 55498
# Node 22.23.2 (versão declarada do projeto): DEMO_NODE, ou o executável já usado nos gates desta máquina.
$node = $env:DEMO_NODE
if (-not $node) { $node = 'C:\Users\Glass\AppData\Local\Temp\claude\D--glass-KidMais-Manager-kidmais-manager-ai-master\d4796071-ef3c-4c91-a3b8-c836972d8bb6\scratchpad\node22\node-v22.23.2-win-x64\node.exe' }
if (-not (Test-Path $node)) { throw 'Node 22 não encontrado: defina DEMO_NODE.' }
if ((& $node --version) -notmatch '^v22\.') { throw 'A demonstração exige Node 22.' }
$saida = Join-Path $raiz '.local-ux\demo-atendimento'
$pids = Join-Path $saida 'processos.json'
New-Item -ItemType Directory -Force $saida | Out-Null
$herdadas = @(Get-ChildItem Env: | Where-Object { $_.Name -eq 'DATABASE_URL' -or $_.Name -like 'PG*' } | Select-Object -ExpandProperty Name)
foreach ($n in $herdadas) { Remove-Item "Env:$n" }

function Identidade([string]$banco) {
  $r = & "$bin\psql.exe" -h 127.0.0.1 -p $PORTA -U kidmais_descartavel -d $banco -X -At -c "SELECT current_setting('cluster_name')||'|'||host(inet_server_addr())||'|'||inet_server_port()||'|'||current_user||'|'||(SELECT count(*) FROM pg_database WHERE lower(datname)='kidmais_manager')||'|'||current_setting('data_directory')"
  if ($LASTEXITCODE -ne 0) { throw 'Cluster descartável não respondeu.' }
  $esperado = "kidmais_descartavel|127.0.0.1|$PORTA|kidmais_descartavel|0|$($DIR.Replace('\','/'))"
  if ("$r".Trim() -cne $esperado) { throw "IDENTIDADE DIVERGENTE: $r" }
  Write-Host "Identidade conferida: $r"
}
function PortaLivre([int]$p) { -not (Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue) }

switch ($Acao) {
  'subir' {
    if (Test-Path $DIR) { throw "PARAR: $DIR já existe." }
    if (-not (PortaLivre $PORTA)) { throw "PARAR: porta $PORTA ocupada (outro cluster?). Nada foi feito." }
    & "$bin\initdb.exe" -D $DIR -U kidmais_descartavel --auth=trust --locale=C --encoding=UTF8 | Out-File (Join-Path $saida 'initdb.log')
    if ($LASTEXITCODE -ne 0) { throw 'initdb falhou.' }
    Add-Content (Join-Path $DIR 'postgresql.conf') "`n# Demonstração do atendimento (descartável)`nlisten_addresses = '127.0.0.1'`nport = $PORTA`ncluster_name = 'kidmais_descartavel'`nmax_connections = 60`ndatestyle = 'iso, mdy'`n"
    Set-Content (Join-Path $DIR 'pg_hba.conf') "host all kidmais_descartavel 127.0.0.1/32 trust"
    & "$bin\pg_ctl.exe" -D $DIR -l (Join-Path $saida 'postgres.log') -w start | Out-Null
    Identidade 'postgres'
  }
  'preparar' {
    Identidade 'postgres'
    $env:KIDMAIS_POSTGRES_DESCARTAVEL = 'kidmais_pacotes_v1_descartavel'
    $env:KIDMAIS_DESCARTAVEL_PORTA = "$PORTA"
    $env:KIDMAIS_DESCARTAVEL_AUTORIZACAO = "127.0.0.1:$PORTA/kidmais_pacotes_v1_descartavel"
    & $node --experimental-strip-types --no-warnings (Join-Path $PSScriptRoot 'preparar.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Preparação falhou.' }
  }
  'iniciar' {
    Identidade 'postgres'
    if (Get-ChildItem $raiz -Filter '.env*' -Force -File -ErrorAction SilentlyContinue) { throw 'PARAR: existe .env* no checkout; o Next o carregaria. Nada foi iniciado.' }
    foreach ($p in 3040, 3041) { if (-not (PortaLivre $p)) { throw "PARAR: porta $p ocupada." } }
    $cred = Get-Content (Join-Path $saida 'credenciais-locais.json') -Raw | ConvertFrom-Json
    # Ambiente comum (sem segredo externo): banco descartável, canal "staging" LOCAL com receptor e contatos sintéticos.
    $comum = @{
      DATABASE_URL = "postgresql://kidmais_descartavel@127.0.0.1:$PORTA/kidmais_pacotes_v1_descartavel"
      KIDMAIS_DEPLOY_ENV = 'staging'; WHATSAPP_ATENDIMENTO_RECEPTOR = 'staging'
      WHATSAPP_ATENDIMENTO_RECEIVE_ENABLED = 'true'; WHATSAPP_ATENDIMENTO_ENABLED = 'true'
      WHATSAPP_ATENDIMENTO_EMPRESA_ID = $cred.empresa_id
      WHATSAPP_ATENDIMENTO_CONTATOS_PERMITIDOS = '5561900000001,5561900000002,5561900000003'
      INTELIGENCIA_ENABLED = 'true'
      AI_PROVIDER_PRIMARY = 'OPENAI'; AI_PROVIDER_ECONOMY = 'OPENAI'
      AI_OPENAI_MODEL_ECONOMY = 'gpt-6-luna'; AI_OPENAI_REASONING_EFFORT_ECONOMY = 'none'
      AI_PRICING_JSON = '{"moeda":"USD","modelos":{"OPENAI:gpt-6-luna":{"entrada":0.10,"saida":0.50,"cache":0.01},"OPENAI:modelo-inexistente-demo":{"entrada":0.10,"saida":0.50,"cache":0.01}}}'
      AI_BUDGET_JSON = '{"moeda":"USD","porEmpresa":{"tokensDiario":300000,"custoDiario":0.20,"tokensMensal":300000,"custoMensal":0.20}}'
      IDENTIDADE_OTP_PROVIDER = 'console'
    }
    foreach ($k in $comum.Keys) { Set-Item "Env:$k" $comum[$k] }
    foreach ($n in 'GUPSHUP_API_KEY', 'GUPSHUP_SOURCE', 'GUPSHUP_WEBHOOK_SECRET', 'WHATSAPP_ATENDIMENTO_WORKER_SECRET', 'OPENAI_API_KEY', 'DEEPSEEK_API_KEY') { Remove-Item "Env:$n" -ErrorAction SilentlyContinue }
    # 1) Next (tela de Atendimento) SEM a chave de IA: segredo de sessão aleatório só desta execução.
    $bytes = New-Object byte[] 48; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $env:ADMIN_AUTH_SECRET = [Convert]::ToBase64String($bytes); $bytes = $null
    $env:ADMIN_AUTH_ORIGIN = 'http://127.0.0.1:3040'
    $env:KIDMAIS_FESTA_ISOLADO = 'true'; $env:KIDMAIS_FESTA_AMBIENTE = 'ux'
    $next = Start-Process -FilePath $node -ArgumentList 'node_modules\next\dist\bin\next', 'dev', '-p', '3040', '--hostname', '127.0.0.1' -WorkingDirectory $raiz -RedirectStandardOutput (Join-Path $saida 'next.log') -RedirectStandardError (Join-Path $saida 'next.err.log') -PassThru -WindowStyle Hidden
    Remove-Item Env:ADMIN_AUTH_SECRET
    # 2) Simulador COM a chave, digitada mascarada; removida deste processo logo depois de iniciar o filho.
    $seguro = Read-Host -AsSecureString 'Chave da API OpenAI para a demonstração (mascarada)'
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro)
    try { $env:OPENAI_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    try {
      $sim = Start-Process -FilePath $node -ArgumentList '--experimental-strip-types', '--no-warnings', '--import', './scripts/demo-atendimento/registrar.mjs', 'scripts/demo-atendimento/simulador.mjs' -WorkingDirectory $raiz -RedirectStandardOutput (Join-Path $saida 'simulador.log') -RedirectStandardError (Join-Path $saida 'simulador.err.log') -PassThru -WindowStyle Hidden
    } finally { Remove-Item Env:OPENAI_API_KEY -ErrorAction SilentlyContinue }
    @{ next = $next.Id; simulador = $sim.Id } | ConvertTo-Json | Set-Content $pids
    Write-Host 'Iniciado. Aguarde a compilação do Next (até 1 minuto).'
    Write-Host 'Cliente (simulador):  http://127.0.0.1:3041'
    Write-Host 'Atendente (tela):     http://127.0.0.1:3040/admin/atendimento'
    Write-Host "Logins sintéticos:    $(Join-Path '.local-ux\demo-atendimento' 'credenciais-locais.json')"
  }
  'encerrar' {
    if (Test-Path $pids) {
      $p = Get-Content $pids -Raw | ConvertFrom-Json
      foreach ($id in $p.next, $p.simulador) { if ($id) { & taskkill /PID $id /T /F 2>$null | Out-Null } }
      Remove-Item $pids
    }
    if (Test-Path $DIR) {
      Identidade 'postgres'
      & "$bin\pg_ctl.exe" -D $DIR -m fast -w stop | Out-Null
      Start-Sleep -Seconds 2
      if (-not (PortaLivre $PORTA)) { throw "Porta $PORTA ainda ocupada; o diretório NÃO foi removido." }
      Remove-Item -LiteralPath $DIR -Recurse -Force
    }
    $dist = Join-Path $raiz '.next-festa-dev'; if (Test-Path $dist) { Remove-Item -LiteralPath $dist -Recurse -Force }
    $c = Join-Path $saida 'credenciais-locais.json'; if (Test-Path $c) { Remove-Item -LiteralPath $c -Force }
    Write-Host "Encerrado: processos parados; somente $DIR removido; build de desenvolvimento e credenciais sintéticas apagados."
  }
}
