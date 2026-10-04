# Demonstração local do atendimento WhatsApp (transporte simulado; IA, fila, worker, recepção e banco descartável reais).
#
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao verificar  # offline: mostra o ambiente explícito, não inicia nada
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao subir -Cluster C:\Users\Glass\AppData\Local\Temp\kidmais-demo-atendimento-AAAAMMDD-xxxxxx
#                                                                                                # cluster descartável NOVO, num caminho exclusivo
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao preparar   # schema (062, com a 060) + dados sintéticos
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao iniciar    # Next (tela) + simulador; pede a chave mascarada
#        (-SemSimulador: só a tela, sem chave; depois -Acao simulador acrescenta o simulador à mesma execução)
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao parar      # para só os processos da execução; mantém o cluster
#        (-SoSimulador: para só o simulador e mantém o Next; depois -Acao simulador o sobe de novo)
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\demo.ps1 -Acao encerrar   # para os processos DESTA demo e remove só o que ela criou
#
# Origem administrativa: o `next dev` monta request.nextUrl com "localhost" mesmo ligado em 127.0.0.1 (conferido em
# 04/10/2026, Next 16.3.4); por isso ADMIN_AUTH_ORIGIN é http://localhost:3040 e a tela é aberta por esse endereço.
# A política de origem do app não muda; o servidor continua ligado só em 127.0.0.1.
#
# Ambiente: os processos filhos NÃO herdam o ambiente de quem chama. Cada um recebe só as variáveis essenciais do
# sistema (lista fixa) mais as variáveis explícitas da demonstração; AI_*, OPENAI_*, DEEPSEEK_*, GUPSHUP_*, WHATSAPP_*,
# DATABASE_*, PG*, NODE_OPTIONS e afins da sessão do usuário são ignorados.
# Cluster: cada `subir` cria uma base nova e exclusiva (-Cluster), registrada com um id que o próprio servidor expõe
# (kidmais.demo_id); preparar/iniciar/encerrar exigem o mesmo data_directory e o mesmo id. O diretório preexistente
# C:\Users\Glass\AppData\Local\Temp\kidmais-pg-demo-atendimento é preservado: nunca usado nem removido.
# Processos: cada um é registrado com PID, horário de criação, executável e marcador da execução; o encerramento só
# age depois de conferir os quatro (PID sozinho não basta). Build: diretório exclusivo .next-demo-atendimento, apagado
# somente se esta execução o criou. A chave de IA é digitada mascarada, só entra no simulador e nunca é gravada.
# Registro: cada ação grava a transcrição em .local-ux\demo-atendimento\logs\<ação>-<data>.log.
param(
  [Parameter(Mandatory = $true)][ValidateSet('verificar', 'subir', 'preparar', 'iniciar', 'simulador', 'parar', 'encerrar')][string]$Acao,
  [string]$Cluster,
  [switch]$SemSimulador,
  [switch]$SoSimulador
)
$ErrorActionPreference = 'Stop'
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$bin = 'C:\Program Files\PostgreSQL\18\bin'
$PORTA = 55498
$PORTA_NEXT = 3040; $PORTA_SIM = 3041
# Origem que o `next dev` percebe em request.nextUrl (veja o cabeçalho): é a configurada e a usada no navegador.
$ORIGEM_ADMIN = "http://localhost:$PORTA_NEXT"
$DIST = Join-Path $raiz '.next-demo-atendimento'
# Node 22.23.2 (versão declarada do projeto): DEMO_NODE, ou o executável já usado nos gates desta máquina.
$node = $env:DEMO_NODE
if (-not $node) { $node = 'C:\Users\Glass\AppData\Local\Temp\claude\D--glass-KidMais-Manager-kidmais-manager-ai-master\d4796071-ef3c-4c91-a3b8-c836972d8bb6\scratchpad\node22\node-v22.23.2-win-x64\node.exe' }
if (-not (Test-Path $node)) { throw 'Node 22 não encontrado: defina DEMO_NODE.' }
if ((& $node --version) -notmatch '^v22\.') { throw 'A demonstração exige Node 22.' }
$saida = Join-Path $raiz '.local-ux\demo-atendimento'
$registro = Join-Path $saida 'processos.json'
$estadoCluster = Join-Path $saida 'cluster.json'
$logs = Join-Path $saida 'logs'
New-Item -ItemType Directory -Force $saida, $logs | Out-Null
foreach ($n in @(Get-ChildItem Env: | Where-Object { $_.Name -eq 'DATABASE_URL' -or $_.Name -like 'PG*' } | Select-Object -ExpandProperty Name)) { Remove-Item "Env:$n" }

