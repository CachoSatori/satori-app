# Pase a PROD de la mig 273 (cruce foto ↔ FE: monto del pago como respaldo) — CON FIRMA

⛔ No se mergea ni se aplica sin la firma del dueño por chat sobre el SHA de cabeza del PR (Gate verde de ESE SHA).
Reemplaza una función (`fe_conciliacion`); no cambia esquema, montos, pagos ni `cash_movements`.

Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron, sin pg_net; nada bajo
`supabase/functions/`). Rama `claude/cruce-monto-pago` sobre `main` `be9cec6a`. Ejecución = sesión coordinadora del día ·
control = el dueño (firma + validación física corta, §6). Orden: después de la 272 (#561) si entra antes; no depende de
ella (la 272 no toca `fe_conciliacion`; la guarda de la 273 mira la huella de la función, no el ledger).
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
  PROD y en staging en solo lectura el 16-dic con ledger 271) y la 273 no está en el ledger. Si no calza, para sin tocar
  nada (caso 90; mutación `sin_guarda` → cae 90).
- Huella después (ronda 2): `109bed943c1759da96137b5b9ec20c91`; `anon` sin `execute`.
- `pg_get_functiondef` de la viva en prod (16-dic): md5 `41073b931102d6b1c792ce0b4e8c880f` (para comparar a mano).
- Blob de `supabase/migrations/273_fe_cruce_monto_del_pago.sql`: anotar al firmar.

## 3. Medición en PROD (solo lectura, 16-dic, ledger 271) y P2

**Ronda 2** (cuerpo de la ronda 2): «antes» = la `fe_conciliacion(null, 120)` VIVA llamada como owner (JWT, `begin read
only … rollback`); «después» = el cuerpo de la 273 en línea en la misma transacción (sin crear nada; la conversión del
cuerpo a consulta se validó en local: misma salida que la función aplicada sobre la batería). Huella viva = la de la 260.

| Dato | Valor |
|---|---|
| Facturas del período | 316 |
| Cambian | **8** |
| Cambian de pareja | **0** |
| Conciliadas que cambian | **0** |
| Pasan a «Conciliada · por monto del pago» | **7** (4 limpias · **3 «revisar foto»**) |
| Pasan a «Para revisar» | 1 |
| Proveedores tocados | 4 |
| Factura …73ef45 (pago USD, foto leída CRC) | sigue «FE sin recepción», sin candidatas (en la ronda 1: «exacta por confirmar» con un botón que no andaba) |

Ronda 1 (para comparar): cambiaban 9 (7 conciliadas, 1 exacta por confirmar —la …73ef45—, 1 para revisar).

P2 (volumen parecido al de prod, Postgres 16 local: 1400 facturas, 1000 fotos, 120 días): la 260 ~160–200 ms, la 273
~200 ms. **NO medido en staging** (ver §7).

## 4. Humo

**Antes** (prod, solo lectura):
1. `select max(version) from supabase_migrations.schema_migrations` = 271 o 272.
2. Huella de §2 = `5f3756776e1fb7224cb1a120dc608e17`.
3. Como owner (JWT en `begin read only … rollback`): `fe_conciliacion(null, 120)` → anotar cuántas `conciliada`.

**Después** (prod, solo lectura):
1. Ledger con una fila `273`; huella `109bed943c1759da96137b5b9ec20c91`; `anon` sin `execute`.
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

- Batería (`scripts/sql/273_pruebas.py`), ronda 2: Postgres 16 **local** (base hasta la 259 + `suppliers.cedula` + la 260;
  md5 de la función = prod) **24/24 y 16 mutaciones que muerden** (nuevas: `moneda_foto` → Q, `grupo` → W,
  `sin_revisar` → R). **Staging** (`hwiatgic…`, ledger 271, en una transacción que termina abortada, sin pg_net): **20/20**
  (0, A, B, C, D, E, G, H, K, M, P, Q, R, S, U, W, Y, Z, Z2, I5); los casos 90–92 de vuelta atrás solo corren en local. Para que
  entre por el conector se mandó el cuerpo sin comentarios ni espacios repetidos y sin el bloque de huella (misma lógica;
  la huella se verifica en local). Después, la función de staging sigue con la huella de la 260. Mutaciones: solo en local.
- P2: no se volvió a medir el tiempo en la ronda 2 (el cambio suma dos condiciones por foto en `d1`); el de la ronda 1 queda
  como referencia.
- La batería ya no castea a `public.movement_status`: en staging y prod `status` es texto (en la base local, el enum); el
  `status` va como literal y entra en los dos.
- El «después» de la medición es el cuerpo en línea, no la función creada (prod es solo lectura).
- Pantalla: prueba de render; sin recorrido en staging.

## 7b. Después del merge: ventana del proveedor de pescado (fuera del repo)

Script de datos de la ventana del proveedor de pescado (+ su vuelta atrás), fuera del repo, con la decisión del dueño: **3 días antes y 30
después** (30 = el valor por defecto; lo que cambia es «antes», 15 → 3). Se corre **después** del merge de la 273: la guarda
exige la 273 en el ledger y que sea la última versión (`max = 273`); otro ledger → re-firmar. Huellas sha256 en el PR.

## 8. Firma y bitácora

| Paso | Quién | Hora CR | Resultado |
|---|---|---|---|
| Firma del SHA | dueño | | |
| Humo antes | coordinador | | |
| Merge (Branching) | coordinador | | |
| Humo después | coordinador | | |
