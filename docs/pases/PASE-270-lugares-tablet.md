# PASE-270 · Conteo: «Lugares y orden» en Satori Conteo (jefe del área, en la tablet)

**Firma del dueño requerida** (esquema y funciones que reemplazan otras). Rama `claude/lugares-tablet`. Decisión del dueño
(15-dic, pop-up): dentro de Satori Conteo, con el código del aparato; solo el jefe de esa área.
**Firma: PENDIENTE** (SHA a fijar en el PR).

## Qué hace y qué no
- Saca el «hacer» de `inv_lugar_guardar`, `inv_lugar_baja` e `inv_lugar_productos` (244/247) a tres internas con quién lo hace
  (`_inv_lugar_guardar_hacer`, `_inv_lugar_baja_hacer`, `_inv_lugar_productos_hacer`) y **reemplaza las tres** con guarda md5
  (R13: `30daf573…`, `6d372447…`, `c8a16288…`, leídas iguales en prod y staging el 15-dic). Mismo permiso
  (`_inv_puede_configurar`), mismos errores y mismo orden de chequeos: la app completa queda igual.
- Tabla nueva `inv_lugares_bitacora` (acción, lugar, producto, destino, antes, después, **empleado y aparato**, hora). RLS
  prendida, sin políticas ni grants.
- Aparato (anon y authenticated, la credencial es la llave como en la 244/265/269): `inv_aparato_lugares`,
  `inv_aparato_lugar_guardar`, `inv_aparato_lugares_ordenar`, `inv_aparato_lugar_baja`, `inv_aparato_lugar_ordenar`,
  `inv_aparato_lugar_sacar`. Todas exigen: aparato válido, área del aparato, empleado activo del local y **jefe vigente de
  esa área en ese local** (`inv_jefes_area`, la misma marca que mira `_inv_puede_configurar`); el lugar tiene que ser del local
  y del área del aparato.
- Frenos del conteo (267): baja solo de un lugar **vacío** y sin envío abierto sin aprobar; no se saca ni se mueve un producto
  ya contado en un envío sin aprobar de una fecha que todavía se puede enviar. Ordenar sí (lo contado va por producto).
- **(16-dic, precisión pedida por el verificador)** Qué queda en `creado_por` (lugar nuevo), `actualizado_por`, `baja_por` y
  `inv_producto_lugar.por` cuando el cambio viene de la tablet: `_inv_lugares_por(empleado)` = el `profile_id` del empleado
  si tiene usuario; si no, **el id del empleado** (`employees.id`, que NO es un perfil: estas columnas no tienen FK, así que
  un join con `profiles` da vacío para esos casos). El quién completo (empleado y aparato) está solo en
  `inv_lugares_bitacora`. Desde la app con usuario sigue siendo `auth.uid()`.
- **Límite conocido (16-dic):** la base no ve lo que otra tablet tiene sin enviar. Pasar o sacar un producto que otra tablet
  tecleó y no mandó hace que ese envío se rechace («un producto no está en este lugar»); la tablet reintenta sin ese
  producto y su número se pierde (o, si era lo único, queda rechazado). Avisado en la guía 6.16, Tarea 1 quater.
- **No** suma productos (eso es la encuesta y «Ubicar»). **No** toca conteos, stock, catálogo ni `cash_movements` (I5). Sin
  `pg_net`. Sagrados intactos. Un lugar dado de baja nunca se borra (`baja_en`).

## Responsables
- Ejecución: el merge (Branching) desde la sesión coordinadora del día.
- Control: otra persona/sesión que corre «Antes» y «Después» (no la misma que ejecuta).

