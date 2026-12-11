# Ensayo EN SECO de los bloques del PASE horas por plato, modo «solo horas» (docs/pases/PASE-horas-solo.md). PowerShell 5.1 y 7.
#
#   pwsh -NoProfile -File scripts/puente/ensayo_seco_horas.ps1                                  (7.x)
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\puente\ensayo_seco_horas.ps1    (Windows PowerShell 5.1)
#
# Mismo molde que ensayo_seco_unificado.ps1. Lee los bloques ```powershell del PASE TAL CUAL y:
#   1. los parsea y busca lo que no existe en PowerShell 5.1;
#   2. los corre con DOBLES de git, node, la tarea programada y Get-CimInstance, en una carpeta temporal: NADA sale a la
#      red, no se toca ninguna tarea real; `horas.ts` es un archivo ficticio;
#   3. prueba el camino feliz (H1 → H2 → H3, retoma, corte) y que FRENAN cuando deben.
# Al final: «RESULTADO: N PASS, M FAIL». Tiene que dar 0 FAIL.
# (Este archivo va en UTF-8 CON BOM: PowerShell 5.1 lee un .ps1 sin BOM como ANSI.)
param([string]$Paquete = '')

$ErrorActionPreference = 'Stop'
$AQUI = $PSScriptRoot
$REPO = (Resolve-Path -LiteralPath (Join-Path (Join-Path $AQUI '..') '..')).Path
if (-not $Paquete) { $Paquete = Join-Path (Join-Path (Join-Path $REPO 'docs') 'pases') 'PASE-horas-solo.md' }
$SHA_KIT = 'abcdef0123456789abcdef0123456789abcdef01'
$SHA_PC_KIT = '884a775658d0d54b45d5d1c50086f5799d736481'
$BLOB = '1111111111111111111111111111111111111111'

$script:pasan = 0; $script:fallan = 0
function Resultado([string]$nombre, [bool]$ok, [string]$det = '') {
  if ($ok) { $script:pasan++; Write-Host "PASS  $nombre" -ForegroundColor Green }
  else { $script:fallan++; Write-Host "FAIL  $nombre  $det" -ForegroundColor Red }
}
Write-Host "Ensayo en seco · PASE horas solo · PowerShell $($PSVersionTable.PSVersion) $($PSVersionTable.PSEdition)"

# ── 1. Bloques, en orden, con su título (## H1 … ## H3) ───────────────────────────────────────────────────────────
$texto = [IO.File]::ReadAllText($Paquete)
$B = [ordered]@{}
foreach ($m in [regex]::Matches($texto, '```powershell\r?\n(.*?)```', [Text.RegularExpressions.RegexOptions]::Singleline)) {
  $antes = $texto.Substring(0, $m.Index)
  $tit = [regex]::Matches($antes, '(?m)^## (H\d)\b')
  $clave = if ($B.Count -eq 0) { 'P' } elseif ($tit.Count) { $tit[$tit.Count - 1].Groups[1].Value } else { "?$($B.Count)" }
  if ($B.Contains($clave)) { $clave = "$clave+" }
  $B[$clave] = $m.Groups[1].Value
}
Resultado 'bloques encontrados: P H1 H2 H3' ((@($B.Keys) -join ' ') -ceq 'P H1 H2 H3') (@($B.Keys) -join ' ')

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
  Resultado "$k sin 2>&1, portapapeles, transcript ni lectura del .env" (-not ($B[$k] -match '2>&1|Set-Clipboard|Get-Clipboard|clip\.exe|Start-Transcript|\.env'))
}
Resultado 'el preámbulo pide pegar el SHA' ($B['P'] -match "PEGAR-ACA-EL-SHA-FIRMADO")
Resultado 'H2 y H3 piden pegar la hora de corte' ($B['H2'] -match "'PEGAR-HH:MM'" -and $B['H3'] -match "'PEGAR-HH:MM'")
Resultado 'H1 corre en seco (--dry-run) y H2/H3 no' ($B['H1'] -match 'Correr-Horas \$N \$mes\.Desde \$mes\.Hasta \$true' -and $B['H2'] -match '\$false \$LOG' -and $B['H3'] -match '\$false \$LOG')
$B['P'] = $B['P'].Replace('PEGAR-ACA-EL-SHA-FIRMADO', $SHA_KIT)

