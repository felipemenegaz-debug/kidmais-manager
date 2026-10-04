# Demonstração local do atendimento WhatsApp (transporte simulado; IA, fila, worker, recepção e banco descartável reais).
#
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao verificar  # offline: mostra o ambiente explícito, não inicia nada
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao subir      # cluster descartável novo
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao preparar   # schema (062, com a 060) + dados sintéticos
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao iniciar    # Next (tela) + simulador; pede a chave mascarada
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao encerrar   # para os processos DESTA demo e remove só o que ela criou
#
# Ambiente: os processos filhos NÃO herdam o ambiente de quem chama. Cada um recebe só as variáveis essenciais do
# sistema (lista fixa) mais as variáveis explícitas da demonstração; AI_*, OPENAI_*, DEEPSEEK_*, GUPSHUP_*, WHATSAPP_*,
# DATABASE_*, PG*, NODE_OPTIONS e afins da sessão do usuário são ignorados.
# Processos: cada um é registrado com PID, horário de criação, executável e marcador da execução; o encerramento só
# age depois de conferir os quatro (PID sozinho não basta). Build: diretório exclusivo .next-demo-atendimento, apagado
# somente se esta execução o criou. A chave de IA é digitada mascarada, só entra no simulador e nunca é gravada.
param([Parameter(Mandatory = $true)][ValidateSet('verificar', 'subir', 'preparar', 'iniciar', 'encerrar')][string]$Acao)
$ErrorActionPreference = 'Stop'
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$bin = 'C:\Program Files\PostgreSQL\18\bin'
$DIR = 'C:\Users\Glass\AppData\Local\Temp\kidmais-pg-demo-atendimento\data'
$PORTA = 55498
$PORTA_NEXT = 3040; $PORTA_SIM = 3041
$DIST = Join-Path $raiz '.next-demo-atendimento'
# Node 22.23.2 (versão declarada do projeto): DEMO_NODE, ou o executável já usado nos gates desta máquina.
$node = $env:DEMO_NODE
if (-not $node) { $node = 'C:\Users\Glass\AppData\Local\Temp\claude\D--glass-KidMais-Manager-kidmais-manager-ai-master\d4796071-ef3c-4c91-a3b8-c836972d8bb6\scratchpad\node22\node-v22.23.2-win-x64\node.exe' }
if (-not (Test-Path $node)) { throw 'Node 22 não encontrado: defina DEMO_NODE.' }
if ((& $node --version) -notmatch '^v22\.') { throw 'A demonstração exige Node 22.' }
$saida = Join-Path $raiz '.local-ux\demo-atendimento'
$registro = Join-Path $saida 'processos.json'
New-Item -ItemType Directory -Force $saida | Out-Null
foreach ($n in @(Get-ChildItem Env: | Where-Object { $_.Name -eq 'DATABASE_URL' -or $_.Name -like 'PG*' } | Select-Object -ExpandProperty Name)) { Remove-Item "Env:$n" }