## Prerrequisitos
- Vía: **merge → Branching** (no a mano).
- La **269** (#554) ya entró: prod = staging = **269** (15-dic). La 270 es la siguiente; ninguna otra reserva espera antes.
- Gate verde sobre el SHA firmado; check «Supabase Preview» en success.
- Los jefes marcados (Tarea 2 de la guía 6.16): al 15-dic, uno vigente en Barra y uno en Cocina de Santa Teresa.

## Antes (solo lectura en PROD `yiczgdtirrkdvohdquzf`)
1. Ledger: `select max(version) from supabase_migrations.schema_migrations` → la 270 no está (al 15-dic: 269).
2. `md5(pg_get_functiondef(...))` de las tres RPC = `30daf573f26c8502b2faa1d32fc38961`, `6d372447f9506455f82a837b9b616e3d`,
   `c8a162888470e620d4af8a4741414b23` (lo hace también el bloque `$guarda270$`, que se para si no coinciden).
3. Humo: `select area, count(*) from public.inv_lugares where baja_en is null group by 1` y
   `select count(*) from public.inv_producto_lugar where activo` (15-dic: Barra 4 lugares / 212 asignaciones, Cocina 13 / 153).
   Después del pase tienen que ser iguales: la 270 no cambia datos.

## P2 (medición)
- PROD (solo lectura, 15-dic): Santa Teresa Barra 4 lugares y 212 asignaciones; Cocina 13 lugares y 153 asignaciones.
- STAGING, en transacción descartada: `inv_aparato_lugares` con los locales reales 3–4 ms; sintético (41 lugares, 2.400
  productos, 2.400 líneas de conteo abiertas): leer 52–71 ms, ordenar 60 productos 13–14 ms, ordenar 41 lugares 8 ms. Meta: < 1.500 ms.

## Pruebas en staging
`python3 scripts/sql/270_pruebas.py` → correr con el conector de STAGING. Todo en una transacción descartada (staging sigue en
269). Resultado del 15-dic: **270-OK: 57 de 57 · 15 mutaciones muerden · rollback ok** (staging quedó en 269, sin la
bitácora y con el md5 de antes). Casos: (no jefe, otra área, otro local, aparato revocado, marca
de jefe dada de baja, anon, lista blanca, crear/renombrar/ordenar, baja con productos, baja con conteo sin aprobar, conteo a
medias que conserva lo contado tras reordenar, el orden nuevo en el catálogo del conteo, la app completa igual, bitácora),
15 mutaciones que muerden y rollback (las tres RPC vuelven a su md5).

## Después
1. Ledger: exactamente 1 fila `270` con su `name`.
2. `to_regclass('public.inv_lugares_bitacora')` no nulo; las 6 funciones del aparato existen;
   `has_function_privilege('anon', 'public._inv_lugar_productos_hacer(uuid,uuid[],uuid)', 'execute')` = false;
   `has_table_privilege('anon', 'public.inv_lugares_bitacora', 'select')` = false (ídem `authenticated`).
3. Humo de «Antes» 3: mismos números.
4. App (validación física del dueño, en la tablet): «Lugares y orden» en el inicio de Satori Conteo → nombre del jefe →
   lista de lugares; con otro nombre, «Solo el jefe de … puede cambiar los lugares». Ordenar un lugar y ver el orden nuevo al
   abrir «Contar».

## Criterios de parada
- La guarda se para, el ledger no queda con 1 fila, o cambian los números de «Antes» 3 → parar y avisar; no improvisar en prod.

## Vuelta atrás
`scripts/sql/270_rollback.sql`: devuelve las tres RPC a su texto de la 244/247 (mismo md5 de antes; probado en la batería),
saca las funciones nuevas y la bitácora (antes, guardar `select * from inv_lugares_bitacora`). Lo que el jefe cambió desde la
tablet queda (son datos de las tablas de siempre). Con la 270 en el ledger de prod, como migración nueva (regla 10), no
borrando el `.sql`. La app sigue andando sin la 270: «Lugares y orden» muestra el error y se sale.

## Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué | Resultado |
|---|---|---|---|
| | dueño | Firma sobre el SHA `________` | PENDIENTE |
