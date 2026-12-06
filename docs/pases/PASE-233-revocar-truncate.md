# Pase a PROD de la mig 233 `revocar_truncate_public` (TRUNCATE fuera para anon y authenticated) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema y seguridad. No se mergea ni se aplica sin su firma por chat sobre el SHA de cabeza del PR.

Formato de `PASE-224`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron; nada bajo
`supabase/functions/`). Rama `claude/seg-revocar-truncate`. Responsables: ejecución = sesión coordinadora del día · control =
el dueño (firma, batería de §8 en staging por la sesión de CC del dueño —regla 14—, verificador independiente: esquema y
seguridad).

**Numeración:** 225–232 tomadas por PRs abiertos → **233**. **Orden con el #467 (mig 232):** el #467 entra antes. La 233 da
el mismo resultado con la 232 antes o después (batería B, C, E). Si la 233 entrara primero, Branching rechazaría después la
232 (versión menor, R16) y habría que renumerarla.

## 1. Qué pasa y qué no

**Pasa:**
- `revoke truncate on all tables in schema public from anon, authenticated;` (tablas que ya existen).
- `alter default privileges for role postgres in schema public revoke truncate on tables from anon, authenticated;`
  (tablas nuevas que cree `postgres`: migraciones, editor SQL, editor de tablas del panel).
- Guarda: si alguna función **SECURITY INVOKER** que anon o authenticated pueden ejecutar hace `TRUNCATE` (texto de la
  función sin comentarios), se para sin tocar nada. Comprobación final: nadie (anon/authenticated) con TRUNCATE en public y
  el default ACL de postgres sin `D` para ellos; si no, se aborta todo.

**No pasa:** service_role (TRUNCATE en 130/132; no se toca) · SELECT/INSERT/UPDATE/DELETE/REFERENCES/TRIGGER/MAINTAIN ·
RLS y policies · funciones · otros esquemas · ninguna fila (tampoco `cash_movements`) · sagrados.

**Límite (no se puede desde una migración):** los privilegios por defecto de `supabase_admin` en public también dan
`arwdDxtm` a anon y authenticated. `postgres` no es superusuario ni miembro de `supabase_admin` (leído §3), así que no los
puede cambiar. Solo afectan a tablas que cree la plataforma en public: hoy ninguna (las 132 son de `postgres`). La red es la
batería de §8 (A1) corrida de vez en cuando, o un pedido a soporte de Supabase.

**Qué ve el personal:** nada. PostgREST no expone TRUNCATE.

## 2. SHA y huellas
Cabeza del PR: la del PR al firmar. Sagrados sin cambios: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` ·
`cierrePozo.ts` `bf22ee44`.

## 3. Lecturas previas en PROD (5-dic, solo SELECT, ref `yiczgdti…`)
- Ledger: `max(version)` = 224. PostgreSQL 17.6. `current_user` del conector = `postgres` (no superusuario).
- 132 tablas en public (+2 vistas), **todas de `postgres`**.
- TRUNCATE directo (grantor `postgres`, sin grant option; ninguno por PUBLIC; ninguno en vistas):
  - **anon (20):** cash_cierres_dia, customer_interactions, customers, documents, employees, exchange_rates,
    finance_accounts, finance_actuals, finance_budget, ingredient_prices, ingredients, inventory_movements,
    inventory_review_task, loyalty_config, loyalty_rewards, profiles, recipe_ingredients, recipes, role_tip_points,
    supplier_item_map.
  - **authenticated (44):** accounting_entries, cash_cierres_dia, cash_movements, cash_sessions, credit_applications,
    customer_interactions, customers, documents, employee_bajas, employees, exchange_rates, finance_accounts,
    finance_actuals, finance_budget, ingredient_prices, ingredients, inventory_movements, inventory_review_task, locations,
    loyalty_config, loyalty_rewards, movement_deletions, movement_edits, pos_mesas_internas, pos_ndf_cursor, pos_ndf_open,
    pos_ndf_ticket_lines, pos_ndf_tickets, product_map, profile_locations, profiles, recipe_ingredients, recipes,
    role_tip_points, sops, supplier_credits, supplier_item_map, suppliers, tip_entries, tip_sessions, ventas_comps,
    ventas_dias, ventas_hist, ventas_metas.
  - service_role: 130 de 132 (no se toca).
- `pg_default_acl` en public (tablas, `r`):
  - `postgres`: `{postgres=arwdDxtm, authenticated=arwdDxtm, service_role=arwdDxtm}` (anon ya no desde la 090).
  - `supabase_admin`: `{postgres=…, anon=arwdDxtm, authenticated=arwdDxtm, service_role=arwdDxtm}` (no se puede tocar).
- Funciones con «truncate» en el texto: 4 (`public._inv_movimientos_solo_estado`, `public._inv_producto_reasignacion_inmutable`,
  `storage.list_objects_with_delimiter`, `storage.search_by_timestamp`): **ninguna ejecuta TRUNCATE** (comparan `TG_OP` o
  lo nombran). Con la expresión de la guarda: **0**. `cron.job`: 4 jobs, ninguno con TRUNCATE.
- Repo: ninguna Edge ni código de la app usa TRUNCATE. `scripts/clone_prod_to_staging.py` trunca staging como `postgres`
  (dueño): no cambia.

## 4. Prueba local (PG16) — hecha por el agente
`scripts/sql/233_pruebas.py` (plantilla con el árbol ≤ 232 + `233_preludio_local.sql`, que deja TRUNCATE y default ACL como
prod; cada escenario en una base nueva): **27/27** con `--real-232` (25/25 sin ella). Mutaciones: **8/8 muerden**. Estática:
`supabase/truncatePublic.test.ts` (6 casos; 3 mutaciones caen).

## 5. Humo antes y después (prod, solo lectura)
```sql
-- (a) pares rol:tabla con TRUNCATE (antes 64; después 0)
select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join (values ('anon'),('authenticated')) r(rol)
 where n.nspname = 'public' and c.relkind in ('r','p','v','m','f') and has_table_privilege(r.rol, c.oid, 'TRUNCATE');
