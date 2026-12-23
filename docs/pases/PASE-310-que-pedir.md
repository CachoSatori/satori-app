# PASE-310 · «Qué pedir»: pedido sugerido por proveedor — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/que-pedir-pr1`, con las pantallas en el mismo PR.
>
> **Numeración (R16):** la 308 es del #634 y la 309 del #648. Si la 310 entra antes, esas dos quedan por debajo del ledger y **se renumeran en su PR**.
> **Fecha:** del 23-dic al 5-ene no se estrenan permisos. Esta suma un permiso (contador y manager cargan días de pedido): lo decide el dueño al firmar.

## Qué pasa y qué no

- **Pasa:** dos funciones nuevas. `inv_que_pedir` lee y hace la cuenta. `inv_que_pedir_dias` escribe `dias_pedido` y `demora_dias` de
  `proveedor_compras_config` y nada más de esa fila.
- **Quién escribía esa tabla:** por la API, solo el owner (207). Sigue igual; la función nueva suma al contador (todos los locales) y al manager (el suyo).
- **Al aplicarla no cambia nada:** ningún proveedor tiene días cargados, así que la lista sale con todos «sin activar».
- **No pasa:** no guarda ni manda pedidos, no crea conteos, no reemplaza funciones, no cambia tablas. Sin `cash_movements` (I5), `inv_movimientos`,
  `inv_stock`, sagrados, Edge, cron ni `pg_net`.

## Vida útil: desde que llega (decisión del dueño, 23-dic)

Los días que dura la mercadería se cuentan desde el día en que llega (ese día incluido), no desde hoy. Lo que cabe = lo que se gasta en esos días − lo que
todavía quedaría de «Hay» al llegar. Lo que se gasta antes de que llegue no agranda el pedido: se echaría a perder. Con demora 0 y pedido hoy da lo mismo que antes.

## Huellas

| Qué | Huella |
|---|---|
| `supabase/migrations/310_que_pedir.sql` (sha256) | `092ef17a7b75a3bcc13be0284f24ea42394e4e65d743db97e3f49c51ab303620` |
| `scripts/sql/310_rollback.sql` (sha256) | `97610871a30762b3a4b54551e3d063b42e12f82df4caee29e1ae873540fd8c7e` |
| `inv_que_pedir` (md5 de prosrc sin espacios) | `e2db6df76aa8a5f4f0922333ce2a744a` |
| `inv_que_pedir_dias` (ídem) | `9a2048f7acbb8a3d6f56f43c6854b424` |

## Prueba

- **Batería** (`scripts/sql/310_pruebas.py`, Postgres 16 local): **310-OK, 52 casos; caen las 23 mutaciones**, con rollback. Incluye los 19 casos a mano de
  `310_casos.json`, los mismos que corre la prueba de pantalla.
- **Contra la prueba sobre el pasado** (copia de solo lectura, en una base local privada, fuera del repo; seis fechas, tres de ellas las pedidas): 1 555
  productos-fecha con la **misma palabra** y 73 «Aproximado» con la misma cantidad antes del colchón (diferencia máxima, 0,001 %, por redondeo).
  Se corrió con la versión anterior (`59b4e801`); el uso y la palabra no cambiaron, el tope sí, y no se repitió.
- **P2** (tope 2 s, primera y segunda llamada). Prod: 6 468 movimientos y 42 560 facturas del PoS. Medido con **20 000 movimientos** y 140 productos en un pedido (70 en la batería):

| Dónde | Lista 1.ª · 2.ª | Pedido 1.ª · 2.ª |
|---|---|---|
| Staging, versión anterior (42 792 facturas del PoS) | 46 · 32 ms | 519 · 126 ms |
| Staging, esta versión, dentro de la batería (42 000; 70 productos) | 35 · 28 ms | 65 · 60 ms |
| Local, esta versión (42 000; 70 productos) | 17 · 15 ms | 38 · 36 ms |

  La primera versión tardaba **2 584 ms** en staging: el planificador repetía pasos por producto. Se corrigió fijando los pasos (`materialized`).
- **Staging (23-dic):** la batería entera, en una transacción descartada, dio 310-OK con las huellas de arriba. Ledger en 307, sin funciones ni datos nuevos.
  El recorrido de pantallas por rol es de la versión anterior (`59b4e801`): detalle en el PR.

## Lectura antes y después (solo lectura)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;                      -- antes 307 a 309 · después 310
select proname, provolatile, prosecdef, proacl::text, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
 where pronamespace = 'public'::regnamespace and proname like 'inv\_que\_pedir%' order by 1;   -- antes 0 filas · después 2, sin anon
select count(*) from public.proveedor_compras_config where dias_pedido is not null;  -- antes 0 · después 0
commit;
```

## Criterios de parada

Alguna de las dos funciones ya existe · ledger mayor que 309 antes de aplicar · huella distinta · `anon` con permiso.

## Vuelta atrás

`scripts/sql/310_rollback.sql`, como migración nueva (regla 10). Los días cargados quedan en la tabla; nada más los lee.

## Firma y bitácora

| Fecha y hora (CR) | Quién | Qué | Resultado |
|---|---|---|---|
| | | | |
