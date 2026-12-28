# PASE-327 · Personal, PR 1: la ficha interna de cada persona — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/personal-ficha`, apilada sobre `claude/horarios-semana` (#689): **primero la 324**. **No antes del 6-ene** y después de la 326: Branching
> rechaza una versión menor que la última. Si la 327 queda por debajo del ledger, toma número nuevo (R16).

## Qué pasa y qué no

- **Pasa:** módulo nuevo «Empleados» (`/empleados`) para owner, contador y manager. Tarjeta nueva en el Inicio de esos tres roles y un botón en «Admin → Empleados».
- **Esquema:** 8 tablas nuevas (RLS sin políticas ni permisos), 37 funciones (17 de la app), 3 candados «solo inserta». **No reemplaza ninguna función ni altera tablas que ya existen.**
- **Datos personales y de pago:** viven solo en esas tablas y salen solo por funciones que miran rol y local. Nada sensible va a `employees`.
- **Escribe en `employees`** cuando una persona lo pide: el alta inserta una fila (como «+ Agregar») y la baja o la vuelta cambian `is_active`.
- **No siembra** personas ni valores de decreto. **No toca** caja (I5), propinas, sagrados ni Edge. Sin `pg_net`, sin cron.
- **Errores sin datos:** todo se revisa antes de escribir; lo que igual frene una tabla sale sin el detalle de Postgres, que traería la fila entera.
- **Cuentas:** hacen falta dos personas con rol owner o contador activas; la que carga una cuenta no la confirma.
- **Bajas:** el encargado las pide, hasta 90 días para adelante; las confirma el dueño o el contador. Hasta el último día inclusive, hora de Costa Rica, la
  persona sigue activa. Después alguien la cierra con un toque: sin cron, y mientras no se cierre queda a la vista en «Empleados».
- **Qué sabe el encargado de una baja:** la que pidió él, con su motivo; la de otro, solo la fecha; la suya, nada hasta que se cierre. **Para reconocer «la suya», su cuenta
  tiene que estar vinculada a su fila** en Admin → Empleados. Sin ese vínculo la ve como la de otro: solo la fecha, nunca el motivo.
- **La regla sobre uno mismo** (`_per_sobre_si`, un solo lugar, cualquier rol): en la propia ficha solo se pide la baja y se retira ese pedido mientras nadie más lo tocó.
  Todo lo demás lo hace otra persona. Un dueño sin ficha vinculada puede todo. **Un único dueño con ficha y sin contador** no puede confirmar la suya: sigue activo, y si hace
  falta se desvincula en Admin → Empleados y la resuelve.
- **Cambia algo que ya se podía hacer:** una fila de `employees` con ficha no se puede **borrar** (23503); se desactiva, como hoy se hace.

`sha256` de `supabase/migrations/327_personal_ficha.sql`: `f48fa1d451387aed66f455a90b9cce9c1a257453017d3b508bff4647f869f9c7`

## Responsables

Ejecuta la sesión coordinadora con turno de prod. Controla otra persona o sesión, con las lecturas de abajo.

## Antes y después (solo lectura, sin nombres)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;                 -- antes 326 o más · después 327
select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and (relname like 'per\_%' or relname = 'salarios_minimos'); -- 0 · 8
select proname, right(md5(regexp_replace(prosrc, '\s', '', 'g')), 12), has_function_privilege('anon', oid, 'execute') as anon, has_function_privilege('authenticated', oid, 'execute') as auth
  from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'per\_%' or proname like '\_per\_%') order by 1;    -- después: anon siempre false; auth solo en las 17 per_*
select relname, relrowsecurity, has_table_privilege('authenticated', oid, 'select') as lee, has_table_privilege('anon', oid, 'select') as anon from pg_class
 where relkind = 'r' and relnamespace = 'public'::regnamespace and (relname like 'per\_%' or relname = 'salarios_minimos');         -- true, false, false
