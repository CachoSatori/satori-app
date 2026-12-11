# 🖊️ firma — PASE puente unificado · salonero v2 + clave FE + hora por plato · una sola sesión en la PC (11-dic)

> Repo público: sin montos, nombres, claves, rutas reales de datos, hosts ni secretos. Las verificaciones son conteos y
> huellas. **Este archivo reemplaza, para la PC del PoS, a los PASE de #262 v2 y #287** (que siguen valiendo como
> diagnóstico). Si algo no coincide con lo que dice este archivo, **se para y se avisa**.

## 0. Qué pasa y qué no
- **Pasa (A):** el agente del PoS pasa de **`07782e4`** (la cabeza de #287, que ya incluye `89c5aa4`; dato del dueño,
  11-dic) a la cabeza firmada de `claude/puente-unificado`, en una carpeta nueva `C:\satori\agente-uni`. Si la PC
  estuviera en `89c5aa4`, A0 sigue con un AVISO (cambia solo la lista de archivos de A1). Trae junto:
  1. **#262 v2** — salonero por las líneas **solo en salón** (decisión del dueño 25-nov).
  2. **#287** — `clave_fe` solo si es la de su consecutivo (tipo incluido); si no, null.
  3. **Hora por plato** — las cinco horas de `FAC_PedidosDet` (`FechaRegistra`, `FechaEnvia`, `FechaPreparando`,
     `FechaPrepara`, `FechaSirve`) viajan en cada línea con zona CR; se guardan cuando estén la **mig 250 y la Edge
     `ingest-ndf` del PR #517**. Solo `SELECT`, mismo `sqlGuard`.
- **Pasa (B):** re-backfill **de día, con el local abierto** (decisión del dueño 11-dic), solo de los **8 meses** que
  la regla salonero v1 tocó fuera de salón (§3). Todo termina antes de las **15:45 CR**.
- **No pasa:** ninguna migración ni Edge desde la PC; sin `main`, sin sagrados, sin `cash_movements`, sin `posFiscal`.
  No es plata: ningún monto cambia.

