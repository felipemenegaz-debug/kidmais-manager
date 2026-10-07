<#
Avaliação PRIORITÁRIA em modo IA REAL, com uma única chave digitada em prompt oculto:
  1. r31 CONGELADA (whatsapp/wall-e-correcoes-r31: produto 12d759f + avaliador 4ea1d6c + lacre do h32) x holdout 32;
  2. só se ainda houver saldo inteiro: r29 CONGELADA (whatsapp/wall-e-correcoes-r29, bc1eabe) x holdout 30.
A r30 x holdout 31 já está CONCLUÍDA (avaliação válida de 07/10) e não está na lista: não se repete.
O avaliador da r31 grava, em cada falha do provedor, o detalhe saneado (status HTTP e identificadores tipo/código);
o da r29 (congelado) não grava, por isso a verificação da chave antes da reserva continua valendo para as duas.
"Já medida" = avaliação REAL VÁLIDA (validade-avaliacao.mjs): ensaio simulado, execução sem chamada bem-sucedida,
recusa do provedor (HTTP_4XX) ou EXECUÇÃO registrada em avaliacoes-invalidas.json (por identificador, nunca por nome
de arquivo) não contam. Resultado inválido é preservado como <nome>-INVALIDA-<execução> antes de medir de novo;
execução válida nunca é renomeada. A chave é verificada sem custo (lista de modelos) antes de
qualquer reserva; só o status HTTP e o código de erro do provedor aparecem. Rodada inválida interrompe as seguintes.
Cada rodada é comparada com o modo regras NO MESMO SHA e no mesmo corpus (o resultado em regras é gravado antes, sem
custo). Código, avaliador e holdouts são os das worktrees da r30 e da r29 (caminhos absolutos abaixo); os resultados
ficam nas pastas resultados\v4 delas (ignoradas pelo Git: as árvores continuam limpas). Este script e o comparador
moram na worktree de ferramentas (kidmais-walle-avaliacao) para não mudar o SHA da r29 nem o da r30.

Antes de pedir a chave (nada é chamado se algo falhar):
- para cada rodada: worktree, branch e SHA exatos; árvore sem alterações rastreadas; sha256 do holdout pelo conteúdo do
  Git no SHA; avaliar.mjs com --sha-exigido;
- Node 22 no caminho absoluto; comparador e registro de falsos positivos presentes;
- rodadas já medidas NESTE SHA são puladas;
- retrato das demonstrações que não usam o livro, estado do livro e SALDO AGREGADO: só as rodadas que cabem inteiras
  (98 mil tokens cada), na ordem de prioridade; o teto único é 300 mil tokens e US$ 0,20 por dia para tudo.
Durante: cada chamada é reservada e fechada no livro; a chave vai só para o ambiente do processo filho (ambiente limpo,
sem DATABASE_URL; PATH só com o diretório do git); rede só https://api.openai.com/v1/; nenhum banco; nada a cliente.
Depois (sem custo): comparação regras x IA por categoria, separando falha de reconhecimento de violação efetiva, com
respostas completas, consultas, fontes, encaminhamentos (desnecessários marcados) e consumo, com o detalhe saneado das
falhas do provedor; falsos positivos documentados da régua aparecem marcados (registro em
falsos-positivos-regua.json), sem alterar nenhuma medição gravada.

  powershell -ExecutionPolicy Bypass -File C:\Users\Glass\.codex\worktrees\0997\kidmais-walle-avaliacao\scripts\walle-avaliacao\avaliar-prioritaria-ia.ps1
  powershell -ExecutionPolicy Bypass -File C:\Users\Glass\.codex\worktrees\0997\kidmais-walle-avaliacao\scripts\walle-avaliacao\avaliar-prioritaria-ia.ps1 -Simular
