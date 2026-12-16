# Pase a PROD de la mig 273 (cruce foto ↔ FE: monto del pago como respaldo) — CON FIRMA

⛔ No se mergea ni se aplica sin la firma del dueño por chat sobre el SHA de cabeza del PR (Gate verde de ESE SHA).
Reemplaza una función (`fe_conciliacion`); no cambia esquema, montos, pagos ni `cash_movements`.

Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron, sin pg_net; nada bajo
`supabase/functions/`). Rama `claude/cruce-monto-pago` rebasada sobre `main` `7d59037d` (ya trae #561, la 272); la cabeza a
firmar es la del PR (ronda 3), con su Gate. Prod y staging en ledger **272** (leído 16-dic). Ejecución = sesión coordinadora
del día · control = el dueño (firma + validación física corta, §6). La 272 no toca `fe_conciliacion`; la guarda de la 273 mira
la huella de la función.
Verificador independiente: pendiente (plata/esquema: lo pide el coordinador).

## 1. Qué pasa y qué no

**Pasa (solo `fe_conciliacion`):**
- **Monto del pago** de una foto = `amount_crc` o `amount_usd` del movimiento ligado (`documents.linked_movement_id`),
  solo si es egreso (mercadería u operativo) **no rechazado**, en **una** moneda, la foto trae **una** factura y ese pago
  no está ligado a **otra** foto. Si no, la foto no tiene respaldo.
- **Ronda 2 (verificador):** el pago tiene que estar en la **misma moneda que se leyó en la foto** (es la regla con la que
  `_fe_cruce_aplicar` acepta la pareja; antes la 273 podía proponer una pareja que «Es esta recepción» rechazaba por «otra
  moneda» y la factura quedaba trabada: 1 caso en prod) y **no** puede ser el pago de un grupo 207/211 (`fe_pago_grupos`
  vigente: paga varias facturas, su monto no es el de esta foto).
- **Ronda 3 (doble pago):** una factura que ya tiene un pago de grupo vigente (207/211, la 264 o el pendiente que genera la
  272, origen `fe_servicio_272`) no toma candidatas por el monto de otro pago, y por la regla 2 de siempre solo se cruza con
  una foto de **su** pago. En prod: 75 facturas con grupo, ninguna con foto: no cambia nada hoy.
- **Regla 2:** lo de hoy queda igual (`cand_f`). Se suman candidatas por el monto del pago (`cand_p`) con la misma cédula,
  local, ventana y margen de la factura, **solo** entre facturas sin ninguna candidata por la foto y fotos que no son
  candidatas de ninguna factura por su total. Así lo que ya calza por la foto no cambia ni gana rivales. Más de una
  candidata = «para revisar» o «exacta por confirmar», como siempre.
- **Clave y cruce a mano:** la pareja no cambia; si el total leído falta o no calza y el monto del pago sí, el estado sale
  con el monto del pago («conciliada» en vez de «montos distintos»).
- **Ronda 2 · total legible que no calza:** si la foto trae un total legible distinto y cruzó por el monto del pago, queda
  «conciliada» con `revisar_foto = true` y motivo «el total leído en la foto no calza: quedó por el monto del pago · revisar
  foto». Elegido sobre «montos distintos»: la plata del cajero calza con la factura (lo raro es la lectura de la foto), la
  pareja y los costos no cambian entre las dos opciones (242 y 264 tratan igual `conciliada` y `montos_distintos`) y no
  mete un cruce automático nuevo a «montos distintos». Sin total legible: conciliada limpia.
- **Salida:** `comprobantes[].monto_fuente` (`foto` | `pago` | null), `comprobantes[].revisar_foto` y
  `candidatos[].por_pago`. `metodo` no cambia.
- **Pantalla** (Inventario → «🔗 Cruce de compras»): «✓ Conciliada · por monto del pago» (y « · revisar foto» en color de
  alerta si la foto tenía otro total) y, en «Para decidir», la recepción «· por monto del pago».
- **Costos (sin tocar la 242):** en las facturas que pasan a «conciliada», `inv_compras_sincronizar` cuenta las compras por
  las **líneas de la FE** y deja «reemplazada» (`fe_llego`) la foto con líneas de esa recepción, igual que con cualquier
  conciliada de hoy (I3: una sola compra vigente). Antes de la 273 esas fotos contaban solas.

**No pasa:** `_fe_cruce_aplicar` (226/260), `_fe_fotos_ventana` (239/260), la 264 (lee la salida; no se toca), grupos
207/211, cuenta corriente 235, la 272, el corte (209), I10, margen, ventana, montos, estados de pago, `cash_movements`
(I5), sagrados. Sin cruce automático nuevo (`cruce_exacta_auto` sigue apagado).

## 2. Huellas

- Guarda: md5 sin espacios de `prosrc` de `fe_conciliacion` = `5f3756776e1fb7224cb1a120dc608e17` (la de la 260; leída en
  PROD y en staging en solo lectura el 16-dic con ledger 272) y la 273 no está en el ledger. Si no calza, para sin tocar
  nada (caso 90; mutación `sin_guarda` → cae 90).
- Huella después (ronda 3): `7d8d2d4acc86b578799a6570f55d6263` (la misma en local y en staging con el texto literal, §3); `anon` sin `execute`.
- `pg_get_functiondef` de la viva en prod (16-dic): md5 `41073b931102d6b1c792ce0b4e8c880f` (para comparar a mano).
- Blob de `supabase/migrations/273_fe_cruce_monto_del_pago.sql`: anotar al firmar.

## 3. Medición en PROD (solo lectura, 16-dic, ledger 272) y tiempos en staging

**Ronda 3** (cuerpo de la ronda 3): «antes» = la `fe_conciliacion(null, 120)` VIVA llamada como owner (JWT, `begin read
only … rollback`); «después» = el cuerpo de la 273 en línea en la misma transacción (prod es solo lectura: no se crea
nada). Huella viva = la de la 260.

| Dato | Valor |
|---|---|
| Facturas del período | 313 |
| Cambian | **8** |
| Cambian de pareja | **0** |
| Conciliadas que cambian | **0** |
| Facturas con pago de grupo (75, todas de la 264) que cambian | **0** |
| Pasan a «Conciliada · por monto del pago» | **7** (4 limpias · **3 «revisar foto»**) |
| Pasan a «Para revisar» | 1 |
| Proveedores tocados | 4 |
| La factura en dólares con pago en dólares y foto leída en colones | sigue «FE sin recepción», sin candidatas |

Ronda 1 (para comparar): cambiaban 9; la de más era esa factura en dólares, que quedaba «exacta por confirmar» con un botón
que la base rechazaba («otra moneda»).

**Tiempos en staging (ronda 3, P2):** `hwiatgic…`, ledger 272, UNA transacción que termina abortada (sin pg_net): se cargan
1400 facturas y 1000 fotos con pago (ficticias, 40 proveedores, 110 días), se miden las RPC como owner (mediana de 3), se
corre el **texto literal** de `supabase/migrations/273_fe_cruce_monto_del_pago.sql` (sin sus líneas `begin;`/`commit;`,
con su guarda y su bloque de huella), se vuelve a medir y se aborta. La huella quedó `7d8d2d4acc86b578799a6570f55d6263`,
la misma que en local (compila igual). Después, staging sigue con la huella de la 260.

| RPC (owner) | antes (260) | después (273) |
|---|---|---|
| `fe_conciliacion(null, 120)` | 119 ms | 138 ms |
| `fe_cruce_gemelas(null)` | 137 ms | 145 ms |
| `fe_pago_exactas(null, true)` | 176 ms | 148 ms |
| `fe_cobertura_fotos(hoy − 90, hoy, null)` | 1141 ms | 1153 ms |

`fe_cruce_resolver` y `fe_cruce_gemelas_confirmar` escriben: no se midieron (llaman a la misma `fe_conciliacion`).

## 4. Humo

**Antes** (prod, solo lectura):
1. `select max(version) from supabase_migrations.schema_migrations` = 272.
2. Huella de §2 = `5f3756776e1fb7224cb1a120dc608e17`.
3. Como owner (JWT en `begin read only … rollback`): `fe_conciliacion(null, 120)` → anotar cuántas `conciliada`.

**Después** (prod, solo lectura):
1. Ledger con una fila `273`; huella `7d8d2d4acc86b578799a6570f55d6263`; `anon` sin `execute`.
2. `fe_conciliacion(null, 120)`: `conciliada` = antes + ~7 (cambia con el día; ~3 con `revisar_foto`); ninguna factura que tenía
   `document_id` lo cambia; las nuevas con `monto_fuente = 'pago'`.
3. `cash_movements`, `fe_cruces`, `fe_pago_grupos` sin cambios.
4. Caja → Pendientes (264) carga igual.

## 5. Vuelta atrás

`scripts/sql/273_rollback.sql` como migración NUEVA (regla 10: el `.sql` de la 273 se queda en main). Devuelve el cuerpo
exacto de la 260 (guarda por huella; casos 91 y 91b). Sin datos que deshacer: la 273 no escribe filas. Las decisiones a
mano tomadas con la 273 quedan (con la 260 su estado vuelve a salir del total leído).

## 6. Validación física (corta)

Owner, Inventario → «🔗 Cruce de compras»: una factura del proveedor de pescado que estaba «FE sin recepción» y cuya foto
no tiene total aparece «✓ Conciliada · por monto del pago». En Caja → Pendientes, ese pago muestra el mismo estado. El
cajero no ve nada nuevo.

## 7. Qué NO se verificó

- Batería (`scripts/sql/273_pruebas.py`), ronda 3: Postgres 16 **local** (base hasta la 259 + `suppliers.cedula` + la 260;
  md5 de la función = prod) **30/30 y 22 mutaciones que muerden** (ronda 3: `una_factura` → N, `solo_egresos` → T,
  `revisar_solo_conciliada` → X, `grupo_factura_p` → V, `grupo_factura_f` → V2, `grupo_f_total` → V3). La batería de staging
  de la ronda 2 (20/20) fue sobre el cuerpo anterior; en la ronda 3 en staging se corrió el texto literal con los tiempos
  (§3), no la batería. En la base local el check de `fe_pago_grupos.origen` no conoce `fe_servicio_272`: el caso V usa un
  grupo sin origen (la regla mira cualquier grupo vigente).
- La batería ya no castea a `public.movement_status`: en staging y prod `status` es texto (en la base local, el enum); el
  `status` va como literal y entra en los dos.
- El «después» de la medición es el cuerpo en línea, no la función creada (prod es solo lectura).
- Pantalla: prueba de render; sin recorrido en staging.

## 7b. Después del merge: ventana del proveedor de pescado (fuera del repo)

Script de datos de la ventana del proveedor de pescado (+ su vuelta atrás), fuera del repo, con la decisión del dueño: **3 días antes y 30
después** (30 = el valor por defecto; lo que cambia es «antes», 15 → 3). Se corre **después** del merge de la 273: la guarda
exige la 273 en el ledger y que sea la última versión (`max = 273`); otro ledger → re-firmar. Huellas sha256 (sin cambios
en la ronda 3): script `c5bf59e061b90de3bdf6c80c419e9f7dc8c5b809f37021d8f8acdc85cc57dd57` · vuelta atrás
`f46d190a239263b93e05811279bcdf632843051ecfdc4cb6b13eb5fd40007731`.

## 8. Firma y bitácora

| Paso | Quién | Hora CR | Resultado |
|---|---|---|---|
| Firma del SHA | dueño | | |
| Humo antes | coordinador | | |
| Merge (Branching) | coordinador | | |
| Humo después | coordinador | | |
