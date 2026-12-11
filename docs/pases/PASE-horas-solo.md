# 🖊️ firma — PASE horas por plato del histórico · modo «solo horas» (mig 253) · H1 · H2 · H3

> Repo público: sin montos, nombres, claves, rutas reales de datos, hosts ni secretos. Las verificaciones son conteos y
> huellas. Reemplaza al **B2** del #523 (decisión del dueño, 11-dic). **D0** del #523 sigue igual y se corre aparte.
> Si algo no coincide con lo que dice este archivo, **se para y se avisa**.

## 0. Qué pasa y qué no
- **Pasa:** las cinco horas por plato (`pedido_*_en`) de las líneas **ya guardadas** del histórico (2024-01 → anteayer)
  se completan **solo donde están vacías**. El script `pos-bridge/horas.ts` lee del PoS (solo `SELECT`: los códigos de
  producto de cada factura cerrada y las horas del pedido, con el **mismo** cruce del agente, `pegarTiempos`) y manda
  claves (factura, producto, día) + horas a la Edge `ingest-ndf-horas`, que llama a `pos_ndf_horas_completar` (mig 253).
- **No pasa:** no se reenvía ninguna factura (`ingest-ndf` no se usa); ningún ticket, monto, salonero, clave FE ni línea
  cambia, se crea o se borra (la base solo hace `UPDATE` de las cinco horas en null; probado con huellas en staging, y
  el humo lo controla por mes en prod). El agente en vivo **no se toca**: sigue en `agente-uni` @ `884a775`; cada bloque
  trae `horas.ts` del SHA firmado **al lado** (sin tocar el índice de git ni los archivos del agente), lo corre y lo borra.
  Sin migraciones ni Edge desde la PC; sin sagrados, `cash_movements` ni `posFiscal`.
- **Por día** el script manda primero en **seco** (la base cuenta y no escribe); si el seco trae algo raro **para sin
  escribir ese día**; si no, manda el real y exige que lo actualizado sea **exactamente** lo que dijo el seco.

## 1. Prerrequisitos (orden)
1. PR de la **mig 253 + Edge `ingest-ndf-horas`** mergeado con firma (la 252 antes) y su humo (`PASE-253-horas-solo.md` §6) ok.
2. La tarea corre `agente-uni` en `884a775` (lo controla cada bloque).
3. Firma del dueño sobre la cabeza de **este** PR (va en `$SHA` del preámbulo).
4. Humo **antes** (Claude, §3) con el `CORTE_HUMO` que imprime H1.

## 2. Tiempos estimados (prod: 35 meses, ~1.070 días con ventas, ~42 mil facturas, ~237 mil líneas)
| Bloque | Estimado | Base |
|---|---|---|
| H1 · seco de un mes | **2–3 min** | por día: 2 `SELECT` + 1 POST seco + pausa 1 s ≈ 2–3 s; ~10 s de arranque |
| H2 · piloto real (2 meses) | **4–6 min** + humo | por día: 2 `SELECT` + seco + real + pausa ≈ 3–4 s |
| H3 · el resto (~33 meses) | **≈ 55–75 min** | ~1.010 días × 3–4 s + ~10 s por mes; corta solo y retoma |
| Humo antes / después (Claude) | 2 × ~1 min | la consulta de §3 corrió en segundos en prod (11-dic) |
La base no es el cuello: un mes entero en un solo lote tardó **1,2 s** en staging (P2 de la 253). El tiempo es del PoS
y de la red de la PC.

## 3. Humo (Claude, prod, solo lectura)
`scripts/sql/horas_solo_humo.sql` con `‹CORTE›` = el `CORTE_HUMO` que imprime H1 (hoy − 1, fijo en el progreso):
**antes de H2**, **después de H2** y **al final de H3**. Esperado después, en **todos** los meses: `tickets`, `lineas`,
`huella_tickets`, `huella_lineas` (id incluido) y `huella_montos` **idénticas**; `h_*` y `lineas_con_hora` iguales o
mayores. Una huella distinta → **PARAR** (§5). Referencia (11-dic ~13:10 CR, `‹CORTE›` = 2026-12-11): `h_*` = 0 en todos
los meses hasta 2026-11; 2026-12 con 20 líneas con hora (de la ingesta en vivo).

