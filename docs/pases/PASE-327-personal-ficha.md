# PASE-327 · Personal, PR 1: la ficha interna de cada persona — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/personal-ficha`, apilada sobre `claude/horarios-semana` (#689): **primero la 324**. **No antes del 6-ene** y después de la 326: Branching
> rechaza una versión menor que la última. Si la 327 queda por debajo del ledger, toma número nuevo (R16).

## Qué pasa y qué no

- **Pasa:** módulo nuevo «Empleados» (`/empleados`) para owner, contador y manager. Tarjeta nueva en el Inicio de esos tres roles y un botón en «Admin → Empleados».
- **Esquema:** 7 tablas nuevas (RLS sin políticas ni permisos), 25 funciones (14 de la app), 3 candados «solo inserta». **No reemplaza ninguna función ni altera tablas que ya existen.**
- **Datos personales y de pago:** viven solo en esas tablas y salen solo por funciones que miran rol y local. Nada sensible va a `employees`.
- **Escribe en `employees`** cuando una persona lo pide: el alta inserta una fila (como «+ Agregar») y la baja o la vuelta cambian `is_active`.
- **No siembra** personas ni valores de decreto. **No toca** caja (I5), propinas, sagrados ni Edge. Sin `pg_net`, sin cron.
- **Cambia algo que ya se podía hacer:** una fila de `employees` con ficha no se puede **borrar** (23503); se desactiva, como hoy se hace.

`sha256` de `supabase/migrations/327_personal_ficha.sql`: `095b508fe287d7a9288e0362900c6e9c621662b3c9ceb01409548da2e258d323`

## Responsables

Ejecuta la sesión coordinadora con turno de prod. Controla otra persona o sesión, con las lecturas de abajo.

## Antes y después (solo lectura, sin nombres)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;                 -- antes 326 o más · después 327
select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and (relname like 'per\_%' or relname = 'salarios_minimos'); -- 0 · 7
select proname, right(md5(regexp_replace(prosrc, '\s', '', 'g')), 12), has_function_privilege('anon', oid, 'execute') as anon, has_function_privilege('authenticated', oid, 'execute') as auth
  from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'per\_%' or proname like '\_per\_%') order by 1;    -- después: anon siempre false; auth solo en las 14 per_*
select relname, relrowsecurity, has_table_privilege('authenticated', oid, 'select') as lee, has_table_privilege('anon', oid, 'select') as anon from pg_class
 where relkind = 'r' and relnamespace = 'public'::regnamespace and (relname like 'per\_%' or relname = 'salarios_minimos');         -- true, false, false
select count(*), count(*) filter (where is_active) from public.employees;       -- igual antes y después
commit;
```

## Huellas (md5 de `prosrc` sin espacios, últimos 12)

| Función | Huella |
|---|---|
| `_per_acceso` | `…c53e10c1a575` |
| `_per_acceso_ficha` | `…7722356b1be6` |
| `_per_anotar` | `…89798a773451` |
| `_per_es_mia` | `…707821631515` |
| `_per_faltan` | `…1d60d2eab318` |
| `_per_hoy` | `…fc220fa1dd65` |
| `_per_misma` | `…baba7c27069a` |
| `_per_nombre` | `…26e412b69da1` |
| `_per_porton` | `…9db01923f4cb` |
| `_per_solo_inserta` | `…268a10ea5789` |
| `_per_tarifa_en` | `…aae65c3b0ee0` |
| `per_alta` | `…edce769a8ba2` |
| `per_baja` | `…c23810625836` |
| `per_banco_confirmar` | `…f3b449a797ce` |
| `per_banco_guardar` | `…7f5a7889770b` |
| `per_confirmar` | `…44ce8e4a6f26` |
| `per_contrato_guardar` | `…3e6b68742edd` |
| `per_datos_guardar` | `…212bce39531c` |
| `per_ficha` | `…0bc23b8082d7` |
| `per_lista` | `…a739e0dbdaab` |
| `per_minimo_guardar` | `…6e4c5f0eef41` |
| `per_minimos` | `…d4f91d6db24a` |
| `per_tarifa_guardar` | `…f564ec0b53ef` |
| `per_unir` | `…2f6d49629312` |
| `per_volver` | `…0e0af4fb45a3` |

## Pruebas (28-dic)

- **Postgres 16 local, base con la 324** (`python3 scripts/sql/327_pruebas.py | psql …`): «327-OK 100 casos (24 mutaciones caen)», con la vuelta atrás. Cada pedido va con el
  JWT de una cuenta del rol: salonero, cajero, cocina, encargado, encargado de otro local, encargado sin local, cuenta inactiva y `anon`.
- **Dos conexiones** (`scripts/sql/327_concurrencia.sh`): el mismo documento o teléfono a la vez entra uno y el otro avisa; dos cuentas a la vez, queda una por confirmar.
- **Ida, vuelta e ida:** OK.
- **P2** (`scripts/sql/327_medir.sql`, local; cada persona con 6 tarifas, 3 cuentas y 40 cambios):

| Personas | Lista | Ficha | Alta | Aviso de la misma persona | Guardar datos |
|---|---|---|---|---|---|
| 30 (staging tiene 28 activas) | 27 ms | 5 ms | 7 ms | 1 ms | 5 ms |
| 300 | 493 ms | 11 ms | 13 ms | 2 ms | 8 ms |

- **No se corrió en staging.** La base local (`local_armar_base.sh`) deja afuera las migraciones que esperan huellas o datos de prod; la guarda de la 327 pasa y no las usa.

## Criterios de parada

La guarda frena (falta la 324, o ya hay tablas `per_*`) · alguna función con `anon` en true · alguna tabla que `authenticated` pueda leer · un encargado recibe banco o documento.

## Vuelta atrás

- **Solo la pantalla (la más rápida):** revert de la app; las tablas quedan sin uso y el `.sql` no se borra (regla 10).
- **Todo:** `scripts/sql/327_rollback.sql` como migración nueva, **antes** que la de la 324. **Se para con cualquier dato cargado** y dice cuánto. Borrar igual pierde fichas,
  tarifas y cuentas y pide decisión escrita del dueño (`set local satori.r327_borrar = 'si'`). Las altas y bajas hechas en `employees` no se deshacen.

## Firma y bitácora

- Pendiente.
