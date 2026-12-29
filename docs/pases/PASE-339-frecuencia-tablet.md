# PASE-339 · Qué se cuenta y cada cuánto, parte 4: la tablet pide solo lo que toca — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1), con la app en el mismo merge. Rama `claude/conteo-frecuencia-tablet`.
> **Orden: 314 → 316 → 323 (#690) → 332 (#719) → 336 (#723) → 337 (#724) → 338 (#725) → 339.** La guarda frena si falta la 323 o la 338, o si alguien cambió los cuerpos.
> Ejecución: la sesión coordinadora del día. Control: el verificador, que no puede ser quien la corre.

## Qué pasa y qué no

- `_inv_conteo_catalogo` (la lista que lee la tablet) suma la clave `no_tocan`: qué productos no tocan en la fecha de conteo de hoy y en la que sigue, y cuándo vuelven a tocar.
- **Al aplicarla no cambia nada:** sin reglas cargadas la clave no viaja y la lista es, letra por letra, la de antes. La app se ve igual.
- **Con reglas:** la tablet pide lo que toca, deja lo demás plegado y cuenta lo mismo que el cierre.
- La regla sale de la 337 (`_inv_frecuencia_tramos`, `_inv_frecuencia_toca`). La tablet no la calcula: solo elige cuál de las dos fechas que mandó la base es la de hoy.
- **No dice nada de lo contado:** ni números, ni si había uno.
- **App vieja con la 339:** no lee la clave; pide todo, como hoy. **App nueva sin la 339:** pide todo, como hoy.
- No escribe datos. Sin caja (I5), pagos, sagrados, Edge, `pg_net` ni cron. Las dudas (parte 5) no cambian; esa parte toma otro número.

## Huellas

| Archivo | sha256 |
|---|---|
| `supabase/migrations/339_conteo_frecuencia_tablet.sql` | `65d5aacbdc8fd1c605f78497ff828442c5a06425c25bfbe5b4e2cbd8034e9486` |
| `scripts/sql/339_rollback.sql` | `c162cd943951a78ae41a2b3c8063efd0104bcc10e08528b4ed916a4ded89cc1a` |

| Función (md5 de prosrc sin espacios) | antes | después |
|---|---|---|
| `_inv_conteo_catalogo` | `012eb007c979dbd45da859861311e307` (323) | `50ba066b082b04886bfd7941565bf403` |
| `_inv_conteo_no_tocan` | no existe | `617db54c9122513540bddbd22fd2b8d5` |

## Pruebas (29-dic, Postgres 16 local)

- `python3 scripts/sql/339_pruebas.py | psql …`: **339-OK, 18 casos, caen las 22 mutaciones**, con la vuelta atrás. La base se armó desde las migraciones, sin las guardas que piden
  datos de prod; las huellas de lo que toca esta parte son las de los PASE-323, 337 y 338.
- La cuenta que hace la tablet con su lista da lo mismo que `_inv_cierre_resumen`: lunes, día 1, contado de más, «no está acá», reconteo pedido y regla cambiada el mismo día.
- A ciegas: con número, con «no está» o sin nada antes, la lista es idéntica; también con la regla cambiada ese día. En un lugar aprobado se compara con número y sin nada (lo que
  «no está acá» ya salió del lugar al aprobar).
- Al azar: 35 decisiones y 61 días, producto por producto contra `_inv_toca`.

**P2, medido local** (480 productos, 17 lugares, 27 fechas; una lectura de la lista):

| Carga | mediana | máximo |
|---|---|---|
| Antes de la 339 | 7 ms | 9 ms |
| Con la 339, sin reglas | 10 ms | 11 ms |
| 256 productos con regla | 26 ms | 29 ms |
| Más de 21.000 decisiones | 299 ms | 340 ms |
| Y los 480 cambiados el mismo día del conteo | 1.821 ms | 2.167 ms |

**La última fila no es de esta parte:** es lo que tarda la 337 en mirar, producto por producto, qué se contó antes de una decisión tomada ese mismo día. El resumen del cierre tarda lo mismo ahí
(1.793 ms). La tablet lee la lista cada medio minuto: **la carga grande de la lista no conviene hacerla un lunes ni un día 1**. Esas decisiones se vuelven a mirar en cada lectura, también
en las semanas siguientes. Un día cualquiera, la decisión rige desde la fecha siguiente y no pasa.

**Sin probar:** staging (Postgres 17; le faltan las migraciones de antes) y la tablet real.

## Lectura antes y después (solo lectura)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')), prosecdef, proconfig, proacl from pg_proc
 where pronamespace = 'public'::regnamespace and proname in ('_inv_conteo_catalogo', '_inv_conteo_no_tocan') order by 1;
select a.location_id, a.area, md5(public._inv_conteo_catalogo(a.location_id, a.area)::text) from public.inv_conteo_areas a where a.activo order by 1, 2;   -- sin reglas y sin conteos en el medio, igual antes y después
select count(*) from public.inv_conteo_frecuencia;
rollback;
```

## Criterios de parada

Guarda que no coincide · sin reglas, una lista distinta de la de antes · con reglas, un título que no da el total de «Cerrar conteo» · la lista en más de 2 s.

## Vuelta atrás

`scripts/sql/339_rollback.sql`, como migración nueva (regla 10): la lista vuelve al cuerpo de la 323 y la tablet pide todo. No hay datos que devolver. Va antes que la de la 338. La app nueva anda sin la clave.

## Firma y bitácora

| Fecha y hora (CR) | Quién | Qué | Resultado |
|---|---|---|---|
| | | | |
