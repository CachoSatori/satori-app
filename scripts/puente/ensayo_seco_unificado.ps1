# Ensayo EN SECO de los bloques del PASE puente unificado (docs/pases/PASE-puente-unificado.md). PowerShell 5.1 y 7.
#
#   pwsh -NoProfile -File scripts/puente/ensayo_seco_unificado.ps1                                  (7.x)
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\puente\ensayo_seco_unificado.ps1    (Windows PowerShell 5.1)
#
# Adaptado de ensayo_seco_d9.ps1. Lee los bloques ```powershell del PASE TAL CUAL y:
#   1. los parsea y busca lo que no existe en PowerShell 5.1;
#   2. los corre con DOBLES de git, node, npm.cmd, npx.cmd, las tareas programadas y Get-CimInstance, en una carpeta
#      temporal: NADA sale a la red, no se toca ninguna tarea real ni ningún .env real (los del kit son ficticios);
#   3. prueba que FRENAN cuando deben (SHA de hoy, hora, tarea detenida, .env incompleto, no_salon / fe_sin_clave en
#      seco y en B1, backfill corriendo, agente que no arranca, mes con error, corte de las 15:45 y retomar);
#   4. revisa que ningún valor del .env ficticio aparezca en ninguna salida.
# Al final: «RESULTADO: N PASS, M FAIL». Tiene que dar 0 FAIL.
# (Este archivo va en UTF-8 CON BOM: PowerShell 5.1 lee un .ps1 sin BOM como ANSI.)
param([string]$Paquete = '')

$ErrorActionPreference = 'Stop'
$AQUI = $PSScriptRoot
$REPO = (Resolve-Path -LiteralPath (Join-Path (Join-Path $AQUI '..') '..')).Path
if (-not $Paquete) { $Paquete = Join-Path (Join-Path (Join-Path $REPO 'docs') 'pases') 'PASE-puente-unificado.md' }
$MEDIR_REAL = Join-Path (Join-Path (Join-Path $REPO 'scripts') 'puente') 'armar_mapa_secretos.mjs'
$SHA_KIT = 'abcdef0123456789abcdef0123456789abcdef01'
$SHA_287 = '07782e497db28d0f0209e4d9fb0c5b8c82a7d575'; $SHA_SAL = '89c5aa42ba7692d3bca421cdc352333946b9e017'

$script:pasan = 0; $script:fallan = 0
function Resultado([string]$nombre, [bool]$ok, [string]$det = '') {
  if ($ok) { $script:pasan++; Write-Host "PASS  $nombre" -ForegroundColor Green }
  else { $script:fallan++; Write-Host "FAIL  $nombre  $det" -ForegroundColor Red }
}
Write-Host "Ensayo en seco · PASE puente unificado · PowerShell $($PSVersionTable.PSVersion) $($PSVersionTable.PSEdition)"

# ── 1. Bloques, en orden, con su título (## A0 … ## B0) ───────────────────────────────────────────────────────────
$texto = [IO.File]::ReadAllText($Paquete)
$B = [ordered]@{}
foreach ($m in [regex]::Matches($texto, '```powershell\r?\n(.*?)```', [Text.RegularExpressions.RegexOptions]::Singleline)) {
  $antes = $texto.Substring(0, $m.Index)
  $tit = [regex]::Matches($antes, '(?m)^## ([AB]\d)\b')
  $clave = if ($B.Count -eq 0) { 'P' } elseif ($tit.Count) { $tit[$tit.Count - 1].Groups[1].Value } else { "?$($B.Count)" }
  if ($B.Contains($clave)) { $clave = "$clave+" }
  $B[$clave] = $m.Groups[1].Value
}
Resultado 'bloques encontrados: P A0 A1 A2 A3 A4 A5 A6 A7 B1 B0' ((@($B.Keys) -join ' ') -ceq 'P A0 A1 A2 A3 A4 A5 A6 A7 B1 B0') (@($B.Keys) -join ' ')

