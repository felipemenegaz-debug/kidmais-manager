# Diretório próprio para o cluster PostgreSQL descartável (substitui o helper da worktree candidata, removida em 06/10).
# Só remove o que ESTA execução criou: marcador com token gerado aqui, nenhum link dentro e cluster comprovadamente parado.
function New-StDiretorioProprio([string]$Raiz, [string]$Prefixo) {
  $token = [guid]::NewGuid().ToString('N')
  $base = Join-Path $Raiz ("{0}{1}-{2}" -f $Prefixo, (Get-Date -Format 'yyyyMMdd-HHmmss'), $token.Substring(0, 8))
  if (Test-Path -LiteralPath $base) { throw "diretório já existe: $base" }
  New-Item -ItemType Directory -Path $base | Out-Null
  [IO.File]::WriteAllText((Join-Path $base '.kidmais-diretorio-proprio'), $token)
  return [pscustomobject]@{ base = $base; token = $token }
}
function Test-StClusterParado([string]$Bin, [string]$Data, [int]$Porta) {
  $motivos = @()
  if (Get-NetTCPConnection -LocalPort $Porta -State Listen -ErrorAction SilentlyContinue) { $motivos += "porta $Porta ainda escutando" }
  if ($Data -and (Test-Path -LiteralPath (Join-Path $Data 'postmaster.pid'))) { $motivos += 'postmaster.pid presente' }
  return [pscustomobject]@{ parado = ($motivos.Count -eq 0); motivos = $motivos }
}
function Remove-StDiretorioProprio($Proprio, [bool]$Parado, [string]$Motivos) {
  $alvo = $Proprio.base
  if (-not $Parado) { return "Mantido (cluster não comprovadamente parado: $Motivos): $alvo" }
  $marcador = Join-Path $alvo '.kidmais-diretorio-proprio'
  if (-not (Test-Path -LiteralPath $marcador) -or ([IO.File]::ReadAllText($marcador) -ne $Proprio.token)) { return "Mantido (marcador ausente ou diferente): $alvo" }
  $links = @(Get-ChildItem -LiteralPath $alvo -Recurse -Force -Attributes ReparsePoint -ErrorAction SilentlyContinue)
  if ($links.Count) { return "Mantido ($($links.Count) link(s) dentro): $alvo" }
  [IO.Directory]::Delete($alvo, $true)
  if (Test-Path -LiteralPath $alvo) { return "Falhou ao remover: $alvo" }
  return "Removido: $alvo (criado por esta execução; marcador conferido; sem links; cluster parado)."
}
