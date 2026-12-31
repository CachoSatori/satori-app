# PASE-351 · Personal, PR 6 (primera parte): el reparto del 10 % de servicio — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama `claude/personal-diez-servicio`,
> apilada sobre `claude/personal-ficha` (#704): **primero la 324, después la 327**, y no antes que ningún PR con número menor: Branching rechaza una versión menor que la última.

## Qué pasa y qué no

- **Pasa:** en «Empleados», botón «Regla del 10 %» para el dueño y el contador. El dueño pone desde cuándo rige y quién participa; los dos ven la vista previa.
- **Esquema:** 2 tablas nuevas (RLS sin políticas ni permisos, solo insertan) y 14 funciones (5 de la app). **No reemplaza ninguna función ni altera tablas que ya existen.**
- **Lee, sin escribir:** `pos_ndf_tickets` (servicio de las facturas C), `pos_ndf_cursor`, `tip_sessions`, `tip_entries`, `employees` y las fichas de la 327.
- **No pasa:** no aprueba, congela ni paga la quincena. No siembra la regla ni quién participa. No toca caja (I5), propinas, sagrados ni Edge. Sin `pg_net`, sin cron.
- **Cocina** va en Propinas en una sola fila: no entra en la vista previa, y la pantalla lo dice. Hasta que haya marcas, los montos de la vista previa **no sirven para pagar**.

`sha256` de `supabase/migrations/351_personal_diez_servicio.sql`: `27266c59c2626ba34161ca03cf646a61c5ebc612692d849820299729a0d5aa76`

`sha256` de `scripts/sql/351_rollback.sql`: `d89959c37917d5ca69b68813fa23a9b43f30ceb9ed2a9094b817834f65d66b75`

## Responsables

Ejecuta la sesión coordinadora con turno de prod. Controla otra persona o sesión, con las lecturas de abajo.

## Antes y después (solo lectura, sin nombres)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;                 -- antes: 327 o más, menor que 351 · después: 351
select to_regclass('public.per_fichas') is not null, to_regprocedure('public._pos_jornada(timestamptz)') is not null;   -- true, true
select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname in ('per_reglas_servicio', 'per_servicio_participa');   -- 0 · 2
select proname, right(md5(regexp_replace(prosrc, '\s', '', 'g')), 12), has_function_privilege('anon', oid, 'execute') as anon, has_function_privilege('authenticated', oid, 'execute') as auth
  from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'per\_servicio\_%' or proname like '\_per\_servicio\_%') order by 1;   -- anon siempre false; auth solo en las 5 per_servicio_*
select relname, relrowsecurity, has_table_privilege('authenticated', oid, 'select') from pg_class where relnamespace = 'public'::regnamespace and relname in ('per_reglas_servicio', 'per_servicio_participa');   -- true, false
-- la fila única de Cocina: tiene que dar 1 por local. Con 0 (le cambiaron el nombre) sus horas entrarían como las de una persona si tiene ficha
-- (puede haber más personas activas con rol cocina: el 31-dic en prod había otra, sin horas en Propinas)
select location_id, count(*) from public.employees where role::text = 'cocina' and upper(btrim(full_name)) = 'COCINA' and is_active group by 1;
-- servicio sin dato en facturas cerradas: 0
select count(*) from public.pos_ndf_tickets where estado = 'C' and servicio_crc is null;
commit;
```

## Huellas (md5 de `prosrc` sin espacios, últimos 12)

| Función | Huella |
|---|---|
| `_per_servicio_cambiar` | `…759fad730d9a` |
| `_per_servicio_cuenta` | `…4d364581d6d6` |
| `_per_servicio_es_grupo` | `…944ce8edc64f` |
| `_per_servicio_ficha` | `…05ae15193e74` |
| `_per_servicio_horas` | `…571af03ce217` |
| `_per_servicio_leer` | `…22fa1cb3f999` |
| `_per_servicio_lista` | `…4f04fa6a877e` |
| `_per_servicio_vale` | `…f2498d8eb70d` |
| `_per_servicio_version` | `…3dc89d0a81ee` |
| `per_servicio_calcular` | `…5d77831886be` |
| `per_servicio_participa_guardar` | `…6423e3b362a4` |
| `per_servicio_regla` | `…f7ff710bcc47` |
| `per_servicio_regla_guardar` | `…cd7050ecaa4b` |
| `per_servicio_vista` | `…b2cef3dbe3b6` |

## Pruebas (31-dic)

- **Postgres 16 local, base con la 327** (`python3 scripts/sql/351_pruebas.py | psql …`): «351-OK 79 casos (33 mutaciones caen)», con la vuelta atrás, y con la sesión en hora
  de Costa Rica y en UTC. Cada pedido va con el JWT de una cuenta del rol: encargado, cajero, salonero, barman, barback, runner, cocina, cuenta inactiva y `anon` reciben 42501.
- **47 quincenas al azar** contra otra cuenta escrita aparte: suma exacta y nadie se mueve ₡1.
- **Dos conexiones** (`scripts/sql/351_concurrencia.sh`): dos cambios a la vez, entra uno y el otro se entera. **Ida, vuelta e ida:** OK.
- **P2** (`scripts/sql/351_medir.sql`, local; 45 facturas por día y 60 cambios por persona):

| Personas · años de PoS | Regla | Vista de 16 días (dos cuentas) | Vista de 62 días |
|---|---|---|---|
| 30 · 1 | 26 ms | 160 ms | 314 ms |
| 60 · 3 | 67 ms | 562 ms | 1126 ms |

- **NO PROBADO: la igualdad con la planilla de agosto del dueño.** No la tenemos. Antes de usar la cuenta para pagar hay que pasarle a `per_servicio_calcular` las horas de esa planilla y
  comparar persona por persona.
- **No se corrió en staging.** La base local deja afuera las migraciones que esperan huellas o datos de prod; la 351 no las usa.

## Criterios de parada

La guarda frena · alguna función con `anon` en true · alguna tabla que `authenticated` pueda leer · un encargado o cajero recibe datos · la vista previa dice «No cuadra con el PoS».

## Vuelta atrás

- **Solo la pantalla (la más rápida):** revert de la app; las tablas quedan sin uso y el `.sql` no se borra (regla 10).
- **Todo:** `scripts/sql/351_rollback.sql` como migración nueva, **antes** que la de la 327. **Se para si hay reglas o participaciones cargadas** y dice cuántas; borrarlas igual pide
  decisión escrita del dueño (`set local satori.r351_borrar = 'si'`).

## Firma y bitácora

- Pendiente.