# ---------- Ambiente explícito dos filhos ----------
$PATH_FILHOS = "$(Split-Path $node);$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\WindowsPowerShell\v1.0"
function Get-AmbienteDemo([string]$empresaId) {
  @{
    PATH = $PATH_FILHOS
    DATABASE_URL = "postgresql://kidmais_descartavel@127.0.0.1:$PORTA/kidmais_pacotes_v1_descartavel"
    KIDMAIS_DEPLOY_ENV = 'staging'; WHATSAPP_ATENDIMENTO_RECEPTOR = 'staging'
    WHATSAPP_ATENDIMENTO_RECEIVE_ENABLED = 'true'; WHATSAPP_ATENDIMENTO_ENABLED = 'true'
    WHATSAPP_ATENDIMENTO_EMPRESA_ID = $empresaId
    WHATSAPP_ATENDIMENTO_CONTATOS_PERMITIDOS = '5561900000001,5561900000002,5561900000003'
    INTELIGENCIA_ENABLED = 'true'
    # IA fixada: endpoint oficial, FAQ em ECONOMY, modelo e esforço, sem fallback nem nova tentativa, timeout explícito.
    AI_OPENAI_BASE_URL = 'https://api.openai.com/v1'
    AI_WORKLOAD_TIERS = '{"FAQ":"ECONOMY"}'
    AI_PROVIDER_PRIMARY = 'OPENAI'; AI_PROVIDER_ECONOMY = 'OPENAI'
    AI_OPENAI_MODEL_ECONOMY = 'gpt-6-luna'; AI_OPENAI_REASONING_EFFORT_ECONOMY = 'none'
    AI_FALLBACK_ENABLED = 'false'; AI_MODEL_MAX_RETRIES = '0'; AI_MODEL_TIMEOUT_MS = '15000'
    AI_PRICING_JSON = '{"moeda":"USD","modelos":{"OPENAI:gpt-6-luna":{"entrada":0.10,"saida":0.50,"cache":0.01},"OPENAI:modelo-inexistente-demo":{"entrada":0.10,"saida":0.50,"cache":0.01}}}'
    AI_BUDGET_JSON = '{"moeda":"USD","porEmpresa":{"tokensDiario":300000,"custoDiario":0.20,"tokensMensal":300000,"custoMensal":0.20}}'
    IDENTIDADE_OTP_PROVIDER = 'console'
    NEXT_TELEMETRY_DISABLED = '1'
    DEMO_SIMULADOR_PORTA = "$PORTA_SIM"; DEMO_NEXT_PORTA = "$PORTA_NEXT"
  }
}
function Mascarar([string]$nome, [string]$valor) { if ($nome -match 'KEY|SECRET|SENHA|TOKEN') { '<definido, oculto>' } else { $valor } }

# ---------- Processos com identidade (biblioteca compartilhada com o teste offline) ----------
. (Join-Path $PSScriptRoot 'processos.ps1')
function Identidade([string]$banco) {
  $r = & "$bin\psql.exe" -h 127.0.0.1 -p $PORTA -U kidmais_descartavel -d $banco -X -At -c "SELECT current_setting('cluster_name')||'|'||host(inet_server_addr())||'|'||inet_server_port()||'|'||current_user||'|'||(SELECT count(*) FROM pg_database WHERE lower(datname)='kidmais_manager')||'|'||current_setting('data_directory')"
  if ($LASTEXITCODE -ne 0) { throw 'Cluster descartável não respondeu.' }
  $esperado = "kidmais_descartavel|127.0.0.1|$PORTA|kidmais_descartavel|0|$($DIR.Replace('\','/'))"
  if ("$r".Trim() -cne $esperado) { throw "IDENTIDADE DIVERGENTE: $r" }
  Write-Host "Identidade conferida: $r"
}
# O next dev reescreve estes arquivos versionados para apontar ao distDir ativo: guardados ao iniciar, devolvidos ao encerrar.
$GERADOS = 'next-env.d.ts', 'tsconfig.json'
function Guardar-Gerados([string]$pasta) {
  $d = Join-Path $pasta 'gerados-originais'; New-Item -ItemType Directory $d | Out-Null
  foreach ($f in $GERADOS) { Copy-Item -LiteralPath (Join-Path $raiz $f) -Destination (Join-Path $d $f) }
}
function Restaurar-Gerados([string]$pasta) {
  $d = Join-Path $pasta 'gerados-originais'; if (-not (Test-Path $d)) { return }
  foreach ($f in $GERADOS) {
    $orig = Join-Path $d $f; $atual = Join-Path $raiz $f
    if ((Get-FileHash $orig).Hash -ne (Get-FileHash $atual).Hash) { Copy-Item -LiteralPath $orig -Destination $atual -Force; Write-Host "  $f devolvido ao conteúdo de antes da execução." }
  }
}
function PortaLivre([int]$p) { -not (Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue) }

