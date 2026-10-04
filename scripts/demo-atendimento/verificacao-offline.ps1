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
    foreach ($f in 'demo.ps1', 'processos.ps1', 'teste-offline.ps1', 'verificacao-offline.ps1') {
      $t = $null; $e = $null; [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $f), [ref]$t, [ref]$e) | Out-Null
      "$f : $($e.Count) erro(s)"; $erros += $e.Count
    }
    cmd /c "exit $erros"
  }
  Etapa 'demo.ps1 -Acao verificar' { powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'demo.ps1') -Acao verificar }
  Etapa 'Processos, ambiente, término e limpeza (teste-offline.ps1)' { powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'teste-offline.ps1') }
  Etapa 'Guardas do simulador (teste-guardas.mjs)' { & $node (Join-Path $PSScriptRoot 'teste-guardas.mjs') }
  Etapa 'ESLint' { & $node node_modules\eslint\bin\eslint.js --max-warnings 0 next.config.ts scripts/demo-atendimento/ }
  Etapa 'TypeScript (tsc --noEmit)' { & $node node_modules\typescript\bin\tsc --noEmit -p tsconfig.json }
  Etapa 'Checkout inalterado pelas verificações' {
    $depois = @(git -C $raiz status --porcelain)
    $iguais = -not (Compare-Object $statusAntes $depois)
    "git status antes: $($statusAntes.Count) linha(s); depois: $($depois.Count) linha(s); iguais: $iguais"
    "build .next-demo-atendimento presente: $(Test-Path (Join-Path $raiz '.next-demo-atendimento'))"
    "registro de processos presente: $(Test-Path (Join-Path $raiz '.local-ux\demo-atendimento\processos.json'))"
    cmd /c "exit $(if ($iguais -and -not (Test-Path (Join-Path $raiz '.next-demo-atendimento'))) { 0 } else { 1 })"
  }
} finally { Pop-Location }

Registrar @('', '=== Resumo ===')
foreach ($k in $resultados.Keys) { Registrar ("  {0,-4} {1}" -f $(if ($resultados[$k] -eq 0) { 'ok' } else { 'FALHA' }), $k) }
$falhou = @($resultados.Values | Where-Object { $_ -ne 0 }).Count
Registrar @("Resultado: $(if ($falhou) { "$falhou etapa(s) falharam" } else { 'todas as etapas passaram' }). Nada foi conectado a banco ou modelo.", "Log: $log")
exit $(if ($falhou) { 1 } else { 0 })
