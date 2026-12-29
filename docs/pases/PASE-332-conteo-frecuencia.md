# PASE-332 · Qué se cuenta y cada cuánto, parte 1: la regla guardada — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/conteo-frecuencia`, con la columna «Se cuenta» en el mismo PR.
>
> **Orden, fijo:** la 332 entra **después de la última de las 308 a 331 que esté por entrar** (R16: Branching rechaza un número menor al último
> aplicado). No depende de ellas. **Si por algo entra antes:** subir `ultimo_ledger_prod` a 332 y renumerar las pendientes **por encima de la
> 336** (333 a 335 son de las partes siguientes y la 336 está tomada).

## Qué pasa y qué no

- **Pasa:** tabla `inv_conteo_frecuencia` (solo suma filas), internas `_inv_frecuencia`, `_inv_toca`, `_inv_frecuencia_desde` y el trigger, y dos
  funciones para la app: `inv_conteo_frecuencia_fijar` (owner y contador) e `inv_conteo_frecuencias` (gerencia del local; el jefe, su área).
- **En la app:** «🧮 Líneas y costos» → «Productos», columna «Se cuenta», filtro y cambio de a uno o en lote con motivo.
- **Al aplicarla no cambia ningún número ni la tablet.** Sin filas todo es semanal, y aunque haya filas **ningún cálculo las lee todavía**.
- **Desde cuándo rige un cambio de la app:** la primera fecha de conteo (lunes o día 1), de hoy en adelante en hora de Costa Rica, en que el
  área del producto no tiene envíos recibidos. El martes, el lunes que quedó sin contar ya no cambia.
- **No va acá:** la carga inicial con fecha 28-dic (script firmado aparte; el esquema la admite) ni las partes 2 a 5.

## Script de la carga inicial (aparte, con su firma)

Inserta directo en la tabla, así que no pasa por los controles de `inv_conteo_frecuencia_fijar`. Tiene que validar él, y parar sin escribir si algo no da:

- **Fecha:** `desde` es exactamente la firmada (2026-12-28). La tabla solo exige que sea lunes o día 1: otra fecha pasada también entraría.
- **Local:** cada producto existe, está activo y es del `location_id` de su fila. La tabla no cruza producto con local.
- Cantidad exacta de filas y un solo `lote`, con `por` del dueño y el motivo.
- **Vuelta atrás: suma filas, no borra** (el trigger no deja). Por cada fila del lote, otra con el mismo `desde`, el `n` siguiente y la frecuencia
  que valía antes (`semanal` si no había). Si después del lote alguien guardó otra decisión para ese producto, no la pisa: lo informa.

## Límite conocido, para la parte 2

Un conteo hecho sin señal que llega **después** de fijar la regla entra con la fecha en que se contó, y esa fecha ya puede tener la frecuencia
nueva. Hoy no cambia nada, porque ningún cálculo la lee; la parte 2 tiene que resolverlo antes de usarla. La pantalla lo avisa.

## Huellas

| Archivo | sha256 |
|---|---|
| `supabase/migrations/332_conteo_frecuencia.sql` | `6d2035165e3a309429418f9ea8a4a9ca348bd0dc2af579ba035716a6530e01c7` |
| `scripts/sql/332_rollback.sql` | `33302d787d405065fc0b2ca6c5a1efb0a5ac76298d4a99718e4449cfc04afd6e` |

| Función (md5 de prosrc sin espacios) | |
|---|---|
| `_inv_frecuencia` | `cec2cb730722d6b2edadfe389228c131` |
| `_inv_frecuencia_desde` | `184b7e41e1ee075e1c23b93a794185b1` |
| `_inv_frecuencia_solo_suma` | `d92ef6bf420211d7838f807141a9ef29` |
| `_inv_toca` | `29bdfeb421de2133986c72d2946a5ab8` |
| `inv_conteo_frecuencia_fijar` | `9b254946a0719fd4191a6c4f509cdd59` |
| `inv_conteo_frecuencias` | `41bbfaedb73ceb0150ee1c7c33a80ef2` |

## Pruebas (29-dic)

- **Local, Postgres 16, base armada hasta la 307** (sin las de Caja y proveedores, que no se arman solas en local): `python3 scripts/sql/332_pruebas.py | psql …` →
  **332-OK, 63 casos, caen las 20 mutaciones.** 51 lecturas (stock, consumo, anclas, foto del cierre, lista de contar y guardar un envío)
  idénticas antes, después sin filas, con 480 productos en «no se cuenta» y después del rollback. Catálogo de `public` igual tras el rollback.
- **A la vez** (`scripts/sql/332_concurrencia.py`): un cambio espera al envío que está entrando y rige desde la fecha siguiente; sin ese candado, cae.
- **P2 (local):** 480 productos, 12 000 movimientos, 26 semanas: fijar los 480 juntos ~0,1 s; leer 480 con 36 cambios cada uno ~0,01 s.
- **Staging, transacción descartada (Postgres 17.6, ledger 307):** 27 lecturas sobre sus datos, 0 distintas sin filas y con 73 productos fijados; 0 objetos
  anteriores cambiados; contador fija, encargado, cajero, salonero y anon 42501; huellas iguales a la tabla; 0 diferencias tras el rollback. **No quedó aplicada.**

## Lectura antes y después (solo lectura)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;   -- después: 332, una sola fila con su nombre
select to_regclass('public.inv_conteo_frecuencia');               -- antes: null
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where pronamespace = 'public'::regnamespace
   and proname in ('inv_stock', 'inv_consumo_real', '_inv_conteo_guardar', '_inv_conteo_catalogo', '_inv_anclas', '_inv_cierre_resumen',
                   '_inv_frecuencia', '_inv_toca', '_inv_frecuencia_desde', '_inv_frecuencia_solo_suma', 'inv_conteo_frecuencia_fijar', 'inv_conteo_frecuencias') order by 1;
   -- las seis primeras: iguales antes y después · las seis de la 332: las de la tabla
select count(*) from public.inv_conteo_frecuencia;                -- solo después: 0
select r, p from unnest(array['anon', 'authenticated']) r, unnest(array['select', 'insert', 'update', 'delete']) p
 where has_table_privilege(r, 'public.inv_conteo_frecuencia', p); -- solo después: ninguna fila
rollback;
```

## Criterios de parada

Una función anterior cambió de huella · la tabla trae filas · algún permiso directo · «Productos» no carga.

## Vuelta atrás

`scripts/sql/332_rollback.sql` borra la tabla y las funciones. Si ya hay frecuencias guardadas **se para**: primero copiarlas. También se para si una
parte posterior la está leyendo. Con la 332 en el ledger va como migración nueva (regla 10). La app sin la función no muestra la columna.
Deshacer **una carga** no pide borrar: se suma otra fila con el mismo `desde`, el `n` siguiente y la frecuencia anterior.

## Firma y bitácora

- Firma: pendiente.
