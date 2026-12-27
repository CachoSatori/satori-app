# PASE-323 · Reconteo a ciegas, y solo de lo dudoso — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama `claude/reconteo-a-ciegas`, armada
> sobre la del #668. Decidido por el dueño el 27-dic (decidir no firma). **Entra después de la 314 (#659) y la 316 (#668)**: la guarda exige la 314. Si entra antes
> que un número menor en vuelo, ese se renumera (R16). No entra antes del primer cierre real de la 307 (lunes 28-dic) ni del congelado (hasta el 5-ene).

## Qué pasa y qué no

- **Pasa:** gerencia pide recontar unos productos (o todo el lugar); la tablet abre solo esos, sin el número anterior; el pedido se cumple cuando se contó todo lo pedido;
  gerencia ve antes → después, con quién pidió y quién contó. «Contarlo de nuevo» desde una duda (314) usa lo mismo.
- **No cambia cómo cierra el jefe:** `inv_aparato_cierre_cerrar`, `_inv_cierre_resumen`, `_inv_conteo_guardar`, `inv_conteo_aprobar`, `_inv_anclas`, `inv_stock` e
  `inv_consumo_real` quedan byte a byte iguales. Un lugar con un pedido sin cumplir se comporta al cerrar igual que hoy: aprobado, sigue valiendo; sin aprobar, no vale.
- **Esquema:** una tabla, `inv_conteo_reconteos` (RLS sin políticas ni grants). Once funciones cambian y nueve son nuevas; ninguna nueva para `anon`.
- **A ciegas, con una sola lista:** `_inv_lo_pedido` dice qué está pedido y todo lo que tapa pregunta ahí. En el cierre, lo pedido sale solo en `recontar`; en «Lugares y
  orden» (`inv_aparato_lugares`, 270) figura «contado» tenga número o no: hasta recontarlo, el jefe no lo saca de ese lugar desde la tablet.
- **«Retirar pedido» (⚠ propuesta del coordinador, a confirmar por el dueño; va en un commit aparte que se saca con un revert):** owner, contador y manager del local, también con la
  fecha ya cerrada. Valen los números que estaban y el lugar se puede aprobar; queda quién y cuándo (`retirado_por`, `resuelto_en`). No vuelve a cerrar un área que el pedido reabrió.
- **Datos:** carga en la tabla nueva los pedidos abiertos que todavía se pueden contar (27-dic en prod: 0).
- **No toca:** `inv_movimientos`, `cash_movements` (I5), sagrados, Edge ni secretos.

## App y base de versiones distintas

| App | Base | Qué pasa |
|---|---|---|
| Vieja (tablet) | Nueva | Ve «↺ Volver a contar» y «Para recontar, actualizá la app». Lo que mande entra como un conteo común y **no cumple el pedido**. Un lugar ya aprobado no lo pisa: se lo dice |
| Vieja (gerencia) | Nueva | «Pedir reconteo» pide todo el lugar |
| Nueva | Vieja | Todo como antes de este PR |

## Orden

1. Lecturas de «antes». 2. Merge: Branching aplica la 323 y Pages publica la app. 3. Lecturas de «después». 4. En las tablets, «Actualizar» (sin esto no se puede recontar).

## Huellas (md5 de `prosrc` sin espacios)

Las de antes están en la guarda de la migración; el 27-dic, las trece que ya viven en prod coinciden (la de `inv_aparato_dudas` es de la 314, que todavía no está).

| Función | después |
|---|---|
| `_inv_conteo_catalogo` | `012eb007c979dbd45da859861311e307` |
| `_inv_conteo_recibir` | `cf6c5c63e6cd244daf35d7e3e4091398` |
| `_inv_en_lugar` | `cbb8a3445c54ae60e8c89a9e2ec46c42` |
| `_inv_lo_pedido` | `27b5a690abbb529db74454e16f046c2d` |
| `_inv_reconteo_abierto` | `2732974cf879e76ef519ffe87888a859` |
| `_inv_reconteo_ajustar` | `da50419a5393656b680b03cebbf63166` |
| `_inv_reconteo_resolver` | `28a31200e360eaf191eb215495c59429` |
| `_inv_reconteo_tapar` | `c3bf3ba921025cf30e3223e5a1ba81b2` |
| `inv_aparato_catalogo` | `0f67430567389184a767102dec8ab201` |
| `inv_aparato_cierre_ver` | `abd1cbe2a817fa1f5cdcc13ee846bb16` |
| `inv_aparato_dudas` | `6c58c661d29c3c3598966de3bc9421f1` |
| `inv_aparato_enviar` | `0e07b554fcafe87a6771575b78f5cda3` |
| `inv_aparato_lugares` | `bdbbb43a3644c823e4b7e92484bea5ec` |
| `inv_aparato_vez_pasada` | `e63135f578f1bdc73bc727ccc4f76440` |
| `inv_conteo_catalogo` | `67e0272caf9126bba2e19b370829b960` |
| `inv_conteo_enviar` | `f69be3fe98cb72ea4666bcc6a35e2886` |
| `inv_conteo_pedir_reconteo` | `ba2fcc845fde6219c00fe39d531c55b3` |
| `inv_conteo_reconteos` | `15492e48c2290738a084c8a0575a926e` |
| `inv_conteo_retirar_reconteo` | `9a4a4711a08ecb0e0b93e8c9a1019cfc` |
| `inv_conteo_vez_pasada` | `0fe16745bb1e6868a66d3101bdb89f91` |

