# Teste offline da biblioteca de processos da demonstração (sem banco, sem rede, sem modelo).
#   powershell -ExecutionPolicy Bypass -File scripts\demo-atendimento\teste-offline.ps1
# Usa só processos Node inofensivos (ficam parados em setTimeout) numa pasta temporária própria, apagada no fim.
# Build, arquivos gerados e registro dos casos de limpeza são cópias falsas dentro dessa pasta; o checkout não é tocado.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'processos.ps1')
. (Join-Path $PSScriptRoot 'cluster.ps1')
$TASKKILL_REAL = $script:TASKKILL
# Retrato do diretório preservado: o teste confere no fim que nada nele mudou.
function RetratoPreservado { if (Test-Path $CLUSTER_PRESERVADO) { (@(Get-ChildItem $CLUSTER_PRESERVADO -Recurse -Force | ForEach-Object { "$($_.FullName)|$($_.LastWriteTimeUtc.Ticks)|$(if ($_.PSIsContainer) { '' } else { $_.Length })" }) -join "`n") } else { 'ausente' } }
$preservadoAntes = RetratoPreservado
$node = $env:DEMO_NODE
if (-not $node) { $node = 'C:\Users\Glass\AppData\Local\Temp\claude\D--glass-KidMais-Manager-kidmais-manager-ai-master\d4796071-ef3c-4c91-a3b8-c836972d8bb6\scratchpad\node22\node-v22.23.2-win-x64\node.exe' }
$pasta = Join-Path $env:TEMP ('kidmais-demo-teste-processos-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory $pasta | Out-Null
$falhas = 0; $total = 0; $vivos = @()
function Conferir([string]$nome, [bool]$ok) { $script:total++; if ($ok) { Write-Host "  ok    $nome" } else { Write-Host "  FALHA $nome"; $script:falhas++ } }
function Lanca([scriptblock]$s, [string]$padrao) { try { & $s | Out-Null; $false } catch { $_.Exception.Message -like $padrao } }
function Vivo($r) { [bool](Get-Process -Id $r.pid -ErrorAction SilentlyContinue) }
function Dormir([string]$papel, [string]$extra = '') {
  $r = Iniciar-Filho -Papel $papel -Marcador $pasta -Executavel $node -Argumentos "-e `"$extra setTimeout(()=>{},120000)`"" -Ambiente @{ DEMO_TESTE = '1' } -LogBase (Join-Path $pasta $papel) -Diretorio $pasta
  $script:vivos += $r; $r
}
function Copia($r, [hashtable]$troca) { $c = [pscustomobject]@{ papel = $r.papel; pid = $r.pid; criado = $r.criado; executavel = $r.executavel; marcador = $r.marcador }; foreach ($k in $troca.Keys) { $c.$k = $troca[$k] }; $c }
function ArvoreDe($r) { @(Get-Arvore $r.pid ([datetime]::Parse($r.criado).ToLocalTime())) }
# taskkill falso: grava em arquivo próprio e sai com o código pedido, sem encerrar nada.
function TaskkillFalso([int]$codigo) {
  $f = Join-Path $pasta "taskkill-falso-$codigo.cmd"
  Set-Content -LiteralPath $f -Encoding ASCII -Value "@echo taskkill falso: sai com $codigo sem encerrar nada 1>&2`r`n@exit /b $codigo"
  $f
}
# Execução falsa para Limpar-Execucao: raiz com arquivos gerados, build com sentinela, registro e cópia guardada.
function ExecucaoFalsa([string]$nome) {
  $raizF = Join-Path $pasta "raiz-$nome"; $exec = Join-Path $pasta "exec-$nome"; $build = Join-Path $raizF '.next-demo-atendimento'
  New-Item -ItemType Directory $raizF, $exec, $build | Out-Null
  Set-Content (Join-Path $raizF 'next-env.d.ts') 'import "./.next/types/routes.d.ts";'
  Set-Content (Join-Path $raizF 'tsconfig.json') '{"original":true}'
  Guardar-Gerados $exec $raizF @('next-env.d.ts', 'tsconfig.json')
  Set-Content (Join-Path $raizF 'next-env.d.ts') 'import "./.next-demo-atendimento/types/routes.d.ts";'
  Set-Content (Join-Path $build 'sentinela.txt') 'build da execução'
  $registro = Join-Path $exec 'processos.json'; Set-Content $registro '{"execucao":"falsa"}'
  [pscustomobject]@{ raiz = $raizF; exec = $exec; build = $build; registro = $registro }
}
function Limpar($e, $processos) { Limpar-Execucao -Processos $processos -Build $e.build -BuildCriado $true -Pasta $e.exec -Raiz $e.raiz -Gerados @('next-env.d.ts', 'tsconfig.json') -Registro $e.registro }
function Preservado($e) {
  (Test-Path (Join-Path $e.build 'sentinela.txt')) -and (Test-Path $e.registro) -and
  ((Get-Content (Join-Path $e.raiz 'next-env.d.ts') -Raw) -like '*next-demo-atendimento*')
}

# Variáveis "herdadas" que NÃO podem chegar ao filho.
$env:AI_OPENAI_BASE_URL = 'https://proxy-herdado.invalid/v1'; $env:NODE_OPTIONS = '--inspect'; $env:OPENAI_API_KEY = 'herdada-nao-usar'; $env:DATABASE_URL = 'postgresql://herdado/kidmais_manager'
try {
  Write-Host 'Ambiente dos filhos'
  $arq = Join-Path $pasta 'ambiente.json'
  $r = Iniciar-Filho -Papel 'ambiente' -Marcador $pasta -Executavel $node -Argumentos "-e `"require('fs').writeFileSync(process.argv[1], JSON.stringify(Object.keys(process.env)));setTimeout(()=>{},3000)`" `"$arq`"" -Ambiente @{ DEMO_TESTE = '1'; AI_WORKLOAD_TIERS = '{"FAQ":"ECONOMY"}' } -LogBase (Join-Path $pasta 'ambiente') -Diretorio $pasta
  $script:vivos += $r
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
  Conferir 'Get-EstadoFilho: identidade completa → vivo' ((Get-EstadoFilho $a) -eq 'vivo')
  Conferir 'Get-EstadoFilho: marcador diferente → recusado' ((Get-EstadoFilho (Copia $a @{ marcador = 'outra-execucao' })) -eq 'recusado')
  Conferir 'Get-EstadoFilho: PID reaproveitado → recusado' ((Get-EstadoFilho (Copia $a @{ pid = $PID })) -eq 'recusado')
  Conferir 'Get-EstadoFilho: sem identidade registrada → ausente' ((Get-EstadoFilho (Copia $a @{ criado = $null })) -eq 'ausente')
  Conferir 'Get-EstadoFilho não encerra nada' (Vivo $a)
  Conferir 'horário de criação diferente → recusado' ((Parar-Filho (Copia $a @{ criado = ([datetime]::Parse($a.criado).AddSeconds(-30).ToString('o')) })) -eq 'recusado')
  Conferir 'executável diferente → recusado' ((Parar-Filho (Copia $a @{ executavel = "$env:SystemRoot\System32\notepad.exe" })) -eq 'recusado')
  Conferir 'marcador diferente → recusado' ((Parar-Filho (Copia $a @{ marcador = 'outra-execucao-qualquer' })) -eq 'recusado')
  Conferir 'alvo continua vivo após as três recusas' (Vivo $a)
  Conferir 'PID reaproveitado (este PowerShell) com registro do alvo → recusado' ((Parar-Filho (Copia $a @{ pid = $PID })) -eq 'recusado')
  Conferir 'este PowerShell continua vivo' ([bool](Get-Process -Id $PID -ErrorAction SilentlyContinue))
  $b = Dormir 'vizinho'
  Conferir 'identidade completa → encerrado' ((Parar-Filho $a) -eq 'encerrado')
  Conferir 'alvo (e a árvore) encerrado' (-not (Vivo $a))
  Conferir 'processo vizinho da mesma execução não foi afetado' (Vivo $b)
  Conferir 'segundo encerramento → ausente (nada é morto)' ((Parar-Filho $a) -eq 'ausente')

  Write-Host 'Término confirmado da árvore (cmd → node → node neto)'
  $t = Dormir 'arvore' "require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{},120000)'],{stdio:'ignore'});"
  $fim = (Get-Date).AddSeconds(10); do { Start-Sleep -Milliseconds 300; $nos = ArvoreDe $t } while ($nos.Count -lt 3 -and (Get-Date) -lt $fim)
  Conferir "árvore com 3 processos antes do encerramento (achados: $($nos.Count))" ($nos.Count -ge 3)
  Conferir 'encerrado só depois de toda a árvore terminar' ((Parar-Filho $t) -eq 'encerrado')
  Conferir 'nenhum processo da árvore (inclusive o neto) segue vivo' (@(Get-NosVivos $nos).Count -eq 0)

  Write-Host 'Falha do taskkill'
  $script:ESPERA_TERMINO_MS = 1500
  $f1 = Dormir 'falha-codigo'
  $script:TASKKILL = TaskkillFalso 1
  Conferir 'taskkill com código 1 → falhou (não "encerrado")' ((Parar-Filho $f1) -eq 'falhou')
  Conferir 'processo segue vivo e é reportado' (Vivo $f1)
  $script:TASKKILL = TaskkillFalso 0
  Conferir 'taskkill com código 0 mas processo vivo → falhou após o prazo' ((Parar-Filho $f1) -eq 'falhou')
  Conferir 'processo segue vivo' (Vivo $f1)

  Write-Host 'Limpeza preservada quando o encerramento falha'
  $e1 = ExecucaoFalsa 'falha'
  $script:TASKKILL = TaskkillFalso 1
  Conferir 'Limpar-Execucao devolve falso' (-not (Limpar $e1 @($f1)))
  Conferir 'build (com sentinela), arquivo gerado reescrito e registro preservados' (Preservado $e1)
  $script:TASKKILL = TaskkillFalso 0
  Conferir 'taskkill 0 com processo vivo: Limpar-Execucao devolve falso' (-not (Limpar $e1 @($f1)))
  Conferir 'tudo continua preservado' (Preservado $e1)
  $script:TASKKILL = $TASKKILL_REAL
  Conferir 'identidade divergente: Limpar-Execucao devolve falso' (-not (Limpar $e1 @((Copia $f1 @{ marcador = 'outra-execucao' }))))
  Conferir 'tudo continua preservado e o processo vivo' ((Preservado $e1) -and (Vivo $f1))
  $script:ESPERA_TERMINO_MS = 15000
  Conferir 'com taskkill real e identidade conferida: Limpar-Execucao devolve verdadeiro' (Limpar $e1 @($f1))
  Conferir 'processo encerrado' (-not (Vivo $f1))
  Conferir 'build removido' (-not (Test-Path $e1.build))
  Conferir 'next-env.d.ts devolvido ao original' ((Get-Content (Join-Path $e1.raiz 'next-env.d.ts') -Raw) -like '*./.next/types*')
  Conferir 'registro removido' (-not (Test-Path $e1.registro))

  Write-Host 'Falhas de inicialização'
  $c = Iniciar-Filho -Papel 'cai-cedo' -Marcador $pasta -Executavel $node -Argumentos '-e "process.exit(3)"' -Ambiente @{} -LogBase (Join-Path $pasta 'cai-cedo') -Diretorio $pasta
  $msg = ''; try { Esperar-Porta 3999 $c 20 } catch { $msg = $_.Exception.Message }
  Conferir "processo que morre antes da porta → erro claro ($msg)" ($msg -like '*terminou antes*')
  Conferir 'processo que já morreu → ausente, nada é morto por PID' ((Parar-Filho $c) -eq 'ausente')
  $msg = ''; try { Esperar-Porta 3998 $b 2 } catch { $msg = $_.Exception.Message }
  Conferir "porta que não abre no prazo → erro ($msg)" ($msg -like '*não abriu a porta*')
  Conferir 'limpeza após falha encerra o que foi iniciado' ((Parar-Filho $b) -eq 'encerrado')
  Conferir 'nenhum processo de teste ficou vivo' (@($script:vivos | Where-Object { $_.criado -and (Vivo $_) }).Count -eq 0)

  Write-Host 'Execução sem herança de handles (padrão do pg_ctl start, que deixa o postgres rodando)'
  function NetosCom([string]$m) { @(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and "$($_.CommandLine)".Contains($m) }) }
  function EncerrarNetos([string]$m) { foreach ($n in (NetosCom $m)) { Parar-Filho ([pscustomobject]@{ papel = 'neto'; pid = [int]$n.ProcessId; criado = $n.CreationDate.ToUniversalTime().ToString('o'); executavel = $n.ExecutablePath; marcador = $m }) | Out-Null } }
  $m0 = 'neto-controle-' + [guid]::NewGuid().ToString('N')
  $job = Start-Job -ScriptBlock { param($n, $m) & "$env:SystemRoot\System32\cmd.exe" /d /c "start `"`" /b `"$n`" -e `"setTimeout(()=>{},20000)`" $m" | Out-Null; 'terminou' } -ArgumentList $node, $m0
  $voltou = Wait-Job $job -Timeout 8
  Conferir 'controle: o padrão antigo (pipe + | Out-Null) fica preso enquanto o descendente vive' (-not $voltou)
  Stop-Job $job; Remove-Job $job -Force; EncerrarNetos $m0
  Conferir 'controle: descendente do caso antigo encerrado com identidade conferida' (@(NetosCom $m0).Count -eq 0)
  $m1 = 'neto-sem-herdar-' + [guid]::NewGuid().ToString('N')
  $t0 = Get-Date
  $cod = Invoke-SemHerdar "$env:SystemRoot\System32\cmd.exe" "/d /c start `"`" /b `"$node`" -e `"setTimeout(()=>{},20000)`" $m1 & exit 3" 20
  $dur = ((Get-Date) - $t0).TotalSeconds
  Conferir ("Invoke-SemHerdar volta sem esperar o descendente ({0:N1} s)" -f $dur) ($dur -lt 8)
  Conferir "código de saída propagado (esperado 3, veio $cod)" ($cod -eq 3)
  $fim = (Get-Date).AddSeconds(3); do { Start-Sleep -Milliseconds 300; $netos = @(NetosCom $m1) } while (-not $netos.Count -and (Get-Date) -lt $fim)
  if (-not $netos.Count) { Write-Host "  diagnóstico: processos com o marcador: $((@(Get-CimInstance Win32_Process | Where-Object { "$($_.CommandLine)".Contains($m1) }) | ForEach-Object { $_.Name }) -join ',')" }
  Conferir 'descendente segue vivo depois do retorno (como o postgres)' ($netos.Count -eq 1)
  EncerrarNetos $m1
  Conferir 'descendente encerrado com identidade conferida' (@(NetosCom $m1).Count -eq 0)
  $m2 = 'sem-herdar-prazo-' + [guid]::NewGuid().ToString('N')
  Conferir 'processo que não termina no prazo → erro' (Lanca { Invoke-SemHerdar $node "-e `"setTimeout(()=>{},20000)`" $m2" 1 } '*não terminou em 1 s*')
  EncerrarNetos $m2
  Conferir 'processo do caso de prazo encerrado' (@(NetosCom $m2).Count -eq 0)

  Write-Host 'Cluster: caminho exclusivo (sem servidor)'
  $pai = Join-Path $pasta 'pai'; New-Item -ItemType Directory $pai | Out-Null
  $novoOk = Join-Path $pai 'kidmais-demo-atendimento-20261004-abc123'
  Conferir 'caminho novo no padrão, dentro do pai e inexistente → aceito' ($null -eq (Get-RecusaNovoCluster $novoOk $pai))
  $escolhido = 'C:\Users\Glass\AppData\Local\Temp\kidmais-demo-atendimento-20261004-4b6271'
  if (Test-Path -LiteralPath $escolhido) { Conferir 'caminho da execução (...-20261004-4b6271) já em uso → recusado para novo subir' ((Get-RecusaNovoCluster $escolhido) -like '*já existe*') }
  else { Conferir 'caminho escolhido para a execução (...-20261004-4b6271) → aceito' ($null -eq (Get-RecusaNovoCluster $escolhido)) }
  Conferir 'diretório preservado → recusado' ((Get-RecusaNovoCluster $CLUSTER_PRESERVADO) -like '*preservado*')
  Conferir 'data do preservado → recusado' ((Get-RecusaNovoCluster "$CLUSTER_PRESERVADO\data") -like '*preservado*')
  Conferir 'pai do preservado (Temp) → recusado' ((Get-RecusaNovoCluster $CLUSTER_PAI) -like '*preservado*')
  Conferir 'caminho vazio → recusado' ([bool](Get-RecusaNovoCluster ''))
  Conferir 'caminho relativo → recusado' ((Get-RecusaNovoCluster 'kidmais-demo-atendimento-20261004-abc123' $pai) -like '*absoluto*')
  Conferir 'caminho com .. → recusado' ((Get-RecusaNovoCluster "$pai\x\..\kidmais-demo-atendimento-20261004-abc123" $pai) -like '*normalizado*')
  Conferir 'nome fora do padrão → recusado' ((Get-RecusaNovoCluster (Join-Path $pai 'kidmais-pg-demo-atendimento') $pai) -like '*nome*')
  Conferir 'fora do diretório pai → recusado' ((Get-RecusaNovoCluster (Join-Path $pasta 'kidmais-demo-atendimento-20261004-abc123') $pai) -like '*diretamente*')
  New-Item -ItemType Directory (Join-Path $pai 'kidmais-demo-atendimento-20261004-fff000') | Out-Null
  Conferir 'caminho já existente → recusado (não reutiliza)' ((Get-RecusaNovoCluster (Join-Path $pai 'kidmais-demo-atendimento-20261004-fff000') $pai) -like '*já existe*')

  Write-Host 'Cluster: registro, marcador e identidade'
  function ClusterFalso([string]$sufixo, [string]$idConf) {
    $b = Join-Path $pai "kidmais-demo-atendimento-20261004-$sufixo"; $d = Join-Path $b 'data'
    New-Item -ItemType Directory $b, $d | Out-Null
    $c = [ordered]@{ id = [guid]::NewGuid().ToString('N'); base = $b; data = $d; porta = 55498; criadoEm = (Get-Date).ToString('o'); head = 'teste' }
    $c | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $b 'cluster-demo.json') -Encoding UTF8
    $estado = Join-Path $b 'estado-teste.json'; $c | ConvertTo-Json | Set-Content -LiteralPath $estado -Encoding UTF8
    $idNoConf = $(if ($idConf) { $idConf } else { $c.id })
    Set-Content -LiteralPath (Join-Path $d 'postgresql.conf') "port = 55498`ncluster_name = 'kidmais_descartavel'`nkidmais.demo_id = '$idNoConf'"
    [pscustomobject]@{ base = $b; data = $d; id = $c.id; estado = $estado }
  }
  $k1 = ClusterFalso 'a1a1a1'
  $lido = Get-ClusterRegistrado $k1.estado $pai
  Conferir 'registro com marcador coerente → lido' ($lido.id -eq $k1.id -and $lido.base -eq $k1.base)
  Conferir 'identidade esperada inclui data_directory (/) e id' ((Get-IdentidadeEsperada $lido 55498) -ceq "kidmais_descartavel|127.0.0.1|55498|kidmais_descartavel|0|$($k1.data.Replace('\','/'))|$($k1.id)")
  Conferir 'registro ausente → erro' (Lanca { Get-ClusterRegistrado (Join-Path $pai 'nao-existe.json') $pai } '*Nenhum cluster*')
  $falso = Join-Path $pai 'estado-preservado.json'
  [ordered]@{ id = $k1.id; base = $CLUSTER_PRESERVADO; data = "$CLUSTER_PRESERVADO\data" } | ConvertTo-Json | Set-Content -LiteralPath $falso -Encoding UTF8
  Conferir 'registro apontando para o preservado → PARAR' (Lanca { Get-ClusterRegistrado $falso $pai } '*preservado*')
  $k2 = ClusterFalso 'b2b2b2'
  [ordered]@{ id = [guid]::NewGuid().ToString('N'); base = $k2.base; data = $k2.data } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $k2.base 'cluster-demo.json') -Encoding UTF8
  Conferir 'marcador com outro id → PARAR' (Lanca { Get-ClusterRegistrado $k2.estado $pai } '*marcador*diverge*')
  Remove-Item -LiteralPath (Join-Path $k2.base 'cluster-demo.json')
  Conferir 'marcador ausente → PARAR' (Lanca { Get-ClusterRegistrado $k2.estado $pai } '*marcador ausente*')

  Write-Host 'Cluster: remoção só do cluster registrado e parado'
  $portaTeste = 55492
  Conferir "porta de teste $portaTeste livre" (-not (Get-NetTCPConnection -LocalPort $portaTeste -State Listen -ErrorAction SilentlyContinue))
  $k3 = ClusterFalso 'c3c3c3'; $c3 = Get-ClusterRegistrado $k3.estado $pai
  Set-Content -LiteralPath (Join-Path $k3.data 'postmaster.pid') '12345'
  Conferir 'postmaster.pid presente → PARAR, nada removido' ((Lanca { Remove-ClusterParado $c3 $portaTeste } '*postmaster.pid*') -and (Test-Path $k3.base))
  Remove-Item -LiteralPath (Join-Path $k3.data 'postmaster.pid')
  $escuta = New-Object System.Net.Sockets.TcpListener ([Net.IPAddress]::Loopback, $portaTeste); $escuta.Start()
  try { Conferir 'porta ocupada → PARAR, nada removido' ((Lanca { Remove-ClusterParado $c3 $portaTeste } '*porta*ocupada*') -and (Test-Path $k3.base)) } finally { $escuta.Stop() }
  $k4 = ClusterFalso 'd4d4d4' ([guid]::NewGuid().ToString('N')); $c4 = Get-ClusterRegistrado $k4.estado $pai
  Conferir 'postgresql.conf com outro id → PARAR, nada removido' ((Lanca { Remove-ClusterParado $c4 $portaTeste } '*id registrado*') -and (Test-Path $k4.base))
  $cp = [pscustomobject]@{ id = $k1.id; base = $CLUSTER_PRESERVADO; data = "$CLUSTER_PRESERVADO\data" }
  Conferir 'remover o preservado → PARAR' (Lanca { Remove-ClusterParado $cp $portaTeste } '*preservado*')
  Conferir 'cluster registrado, parado e coerente → removido' ((Remove-ClusterParado $c3 $portaTeste) -eq 'removido' -and -not (Test-Path $k3.base))
  Conferir 'outras bases intactas' ((Test-Path $k1.base) -and (Test-Path $k4.base))
  Conferir 'diretório preservado sem nenhuma alteração' ((RetratoPreservado) -ceq $preservadoAntes)
} finally {
  $script:TASKKILL = $TASKKILL_REAL; $script:ESPERA_TERMINO_MS = 15000
  foreach ($r in $script:vivos) { if ($r.criado -and (Vivo $r)) { Parar-Filho $r | Out-Null } }
  Remove-Item Env:AI_OPENAI_BASE_URL, Env:NODE_OPTIONS, Env:OPENAI_API_KEY, Env:DATABASE_URL -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 500
  Remove-Item -LiteralPath $pasta -Recurse -Force -ErrorAction SilentlyContinue
}
if ($falhas) { Write-Host "$falhas de $total verificação(ões) falharam."; exit 1 } else { Write-Host "Todas as $total verificações passaram." }
