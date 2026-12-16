# PASE-269 · Conteo: «Encuesta de ubicación» en Satori Conteo

**Firma del dueño requerida** (esquema). Rama `claude/encuesta-ubicacion`. Pedido del dueño (15-dic, por el coordinador):
una encuesta para el jefe de Cocina y el de Barra con los productos sin lugar; las respuestas solo quedan como propuestas.
**Firma: PENDIENTE** (SHA a fijar en el PR).

## Qué hace y qué no
- Tabla nueva `inv_ubicacion_propuestas`: local, área de la encuesta, producto, área elegida, lugares[], «no se usa», «no sé»,
  presentación (y si fue «Otra»), empleado, aparato, horas del servidor, estado `borrador → pendiente → aplicada | descartada`.
  RLS prendida, sin políticas ni grants (solo por funciones).
- Tabla nueva `inv_encuesta_config` (configuración por local, decisión del dueño 15-dic): la encuesta muestra solo los sin
  lugar con una **compra vigente en los últimos `dias_compra` días** (`inv_movimientos` tipo compra, estado vigente, fecha ≥
  hoy CR − días). La migración carga **90** para cada local que existe. `null` = sin ventana (segunda vuelta: todos los sin
  lugar); local sin fila = la encuesta no muestra nada. Se cambia con una fila, sin PR (`scripts/sql/269_presentacion_marcar.sql`, paso 5).
- Tabla nueva `inv_encuesta_presentacion` (configuración): productos que preguntan «¿En qué presentación lo guardan?», con sus
  opciones. Se marca un producto con una fila, sin PR (`scripts/sql/269_presentacion_marcar.sql`). Misma RLS.
- Aparato (anon y authenticated, credencial como la 244): `inv_encuesta_ubicacion`, `inv_encuesta_responder`, `inv_encuesta_enviar`.
- Gerencia (authenticated; owner y manager del local): `inv_encuesta_propuestas(local, estado)` con marcas de conflicto.
- **No** escribe `inv_producto_lugar`, `inv_ubicar_propuestas`, `inv_productos` ni `cash_movements` (I5). **No** reemplaza
  ninguna función. Sin `pg_net`. Sagrados intactos. Aplicar las propuestas NO es parte de este pase (coordinador, con
  `inv_ubicar` y otra firma; guía: `scripts/sql/269_leer_propuestas.sql`).

## Responsables
- Ejecución: el merge (Branching) desde la sesión coordinadora del día.
- Control: otra persona/sesión que corre «Antes» y «Después» (no la misma que ejecuta).

## Prerrequisitos
- Vía: **merge → Branching** (no a mano).
- La **268** (#553) ya entró: prod = staging = **268** (15-dic). La 269 es la siguiente; ninguna otra reserva espera antes.
- Gate verde sobre el SHA firmado; check «Supabase Preview» en success.

## Antes (solo lectura en PROD `yiczgdtirrkdvohdquzf`)
1. Ledger: `select max(version) from supabase_migrations.schema_migrations` → la 269 no está (al 15-dic: 268).
2. Que no exista nada de la 269 (lo hace el bloque `$guarda269$`, que además se para si la 269 ya está en el ledger).
3. Humo: `select count(*) from public.inv_producto_lugar where activo` y `select count(*) from public.inv_ubicar_propuestas`
   (anotar; después del pase tienen que ser iguales: la 269 no los toca).

## P2 (medición)
- PROD, solo lectura (15-dic): sin lugar (activos, sin lugar activo, sin la marca «no va en esta área») **Cocina 176 · Barra 28**;
  con la ventana de **90 días** de compra vigente: **Cocina 117 · Barra 24** (los demás quedan para la segunda vuelta).
- STAGING, en transacción descartada: lista de cada local real 3–14 ms; sintético (1.500 productos, 6.000 compras, ventana 90,
  600 propuestas): lista 17 ms, gerencia 53 ms (600 filas). Usa el índice `inv_movimientos_prod_idx (producto_id, fecha)`. Meta: < 1.500 ms.

## Pruebas en staging
`python3 scripts/sql/269_pruebas.py` → correr con el conector de STAGING. Resultado del 15-dic (ronda 2): **269-OK: 57 de 57 ·
18 mutaciones muerden** (sin ventana de días, cuenta compras reemplazadas, cuenta notas de crédito, sin fila de configuración = sin filtro, sin filtro «sin lugar», responder escribe `inv_producto_lugar`, sin conflicto Barra/Cocina, contador
lee, manager de cualquier local, retomar sin borrador, borrador de cualquier aparato, aparato fuera de su área, lo enviado
sigue en la lista, responder no mira la lista, lugar de otra área, presentación fuera de la lista, presentación no
obligatoria, la lista no manda las opciones) · rollback ok. Todo en una transacción descartada (staging sigue en 268).
- **16-dic (menores del verificador, después del merge):** el caso **C49** pasa a probar las DOS tablas de configuración
  (`inv_encuesta_presentacion` e `inv_encuesta_config`) con lectura **y** escritura (`select`, `insert`, `update`, `delete`),
  como anon, manager del local y owner: todo 42501, y la ventana de A sigue en 90. Se probó suelto en staging (transacción
  descartada): normal → verde; con `grant select, update … to authenticated` → cae. La batería entera ya no corre tal cual en
  staging (la 269 está aplicada desde el 15-dic; aplicarla otra vez choca): sigue siendo la del pase. La cuenta del PR #554
  decía «14 mutaciones»: son **18** (la lista de arriba). Contrato nuevo: la ventana usa el día CR
  (`America/Costa_Rica`, `invEncuesta.contrato269.test.ts`).

## Después
1. Ledger: exactamente 1 fila `269` con su `name`.
2. `to_regclass` de las tres tablas no nulo; `select location_id, dias_compra from public.inv_encuesta_config` = una fila con 90 por local; las 4 funciones públicas existen;
   `has_function_privilege('anon', 'public.inv_encuesta_propuestas(text,text)', 'execute')` = false;
   `has_table_privilege('anon', 'public.inv_ubicacion_propuestas', 'select')` = false (ídem `authenticated`).
3. Humo de «Antes» 3: mismos conteos.
4. App: en Satori Conteo (tablet de Cocina) aparece «Ubicar productos nuevos (N)» con N = la medición P2 del día (ventana 90).
5. Configuración (con **otra** firma, como carga): la primera fila de `inv_encuesta_presentacion` para el producto que pidió el
   dueño, con «Paquete 5 kg», «Pieza 10 kg» y «Suelto, por kg» (`scripts/sql/269_presentacion_marcar.sql`; el nombre real no va
   al repo).

## Criterios de parada
- La guarda se para, el ledger no queda con 1 fila, o cambian los conteos de «Antes» 3 → parar y avisar; no improvisar en prod.

## Vuelta atrás
`scripts/sql/269_rollback.sql` (saca las 6 funciones y las 3 tablas; se pierden las respuestas sin aplicar: antes, guardar la
salida de `269_leer_propuestas.sql`). Con la 269 en el ledger de prod, como migración nueva (regla 10), no borrando el `.sql`.
La pantalla sigue andando sin la 269 (el botón no aparece).

## Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué | Resultado |
|---|---|---|---|
| | dueño | Firma sobre el SHA `________` | PENDIENTE |
