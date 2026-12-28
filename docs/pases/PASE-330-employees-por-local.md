# PASE-330 · Empleados: cada encargado, solo su local — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama `claude/employees-por-local`, apilada sobre
> `claude/personal-ficha` (#704): **primero la 324 y la 327**. Tiene que estar aplicada **antes de sumar el segundo local**. Branching rechaza una versión menor que la
> última: si la 328 o la 329 entran después, toman número nuevo; si la que queda atrás es esta, lo toma ella (R16).

## Qué pasa y qué no

- **Pasa:** en `employees`, el encargado lee, agrega y cambia solo a la gente de sus locales (más su propia fila, solo leer). No puede mandar a nadie a un local ajeno ni traerlo.
- **Borrar por la API:** nadie, tampoco el dueño. La app no borra empleados, los desactiva. El canal de administración sigue pudiendo, con el rastro de la 092.
- **Igual que hoy:** el dueño lee, agrega y cambia todo; contador, cajero y personal leen a los activos y no escriben; una cuenta inactiva, nada.
- **No toca** datos, columnas, funciones, disparadores, caja (I5), propinas, sagrados ni Edge. Sin `pg_net`, sin cron. **Nadie ve un cambio en pantalla** mientras haya un solo local.

`sha256` de `supabase/migrations/330_employees_por_local.sql`: `72890c3e93376de0e2d6a5ec8c95916c55c1821209c9f54ae8069a47a25c611c`

## Permisos sobre la tabla

| | Leer | Agregar | Cambiar | Mover de local | Borrar (API) |
|---|---|---|---|---|---|
| Dueño | todo | sí | todo | sí | **no** (antes sí) |
| Encargado | **sus locales**, activos o no, y su fila | **en sus locales** | **sus locales** | **solo entre los suyos** | **no** |
| Encargado sin local | **su fila** | **no** | **no** | **no** | **no** |
| Contador, cajero, personal | activos, como hoy | no | no | no | no |
| Inactivo, `anon` | nada | no | no | no | no |

## Responsables

Ejecuta la sesión coordinadora con turno de prod. Controla otra persona o sesión, con las lecturas de abajo.

## Antes y después (solo lectura, sin nombres)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;                                             -- antes 327 o más · después 330
select policyname, cmd, roles from pg_policies where schemaname = 'public' and tablename = 'employees' order by 1;   -- antes 2 (ALL y SELECT) · después 4 (INSERT, SELECT, SELECT, UPDATE)
select r, p, has_table_privilege(r, 'public.employees', p) from unnest(array['anon', 'authenticated']) r, unnest(array['select', 'insert', 'update', 'delete']) p;
  -- antes: anon sin select y con el resto; authenticated, todo · después: anon, nada; authenticated, todo menos delete
select count(*), count(*) filter (where is_active), count(*) filter (where location_id is null) from public.employees;   -- igual antes y después
-- los dos tienen que dar 0 ANTES, o la guarda para la migración
select count(*) from public.profiles p where p.role = 'manager' and p.is_active and not exists (select 1 from public.profile_locations l where l.profile_id = p.id);
select count(*) from public.employees where is_active and location_id is null;
commit;
```

**Catálogo leído el 28-dic (solo lectura):** prod y staging tienen las dos políticas y los permisos que la guarda espera, y los dos conteos dan 0. En prod, las 53 filas son
de un solo local, ningún turno de propinas tiene a alguien de otro local y ninguna función sin `security definer` lee la tabla.

## Humo después

Con una cuenta real de cada rol (regla 4): encargado abre Propinas (lista, historial), Ventas → Equipo y Mi Rendimiento · contador abre Propinas · dueño edita a alguien en Admin → Empleados y lo deja como estaba.

## Pruebas (28-dic)

- **Postgres 16 local** (`scripts/sql/330_correr.sh`): «330-OK 340 casos (21 mutaciones caen)». Migraciones reales hasta la 327, con las políticas y permisos de prod
  (`330_preludio_local.sql`). Rol por local para leer, agregar, cambiar, mover y borrar; encargado de uno, de dos y sin local; inactivos y `anon`. La misma matriz falla antes de la 330.
- **Ida, vuelta e ida:** políticas, permisos y disparadores idénticos. Once guardas paran sin tocar nada.
- **La batería de la 327 con la 330 encima:** «327-OK 240 casos (85 mutaciones caen)».
- **P2** (local, 300 personas, encargado): leer la lista, 1,7 ms antes y 1,1 ms después. Prod tiene 53.
- **No se corrió** en staging ni con PostgREST. La base local no arma las migraciones de caja y facturas que esperan huellas de prod; la 330 no las usa.

## Criterios de parada

La guarda frena (falta la 327, políticas o permisos distintos, un encargado o una persona activa sin local) · quedan más o menos de cuatro políticas · cambia algún conteo · a un encargado le falta alguien de su local.

**Si la guarda frena en Branching:** no quedó nada aplicado. Se corrige el dato (asignar el local, en Admin) y se vuelve a correr; ningún otro push a `main` hasta entonces.

## Para cuando haya dos locales

- **Quien trabaja en los dos lleva una fila por local** (la 327 las junta en una ficha). Si en cambio se **mueve** su única fila, el encargado del local viejo deja de verla: en su
  historial de propinas esa persona sale sin nombre, y en un turno todavía abierto no entra en la lista. Mover solo con los turnos cerrados, o mejor, fila nueva.
- **Contador, cajero y personal** siguen leyendo a los activos de todos los locales, como hoy. Limitarlo es otra decisión.

## Vuelta atrás

`scripts/sql/330_rollback.sql` como migración nueva (regla 10); deja políticas y permisos idénticos a los de antes y no toca datos. **Con el segundo local cargado reabre lo que
esta cierra:** pide decisión escrita del dueño. Va antes que la de la 327.

## Firma y bitácora

- Pendiente.