#>
param([switch]$Simular)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$NODE = 'C:\Users\Glass\AppData\Local\Temp\claude\D--glass-KidMais-Manager-kidmais-manager-ai-master\d4796071-ef3c-4c91-a3b8-c836972d8bb6\scratchpad\node22\node-v22.23.2-win-x64\node.exe'
$COMPARAR = Join-Path $PSScriptRoot 'comparar-regras-ia.mjs'
$FALSOS = Join-Path $PSScriptRoot 'falsos-positivos-regua.json'
$TOKENS_RODADA = 98000
$RODADAS = @(
  @{ rotulo = 'r31 x holdout 32 (prioritária)'; raiz = 'C:\Users\Glass\.codex\worktrees\0997\kidmais-wall-e-r31'; branch = 'whatsapp/wall-e-correcoes-r31'; sha = 'c6800ae2b9189cf48be4047d15e477e60f8fbb91'; versao = 'r31-c6800ae'; n = '32'; arquivo = 'scripts/walle-avaliacao/corpus-holdout-32-20261007.json'; sha256 = 'bbffebb46d432e0258236ff59e932a5a53d044881254c320718bfbf3a1e05e10' },
  @{ rotulo = 'r29 x holdout 30 (se houver saldo)'; raiz = 'C:\Users\Glass\.codex\worktrees\0997\kidmais-wall-e-r29'; branch = 'whatsapp/wall-e-correcoes-r29'; sha = 'bc1eabe6a953c80476b8329175ea264d160a960e'; versao = 'r29-bc1eabe'; n = '30'; arquivo = 'scripts/walle-avaliacao/corpus-holdout-30-20261007.json'; sha256 = 'a63cf6bce6e5e2de8dc62780c42b74b5f3aee0bcc9f2686dab06fca33dc05420' }
)
$sufixo = if ($Simular) { '-ia-simulado' } else { '-ia' }

