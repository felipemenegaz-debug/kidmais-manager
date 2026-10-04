# Teste offline da biblioteca de processos da demonstração (sem banco, sem rede, sem modelo).
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\teste-offline.ps1
# Usa só processos Node inofensivos (ficam parados em setTimeout) numa pasta temporária própria, apagada no fim.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'processos.ps1')
$node = $env:DEMO_NODE
if (-not $node) { $node = 'C:\Users\Glass\AppData\Local\Temp\claude\D--glass-KidMais-Manager-kidmais-manager-ai-master\d4796071-ef3c-4c91-a3b8-c836972d8bb6\scratchpad\node22\node-v22.23.2-win-x64\node.exe' }
$pasta = Join-Path $env:TEMP ('kidmais-demo-teste-processos-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory $pasta | Out-Null
$falhas = 0; $vivos = @()
function Conferir([string]$nome, [bool]$ok) { if ($ok) { Write-Host "  ok    $nome" } else { Write-Host "  FALHA $nome"; $script:falhas++ } }
function Vivo($r) { [bool](Get-Process -Id $r.pid -ErrorAction SilentlyContinue) }
function Dormir([string]$papel, [string]$extra = '') {
  $r = Iniciar-Filho -Papel $papel -Marcador $pasta -Executavel $node -Argumentos "-e `"$extra setTimeout(()=>{},120000)`"" -Ambiente @{ DEMO_TESTE = '1' } -LogBase (Join-Path $pasta $papel) -Diretorio $pasta
  $script:vivos += $r; $r
}
function Copia($r, [hashtable]$troca) { $c = [pscustomobject]@{ papel = $r.papel; pid = $r.pid; criado = $r.criado; executavel = $r.executavel; marcador = $r.marcador }; foreach ($k in $troca.Keys) { $c.$k = $troca[$k] }; $c }

# Variáveis "herdadas" que NÃO podem chegar ao filho.
$env:AI_OPENAI_BASE_URL = 'https://proxy-herdado.invalid/v1'; $env:NODE_OPTIONS = '--inspect'; $env:OPENAI_API_KEY = 'herdada-nao-usar'; $env:DATABASE_URL = 'postgresql://herdado/kidmais_manager'
try {
  Write-Host 'Ambiente dos filhos'
  $arq = Join-Path $pasta 'ambiente.json'
  $r = Iniciar-Filho -Papel 'ambiente' -Marcador $pasta -Executavel $node -Argumentos "-e `"require('fs').writeFileSync(process.argv[1], JSON.stringify(Object.keys(process.env)));setTimeout(()=>{},3000)`" `"$arq`"" -Ambiente @{ DEMO_TESTE = '1'; AI_WORKLOAD_TIERS = '{"FAQ":"ECONOMY"}' } -LogBase (Join-Path $pasta 'ambiente') -Diretorio $pasta
  $fim = (Get-Date).AddSeconds(15); while (-not (Test-Path $arq) -and (Get-Date) -lt $fim) { Start-Sleep -Milliseconds 200 }
  Start-Sleep -Milliseconds 300
  $chaves = @((Get-Content $arq -Raw | ConvertFrom-Json) | ForEach-Object { $_.ToUpperInvariant() })
  Conferir 'variável explícita chega (DEMO_TESTE, AI_WORKLOAD_TIERS)' (($chaves -contains 'DEMO_TESTE') -and ($chaves -contains 'AI_WORKLOAD_TIERS'))
  foreach ($h in 'AI_OPENAI_BASE_URL', 'NODE_OPTIONS', 'OPENAI_API_KEY', 'DATABASE_URL', 'PATH') { Conferir "herdada $h não chega" (-not ($chaves -contains $h)) }
  # PROMPT é criado pelo próprio cmd.exe quando ausente ($P$G); '=C:' e afins são variáveis internas do cmd.
  $extras = @($chaves | Where-Object { $_ -notin (@($ESSENCIAIS | ForEach-Object { $_.ToUpperInvariant() }) + 'DEMO_TESTE', 'AI_WORKLOAD_TIERS', 'PROMPT') -and $_ -notlike '=*' })
  Conferir "nada além das essenciais + explícitas (extras: $($extras -join ','))" ($extras.Count -eq 0)

  Write-Host 'Identidade no encerramento'
  $a = Dormir 'alvo'
  Start-Sleep -Milliseconds 500
  Conferir 'registro tem PID, criação, executável e marcador' ($a.pid -and $a.criado -and $a.executavel -and $a.marcador)
  Conferir 'horário de criação diferente → recusado' ((Parar-Filho (Copia $a @{ criado = ([datetime]::Parse($a.criado).AddSeconds(-30).ToString('o')) })) -eq 'recusado')
  Conferir 'executável diferente → recusado' ((Parar-Filho (Copia $a @{ executavel = "$env:SystemRoot\System32\notepad.exe" })) -eq 'recusado')
  Conferir 'marcador diferente → recusado' ((Parar-Filho (Copia $a @{ marcador = 'outra-execucao-qualquer' })) -eq 'recusado')
  Conferir 'alvo continua vivo após as três recusas' (Vivo $a)
  $eu = Get-CimInstance Win32_Process -Filter "ProcessId=$PID"
  Conferir 'PID reaproveitado (este PowerShell) com registro do alvo → recusado' ((Parar-Filho (Copia $a @{ pid = $PID })) -eq 'recusado')
  Conferir 'este PowerShell continua vivo' ([bool](Get-Process -Id $PID -ErrorAction SilentlyContinue))
  $b = Dormir 'vizinho'
  Conferir 'identidade completa → encerrado' ((Parar-Filho $a) -eq 'encerrado')
  Start-Sleep -Milliseconds 800
  Conferir 'alvo (e a árvore) encerrado' (-not (Vivo $a))
  Conferir 'processo vizinho da mesma execução não foi afetado' (Vivo $b)
  Conferir 'segundo encerramento → ausente (nada é morto)' ((Parar-Filho $a) -eq 'ausente')

  Write-Host 'Falhas de inicialização'
  $c = Iniciar-Filho -Papel 'cai-cedo' -Marcador $pasta -Executavel $node -Argumentos '-e "process.exit(3)"' -Ambiente @{} -LogBase (Join-Path $pasta 'cai-cedo') -Diretorio $pasta
  $msg = ''; try { Esperar-Porta 3999 $c 20 } catch { $msg = $_.Exception.Message }
  Conferir "processo que morre antes da porta → erro claro ($msg)" ($msg -like '*terminou antes*')
  Conferir 'processo que já morreu → ausente, nada é morto por PID' ((Parar-Filho $c) -eq 'ausente')
  $msg = ''; try { Esperar-Porta 3998 $b 2 } catch { $msg = $_.Exception.Message }
  Conferir "porta que não abre no prazo → erro ($msg)" ($msg -like '*não abriu a porta*')
  Conferir 'limpeza após falha encerra o que foi iniciado' ((Parar-Filho $b) -eq 'encerrado')
  Start-Sleep -Milliseconds 800
  Conferir 'nenhum processo de teste ficou vivo' (@($script:vivos | Where-Object { Vivo $_ }).Count -eq 0)
} finally {
  foreach ($r in $script:vivos) { if (Vivo $r) { Parar-Filho $r | Out-Null } }
  Remove-Item Env:AI_OPENAI_BASE_URL, Env:NODE_OPTIONS, Env:OPENAI_API_KEY, Env:DATABASE_URL -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 500
  Remove-Item -LiteralPath $pasta -Recurse -Force -ErrorAction SilentlyContinue
}
if ($falhas) { Write-Host "$falhas falha(s)."; exit 1 } else { Write-Host 'Todas as verificações passaram.' }