$prohibidos = @('QuestionQuestion', 'QuestionQuestionEquals', 'QuestionDot', 'QuestionLBracket', 'AndAnd', 'OrOr', 'QuestionMark')
foreach ($k in @($B.Keys)) {
  $tok = $null; $err = $null
  $ast = [Management.Automation.Language.Parser]::ParseInput($B[$k], [ref]$tok, [ref]$err)
  Resultado "$k parsea sin errores" ($err.Count -eq 0) (@($err | ForEach-Object { $_.Message }) -join ' | ')
  $malos = @($tok | Where-Object { $prohibidos -contains $_.Kind.ToString() } | ForEach-Object { $_.Text })
  $malos += @([regex]::Matches($B[$k], '-AsHashtable|utf8NoBOM|-AdditionalChildPath|\$PSStyle|Get-Error|ForEach-Object\s+-Parallel') | ForEach-Object { $_.Value })
  $jp = @($ast.FindAll({ param($a) $a -is [Management.Automation.Language.CommandAst] -and $a.GetCommandName() -eq 'Join-Path' }, $true) | Where-Object { $_.CommandElements.Count -gt 3 })
  if ($jp.Count) { $malos += 'Join-Path con más de 2 partes' }
  Resultado "$k solo usa lo que tiene PowerShell 5.1" ($malos.Count -eq 0) ($malos -join ', ')
  if ($k -ne 'P') { Resultado "$k va envuelto en & { … }" ($B[$k] -match '^\s*&\s*\{' -and $B[$k].TrimEnd() -match '\}$') }
  $dosGt = @($B[$k] -split '\r?\n' | Where-Object { $_ -match '2>&1' -and $_ -notmatch 'npx\.cmd vitest' })
  Resultado "$k sin 2>&1 (salvo vitest) ni portapapeles ni transcript" (-not ($B[$k] -match 'Set-Clipboard|Get-Clipboard|clip\.exe|Start-Transcript|Get-Content[^\r\n]*\.env') -and -not $dosGt.Count)
  if ($k -in 'A3', 'A4', 'B1', 'B0') { Resultado "$k apaga el color (NO_COLOR/FORCE_COLOR) y los restaura" ($B[$k] -match "NO_COLOR = '1'" -and $B[$k] -match "FORCE_COLOR = '0'" -and $B[$k] -match 'finally \{[^\r\n]*NO_COLOR = \$nc') }
}
Resultado 'el preámbulo pide pegar el SHA' ($B['P'] -match "PEGAR-ACA-EL-SHA-FIRMADO")
$B['P'] = $B['P'].Replace('PEGAR-ACA-EL-SHA-FIRMADO', $SHA_KIT)

