# Verificação offline completa da demonstração, com resultado salvo em log (sem banco, sem modelo, sem rede).
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\verificacao-offline.ps1
# Log: .local-ux\demo-atendimento\verificacoes\offline-<data>-<commit>.log
$ErrorActionPreference = 'Continue'
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$node = $env:DEMO_NODE
if (-not $node) { $node = 'C:\Users\Glass\AppData\Local\Temp\claude\D--glass-KidMais-Manager-kidmais-manager-ai-master\d4796071-ef3c-4c91-a3b8-c836972d8bb6\scratchpad\node22\node-v22.23.2-win-x64\node.exe' }
$head = (git -C $raiz rev-parse --short HEAD).Trim()
$dirLog = Join-Path $raiz '.local-ux\demo-atendimento\verificacoes'
New-Item -ItemType Directory -Force $dirLog | Out-Null
$log = Join-Path $dirLog ("offline-{0}-{1}.log" -f (Get-Date -Format 'yyyyMMdd-HHmmss'), $head)
function Registrar([string[]]$linhas) { foreach ($l in $linhas) { Write-Host $l; Add-Content -LiteralPath $log -Value $l -Encoding UTF8 } }

$statusAntes = @(git -C $raiz status --porcelain)
# Com uma demonstração ativa (cluster ou execução registrados), as recusas reais do demo.ps1 NÃO rodam: preparar,
# iniciar e encerrar agiriam sobre a demo em uso. A etapa é marcada como PULADA (código 2), nunca como aprovada.
$dirDemo = Join-Path (Join-Path $raiz '.local-ux') 'demo-atendimento'
$demoAtiva = (Test-Path (Join-Path $dirDemo 'cluster.json')) -or (Test-Path (Join-Path $dirDemo 'processos.json'))
$buildAntes = Test-Path (Join-Path $raiz '.next-demo-atendimento')
Registrar @(
  "Verificação offline da demonstração do atendimento — $((Get-Date).ToString('yyyy-MM-dd HH:mm:ss zzz'))",
  "Branch: $((git -C $raiz branch --show-current).Trim())   HEAD: $((git -C $raiz rev-parse HEAD).Trim())",
  "Árvore: $(if ($statusAntes.Count) { "$($statusAntes.Count) alteração(ões) não commitadas" } else { 'limpa' })",
  "Node: $node ($(& $node --version))",
  'SHA-256 dos arquivos verificados:'
)
foreach ($f in @(Get-ChildItem (Join-Path $raiz 'scripts\demo-atendimento') -File | Sort-Object Name) + @(Get-Item (Join-Path $raiz 'next.config.ts'))) {
  Registrar ("  {0}  {1}" -f (Get-FileHash $f.FullName -Algorithm SHA256).Hash.ToLower(), $f.FullName.Substring($raiz.Length + 1))
}