select count(*), count(*) filter (where is_active) from public.employees;       -- igual antes y después
-- encargados activos sin su fila de Empleados vinculada: no se puede reconocer cuál es su ficha
select count(*) from public.profiles p where p.role = 'manager' and p.is_active and not exists (select 1 from public.employees e where e.profile_id = p.id);
commit;
```

## Huellas (md5 de `prosrc` sin espacios, últimos 12)

| Función | Huella |
|---|---|
| `_per_acceso` | `…c53e10c1a575` |
| `_per_acceso_app` | `…61e1eea9669c` |
| `_per_acceso_ficha` | `…e7668d5c8efc` |
| `_per_anotar` | `…89798a773451` |
| `_per_baja_hay` | `…e1345a1f6968` |
| `_per_baja_revisar` | `…119967b1ffee` |
| `_per_cerrar_baja` | `…0d35685d0206` |
| `_per_confirmar_baja` | `…2dc9eb496c61` |
| `_per_de_aca` | `…6534c956229e` |
| `_per_es_mia` | `…707821631515` |
| `_per_faltan` | `…af778e1c5144` |
| `_per_fila_es_mia` | `…ac0510879f15` |
| `_per_hoy` | `…fc220fa1dd65` |
| `_per_misma` | `…baba7c27069a` |
| `_per_nombre` | `…26e412b69da1` |
| `_per_porton` | `…9db01923f4cb` |
| `_per_revisar` | `…57a8e6ea69ce` |
| `_per_sobre_si` | `…665a871264e9` |
| `_per_solo_inserta` | `…268a10ea5789` |
| `_per_tarifa_en` | `…aae65c3b0ee0` |
| `per_alta` | `…1b889e018fb1` |
| `per_baja` | `…cc2320dcda9b` |
| `per_baja_corregir` | `…63b096df505e` |
| `per_baja_pedir` | `…01f497af6141` |
| `per_baja_resolver` | `…dc0c02bb4c2c` |
| `per_banco_confirmar` | `…484d123d4d7a` |
| `per_banco_guardar` | `…36a09ebd73cf` |
| `per_confirmar` | `…664a6b512d57` |
| `per_contrato_guardar` | `…62f9e5b6949f` |
| `per_datos_guardar` | `…4e2e2ec89400` |
| `per_ficha` | `…41a20442716a` |
| `per_lista` | `…25ce8a124d28` |
| `per_minimo_guardar` | `…b77cfd835888` |
| `per_minimos` | `…d4f91d6db24a` |
| `per_tarifa_guardar` | `…d63fc9e49ff9` |
| `per_unir` | `…c3818be034a9` |
| `per_volver` | `…3c99f1a1c25f` |

## Pruebas (28-dic)

- **Postgres 16 local, base con la 324** (`python3 scripts/sql/327_pruebas.py | psql …`): «327-OK 240 casos (85 mutaciones caen)», con la vuelta atrás. Cada pedido va con el
  JWT de una cuenta del rol: salonero, cajero, cocina, encargado, encargado de otro local, encargado sin local, cuenta inactiva y `anon`.
- **Dos conexiones** (`scripts/sql/327_concurrencia.sh`): el mismo documento o teléfono a la vez entra uno y el otro avisa; dos cuentas a la vez, queda una por confirmar; dos tarifas a la vez,
  entra una; dos bajas pedidas a la vez, queda una; uno confirma y otro rechaza, vale el primero.
- **Ida, vuelta e ida:** OK.
- **P2** (`scripts/sql/327_medir.sql`, local; cada persona con 6 tarifas, 3 cuentas y 40 cambios):

| Personas | Lista | Ficha | Alta | Aviso de la misma persona | Guardar datos |
|---|---|---|---|---|---|
| 30 (staging tiene 28 activas) | 6 ms | 11 ms | 14 ms | 2 ms | 11 ms |
| 300 | 51 ms | 42 ms | 64 ms | 4 ms | 63 ms |

- **No se corrió en staging.** La base local (`local_armar_base.sh`) deja afuera las migraciones que esperan huellas o datos de prod; la guarda de la 327 pasa y no las usa.

## Criterios de parada

La guarda frena (falta la 324, o ya hay tablas `per_*`) · alguna función con `anon` en true · alguna tabla que `authenticated` pueda leer · un encargado recibe banco o documento · un error de las `per_*` trae `details` con datos.

## Vuelta atrás

- **Solo la pantalla (la más rápida):** revert de la app; las tablas quedan sin uso y el `.sql` no se borra (regla 10).
- **Todo:** `scripts/sql/327_rollback.sql` como migración nueva, **antes** que la de la 324. **Se para con cualquier dato cargado** y dice cuánto. Borrar igual pierde fichas,
  tarifas y cuentas y pide decisión escrita del dueño (`set local satori.r327_borrar = 'si'`). Las altas y bajas hechas en `employees` no se deshacen.

## Firma y bitácora

- Pendiente.