## 1. Orden obligatorio en prod
**250 → Edge → PC** es el orden recomendado (las horas se guardan desde el primer ciclo). **Ninguno rompe al otro**
(probado en el código y en la batería de #517):
| Combinación | Qué pasa |
|---|---|
| Agente nuevo + base/Edge sin #517 | La Edge vieja descarta las claves que no conoce (`normalizarLinea`): las ventas entran igual, sin horas. |
| Agente viejo + base/Edge con #517 | Las líneas entran con las cinco horas en null. |
| Agente nuevo + #517 | Las líneas entran con hora cuando el cruce es exacto (§2); si no, null. |

Si #517 no está mergeado a tiempo, **la PC se hace igual** (A y B no dependen de él) y las horas empiezan a guardarse
solas el día que entre #517. Las líneas re-backfilleadas en B antes de #517 quedan sin hora (no importa: no hay reportes).

## 2. Hora por plato: el cruce (nunca una hora inventada)
Las líneas que se guardan son las de la factura (`FAC_FacturasDet`), que no tienen id de la línea del pedido. Se atan
por (factura, producto): el pedido a la factura por `FAC_Pedidos.NumeroFactura`, sus líneas por `(Periodo, Mes, Dia,
NumeroPedido)`. **Por cada hora:** si todas las líneas vivas (no `X`) del pedido con ese producto la tienen y es la
misma, esa es la hora; si no (dos rondas del mismo plato, alguna vacía, cuenta dividida sin pedido), **null**. Mismo
contrato que #517/#518. `FAC_PedidosDetApp` **no** se lee todavía (no se sabe si duplica a `FAC_PedidosDet`). El dry-run
imprime `lineas_con_hora=N/M` por día: es la cobertura real, se anota en la bitácora.
‹nuevo C› Diagnóstico del 11-dic (preparando y sirve siempre en null) y carga del histórico: **Parte C** (D0 y B2).

## 3. Qué meses van en B y por qué (prod, solo lectura, 11-dic ~08:00 CR)
- **#262 v2 (salonero solo salón):** facturas **no** de salón con salonero en prod = **90**, solo en `2024-01` (1),
  `2024-02` (13), `2024-03` (22), `2024-04` (13), `2024-12` (1), `2025-01` (18), `2025-02` (16), `2025-03` (6); **0** en
  los otros 27 meses. Coincide factura por factura en total con la medición del PASE v2 en staging (90, mismos meses):
  son las que el v1 movió. **M = 90.** Esto reemplaza el bloque P1 del PASE v2 (35 meses en seco, más de 1 h).
- **#287 (clave FE):** **no se re-backfillea nada.** Con la PC en `07782e4`, #287 ya corre ahí. Además, prod ya tiene `colisiones = 0` en todo el histórico y las 675
  claves ajenas de `2026-03` (44) y `2026-04` (631) ya están en null (las facturas con consecutivo y sin clave son
  exactamente esas). Re-enviar meses limpios **es un riesgo**: si el PoS pisó claves de mayo en adelante después del
  18-nov, el código nuevo las mandaría en null y se perdería una clave **buena** que prod tiene hoy. B0 (opcional, en
  seco) solo mide si eso está pasando.

| Mes (B1) | Facturas (prod) | Líneas (prod) | Salonero fuera de salón |
|---|---|---|---|
| 2025-03 | 1.603 | 8.613 | 6 |
| 2025-02 | 1.631 | 8.841 | 16 |
| 2025-01 | 1.851 | 9.895 | 18 |
| 2024-12 | 1.450 | 8.150 | 1 |
| 2024-04 | 1.526 | 8.397 | 13 |
| 2024-03 | 1.748 | 9.970 | 22 |
| 2024-02 | 1.681 | 8.928 | 13 |
| 2024-01 | 1.527 | 8.128 | 1 |
| **Total** | **13.017 (243 días)** | **70.922** | **90** |

## 4. Tiempos estimados
| Parte | Estimado | Base |
|---|---|---|
| A0–A6 | **25–35 min** (tarea detenida ~30 s en A5) | pase salonero v1 del 18-nov: A0 06:07 → A6 06:28 |
| B1 (8 meses, 243 días, `--pausa-ms 1000`) | **15–25 min** | 3–6 s por día (pausa 1 s + 4 `SELECT` + 1 POST); el bloque mide cada mes y no empieza uno que no termine antes de las 15:45 |
| Humo antes y después (Claude) | 5–10 min | |
| B0 (opcional, en seco, `2026-03` → ayer, 285 días) | 15–25 min | solo si sobra tiempo |
| **Total** | **≈ 50–70 min** sin B0 | **Arrancar A0 a más tardar a las 14:15** (A0 se niega después) |

## 5. SHA y huellas
- Rama `claude/puente-unificado`, base `claude/puente-item11-prod-v2`. La firma va sobre la **cabeza del PR** (§10).
- Árboles: `pos-bridge` `ba37e168c15fd6632f44dc908e4c938cf139a0df` · `src/shared/ndf` `1a1ba4078c0667d91ae9c9272539d0e4320884f5`.
  `src/shared/ndf/ingestNdf.ts` es **idéntico** al del PR #517 (la Edge).
- Contra `07782e4` cambian 11 archivos de código; contra `89c5aa4`, 12 (listas en el preámbulo). Pruebas: **521**.

## 6. Responsables y prerrequisitos
- **Ejecución:** el dueño en la PC del PoS, por AnyDesk, **un bloque por vez**, guiado por Claude.
  **Control:** Claude (prod `yiczgdti…`, solo lectura) con `scripts/sql/salonero_lineas_humo.sql`,
  `scripts/sql/clave_fe_tipo_humo.sql` y la consulta por mes de §8. No la misma persona.
- [ ] PR revisado; firma del dueño con el SHA. [ ] La tarea corre `07782e4` (o `89c5aa4`, con aviso): A0 lo controla.
- [ ] Latido al día y sin error (bloque 1 de `salonero_lineas_humo.sql`).

## 7. Criterios de parada y vuelta atrás
- **Parar** si: A0 no da `07782e4` ni `89c5aa4`; cualquier bloque termina en rojo; en A4 o B1 `salonero_por_lineas_no_salon` ≠ 0 o
  `fe_sin_clave` ≠ 0 (en B1, mandar ese mes **borraría una clave buena**); `errores` > 0; `guardados` < `tickets`;
  el agente deja de latir; el humo después no da lo esperado (§8).
- **Vuelta atrás del agente:** A7 (la tarea vuelve a la carpeta y el `.cmd` de antes, guardados en A5; no se tocan).
- **Vuelta atrás de los datos:** re-backfill de los mismos meses desde la carpeta de antes. Sin SQL a mano.

## 8. Humo antes y después (Claude, prod, solo lectura)
`CORTE_HUMO` = **hoy − 2 días, 00:00 −06:00** (B1 lo fija y lo imprime). Bloques 3 y 5 de `salonero_lineas_humo.sql`,
bloque 1 de `clave_fe_tipo_humo.sql` y esta consulta, **antes de B1 y después**:
```sql
begin read only;
select to_char(fecha_registra at time zone 'America/Costa_Rica', 'YYYY-MM') as mes,
       count(*) filter (where canal <> 'salon' and salonero_login is not null) as no_salon_con_salonero,
       count(*) filter (where canal = 'salon' and salonero_login is null)      as salon_sin_salonero,
       count(*) filter (where consecutivo_fe is not null and clave_fe is null)  as cons_sin_clave
  from public.pos_ndf_tickets
 where estado = 'C' and fecha_registra < timestamptz '2026-12-09 00:00:00-06:00'   -- ← CORTE_HUMO
 group by 1 order by 1;
rollback;
```
| Medida | Después esperado |
|---|---|
| `facturas`, `lineas`, `h_lineas` | **=** |
| `no_salon_con_salonero` en los 8 meses de §3 | **0** (baja exactamente 90 = M) · resto de meses **=** |
| `salon_sin_salonero` (todos los meses) | **=** |
| `colisiones` · `clave_null` · `cons_sin_clave` | **=** (`colisiones` 0) |
| `h_facturas_sin_salonero` | cambia **solo** en los 8 meses de §3 |

## 9. Ensayo en seco de los bloques
`scripts/puente/ensayo_seco_unificado.ps1` (adaptado de `ensayo_seco_d9.ps1`) lee los bloques de este archivo tal cual y
los corre con dobles de git, node, npm, tareas y procesos, sin red: camino feliz desde `07782e4` y desde `89c5aa4`,
A7, y las paradas (SHA de hoy, 14:15 y 15:45, tarea detenida, árboles, `.env`, `no_salon` y `fe_sin_clave` en A4 y B1,
backfill corriendo, agente que no arranca, mes con error y retomar, corte de las 15:45 y retomar). Corre en el workflow
`ensayo-seco-puente` (Windows, PowerShell 5.1 y 7) en cada push que cambia este archivo. Resultado: en el PR.

---

# Bloques (PowerShell 5.1 o 7, como administrador)

**Método:** pegar el bloque (sin las líneas de las tres comillas invertidas) en el **Bloc de notas** → guardar como
`C:\satori\paso.ps1` (*Tipo* «Todos los archivos», *Codificación* **UTF-8 con BOM**) → una vez por consola
`Set-ExecutionPolicy -Scope Process Bypass -Force` → cargar con **punto y espacio**: `. C:\satori\paso.ps1`.
**Un bloque por vez.** Si termina en rojo, **no se sigue** y se le manda el texto a Claude. **Ctrl+C no anda por
AnyDesk:** para cortar, cerrar la ventana con la X (reenviar un mes no duplica). Ningún bloque muestra el `.env`.

## Preámbulo (en cada consola nueva)
**Antes de guardarlo, pegar el SHA firmado en `$SHA`.**
```powershell
$ErrorActionPreference = 'Stop'; Set-StrictMode -Version Latest
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$TAREA = 'Satori PoS Bridge PROD'
$SHA = 'PEGAR-ACA-EL-SHA-FIRMADO'
if ($SHA -notmatch '^[0-9a-f]{40}$') { throw 'falta pegar el SHA firmado (40 caracteres) en $SHA' }
# ‹nuevo› Lo que corre hoy la PC: 07782e4 (cabeza de #287). 89c5aa4 también se acepta, con aviso. Otro: PARAR.
$SHA_PROD = '07782e497db28d0f0209e4d9fb0c5b8c82a7d575'; $SHA_PROD_ALT = '89c5aa42ba7692d3bca421cdc352333946b9e017'
$ARBOL = 'ba37e168c15fd6632f44dc908e4c938cf139a0df'; $ARBOL_NDF = '1a1ba4078c0667d91ae9c9272539d0e4320884f5'
$RAMA = 'claude/puente-unificado'; $PRUEBAS = 521
$NUEVA = 'C:\satori\agente-uni'; $CMD_NUEVO = 'C:\satori\pos-agente-prod-uni.cmd'; $VUELTA = 'C:\satori\uni-vuelta'
$ESPERADOS = @{
  '07782e497db28d0f0209e4d9fb0c5b8c82a7d575' = 'pos-bridge/README.md,pos-bridge/backfill.test.ts,pos-bridge/backfill.ts,pos-bridge/consultaAgente.ts,pos-bridge/esquema.ts,pos-bridge/tiempos.test.ts,pos-bridge/tiempos.ts,src/shared/ndf/ingestNdf.test.ts,src/shared/ndf/ingestNdf.ts,src/shared/ndf/mapTicket.test.ts,src/shared/ndf/mapTicket.ts'
  '89c5aa42ba7692d3bca421cdc352333946b9e017' = 'pos-bridge/README.md,pos-bridge/backfill.test.ts,pos-bridge/backfill.ts,pos-bridge/consultaAgente.test.ts,pos-bridge/consultaAgente.ts,pos-bridge/esquema.ts,pos-bridge/tiempos.test.ts,pos-bridge/tiempos.ts,src/shared/ndf/ingestNdf.test.ts,src/shared/ndf/ingestNdf.ts,src/shared/ndf/mapTicket.test.ts,src/shared/ndf/mapTicket.ts' }
# ‹nuevo› los 8 meses de §3, del más nuevo al más viejo.
$MESES_B1 = @('2025-03', '2025-02', '2025-01', '2024-12', '2024-04', '2024-03', '2024-02', '2024-01')
$INV = [Globalization.CultureInfo]::InvariantCulture
# ‹nuevo C› Parte C (horas del histórico): lo que corre agente-uni desde el 11-dic 08:44 y lo único que puede cambiar
# entre ese SHA y el firmado (ningún archivo que use el agente).
$SHA_PC = '884a775658d0d54b45d5d1c50086f5799d736481'; $RAMA_C = 'claude/puente-horas-historico'
$ESPERADOS_C = 'pos-bridge/diagnosticoHoras.test.ts,pos-bridge/diagnosticoHoras.ts,pos-bridge/tiempos.test.ts'
$DIR_C = 'C:\satori\c-horas'
function Ok([string]$que) { if ($LASTEXITCODE -ne 0) { throw "falló «$que» (código $LASTEXITCODE): NO SE SIGUE" } }
function Carpeta([string]$p) { if (-not [IO.Path]::IsPathRooted($p) -or -not (Test-Path -LiteralPath $p -PathType Container)) { throw "no es una carpeta absoluta existente: $p" }; (Resolve-Path -LiteralPath $p).Path }
function Archivo([string]$p) { if (-not [IO.Path]::IsPathRooted($p) -or -not (Test-Path -LiteralPath $p -PathType Leaf)) { throw "no es un archivo absoluto existente: $p" }; (Resolve-Path -LiteralPath $p).Path }
function Sin-Ansi([string]$t) { $t -replace "$([char]27)\[[0-9;]*[A-Za-z]", '' }
function Md5Bytes([string]$p) { (Get-FileHash -Algorithm MD5 -LiteralPath (Archivo $p)).Hash.ToLower() }
function Bajo([string]$base, [string]$rel) { foreach ($x in ($rel -split '[\\/]')) { if ($x) { $base = Join-Path $base $x } }; $base }
function Hoy-CR { [DateTime]::UtcNow.AddHours(-6) }
function Es-Admin { ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) }
# ‹nuevo› El SHA que corre la tarea: el esperado, el alternativo (con aviso) o PARAR.
function Sha-DeHoy([string]$Carpeta) {
  $hh = git -C $Carpeta rev-parse HEAD; Ok 'rev-parse agente de hoy'
  if ($hh -ceq $SHA_PROD -or $hh -ceq $SHA_PROD_ALT) { return $hh }
  if ($hh -like '578f38c*') { throw "PARAR: la tarea corre 578f38c… (D9), no 07782e4…: el pase salonero v1 se volvió atrás. Avisar a Claude." }
  if ($hh -like '5da233a*') { throw "PARAR: la tarea corre 5da233a… (pase del 9-nov): faltan D9, salonero y clave FE. Avisar a Claude." }
  throw "PARAR: la tarea corre $hh y no 07782e4…. Avisar a Claude."
}
# ‹nuevo› Ventana de HOY: todo termina antes de las 15:45 CR (decisión del dueño). A0 no arranca después de las 14:15.
function Corte-Ventana {
  $a = Hoy-CR; $c = $a.Date.AddHours(15).AddMinutes(45)
  if ($a -ge $c) { throw "son las $($a.ToString('HH:mm', $INV)) CR: este pase termina a las 15:45" }
  $c
}
function Leer-Tarea {
  $t = Get-ScheduledTask -TaskName $TAREA
  $acc = @($t.Actions); if ($acc.Count -ne 1) { throw "la tarea tiene $($acc.Count) acciones: se esperaba una" }
  $ex = ([string]$acc[0].Execute).Trim('"')
  if ($ex -notmatch '\.cmd$') { throw "la tarea corre «$ex» y no un .cmd: se para y se avisa" }
  $cmd = Archivo $ex; $txt = [IO.File]::ReadAllText($cmd)
  $m = [regex]::Matches($txt, '(?im)^[ \t]*cd[ \t]+/d[ \t]+"?([^"\r\n]+?)\\?"?[ \t]*\r?$')
  if ($m.Count -ne 1) { throw "el .cmd de la tarea tiene $($m.Count) líneas «cd /d»: se esperaba una" }
  if ($txt -match '(?im)^\s*set\s+"?(INGEST_|POS_)') { throw 'el .cmd de la tarea define variables del agente (INGEST_/POS_)' }
  if ("$([string]$acc[0].Arguments)" -match 'INGEST_|POS_') { throw 'la acción de la tarea define variables del agente' }
  $dirTxt = $m[0].Groups[1].Value.Trim()
  New-Object PSObject -Property ([ordered]@{ Execute = [string]$acc[0].Execute; Arguments = [string]$acc[0].Arguments
    WorkingDirectory = [string]$acc[0].WorkingDirectory; Cmd = $cmd; Md5Cmd = (Md5Bytes $cmd); CarpetaTexto = $dirTxt
    Carpeta = (Carpeta $dirTxt); Estado = [string]$t.State; Cuenta = [string]$t.Principal.UserId })
}
function Claves-Env([string[]]$archivos) {
  $n = New-Object 'System.Collections.Generic.Dictionary[string,bool]'
  foreach ($f in $archivos) {
    foreach ($crudo in [IO.File]::ReadAllLines((Archivo $f))) {
      $l = $crudo.Trim(); if (-not $l -or $l.StartsWith('#')) { continue }
      $eq = $l.IndexOf('='); if ($eq -lt 0) { continue }
      $v = $l.Substring($eq + 1).Trim()
      if (-not ($v.StartsWith('"') -or $v.StartsWith("'"))) { $h = $v.IndexOf(' #'); if ($h -ge 0) { $v = $v.Substring(0, $h).Trim() } }
      if ($v.Length -ge 2 -and (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'")))) { $v = $v.Substring(1, $v.Length - 2) }
      $n[$l.Substring(0, $eq).Trim()] = ($v.Length -gt 0); $v = $null
    }
  }
  @($n.Keys | Where-Object { $n[$_] } | Sort-Object)
}
# ‹nuevo› Conteos por día de una salida del backfill (en seco o real). Sin logins ni montos: el backfill nunca los imprime.
function Conteos-Dia([string[]]$lineas) {
  $dias = @(); $tot = $null
  foreach ($l0 in $lineas) {
    $l = Sin-Ansi $l0
    $m = [regex]::Match($l, '(\d{4}-\d{2}-\d{2})\s+tickets=(\d+)\s.*?salonero_por_lineas=(\d+)\s+salonero_por_lineas_no_salon=(\d+).*?fe_sin_clave=(\d+)\s+lineas_con_hora=(\d+)/(\d+)')
    if ($m.Success) {
      $g = [regex]::Match($l, 'guardados=(\d+)'); $inv = [regex]::Match($l, 'inválidos=(\d+)')
      $dias += New-Object PSObject -Property ([ordered]@{ Dia = $m.Groups[1].Value; Tickets = [int]$m.Groups[2].Value
        Guardados = $(if ($g.Success) { [int]$g.Groups[1].Value } else { -1 }); Invalidos = $(if ($inv.Success) { [int]$inv.Groups[1].Value } else { 0 })
        PorLineas = [int]$m.Groups[3].Value; NoSalon = [int]$m.Groups[4].Value; FeSinClave = [int]$m.Groups[5].Value
        ConHora = [int]$m.Groups[6].Value; Lineas = [int]$m.Groups[7].Value })
    }
    $t = [regex]::Match($l, 'TOTAL\b.*?tickets=(\d+)\s+guardados=(\d+).*?errores=(\d+)')
    if ($t.Success) { $tot = $t }
  }
  if (-not $tot) { throw 'la salida no trae la línea TOTAL: el backfill no terminó' }
  $s = @{ PorLineas = 0; NoSalon = 0; FeSinClave = 0; ConHora = 0; Lineas = 0; Invalidos = 0; Cortos = 0 }
  foreach ($d in $dias) { foreach ($k in @('PorLineas', 'NoSalon', 'FeSinClave', 'ConHora', 'Lineas', 'Invalidos')) { $s[$k] += $d.$k }; if ($d.Guardados -ge 0 -and $d.Guardados -lt $d.Tickets) { $s.Cortos++ } }
  $tk = [int]$tot.Groups[1].Value
  New-Object PSObject -Property ([ordered]@{ Dias = $dias; Tickets = $tk; Guardados = [int]$tot.Groups[2].Value; Errores = [int]$tot.Groups[3].Value
    PorLineas = $s.PorLineas; NoSalon = $s.NoSalon; FeSinClave = $s.FeSinClave; ConHora = $s.ConHora; Lineas = $s.Lineas
    Invalidos = $s.Invalidos; Cortos = $s.Cortos; Pct = $(if ($tk) { [math]::Round(100.0 * $s.PorLineas / $tk, 1) } else { 0 })
    EsDry = [bool](@($lineas | Where-Object { $_ -cmatch 'DRY-RUN: ' }).Count)
    Prod = [bool](@($lineas | Where-Object { $_ -match 'ingest=yiczgdti' }).Count) })
}
function Get-NodeDe([string]$Carpeta, [string]$Cmd) {
  $todos = @(Get-CimInstance Win32_Process); $porPid = @{}; foreach ($x in $todos) { $porPid[[int]$x.ProcessId] = $x }
  $marcas = @('(?i)' + [regex]::Escape($Carpeta.TrimEnd('\')) + '(\\|"|\s|$)')
  if ($Cmd) { $marcas += '(?i)' + [regex]::Escape($Cmd) + '("|\s|$)' }
  @($todos | Where-Object { $_.Name -eq 'node.exe' } | Where-Object {
    $x = $_; $es = $false
    for ($i = 0; $x -and $i -lt 6 -and -not $es; $i++) {
      foreach ($mk in $marcas) { if ([string]$x.CommandLine -match $mk) { $es = $true } }
      $x = if ([int]$x.ParentProcessId -ne [int]$x.ProcessId) { $porPid[[int]$x.ParentProcessId] } else { $null }
    }
    $es })
}
function Detener-Agente([string]$Carpeta, [string]$Cmd) {
  $pids = @(Get-NodeDe $Carpeta $Cmd | ForEach-Object { [int]$_.ProcessId })
  if ((Get-ScheduledTask -TaskName $TAREA).State -eq 'Running' -and -not $pids.Count) { throw "PARADA: la tarea corre y no se encuentra su node.exe por $Carpeta ni por $Cmd" }
  Stop-ScheduledTask -TaskName $TAREA
  $t0 = Get-Date
  while ((Get-ScheduledTask -TaskName $TAREA).State -eq 'Running' -or @(Get-CimInstance Win32_Process | Where-Object { $pids -contains [int]$_.ProcessId }).Count) {
    if ((Get-Date) - $t0 -gt [TimeSpan]::FromMinutes(3)) { throw "el agente (node $($pids -join ', ')) no se detuvo en 3 minutos: se avisa; si hay que cerrarlo, SOLO esos PID" }
    Start-Sleep -Seconds 5
  }
  "agente de $Carpeta detenido $(Get-Date -Format 'HH:mm:ss') (node $($pids -join ', '))"
}
function Backfill-Corriendo { @(Get-CimInstance Win32_Process -Filter "name='node.exe'" | Where-Object { [string]$_.CommandLine -match 'backfill' }).Count }
"preámbulo ok · PowerShell $($PSVersionTable.PSVersion) $($PSVersionTable.PSEdition) · SHA $($SHA.Substring(0, 8))… · esperado hoy 07782e4…"
```
**Ve:** `preámbulo ok · PowerShell 5.1… · SHA xxxxxxxx… · esperado hoy 07782e4…`.

---

# Parte A · de 00:00 a 14:15 CR para arrancar · 25–35 min, la tarea queda detenida ~30 s

## A0 · ¿Qué corre hoy? (solo lectura · 2 min)
‹nuevo› Lee el SHA de la carpeta de la tarea con `git -C <carpeta> rev-parse HEAD`:
- `07782e4…` (cabeza de #287, lo que dijo el dueño): **sigue**.
- `89c5aa4…` (salonero v1, sin #287): **sigue con AVISO** (A1 usa la lista de 12 archivos). Claude revisa el humo de
  clave FE antes de B, aunque B no la toca.
- `578f38c…` (D9): el salonero v1 se volvió atrás → **PARAR** y avisar. `5da233a…` (9-nov) → **PARAR**: este PASE no
  sirve. Cualquier otro → **PARAR** y avisar.
```powershell
& {
if (-not (Es-Admin)) { throw 'la consola no es de administrador' }
$c = Corte-Ventana; $a = Hoy-CR; $h = $a.ToString('HH:mm', $INV)
if ($a -gt $a.Date.AddHours(14).AddMinutes(15)) { throw "son las $h CR: A0 no arranca después de las 14:15 (no llega antes de las 15:45). Se pasa a otro día." }
$v = node --version; Ok 'node'
if ($v -notmatch '^v(\d+)\.(\d+)' -or [int]$Matches[1] -lt 22 -or ([int]$Matches[1] -eq 22 -and [int]$Matches[2] -lt 18)) { throw "Node $v`: hace falta 22.18 o más" }
npm.cmd --version | Out-Null; Ok 'npm'
git --version | Out-Null; Ok 'git'
$T = Leer-Tarea
if ($T.Estado -ne 'Running') { throw "la tarea no está corriendo ($($T.Estado)): se para y se avisa" }
if ($T.Carpeta -ieq $NUEVA) { throw 'la tarea YA corre la carpeta nueva: A5 ya se hizo' }
$hh = Sha-DeHoy $T.Carpeta
$avisoSha = if ($hh -ceq $SHA_PROD_ALT) { ' · AVISO: la PC está en 89c5aa4 (sin #287): se sigue; Claude mira el humo de clave FE' } else { '' }
$s = git -C $T.Carpeta status --porcelain --untracked-files=no; Ok 'status agente de hoy'; if ($s) { throw 'el agente de hoy tiene cambios' }
$n = @(Get-NodeDe $T.Carpeta $T.Cmd); if (-not $n.Count) { throw 'no se encuentra el node del agente de hoy' }
if (Backfill-Corriendo) { throw 'hay un backfill corriendo' }
if (Test-Path -LiteralPath $NUEVA) { throw "$NUEVA ya existe: revisarlo antes (no se pisa nada)" }
if (Test-Path -LiteralPath $VUELTA) { throw "$VUELTA ya existe: hay un cambio anterior sin cerrar" }
$i = Get-ScheduledTaskInfo -TaskName $TAREA
"A0 ok · $h CR (corte $($c.ToString('HH:mm', $INV))) · node $v · agente de hoy $($hh.Substring(0, 7))… limpio ($($T.Carpeta)) · tarea Running (cuenta $($T.Cuenta), node $(@($n | ForEach-Object { $_.ProcessId }) -join ', ')) · resultado $($i.LastTaskResult)$avisoSha"
}
```
**Ve:** `A0 ok · … agente de hoy 07782e4… limpio …` (o `89c5aa4…` con AVISO). **Control (Claude):** bloque 1 de `salonero_lineas_humo.sql`
(late, sin error). Si no, se para.

## A1 · Carpeta nueva en el SHA firmado (con la tarea andando · 3–5 min)
```powershell
& {
if (Test-Path -LiteralPath $NUEVA) { throw "$NUEVA ya existe" }
git clone --no-checkout https://github.com/CachoSatori/satori-app.git $NUEVA; Ok 'clone'
$N = Carpeta $NUEVA; $hh = Sha-DeHoy (Leer-Tarea).Carpeta
git -C $N fetch origin $RAMA claude/puente-item11-prod-v2; Ok 'fetch'
git -C $N checkout --detach $SHA; Ok 'checkout'
$h = git -C $N rev-parse HEAD; Ok 'rev-parse'; if ($h -cne $SHA) { throw 'la carpeta nueva no está en el SHA firmado' }
$a = git -C $N rev-parse 'HEAD:pos-bridge'; Ok 'árbol pos-bridge'; if ($a -cne $ARBOL) { throw 'pos-bridge no es el revisado' }
$b = git -C $N rev-parse 'HEAD:src/shared/ndf'; Ok 'árbol ndf'; if ($b -cne $ARBOL_NDF) { throw 'src/shared/ndf no es el revisado' }
$d = git -C $N diff --name-only $hh $SHA -- pos-bridge src supabase package.json package-lock.json; Ok 'diff contra el agente de hoy'
if ((@($d) -join ',') -cne $ESPERADOS[$hh]) { throw "contra $($hh.Substring(0, 7)) cambió otra cosa: $(@($d) -join ', ')" }
$s = git -C $N status --porcelain; Ok 'status'; if ($s) { throw 'el clon no está limpio' }
"A1 ok · $N en $($SHA.Substring(0, 8))… · árboles = los revisados · contra $($hh.Substring(0, 7)) solo cambian los $(@($d).Count) archivos"
}
```

## A2 · El `.env`, copiado idéntico sin mostrarlo (1 min · se puede repetir)
Idéntico al A2 del PASE salonero v1 (copia byte a byte, solo nombres de claves, medición con el parser del agente y
candado de prod).
```powershell
& {
$T = Leer-Tarea; $N = Carpeta $NUEVA
$copiados = @(); $yaEstaban = @()
foreach ($e in @('.env', '.env.local', 'pos-bridge/.env')) {
  $o = Bajo $T.Carpeta $e
  if (Test-Path -LiteralPath $o -PathType Leaf) {
    $dd = Bajo $N $e
    if (Test-Path -LiteralPath $dd) {
      if ((Md5Bytes $o) -cne (Md5Bytes $dd)) { throw "en la carpeta nueva ya existe $e y DIFIERE del de hoy: no se pisa, se para y se avisa" }
      $yaEstaban += $e
    } else {
      Copy-Item -LiteralPath $o -Destination $dd
      if ((Md5Bytes $o) -cne (Md5Bytes $dd)) { throw "la copia de $e no es idéntica" }
    }
    $copiados += $e
  }
}
if (-not $copiados.Count) { throw 'no se encontró ningún .env en la carpeta de hoy' }
$con = Claves-Env @($copiados | ForEach-Object { Bajo $N $_ })
$faltan = @(@('LOCAL', 'ENV', 'INGEST_URL', 'INGEST_SECRET', 'POS_DB_HOST', 'POS_DB_USER', 'POS_DB_PASSWORD', 'POS_AGENTE_PROD_FIRMADO') | Where-Object { $con -cnotcontains $_ })
if ($faltan.Count) { throw "faltan o están vacías (solo nombres): $($faltan -join ', ')" }
$s = git -C $N status --porcelain; Ok 'status'; if ($s) { throw 'git ve un .env: no está en el .gitignore' }
$REL = 'scripts/puente/armar_mapa_secretos.mjs'
$MED = Archivo (Bajo $N $REL)
$bDisco = git -C $N hash-object "--path=$REL" $MED; Ok 'hash-object del script'
$bRepo = git -C $N rev-parse "HEAD:$REL"; Ok 'rev-parse del script'
if ("$bDisco".Trim() -cne "$bRepo".Trim()) { throw 'armar_mapa_secretos.mjs: el contenido no es el del commit firmado (blob distinto)' }
$mm = Md5Bytes $MED
if (@('73c4d9d207c22c13d5c42498bb63e8ca', 'fcb5f2df5059905a1515d7cd404896f0') -cnotcontains $mm) { throw 'armar_mapa_secretos.mjs: md5 distinto (ni LF ni CRLF)' }
$rV = 'file:///' + ((Archivo (Bajo $T.Carpeta 'pos-bridge/register.mjs')) -replace '\\', '/')
$rN = 'file:///' + ((Archivo (Bajo $N 'pos-bridge/register.mjs')) -replace '\\', '/')
$mV = node --import $rV $MED --agente $T.Carpeta --clon $N --solo-medir; Ok 'medir carpeta de hoy'
$mN = node --import $rN $MED --agente $N --clon $N --solo-medir; Ok 'medir carpeta nueva (candado de prod)'
$v = $mV | ConvertFrom-Json; $w = $mN | ConvertFrom-Json
if ($w.archivo_que_manda -cne $v.archivo_que_manda -or $w.largo_santa_teresa -ne $v.largo_santa_teresa) { throw 'la carpeta nueva no manda lo mismo que la de hoy' }
if (-not $w.cumple_32) { throw 'PARADA: el secreto mide menos de 32' }
$fin = if ($mm -ceq '73c4d9d207c22c13d5c42498bb63e8ca') { 'LF' } else { 'CRLF' }
"A2 ok · idénticos: $($copiados -join ', ') (ya estaban: $($yaEstaban.Count)) · claves presentes: $($con.Count) (ninguna falta) · script = blob del commit ($fin) · las dos carpetas mandan $($w.archivo_que_manda), largo $($w.largo_santa_teresa) · candado ok"
}
```

## A3 · Dependencias, typecheck y pruebas del puente (6–10 min)
```powershell
& {
$N = Carpeta $NUEVA; $PB = Carpeta (Bajo $N 'pos-bridge')
Push-Location $N; try { npm.cmd ci --no-audit --no-fund; Ok 'npm ci (raíz)' } finally { Pop-Location }
Push-Location $PB; try {
  npm.cmd ci --no-audit --no-fund; Ok 'npm ci (pos-bridge)'
  $m = node -e "import('mssql').then(() => console.log('si'), () => { console.log('no'); process.exit(1) })"; Ok "import('mssql')"
  if ("$m".Trim() -cne 'si') { throw 'mssql no carga desde pos-bridge' }
  npm.cmd run typecheck; Ok 'typecheck del puente'
} finally { Pop-Location }
$nc = $env:NO_COLOR; $fc = $env:FORCE_COLOR; $eap = $ErrorActionPreference
$env:NO_COLOR = '1'; $env:FORCE_COLOR = '0'
Push-Location $N; try {
  $ErrorActionPreference = 'Continue'
  $P = @(npx.cmd vitest run pos-bridge src/shared/ndf 2>&1 | ForEach-Object { Sin-Ansi ([string]$_) }); $c = $LASTEXITCODE
  $ErrorActionPreference = $eap
  $P | Select-Object -Last 6; $global:LASTEXITCODE = $c; Ok 'pruebas del puente'
} finally { $ErrorActionPreference = $eap; Pop-Location; $env:NO_COLOR = $nc; $env:FORCE_COLOR = $fc }
$txt = $P -join "`n"
$t = [regex]::Match($txt, 'Tests\s+(\d+)\s+passed')
if ($txt -match 'Tests\s+\d+\s+failed') { throw 'hay pruebas que fallan' }
if (-not $t.Success -or [int]$t.Groups[1].Value -ne $PRUEBAS) { throw "se esperaban $PRUEBAS pruebas en verde" }
"A3 ok · dependencias (raíz y pos-bridge) · mssql carga · typecheck ok · $PRUEBAS pruebas en verde"
}
```

## A4 · En seco: los últimos 7 días con `--dry-run` (2–3 min, no envía nada)
‹nuevo› Además del salonero mira `fe_sin_clave` (tiene que dar 0) y `lineas_con_hora` (la cobertura de la hora por plato:
se anota; si da 0 en los 7 días es **AVISO**, no parada: el PoS no tendría las columnas o no las llena).
```powershell
& {
$N = Carpeta $NUEVA
$ay = (Hoy-CR).Date.AddDays(-1); $HASTA = $ay.ToString('yyyy-MM-dd', $INV); $DESDE = $ay.AddDays(-6).ToString('yyyy-MM-dd', $INV)
$t0 = Get-Date
$nc = $env:NO_COLOR; $fc = $env:FORCE_COLOR; $env:NO_COLOR = '1'; $env:FORCE_COLOR = '0'
Push-Location $N; try { node --import ./pos-bridge/register.mjs pos-bridge/backfill.ts --desde $DESDE --hasta $HASTA --dry-run --pausa-ms 1000 | Tee-Object -Variable SAL; Ok 'backfill en seco' } finally { Pop-Location; $env:NO_COLOR = $nc; $env:FORCE_COLOR = $fc }
$seg = ((Get-Date) - $t0).TotalSeconds
$R = Conteos-Dia @($SAL | ForEach-Object { [string]$_ })
if (-not $R.EsDry) { throw 'PARADA: la salida no dice DRY-RUN' }
if ($R.Guardados -ne 0) { throw 'PARADA: el total dice guardados distinto de 0' }
if (-not $R.Prod) { throw 'PARADA: el .env no apunta al ingest de prod (yiczgdti…)' }
if ($R.Errores -ne 0) { throw "PARADA: $($R.Errores) día(s) con error" }
if ($R.Tickets -le 0) { throw 'PARADA: 0 facturas en 7 días' }
if (@($R.Dias).Count -eq 0) { throw 'PARADA: ningún día trae fe_sin_clave ni lineas_con_hora (¿es el agente nuevo?)' }
$R.Dias | ForEach-Object { '{0}  tickets={1,4}  por_lineas={2,3}  no_salon={3}  fe_sin_clave={4}  con_hora={5}/{6}' -f $_.Dia, $_.Tickets, $_.PorLineas, $_.NoSalon, $_.FeSinClave, $_.ConHora, $_.Lineas }
if ($R.NoSalon -ne 0) { throw "PARADA: no_salon = $($R.NoSalon) (tiene que ser 0)" }
if ($R.FeSinClave -ne 0) { throw "PARADA: fe_sin_clave = $($R.FeSinClave) en los últimos 7 días (tiene que ser 0)" }
if ($R.Pct -gt 30) { throw "PARADA: salonero_por_lineas = $($R.Pct) % (> 30 %)" }
$aviso = ''
if ($R.ConHora -eq 0) { $aviso += ' · AVISO: ninguna línea con hora (Claude lo mira; no frena)' }
$pd = [math]::Round($seg / 7, 1)
"A4 ok · $DESDE … $HASTA · tickets $($R.Tickets) · por_lineas $($R.PorLineas) ($($R.Pct) %) · no_salon 0 · fe_sin_clave 0 · con_hora $($R.ConHora)/$($R.Lineas) · $pd s/día · B1 estimado ~$([math]::Ceiling($pd * 243 * 1.3 / 60)) min · nada enviado$aviso"
}
```
**Ve:** una línea por día y `A4 ok · … nada enviado`. **Se le pasa a Claude** (anota `con_hora` y el estimado de B1).

## A5 · Cambiar la tarea a la carpeta nueva, guardando la config vieja (2 min · detenida ~30 s)
Idéntico al A5 del v1 (Finalizar = `Stop-ScheduledTask`, Ejecutar = `Start-ScheduledTask`).
```powershell
& {
$c = Corte-Ventana
$T = Leer-Tarea; $N = Carpeta $NUEVA
if ($T.Carpeta -ieq $N) { throw 'la tarea ya corre la carpeta nueva' }
$h = git -C $N rev-parse HEAD; Ok 'rev-parse'; if ($h -cne $SHA) { throw 'la carpeta nueva no está en el SHA firmado' }
Push-Location (Carpeta (Bajo $N 'pos-bridge')); try { $m = node -e "import('mssql').then(() => console.log('si'), () => process.exit(1))"; Ok 'mssql' } finally { Pop-Location }
if (Backfill-Corriendo) { throw 'hay un backfill corriendo' }
if (Test-Path -LiteralPath $VUELTA) { throw "$VUELTA ya existe: hay un cambio anterior sin cerrar" }
if (Test-Path -LiteralPath $CMD_NUEVO) { throw "$CMD_NUEVO ya existe" }
New-Item -ItemType Directory -Path $VUELTA | Out-Null; $V = Carpeta $VUELTA
[IO.File]::WriteAllText((Join-Path $V 'tarea-antes.xml'), (Export-ScheduledTask -TaskName $TAREA), [Text.Encoding]::Unicode)
[IO.File]::WriteAllText((Join-Path $V 'tarea-antes.json'), ($T | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
$J = [IO.File]::ReadAllText((Join-Path $V 'tarea-antes.json')) | ConvertFrom-Json
if ($J.Execute -cne $T.Execute -or $J.Md5Cmd -cne $T.Md5Cmd) { throw 'la config vieja no quedó guardada bien' }
$lat = [Text.Encoding]::GetEncoding('ISO-8859-1')
$txtV = $lat.GetString([IO.File]::ReadAllBytes($T.Cmd))
$txtN = $txtV.Replace($T.CarpetaTexto, $N)
if ($txtN -ceq $txtV) { throw 'el .cmd de hoy no menciona su carpeta' }
if ($txtN.Replace($N, $T.CarpetaTexto) -cne $txtV) { throw 'el .cmd nuevo cambiaría algo más que la carpeta' }
[IO.File]::WriteAllBytes($CMD_NUEVO, $lat.GetBytes($txtN))
Detener-Agente $T.Carpeta $T.Cmd
$detenida = Get-Date
$p = @{ Execute = (Archivo $CMD_NUEVO) }
if ($T.Arguments) { $p.Argument = $T.Arguments }
if ($T.WorkingDirectory) { $p.WorkingDirectory = $T.WorkingDirectory }
Set-ScheduledTask -TaskName $TAREA -Action (New-ScheduledTaskAction @p) | Out-Null
$T2 = Leer-Tarea; if ($T2.Carpeta -ine $N) { throw 'la tarea no quedó en la carpeta nueva: correr A7' }
Start-ScheduledTask -TaskName $TAREA; Start-Sleep -Seconds 20
if ((Get-ScheduledTask -TaskName $TAREA).State -ne 'Running') { throw 'el agente nuevo no arrancó: correr A7 YA' }
if (-not @(Get-NodeDe $N $T2.Cmd).Count) { throw 'no se ve el node de la carpeta nueva: correr A7 YA' }
$HC = (Hoy-CR).ToString('yyyy-MM-dd HH:mm:ss', $INV) + '-06:00'
[IO.File]::WriteAllText((Join-Path $V 'hora-cambio.txt'), $HC)
"A5 ok · tarea → $CMD_NUEVO · detenida $([math]::Round(((Get-Date) - $detenida).TotalSeconds)) s · HORA_CAMBIO $HC (pasársela a Claude)"
}
```

## A6 · ¿Late el agente nuevo? (2 min, y otra vez a los 10 min)
```powershell
& {
$T = Leer-Tarea; $N = Carpeta $NUEVA
if ($T.Carpeta -ine $N) { throw 'la tarea no corre la carpeta nueva' }
if ($T.Estado -ne 'Running') { throw 'la tarea no está corriendo: A7' }
$n = @(Get-NodeDe $N $T.Cmd); if (-not $n.Count) { throw 'no se ve el node del agente nuevo: A7' }
$i = Get-ScheduledTaskInfo -TaskName $TAREA
"A6 ok · Running · node $(@($n | ForEach-Object { $_.ProcessId }) -join ', ') · resultado $($i.LastTaskResult) · HORA_CAMBIO $([IO.File]::ReadAllText((Archivo (Join-Path $VUELTA 'hora-cambio.txt'))))"
}
```
**Control de `pos_ndf_cursor` (Claude, prod, solo lectura), dos veces con 2 min de diferencia:**
```sql
select local, last_poll_at, now() - last_poll_at as hace, last_error is null as sin_error, last_factura
  from public.pos_ndf_cursor where local = 'santa-teresa';
```
Esperado: `last_poll_at` **avanza** entre las dos lecturas, `hace` < 2 min y `last_error` **null**. Con #517 en prod,
además: las líneas de las facturas nuevas desde `HORA_CAMBIO` traen `pedido_*_en` (conteo, sin montos).
**Parada → A7:** no late en 3 min, late con error, o la primera factura cobrada no coincide con su tiquete.

## A7 · Vuelta atrás (2 min; la carpeta de antes está intacta)
```powershell
& {
$V = Carpeta $VUELTA
$J = [IO.File]::ReadAllText((Archivo (Join-Path $V 'tarea-antes.json'))) | ConvertFrom-Json
$viejo = Archivo (([string]$J.Execute).Trim('"'))
if ((Md5Bytes $viejo) -cne $J.Md5Cmd) { 'AVISO: el .cmd viejo cambió desde A5 (se usa igual; avisar a Claude)' }
$T = Leer-Tarea
if ($T.Estado -eq 'Running') { Detener-Agente $T.Carpeta $T.Cmd }
$p = @{ Execute = $J.Execute }
if ($J.Arguments) { $p.Argument = $J.Arguments }
if ($J.WorkingDirectory) { $p.WorkingDirectory = $J.WorkingDirectory }
Set-ScheduledTask -TaskName $TAREA -Action (New-ScheduledTaskAction @p) | Out-Null
$T2 = Leer-Tarea; if ($T2.Carpeta -ine $J.Carpeta) { throw 'la tarea no volvió a la carpeta vieja: se avisa' }
Start-ScheduledTask -TaskName $TAREA; Start-Sleep -Seconds 20
if ((Get-ScheduledTask -TaskName $TAREA).State -ne 'Running') { throw 'el agente viejo no arrancó: se avisa' }
if (-not @(Get-NodeDe $T2.Carpeta $T2.Cmd).Count) { throw 'no se ve el node de la carpeta vieja: se avisa' }
Rename-Item -LiteralPath $V -NewName ('uni-vuelta-usada-' + (Hoy-CR).ToString('yyyyMMdd-HHmm', $INV))
"A7 ok · tarea → $($J.Execute) (carpeta de antes) · $(Get-Date -Format 'HH:mm:ss')"
}
```
Después, el control de `pos_ndf_cursor`: late sin error.

---

# Parte B · de día, con el local abierto · todo antes de las 15:45

Orden: **(1) humo antes** (Claude, §8) → **(2) B1** → **(3) humo después** (Claude, §8) → (4) B0 solo si sobra tiempo.

## B1 · Re-backfill de los 8 meses de §3 (se corta solo antes de las 15:45 y retoma)
‹nuevo› La lista de meses es fija (`$MESES_B1`). Pausa de 1 s entre días para no cargar la base del PoS. Antes de cada mes
mira la hora: si el mes no termina antes de las 15:45 (con lo que tardó el anterior + 1 min), **no lo empieza** y dice
dónde quedó; el mismo bloque retoma solo (progreso en `C:\satori\uni-vuelta\b1-progreso.json`; reenviar un mes no
duplica). **Para** si un mes trae `no_salon` ≠ 0, `fe_sin_clave` ≠ 0 (mandarlo borraría una clave buena), `inválidos`,
`guardados` < `tickets` o errores.
```powershell
& {
$N = Carpeta $NUEVA; $V = Carpeta $VUELTA; $T = Leer-Tarea; $CORTE = Corte-Ventana
if ($T.Carpeta -ine $N -or $T.Estado -ne 'Running') { throw 'el agente en vivo no es el nuevo o no está corriendo (A5/A6)' }
if (Backfill-Corriendo) { throw 'ya hay un backfill corriendo' }
$h = git -C $N rev-parse HEAD; Ok 'rev-parse'; if ($h -cne $SHA) { throw 'la carpeta nueva no está en el SHA firmado' }
$PROG = Join-Path $V 'b1-progreso.json'; $HECHOS = @{}; $CORTE_HUMO = (Hoy-CR).Date.AddDays(-2).ToString('yyyy-MM-dd', $INV)
if (Test-Path -LiteralPath $PROG) {
  $pg = [IO.File]::ReadAllText($PROG) | ConvertFrom-Json; $CORTE_HUMO = [string]$pg.corte_humo
  foreach ($pr in @($pg.hechos.PSObject.Properties)) { $HECHOS[$pr.Name] = [string]$pr.Value }
  "retoma: hechos $($HECHOS.Count) de $($MESES_B1.Count) · CORTE_HUMO $CORTE_HUMO"
}
$LOG = Join-Path $V ('b1-' + (Hoy-CR).ToString('yyyy-MM-dd_HHmm', $INV) + '.log')
$dur = [TimeSpan]::FromMinutes(4)
foreach ($mes in $MESES_B1) {
  if ($HECHOS.ContainsKey($mes)) { continue }
  if ((Hoy-CR) + $dur + [TimeSpan]::FromMinutes(1) -gt $CORTE) { "CORTE 15:45: no se empieza $mes. Se retoma otro día (humo antes y este mismo bloque)."; break }
  if ((Get-ScheduledTask -TaskName $TAREA).State -ne 'Running' -or -not @(Get-NodeDe $N $T.Cmd).Count) { throw "PARADA: el agente en vivo dejó de correr (antes de $mes)" }
  $ini = [datetime]::ParseExact("$mes-01", 'yyyy-MM-dd', $INV); $fin = $ini.AddMonths(1).AddDays(-1)
  $t0 = Hoy-CR; $nc = $env:NO_COLOR; $fc = $env:FORCE_COLOR; $env:NO_COLOR = '1'; $env:FORCE_COLOR = '0'
  Push-Location $N; try {
    node --import ./pos-bridge/register.mjs pos-bridge/backfill.ts --desde $ini.ToString('yyyy-MM-dd', $INV) --hasta $fin.ToString('yyyy-MM-dd', $INV) --pausa-ms 1000 | Tee-Object -Variable SALM
    $cod = $LASTEXITCODE
    [IO.File]::AppendAllLines($LOG, [string[]]@($SALM | ForEach-Object { Sin-Ansi ([string]$_) }), (New-Object Text.UTF8Encoding($false)))
  } finally { Pop-Location; $env:NO_COLOR = $nc; $env:FORCE_COLOR = $fc }
  if ($cod -ne 0) { throw "PARADA en $mes (código $cod): re-correr este bloque (reenviar no duplica)" }
  $R = Conteos-Dia @($SALM | ForEach-Object { [string]$_ })
  if (@($R.Dias).Count -eq 0) { throw "PARADA en $mes`: la salida no trae fe_sin_clave ni lineas_con_hora (¿código viejo?)" }
  if ($R.Errores -ne 0) { throw "PARADA en $mes`: $($R.Errores) día(s) con error" }
  if ($R.Invalidos -ne 0 -or $R.Cortos -ne 0) { throw "PARADA en $mes`: inválidos $($R.Invalidos) · días con guardados < tickets $($R.Cortos)" }
  if ($R.NoSalon -ne 0) { throw "PARADA en $mes`: no_salon = $($R.NoSalon) con el código nuevo (tiene que ser 0)" }
  if ($R.FeSinClave -ne 0) { throw "PARADA en $mes`: fe_sin_clave = $($R.FeSinClave): este mes ya se mandó; avisar a Claude (A7 de datos: re-backfill de $mes desde la carpeta de antes)" }
  $HECHOS[$mes] = (Hoy-CR).ToString('yyyy-MM-dd HH:mm', $INV); $dur = (Hoy-CR) - $t0
  $js = (New-Object PSObject -Property ([ordered]@{ corte_humo = $CORTE_HUMO; hechos = $HECHOS })) | ConvertTo-Json
  [IO.File]::WriteAllText("$PROG.tmp", $js, (New-Object Text.UTF8Encoding($false))); Move-Item -LiteralPath "$PROG.tmp" -Destination $PROG -Force
  "── $mes ok · tickets $($R.Tickets) · guardados $($R.Guardados) · no_salon 0 · fe_sin_clave 0 · con_hora $($R.ConHora)/$($R.Lineas) · $([math]::Round($dur.TotalMinutes, 1)) min"
}
$faltan = @($MESES_B1 | Where-Object { -not $HECHOS.ContainsKey($_) })
"B1 · hechos $($MESES_B1.Count - $faltan.Count) de $($MESES_B1.Count) · $(if ($faltan.Count) { 'faltan ' + ($faltan -join ', ') } else { 'COMPLETO' }) · CORTE_HUMO $CORTE_HUMO · log $LOG"
}
```
**Ve:** `── AAAA-MM ok · …` por mes y `B1 · hechos 8 de 8 · COMPLETO · CORTE_HUMO …`. **Se le pasa a Claude** → humo después.

## B0 · Opcional, en seco: ¿el PoS pisó claves FE después del 18-nov? (no envía · solo si sobra tiempo)
```powershell
& {
$N = Carpeta $NUEVA; $CORTE = Corte-Ventana
if (Backfill-Corriendo) { throw 'ya hay un backfill corriendo' }
$hasta = (Hoy-CR).Date.AddDays(-1); $d = [datetime]::ParseExact('2026-03-01', 'yyyy-MM-dd', $INV); $tot = 0; $dur = [TimeSpan]::FromMinutes(3)
while ($hasta -ge $d) {
  $ini = New-Object DateTime($hasta.Year, $hasta.Month, 1); if ($ini -lt $d) { $ini = $d }
  if ((Hoy-CR) + $dur + [TimeSpan]::FromMinutes(1) -gt $CORTE) { "CORTE 15:45: B0 queda hasta $($hasta.ToString('yyyy-MM', $INV)) (no hace falta terminarlo)"; break }
  $t0 = Hoy-CR; $nc = $env:NO_COLOR; $fc = $env:FORCE_COLOR; $env:NO_COLOR = '1'; $env:FORCE_COLOR = '0'
  Push-Location $N; try { $S = @(node --import ./pos-bridge/register.mjs pos-bridge/backfill.ts --desde $ini.ToString('yyyy-MM-dd', $INV) --hasta $hasta.ToString('yyyy-MM-dd', $INV) --dry-run --pausa-ms 1000 | ForEach-Object { [string]$_ }); $cod = $LASTEXITCODE } finally { Pop-Location; $env:NO_COLOR = $nc; $env:FORCE_COLOR = $fc }
  if ($cod -ne 0) { throw "B0 falló en $($ini.ToString('yyyy-MM', $INV)) (código $cod): no importa, se avisa" }
  $R = Conteos-Dia $S; if (-not $R.EsDry -or $R.Guardados -ne 0) { throw 'PARADA: B0 no fue en seco' }
  $tot += $R.FeSinClave; $dur = (Hoy-CR) - $t0
  "── $($ini.ToString('yyyy-MM', $INV)) · fe_sin_clave $($R.FeSinClave) · con_hora $($R.ConHora)/$($R.Lineas)"
  $hasta = $ini.AddDays(-1)
}
"B0 · fe_sin_clave total $tot (esperado: 44 en 2026-03 y 631 en 2026-04, que prod ya tiene en null; cualquier otro mes > 0 = el PoS pisó claves nuevas: NO se re-backfillea, decide el dueño) · nada enviado"
}
```

---

# Parte C · horas del histórico (D0 y B2) · otro día, con la firma de este bloque

‹nuevo C› Desde el 11-dic la PC corre `agente-uni` en **`884a775`** y prod tiene la mig 250 + Edge `ingest-ndf` v47. Las
horas llegan, pero **`pedido_preparando_en` y `pedido_sirve_en` vienen siempre vacías**. Esta parte (1) mide si es el
PoS (D0) y (2) carga las horas de todo el histórico (B2), sin duplicar nada. **El agente NO cambia:** la carpeta sigue en
`884a775`; D0 trae un solo archivo de diagnóstico y lo borra al terminar; B2 usa el `backfill.ts` de `884a775`.

## C.1 Diagnóstico: ¿código o dato?
- **Código: no se encontró error.** Las cinco horas siguen el mismo camino (catálogo `esquema.ts` → `CONVERT(…, 120)`
  → `cierreConZona` → regla «todas iguales o null» → `normalizarLinea` → `_pos_ndf_instante` de la 250, leída en prod).
  `tiempos.test.ts` («diagnóstico») simula el SQL Server desde el texto del SELECT y lo prueba columna por columna;
  muerde si se cambia un nombre o se cruzan dos campos.
- **La muestra de prod no alcanza para decidir:** las 20 líneas con hora son de **4 facturas anuladas (`X`)** re-leídas
  a las 12:07 CR; las cerradas de ayer entraron a las 22:12 del 10-dic, antes de la Edge v47 (11:49 CR del 11-dic), y B1
  corrió 08:54–09:04 CR, también antes. Que una factura anulada no tenga «preparando» ni «sirve» es lo esperable.
- **Decide D0** (los conteos del PoS): columna ausente o vacía → **dato**; llena en el PoS y null en prod → **código**.

## C.2 B2: qué hace y por qué no duplica
- Meses **del más nuevo al más viejo**: el mes pasado → `2024-01` (los meses que el PoS no tiene salen «vacío» y se
  saltan). Prod hoy: **35 meses, 1.065 días (1.060 con ventas), 41.726 facturas, 234.896 líneas** (2024-01 → 2026-11).
- **Por cada mes: primero en seco**, con las mismas paradas; si el seco da algo raro, **ese mes no se manda** (queda
  «saltado» con el motivo y se sigue con el siguiente, porque no se envió nada). Después el envío real del mes.
- Paradas: `salonero_por_lineas_no_salon` ≠ 0 · `fe_sin_clave` ≠ 0 · `inválidos` · `guardados` < `tickets` · errores.
  En el seco → mes saltado. En el real → **PARADA** del bloque (el mes ya se mandó: Claude mira el humo).
- **Piloto:** con el progreso vacío, B2 manda **un solo mes** (el más nuevo) y para. Claude corre el humo; si da igual
  (salvo las horas), se vuelve a correr el bloque y sigue solo.
- Pausa de 1 s entre días; progreso en `C:\satori\c-horas\b2-progreso.json` (retoma); **no empieza un mes que no
  termine antes del corte** (`$CORTE_TXT`, la hora que diga Claude ese día).
- **Reenviar no duplica (leído en prod y medido en staging):** `pos_ndf_ingestar` hace upsert de tickets por
  `(local, numero_factura)` y **reemplaza** las líneas de esas facturas (borra + inserta) en una sola transacción.
  Staging (11-dic, transacción con ROLLBACK, mig 250 aplicada adentro): 2 facturas / 3 líneas ficticias mandadas dos
  veces → **mismas filas, misma huella**.
- **Ojo — la Edge NO protege contra null:** un tercer envío con `clave_fe` y una hora en null **las pisó** (medido). Lo
  que cuida que no se pierda un dato bueno es: la parada `fe_sin_clave` en el seco (la clave FE es lo único que el
  código nuevo manda en null a propósito), el piloto y las **huellas** del humo (cambian si cambia cualquier otro campo
  del ticket o de la línea).
- **Meses que se van a saltar (esperado):** `2026-03` (44) y `2026-04` (631): `fe_sin_clave` ≠ 0 por las claves ajenas
  que prod ya tiene en null (§3). Mandarlos no perdería nada, pero la regla es no mandarlos sin decisión del dueño.

## C.3 Tiempos (volúmenes de prod, solo lectura)
| Parte | Estimado | Base |
|---|---|---|
| Humo antes y después (Claude) | 2 × 1 min | la consulta corre en segundos en prod |
| D0 | **3–5 min** | `fetch` + 2 `SELECT` agrupados sobre `FAC_PedidosDet` (~235 mil líneas de factura desde 2024 en prod; las del pedido, del mismo orden) y `…App` |
| B2 piloto (2026-11, 30 días) | **4–6 min** + humo | seco ~2,5 s/día + real ~3 s/día (B1: 243 días en ~10 min) |
| B2 resto (34 meses, ~1.035 días) | **≈ 95–110 min** | 1.035 × ~5,5 s + ~10 s por mes de arranque de node |
| **Total** | **≈ 1 h 50 – 2 h 10** | se puede partir en dos ventanas: el corte para y retoma |

## C.4 Humo (Claude, prod, solo lectura)
`scripts/sql/horas_historico_humo.sql` con `CORTE_HUMO` = el que imprime B2 (el 1.º del mes en curso), **antes de B2,
después del piloto y al final**. Esperado en cada mes «ok»: `tickets`, `lineas`, `huella_tickets`, `huella_lineas`
**iguales**; `h_*` y `lineas_con_hora` **iguales o mayores**. Meses saltados: todo igual. Una huella distinta en un mes
«ok» → **PARAR** (vuelta atrás: re-backfill de ese mes desde la carpeta de antes de A5, si todavía existe; si no, avisar).

## D0 · ¿El PoS tiene y llena las cinco horas? (solo lectura · 3–5 min · no envía nada)
Trae `pos-bridge/diagnosticoHoras.ts` del SHA firmado **al lado** del agente (sin tocar el índice de git ni los archivos
que usa el agente), controla que sea el blob firmado, lo corre (solo `SELECT`, solo conteos) y lo **borra**.
```powershell
& {
$N = Carpeta $NUEVA; $T = Leer-Tarea
if ($T.Carpeta -ine $N) { throw 'la tarea no corre agente-uni: esta parte es para después del pase del 11-dic' }
if (Backfill-Corriendo) { throw 'hay un backfill corriendo' }
$h = git -C $N rev-parse HEAD; Ok 'rev-parse'; if ($h -cne $SHA_PC) { throw "agente-uni está en $h y no en 884a775…: PARAR y avisar" }
$s = git -C $N status --porcelain --untracked-files=no; Ok 'status'; if ($s) { throw 'agente-uni tiene cambios' }
git -C $N fetch origin $RAMA_C; Ok 'fetch'
$d = git -C $N diff --name-only $SHA_PC $SHA -- pos-bridge src supabase package.json package-lock.json; Ok 'diff'
if ((@($d) -join ',') -cne $ESPERADOS_C) { throw "entre 884a775 y el SHA firmado cambió otra cosa: $(@($d) -join ', ')" }
$REL = 'pos-bridge/diagnosticoHoras.ts'; $DST = Bajo $N $REL
if (Test-Path -LiteralPath $DST) { throw "$DST ya existe (¿D0 a medias?): revisarlo antes" }
try {
  # '--' entre comillas: PowerShell se come el -- suelto.
  git -C $N restore "--source=$SHA" --worktree '--' $REL; Ok 'traer el diagnóstico'
  $bD = git -C $N hash-object "--path=$REL" (Archivo $DST); Ok 'hash-object'
  $bR = git -C $N rev-parse "$($SHA):$REL"; Ok 'rev-parse del diagnóstico'
  if ("$bD".Trim() -cne "$bR".Trim()) { throw 'el diagnóstico no es el blob firmado' }
  $nc = $env:NO_COLOR; $fc = $env:FORCE_COLOR; $env:NO_COLOR = '1'; $env:FORCE_COLOR = '0'
  $t0 = Get-Date
  Push-Location $N; try { node --import ./pos-bridge/register.mjs $REL | Tee-Object -Variable SAL; Ok 'D0' } finally { Pop-Location; $env:NO_COLOR = $nc; $env:FORCE_COLOR = $fc }
} finally { if (Test-Path -LiteralPath $DST) { Remove-Item -LiteralPath $DST } }
if (Test-Path -LiteralPath $DST) { throw 'no se pudo borrar el diagnóstico' }
$L = @($SAL | ForEach-Object { Sin-Ansi ([string]$_) })
if (-not @($L | Where-Object { $_ -match '^D0 FIN\b' }).Count) { throw 'D0 no terminó (falta D0 FIN)' }
$s = git -C $N status --porcelain; Ok 'status final'; if ($s) { throw "agente-uni no quedó limpio: $s" }
@($L | Where-Object { $_ -like 'D0 VEREDICTO*' })
"D0 ok · $(@($L | Where-Object { $_ -match '^D0 FAC_' }).Count) meses-tabla · $([math]::Round(((Get-Date) - $t0).TotalMinutes, 1)) min · agente-uni limpio · nada enviado (pasarle TODA la salida a Claude)"
}
```
**Ve:** una línea `D0 FAC_PedidosDet AAAA-MM lineas=… preparando=… sirve=…` por mes, dos `D0 VEREDICTO` y `D0 ok`.
**Se le pasa a Claude** (son solo números). Si D0 dice «llena» y prod sigue en null, **no se hace B2**: es código.

## B2 · Re-backfill de horas de todo el histórico (seco + real por mes · piloto · corte · retoma)
Antes: **humo antes** (Claude, §C.4). Pegar en `$CORTE_TXT` la hora de corte que diga Claude ese día.
```powershell
& {
$CORTE_TXT = 'PEGAR-HH:MM'   # ← la hora de corte de HOY (CR), la que diga Claude
if ($CORTE_TXT -notmatch '^([01]\d|2[0-3]):([0-5]\d)$') { throw 'falta pegar la hora de corte (HH:MM) en $CORTE_TXT' }
$CORTE = (Hoy-CR).Date.AddHours([int]$Matches[1]).AddMinutes([int]$Matches[2])
if ((Hoy-CR) -ge $CORTE) { throw "ya pasó el corte ($CORTE_TXT)" }
$N = Carpeta $NUEVA; $T = Leer-Tarea
if ($T.Carpeta -ine $N -or $T.Estado -ne 'Running') { throw 'el agente en vivo no es agente-uni o no está corriendo' }
if (Backfill-Corriendo) { throw 'ya hay un backfill corriendo' }
$h = git -C $N rev-parse HEAD; Ok 'rev-parse'; if ($h -cne $SHA_PC) { throw "agente-uni está en $h y no en 884a775…: PARAR y avisar" }
$s = git -C $N status --porcelain --untracked-files=no; Ok 'status'; if ($s) { throw 'agente-uni tiene cambios' }
if (-not (Test-Path -LiteralPath $DIR_C)) { New-Item -ItemType Directory -Path $DIR_C | Out-Null }
$V = Carpeta $DIR_C; $PROG = Join-Path $V 'b2-progreso.json'
$HECHOS = @{}; $SALTADOS = @{}; $piloto = $false
$ini0 = (Hoy-CR).Date.AddDays(1 - (Hoy-CR).Day); $CORTE_HUMO = $ini0.ToString('yyyy-MM-dd', $INV)
if (Test-Path -LiteralPath $PROG) {
  $pg = [IO.File]::ReadAllText($PROG) | ConvertFrom-Json; $CORTE_HUMO = [string]$pg.corte_humo; $piloto = [bool]$pg.piloto
  foreach ($pr in @($pg.hechos.PSObject.Properties)) { $HECHOS[$pr.Name] = [string]$pr.Value }
  foreach ($pr in @($pg.saltados.PSObject.Properties)) { $SALTADOS[$pr.Name] = [string]$pr.Value }
  "retoma: hechos $($HECHOS.Count) · saltados $($SALTADOS.Count) · CORTE_HUMO $CORTE_HUMO"
}
$fin0 = [datetime]::ParseExact($CORTE_HUMO, 'yyyy-MM-dd', $INV)
$MESES = @(); $m = $fin0.AddMonths(-1); while ($m -ge [datetime]'2024-01-01') { $MESES += $m.ToString('yyyy-MM', $INV); $m = $m.AddMonths(-1) }
function Guardar-B2 {
  $js = (New-Object PSObject -Property ([ordered]@{ corte_humo = $CORTE_HUMO; piloto = $piloto; hechos = $HECHOS; saltados = $SALTADOS })) | ConvertTo-Json
  [IO.File]::WriteAllText("$PROG.tmp", $js, (New-Object Text.UTF8Encoding($false))); Move-Item -LiteralPath "$PROG.tmp" -Destination $PROG -Force
}
function Correr-Mes([string]$mes, [bool]$seco) {
  $i = [datetime]::ParseExact("$mes-01", 'yyyy-MM-dd', $INV); $f = $i.AddMonths(1).AddDays(-1)
  $a = @('--import', './pos-bridge/register.mjs', 'pos-bridge/backfill.ts', '--desde', $i.ToString('yyyy-MM-dd', $INV), '--hasta', $f.ToString('yyyy-MM-dd', $INV), '--pausa-ms', '1000')
  if ($seco) { $a += '--dry-run' }
  $nc = $env:NO_COLOR; $fc = $env:FORCE_COLOR; $env:NO_COLOR = '1'; $env:FORCE_COLOR = '0'
  Push-Location $N; try {
    $S = @(node @a | ForEach-Object { Write-Host $_; [string]$_ }); $cod = $LASTEXITCODE
    [IO.File]::AppendAllLines($LOG, [string[]]@($S | ForEach-Object { Sin-Ansi $_ }), (New-Object Text.UTF8Encoding($false)))
  } finally { Pop-Location; $env:NO_COLOR = $nc; $env:FORCE_COLOR = $fc }
  New-Object PSObject -Property @{ Cod = $cod; S = $S }
}
$LOG = Join-Path $V ('b2-' + (Hoy-CR).ToString('yyyy-MM-dd_HHmm', $INV) + '.log')
$dur = [TimeSpan]::FromMinutes(6)
foreach ($mes in $MESES) {
  if ($HECHOS.ContainsKey($mes) -or $SALTADOS.ContainsKey($mes)) { continue }
  if ((Hoy-CR) + $dur + [TimeSpan]::FromMinutes(1) -gt $CORTE) { "CORTE $($CORTE_TXT): no se empieza $mes. Se retoma con este mismo bloque."; break }
  if ((Get-ScheduledTask -TaskName $TAREA).State -ne 'Running' -or -not @(Get-NodeDe $N $T.Cmd).Count) { throw "PARADA: el agente en vivo dejó de correr (antes de $mes)" }
  $t0 = Hoy-CR
  # 1. En seco: si algo es raro, este mes NO se manda (no se envió nada: se sigue con el siguiente).
  $x = Correr-Mes $mes $true
  if ($x.Cod -ne 0) { throw "PARADA en $mes (en seco, código $($x.Cod)): nada enviado; re-correr este bloque" }
  $R = Conteos-Dia $x.S
  if (-not $R.EsDry -or $R.Guardados -ne 0) { throw "PARADA en $mes`: el seco no fue en seco" }
  if (-not $R.Prod) { throw 'PARADA: el .env no apunta al ingest de prod (yiczgdti…)' }
  $raro = @()
  if ($R.Tickets -eq 0) { $raro += 'vacío en el PoS' }
  else {
    if (@($R.Dias).Count -eq 0) { $raro += 'sin conteos por día (¿código viejo?)' }
    if ($R.Errores -ne 0) { $raro += "errores $($R.Errores)" }
    if ($R.Invalidos -ne 0) { $raro += "inválidos $($R.Invalidos)" }
    if ($R.NoSalon -ne 0) { $raro += "no_salon $($R.NoSalon)" }
    if ($R.FeSinClave -ne 0) { $raro += "fe_sin_clave $($R.FeSinClave)" }
  }
  if ($raro.Count) { $SALTADOS[$mes] = 'seco: ' + ($raro -join ' · '); Guardar-B2; "── $mes SALTADO (no se mandó) · $($SALTADOS[$mes])"; continue }
  $tkSeco = $R.Tickets
  # 2. Real.
  $x = Correr-Mes $mes $false
  if ($x.Cod -ne 0) { throw "PARADA en $mes (código $($x.Cod)): re-correr este bloque (reenviar no duplica)" }
  $R = Conteos-Dia $x.S
  if (@($R.Dias).Count -eq 0) { throw "PARADA en $mes`: la salida no trae conteos por día" }
  if ($R.Errores -ne 0) { throw "PARADA en $mes`: $($R.Errores) día(s) con error" }
  if ($R.Invalidos -ne 0 -or $R.Cortos -ne 0 -or $R.Guardados -lt $R.Tickets) { throw "PARADA en $mes`: inválidos $($R.Invalidos) · guardados $($R.Guardados) de $($R.Tickets)" }
  if ($R.NoSalon -ne 0 -or $R.FeSinClave -ne 0) { throw "PARADA en $mes`: no_salon $($R.NoSalon) · fe_sin_clave $($R.FeSinClave) en el envío real (el seco dio 0): avisar a Claude" }
  if ($R.Tickets -ne $tkSeco) { throw "PARADA en $mes`: el seco leyó $tkSeco facturas y el real $($R.Tickets): avisar a Claude" }
  $HECHOS[$mes] = (Hoy-CR).ToString('yyyy-MM-dd HH:mm', $INV); $dur = (Hoy-CR) - $t0
  "── $mes ok · tickets $($R.Tickets) · guardados $($R.Guardados) · con_hora $($R.ConHora)/$($R.Lineas) · $([math]::Round($dur.TotalMinutes, 1)) min"
  if (-not $piloto) { $piloto = $true; Guardar-B2; "PILOTO: se mandó solo $mes. Pasarle a Claude el humo (§C.4); si da bien, volver a correr este bloque."; break }
  Guardar-B2
}
$faltan = @($MESES | Where-Object { -not ($HECHOS.ContainsKey($_) -or $SALTADOS.ContainsKey($_)) })
"B2 · hechos $($HECHOS.Count) · saltados $($SALTADOS.Count)$(if ($SALTADOS.Count) { ' (' + (@($SALTADOS.Keys | Sort-Object | ForEach-Object { "$_ = $($SALTADOS[$_])" }) -join '; ') + ')' }) · de $($MESES.Count) · $(if ($faltan.Count) { 'faltan ' + $faltan.Count } else { 'COMPLETO' }) · CORTE_HUMO $CORTE_HUMO · log $LOG"
}
```
**Ve:** el piloto (`── 2026-11 ok` y `PILOTO: …`); después de correrlo otra vez, `── AAAA-MM ok` / `SALTADO` por mes y
`B2 · … COMPLETO`. **Se le pasa a Claude** → humo después (§C.4). Los meses saltados se deciden aparte (no se reintentan solos).

## 10. Firma y bitácora
- **Firma del dueño:** _(fecha, hora −06:00 y SHA)_. **Firma de #517 (250 + Edge):** _(aparte)_. **Control:** _(quién)_.

| Paso | Esperado | Obtenido |
|---|---|---|
| A0 | `07782e4…` (o `89c5aa4…` con aviso) limpio · Running · antes de 14:15 | |
| A1 · A2 · A3 | SHA y árboles · 11 archivos (12 desde `89c5aa4`) · `.env` idéntico · 521 en verde | |
| A4 · en seco | no_salon 0 · fe_sin_clave 0 · por_lineas ≤ 30 % · `con_hora` (se anota) · s/día | |
| A5 · A6 | `HORA_CAMBIO` −06:00 · ~30 s · `last_poll_at` avanza · `last_error` null | |
| Humo antes | §8 (se anotan) | |
| B1 | 8 de 8 · no_salon 0 · fe_sin_clave 0 · min por mes | |
| Humo después | §8: `no_salon_con_salonero` de los 8 meses → 0 (−90) · el resto = | |
| B0 (opcional) | fe_sin_clave solo en 2026-03/04 | |
| C · humo antes | `horas_historico_humo.sql` (se guarda la salida) | |
| D0 | `D0 FIN` · veredicto de preparando y sirve en las dos tablas · minutos | |
| B2 · piloto | 2026-11 ok · humo: tickets, líneas y huellas **=**, horas **↑** | |
| B2 | hechos N · saltados (motivo; esperado 2026-03 y 2026-04 por `fe_sin_clave`) · min | |
| C · humo después | §C.4: huellas **=** en los meses hechos · horas **↑** · saltados **=** | |