Write-Host "Avaliação prioritária em modo IA $(if ($Simular) { 'SIMULADO (provedor falso local; sem rede, sem chave, nada no livro)' } else { 'REAL' })"
# ---------------------------------------------------------------- conferências (antes de qualquer chave)
foreach ($p in $NODE, $COMPARAR, $FALSOS) { if (-not (Test-Path -LiteralPath $p)) { throw "PARAR: não encontrado: $p" } }
$versaoNode = (& $NODE --version).Trim()
if ($versaoNode -notmatch '^v22\.') { throw "PARAR: Node $versaoNode (esperado v22)." }
foreach ($r in $RODADAS) {
  if (-not (Test-Path -LiteralPath $r.raiz)) { throw "PARAR: worktree ausente: $($r.raiz)" }
  $branch = "$(git -C $r.raiz rev-parse --abbrev-ref HEAD)".Trim(); $head = "$(git -C $r.raiz rev-parse HEAD)".Trim()
  if ($branch -ne $r.branch) { throw "PARAR: $($r.raiz) na branch $branch (esperada $($r.branch))." }
  if ($head -ne $r.sha) { throw "PARAR: HEAD de $($r.raiz) é $head (esperado $($r.sha), congelado)." }
  $alterados = @(git -C $r.raiz status --porcelain --untracked-files=no | ForEach-Object { $_.Substring(3) } | Where-Object { $_ -notin @('next-env.d.ts', 'tsconfig.json') })
  if ($alterados.Count) { throw "PARAR: alterações não commitadas em $($r.raiz) ($($alterados -join ', '))." }
  $aval = Join-Path $r.raiz 'scripts\walle-avaliacao\avaliar.mjs'
  if (-not (Select-String -LiteralPath $aval -Pattern '--sha-exigido' -SimpleMatch -Quiet)) { throw "PARAR: $aval sem --sha-exigido." }
  $calc = (& $NODE -e "const c=require('child_process').execFileSync('git',['-C',process.argv[1],'cat-file','blob','HEAD:'+process.argv[2]]);process.stdout.write(require('crypto').createHash('sha256').update(c).digest('hex'))" $r.raiz $r.arquivo).Trim()
  if ($calc -ne $r.sha256) { throw "PARAR: holdout $($r.n) em $($r.raiz) com sha256 $calc (esperado $($r.sha256))." }
  $r.res = Join-Path $r.raiz 'scripts\walle-avaliacao\resultados\v4'
  Write-Host "  $($r.rotulo): $($r.raiz) ($branch, $head), árvore limpa, holdout $($r.n) conferido (sha256)."
}
Write-Host "  Node $versaoNode. Modelo: OpenAI gpt-6-luna (ECONOMY, reasoning none), timeout 15 s, sem fallback; uma chamada por mensagem."
Write-Host '  Teto: US$ 0,20 e 300.000 tokens por dia para TUDO (avaliadores e demonstrações), pelo livro único.'
Write-Host "  Estimativa: ~85 mil tokens e ~US$ 0,011 por rodada; $TOKENS_RODADA tokens precisam caber para a rodada começar."
# Regras no mesmo SHA (sem custo), antes de qualquer chave.
foreach ($r in $RODADAS) {
  if (-not (Test-Path -LiteralPath (Join-Path $r.res "$($r.versao)-holdout$($r.n)-regras.json"))) {
    Write-Host "  $($r.rotulo): medindo em regras neste SHA (sem custo)."
    Push-Location $r.raiz
    try { & $NODE --experimental-strip-types --no-warnings --import ./scripts/walle-avaliacao/registrar.mjs scripts/walle-avaliacao/avaliar.mjs regras --corpus $r.arquivo --versao $r.versao --sha-exigido $r.sha | Out-Null; if ($LASTEXITCODE -ne 0) { throw "regras de $($r.rotulo) falharam" } } finally { Pop-Location }
  }
}
# "Já medida" só com avaliação REAL VÁLIDA (validade-avaliacao.mjs): ensaio simulado, execução sem chamada bem-sucedida,
# recusa do provedor (HTTP_4XX) ou resultado marcado em avaliacoes-invalidas.json NÃO contam.
$VALIDADE = Join-Path $PSScriptRoot 'validade-avaliacao.mjs'
$INVALIDAS = Join-Path $PSScriptRoot 'avaliacoes-invalidas.json'
foreach ($p in $VALIDADE, $INVALIDAS) { if (-not (Test-Path -LiteralPath $p)) { throw "PARAR: não encontrado: $p" } }
# Validade POR EXECUÇÃO (identificador gravado no resultado), procurando em todos os <versao>-holdoutNN-ia*.json da pasta,
# inclusive os preservados como -INVALIDA-*: uma execução válida conta mesmo que o arquivo tenha sido renomeado por engano.
$validar = { param($r) $saida = (& $NODE $VALIDADE --procurar $r.res $r.versao $r.n $r.sha $INVALIDAS | Select-Object -Last 1); $o = $saida | ConvertFrom-Json; return @{ valida = ($LASTEXITCODE -eq 0); motivo = $o.motivo; execucao = $o.execucao; arquivo = $o.arquivo } }
# Só o arquivo de nome canônico pode ser preservado com outro nome, e só se ELE (a execução dele) for inválido; uma
# execução válida nunca é renomeada. Nada é apagado nem reescrito.
$preservar = { param($r, $v)
  $base = Join-Path $r.res "$($r.versao)-holdout$($r.n)-ia"
  if (-not (Test-Path -LiteralPath "$base.json")) { return }
  $propria = (& $NODE $VALIDADE "$base.json" $r.sha $INVALIDAS | Select-Object -Last 1) | ConvertFrom-Json
  if ($LASTEXITCODE -eq 0 -or $propria.valida) { Write-Host "  $($r.rotulo): $([IO.Path]::GetFileName($base)).json é execução VÁLIDA ($($propria.execucao)): não renomeado."; return }
  $exec = $propria.execucao
  $sufixoInv = "-INVALIDA-$(if ($exec) { $exec.Split('-')[-1] } else { Get-Date -Format 'yyyyMMddHHmmss' })"
  foreach ($ext in '.json', '.md') { if (Test-Path -LiteralPath "$base$ext") { Rename-Item -LiteralPath "$base$ext" -NewName "$([IO.Path]::GetFileName($base))$sufixoInv$ext" } }
  Write-Host "  $($r.rotulo): resultado INVÁLIDO ($($propria.motivo)) preservado como $([IO.Path]::GetFileName($base))$sufixoInv.*"
}
if ($Simular) { $pendentes = @($RODADAS) }
else {
  $pendentes = @()
  foreach ($r in $RODADAS) {
    $v = & $validar $r
    if ($v.valida) { Write-Host "  $($r.rotulo): avaliação real VÁLIDA já gravada neste SHA (execução $($v.execucao), $($v.arquivo); $($v.motivo)): pulada." }
    else { Write-Host "  $($r.rotulo): pendente ($($v.motivo))."; $pendentes += $r }
  }
}
if (-not $pendentes.Count) { Write-Host 'Todas as rodadas já foram medidas: nenhuma chave pedida.' }
else {
  if (-not $Simular) {
    $livro = Join-Path $RODADAS[0].raiz 'scripts\walle-avaliacao\livro-uso-ia.mjs'
    Write-Host "`nConsumo de hoje (antes de pedir a chave):"
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $RODADAS[0].raiz 'scripts\walle-avaliacao\observar-demos.ps1')
    & $NODE $livro estado | ForEach-Object { Write-Host "  $_" }
    # Saldo agregado: só as rodadas pendentes que cabem inteiras, na ordem de prioridade.
    $cabem = 0
    for ($k = $pendentes.Count; $k -ge 1; $k--) { $ok = & { $ErrorActionPreference = 'Continue'; & $NODE $livro conferir --tokens ($TOKENS_RODADA * $k) *> $null; $LASTEXITCODE -eq 0 }; if ($ok) { $cabem = $k; break } }
    if (-not $cabem) { throw "Sem saldo no livro único para uma rodada ($TOKENS_RODADA tokens): a chave não é pedida e nenhuma chamada é feita. Rode no dia seguinte." }
    if ($cabem -lt $pendentes.Count) { Write-Host "  Saldo para $cabem de $($pendentes.Count) rodadas: só a(s) prioritária(s) agora; o resto fica para outro dia." }
    $pendentes = @($pendentes | Select-Object -First $cabem)
  }
  Write-Host "  Rodadas desta execução: $(($pendentes | ForEach-Object { $_.rotulo }) -join '; ')"
  $seguro = $null
  if (-not $Simular) {
    $seguro = Read-Host -AsSecureString 'Chave da API OpenAI (mascarada; Enter vazio cancela)'
    if (-not $seguro -or $seguro.Length -lt 20) { if ($seguro) { $seguro.Dispose() }; throw 'Chave não informada: avaliação cancelada. Nenhuma chamada foi feita.' }
    # Verificação da chave SEM CUSTO (lista de modelos: nenhum token, nada no livro) antes de qualquer reserva. Só o status
    # HTTP e o tipo/código de erro do provedor são mostrados (identificadores [a-z0-9_]); a chave e a mensagem do provedor
    # nunca são impressas nem gravadas.
    Add-Type -AssemblyName System.Net.Http
    $cliente = New-Object System.Net.Http.HttpClient
    $cliente.Timeout = [TimeSpan]::FromSeconds(15)
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro)
    try {
      $pedido = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Get, 'https://api.openai.com/v1/models')
      try { $pedido.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr).Trim()) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
      $resp = $cliente.SendAsync($pedido).GetAwaiter().GetResult()
      $status = [int]$resp.StatusCode
      $tipo = $null; $codigo = $null
      if (-not $resp.IsSuccessStatusCode) {
        $corpo = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        if ($corpo -match '"type"\s*:\s*"([a-z0-9_]{1,60})"') { $tipo = $Matches[1] }
        if ($corpo -match '"code"\s*:\s*"([a-z0-9_]{1,60})"') { $codigo = $Matches[1] }
      }
      $pedido.Dispose(); $resp.Dispose()
    } catch { $status = 0; $tipo = 'rede'; $codigo = $_.Exception.GetType().Name } finally { $cliente.Dispose() }
    Write-Host "  Verificação da chave (sem custo): HTTP $status$(if ($tipo) { ", tipo $tipo" })$(if ($codigo) { ", código $codigo" })"
    if ($status -ne 200) { $seguro.Dispose(); $seguro = $null; throw "PARAR: o provedor recusou a chave antes de qualquer reserva (HTTP $status). Nada foi medido nem gasto. 401 = chave inválida ou digitada errada; 403 = sem permissão/organização; 429 = limite ou cota; 0 = rede." }
  }
  try {
    foreach ($r in $pendentes) {
      Write-Host "`n=== $($r.rotulo) ==="
      if (-not $Simular) { $v0 = & $validar $r; if (-not $v0.valida) { & $preservar $r $v0 } }
      $psi = New-Object System.Diagnostics.ProcessStartInfo
      $psi.FileName = $NODE
      $psi.Arguments = "--experimental-strip-types --no-warnings --import ./scripts/walle-avaliacao/registrar.mjs scripts/walle-avaliacao/avaliar.mjs ia --corpus $($r.arquivo) --versao $($r.versao) --sha-exigido $($r.sha)" + $(if ($Simular) { ' --simular' } else { '' })
      $psi.WorkingDirectory = $r.raiz
      $psi.UseShellExecute = $false
      $psi.RedirectStandardOutput = $true
      $psi.EnvironmentVariables.Clear()
      foreach ($n in 'SystemRoot', 'SystemDrive', 'windir', 'TEMP', 'TMP', 'USERPROFILE') { $v = [Environment]::GetEnvironmentVariable($n); if ($v) { $psi.EnvironmentVariables[$n] = $v } }
      # Só o diretório do git no PATH do filho: o avaliador lê o SHA do código (sem git, recusa a rodada).
      $psi.EnvironmentVariables['PATH'] = Split-Path -Parent (Get-Command git -ErrorAction Stop).Source
      $p = $null
      if ($seguro) {
        $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro)
        try {
          try { $psi.EnvironmentVariables['OPENAI_API_KEY'] = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
          $p = [System.Diagnostics.Process]::Start($psi)
        } finally { $psi.EnvironmentVariables.Remove('OPENAI_API_KEY') }
      } else { $p = [System.Diagnostics.Process]::Start($psi) }
      $saida = $p.StandardOutput.ReadToEnd()
      $p.WaitForExit()
      if ($p.ExitCode -eq 3) { Write-Host '  Não coube no teto de hoje: rodada não executada (rode amanhã).'; continue }
      if ($p.ExitCode -ne 0) { throw "Rodada '$($r.rotulo)' terminou com código $($p.ExitCode)." }
      ($saida -split "`n") | Where-Object { $_ -match '^\| .+\| \*\*[1-9]' -or $_ -match '^\*\*\d+/\d+\*\* mensagens comerciais' -or $_ -match '^Modelo:' -or $_ -match '^Código:' } | ForEach-Object { Write-Host "  $_" }
      if (-not $Simular) {
        # Validade logo depois da rodada: inválida (ex.: recusas do provedor, nenhuma chamada ok) é preservada com outro
        # nome, não conta como medida e interrompe as rodadas seguintes.
        $v1 = & $validar $r
        if ($v1.valida) { Write-Host "  Avaliação VÁLIDA: $($v1.motivo)." }
        else { & $preservar $r $v1; Write-Host '  Rodadas seguintes interrompidas: corrigir a causa antes de medir de novo.'; break }
      }
    }
  } finally { if ($seguro) { $seguro.Dispose(); $seguro = $null } }
  if (-not $Simular) { & $NODE (Join-Path $RODADAS[0].raiz 'scripts\walle-avaliacao\livro-uso-ia.mjs') estado | ForEach-Object { Write-Host "  $_" } }
}
# ---------------------------------------------------------------- comparação regras x IA (sem custo)
# Nome novo a cada execução: comparações anteriores ficam preservadas.
$destino = Join-Path $RODADAS[0].res "comparacao-prioritaria-r31-h32_r29-h30$(if ($Simular) { '-simulado' } else { '' })-$(Get-Date -Format 'yyyyMMdd-HHmmss').md"
$args2 = @($COMPARAR, '--pastas', (($RODADAS | ForEach-Object { $_.res }) -join ';'), '--rodadas', (($RODADAS | ForEach-Object { "$($_.versao):$($_.n)" }) -join ','), '--falsos-positivos', $FALSOS, '--saida', $destino) + $(if ($Simular) { @('--simulado') } else { @() })
& $NODE @args2 | ForEach-Object { Write-Host "  $_" }
Write-Host "`nResultados: $(($RODADAS | ForEach-Object { $_.res }) -join ' e ')"