## 4. Paradas
- Cualquier bloque en rojo; el script termina con código ≠ 0 (1 = error de lectura o red; 2 = parada por anomalía).
- En el **seco** de cualquier día (el script para solo, sin escribir ese día): `conflictos` > 0 (una hora guardada
  distinta de la del PoS), `otro_dia` > 0, `ilegibles` > 0, `no_encontradas` > 0 **sin explicación**. H1 muestra las no
  encontradas de un mes: si Claude las explica (p. ej. facturas que prod no tiene), pone `$ACEPTAR_NO_ENCONTRADAS = $true`
  en el preámbulo para H2/H3; si no, no se sigue.
- En el **real**: actualizadas ≠ lo que dijo el seco.
- `fuera_de_rango` > 0 no para (esas horas no se mandan: quedan null), pero se le pasa a Claude.
- El humo después no da lo esperado.

## 5. Vuelta atrás
- **Del script:** nada que volver: no se instala nada; cada bloque borra `horas.ts` y deja `agente-uni` limpio.
- **De los datos:** antes de H2 **ninguna** línea anterior al corte tiene hora (humo «antes»), así que volver a null las
  cinco horas de esas líneas deja todo **exactamente** como estaba (SQL y firma: `PASE-253-horas-solo.md` §7). Nunca hace
  falta tocar un monto: el humo lo demuestra.

## 6. Ensayo en seco de los bloques
`scripts/puente/ensayo_seco_horas.ps1` lee los bloques de este archivo tal cual y los corre con dobles de git, node y
tareas, sin red: camino feliz (H1 → H2 → H3), retoma, corte horario, y las paradas (SHA del agente, carpeta con cambios,
diff distinto, blob distinto, `horas.ts` que ya estaba, código 1 y 2 del script, conflictos en H1, salida sin TOTAL,
seco que dice REAL). Corre en el workflow `ensayo-seco-puente` (Windows, PowerShell 5.1 y 7). Resultado: en el PR.

---

# Bloques (PowerShell 5.1 o 7, como administrador)

**Método:** el mismo del pase del puente: pegar el bloque en el **Bloc de notas** → guardar como `C:\satori\paso.ps1`
(UTF-8 **con BOM**) → una vez por consola `Set-ExecutionPolicy -Scope Process Bypass -Force` → `. C:\satori\paso.ps1`.
**Un bloque por vez.** Si termina en rojo, **no se sigue** y se le manda el texto a Claude. Para cortar: cerrar la
ventana con la X (repetir un día no cambia nada). Ningún bloque muestra el `.env`.

