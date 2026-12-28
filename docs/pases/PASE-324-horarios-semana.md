# PASE-324 · Horarios del personal, PR 1: la semana de salón y barra en la app — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/horarios-semana`. **No antes del 6-ene** (congelado del 23-dic al 5-ene) y después de la 323: Branching rechaza una versión menor
> que la última. Si la 324 queda por debajo del ledger, toma número nuevo (R16).

## Qué pasa y qué no

- **Pasa:** módulo nuevo «Horarios» (`/horarios`). Owner y manager arman, copian y publican; el contador mira; el personal con cuenta ve la semana
  publicada de su local. Aparece una tarjeta «Horarios» en el Inicio de **todos** los roles.
- **Esquema:** 7 tablas nuevas (RLS sin políticas ni permisos), 22 funciones, 1 trigger propio. **No reemplaza ninguna función ni altera tablas
  que ya existen.** Lee `employees`, `locations`, `profiles` y `pos_ventas_tiempos` (193).
- **No siembra datos.** El primer «Armar con la plantilla» o «Plantillas y puestos» crea 5 puestos y 3 plantillas para ESE local.
- **No toca:** caja (I5), propinas, sagrados, empleados, Edge. Sin `pg_net`, sin cron.

`sha256` de `supabase/migrations/324_horarios_semana.sql`: `c24abfdee2004f0d89b29534d63a8a2660a9ab54c88e05d42b3218abf7b31812`

## Responsables

Ejecuta la sesión coordinadora con turno de prod. Controla otra persona o sesión, con las lecturas de abajo.

## Antes y después (solo lectura, sin nombres)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;                 -- antes 323 o más · después 324
select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and (relname like 'hor\_%' or relname = 'empleado_puestos'); -- 0 · 7
select proname, right(md5(regexp_replace(prosrc, '\s', '', 'g')), 12), has_function_privilege('anon', oid, 'execute') as anon, has_function_privilege('authenticated', oid, 'execute') as auth
  from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'hor\_%' or proname like '\_hor\_%') order by 1;    -- después: anon siempre false; auth solo en las 10 hor_*
select relname, relrowsecurity, has_table_privilege('authenticated', oid, 'select') as lee from pg_class where relkind = 'r' and (relname like 'hor\_%' or relname = 'empleado_puestos'); -- true, false
-- quién no va a ver la semana: cuentas activas sin local (owner y contador no lo necesitan)
select role, count(*) from public.profiles p where is_active and role not in ('owner', 'contador') and not exists (select 1 from public.profile_locations l where l.profile_id = p.id) group by 1;
commit;
```

En prod el 27-dic: ledger 307, 0 tablas de horarios, 0 cuentas activas del personal sin local; de los 13 empleados activos, todos con local.

## Huellas (md5 de `prosrc` sin espacios, últimos 12)

| Función | Huella |
|---|---|
| `_hor_acceso` | `…7ae8475169a5` |
| `_hor_arrancar` | `…b54cfc1522de` |
| `_hor_avisos` | `…c50be730c196` |
| `_hor_cambios_solo_inserta` | `…eae8f7d8a70a` |
| `_hor_cuentas` | `…074d70ac1b7b` |
| `_hor_empleado_vale` | `…dcd27db5db5a` |
| `_hor_hoy` | `…fc220fa1dd65` |
| `_hor_personas` | `…6d75a32b7840` |
| `_hor_porton` | `…c8f36a2e8d52` |
| `_hor_rango` | `…1acce0babdbe` |
| `_hor_se_pisa` | `…c7287796c2b1` |
| `_hor_turno_json` | `…be02d4109a55` |
| `hor_ajustes` | `…b18a0e0eb85e` |
| `hor_curva` | `…36f2744f7f46` |
| `hor_editar` | `…72040b2b9195` |
| `hor_empleado_puestos_guardar` | `…fe1d799b00ad` |
| `hor_plantilla_guardar` | `…7dd2609352ea` |
| `hor_preparar` | `…a8129eda934e` |
| `hor_publicar` | `…6c8517cae49e` |
| `hor_puesto_guardar` | `…88b1c1a51ec7` |
| `hor_semana` | `…95122de78a8a` |
| `hor_semana_armar` | `…a10ebbbe087e` |

## Pruebas (27-dic; batería, dos conexiones e ida y vuelta repetidas el 28-dic)

- **Postgres 16 local, base con la 307** (`python3 scripts/sql/324_pruebas.py | psql …`): «324-OK 100 casos (35 mutaciones caen)», con la vuelta atrás.
  Incluye roles y locales sobre la respuesta de la base: salonero, cajero, otro local, sin local, inactivo y `anon`.
- **Dos conexiones** (`scripts/sql/324_concurrencia.sh`): la misma persona en dos locales a la vez entra una sola vez; la misma celda, uno entra y el otro choca.
- **Ida, vuelta e ida:** OK.
- **P2** (`scripts/sql/324_medir.sql`, 2 años de semanas llenas en dos locales, ~19.000 turnos, local): copiar 56 ms · leer 19 ms · un cambio 22 ms ·
  50 cambios 23 ms · publicar 280 ms (equipo compartido, con carga). **Curva:** `pos_ventas_tiempos` con 56 días en prod (solo lectura), 1,5 s; se pide aparte y no frena la grilla.
- **No se corrió en staging.** En la base local no aplican la 252, 255, 261, 263 y 278 (huellas que solo tiene prod): la 324 no las usa. La base del 28-dic (`local_armar_base.sh` sin
  datos ni ledger de prod) deja afuera más, entre ellas la 192 y varias de caja, compras y conteo; la guarda de la 324 pasa y tampoco las usa.

## Criterios de parada

La guarda frena (falta la 193 o la 244, o ya hay tablas `hor_*`) · alguna función con `anon` en true · un rol del personal lee un borrador.

## Vuelta atrás

- **Solo la pantalla (la más rápida):** revert de la app; las tablas quedan sin uso y el `.sql` no se borra (regla 10).
- **Todo:** `scripts/sql/324_rollback.sql` como migración nueva. **Se para con cualquier dato cargado**, también solo borradores, puestos o
  plantillas, y dice cuánto hay de cada cosa. Alcanza con que alguien haya entrado a «Plantillas y puestos» para que frene. Borrar igual
  pierde todo eso y pide decisión escrita del dueño (`set local satori.r324_borrar = 'si'`).

## Firma y bitácora

- Pendiente.
