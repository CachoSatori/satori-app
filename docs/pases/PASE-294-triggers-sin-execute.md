# PASE-294 · Las 3 funciones de trigger dejan de ser ejecutables por la API — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1).
> Hallazgo G-037 #440. Rama `claude/seguridad-triggers-sin-anon`.

## Qué pasa y qué no

- **Pasa:** `handle_new_user`, `log_movement_edit` y `unif_on_cash_movement` pierden el EXECUTE de `public`, `anon` y
  `authenticated`. Conservan `postgres` y `service_role`.
- **No pasa:** los triggers disparan igual (Postgres revisa ese permiso al crear el trigger, no al dispararlo). Sin cambios de
  cuerpos, tablas, datos, Edge, secretos ni pantallas.
- **`get_my_role()` queda igual a propósito.** En prod (21-dic, solo lectura) hay políticas para el rol `{public}` que la llaman,
  también en `storage.objects`. Sin EXECUTE, una consulta de `anon` a esas tablas daría error en vez de 0 filas. Para `anon`
  devuelve null. Cerrarla pide pasar antes esas políticas a `authenticated`: PR aparte.

## Prerrequisito

Entra **después de la 293** (Recetario PR 6). Si entrara antes, la 293 se renumera (R16).

## Prueba en staging (21-dic, conector «Supabase STAGING», transacción descartada)

`python3 scripts/sql/294_pruebas.py` arma la batería. Resultado: **«294-OK · pasaron 10 de 10»**. Con el rol `authenticated` ya
sin EXECUTE, editar un movimiento dejó su registro de edición y su asiento; un usuario nuevo creó su perfil inactivo.
Mutación: con el permiso devuelto a una función, la verificación la detecta. **NO PROBADO:** el alta por el servicio de Auth
real (se probó insertando en `auth.users`).

## Lectura previa y humo de después (solo lectura)

```sql
select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as auth, md5(pg_get_functiondef(p.oid)) as md5
  from pg_proc p where p.pronamespace = 'public'::regnamespace
   and p.proname in ('handle_new_user', 'log_movement_edit', 'unif_on_cash_movement', 'get_my_role') order by 1;
```

| Función | antes (anon · auth) | después | md5 (no cambia) |
|---|---|---|---|
| `get_my_role` | sí · sí | sí · sí | `36019de584ea81b632401cfa47e8e2ea` |
| `handle_new_user` | sí · sí | no · no | `a3f8994426684f220f585bdf94004f3b` |
| `log_movement_edit` | sí · sí | no · no | `d99eb26583c8d97372293fc10ac6b01d` |
| `unif_on_cash_movement` | sí · sí | no · no | `c46e4c29643e4b6a2ce972cfd72d6429` |

Después, además: ledger 294 con una sola fila, «Supabase Preview» en success y, con el primer movimiento editado del día, su
fila nueva en `movement_edits`.

## Criterio de parada y vuelta atrás

Si un md5 previo no coincide, se para. Vuelta atrás: `scripts/sql/294_rollback.sql` como migración nueva (regla 10).

## Firma y bitácora

**Aplicada en prod el 21-dic-2026** por merge → Branching: #603, merge `63d840d` (07:25 CR, hora del merge en git). Firma del dueño por pop-up: «Firmo #603» (07:18 CR) sobre `953e4b19`. Verificador independiente: listo. Gate verde (según el mensaje del merge).

Ledger de prod en 301 el 21-dic (leído por la sesión coordinadora). Hora en que se aplicó, lecturas previas y humo de después: no consta.
