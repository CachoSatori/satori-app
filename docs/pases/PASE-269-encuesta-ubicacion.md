# PASE-269 · Conteo: «Encuesta de ubicación» en Satori Conteo

**Firma del dueño requerida** (esquema). Rama `claude/encuesta-ubicacion`. Pedido del dueño (15-dic, por el coordinador):
una encuesta para el jefe de Cocina y el de Barra con los productos sin lugar; las respuestas solo quedan como propuestas.
**Firma: PENDIENTE** (SHA a fijar en el PR).

## Qué hace y qué no
- Tabla nueva `inv_ubicacion_propuestas`: local, área de la encuesta, producto, área elegida, lugares[], «no se usa», «no sé»,
  presentación (y si fue «Otra»), empleado, aparato, horas del servidor, estado `borrador → pendiente → aplicada | descartada`.
  RLS prendida, sin políticas ni grants (solo por funciones).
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
- La **268** (`claude/quincenas-reales`, #553) está reservada antes. Si la 269 llega a `main` antes que la 268, no hay choque de
  números (la 268 sigue libre), pero al mergear la 268 después tiene que ser > `ultimo_ledger_prod` (R16): renumerar la que espere.
- Gate verde sobre el SHA firmado; check «Supabase Preview» en success.

## Antes (solo lectura en PROD `yiczgdtirrkdvohdquzf`)
1. Ledger: `select max(version) from supabase_migrations.schema_migrations` → la 269 no está (al 15-dic: 267).
2. Que no exista nada de la 269 (lo hace el bloque `$guarda269$`, que además se para si la 269 ya está en el ledger).
3. Humo: `select count(*) from public.inv_producto_lugar where activo` y `select count(*) from public.inv_ubicar_propuestas`
   (anotar; después del pase tienen que ser iguales: la 269 no los toca).

## P2 (medición)
- PROD, solo lectura (15-dic), con la regla de la lista (activos, sin lugar activo, sin la marca «no va en esta área»):
  **Cocina 176 productos · Barra 28** (12 de área general salen en las dos). Ojo: el pedido hablaba de «unos 40» de Cocina.
- STAGING, en transacción descartada: lista de cada local real 3–4 ms; sintético (1.500 productos, 600 propuestas): lista 19 ms,
  gerencia 57 ms (600 filas). Meta: < 1.500 ms.

## Pruebas en staging
`python3 scripts/sql/269_pruebas.py` → correr con el conector de STAGING. Resultado del 15-dic: **269-OK: 53 de 53 ·
14 mutaciones muerden** (sin filtro «sin lugar», responder escribe `inv_producto_lugar`, sin conflicto Barra/Cocina, contador
lee, manager de cualquier local, retomar sin borrador, borrador de cualquier aparato, aparato fuera de su área, lo enviado
sigue en la lista, responder no mira la lista, lugar de otra área, presentación fuera de la lista, presentación no
obligatoria, la lista no manda las opciones) · rollback ok. Todo en una transacción descartada (staging sigue en 267).

## Después
1. Ledger: exactamente 1 fila `269` con su `name`.
2. `to_regclass` de las dos tablas no nulo; las 4 funciones públicas existen;
   `has_function_privilege('anon', 'public.inv_encuesta_propuestas(text,text)', 'execute')` = false;
   `has_table_privilege('anon', 'public.inv_ubicacion_propuestas', 'select')` = false (ídem `authenticated`).
3. Humo de «Antes» 3: mismos conteos.
4. App: en Satori Conteo (tablet de Cocina) aparece «Ubicar productos nuevos (N)» con N = la medición P2 del día.
5. Configuración (con **otra** firma, como carga): la primera fila de `inv_encuesta_presentacion` para el producto que pidió el
   dueño, con «Paquete 5 kg», «Pieza 10 kg» y «Suelto, por kg» (`scripts/sql/269_presentacion_marcar.sql`; el nombre real no va
   al repo).

## Criterios de parada
- La guarda se para, el ledger no queda con 1 fila, o cambian los conteos de «Antes» 3 → parar y avisar; no improvisar en prod.

## Vuelta atrás
`scripts/sql/269_rollback.sql` (saca las 6 funciones y las 2 tablas; se pierden las respuestas sin aplicar: antes, guardar la
salida de `269_leer_propuestas.sql`). Con la 269 en el ledger de prod, como migración nueva (regla 10), no borrando el `.sql`.
La pantalla sigue andando sin la 269 (el botón no aparece).

## Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué | Resultado |
|---|---|---|---|
| | dueño | Firma sobre el SHA `________` | PENDIENTE |
