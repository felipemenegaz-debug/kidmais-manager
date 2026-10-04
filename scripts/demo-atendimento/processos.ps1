# Processos da demonstração: ambiente explícito (nada herdado), identidade registrada e encerramento conferido.
# Biblioteca carregada por demo.ps1 e por teste-offline.ps1.

# Variáveis do sistema repassadas aos filhos; todo o resto do ambiente de quem chama é descartado.
$ESSENCIAIS = 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH', 'COMPUTERNAME', 'USERNAME', 'OS', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS'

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

# Encerra só se PID, horário de criação, executável e marcador conferirem. Devolve 'encerrado', 'ausente' ou 'recusado'.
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
  & "$env:SystemRoot\System32\taskkill.exe" /PID $r.pid /T /F | Out-Null
  Write-Host "  $($r.papel): encerrado (PID $($r.pid), identidade conferida)."
  return 'encerrado'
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