$resultados = [ordered]@{}
function Etapa([string]$nome, [scriptblock]$acao) {
  Registrar @('', "=== $nome ===")
  $saida = @(& $acao 2>&1 | ForEach-Object { "$_" })
  $codigo = $LASTEXITCODE
  Registrar $saida
  $script:resultados[$nome] = $codigo
  Registrar "--- $($nome): código de saída $codigo"
}
Push-Location $raiz
try {
  Etapa 'Sintaxe PowerShell' {
    $erros = 0
    foreach ($f in 'demo.ps1', 'processos.ps1', 'cluster.ps1', 'teste-offline.ps1', 'verificacao-offline.ps1') {
      $t = $null; $e = $null; [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $f), [ref]$t, [ref]$e) | Out-Null
      "$f : $($e.Count) erro(s)"; $erros += $e.Count
    }
    cmd /c "exit $erros"
  }
  Etapa 'demo.ps1 -Acao verificar (com o caminho exclusivo da execução)' { powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'demo.ps1') -Acao verificar -Cluster 'C:\Users\Glass\AppData\Local\Temp\kidmais-demo-atendimento-20261004-4b6271' }
  Etapa 'Recusas do demo.ps1 sem banco (nada é criado)' {
    if ($demoAtiva) { 'PULADA: há demonstração registrada (cluster.json/processos.json); preparar/iniciar/encerrar não são chamados.'; cmd /c 'exit 2'; return }
    . (Join-Path $PSScriptRoot 'cluster.ps1')
    $escolhido = 'C:\Users\Glass\AppData\Local\Temp\kidmais-demo-atendimento-20261004-4b6271'
    $retrato = { if (Test-Path $CLUSTER_PRESERVADO) { (@(Get-ChildItem $CLUSTER_PRESERVADO -Recurse -Force | ForEach-Object { "$($_.FullName)|$($_.LastWriteTimeUtc.Ticks)" }) -join "`n") } else { 'ausente' } }
    $antes = & $retrato
    $falhas = 0
    # subir nunca é apontado ao diretório preservado aqui (a recusa dele é coberta por função e por verificar, que só lê).
    $casos = @(
      @{ args = @('-Acao', 'verificar', '-Cluster', $CLUSTER_PRESERVADO); espera = '*RECUSADO*preservado*'; codigo = 0 },
      @{ args = @('-Acao', 'subir'); espera = '*informe -Cluster*'; codigo = 1 },
      @{ args = @('-Acao', 'subir', '-Cluster', 'C:\Users\Glass\AppData\Local\Temp\kidmais-demo-atendimento-x'); espera = '*nome precisa*'; codigo = 1 },
      @{ args = @('-Acao', 'preparar'); espera = '*Nenhum cluster da demonstra*'; codigo = 1 },
      @{ args = @('-Acao', 'iniciar'); espera = '*Nenhum cluster da demonstra*'; codigo = 1 },
      @{ args = @('-Acao', 'encerrar'); espera = '*Nenhum cluster registrado; nenhum diret*'; codigo = 0 }
    )
    foreach ($k in $casos) {
      $a = $k.args
      $out = (@(powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'demo.ps1') @a 2>&1 | ForEach-Object { "$_" }) -join ' ')
      $cod = $(if ($LASTEXITCODE -eq 0) { 0 } else { 1 })
      $ok = ($out -like $k.espera) -and ($cod -eq $k.codigo)
      if (-not $ok) { $falhas++ }
      "{0} demo.ps1 {1} → código {2}; {3}" -f $(if ($ok) { 'ok   ' } else { 'FALHA' }), ($a -join ' '), $cod, $(if ($ok) { 'mensagem esperada' } else { $out.Substring(0, [Math]::Min(300, $out.Length)) })
    }
    $depois = & $retrato
    $condicoes = [ordered]@{
      "caminho escolhido não foi criado ($escolhido)" = -not (Test-Path $escolhido)
      'nenhum cluster registrado (cluster.json ausente)' = -not (Test-Path (Join-Path $raiz '.local-ux\demo-atendimento\cluster.json'))
      'diretório preservado sem nenhuma alteração' = ($antes -ceq $depois)
      'porta 55498 livre' = -not (Get-NetTCPConnection -LocalPort 55498 -State Listen -ErrorAction SilentlyContinue)
    }
    foreach ($n in $condicoes.Keys) { if (-not $condicoes[$n]) { $falhas++ }; "{0} {1}" -f $(if ($condicoes[$n]) { 'ok   ' } else { 'FALHA' }), $n }
    cmd /c "exit $falhas"
  }
  Etapa 'Processos, ambiente, término e limpeza (teste-offline.ps1)' { powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'teste-offline.ps1') }
  Etapa 'Guardas do simulador (teste-guardas.mjs)' { & $node (Join-Path $PSScriptRoot 'teste-guardas.mjs') }
  Etapa 'ESLint' { & $node node_modules\eslint\bin\eslint.js --max-warnings 0 next.config.ts scripts/demo-atendimento/ }
  Etapa 'TypeScript (tsc --noEmit)' { & $node node_modules\typescript\bin\tsc --noEmit -p tsconfig.json }
  Etapa 'Checkout inalterado pelas verificações' {
    $depois = @(git -C $raiz status --porcelain)
    $iguais = -not (Compare-Object $statusAntes $depois)
    "git status antes: $($statusAntes.Count) linha(s); depois: $($depois.Count) linha(s); iguais: $iguais"
    "build .next-demo-atendimento presente antes: $buildAntes; depois: $(Test-Path (Join-Path $raiz '.next-demo-atendimento'))"
    "registro de processos presente: $(Test-Path (Join-Path $raiz '.local-ux\demo-atendimento\processos.json'))"
    cmd /c "exit $(if ($iguais -and ($buildAntes -or -not (Test-Path (Join-Path $raiz '.next-demo-atendimento')))) { 0 } else { 1 })"
  }
} finally { Pop-Location }

Registrar @('', '=== Resumo ===')
foreach ($k in $resultados.Keys) { Registrar ("  {0,-6} {1}" -f $(if ($resultados[$k] -eq 0) { 'ok' } elseif ($resultados[$k] -eq 2) { 'PULADA' } else { 'FALHA' }), $k) }
$falhou = @($resultados.Values | Where-Object { $_ -ne 0 -and $_ -ne 2 }).Count
$puladas = @($resultados.Values | Where-Object { $_ -eq 2 }).Count
Registrar @("Resultado: $(if ($falhou) { "$falhou etapa(s) falharam" } elseif ($puladas) { "as etapas executadas passaram; $puladas PULADA(s) (demonstração ativa)" } else { 'todas as etapas passaram' }). Nada foi conectado a banco ou modelo.", "Log: $log")
exit $(if ($falhou) { 1 } else { 0 })