-- (b) service_role con TRUNCATE (antes y después 130)
select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('r','p') and has_table_privilege('service_role', c.oid, 'TRUNCATE');
-- (c) default ACL de postgres en public (después: authenticated=arwdxtm, sin D)
select d.defaclacl::text from pg_default_acl d join pg_namespace n on n.oid = d.defaclnamespace
 where d.defaclrole = 'postgres'::regrole and n.nspname = 'public' and d.defaclobjtype = 'r';
-- (d) ledger: exactamente 1 fila 233
select version, name from supabase_migrations.schema_migrations where version = '233';
```
Además: «Supabase Preview» en success («All migrations are up to date») y la app abre con cajero y owner (Caja, Propinas).

## 6. Criterios de parada
La migración aborta sola si la guarda o la comprobación final fallan (nada queda a medias). Si después (a) ≠ 0, (b) ≠ 130 o
(c) conserva `D`: se para y se avisa; no se improvisa en prod.

## 7. Vuelta atrás
`scripts/sql/233_rollback.sql`: guarda (la 233 tiene que estar aplicada), `grant truncate` tabla por tabla a la lista de §3
(salta las 4 del libro viejo si la 232 está aplicada; las devuelve `232_rollback`; orden: primero este, después
`232_rollback`), y `grant truncate` en los privilegios por defecto de postgres a authenticated. Con firma, como `postgres`,
y en el mismo momento un PR que saque la 233 de `main` (regla 10: el `.sql` del ledger no se borra; si no, una migración
nueva).

## 8. Batería para la sesión de CC del dueño (STAGING `hwiatgic…`, Management API, termina en ROLLBACK)
Staging puede no tener la misma lista que prod: la batería compara contra su propia foto de antes.
```sql
begin;
create temp table _antes as
  select r.rol, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
   cross join (values ('anon'),('authenticated')) r(rol)
  where n.nspname = 'public' and c.relkind in ('r','p') and has_table_privilege(r.rol, c.oid, 'TRUNCATE');
\i supabase/migrations/233_revocar_truncate_public.sql   -- pegar el archivo tal cual
-- A1: 0 pares con TRUNCATE
select count(*) = 0 as a1 from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join (values ('anon'),('authenticated')) r(rol)
 where n.nspname = 'public' and c.relkind in ('r','p') and has_table_privilege(r.rol, c.oid, 'TRUNCATE');
-- A2: intento real como authenticated (tiene que dar 42501)
do $a2$ begin
  set local role authenticated;
  begin truncate public.sops; raise exception 'A2 FALLA: authenticated pudo truncar';
  exception when insufficient_privilege then raise notice 'A2 OK'; end;
  reset role;
end $a2$;
-- A6: tabla nueva de postgres sin TRUNCATE
create table public._t233 (id int);
select not has_table_privilege('authenticated','public._t233','TRUNCATE') and has_table_privilege('authenticated','public._t233','SELECT') as a6;
drop table public._t233;
rollback;
```
Mutación en staging: correrla sin la línea `revoke truncate on all tables …` (y con los `raise exception` de la comprobación
final como `raise notice`) → A1 y A2 tienen que caer. Si el conector cancela algo, no se reescribe el SQL (regla 14).

## 9. Firma y bitácora
| Fecha y hora (-06:00) | Qué | Quién | Resultado |
|---|---|---|---|
| — | firma sobre el SHA | dueño | pendiente |
