# Cluster descartável da demonstração: caminho exclusivo por execução, identidade gravada e remoção conferida.
# Biblioteca carregada por demo.ps1 e por teste-offline.ps1 (as partes daqui não precisam de servidor PostgreSQL).
#
# Cada `subir` cria uma BASE nova, informada explicitamente (-Cluster), com:
#   <base>\cluster-demo.json   marcador (id, base, data, porta, criadoEm, head)
#   <base>\data                diretório do cluster; postgresql.conf com kidmais.demo_id = '<id>'
# e o mesmo conteúdo em .local-ux\demo-atendimento\cluster.json. As demais ações só usam o cluster registrado, e o
# servidor que responde na porta precisa devolver o MESMO data_directory e o MESMO kidmais.demo_id.

# Diretório encontrado em 04/10/2026, criado fora desta demonstração: preservado, nunca usado nem removido.
$CLUSTER_PRESERVADO = 'C:\Users\Glass\AppData\Local\Temp\kidmais-pg-demo-atendimento'
$CLUSTER_PAI = 'C:\Users\Glass\AppData\Local\Temp'
$CLUSTER_PADRAO_NOME = '^kidmais-demo-atendimento-\d{8}-[0-9a-f]{6}$'

function Test-Preservado([string]$Caminho) {
  $c = $Caminho.TrimEnd('\')
  ($c -ieq $CLUSTER_PRESERVADO) -or $c.StartsWith($CLUSTER_PRESERVADO + '\', [StringComparison]::OrdinalIgnoreCase) -or
  $CLUSTER_PRESERVADO.StartsWith($c + '\', [StringComparison]::OrdinalIgnoreCase)
}

# Devolve $null se o caminho serve para um cluster NOVO; senão, o motivo da recusa.
function Get-RecusaNovoCluster([string]$Base, [string]$Pai = $CLUSTER_PAI) {
  if (-not $Base) { return 'informe -Cluster com o caminho exclusivo da nova base.' }
  if (-not [IO.Path]::IsPathRooted($Base)) { return 'o caminho precisa ser absoluto.' }
  $b = $Base.TrimEnd('\')
  if ([IO.Path]::GetFullPath($b) -ne $b) { return 'o caminho precisa estar normalizado (sem ., .. ou barras repetidas).' }
  if (Test-Preservado $b) { return "o caminho coincide com o diretório preservado $CLUSTER_PRESERVADO." }
  if ((Split-Path $b -Parent) -ne $Pai) { return "a base precisa ficar diretamente em $Pai." }
  if ((Split-Path $b -Leaf) -notmatch $CLUSTER_PADRAO_NOME) { return 'o nome precisa seguir kidmais-demo-atendimento-AAAAMMDD-xxxxxx (6 hexadecimais).' }
  if (Test-Path -LiteralPath $b) { return "$b já existe; a demonstração não reutiliza diretórios." }
  $null
}

# Lê o cluster registrado e confere o marcador gravado na própria base. Lança erro diante de qualquer divergência.
function Get-ClusterRegistrado([string]$Estado, [string]$Pai = $CLUSTER_PAI) {
  if (-not (Test-Path -LiteralPath $Estado)) { throw 'Nenhum cluster da demonstração registrado (rode -Acao subir -Cluster <base nova>).' }
  $c = Get-Content -LiteralPath $Estado -Raw | ConvertFrom-Json
  if (-not $c.base -or -not $c.id -or -not $c.data) { throw 'Registro do cluster incompleto.' }
  if (Test-Preservado $c.base) { throw "PARAR: o registro aponta para o diretório preservado $CLUSTER_PRESERVADO." }
  if ((Split-Path $c.base -Parent) -ne $Pai -or (Split-Path $c.base -Leaf) -notmatch $CLUSTER_PADRAO_NOME) { throw "PARAR: base registrada fora do padrão: $($c.base)" }
  if ($c.data -ne (Join-Path $c.base 'data')) { throw 'PARAR: diretório de dados registrado não é <base>\data.' }
  if ($c.id -notmatch '^[0-9a-f]{32}$') { throw 'PARAR: id do cluster inválido.' }
  $marcador = Join-Path $c.base 'cluster-demo.json'
  if (-not (Test-Path -LiteralPath $marcador)) { throw "PARAR: marcador ausente em $($c.base)." }
  $m = Get-Content -LiteralPath $marcador -Raw | ConvertFrom-Json
  if ($m.id -ne $c.id -or $m.base -ne $c.base -or $m.data -ne $c.data) { throw 'PARAR: marcador da base diverge do registro.' }
  $c
}

# Linha de identidade esperada do servidor (mesma consulta de Identidade em demo.ps1).
function Get-IdentidadeEsperada($c, [int]$Porta) {
  "kidmais_descartavel|127.0.0.1|$Porta|kidmais_descartavel|0|$($c.data.Replace('\','/'))|$($c.id)"
}

# Remove a base de um cluster registrado que JÁ ESTÁ PARADO. Exige: porta livre, sem postmaster.pid e o
# postgresql.conf com o id registrado. Devolve 'removido' ou lança erro sem apagar nada.
function Remove-ClusterParado($c, [int]$Porta) {
  if (Test-Preservado $c.base) { throw 'PARAR: tentativa de remover o diretório preservado.' }
  if (Get-NetTCPConnection -LocalPort $Porta -State Listen -ErrorAction SilentlyContinue) { throw "PARAR: porta $Porta ocupada; o cluster não está parado. Nada foi removido." }
  if (Test-Path -LiteralPath (Join-Path $c.data 'postmaster.pid')) { throw 'PARAR: postmaster.pid presente; o cluster não foi parado de forma limpa. Nada foi removido.' }
  $conf = Join-Path $c.data 'postgresql.conf'
  if ((Test-Path -LiteralPath $conf) -and -not (Select-String -LiteralPath $conf -SimpleMatch "kidmais.demo_id = '$($c.id)'" -Quiet)) { throw 'PARAR: postgresql.conf não tem o id registrado. Nada foi removido.' }
  Remove-Item -LiteralPath $c.base -Recurse -Force
  if (Test-Path -LiteralPath $c.base) { throw "Remoção incompleta de $($c.base)." }
  'removido'
}
