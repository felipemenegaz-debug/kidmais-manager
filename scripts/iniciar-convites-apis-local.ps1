param([switch]$IncluirGemini)
$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
foreach ($taskPort in @(3070,3067)) {
  $taskProbe = New-Object System.Net.Sockets.TcpClient
  try {
    $taskConnect = $taskProbe.ConnectAsync('127.0.0.1', $taskPort)
    if ($taskConnect.Wait(1000) -and $taskProbe.Connected) {
      throw "Porta $taskPort ocupada. Feche o laboratorio anterior com Ctrl+C antes de informar as chaves."
    }
  } catch [System.AggregateException] {
    # Conexao recusada: porta livre.
  } finally { $taskProbe.Dispose() }
}
function Ler-ChaveOculta($titulo) {
  $taskSecure = Read-Host $titulo -AsSecureString
  $taskPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($taskSecure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($taskPointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($taskPointer) }
}
$taskVariables = @('OPENAI_API_KEY','CONVITES_OPENAI_API_KEY','CONVITES_GEMINI_API_KEY','CONVITES_LAB_APIS_ENABLED')
$taskBefore = @{}
foreach ($taskVar in $taskVariables) { $taskBefore[$taskVar] = [Environment]::GetEnvironmentVariable($taskVar,'Process') }
try {
  $env:OPENAI_API_KEY = ''
  $env:CONVITES_OPENAI_API_KEY = Ler-ChaveOculta 'Chave OpenAI para teste local (oculta; Enter para pular)'
  $env:CONVITES_GEMINI_API_KEY = ''
  if ($IncluirGemini) { $env:CONVITES_GEMINI_API_KEY = Ler-ChaveOculta 'Chave Gemini para teste local (oculta; Enter para pular)' }
  $env:CONVITES_LAB_APIS_ENABLED = 'true'
  Write-Host 'Chaves somente em memoria do processo. Nao serao gravadas em arquivo.'
  Write-Host 'OpenAI: sem limite de quantidade neste laboratorio; cada pedido enviado pode ser cobrado. Gemini: 5 pedidos. Nao ha retry automatico.'
  Write-Host 'Em outro PowerShell, rode: node scripts/convites-comparar-geradores.mjs no diretorio do projeto.'
  Push-Location -LiteralPath $taskRoot
  try {
    & node --experimental-strip-types scripts/convites-comfy-editor.mjs
    if ($LASTEXITCODE -ne 0) { throw 'O laboratorio nao iniciou. Confira as portas 3070 e 3067.' }
  }
  finally { Pop-Location }
} finally {
  foreach ($taskVar in $taskVariables) { [Environment]::SetEnvironmentVariable($taskVar,$taskBefore[$taskVar],'Process') }
}
