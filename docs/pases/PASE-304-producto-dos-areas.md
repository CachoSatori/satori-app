# PASE-304 · Un producto que se cuenta en Barra y en Cocina (compartido) — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1), **después de la
> 302** (la guarda lo exige). Rama `claude/producto-dos-areas`, con las pantallas en el
> mismo PR (decisión del dueño: una firma y una validación).
>
> **Numeración:** la 303 es del #614, frenado. Si la 304 entra antes, la 303 queda por debajo del último del ledger y **se renumera** en su PR.

## Decisiones

- **Del dueño (21-dic):** cada área cuenta lo suyo.
- **Tomadas por defecto con la opción recomendada; el dueño todavía puede cambiarlas:** (1) marca solo el owner · (2) el gasto de un
  compartido va en una línea aparte «Compartidos», fuera del total de cada área · (3) si un área no contó esa fecha, no hay consumo
  ese período y se nombra el lugar que falta.

## Qué pasa y qué no

- **Pasa:** el owner puede marcar un producto «general» de un local (`inv_producto_compartir`). Al marcado se le pueden dar lugares en
  las dos áreas por los caminos de siempre; al resto le sigue saliendo «ya se cuenta en otra área». La marca no cambia ningún número.
- **Consumo:** un solo número (había en las dos + entró − quedó en las dos), igual en las dos listas, fuera de `se_gasto_crc` y sumado
  una vez en `compartidos`. Si falta un lugar de cualquiera de las dos, «—» y el lugar con su área.
- **Stock:** un compartido no tiene stock por área: null, `compartido: true` y `contado_aca`. La app de hoy lo muestra «sin regla».
- **Al aplicarla no cambia nada:** no hay productos marcados y, sin compartidos, stock y consumo dan lo mismo que la 302.
- **No cambia:** `_inv_anclas`, `_inv_banda`, `inv_conteo_importar`, la encuesta (269), quién configura, quién lee, caja (I5) ni sagrados.

## Antes de marcar el primero

- **Que el teléfono y la tablet tengan la app nueva.** La vieja, en el detalle de un lugar de «Ver conteos», mostraría «lo suyo + toda la
  compra», y en «Consumo» puede mostrar «Se gastó ₡ 0» si lo único con colones es un compartido. Con el aviso «Hay una versión nueva», tocar «Actualizar».
- **Cuándo ponerlo en la otra área:** desde el miércoles, o antes de contar el lunes. Un lugar agregado hasta el día siguiente del conteo cuenta como
  vigente en esa fecha (regla de la 244): dejaría «—» el período que acaba de cerrar.
- El primer período después de sumar el área sale «—» a propósito: no se sabe cuánto había ahí.

## Huellas (md5 de prosrc sin espacios; la migración para si las de «antes» no coinciden)

| Función (cuerpo de) | antes | después |
|---|---|---|
| `_inv_lugar_productos_hacer` (270) | `a5058392f6bf8f6f8b95f63eb08c04ab` | `c273351a088475f47ddb22ebd1997804` |
| `inv_ubicar` (265) | `eb9efe1a1d2f3a5bedd01c01315a38e2` | `afa0d539e5fad7efb1218ac04f458987` |
| `inv_aparato_agregar` (265) | `8d0690ab34933023d5a6e7f95992754c` | `c2a9f0b0509cd2ccae6c7dbda8d2ab13` |
| `inv_aparato_productos` (265) | `9b22a6fd630e01dae32bbe4837adcdde` | `afd28a4c803771206e6ecb9753404b3d` |
| `inv_stock` (249) | `5098d5d382337382448b10fe9eabdec2` | `d8c2319c5a8d862dced41874cc72b3fb` |
| `inv_consumo_real` (302) | `c91c89992a9e9d8b4c5998ad222b2d9c` | `b774d2e106729bf7a082d1213d96a714` |

Función nueva, sin «antes»: `inv_compartidos_lista(text)` (los marcados y los que alguna vez estuvieron en las dos, con lugares y fechas; solo
gerencia del local). La leen el catálogo, «Lugares» y el detalle de «Ver conteos».

## Pendiente anotado (no se arregla acá)

Un producto que **se muda** de área sin pisarse (sale de una y después entra en la otra) no es compartido: el gasto del período de la mudanza
entra en el total de las **dos** áreas, igual que en la 302.

El **stock** de un producto que se mudó de área: sigue sumando sus compras nuevas en las dos, igual que en la 249.

**Dos listas guardadas a la vez** («Guardar lista y orden» en un lugar de Barra y en uno de Cocina, en el mismo instante) pueden dejar un
producto **sin marca** en las dos áreas: ese guardado bloquea su lugar, no el producto. Ya pasaba desde la 244. Los números salen bien (miran
los lugares); se corrige sacándolo de una.

## Prueba (21-dic, Postgres 16 local)