# ── 2. Dobles (las funciones le ganan a los .exe y a los cmdlets) ──────────────────────────────────────────────────
$SECRETO = 'SECRETO-FICTICIO-DEL-KIT-0123456789abcdef0123456789abcdef'; $CLAVEPOS = 'CLAVE-POS-FICTICIA-9876'
function Nuevo-Kit {
  $raiz = Join-Path ([IO.Path]::GetTempPath()) ('satori-uni-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
  $vieja = Join-Path $raiz 'agente-fe'; New-Item -ItemType Directory -Force (Join-Path $vieja 'pos-bridge') | Out-Null
  [IO.File]::WriteAllText((Join-Path (Join-Path $vieja 'pos-bridge') 'register.mjs'), '// ficticio')
  $envTxt = "# ficticio`r`nPOS_DB_HOST=equipo-ficticio\SQL`r`nPOS_DB_USER=usuario-ficticio`r`nPOS_DB_PASSWORD=$CLAVEPOS`r`nLOCAL=santa-teresa`r`nENV=prod`r`nINGEST_URL=https://yiczgdti-ficticio.supabase.co/functions/v1/ingest-ndf`r`nINGEST_SECRET=$SECRETO`r`nPOS_AGENTE_PROD_FIRMADO=2026-11-18`r`n"
  [IO.File]::WriteAllText((Join-Path (Join-Path $vieja 'pos-bridge') '.env'), $envTxt)
  $cmd = Join-Path $raiz 'pos-agente-prod-fe.cmd'
  [IO.File]::WriteAllText($cmd, "@echo off`r`ncd /d $vieja`r`n`"C:\Program Files\nodejs\node.exe`" --import ./pos-bridge/register.mjs pos-bridge/agente.ts`r`n")
  $script:NUEVA = Join-Path $raiz 'agente-uni'; $script:CMD_NUEVO = Join-Path $raiz 'pos-agente-prod-uni.cmd'; $script:VUELTA = Join-Path $raiz 'uni-vuelta'
  $global:KIT = @{ raiz = $raiz; vieja = $vieja; cmd = $cmd; Execute = $cmd; Arguments = $null; WorkingDirectory = $null; State = 'Running'
    ahora = [datetime]'2026-12-11 10:00:00'; sha_viejo = $SHA_287; arbol = $ARBOL; arbol_ndf = $ARBOL_NDF
    dry_nosalon = 0; dry_fe = 0; dry_sin_marca = $false; backfill_corriendo = $false; no_arranca = $false
    min_por_mes = 2; falla_mes = ''; fe_mes = ''; meses = @(); git = @() }
}
function Hoy-CR-Doble { $global:KIT.ahora }
function Blob-Git([string]$f) {
  $b = [IO.File]::ReadAllBytes($f); $t = [Text.Encoding]::GetEncoding('ISO-8859-1').GetString($b).Replace("`r`n", "`n")
  $c = [Text.Encoding]::GetEncoding('ISO-8859-1').GetBytes($t); $h = [Text.Encoding]::ASCII.GetBytes("blob $($c.Length)`0")
  $sha = [Security.Cryptography.SHA1]::Create(); (($sha.ComputeHash([byte[]]($h + $c)) | ForEach-Object { $_.ToString('x2') }) -join '')
}
function git {
  $a = @($args | ForEach-Object { [string]$_ }); $global:LASTEXITCODE = 0; $global:KIT.git += ($a -join ' ')
  if ($a[0] -eq '--version') { 'git version 2.47.0 (doble)'; return }
  if ($a[0] -eq 'clone') {
    $c = $a[-1]; New-Item -ItemType Directory -Force (Join-Path (Join-Path $c 'scripts') 'puente') | Out-Null
    New-Item -ItemType Directory -Force (Join-Path $c 'pos-bridge') | Out-Null
    Copy-Item -LiteralPath $MEDIR_REAL -Destination (Join-Path (Join-Path (Join-Path $c 'scripts') 'puente') 'armar_mapa_secretos.mjs')
    [IO.File]::WriteAllText((Join-Path (Join-Path $c 'pos-bridge') 'register.mjs'), '// ficticio'); return
  }
  $dir = ''; if ($a[0] -eq '-C') { $dir = $a[1]; $a = @($a[2..($a.Count - 1)]) }
  switch ($a[0]) {
    'hash-object' { Blob-Git ($a[-1]) }
    'rev-parse' {
      if ($a[1] -like 'HEAD:scripts/*') { Blob-Git $MEDIR_REAL }
      elseif ($a[1] -eq 'HEAD:pos-bridge') { $global:KIT.arbol }
      elseif ($a[1] -eq 'HEAD:src/shared/ndf') { $global:KIT.arbol_ndf }
      elseif ($dir -like '*agente-uni*') { $SHA_KIT }
      else { $global:KIT.sha_viejo }
    }
    'diff' { $l = $ESPERADOS[$a[2]]; if ($l) { $l -split ',' } else { 'otro/archivo.ts' } }
    default { }
  }
}
function npm.cmd { $global:LASTEXITCODE = 0; if ($args -contains '--version') { '10.9.0' } }
function npx.cmd { $global:LASTEXITCODE = 0; $e = [char]27; " Test Files  16 passed (16)"; "$e[2m      Tests$e[22m  $e[1m$e[32m521 passed$e[39m$e[22m (521)" }
function node {
  $a = @($args | ForEach-Object { [string]$_ }); $global:LASTEXITCODE = 0
  if ($a -contains '--version') { 'v22.18.0'; return }
  if ($a -contains '-e') { 'si'; return }
  if ($a -contains '--solo-medir') { '{"archivo_que_manda":"pos-bridge\\.env","largo_santa_teresa":64,"cumple_32":true}'; return }
  if (($a -join ' ') -match 'backfill\.ts') {
    $desde = $a[[array]::IndexOf($a, '--desde') + 1]; $hasta = $a[[array]::IndexOf($a, '--hasta') + 1]
    '[t] backfill pos-ndf · local=santa-teresa · entorno=prod · ingest=yiczgdti-ficticio.supabase.co · poll 75s/300s · ventana 36h'
    $d = [datetime]::ParseExact($desde, 'yyyy-MM-dd', $null)
    if ($a -contains '--dry-run') {
      if (-not $global:KIT.dry_sin_marca) { '[t] DRY-RUN: se lee y se cuenta, NO se envía nada.' }
      $tk = 0
      for ($i = 0; $i -lt 7; $i++) { $tk += 30; "[t]    $($d.AddDays($i).ToString('yyyy-MM-dd'))  tickets=30 líneas=150 con_descuento=2 salonero_por_lineas=3 salonero_por_lineas_no_salon=$($global:KIT.dry_nosalon) salonero_null=4 fe_sin_clave=$($global:KIT.dry_fe) lineas_con_hora=120/150  (dry-run: NO se envía)" }
      "[t] TOTAL · días=7 (vacíos 0) · tickets=$tk guardados=0 · líneas=1050 · errores=0 · $desde…$hasta"
      $global:KIT.ahora = $global:KIT.ahora.AddMinutes(1); return
    }
    $mes = $desde.Substring(0, 7); $global:KIT.meses += $mes
    $global:KIT.ahora = $global:KIT.ahora.AddMinutes($global:KIT.min_por_mes)
    $fe = if ($global:KIT.fe_mes -eq $mes) { 2 } else { 0 }
    for ($i = 0; $i -lt 2; $i++) { "[t]    $($d.AddDays($i).ToString('yyyy-MM-dd'))  tickets=40 guardados=40 líneas=200 salonero_por_lineas=1 salonero_por_lineas_no_salon=0 fe_sin_clave=$fe lineas_con_hora=150/200" }
    "[t]  $mes · días=30 (vacíos 0) · tickets=80 guardados=80 · líneas=400 · errores=0 · $desde…$hasta"
    "[t] TOTAL · días=30 (vacíos 0) · tickets=80 guardados=80 · líneas=400 · errores=0 · $desde…$hasta"
    if ($global:KIT.falla_mes -eq $mes) { $global:LASTEXITCODE = 1 }
    return
  }
  throw "doble de node: llamada no prevista: $($a -join ' ')"
}
function Get-ScheduledTask([string]$TaskName) {
  [pscustomobject]@{ TaskName = $TaskName; State = $global:KIT.State; Principal = [pscustomobject]@{ UserId = 'SYSTEM' }
    Actions = @([pscustomobject]@{ Execute = $global:KIT.Execute; Arguments = $global:KIT.Arguments; WorkingDirectory = $global:KIT.WorkingDirectory }) }
}
function Get-ScheduledTaskInfo([string]$TaskName) { [pscustomobject]@{ LastRunTime = $global:KIT.ahora; LastTaskResult = 267009 } }
function Export-ScheduledTask([string]$TaskName) { '<?xml version="1.0" encoding="UTF-16"?><Task><!-- ficticia --></Task>' }
function Stop-ScheduledTask([string]$TaskName) { $global:KIT.State = 'Ready' }
function Start-ScheduledTask([string]$TaskName) { if (-not $global:KIT.no_arranca) { $global:KIT.State = 'Running' } }
function New-ScheduledTaskAction([string]$Execute, [string]$Argument, [string]$WorkingDirectory) { [pscustomobject]@{ Execute = $Execute; Arguments = $Argument; WorkingDirectory = $WorkingDirectory } }
function Set-ScheduledTask([string]$TaskName, $Action) { $global:KIT.Execute = $Action.Execute; $global:KIT.Arguments = $Action.Arguments; $global:KIT.WorkingDirectory = $Action.WorkingDirectory }
function Get-CimInstance([string]$ClassName, [string]$Filter) {
  $p = @()
  if ($global:KIT.State -eq 'Running') {
    $p += [pscustomobject]@{ Name = 'cmd.exe'; ProcessId = 100; ParentProcessId = 4; CommandLine = "C:\Windows\system32\cmd.exe /c `"$($global:KIT.Execute)`"" }
    $p += [pscustomobject]@{ Name = 'node.exe'; ProcessId = 101; ParentProcessId = 100; CommandLine = 'node --import ./pos-bridge/register.mjs pos-bridge/agente.ts' }
  }
  if ($global:KIT.backfill_corriendo) { $p += [pscustomobject]@{ Name = 'node.exe'; ProcessId = 300; ParentProcessId = 9; CommandLine = 'node --import ./pos-bridge/register.mjs pos-bridge/backfill.ts --desde x' } }
  if ($Filter -match "name='([^']+)'") { $n = $Matches[1]; $p = @($p | Where-Object { $_.Name -eq $n }) }
  $p
}
function Start-Sleep { }

# ── 3. El preámbulo del PASE, tal cual (con un SHA ficticio); la hora y el admin son del kit ──────────────────────
. ([scriptblock]::Create($B['P']))
function Hoy-CR { Hoy-CR-Doble }
function Es-Admin { $true }
$script:SALIDAS = New-Object System.Text.StringBuilder
function Correr([string]$k) {
  $sb = [scriptblock]::Create($B[$k])
  try { $o = (& $sb *>&1 | Out-String); [void]$script:SALIDAS.Append($o); @{ ok = $true; out = $o; err = '' } }
  catch { [void]$script:SALIDAS.Append($_.Exception.Message); @{ ok = $false; out = ''; err = $_.Exception.Message } }
}
function Espera-Ok([string]$k, [string]$marca) { $r = Correr $k; Resultado "$k pasa ($marca)" ($r.ok -and $r.out -match [regex]::Escape($marca)) "$($r.err)$(if ($r.ok) { ' · salida: ' + $r.out.Trim().Split("`n")[-1] })"; $r }
function Espera-Frena([string]$k, [string]$que, [string]$patron) { $r = Correr $k; Resultado "$k FRENA: $que" ((-not $r.ok) -and $r.err -match $patron) "$(if ($r.ok) { 'no frenó' } else { $r.err })"; $r }
function Hasta([string[]]$ks) { foreach ($k in $ks) { [void](Correr $k) } }

# ── 4. Camino feliz desde 07782e4: A0 … A6, B1 completo, B1 otra vez, B0 ─────────────────────────────────────────────
Nuevo-Kit
$r = Espera-Ok 'A0' 'agente de hoy 07782e4'
Resultado 'A0 sin AVISO con 07782e4' ($r.out -notmatch 'AVISO')
$r = Espera-Ok 'A1' 'solo cambian los 11 archivos'
Resultado 'A1 hace el checkout en el SHA exacto' (@($global:KIT.git | Where-Object { $_ -match "checkout --detach $SHA_KIT" }).Count -eq 1)
Resultado 'A1 compara contra el SHA de hoy (07782e4)' (@($global:KIT.git | Where-Object { $_ -match "diff --name-only $SHA_287 $SHA_KIT" }).Count -eq 1)
[void](Espera-Ok 'A2' 'A2 ok')
[void](Espera-Ok 'A2' 'ya estaban: 1')
Resultado 'A2 copió el .env idéntico' ((Get-FileHash (Join-Path (Join-Path $NUEVA 'pos-bridge') '.env')).Hash -eq (Get-FileHash (Join-Path (Join-Path $global:KIT.vieja 'pos-bridge') '.env')).Hash)
[void](Espera-Ok 'A3' '521 pruebas en verde')
$r = Espera-Ok 'A4' 'nada enviado'
Resultado 'A4 informa con_hora y el estimado de B1' ($r.out -match 'con_hora 840/1050' -and $r.out -match 'B1 estimado') $r.out
[void](Espera-Ok 'A5' 'A5 ok')
Resultado 'A5: la tarea corre el .cmd nuevo' ($global:KIT.Execute -eq $CMD_NUEVO)
$v = [IO.File]::ReadAllText($global:KIT.cmd); $n = [IO.File]::ReadAllText($CMD_NUEVO)
Resultado 'A5: el .cmd nuevo = el viejo con solo la carpeta cambiada' ($n.Replace($NUEVA, $global:KIT.vieja) -ceq $v -and $n -ne $v)
Resultado 'A5: guardó la config vieja (json y xml)' ((Test-Path (Join-Path $VUELTA 'tarea-antes.json')) -and (Test-Path (Join-Path $VUELTA 'tarea-antes.xml')))
[void](Espera-Ok 'A6' 'A6 ok')
Espera-Frena 'A5' 'repetido (la tarea ya corre la carpeta nueva)' 'ya corre la carpeta nueva' | Out-Null
$r = Espera-Ok 'B1' 'hechos 8 de 8 · COMPLETO'
Resultado 'B1 hizo los 8 meses de §3 en orden' (($global:KIT.meses -join ',') -ceq '2025-03,2025-02,2025-01,2024-12,2024-04,2024-03,2024-02,2024-01') ($global:KIT.meses -join ',')
$global:KIT.meses = @()
[void](Espera-Ok 'B1' 'hechos 8 de 8 · COMPLETO')
Resultado 'B1 repetido no reenvía nada' ($global:KIT.meses.Count -eq 0)
$r = Espera-Ok 'B0' 'nada enviado'
Resultado 'B0 recorre 2026-03 → 2026-12 en seco' ($r.out -match '── 2026-12' -and $r.out -match '── 2026-03' -and $r.out -notmatch '── 2026-02') $r.out

# ── 5. Desde 89c5aa4: sigue con AVISO y A1 usa la lista de 12 ───────────────────────────────────────────────────────
Nuevo-Kit; $global:KIT.sha_viejo = $SHA_SAL
$r = Espera-Ok 'A0' 'agente de hoy 89c5aa4'
Resultado 'A0 avisa con 89c5aa4' ($r.out -match 'AVISO: la PC está en 89c5aa4')
[void](Espera-Ok 'A1' 'solo cambian los 12 archivos')

# ── 6. Vuelta atrás (A7) después de A5 ──────────────────────────────────────────────────────────────────────────────
Nuevo-Kit; Hasta @('A0', 'A1', 'A2', 'A3', 'A4', 'A5')
Resultado 'A7: arranca con la tarea en el .cmd nuevo' ($global:KIT.Execute -eq $CMD_NUEVO)
[void](Espera-Ok 'A7' 'A7 ok')
Resultado 'A7: la tarea vuelve al .cmd viejo' ($global:KIT.Execute -eq $global:KIT.cmd)
Resultado 'A7: la carpeta de vuelta queda renombrada (no se borra)' (-not (Test-Path $VUELTA) -and @(Get-ChildItem $global:KIT.raiz -Directory | Where-Object Name -like 'uni-vuelta-usada-*').Count -eq 1)

# ── 7. Frenan cuando deben ───────────────────────────────────────────────────────────────────────────────────────────
foreach ($c in @(@{ s = '578f38c039ec232d3818c1182d69d7f78f55b371'; p = 'PARAR: la tarea corre 578f38c' },
                 @{ s = '5da233a516d1a6c4c2c95eb165be448be5416697'; p = 'PARAR: la tarea corre 5da233a' },
                 @{ s = '4d3513a6df8e838dd5c0442b05a580e06ce9db9d'; p = 'PARAR: la tarea corre 4d3513a' })) {
  Nuevo-Kit; $global:KIT.sha_viejo = $c.s
  Espera-Frena 'A0' "agente de hoy en $($c.s.Substring(0, 7))" $c.p | Out-Null
}
Nuevo-Kit; $global:KIT.ahora = [datetime]'2026-12-11 14:20:00'
Espera-Frena 'A0' 'después de las 14:15' 'no arranca después de las 14:15' | Out-Null
Nuevo-Kit; $global:KIT.ahora = [datetime]'2026-12-11 15:50:00'
Espera-Frena 'A0' 'después de las 15:45' 'termina a las 15:45' | Out-Null
Nuevo-Kit; $global:KIT.State = 'Ready'
Espera-Frena 'A0' 'tarea detenida' 'no está corriendo' | Out-Null
Nuevo-Kit; $global:KIT.Execute = 'C:\Program Files\nodejs\node.exe'
Espera-Frena 'A0' 'la tarea no corre un .cmd' 'no un \.cmd' | Out-Null
Nuevo-Kit; $global:KIT.arbol = 'ffffffffffffffffffffffffffffffffffffffff'
[void](Correr 'A0'); Espera-Frena 'A1' 'árbol de pos-bridge distinto' 'pos-bridge no es el revisado' | Out-Null
Nuevo-Kit; $global:KIT.arbol_ndf = 'ffffffffffffffffffffffffffffffffffffffff'
[void](Correr 'A0'); Espera-Frena 'A1' 'árbol de src/shared/ndf distinto' 'ndf no es el revisado' | Out-Null
Nuevo-Kit; [void](Correr 'A0'); [void](Correr 'A1')
$f = Join-Path (Join-Path $global:KIT.vieja 'pos-bridge') '.env'
[IO.File]::WriteAllText($f, ([IO.File]::ReadAllText($f) -replace "(?m)^INGEST_SECRET=.*$", 'INGEST_SECRET='))
Espera-Frena 'A2' '.env sin INGEST_SECRET (dice solo el nombre)' 'faltan o están vacías \(solo nombres\): INGEST_SECRET' | Out-Null
Nuevo-Kit; Hasta @('A0', 'A1', 'A2')
$fn = Join-Path (Join-Path $NUEVA 'pos-bridge') '.env'; [IO.File]::AppendAllText($fn, "`r`nOTRA=1")
Espera-Frena 'A2' 'copia existente que difiere del .env de hoy' 'DIFIERE' | Out-Null
Nuevo-Kit; Hasta @('A0', 'A1', 'A2', 'A3'); $global:KIT.dry_nosalon = 1
Espera-Frena 'A4' 'no_salon > 0' 'no_salon = 7' | Out-Null
Nuevo-Kit; Hasta @('A0', 'A1', 'A2', 'A3'); $global:KIT.dry_fe = 1
Espera-Frena 'A4' 'fe_sin_clave > 0' 'fe_sin_clave = 7' | Out-Null
Nuevo-Kit; Hasta @('A0', 'A1', 'A2', 'A3'); $global:KIT.dry_sin_marca = $true
Espera-Frena 'A4' 'sin DRY-RUN en la salida' 'no dice DRY-RUN' | Out-Null
Nuevo-Kit; Hasta @('A0', 'A1', 'A2', 'A3', 'A4'); $global:KIT.backfill_corriendo = $true
Espera-Frena 'A5' 'hay un backfill corriendo' 'backfill corriendo' | Out-Null
Resultado 'A5 frenado no tocó la tarea' ($global:KIT.Execute -eq $global:KIT.cmd -and $global:KIT.State -eq 'Running')
Nuevo-Kit; Hasta @('A0', 'A1', 'A2', 'A3', 'A4'); $global:KIT.no_arranca = $true
Espera-Frena 'A5' 'el agente nuevo no arranca' 'correr A7' | Out-Null
$global:KIT.no_arranca = $false; [void](Espera-Ok 'A7' 'A7 ok')
# B1: sin A5, mes con fe_sin_clave, mes con error (y retomar), corte de las 15:45 (y retomar otro día)
Nuevo-Kit; Hasta @('A0', 'A1', 'A2', 'A3', 'A4')
Espera-Frena 'B1' 'sin A5 (no hay carpeta de vuelta ni agente nuevo)' 'no es el nuevo|uni-vuelta' | Out-Null
Nuevo-Kit; Hasta @('A0', 'A1', 'A2', 'A3', 'A4', 'A5'); $global:KIT.fe_mes = '2025-01'
Espera-Frena 'B1' 'mes con fe_sin_clave > 0' 'PARADA en 2025-01: fe_sin_clave = 4' | Out-Null
Nuevo-Kit; Hasta @('A0', 'A1', 'A2', 'A3', 'A4', 'A5'); $global:KIT.falla_mes = '2024-12'
Espera-Frena 'B1' 'mes con error' 'PARADA en 2024-12 \(código 1\)' | Out-Null
$global:KIT.falla_mes = ''; $global:KIT.meses = @()
[void](Espera-Ok 'B1' 'retoma: hechos 3 de 8')
Resultado 'B1 retomó desde el mes que falló' ($global:KIT.meses[0] -eq '2024-12' -and $global:KIT.meses.Count -eq 5) ($global:KIT.meses -join ',')
Nuevo-Kit; Hasta @('A0', 'A1', 'A2', 'A3', 'A4', 'A5')
$global:KIT.ahora = [datetime]'2026-12-11 15:20:00'; $global:KIT.min_por_mes = 8
$r = Espera-Ok 'B1' 'CORTE 15:45'
Resultado 'B1 cortó antes de las 15:45' ($global:KIT.ahora -le [datetime]'2026-12-11 15:45:00' -and $global:KIT.meses.Count -ge 1) "hora $($global:KIT.ahora) · meses $($global:KIT.meses -join ',')"
$global:KIT.ahora = [datetime]'2026-12-12 09:00:00'; $global:KIT.min_por_mes = 2
[void](Espera-Ok 'B1' 'hechos 8 de 8 · COMPLETO')
Resultado 'B1 retomó otro día y completó sin repetir meses' (($global:KIT.meses | Select-Object -Unique).Count -eq 8 -and $global:KIT.meses.Count -eq 8) "$($global:KIT.meses -join ',')"

# ── 8. Ningún valor del .env en ninguna salida ──────────────────────────────────────────────────────────────────────
$todo = $script:SALIDAS.ToString()
Resultado 'ninguna salida muestra el secreto ni la clave del PoS' (-not ($todo.Contains($SECRETO) -or $todo.Contains($CLAVEPOS)))

Write-Host ''
Write-Host "RESULTADO: $script:pasan PASS, $script:fallan FAIL"
if ($script:fallan) { exit 1 }