switch ($Acao) {
  'verificar' {
    Write-Host "Node: $node ($(& $node --version))"
    Write-Host ("Checkout sem .env*: {0}" -f (-not (Get-ChildItem $raiz -Filter '.env*' -Force -File -ErrorAction SilentlyContinue)))
    Write-Host ("Build exclusivo {0}: {1}" -f $DIST, $(if (Test-Path $DIST) { 'JÁ EXISTE (iniciar vai parar)' } else { 'ausente' }))
    foreach ($p in $PORTA, $PORTA_NEXT, $PORTA_SIM) { Write-Host ("Porta {0}: {1}" -f $p, $(if (PortaLivre $p) { 'livre' } else { 'OCUPADA' })) }
    Write-Host ("Diretório descartável {0}: {1}" -f $DIR, $(if (Test-Path $DIR) { 'existe' } else { 'ausente' }))
    $amb = Get-AmbienteDemo '<empresa sintética>'
    Write-Host 'Ambiente explícito dos filhos (além das essenciais do sistema; nada mais é herdado):'
    foreach ($k in ($amb.Keys | Sort-Object)) { Write-Host ("  {0}={1}" -f $k, (Mascarar $k $amb[$k])) }
    Write-Host '  Só o Next: ADMIN_AUTH_SECRET=<aleatório, oculto>, ADMIN_AUTH_ORIGIN, KIDMAIS_FESTA_ISOLADO=true, KIDMAIS_FESTA_AMBIENTE=demo-atendimento'
    Write-Host '  Só o simulador: OPENAI_API_KEY=<digitada, oculta>'
    Write-Host ('Essenciais repassadas: ' + ($ESSENCIAIS -join ', '))
    Write-Host 'Nada foi iniciado, conectado ou alterado.'
  }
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
    if (Test-Path $registro) { throw 'PARAR: já há uma execução registrada; rode -Acao encerrar antes.' }
    Identidade 'postgres'
    if (Get-ChildItem $raiz -Filter '.env*' -Force -File -ErrorAction SilentlyContinue) { throw 'PARAR: existe .env* no checkout; o Next o carregaria. Nada foi iniciado.' }
    if (Test-Path $DIST) { throw "PARAR: o build $DIST já existe (não é apagado por esta demonstração). Nada foi iniciado." }
    foreach ($p in $PORTA_NEXT, $PORTA_SIM) { if (-not (PortaLivre $p)) { throw "PARAR: porta $p ocupada." } }
    $cred = Get-Content (Join-Path $saida 'credenciais-locais.json') -Raw | ConvertFrom-Json
    $execucao = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 6)
    $pasta = Join-Path $saida $execucao; New-Item -ItemType Directory $pasta | Out-Null
    $iniciados = @(); $estado = [ordered]@{ execucao = $execucao; pasta = $pasta; buildCriadoPorEstaExecucao = $true; build = $DIST; processos = $iniciados }
    Guardar-Gerados $pasta
    $concluido = $false
    # try/finally (não catch): a limpeza também roda em Ctrl+C durante a espera.
    try {
      # 1) Next (tela de Atendimento): sem a chave de IA; segredo de sessão aleatório desta execução.
      $amb = Get-AmbienteDemo $cred.empresa_id
      $bytes = New-Object byte[] 48; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
      $amb.ADMIN_AUTH_SECRET = [Convert]::ToBase64String($bytes); $bytes = $null
      $amb.ADMIN_AUTH_ORIGIN = "http://127.0.0.1:$PORTA_NEXT"
      $amb.KIDMAIS_FESTA_ISOLADO = 'true'; $amb.KIDMAIS_FESTA_AMBIENTE = 'demo-atendimento'
      $next = Iniciar-Filho -Papel 'next' -Marcador $pasta -Executavel $node -Argumentos "node_modules\next\dist\bin\next dev -p $PORTA_NEXT --hostname 127.0.0.1" -Ambiente $amb -LogBase (Join-Path $pasta 'next') -Diretorio $raiz
      $amb.ADMIN_AUTH_SECRET = $null
      $iniciados += $next; $estado.processos = $iniciados; $estado | ConvertTo-Json -Depth 4 | Set-Content $registro
      Esperar-Porta $PORTA_NEXT $next 180
      # 2) Simulador: com a chave digitada mascarada; ela vive só no ambiente desse filho.
      $seguro = Read-Host -AsSecureString 'Chave da API OpenAI para a demonstração (mascarada)'
      $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro)
      $ambSim = Get-AmbienteDemo $cred.empresa_id
      try { $ambSim.OPENAI_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
      try { $sim = Iniciar-Filho -Papel 'simulador' -Marcador $pasta -Executavel $node -Argumentos '--experimental-strip-types --no-warnings --import ./scripts/demo-atendimento/registrar.mjs scripts/demo-atendimento/simulador.mjs' -Ambiente $ambSim -LogBase (Join-Path $pasta 'simulador') -Diretorio $raiz }
      finally { $ambSim.OPENAI_API_KEY = $null; $ambSim = $null }
      $iniciados += $sim; $estado.processos = $iniciados; $estado | ConvertTo-Json -Depth 4 | Set-Content $registro
      Esperar-Porta $PORTA_SIM $sim 60
      $concluido = $true
    } finally {
      if (-not $concluido) {
        Write-Host "Inicialização não concluída (logs em $pasta). Limpando o que esta execução iniciou..."
        $recusados = @($iniciados | ForEach-Object { Parar-Filho $_ } | Where-Object { $_ -eq 'recusado' }).Count
        if ($recusados) { Write-Host "  $recusados processo(s) não conferiram; build, arquivos gerados e registro mantidos para inspeção." }
        else {
          Start-Sleep -Seconds 2
          if (Test-Path $DIST) { Remove-Item -LiteralPath $DIST -Recurse -Force; Write-Host "  build $DIST (criado por esta execução) removido." }
          Restaurar-Gerados $pasta
          Remove-Item $registro -ErrorAction SilentlyContinue
        }
      }
    }
    Write-Host "Iniciado (execução $execucao; logs em $pasta)."
    Write-Host "Cliente (simulador):  http://127.0.0.1:$PORTA_SIM"
    Write-Host "Atendente (tela):     http://127.0.0.1:$PORTA_NEXT/admin/atendimento"
    Write-Host "Logins sintéticos:    .local-ux\demo-atendimento\credenciais-locais.json"
  }
  'encerrar' {
    if (Test-Path $registro) {
      $estado = Get-Content $registro -Raw | ConvertFrom-Json
      Write-Host "Encerrando a execução $($estado.execucao):"
      $recusados = @(@($estado.processos) | ForEach-Object { Parar-Filho $_ } | Where-Object { $_ -eq 'recusado' }).Count
      if ($recusados) { throw "PARAR: $recusados processo(s) registrados não conferiram; nada mais foi encerrado ou apagado (build, registro e cluster mantidos)." }
      Start-Sleep -Seconds 2
      if ($estado.buildCriadoPorEstaExecucao -and $estado.build -eq $DIST -and (Test-Path $estado.build)) { Remove-Item -LiteralPath $estado.build -Recurse -Force; Write-Host "  build $($estado.build) (criado por esta execução) removido." }
      Restaurar-Gerados $estado.pasta
      Remove-Item $registro
    } else { Write-Host 'Nenhuma execução registrada; nenhum processo foi encerrado e nenhum build foi apagado.' }
    if (Test-Path $DIR) {
      Identidade 'postgres'
      & "$bin\pg_ctl.exe" -D $DIR -m fast -w stop | Out-Null
      Start-Sleep -Seconds 2
      if (-not (PortaLivre $PORTA)) { throw "Porta $PORTA ainda ocupada; o diretório NÃO foi removido." }
      Remove-Item -LiteralPath $DIR -Recurse -Force
      Write-Host "  cluster parado; somente $DIR removido."
    }
    $c = Join-Path $saida 'credenciais-locais.json'; if (Test-Path $c) { Remove-Item -LiteralPath $c -Force; Write-Host '  credenciais sintéticas apagadas.' }
  }
}