- `scripts/sql/304_pruebas.py` sobre una base con la 302: **304-OK, 69 casos; caen las 25 mutaciones**, con rollback.
- `scripts/sql/304_concurrencia.py`: sacar la marca y ubicar a la vez, en los dos órdenes: nunca queda un producto sin marca en las dos
  áreas. Sin el candado sobre la marca, caen 2 de 4.
- Baterías vecinas con la 304 puesta: la 302, **86 de 86** (24 mutaciones); la 291, 40 de 40.
- **P2 (local):** 480 productos, 17 lugares, 26 semanas, 12 000 movimientos: consumo de una semana ~65 ms (antes ~45), de 25 semanas ~115 ms;
  stock ~50 ms (antes ~30). Triple de prod (batería 291): máximo 0,9 s, igual que antes. Tope 2 s.
- **Prod (solo lectura, coordinador, 21-dic 19:10 -06:00):** las 6 huellas de «antes» coinciden · 0 productos en las dos áreas a la vez, ni
  hoy ni antes.
- **Staging (21-dic, 19:35 a 20:10 -06:00):** `_inv_lugar_productos_hacer` solo tenía de menos un comentario; quedó con el cuerpo exacto de
  la 270. Batería en transacción descartada: **304-OK, 39 casos** (sin mutaciones ni rollback: esos, en local sobre cuerpos byte a byte
  iguales). **P2:** consumo de una semana 53 ms (antes 80), de 25 semanas 60 (58); con 10 compartidos, 65 como máximo; stock 37 (35). Después, la 304
  **aplicada de verdad** con su fila en el ledger (302 → 304): los 10 cuerpos tienen el md5 del repo. Queda puesta. La app de `main` con la
  304 en la base: Consumo y Stock cargan sin error.
- **Staging, ronda 3 (21-dic, 20:35 -06:00):** `inv_consumo_real` pasó al cuerpo final (huella de la tabla); los otros 9 no cambiaron. Un área
  sumada después da «todavía no se contaba en …», sin número y fuera de «Sin contar». La app de `main` con ese motivo muestra «—» y ningún número.
- **Datos que quedan en staging:** el local `prueba-617` (apagado), ficticio, con dos productos compartidos. Tablet revocada, claves y sesiones de prueba anuladas.

## Lectura antes y después (solo lectura)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;                         -- antes 302 o 303 · después 304
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
 where pronamespace = 'public'::regnamespace and proname in ('_inv_lugar_productos_hacer', 'inv_ubicar', 'inv_aparato_agregar',
   'inv_aparato_productos', 'inv_stock', 'inv_consumo_real', '_inv_anclas', '_inv_banda') order by 1;
-- productos que HOY están en las dos áreas sin marca: se espera 0 (si no, después de la 304 salen como compartidos)
select count(*) from (select pl.producto_id from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
  where pl.activo and lg.baja_en is null group by pl.location_id, pl.producto_id having count(distinct lg.area) > 1) x;
-- y los que lo estuvieron ALGUNA vez (cruce de vigencias barra/cocina, con least(baja del vínculo, baja del lugar)): se espera 0
with t as (select pl.location_id, pl.producto_id, lg.area, pl.en as desde, coalesce(least(pl.baja_en, lg.baja_en), 'infinity') as hasta
             from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id)
select count(distinct (b.location_id, b.producto_id)) from t b join t c on c.location_id = b.location_id and c.producto_id = b.producto_id and c.area = 'cocina'
 where b.area = 'barra' and greatest(b.desde, c.desde) < least(b.hasta, c.hasta);
-- después: select count(*) from public.inv_producto_compartido;                          -- 0
commit;
```

## Criterios de parada

Guarda que no coincide · productos en las dos áreas antes de aplicar, hoy o en el pasado · `se_gasto_crc` de un área cambia sin haber marcado nada.

## Vuelta atrás

`scripts/sql/304_rollback.sql`, como migración nueva (regla 10). **Se para si algún producto está en las dos áreas** (lo nombra): primero se
saca de una. Los períodos en que estuvo en las dos vuelven a sumarse en los dos totales, como en la 302. La tabla queda como rastro.

## Firma y bitácora

| Fecha y hora (CR) | Quién | Qué | Resultado |
|---|---|---|---|
| 2026-12-21 | dueño | Firma por pop-up sobre `7df1d2e4`: «Firmo, después de las 23:30»; confirmada a las 23:28 | OK |
| 2026-12-21 | verificador | Verificación independiente; staging por rol | Listo · OK · Gate verde |
| 2026-12-21 23:37 | coordinador | Merge #617 (`8d715d09`, cabeza `93f845d1`: solo trae `main`) → Branching | Ledger de prod 304 (staging 304) |
| 2026-12-21 | coordinador | Verificación en prod (solo lectura) | Las 6 funciones coinciden con este PASE · 0 productos marcados |

La hora de la tabla es la del merge en git; la hora en que se aplicó la migración: no consta. No marcar productos todavía.
