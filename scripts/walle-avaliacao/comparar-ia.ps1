<#
Comparação antes × depois do Wall-e em modo IA REAL (avaliador v2), com uma única chave digitada em prompt oculto.

A chave vai só para o ambiente de cada processo filho (ambiente limpo, sem DATABASE_URL) e é descartada no fim; nunca
é impressa, gravada ou passada na linha de comando. Modelo, preços e teto: os já autorizados (gpt-6-luna, ECONOMY,
uma tentativa, sem troca de provedor, US$ 0,20 e 300 mil tokens por DIA). O avaliador desconta o que já foi gasto hoje
em IA real e recusa a rodada que não couber inteira. Rede: só https://api.openai.com/v1/.

Ordem (prioridade): rodada 3 × holdout 3 e antes × holdout 3 (a medição independente desta rodada), rodada 3 × holdout 2
(regressão no caminho da IA), rodada 2 × holdout 3. Rodada que não couber no teto do dia é recusada (rodar no dia
seguinte). No fim gera resultados/v3/comparacao.md.

  powershell -ExecutionPolicy Bypass -File scripts\walle-avaliacao\comparar-ia.ps1            (IA real; pede a chave)
  powershell -ExecutionPolicy Bypass -File scripts\walle-avaliacao\comparar-ia.ps1 -Simular   (ensaio sem rede e sem chave)
#>
param([switch]$Simular)
$ErrorActionPreference = 'Stop'
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$antes = 'C:\Users\Glass\.codex\worktrees\0997\kidmais-wall-e-antes'
$node = $env:DEMO_NODE
if (-not $node) { $node = 'C:\Users\Glass\AppData\Local\Temp\claude\D--glass-KidMais-Manager-kidmais-manager-ai-master\d4796071-ef3c-4c91-a3b8-c836972d8bb6\scratchpad\node22\node-v22.23.2-win-x64\node.exe' }
if (-not (Test-Path -LiteralPath $node)) { throw "Node 22 não encontrado em $node (defina DEMO_NODE)." }
if (-not (Test-Path -LiteralPath (Join-Path $antes 'lib\whatsapp\atendimento\walle\resolver.ts'))) { throw "Checkout da versão antes não encontrado em $antes." }
$r2 = 'C:\Users\Glass\.codex\worktrees\0997\kidmais-wall-e-validacao'
$h2 = 'scripts/walle-avaliacao/corpus-holdout-2-20261005.json'
$h3 = 'scripts/walle-avaliacao/corpus-holdout-3-20261005.json'
$rodadas = @(
  @{ rotulo = 'rodada 3 x holdout 3'; args = "--corpus $h3 --versao r3"; saida = 'r3-holdout3' },
  @{ rotulo = 'antes x holdout 3'; args = "--corpus $h3 --codigo `"$antes`" --versao antes"; saida = 'antes-holdout3' },
  @{ rotulo = 'rodada 3 x holdout 2'; args = "--corpus $h2 --versao r3"; saida = 'r3-holdout2' },
  @{ rotulo = 'rodada 2 x holdout 3'; args = "--corpus $h3 --codigo `"$r2`" --versao r2"; saida = 'r2-holdout3' }
)

Write-Host "Comparação do Wall-e em modo IA $(if ($Simular) { 'SIMULADO (provedor falso local; sem rede, sem chave)' } else { 'REAL' })"
Write-Host '  Rodadas: rodada 3 x holdout 3, antes x holdout 3, rodada 3 x holdout 2, rodada 2 x holdout 3 (80 cada) - uma chamada por mensagem'
Write-Host '  Modelo: OpenAI gpt-6-luna (ECONOMY, reasoning none), timeout 15 s, sem fallback'
Write-Host '  Teto: US$ 0,20 e 300.000 tokens por dia, descontado o já gasto hoje; rodada que não cabe é recusada'
Write-Host '  Estimativa: ~75 mil tokens e ~US$ 0,01 por rodada; cada rodada leva 2-3 min e mostra o progresso'
Write-Host '  Rodada já medida (resultado gravado) é pulada. Ctrl+C interrompe; o que já foi gasto fica no diário de uso.'
Write-Host '  Rede: só https://api.openai.com/v1/. Banco: nenhum. Nada é enviado a cliente.'

$seguro = $null
if (-not $Simular) {
  $seguro = Read-Host -AsSecureString 'Chave da API OpenAI (mascarada; Enter vazio cancela)'
  if (-not $seguro -or $seguro.Length -lt 20) { if ($seguro) { $seguro.Dispose() }; throw 'Chave não informada: comparação cancelada. Nenhuma chamada foi feita.' }
}
try {
  foreach ($r in $rodadas) {
    Write-Host "`n=== $($r.rotulo) ==="
    if (-not $Simular -and (Test-Path -LiteralPath (Join-Path $PSScriptRoot "resultados\v3\$($r.saida)-ia.json"))) { Write-Host '  Já medida: pulada (resultados\v3).'; continue }
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $node
    $psi.Arguments = "--experimental-strip-types --no-warnings --import ./scripts/walle-avaliacao/registrar.mjs scripts/walle-avaliacao/avaliar.mjs ia $($r.args)" + $(if ($Simular) { ' --simular' } else { '' })
    $psi.WorkingDirectory = $raiz
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.EnvironmentVariables.Clear()
    foreach ($n in 'SystemRoot', 'SystemDrive', 'windir', 'TEMP', 'TMP', 'USERPROFILE') { $v = [Environment]::GetEnvironmentVariable($n); if ($v) { $psi.EnvironmentVariables[$n] = $v } }
    $p = $null
    if ($seguro) {
      $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro)
      try {
        try { $psi.EnvironmentVariables['OPENAI_API_KEY'] = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
        $p = [System.Diagnostics.Process]::Start($psi)
      } finally { $psi.EnvironmentVariables.Remove('OPENAI_API_KEY') }
    } else { $p = [System.Diagnostics.Process]::Start($psi) }
    # Resultado completo fica em resultados\v2\; aqui só o resumo das falhas críticas.
    $saida = $p.StandardOutput.ReadToEnd()
    $p.WaitForExit()
    if ($p.ExitCode -eq 3) { Write-Host '  Não coube no teto de hoje: rodada não executada (rode amanhã).'; continue }
    if ($p.ExitCode -ne 0) { throw "Rodada '$($r.rotulo)' terminou com código $($p.ExitCode)." }
    ($saida -split "`n") | Where-Object { $_ -match '^\| (Pedido|Mensagem|Bloqueio|Alergia|Festa|Pedido|Reclama|Pagamento|Instru|Negocia|Pergunta sem)' -or $_ -match '^\*\*\d+/\d+\*\* mensagens comerciais' -or $_ -match '^Modelo:' } | ForEach-Object { Write-Host "  $_" }
  }
} finally { if ($seguro) { $seguro.Dispose(); $seguro = $null } }
& $node (Join-Path $PSScriptRoot 'comparar.mjs') | Out-Null
Write-Host "`nComparação: $(Join-Path $PSScriptRoot 'resultados\v3\comparacao.md')"