# ── 2. Dobles (las funciones le ganan a los .exe y a los cmdlets) ──────────────────────────────────────────────────
function Nuevo-Kit {
  $raiz = Join-Path ([IO.Path]::GetTempPath()) ('satori-horas-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
  $n = Join-Path $raiz 'agente-uni'; New-Item -ItemType Directory -Force (Join-Path $n 'pos-bridge') | Out-Null
  $global:KIT = @{ raiz = $raiz; n = $n; State = 'Running'; ahora = [datetime]'2026-12-12 09:00:00'; head = $SHA_PC_KIT
    cambios = ''; diff = 'pos-bridge/horas.test.ts,pos-bridge/horas.ts'; blob_local = $BLOB; otro = $false
    min_por_mes = 2; falla = @{}; sin_total = $false; modo_falso = $false; con_hora = 120; desfase = $false
    corte = '23:00'; meses = @(); hastas = @(); modos = @(); aceptar = @(); git = @() }
  $script:NUEVA = $n; $script:DIR_H = Join-Path $raiz 'h-horas'
}
function git {
  $a = @($args | ForEach-Object { [string]$_ }); $global:LASTEXITCODE = 0; $global:KIT.git += ($a -join ' ')
  $dir = ''; if ($a[0] -eq '-C') { $dir = $a[1]; $a = @($a[2..($a.Count - 1)]) }
  $dst = Join-Path (Join-Path $global:KIT.n 'pos-bridge') 'horas.ts'
  switch ($a[0]) {
    'rev-parse' { if ($a[1] -eq 'HEAD') { $global:KIT.head } else { $BLOB } }
    'status' {
      $s = @(); if ($global:KIT.cambios) { $s += $global:KIT.cambios }
      if ((Test-Path -LiteralPath $dst) -and ($a -notcontains '--untracked-files=no')) { $s += '?? pos-bridge/horas.ts' }
      $s
    }
    'fetch' { }
    'diff' { $global:KIT.diff -split ',' }
    'restore' { [IO.File]::WriteAllText($dst, '// horas.ts ficticio') }
    'hash-object' { $global:KIT.blob_local }
    default { throw "doble de git: llamada no prevista: $($a -join ' ')" }
  }
}
function node {
  $a = @($args | ForEach-Object { [string]$_ }); $global:LASTEXITCODE = 0
  if (($a -join ' ') -notmatch 'pos-bridge/horas\.ts') { throw "doble de node: llamada no prevista: $($a -join ' ')" }
  $desde = $a[[array]::IndexOf($a, '--desde') + 1]; $hasta = $a[[array]::IndexOf($a, '--hasta') + 1]
  $seco = $a -contains '--dry-run'; $mes = $desde.Substring(0, 7)
  $global:KIT.meses += $mes; $global:KIT.hastas += $hasta; $global:KIT.modos += $(if ($seco) { 'S' } else { 'R' }); $global:KIT.aceptar += ($a -contains '--aceptar-no-encontradas')
  $global:KIT.ahora = $global:KIT.ahora.AddMinutes($global:KIT.min_por_mes)
  $modo = if ($seco -xor $global:KIT.modo_falso) { 'SECO' } else { 'REAL' }
  $act = if ($seco) { 0 } elseif ($global:KIT.desfase) { 99 } else { 100 }
  '[t] horas pos-ndf (solo horas, mig 253) · local=santa-teresa · entorno=prod · destino ejemplo-ficticio.supabase.co/…/ingest-ndf-horas'
  "[t]    $hasta  claves=10 con_hora=8 fuera_de_rango=0 encontradas=9 a_completar=9 actualizadas=$(if ($seco) { 0 } else { 9 }) ya_completas=0 no_encontradas=0 (sin_ticket=0 sin_linea=0) otro_dia=0 conflictos=0 ilegibles=0 columnas=20"
  if (-not $global:KIT.sin_total) {
    "[t] TOTAL · días=30 · claves=150 con_hora=$($global:KIT.con_hora) fuera_de_rango=0 · encontradas=110 a_completar=100 actualizadas=$act ya_completas=10 no_encontradas=0 (sin_ticket=0 sin_linea=0) otro_dia=0 conflictos=0 ilegibles=0 columnas=300 · errores=0 paradas=0 · $desde…$hasta · $modo"
  }
  if ($global:KIT.falla.ContainsKey($mes)) { $global:LASTEXITCODE = $global:KIT.falla[$mes] }
}
function Get-ScheduledTask([string]$TaskName) { [pscustomobject]@{ TaskName = $TaskName; State = $global:KIT.State } }
function Get-CimInstance([string]$ClassName, [string]$Filter) {
  if ($global:KIT.otro) { [pscustomobject]@{ Name = 'node.exe'; ProcessId = 300; CommandLine = 'node --import ./pos-bridge/register.mjs pos-bridge/horas.ts --desde x' } }
}
function Start-Sleep { }

# ── 3. El preámbulo del PASE, tal cual (con un SHA ficticio); la hora es del kit ────────────────────────────────────
. ([scriptblock]::Create($B['P']))
function Hoy-CR { $global:KIT.ahora }
$script:SALIDAS = New-Object System.Text.StringBuilder
function Correr([string]$k) {
  $txt = $B[$k].Replace("'PEGAR-HH:MM'", "'$($global:KIT.corte)'")
  $sb = [scriptblock]::Create($txt)
  try { $o = (& $sb *>&1 | Out-String); [void]$script:SALIDAS.Append($o); @{ ok = $true; out = $o; err = '' } }
  catch { [void]$script:SALIDAS.Append($_.Exception.Message); @{ ok = $false; out = ''; err = $_.Exception.Message } }
}
function Espera-Ok([string]$k, [string]$marca) { $r = Correr $k; Resultado "$k pasa ($marca)" ($r.ok -and $r.out -match [regex]::Escape($marca)) "$($r.err)$(if ($r.ok) { ' · salida: ' + $r.out.Trim().Split("`n")[-1] })"; $r }
function Espera-Frena([string]$k, [string]$que, [string]$patron) { $r = Correr $k; Resultado "$k FRENA: $que" ((-not $r.ok) -and $r.err -match $patron) "$(if ($r.ok) { 'no frenó' } else { $r.err })"; $r }
function Limpio { -not (Test-Path -LiteralPath (Join-Path (Join-Path $global:KIT.n 'pos-bridge') 'horas.ts')) }

# ── 4. Camino feliz ───────────────────────────────────────────────────────────────────────────────────────────────────
Nuevo-Kit
$r = Espera-Ok 'H1' 'NADA escrito'
Resultado 'H1: el mes pasado (2026-11), en SECO' (($global:KIT.meses -join ',') -eq '2026-11' -and ($global:KIT.modos -join '') -eq 'S') "$($global:KIT.meses -join ',') $($global:KIT.modos -join '')"
Resultado 'H1: CORTE_HUMO = ayer y hasta = anteayer en el progreso' ($r.out -match 'CORTE_HUMO 2026-12-11' -and (Progreso).hasta -eq '2026-12-10') $r.out
Resultado 'H1 deja agente-uni limpio (borra horas.ts)' (Limpio)
Resultado 'H1 controla el diff y el blob antes de correr' (@($global:KIT.git | Where-Object { $_ -match "diff --name-only $SHA_PC_KIT $SHA_KIT" }).Count -eq 1 -and @($global:KIT.git | Where-Object { $_ -match 'hash-object' }).Count -eq 1)
Resultado 'H1 sin --aceptar-no-encontradas por defecto' (-not ($global:KIT.aceptar -contains $true))
$global:KIT.meses = @(); $global:KIT.modos = @()
[void](Espera-Ok 'H1' 'NADA escrito')
Resultado 'H1 repetido: mismo mes, sigue en seco y no cambia el rango' (($global:KIT.meses -join ',') -eq '2026-11' -and (Progreso).hasta -eq '2026-12-10')
Espera-Frena 'H3' 'sin el piloto (H2)' 'falta H2' | Out-Null
$global:KIT.meses = @(); $global:KIT.modos = @()
$r = Espera-Ok 'H2' 'PARAR: humo después del piloto'
Resultado 'H2: 2026-11 y 2026-02, en REAL' (($global:KIT.meses -join ',') -eq '2026-11,2026-02' -and ($global:KIT.modos -join '') -eq 'RR') "$($global:KIT.meses -join ',') $($global:KIT.modos -join '')"
Resultado 'H2 deja agente-uni limpio' (Limpio)
$global:KIT.meses = @(); $global:KIT.modos = @(); $global:KIT.hastas = @()
$r = Espera-Ok 'H3' 'COMPLETO'
$esperados = @(); $m = [datetime]'2026-12-01'; while ($m -ge [datetime]'2024-01-01') { $esperados += $m.ToString('yyyy-MM'); $m = $m.AddMonths(-1) }
$esperados = @($esperados | Where-Object { $_ -ne '2026-11' -and $_ -ne '2026-02' })
Resultado 'H3: todos los meses que faltaban, del más nuevo al más viejo, sin repetir el piloto' (($global:KIT.meses -join ',') -eq ($esperados -join ',')) "$($global:KIT.meses.Count) meses: $($global:KIT.meses[0])…$($global:KIT.meses[-1])"
Resultado 'H3: el mes en curso va recortado a anteayer' ($global:KIT.hastas[0] -eq '2026-12-10' -and $global:KIT.hastas[1] -eq '2026-10-31' -and $r.out -match '── 2026-12 ok') "$($global:KIT.hastas[0]) $($global:KIT.hastas[1])"
Resultado 'H3 en REAL' (-not (($global:KIT.modos -join '') -match 'S'))
Resultado 'H3 deja agente-uni limpio' (Limpio)
$global:KIT.meses = @()
[void](Espera-Ok 'H3' 'COMPLETO')
Resultado 'H3 repetido: no corre nada' ($global:KIT.meses.Count -eq 0)

# ── 5. Corte horario y retoma; parada a mitad y retoma ────────────────────────────────────────────────────────────────
Nuevo-Kit; [void](Correr 'H1'); [void](Correr 'H2')
$global:KIT.meses = @(); $global:KIT.ahora = [datetime]'2026-12-12 14:00:00'; $global:KIT.min_por_mes = 8; $global:KIT.corte = '14:40'
$r = Espera-Ok 'H3' 'CORTE 14:40'
Resultado 'H3 cortó antes de la hora y dejó registrado lo hecho' ($global:KIT.ahora -le [datetime]'2026-12-12 14:40:00' -and $global:KIT.meses.Count -ge 1 -and $r.out -match 'faltan') "hora $($global:KIT.ahora) · meses $($global:KIT.meses -join ',')"
Resultado 'H3 cortado deja agente-uni limpio' (Limpio)
$antes = @($global:KIT.meses)
$global:KIT.ahora = [datetime]'2026-12-13 09:00:00'; $global:KIT.min_por_mes = 2; $global:KIT.corte = '23:00'; $global:KIT.meses = @()
[void](Espera-Ok 'H3' 'COMPLETO')
$todos = @($antes + $global:KIT.meses)
Resultado 'H3 retomó otro día sin repetir meses (34 en total entre las dos ventanas)' ($todos.Count -eq 34 -and @($todos | Select-Object -Unique).Count -eq 34) "$($antes.Count) + $($global:KIT.meses.Count)"
Nuevo-Kit; [void](Correr 'H1'); [void](Correr 'H2'); $global:KIT.falla = @{ '2025-06' = 2 }; $global:KIT.meses = @()
Espera-Frena 'H3' 'mes con parada del script (código 2)' 'PARADA en 2025-06 \(código 2\)' | Out-Null
Resultado 'H3 parado deja agente-uni limpio' (Limpio)
$global:KIT.falla = @{}; $global:KIT.meses = @()
[void](Espera-Ok 'H3' 'COMPLETO')
Resultado 'H3 retomó desde el mes que paró' ($global:KIT.meses[0] -eq '2025-06') "$($global:KIT.meses[0])"

# ── 6. Frenan cuando deben ────────────────────────────────────────────────────────────────────────────────────────────
Nuevo-Kit; $global:KIT.head = '07782e497db28d0f0209e4d9fb0c5b8c82a7d575'
Espera-Frena 'H1' 'agente-uni en otro SHA' 'no en 884a775' | Out-Null
Nuevo-Kit; $global:KIT.cambios = ' M pos-bridge/agente.ts'
Espera-Frena 'H1' 'agente-uni con cambios' 'tiene cambios' | Out-Null
Nuevo-Kit; $global:KIT.diff = 'pos-bridge/horas.ts,pos-bridge/tiempos.ts'
Espera-Frena 'H1' 'el SHA firmado cambia otro archivo' 'cambió otra cosa' | Out-Null
Resultado 'H1 frenado por el diff no trajo horas.ts' (Limpio)
Nuevo-Kit; $global:KIT.blob_local = '2222222222222222222222222222222222222222'
Espera-Frena 'H1' 'horas.ts no es el blob firmado' 'no es el blob firmado' | Out-Null
Resultado 'H1 con blob distinto lo borra' (Limpio)
Nuevo-Kit; [IO.File]::WriteAllText((Join-Path (Join-Path $global:KIT.n 'pos-bridge') 'horas.ts'), 'viejo')
Espera-Frena 'H1' 'horas.ts ya estaba (bloque a medias)' 'ya existe' | Out-Null
Nuevo-Kit; $global:KIT.State = 'Ready'
Espera-Frena 'H1' 'la tarea del agente no corre' 'no está corriendo' | Out-Null
Nuevo-Kit; $global:KIT.otro = $true
Espera-Frena 'H1' 'otro horas.ts o backfill corriendo' 'ya hay un backfill o un horas' | Out-Null
Nuevo-Kit; $global:KIT.falla = @{ '2026-11' = 2 }
Espera-Frena 'H1' 'el seco para (conflictos, no encontradas…)' 'H1 PARADA en seco \(código 2\)' | Out-Null
Resultado 'H1 parado deja agente-uni limpio' (Limpio)
Nuevo-Kit; $global:KIT.modo_falso = $true
Espera-Frena 'H1' 'la salida dice REAL' 'tenía que ser SECO' | Out-Null
Nuevo-Kit; $global:KIT.sin_total = $true
Espera-Frena 'H1' 'la salida no trae TOTAL' 'no trae la línea TOTAL' | Out-Null
Nuevo-Kit; $global:KIT.con_hora = 0
Espera-Frena 'H1' 'el PoS no trae horas' 'ninguna hora' | Out-Null
Nuevo-Kit; Espera-Frena 'H2' 'sin H1' 'falta H1' | Out-Null
Nuevo-Kit; [void](Correr 'H1'); $global:KIT.corte = 'PEGAR-HH:MM'
Espera-Frena 'H2' 'sin la hora de corte' 'falta pegar la hora de corte' | Out-Null
Nuevo-Kit; [void](Correr 'H1'); $global:KIT.falla = @{ '2026-02' = 1 }
Espera-Frena 'H2' 'error del script en el segundo mes (código 1)' 'PARADA en 2026-02 \(código 1\)' | Out-Null
Resultado 'H2 parado no marca el piloto' (-not (Progreso).piloto)
Nuevo-Kit; [void](Correr 'H1'); $global:KIT.desfase = $true
Espera-Frena 'H2' 'actualizadas ≠ a completar' 'actualizadas 99' | Out-Null
Nuevo-Kit; [void](Correr 'H1'); [void](Correr 'H2'); $global:KIT.modo_falso = $true
Espera-Frena 'H3' 'H3 con salida SECO' 'no dice REAL' | Out-Null
Nuevo-Kit; [void](Correr 'H1'); $global:KIT.ahora = [datetime]'2026-12-12 23:30:00'
Espera-Frena 'H2' 'pasada la hora de corte' 'ya pasó el corte' | Out-Null
# --aceptar-no-encontradas solo si Claude pone la variable
Nuevo-Kit; $ACEPTAR_NO_ENCONTRADAS = $true; [void](Correr 'H1'); $ACEPTAR_NO_ENCONTRADAS = $false
Resultado 'con $ACEPTAR_NO_ENCONTRADAS = $true, el script recibe --aceptar-no-encontradas' ($global:KIT.aceptar -contains $true)

Write-Host ''
Write-Host "RESULTADO: $script:pasan PASS, $script:fallan FAIL"
if ($script:fallan) { exit 1 }