## Preámbulo (en cada consola nueva)
**Antes de guardarlo, pegar el SHA firmado en `$SHA`.**
```powershell
$ErrorActionPreference = 'Stop'; Set-StrictMode -Version Latest
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$TAREA = 'Satori PoS Bridge PROD'
$SHA = 'PEGAR-ACA-EL-SHA-FIRMADO'
if ($SHA -notmatch '^[0-9a-f]{40}$') { throw 'falta pegar el SHA firmado (40 caracteres) en $SHA' }
$SHA_PC = '884a775658d0d54b45d5d1c50086f5799d736481'; $RAMA = 'claude/puente-horas-solo'
$NUEVA = 'C:\satori\agente-uni'; $DIR_H = 'C:\satori\h-horas'; $REL = 'pos-bridge/horas.ts'
$ESPERADOS_H = 'pos-bridge/horas.test.ts,pos-bridge/horas.ts'
# ‹Claude› Solo si Claude lo dice después de H1 (no encontradas explicadas):
$ACEPTAR_NO_ENCONTRADAS = $false
$INV = [Globalization.CultureInfo]::InvariantCulture
function Ok([string]$que) { if ($LASTEXITCODE -ne 0) { throw "falló «$que» (código $LASTEXITCODE): NO SE SIGUE" } }
function Carpeta([string]$p) { if (-not [IO.Path]::IsPathRooted($p) -or -not (Test-Path -LiteralPath $p -PathType Container)) { throw "no es una carpeta absoluta existente: $p" }; (Resolve-Path -LiteralPath $p).Path }
function Sin-Ansi([string]$t) { $t -replace "$([char]27)\[[0-9;]*[A-Za-z]", '' }
function Bajo([string]$base, [string]$rel) { foreach ($x in ($rel -split '[\\/]')) { if ($x) { $base = Join-Path $base $x } }; $base }
function Hoy-CR { [DateTime]::UtcNow.AddHours(-6) }
function Corriendo-Otro { @(Get-CimInstance Win32_Process -Filter "name='node.exe'" | Where-Object { [string]$_.CommandLine -match 'backfill|horas\.ts' }).Count }
function Corte([string]$txt) {
  if ($txt -notmatch '^([01]\d|2[0-3]):([0-5]\d)$') { throw 'falta pegar la hora de corte (HH:MM) en $CORTE_TXT' }
  $c = (Hoy-CR).Date.AddHours([int]$Matches[1]).AddMinutes([int]$Matches[2])
  if ((Hoy-CR) -ge $c) { throw "ya pasó el corte ($txt)" }
  $c
}
# El agente en vivo: corre, en agente-uni @ 884a775, sin cambios. Después trae horas.ts del SHA firmado AL LADO.
function Traer-Horas {
  if ((Get-ScheduledTask -TaskName $TAREA).State -ne 'Running') { throw 'la tarea del agente no está corriendo: se para y se avisa' }
  if (Corriendo-Otro) { throw 'ya hay un backfill o un horas.ts corriendo' }
  $N = Carpeta $NUEVA
  $h = git -C $N rev-parse HEAD; Ok 'rev-parse'; if ($h -cne $SHA_PC) { throw "agente-uni está en $h y no en 884a775…: PARAR y avisar" }
  $s = git -C $N status --porcelain --untracked-files=no; Ok 'status'; if ($s) { throw 'agente-uni tiene cambios' }
  $DST = Bajo $N $REL
  if (Test-Path -LiteralPath $DST) { throw "$DST ya existe (¿un bloque a medias?): avisar a Claude antes de borrarlo" }
  git -C $N fetch origin $RAMA; Ok 'fetch'
  $d = git -C $N diff --name-only $SHA_PC $SHA -- pos-bridge src supabase package.json package-lock.json; Ok 'diff'
  if ((@($d) -join ',') -cne $ESPERADOS_H) { throw "entre 884a775 y el SHA firmado cambió otra cosa: $(@($d) -join ', ')" }
  # '--' entre comillas: PowerShell se come el -- suelto.
  git -C $N restore "--source=$SHA" --worktree '--' $REL; Ok 'traer horas.ts'
  $bD = git -C $N hash-object "--path=$REL" $DST; Ok 'hash-object'
  $bR = git -C $N rev-parse "$($SHA):$REL"; Ok 'rev-parse de horas.ts'
  if ("$bD".Trim() -cne "$bR".Trim()) { Remove-Item -LiteralPath $DST; throw 'horas.ts no es el blob firmado' }
  $N
}
function Quitar-Horas([string]$N) {
  $DST = Bajo $N $REL
  if (Test-Path -LiteralPath $DST) { Remove-Item -LiteralPath $DST }
  if (Test-Path -LiteralPath $DST) { throw 'no se pudo borrar horas.ts' }
  $s = git -C $N status --porcelain; Ok 'status final'; if ($s) { throw "agente-uni no quedó limpio: $s" }
}
# Corre horas.ts para un rango; devuelve el código, la salida y los números de la línea TOTAL.
function Correr-Horas([string]$N, [string]$desde, [string]$hasta, [bool]$seco, [string]$log) {
  $a = @('--import', './pos-bridge/register.mjs', $REL, '--desde', $desde, '--hasta', $hasta, '--pausa-ms', '1000')
  if ($seco) { $a += '--dry-run' }
  if ($ACEPTAR_NO_ENCONTRADAS) { $a += '--aceptar-no-encontradas' }
  $nc = $env:NO_COLOR; $fc = $env:FORCE_COLOR; $env:NO_COLOR = '1'; $env:FORCE_COLOR = '0'
  Push-Location $N; try {
    # Out-Host: se ve en pantalla pero NO sale de la función (si saliera, el resultado sería un arreglo; lo encontró el ensayo)
    node @a | Tee-Object -Variable SAL | Out-Host
    $cod = $LASTEXITCODE
  } finally { Pop-Location; $env:NO_COLOR = $nc; $env:FORCE_COLOR = $fc }
  $L = @($SAL | ForEach-Object { Sin-Ansi ([string]$_) })
  [IO.File]::AppendAllLines($log, [string[]]$L, (New-Object Text.UTF8Encoding($false)))
  $t = $null
  foreach ($l in $L) {
    $m = [regex]::Match($l, 'TOTAL · días=(\d+) · claves=(\d+) con_hora=(\d+) fuera_de_rango=(\d+) · encontradas=(\d+) a_completar=(\d+) actualizadas=(\d+) ya_completas=(\d+) no_encontradas=(\d+) \(sin_ticket=(\d+) sin_linea=(\d+)\) otro_dia=(\d+) conflictos=(\d+) ilegibles=(\d+) columnas=(\d+) · errores=(\d+) paradas=(\d+) · .* · (SECO|REAL)$')
    if ($m.Success) { $t = $m }
  }
  if (-not $t) { throw "la salida de horas.ts no trae la línea TOTAL (código $cod): pasarle TODA la salida a Claude" }
  $g = { param($i) [int]$t.Groups[$i].Value }
  New-Object PSObject -Property ([ordered]@{ Codigo = $cod; Modo = $t.Groups[18].Value; Dias = (& $g 1); Claves = (& $g 2)
    ConHora = (& $g 3); Fuera = (& $g 4); Encontradas = (& $g 5); ACompletar = (& $g 6); Actualizadas = (& $g 7)
    YaCompletas = (& $g 8); NoEncontradas = (& $g 9); OtroDia = (& $g 12); Conflictos = (& $g 13); Ilegibles = (& $g 14) })
}
# Meses de H3: del mes de HASTA hacia atrás hasta 2024-01, cada uno recortado a [1.º, min(fin de mes, HASTA)].
function Meses-H([string]$hasta) {
  $h = [datetime]::ParseExact($hasta, 'yyyy-MM-dd', $INV); $m = $h.Date.AddDays(1 - $h.Day); $r = @()
  while ($m -ge [datetime]'2024-01-01') {
    $f = $m.AddMonths(1).AddDays(-1); if ($f -gt $h) { $f = $h }
    $r += New-Object PSObject -Property ([ordered]@{ Mes = $m.ToString('yyyy-MM', $INV); Desde = $m.ToString('yyyy-MM-dd', $INV); Hasta = $f.ToString('yyyy-MM-dd', $INV) })
    $m = $m.AddMonths(-1)
  }
  $r
}
function Progreso { $p = Join-Path $DIR_H 'progreso.json'; if (Test-Path -LiteralPath $p) { [IO.File]::ReadAllText($p) | ConvertFrom-Json } else { $null } }
function Guardar-Progreso($o) {
  $p = Join-Path $DIR_H 'progreso.json'
  [IO.File]::WriteAllText("$p.tmp", ($o | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding($false))); Move-Item -LiteralPath "$p.tmp" -Destination $p -Force
}
"preámbulo ok · PowerShell $($PSVersionTable.PSVersion) $($PSVersionTable.PSEdition) · SHA $($SHA.Substring(0, 8))… · agente esperado 884a775…"
```
**Ve:** `preámbulo ok · … SHA xxxxxxxx… · agente esperado 884a775…`.

