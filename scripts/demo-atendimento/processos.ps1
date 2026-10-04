# Processos da demonstração: ambiente explícito (nada herdado), identidade registrada e encerramento conferido.
# Biblioteca carregada por demo.ps1 e por teste-offline.ps1.

# Variáveis do sistema repassadas aos filhos; todo o resto do ambiente de quem chama é descartado.
$ESSENCIAIS = 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH', 'COMPUTERNAME', 'USERNAME', 'OS', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS'
# Encerramento: executável do taskkill e prazo para confirmar o término da árvore (o teste offline substitui ambos).
$script:TASKKILL = "$env:SystemRoot\System32\taskkill.exe"
$script:ESPERA_TERMINO_MS = 15000

function Iniciar-Filho {
  param([string]$Papel, [string]$Marcador, [string]$Executavel, [string]$Argumentos, [hashtable]$Ambiente, [string]$LogBase, [string]$Diretorio)
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = "$env:SystemRoot\System32\cmd.exe"
  # cmd /c com redirecionamento direto para arquivo: o filho não depende deste PowerShell para escrever o log.
  # O marcador (pasta desta execução) fica na linha de comando e é conferido no encerramento.
  $psi.Arguments = "/d /s /c `"`"$Executavel`" $Argumentos > `"$LogBase.log`" 2> `"$LogBase.err.log`"`""
  $psi.WorkingDirectory = $Diretorio
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.EnvironmentVariables.Clear()
  foreach ($n in $ESSENCIAIS) { $v = [Environment]::GetEnvironmentVariable($n); if ($v) { $psi.EnvironmentVariables[$n] = $v } }
  foreach ($k in $Ambiente.Keys) { if ($null -ne $Ambiente[$k]) { $psi.EnvironmentVariables[$k] = [string]$Ambiente[$k] } }
  $p = [System.Diagnostics.Process]::Start($psi)
  $info = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.Id)"
  if (-not $info -and $p.HasExited) {
    # Terminou antes de ser identificado: registra sem identidade; nunca será encerrado por PID.
    return [pscustomobject]@{ papel = $Papel; pid = $p.Id; criado = $null; executavel = $null; marcador = $Marcador; encerrouAoIniciar = $true }
  }
  if (-not $info -or -not "$($info.CommandLine)".Contains($Marcador)) {
    # Encerrado pelo próprio handle (o objeto Process desta chamada), nunca por PID.
    try { if (-not $p.HasExited) { $p.Kill() } } catch { }
    throw "Processo $Papel iniciado sem a identidade esperada; encerrado pelo handle."
  }
  [pscustomobject]@{ papel = $Papel; pid = $p.Id; criado = $info.CreationDate.ToUniversalTime().ToString('o'); executavel = $info.ExecutablePath; marcador = $Marcador; encerrouAoIniciar = $false }
}

# Árvore do processo (ele e descendentes), cada nó com PID e horário de criação; filhos criados antes do pai são de outro processo.
function Get-Arvore([int]$Raiz, [datetime]$CriadoRaiz) {
  $todos = @(Get-CimInstance Win32_Process)
  $nos = New-Object System.Collections.ArrayList
  $fila = New-Object System.Collections.Queue
  $fila.Enqueue([pscustomobject]@{ pid = $Raiz; criado = $CriadoRaiz })
  while ($fila.Count) {
    $no = $fila.Dequeue(); [void]$nos.Add($no)
    foreach ($f in $todos) { if ($f.ParentProcessId -eq $no.pid -and $f.CreationDate -ge $no.criado -and $f.ProcessId -ne $no.pid) { $fila.Enqueue([pscustomobject]@{ pid = [int]$f.ProcessId; criado = $f.CreationDate }) } }
  }
  $nos.ToArray()   # desenrolado; quem chama usa @(...)
}
# Vivo = o MESMO processo (PID e criação) ainda existe; PID reaproveitado por outro conta como terminado.
function Get-NosVivos($Nos) {
  @($Nos | Where-Object {
      $i = Get-CimInstance Win32_Process -Filter "ProcessId=$($_.pid)" -ErrorAction SilentlyContinue
      $i -and [Math]::Abs(($i.CreationDate - $_.criado).TotalMilliseconds) -lt 10
    })
}
function Invocar-Taskkill([int]$Alvo) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $script:TASKKILL; $psi.Arguments = "/PID $Alvo /T /F"
  $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
  $k = [System.Diagnostics.Process]::Start($psi)
  $out = $k.StandardOutput.ReadToEndAsync(); $err = $k.StandardError.ReadToEndAsync()
  if (-not $k.WaitForExit(30000)) { try { $k.Kill() } catch { }; return [pscustomobject]@{ codigo = -1; saida = 'taskkill não terminou em 30 s' } }
  [pscustomobject]@{ codigo = $k.ExitCode; saida = (($out.Result + ' ' + $err.Result) -replace '\s+', ' ').Trim() }
}

# Só confere (não encerra): 'vivo' se PID, criação, executável e marcador conferem; 'ausente'; ou 'recusado'.
function Get-EstadoFilho($r) {
  if (-not $r.criado) { return 'ausente' }
  $info = Get-CimInstance Win32_Process -Filter "ProcessId=$($r.pid)" -ErrorAction SilentlyContinue
  if (-not $info) { return 'ausente' }
  $ok = ([Math]::Abs(($info.CreationDate.ToUniversalTime() - [datetime]::Parse($r.criado).ToUniversalTime()).TotalMilliseconds) -lt 10) -and
        ($info.ExecutablePath -eq $r.executavel) -and "$($info.CommandLine)".Contains($r.marcador)
  $(if ($ok) { 'vivo' } else { 'recusado' })
}

# Encerra só se PID, horário de criação, executável e marcador conferirem; depois exige taskkill com código 0 E a árvore
# inteira (processo e descendentes) terminada dentro do prazo.
# Devolve 'encerrado', 'ausente', 'recusado' (identidade não confere) ou 'falhou' (taskkill falhou ou algo segue vivo).
function Parar-Filho($r) {
  if (-not $r.criado) { Write-Host "  $($r.papel): terminou ao iniciar (sem identidade registrada); nada a encerrar."; return 'ausente' }
  $info = Get-CimInstance Win32_Process -Filter "ProcessId=$($r.pid)" -ErrorAction SilentlyContinue
  if (-not $info) { Write-Host "  $($r.papel): já não está em execução."; return 'ausente' }
  $mesmaCriacao = [Math]::Abs(($info.CreationDate.ToUniversalTime() - [datetime]::Parse($r.criado).ToUniversalTime()).TotalMilliseconds) -lt 10
  $mesmoExecutavel = $info.ExecutablePath -eq $r.executavel
  $mesmoMarcador = "$($info.CommandLine)".Contains($r.marcador)
  if (-not ($mesmaCriacao -and $mesmoExecutavel -and $mesmoMarcador)) {
    Write-Host ("  {0}: PID {1} NÃO confere (criação={2} executável={3} marcador={4}); não foi encerrado." -f $r.papel, $r.pid, $mesmaCriacao, $mesmoExecutavel, $mesmoMarcador)
    return 'recusado'
  }
  $arvore = @(Get-Arvore $r.pid $info.CreationDate)
  $tk = Invocar-Taskkill $r.pid
  $fim = (Get-Date).AddMilliseconds($script:ESPERA_TERMINO_MS)
  do { $vivos = @(Get-NosVivos $arvore); if (-not $vivos.Count) { break }; Start-Sleep -Milliseconds 250 } while ((Get-Date) -lt $fim)
  if ($tk.codigo -ne 0 -or $vivos.Count) {
    Write-Host ("  {0}: FALHA ao encerrar PID {1}: taskkill saiu com {2} ({3}); ainda vivos: {4} de {5} processo(s) da árvore [{6}]." -f $r.papel, $r.pid, $tk.codigo, $tk.saida, $vivos.Count, $arvore.Count, (($vivos | ForEach-Object { $_.pid }) -join ', '))
    return 'falhou'
  }
  Write-Host "  $($r.papel): encerrado (PID $($r.pid), identidade conferida, taskkill 0, $($arvore.Count) processo(s) da árvore confirmados terminados)."
  return 'encerrado'
}

# Executa e espera SÓ o processo indicado, sem herança de handles (ShellExecute, janela oculta). Necessário para o
# pg_ctl start: o postgres que ele deixa rodando herdaria o pipe de um `| Out-Null` e prenderia este PowerShell até o
# servidor parar. Devolve o código de saída; lança erro se o processo não terminar no prazo.
function Invoke-SemHerdar([string]$Executavel, [string]$Argumentos, [int]$TimeoutS) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo $Executavel, $Argumentos
  $psi.UseShellExecute = $true; $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
  $p = [System.Diagnostics.Process]::Start($psi)
  if (-not $p.WaitForExit($TimeoutS * 1000)) { throw "$(Split-Path $Executavel -Leaf) não terminou em $TimeoutS s." }
  $p.ExitCode
}

function Esperar-Porta([int]$Porta, $r, [int]$Segundos) {
  $fim = (Get-Date).AddSeconds($Segundos)
  while ((Get-Date) -lt $fim) {
    if ($r.encerrouAoIniciar -or -not (Get-Process -Id $r.pid -ErrorAction SilentlyContinue)) { throw "$($r.papel) terminou antes de abrir a porta $Porta (veja os logs)." }
    if (Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $Porta -State Listen -ErrorAction SilentlyContinue) { return }
    Start-Sleep -Milliseconds 500
  }
  throw "$($r.papel) não abriu a porta $Porta em $Segundos s."
}

# O next dev reescreve arquivos versionados (next-env.d.ts, tsconfig.json) para o distDir ativo: guardados ao iniciar, devolvidos na limpeza.
function Guardar-Gerados([string]$Pasta, [string]$Raiz, [string[]]$Arquivos) {
  $d = Join-Path $Pasta 'gerados-originais'; New-Item -ItemType Directory $d | Out-Null
  foreach ($f in $Arquivos) { Copy-Item -LiteralPath (Join-Path $Raiz $f) -Destination (Join-Path $d $f) }
}
function Restaurar-Gerados([string]$Pasta, [string]$Raiz, [string[]]$Arquivos) {
  $d = Join-Path $Pasta 'gerados-originais'; if (-not (Test-Path $d)) { return }
  foreach ($f in $Arquivos) {
    $orig = Join-Path $d $f; $atual = Join-Path $Raiz $f
    if ((Get-FileHash $orig).Hash -ne (Get-FileHash $atual).Hash) { Copy-Item -LiteralPath $orig -Destination $atual -Force; Write-Host "  $f devolvido ao conteúdo de antes da execução." }
  }
}

# Limpeza de uma execução: encerra os processos registrados e SÓ SE todos terminaram (encerrado/ausente) remove o build
# criado por ela, devolve os arquivos gerados e apaga o registro. Qualquer 'recusado' ou 'falhou' preserva tudo.
function Limpar-Execucao {
  param($Processos, [string]$Build, [bool]$BuildCriado, [string]$Pasta, [string]$Raiz, [string[]]$Gerados, [string]$Registro)
  $resultados = @(@($Processos) | Where-Object { $_ } | ForEach-Object { Parar-Filho $_ })
  $problemas = @($resultados | Where-Object { $_ -in 'recusado', 'falhou' }).Count
  if ($problemas) {
    Write-Host "  $problemas processo(s) não confirmados como encerrados: build, arquivos gerados e registro PRESERVADOS para inspeção."
    return $false
  }
  if ($BuildCriado -and $Build -and (Test-Path -LiteralPath $Build)) { Remove-Item -LiteralPath $Build -Recurse -Force; Write-Host "  build $Build (criado por esta execução) removido." }
  Restaurar-Gerados $Pasta $Raiz $Gerados
  if ($Registro -and (Test-Path -LiteralPath $Registro)) { Remove-Item -LiteralPath $Registro -Force }
  return $true
}
