# Pase a PROD de la mig 265 (conteo: agregar el producto que falta en el lugar) — CON FIRMA

⛔ No se mergea ni se aplica sin la firma del dueño por chat sobre el SHA de cabeza del PR (Gate verde de ESE SHA).
Toca esquema (`inv_ubicar_propuestas`: fuente `aparato`, dos columnas, `creado_por` admite null solo con esa fuente) y
reemplaza dos funciones de la 251; crea dos funciones abiertas al aparato (anon con credencial). No toca plata ni
`cash_movements` (I5).

Vía: **merge → Branching** (regla 1; sin Edge, sin secretos, sin cron, sin pg_net; nada bajo `supabase/functions/`).
Va **después** del PR «App Satori Conteo» (#546), que no tiene migración. Ejecución = sesión coordinadora del día ·
control = el dueño (firma + validación física corta, §6).

## 1. Qué pasa y qué no

**Pasa:**
- `inv_ubicar_propuestas` (251): fuente nueva `aparato`, columnas `aparato_id` (`inv_dispositivos`) y `empleado_id`
  (`employees`), check `inv_ubicar_propuestas_aparato_ck`, una pendiente `aparato` por (lugar, producto).
- `inv_aparato_productos(credencial, área)`: productos activos que admite el área y que no se cuentan en la otra área del
  local, con los lugares del área donde ya están. Solo id, nombre, unidad y lugares.
- `inv_aparato_agregar(credencial, lugar, producto, empleado)`: el lugar tiene que ser del local y de un área del
  aparato; el producto, activo, del local y del área; no en la otra área; el empleado, del local. Si ya está en el
  lugar, no hace nada (`ya_estaba`). Suma el producto al final del lugar (`inv_producto_lugar`, `por` = quien habilitó
  el aparato) y deja la propuesta `aparato` «pendiente» con aparato, empleado y hora. Topes: 30 por aparato en 24 h y
  15 pendientes por lugar (54000).
- `inv_ubicar_pendientes` (251, reemplazada): «Por confirmar» suma lo agregado en el conteo (mientras siga en el lugar),
  con `agregado_por`, `aparato` y `agregado_en`.
- `inv_ubicar` (251, reemplazada): «✓ Va acá», «Otro lugar», «Sacar» y «✗» resuelven también la propuesta `aparato`.
- Pantalla del aparato (app «Satori Conteo» y `/aparato/conteo`): en el buscador del lugar, «+ Agregar a <lugar>».

**No pasa:** conteos, envíos, aprobaciones, stock, `inv_productos`, `inv_movimientos`, catálogo del conteo (lo nuevo
aparece solo porque lee `inv_producto_lugar`), `cash_movements` (I5), sagrados.

## 2. Huellas

- Guarda (`md5(pg_get_functiondef(...))`, staging 14-dic, ledger 264): `inv_ubicar_pendientes(text,text)`
  `6abcb0d574973731ed74ab9e9673ac42` · `inv_ubicar(text,text,uuid,text,uuid,uuid)` `f5f137c3ae0a1d5e5867d8a6bf2f350c` ·
  las dos funciones nuevas y las columnas no existen. Si algo no calza, para sin tocar nada.
- **Prod (ledger 264, 14-dic, verificador, solo lectura):** las dos huellas **coinciden** con staging
  (`6abcb0d5…` / `f5f137c3…`). Re-leerlas igual el día del pase: si cambian, la guarda para el Branching sin tocar nada.
- Blob de `supabase/migrations/265_inv_conteo_agregar_aparato.sql`: anotar al firmar.

## 3. P2 (medición)

| Dato | Valor |
|---|---|
| Batería en staging (14-dic, ROLLBACK) | **265-OK**: 14/14 casos, 13/13 mutaciones muerden, rollback ok |
| `inv_ubicar_pendientes` con la 265, datos reales de staging | santa-teresa/barra 86 por confirmar · 10 ms; cocina 43 · 5 ms |
| **Prod** (verificador, solo lectura, 5 corridas) · catálogo del conteo | Barra 3,5 ms (210 ubicaciones) · Cocina 2,1 ms (151) |
| Prod · «Por confirmar» (`inv_ubicar_pendientes`) | Barra 21 ms · Cocina 19 ms |
| Prod · lista de productos para agregar (consulta de `inv_aparato_productos`) | Barra 7,7 ms (20 KB) · Cocina 16 ms (313 productos, 38 KB) |
| Prod · costo de la 265 sobre «Por confirmar» | < 1 ms extra |

## 4. Humo

**Antes** (prod, `begin read only … rollback`): ledger = 264 (o la última); las dos huellas del §2;
`select count(*) from inv_ubicar_propuestas` → N; `select count(*) from inv_producto_lugar where activo` → M.

**Después** (prod, solo lectura):
1. Ledger = 265. `to_regprocedure('public.inv_aparato_agregar(text,uuid,uuid,uuid)')` e
   `…inv_aparato_productos(text,text)` no nulos, con `execute` para anon y authenticated y sin `public`;
   `inv_ubicar_pendientes` e `inv_ubicar` sin `execute` para anon.
2. `inv_ubicar_pendientes('santa-teresa', 'barra')` como owner (JWT): mismo «por confirmar» que antes (no hay
   `aparato` todavía) y tiempo parecido.
3. N y M iguales; `cash_movements` sin cambios.

## 5. Vuelta atrás

- Un producto agregado por error: Lugares → Ubicar productos → Por confirmar → «Sacar» o «✗» (o desde «Lugares»).
- Toda la 265: `scripts/sql/265_rollback.sql` como migración NUEVA (regla 10). Saca las dos funciones, vuelve
  `inv_ubicar_pendientes` e `inv_ubicar` al texto EXACTO de la 251 (el md5 vuelve igual; lo prueba
  `invConteo.contrato265.test.ts` y la batería), borra solo las propuestas `aparato` y las columnas.
  **Se pierde ese rastro:** quién agregó cada producto desde el aparato, en qué aparato y cuándo (y si estaba por
  confirmar, confirmado, movido o sacado). Si hace falta conservarlo, copiar antes
  `select * from inv_ubicar_propuestas where fuente = 'aparato'`. Lo agregado queda
  en su lugar como asignación común. La pantalla sin la 265: «+ Agregar» da error al tocarlo; el conteo sigue igual.

## 6. Validación física (corta) y primer día

- En la tablet (Satori Conteo, aparato de prueba): en un lugar, «🔍 Buscar producto» → escribir uno que no está →
  «+ Agregar a <lugar>» → tocarlo → aparece al final de la lista con el teclado abierto y el aviso «… agregado a <lugar>.
  Queda por confirmar para el jefe del área». Contarlo y enviar.
- En la app grande (owner o jefe del área): Lugares → Ubicar productos → **Por confirmar**: aparece en ese lugar.
  La fila dice «Agregado desde el aparato · <quién> · <aparato>». «✓ Va acá» lo confirma; «✗» lo saca.
- Primer día: cuántas propuestas `aparato` y cuántas se confirmaron o sacaron; ningún aparato cerca del tope.