## H1 · En seco: un mes entero (no escribe nada · 2–3 min)
Fija el rango de todo el pase (hasta **anteayer**; `CORTE_HUMO` = ayer) en `C:\satori\h-horas\progreso.json` y corre el
**mes pasado** en seco: la base cuenta lo que haría (líneas encontradas, a completar, ya completas, no encontradas,
conflictos) sin escribir. Se puede repetir.
```powershell
& {
if (-not (Test-Path -LiteralPath $DIR_H)) { New-Item -ItemType Directory -Path $DIR_H | Out-Null }
$P = Progreso
if (-not $P) {
  $P = New-Object PSObject -Property ([ordered]@{ hasta = (Hoy-CR).Date.AddDays(-2).ToString('yyyy-MM-dd', $INV)
    corte_humo = (Hoy-CR).Date.AddDays(-1).ToString('yyyy-MM-dd', $INV); piloto = $false; hechos = (New-Object PSObject) })
  Guardar-Progreso $P
}
$mes = @(Meses-H $P.hasta)[1]
$N = Traer-Horas
try {
  $LOG = Join-Path $DIR_H ('h1-' + (Hoy-CR).ToString('yyyy-MM-dd_HHmm', $INV) + '.log')
  $R = Correr-Horas $N $mes.Desde $mes.Hasta $true $LOG
} finally { Quitar-Horas $N }
if ($R.Modo -ne 'SECO') { throw 'H1 tenía que ser SECO y la salida dice REAL: PARAR y avisar' }
if ($R.Codigo -ne 0) { throw "H1 PARADA en seco (código $($R.Codigo)): pasarle la salida a Claude (nada se escribió)" }
if ($R.ConHora -eq 0) { throw "H1: el PoS no trae ninguna hora en $($mes.Mes): PARAR y avisar" }
"H1 ok · $($mes.Mes) · días $($R.Dias) · claves $($R.Claves) (con hora $($R.ConHora), fuera de rango $($R.Fuera)) · encontradas $($R.Encontradas) · a completar $($R.ACompletar) · ya completas $($R.YaCompletas) · no encontradas $($R.NoEncontradas) · conflictos $($R.Conflictos) · NADA escrito · CORTE_HUMO $($P.corte_humo) · log $LOG"
}
```
**Ve:** `H1 ok · AAAA-MM · … NADA escrito · CORTE_HUMO AAAA-MM-DD`. **Se le pasa a Claude** → humo **antes** (§3) con ese
`CORTE_HUMO`. Si hay no encontradas, Claude dice si se explican.