# ---------- Ambiente explícito dos filhos ----------
$PATH_FILHOS = "$(Split-Path $node);$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\WindowsPowerShell\v1.0"
function Get-AmbienteDemo([string]$empresaId, [string]$clusterId) {
  @{
    PATH = $PATH_FILHOS
    DATABASE_URL = "postgresql://kidmais_descartavel@127.0.0.1:$PORTA/kidmais_pacotes_v1_descartavel"
    DEMO_CLUSTER_ID = $clusterId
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
    DEMO_SIMULADOR_PORTA = "$PORTA_SIM"; DEMO_NEXT_PORTA = "$PORTA_NEXT"; DEMO_ADMIN_ORIGEM = $ORIGEM_ADMIN
  }
}
function Mascarar([string]$nome, [string]$valor) { if ($nome -match 'KEY|SECRET|SENHA|TOKEN') { '<definido, oculto>' } else { $valor } }

# ---------- Processos e cluster (bibliotecas compartilhadas com o teste offline) ----------
. (Join-Path $PSScriptRoot 'processos.ps1')
. (Join-Path $PSScriptRoot 'cluster.ps1')
# Identidade do servidor que responde na porta: precisa ser o cluster REGISTRADO (data_directory e kidmais.demo_id).
function Identidade($c, [string]$banco) {
  $r = & "$bin\psql.exe" -h 127.0.0.1 -p $PORTA -U kidmais_descartavel -d $banco -X -At -c "SELECT current_setting('cluster_name')||'|'||host(inet_server_addr())||'|'||inet_server_port()||'|'||current_user||'|'||(SELECT count(*) FROM pg_database WHERE lower(datname)='kidmais_manager')||'|'||current_setting('data_directory')||'|'||coalesce(current_setting('kidmais.demo_id', true),'')"
  if ($LASTEXITCODE -ne 0) { throw 'Cluster descartável não respondeu.' }
  if ("$r".Trim() -cne (Get-IdentidadeEsperada $c $PORTA)) { throw "IDENTIDADE DIVERGENTE (esperado o cluster registrado em $($c.base)): $r" }
  Write-Host "Identidade conferida: $r"
}
function ClusterAtual {
  $c = Get-ClusterRegistrado $estadoCluster
  if ($Cluster -and $Cluster.TrimEnd('\') -ne $c.base) { throw "PARAR: -Cluster $Cluster difere do cluster registrado $($c.base)." }
  $c
}
# O next dev reescreve estes arquivos versionados para apontar ao distDir ativo: guardados ao iniciar, devolvidos na limpeza.
$GERADOS = 'next-env.d.ts', 'tsconfig.json'
function PortaLivre([int]$p) { -not (Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue) }
# Pede a chave (mascarada) e inicia o simulador com o marcador da execução; a chave vive só no ambiente desse filho.
function Iniciar-Simulador([string]$pasta, $c, $cred) {
  $seguro = Read-Host -AsSecureString 'Chave da API OpenAI para a demonstração (mascarada)'
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro)
  $ambSim = Get-AmbienteDemo $cred.empresa_id $c.id
  try { $ambSim.OPENAI_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
  try { Iniciar-Filho -Papel 'simulador' -Marcador $pasta -Executavel $node -Argumentos '--experimental-strip-types --no-warnings --import ./scripts/demo-atendimento/registrar.mjs scripts/demo-atendimento/simulador.mjs' -Ambiente $ambSim -LogBase (Join-Path $pasta 'simulador') -Diretorio $raiz }
  finally { $ambSim.OPENAI_API_KEY = $null; $ambSim = $null; $seguro.Dispose() }
}

if ($Acao -ne 'verificar') { Start-Transcript -Path (Join-Path $logs ("{0}-{1}.log" -f $Acao, (Get-Date -Format 'yyyyMMdd-HHmmss'))) | Out-Null }
try {
  Write-Host "Ação $Acao em $((Get-Date).ToString('yyyy-MM-dd HH:mm:ss zzz')); HEAD $((git -C $raiz rev-parse --short HEAD))"
  switch ($Acao) {
    'verificar' {
      Write-Host "Node: $node ($(& $node --version))"
      Write-Host ("Checkout sem .env*: {0}" -f (-not (Get-ChildItem $raiz -Filter '.env*' -Force -File -ErrorAction SilentlyContinue)))
      Write-Host ("Build exclusivo {0}: {1}" -f $DIST, $(if (Test-Path $DIST) { 'JÁ EXISTE (iniciar vai parar)' } else { 'ausente' }))
      foreach ($p in $PORTA, $PORTA_NEXT, $PORTA_SIM) { Write-Host ("Porta {0}: {1}" -f $p, $(if (PortaLivre $p) { 'livre' } else { 'OCUPADA' })) }
      Write-Host ("Diretório preservado {0}: {1} (nunca usado nem removido)" -f $CLUSTER_PRESERVADO, $(if (Test-Path $CLUSTER_PRESERVADO) { 'existe' } else { 'ausente' }))
      if (Test-Path $estadoCluster) { $c = Get-ClusterRegistrado $estadoCluster; Write-Host "Cluster registrado: $($c.base) (id $($c.id), criado $($c.criadoEm))" }
      else { Write-Host 'Cluster registrado: nenhum.' }
      if ($Cluster) { $motivo = Get-RecusaNovoCluster $Cluster; Write-Host ("-Cluster {0}: {1}" -f $Cluster, $(if ($motivo) { "RECUSADO: $motivo" } else { 'aceito para subir (não existe, padrão e local corretos)' })) }
      $amb = Get-AmbienteDemo '<empresa sintética>' '<id do cluster registrado>'
      Write-Host 'Ambiente explícito dos filhos (além das essenciais do sistema; nada mais é herdado):'
      foreach ($k in ($amb.Keys | Sort-Object)) { Write-Host ("  {0}={1}" -f $k, (Mascarar $k $amb[$k])) }
      Write-Host '  Só o Next: ADMIN_AUTH_SECRET=<aleatório, oculto>, ADMIN_AUTH_ORIGIN, KIDMAIS_FESTA_ISOLADO=true, KIDMAIS_FESTA_AMBIENTE=demo-atendimento'
      Write-Host '  Só o simulador: OPENAI_API_KEY=<digitada, oculta>'
      Write-Host ('Essenciais repassadas: ' + ($ESSENCIAIS -join ', '))
      Write-Host 'Nada foi iniciado, conectado ou alterado.'
    }
    'subir' {
      if (Test-Path $estadoCluster) { throw "PARAR: já há um cluster registrado ($((Get-Content $estadoCluster -Raw | ConvertFrom-Json).base)); rode -Acao encerrar antes." }
      $motivo = Get-RecusaNovoCluster $Cluster
      if ($motivo) { throw "PARAR: $motivo Nada foi feito." }
      if (-not (PortaLivre $PORTA)) { throw "PARAR: porta $PORTA ocupada (outro cluster?). Nada foi feito." }
      $base = $Cluster.TrimEnd('\'); $data = Join-Path $base 'data'; $nome = Split-Path $base -Leaf
      $c = [ordered]@{ id = [guid]::NewGuid().ToString('N'); base = $base; data = $data; porta = $PORTA; criadoEm = (Get-Date).ToString('o'); head = "$(git -C $raiz rev-parse HEAD)".Trim() }
      New-Item -ItemType Directory $base | Out-Null
      $c | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $base 'cluster-demo.json') -Encoding UTF8
      $c | ConvertTo-Json | Set-Content -LiteralPath $estadoCluster -Encoding UTF8
      Write-Host "Base criada e registrada: $base (id $($c.id))."
      & "$bin\initdb.exe" -D $data -U kidmais_descartavel --auth=trust --locale=C --encoding=UTF8 | Out-File (Join-Path $logs "initdb-$nome.log")
      if ($LASTEXITCODE -ne 0) { throw "initdb falhou (base registrada; -Acao encerrar a remove depois de conferir)." }
      Add-Content (Join-Path $data 'postgresql.conf') "`n# Demonstração do atendimento (descartável)`nlisten_addresses = '127.0.0.1'`nport = $PORTA`ncluster_name = 'kidmais_descartavel'`nkidmais.demo_id = '$($c.id)'`nmax_connections = 60`ndatestyle = 'iso, mdy'`n"
      Set-Content (Join-Path $data 'pg_hba.conf') "host all kidmais_descartavel 127.0.0.1/32 trust"
      if (-not (PortaLivre $PORTA)) { throw "PARAR: a porta $PORTA foi ocupada depois do initdb; o cluster NÃO foi iniciado." }
      # Sem pipe: o postgres herdaria o handle de um `| Out-Null` e prenderia este script até o servidor parar.
      $cod = Invoke-SemHerdar "$bin\pg_ctl.exe" "-D `"$data`" -l `"$(Join-Path $logs "postgres-$nome.log")`" -w -t 60 start" 90
      if ($cod -ne 0) { throw "pg_ctl start saiu com $cod (veja o log do postgres)." }
      Identidade (ClusterAtual) 'postgres'
    }
    'preparar' {
      $c = ClusterAtual
      Identidade $c 'postgres'
      $env:KIDMAIS_POSTGRES_DESCARTAVEL = 'kidmais_pacotes_v1_descartavel'
      $env:KIDMAIS_DESCARTAVEL_PORTA = "$PORTA"
      $env:KIDMAIS_DESCARTAVEL_AUTORIZACAO = "127.0.0.1:$PORTA/kidmais_pacotes_v1_descartavel"
      $env:DEMO_CLUSTER_ID = $c.id; $env:DEMO_CLUSTER_DATA = $c.data.Replace('\', '/')
      & $node --experimental-strip-types --no-warnings (Join-Path $PSScriptRoot 'preparar.mjs')
      if ($LASTEXITCODE -ne 0) { throw 'Preparação falhou.' }
    }
    'iniciar' {
      if (Test-Path $registro) { throw 'PARAR: já há uma execução registrada; rode -Acao parar (mantém o cluster) ou -Acao encerrar antes.' }
      $c = ClusterAtual
      Identidade $c 'postgres'
      if (Get-ChildItem $raiz -Filter '.env*' -Force -File -ErrorAction SilentlyContinue) { throw 'PARAR: existe .env* no checkout; o Next o carregaria. Nada foi iniciado.' }
      if (Test-Path $DIST) { throw "PARAR: o build $DIST já existe (não é apagado por esta demonstração). Nada foi iniciado." }
      foreach ($p in @($PORTA_NEXT) + $(if ($SemSimulador) { @() } else { @($PORTA_SIM) })) { if (-not (PortaLivre $p)) { throw "PARAR: porta $p ocupada." } }
      $cred = Get-Content (Join-Path $saida 'credenciais-locais.json') -Raw | ConvertFrom-Json
      $execucao = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 6)
      $pasta = Join-Path $saida $execucao; New-Item -ItemType Directory $pasta | Out-Null
      $iniciados = @(); $estado = [ordered]@{ execucao = $execucao; pasta = $pasta; cluster = $c.id; buildCriadoPorEstaExecucao = $true; build = $DIST; processos = $iniciados }
      Guardar-Gerados $pasta $raiz $GERADOS
      $concluido = $false
      # try/finally (não catch): a limpeza também roda em Ctrl+C durante a espera.
      try {
        # 1) Next (tela de Atendimento): sem a chave de IA; segredo de sessão aleatório desta execução.
        $amb = Get-AmbienteDemo $cred.empresa_id $c.id
        $bytes = New-Object byte[] 48; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
        $amb.ADMIN_AUTH_SECRET = [Convert]::ToBase64String($bytes); $bytes = $null
        $amb.ADMIN_AUTH_ORIGIN = $ORIGEM_ADMIN
        $amb.KIDMAIS_FESTA_ISOLADO = 'true'; $amb.KIDMAIS_FESTA_AMBIENTE = 'demo-atendimento'
        $next = Iniciar-Filho -Papel 'next' -Marcador $pasta -Executavel $node -Argumentos "node_modules\next\dist\bin\next dev -p $PORTA_NEXT --hostname 127.0.0.1" -Ambiente $amb -LogBase (Join-Path $pasta 'next') -Diretorio $raiz
        $amb.ADMIN_AUTH_SECRET = $null
        $iniciados += $next; $estado.processos = $iniciados; $estado | ConvertTo-Json -Depth 4 | Set-Content $registro
        Esperar-Porta $PORTA_NEXT $next 180
        # 2) Simulador (a menos de -SemSimulador): pede a chave mascarada; ela vive só no ambiente desse filho.
        if (-not $SemSimulador) {
          $sim = Iniciar-Simulador $pasta $c $cred
          $iniciados += $sim; $estado.processos = $iniciados; $estado | ConvertTo-Json -Depth 4 | Set-Content $registro
          Esperar-Porta $PORTA_SIM $sim 60
        }
        $concluido = $true
      } finally {
        if (-not $concluido) {
          Write-Host "Inicialização não concluída (logs em $pasta). Limpando o que esta execução iniciou..."
          # O registro é regravado com tudo o que foi iniciado, para que uma limpeza preservada possa ser inspecionada/retomada.
          if ($iniciados.Count) { $estado.processos = $iniciados; $estado | ConvertTo-Json -Depth 4 | Set-Content $registro }
          Limpar-Execucao -Processos $iniciados -Build $DIST -BuildCriado $true -Pasta $pasta -Raiz $raiz -Gerados $GERADOS -Registro $registro | Out-Null
        }
      }
      Write-Host "Iniciado (execução $execucao; logs em $pasta)."
      if ($SemSimulador) { Write-Host "Simulador não iniciado (-SemSimulador); para acrescentá-lo: -Acao simulador." }
      else { Write-Host "Cliente (simulador):  http://127.0.0.1:$PORTA_SIM" }
      Write-Host "Atendente (tela):     $ORIGEM_ADMIN/admin/atendimento   (use este endereço: é a origem administrativa configurada)"
      Write-Host "Logins sintéticos:    .local-ux\demo-atendimento\credenciais-locais.json"
    }
    'simulador' {
      # Acrescenta o simulador à execução registrada, cujo Next precisa estar vivo com identidade conferida.
      if (-not (Test-Path $registro)) { throw 'PARAR: nenhuma execução registrada; rode -Acao iniciar -SemSimulador antes.' }
      $c = ClusterAtual
      Identidade $c 'postgres'
      $estado = Get-Content $registro -Raw | ConvertFrom-Json
      if ($estado.cluster -ne $c.id) { throw 'PARAR: a execução registrada pertence a outro cluster.' }
      $procs = @($estado.processos | Where-Object { $_ })
      $next = @($procs | Where-Object { $_.papel -eq 'next' })[0]
      if (-not $next -or (Get-EstadoFilho $next) -ne 'vivo') { throw 'PARAR: o Next registrado não está em execução com a identidade conferida.' }
      if (@($procs | Where-Object { $_.papel -eq 'simulador' -and (Get-EstadoFilho $_) -ne 'ausente' }).Count) { throw 'PARAR: já há um simulador registrado em execução (ou com identidade divergente).' }
      if (-not (PortaLivre $PORTA_SIM)) { throw "PARAR: porta $PORTA_SIM ocupada." }
      $cred = Get-Content (Join-Path $saida 'credenciais-locais.json') -Raw | ConvertFrom-Json
      $sim = $null; $ok = $false
      try {
        $sim = Iniciar-Simulador $estado.pasta $c $cred
        $estado.processos = @($procs | Where-Object { $_.papel -ne 'simulador' }) + $sim
        $estado | ConvertTo-Json -Depth 4 | Set-Content $registro
        Esperar-Porta $PORTA_SIM $sim 60
        $ok = $true
      } finally {
        if (-not $ok -and $sim) {
          Write-Host 'Simulador não subiu; encerrando só ele (identidade conferida)...'
          if ((Parar-Filho $sim) -in 'encerrado', 'ausente') {
            $estado.processos = @($procs | Where-Object { $_.papel -ne 'simulador' }); $estado | ConvertTo-Json -Depth 4 | Set-Content $registro
          } else { Write-Host '  simulador não confirmado como encerrado: mantido no registro para inspeção.' }
        }
      }
      Write-Host "Simulador acrescentado à execução $($estado.execucao)."
      Write-Host "Cliente (simulador):  http://127.0.0.1:$PORTA_SIM"
      Write-Host "Atendente (tela):     $ORIGEM_ADMIN/admin/atendimento"
    }
    'parar' {
      # Só os processos da execução (mesma limpeza conferida do encerrar); cluster, dados e credenciais ficam.
      # -SoSimulador: para só o simulador (identidade conferida) e mantém o Next, o build e o registro da execução.
      if ($SoSimulador) {
        if (-not (Test-Path $registro)) { throw 'PARAR: nenhuma execução registrada.' }
        $estado = Get-Content $registro -Raw | ConvertFrom-Json
        $procs = @($estado.processos | Where-Object { $_ })
        $sims = @($procs | Where-Object { $_.papel -eq 'simulador' })
        if (-not $sims.Count) { Write-Host 'Nenhum simulador registrado nesta execução.' }
        $resultados = @($sims | ForEach-Object { Parar-Filho $_ })
        if (@($resultados | Where-Object { $_ -in 'recusado', 'falhou' }).Count) { throw 'PARAR: simulador não confirmado como encerrado; registro mantido para inspeção.' }
        $estado.processos = @($procs | Where-Object { $_.papel -ne 'simulador' }); $estado | ConvertTo-Json -Depth 4 | Set-Content $registro
        Write-Host "Simulador parado; Next e cluster mantidos. Para subir de novo: -Acao simulador."
        return
      }
      if (Test-Path $registro) {
        $estado = Get-Content $registro -Raw | ConvertFrom-Json
        Write-Host "Parando a execução $($estado.execucao) (cluster mantido):"
        $ok = Limpar-Execucao -Processos $estado.processos -Build $DIST -BuildCriado ([bool]$estado.buildCriadoPorEstaExecucao -and $estado.build -eq $DIST) -Pasta $estado.pasta -Raiz $raiz -Gerados $GERADOS -Registro $registro
        if (-not $ok) { throw 'PARAR: encerramento não confirmado; build, arquivos gerados e registro mantidos para inspeção.' }
      } else { Write-Host 'Nenhuma execução registrada; nenhum processo foi encerrado e nenhum build foi apagado.' }
      if (Test-Path $estadoCluster) { $c = ClusterAtual; Write-Host "Cluster mantido: $($c.base) (id $($c.id))." }
    }
    'encerrar' {
      # 1) Processos da execução (identidade, taskkill 0 e término confirmado); falha preserva tudo, inclusive o cluster.
      if (Test-Path $registro) {
        $estado = Get-Content $registro -Raw | ConvertFrom-Json
        Write-Host "Encerrando a execução $($estado.execucao):"
        $ok = Limpar-Execucao -Processos $estado.processos -Build $DIST -BuildCriado ([bool]$estado.buildCriadoPorEstaExecucao -and $estado.build -eq $DIST) -Pasta $estado.pasta -Raiz $raiz -Gerados $GERADOS -Registro $registro
        if (-not $ok) { throw 'PARAR: encerramento não confirmado; build, arquivos gerados, registro, cluster e credenciais mantidos para inspeção.' }
      } else { Write-Host 'Nenhuma execução registrada; nenhum processo foi encerrado e nenhum build foi apagado.' }
      # 2) Cluster REGISTRADO: se responde, precisa ter a identidade dele; para pelo próprio data dir; remove só a base dele.
      if (Test-Path $estadoCluster) {
        $c = ClusterAtual
        Write-Host "Cluster registrado: $($c.base) (id $($c.id))"
        if (-not (PortaLivre $PORTA)) {
          Identidade $c 'postgres'
          $cod = Invoke-SemHerdar "$bin\pg_ctl.exe" "-D `"$($c.data)`" -m fast -w -t 60 stop" 90
          if ($cod -ne 0) { throw "PARAR: pg_ctl stop saiu com $cod; nada foi removido." }
        } else { Write-Host '  servidor já parado (porta livre); conferindo pelo diretório.' }
        $fim = (Get-Date).AddSeconds(30)
        while (((-not (PortaLivre $PORTA)) -or (Test-Path -LiteralPath (Join-Path $c.data 'postmaster.pid'))) -and (Get-Date) -lt $fim) { Start-Sleep -Milliseconds 500 }
        Remove-ClusterParado $c $PORTA | Out-Null
        Remove-Item -LiteralPath $estadoCluster -Force
        Write-Host "  cluster parado; somente a base $($c.base) removida. Preservado intacto: $CLUSTER_PRESERVADO ($(if (Test-Path $CLUSTER_PRESERVADO) { 'existe' } else { 'ausente' }))."
      } else { Write-Host 'Nenhum cluster registrado; nenhum diretório de banco foi tocado.' }
      $cr = Join-Path $saida 'credenciais-locais.json'; if (Test-Path $cr) { Remove-Item -LiteralPath $cr -Force; Write-Host '  credenciais sintéticas apagadas.' }
      Write-Host ("Porta {0} ao final: {1}" -f $PORTA, $(if (PortaLivre $PORTA) { 'livre' } else { 'OCUPADA' }))
    }
  }
} finally {
  if ($Acao -ne 'verificar') { Stop-Transcript | Out-Null }
}
