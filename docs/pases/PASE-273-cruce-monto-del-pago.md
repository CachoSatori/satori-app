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
- **Regla 2:** lo de hoy queda igual (`cand_f`). Se suman candidatas por el monto del pago (`cand_p`) con la misma cédula,
  local, ventana y margen de la factura, **solo** entre facturas sin ninguna candidata por la foto y fotos que no son
  candidatas de ninguna factura por su total. Así lo que ya calza por la foto no cambia ni gana rivales. Más de una
  candidata = «para revisar» o «exacta por confirmar», como siempre.
- **Clave y cruce a mano:** la pareja no cambia; si el total leído falta o no calza y el monto del pago sí, el estado sale
  con el monto del pago («conciliada» en vez de «montos distintos»).
- **Salida:** `comprobantes[].monto_fuente` (`foto` | `pago` | null) y `candidatos[].por_pago`. `metodo` no cambia.
- **Pantalla** (Inventario → «🔗 Cruce de compras»): «✓ Conciliada · por monto del pago» y, en «Para decidir», la
  recepción «· por monto del pago».

**No pasa:** `_fe_cruce_aplicar` (226/260), `_fe_fotos_ventana` (239/260), la 264 (lee la salida; no se toca), grupos
207/211, cuenta corriente 235, la 272, el corte (209), I10, margen, ventana, montos, estados de pago, `cash_movements`
(I5), sagrados. Sin cruce automático nuevo (`cruce_exacta_auto` sigue apagado).

## 2. Huellas

- Guarda: md5 sin espacios de `prosrc` de `fe_conciliacion` = `5f3756776e1fb7224cb1a120dc608e17` (la de la 260; leída en
  PROD y en staging en solo lectura el 16-dic con ledger 271) y la 273 no está en el ledger. Si no calza, para sin tocar
  nada (caso 90; mutación `sin_guarda` → cae 90).
- Huella después: `a0e2e66b296a95c3e40bcb865250f17e`; `anon` sin `execute`.
- `pg_get_functiondef` de la viva en prod (16-dic): md5 `41073b931102d6b1c792ce0b4e8c880f` (para comparar a mano).
- Blob de `supabase/migrations/273_fe_cruce_monto_del_pago.sql`: anotar al firmar.

## 3. Medición en PROD (solo lectura, 16-dic, ledger 271) y P2

Comparación del cuerpo de la 260 contra el de la 273 corridos en línea en una sola consulta de solo lectura (sin crear
nada), 120 días, todos los locales:

| Dato | Valor |
|---|---|
| Facturas del período | 316 |
| Cambian | 9 |
| Cambian de pareja | **0** |
| Conciliadas que cambian | **0** |
| Pasan a «Conciliada» (por monto del pago) | **7**, en 3 proveedores (pescado 5 · otros 1 y 1) |
| Pasan a «Exacta por confirmar» | 1 |
| Pasan a «Para revisar» (dos pagos posibles) | 1 |
| Clave o a mano: «montos distintos» → «conciliada» | 0 |
| Proveedor de pescado, abiertas desde el 1-nov | 15 → 10 (de esas, 2 «exacta por confirmar» de un toque) |

P2 (volumen parecido al de prod, Postgres 16 local: 1400 facturas, 1000 fotos, 120 días): la 260 ~160–200 ms, la 273
~200 ms. **NO medido en staging** (ver §7).

## 4. Humo

**Antes** (prod, solo lectura):
1. `select max(version) from supabase_migrations.schema_migrations` = 271 o 272.
2. Huella de §2 = `5f3756776e1fb7224cb1a120dc608e17`.
3. Como owner (JWT en `begin read only … rollback`): `fe_conciliacion(null, 120)` → anotar cuántas `conciliada`.

**Después** (prod, solo lectura):
1. Ledger con una fila `273`; huella `a0e2e66b296a95c3e40bcb865250f17e`; `anon` sin `execute`.
2. `fe_conciliacion(null, 120)`: `conciliada` = antes + ~7 (cambia con el día); ninguna factura que tenía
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

- La batería (`scripts/sql/273_pruebas.py`) corrió en Postgres 16 **local** (base hasta la 259 + `suppliers.cedula` + la
  260; md5 de la función = prod): 21/21 y 13 mutaciones que muerden. **No** corrió en staging (el texto armado pasa
  los 60 KB y no entra por el conector en esta sesión).
- La medición de prod es una reimplementación en una consulta (cuerpos 260/273 en línea, sin `motivo`); no es la llamada
  a la función.
- Pantalla: prueba de render; sin recorrido en staging.

## 8. Firma y bitácora

| Paso | Quién | Hora CR | Resultado |
|---|---|---|---|
| Firma del SHA | dueño | | |
| Humo antes | coordinador | | |
| Merge (Branching) | coordinador | | |
| Humo después | coordinador | | |