## H2 · Piloto real: el mes pasado y 2026-02 (2 meses · 4–6 min)
Dos meses de épocas distintas (el último lo escribió el agente en vivo; 2026-02, el re-backfill del 18-nov). Pegar en
`$CORTE_TXT` la hora de corte que diga Claude. Al terminar **para** para el humo; se puede repetir (lo ya completo queda).
```powershell
& {
$CORTE_TXT = 'PEGAR-HH:MM'   # ← la hora de corte de HOY (CR), la que diga Claude
$CORTE = Corte $CORTE_TXT
$P = Progreso; if (-not $P) { throw 'falta H1 (no hay progreso)' }
$todos = @(Meses-H $P.hasta)
$PIL = @($todos[1], @($todos | Where-Object { $_.Mes -eq '2026-02' })[0])
$N = Traer-Horas
try {
  $LOG = Join-Path $DIR_H ('h2-' + (Hoy-CR).ToString('yyyy-MM-dd_HHmm', $INV) + '.log')
  foreach ($m in $PIL) {
    if ((Hoy-CR).AddMinutes(4) -gt $CORTE) { throw "CORTE $CORTE_TXT`: no se empieza $($m.Mes); repetir H2 otro día" }
    $R = Correr-Horas $N $m.Desde $m.Hasta $false $LOG
    if ($R.Modo -ne 'REAL') { throw "H2 $($m.Mes): la salida no dice REAL: PARAR y avisar" }
    if ($R.Codigo -ne 0) { throw "PARADA en $($m.Mes) (código $($R.Codigo)): pasarle la salida a Claude" }
    if ($R.Actualizadas -ne $R.ACompletar) { throw "PARADA en $($m.Mes): actualizadas $($R.Actualizadas) ≠ a completar $($R.ACompletar)" }
    $P.hechos | Add-Member -NotePropertyName $m.Mes -NotePropertyValue ((Hoy-CR).ToString('yyyy-MM-dd HH:mm', $INV)) -Force
    "── $($m.Mes) ok · claves $($R.Claves) · actualizadas $($R.Actualizadas) · ya completas $($R.YaCompletas) · fuera de rango $($R.Fuera)"
  }
  $P.piloto = $true; Guardar-Progreso $P
} finally { Quitar-Horas $N }
"H2 ok · piloto $(@($PIL | ForEach-Object { $_.Mes }) -join ' y ') · PARAR: humo después del piloto (Claude) · log $LOG"
}
```
**Ve:** `── AAAA-MM ok …` dos veces y `H2 ok · … PARAR: humo …`. **Claude** corre el humo: huellas idénticas en todos los
meses y `h_*` subió solo en los dos del piloto. Si no, **no se hace H3**.

## H3 · El resto, del más nuevo al más viejo (≈ 55–75 min · corta solo y retoma)
Pegar `$CORTE_TXT`. Antes de cada mes mira la hora: no empieza uno que no termine antes del corte (con lo que tardó el
anterior + 1 min). Retoma solo (progreso). **Para** en la primera anomalía (el script para antes de escribir ese día).
```powershell
& {
$CORTE_TXT = 'PEGAR-HH:MM'   # ← la hora de corte de HOY (CR), la que diga Claude
$CORTE = Corte $CORTE_TXT
$P = Progreso; if (-not $P) { throw 'falta H1 (no hay progreso)' }
if (-not $P.piloto) { throw 'falta H2 (el piloto) y su humo' }
$hechos = @($P.hechos.PSObject.Properties | ForEach-Object { $_.Name })
$MESES = @(Meses-H $P.hasta)
$faltan = @($MESES | Where-Object { $hechos -notcontains $_.Mes })
if ($hechos.Count) { "retoma: hechos $($hechos.Count) de $($MESES.Count) · faltan $($faltan.Count)" }
$N = Traer-Horas
$dur = [TimeSpan]::FromMinutes(3); $tot = 0; $fuera = 0
try {
  $LOG = Join-Path $DIR_H ('h3-' + (Hoy-CR).ToString('yyyy-MM-dd_HHmm', $INV) + '.log')
  foreach ($m in $faltan) {
    if ((Hoy-CR) + $dur + [TimeSpan]::FromMinutes(1) -gt $CORTE) { "CORTE $CORTE_TXT`: no se empieza $($m.Mes). Se retoma otro día con este mismo bloque."; break }
    $t0 = Hoy-CR
    $R = Correr-Horas $N $m.Desde $m.Hasta $false $LOG
    if ($R.Modo -ne 'REAL') { throw "H3 $($m.Mes): la salida no dice REAL: PARAR y avisar" }
    if ($R.Codigo -ne 0) { throw "PARADA en $($m.Mes) (código $($R.Codigo)): pasarle la salida a Claude (los días anteriores de ese mes ya quedaron; repetir no cambia nada)" }
    if ($R.Actualizadas -ne $R.ACompletar) { throw "PARADA en $($m.Mes): actualizadas $($R.Actualizadas) ≠ a completar $($R.ACompletar)" }
    $P.hechos | Add-Member -NotePropertyName $m.Mes -NotePropertyValue ((Hoy-CR).ToString('yyyy-MM-dd HH:mm', $INV)) -Force
    Guardar-Progreso $P
    $dur = (Hoy-CR) - $t0; $tot += $R.Actualizadas; $fuera += $R.Fuera
    "── $($m.Mes) ok · claves $($R.Claves) · actualizadas $($R.Actualizadas) · ya completas $($R.YaCompletas) · fuera de rango $($R.Fuera) · $([math]::Round($dur.TotalMinutes, 1)) min"
  }
} finally { Quitar-Horas $N }
$hechos = @($P.hechos.PSObject.Properties | ForEach-Object { $_.Name })
$quedan = @($MESES | Where-Object { $hechos -notcontains $_.Mes })
"H3 · hechos $($hechos.Count) de $($MESES.Count) · $(if ($quedan.Count) { 'faltan ' + (@($quedan | ForEach-Object { $_.Mes }) -join ', ') } else { 'COMPLETO' }) · actualizadas hoy $tot · fuera de rango $fuera · CORTE_HUMO $($P.corte_humo) · log $LOG"
}
```
**Ve:** `── AAAA-MM ok · …` por mes y `H3 · hechos N de N · COMPLETO · … CORTE_HUMO …`. **Se le pasa a Claude** → humo
después (§3).

## 7. Firma y bitácora
| Paso | Hora CR (-06:00) | Quién | Resultado |
|---|---|---|---|
| Firma del dueño (SHA de este PR) | | | |
| Humo antes | | | |
| H1 | | | |
| H2 + humo | | | |
| H3 (ventanas) + humo final | | | |