sha256 del `.sql`: `7990a5c5a9940d37b1f18b8e4c7b8a1d40be07127ca90a886cc78723d7585c27`.

## Consultas de antes y después (solo lectura, sin nombres)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;                                   -- después: 323, una fila
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where pronamespace = 'public'::regnamespace
   and (proname ~ 'reconteo|_inv_conteo_recibir|_inv_en_lugar|vez_pasada|conteo_catalogo|aparato_catalogo|_inv_lo_pedido|aparato_lugares|conteo_enviar|aparato_enviar|aparato_dudas|cierre'
     or proname in ('_inv_conteo_guardar', 'inv_conteo_aprobar', '_inv_anclas', 'inv_stock', 'inv_consumo_real')) order by 1;   -- las del cierre y las cinco últimas, iguales
select count(*), md5(string_agg(concat_ws(':', envio_id, producto_id, cantidad), '|' order by envio_id, producto_id)) from public.inv_conteo_lineas;   -- igual
select count(*) from public.inv_conteo_envios where estado = 'vigente' and reconteo_en is not null and fecha_conteo >= current_date - 1;                -- pedidos abiertos
-- después
select relrowsecurity, has_table_privilege('anon', oid, 'select'), has_table_privilege('authenticated', oid, 'select') from pg_class where oid = 'public.inv_conteo_reconteos'::regclass;   -- true, false, false
select count(distinct pedido) from public.inv_conteo_reconteos;                                   -- = pedidos abiertos de «antes»
select proname, has_function_privilege('anon', oid, 'execute') from pg_proc where pronamespace = 'public'::regnamespace and proname ~ 'reconteo|_inv_conteo_recibir|_inv_en_lugar|_inv_lo_pedido';   -- false en todas
commit;
```

## Prueba (27-dic)

- **Postgres 16 local** (`scripts/sql/323_pruebas.py`): «323-OK 92 casos con 128 chequeos (53 mutaciones caen)».
- **La recorrida** (s19 y s20): llama a TODAS las funciones que una tablet puede ejecutar (salen del catálogo de la base: una nueva entra sola) en locales iguales en todo salvo la respuesta
  anterior del producto pedido (otro número, cero, «no está»). Si una sola respuesta cambia, falla y dice cuál. Dos diferencias se aceptan, a propósito: sacar del lugar algo ya contado
  (la base lo frena, 270) y cuántos productos con número tuvo un cierre ya hecho (el cierre no se toca). La mitad de la tablet: `LoPedido.render.test.tsx`.
- **Varias conexiones** (`scripts/sql/323_concurrencia.sh`): dos tablets con lo mismo, una mitad cada una, y pedir mientras contestan; 40 s con seis aparatos: 0 trabas y cada
  pedido cumplido con su número en el conteo que lo cumplió.
- **P2, local** (`323_pruebas.py medir`; 800 productos en 20 lugares, 24 000 líneas; prod tiene 475, 18 y 6887): con la máquina cargada, lista 70 a 88 ms, pedir 4 a 15, contestar 40 productos 35 a 58, resumen
  del cierre 46 a 72, gerencia 11 a 13. **Falta medir en staging** (Postgres 17), en transacción descartada, antes de la firma.
- **App construida contra la base local**, con la tablet nueva y con la app del #668 (vieja) frente a la base nueva: ver el PR.

## Criterios de parada

La guarda falla · alguna huella distinta · `anon` ejecuta algo nuevo · cambia la huella de los conteos o alguna función del cierre.

## Vuelta atrás

`scripts/sql/323_rollback.sql` (probada: ida, vuelta e ida; las funciones vuelven a ser las de antes). Un pedido abierto sigue pedido, como en la 307; lo recontado de un pedido a medias no
entra. Con algún reconteo, la tabla queda sin acceso, como rastro, y **la 323 se puede volver a
aplicar** (V04 a V09): sigue sobre esa tabla si es la misma (si no, se para), no pierde filas, retoma el pedido que siga abierto y deja sin efecto el que mientras tanto se contó entero. Con la 323 en el ledger va como migración nueva (regla 10).

## Firma y bitácora

| Paso | Quién | Hora (-06:00) | Resultado |
|---|---|---|---|
| Firma del dueño sobre el SHA | | | |
| Merge y Branching | | | |
| Lecturas de «después» | | | |
