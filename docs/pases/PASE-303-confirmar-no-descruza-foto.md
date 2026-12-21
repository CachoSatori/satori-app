# PASE-303 · Unir una factura a su pago no la descruza de su foto — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/confirmar-no-descruza-foto` sobre `main` `9b406000` (ya trae la 300). Sigue al PASE-300 §7.
> **R16:** la 301 es del #612 y la 302 del #613. Si esta entra antes, esas dos se renumeran. Ninguna de las dos toca `fe_conciliacion` (21-dic).

## 1. Qué pasa y qué no

- **El problema:** rechazan un pago con foto y lo cargan de nuevo sin ella. La factura electrónica está cruzada con esa foto. Al tocar
  «Confirmar», la factura soltaba la foto y el inventario contaba la compra dos veces: por la factura y por la foto.
- **El cambio:** una condición en `fe_conciliacion`. Una factura con pago de grupo excluye solo la foto de **otro pago vivo** (lo que la 273
  cuidaba). La foto sin pago, o con el pago rechazado, sigue cruzada. Vale para toda unión: a mano (264), sola (300), varias facturas (207),
  «¿Es este el pago?» (211) y servicios (272).
- **No cambia** nada más de la función, ni tablas, datos, `cash_movements` (I5), sagrados, Edge o permisos. La 300 queda igual.
- **Efecto al aplicarla, sin que nadie toque nada:** las facturas ya unidas que hoy están sueltas de su foto vuelven a cruzarse, y su compra
  doble se corrige en la próxima sincronización de compras (la foto pasa a «reemplazado»). Contarlas antes: §3.
- **Efecto secundario esperado:** una factura ya unida vuelve a competir por una foto sin pago vivo. Si otra factura parecida del mismo proveedor
  (pedido fijo) también calza con ella, las dos quedan «? Para revisar» en vez de que la foto vaya sola a la que no tiene pago. Es lo mismo
  que pasa hoy entre dos facturas sin unir. Se va cuando la foto tiene su pago.

## 2. Huellas (md5 de `prosrc` sin espacios)

`fe_conciliacion(text,integer)`: antes `7d8d2d4acc86b578799a6570f55d6263` (la de la 273) · después `825ca6c7a4f49f4f708d06f54aac58dc`.

La 274, la 288 y la 300 exigen el md5 de antes **solo en su guarda, al aplicarse**: ya están en el ledger y no vuelven a correr. Ninguna función
de la base lo mira (probado). Una base armada de cero las corre antes que la 303, en orden: también pasa (probado). Las que sí cambian: la
vuelta atrás de la 273 y volver a aplicar la 300 o una copia de la 274 o la 288, que piden primero la vuelta atrás de la 303 o el md5 nuevo.

## 3. Lecturas (prod, solo lectura, JWT de un owner)

```sql
begin read only;
select set_config('request.jwt.claims', json_build_object('sub', (select id from public.profiles where role = 'owner' and is_active limit 1),
                                                          'role', 'authenticated')::text, true);
with j as materialized (select public.fe_conciliacion(null, 120) as j),
c as (select x from j, jsonb_array_elements(j.j -> 'comprobantes') x where x ->> 'pago_via' = 'grupo'),
r as (select x from j, jsonb_array_elements(j.j -> 'recepciones') x where x ->> 'movimiento' is null or x ->> 'pago_estado' = 'rechazado')
select (select count(*) from c) as con_grupo,
       count(distinct c.x ->> 'id') filter (where c.x ->> 'document_id' is null) as sueltas_de_su_foto,       -- antes: las que van a volver a cruzarse
       count(distinct c.x ->> 'id') filter (where c.x ->> 'document_id' = r.x ->> 'document_id') as cruzadas  -- después: acá
  from c join r on regexp_replace(c.x ->> 'emisor_cedula', '\D', '', 'g') = r.x ->> 'cedula' and c.x ->> 'moneda' = r.x ->> 'moneda'
   and (r.x ->> 'location_id' is null or r.x ->> 'location_id' = c.x ->> 'location_id')
   and abs((r.x ->> 'total')::numeric - (c.x ->> 'esperado')::numeric) <= (c.x ->> 'margen')::numeric
   and (r.x ->> 'fecha')::date between (c.x ->> 'fecha_emision')::date - 15 and (c.x ->> 'vence')::date;
rollback;
```

## 4. Pruebas (Postgres 16 local, archivos reales)

- `scripts/sql/303_pruebas.py`: **«303-OK · pasaron 15 de 15»**. Exacta a mano (foto rechazada y foto sin pago), pago de tres facturas y servicio
  de la 272: la factura sigue con su foto y el inventario cuenta la compra **una** vez, antes de unir, unida y deshecha. Los mismos casos con la
  273 caen. 3 mutaciones, guarda y vuelta atrás.
- `scripts/sql/303_pruebas.py --bateria-300`: los 50 casos de la 300, iguales con la 303 encima.
- `scripts/sql/303_comparar.py`: 1.248 facturas, 1.500 pagos, 908 fotos, 460 facturas con grupo, dos locales, dólares, notas y claves. Sin el caso,
  la salida es **idéntica**; con el caso, 0 filas cambian fuera de él; y cada factura con grupo queda cruzada igual que sin grupo.
- La comparación se repitió con 90 siembras al azar: siempre igual.
- **P2 (local):** ~250 ms antes y después (entre corridas varía ±5 %, para los dos lados). **Falta medirlo en staging antes de la firma.**

## 5. Humo y criterios de parada

- Antes: huella del §2 y la consulta del §3. Después: ledger 303 con una fila, huella nueva, «Supabase Preview» en success, `anon` sin EXECUTE, y
  `sueltas_de_su_foto` baja a las que tienen más de una foto o factura posible.
- **Parar** si la huella de antes no calza, si cambia algún pago o si Pendientes tarda más que antes.

## 6. Vuelta atrás

`scripts/sql/303_rollback.sql` como migración nueva (regla 10): devuelve la función de la 273. No hay datos que deshacer; vuelve el problema.

## Firma y bitácora

Pendiente.
