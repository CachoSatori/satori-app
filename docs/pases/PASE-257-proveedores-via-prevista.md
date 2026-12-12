# Pase a PROD de la mig 257 (Proveedores PR 4: alta y edición solo por las vías previstas) — CON FIRMA

⛔ **DECISIÓN DEL DUEÑO:** permisos (una política reemplazada y un trigger nuevo en `suppliers`). No se mergea ni se aplica
sin su firma por chat sobre el SHA de cabeza del PR.

Formato de `PASE-245`. Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron; nada
bajo `supabase/functions/`). Rama `claude/proveedores-pr4-permisos` sobre `main` `ccb9039`. Responsables: ejecución =
sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA, Gate verde; verificador independiente de
permisos recomendado). **Validación física: no hace falta** (ninguna pantalla cambia; ver §1). Orden con otros PR: la 256
(otro agente) es independiente; si entra antes, esta rama solo trae `main`.

## 1. Qué pasa y qué no

**Pasa:**
- `suppliers`: la política de INSERT `suppliers_op_insert` (215: owner, manager, cajero) se reemplaza por
  `suppliers_owner_insert` (solo owner). El alta de manager, cajero y contador va por `proveedor_alta` (245), que exige
  identidad (cédula o «no emite FE»), no duplica por cédula y avisa «ya existe desactivado».
- Trigger nuevo `trg_suppliers_via_prevista` (BEFORE INSERT OR UPDATE; función `_suppliers_via_prevista`, SECURITY
  INVOKER, anon sin EXECUTE). Mira solo lo escrito **como** `authenticated`/`anon` (la API o una función INVOKER como la
  153); las funciones SECURITY DEFINER (`proveedor_alta`, `proveedor_alta_desde_fe`, las de la 231), service_role y
  postgres pasan sin cambios.
  - INSERT: solo owner (segunda llave, por si alguien vuelve a abrir la política).
  - UPDATE: owner y contador, todo (D-3; lo siguen cuidando la 215, la 245 y la bitácora). Manager y cajero, **solo**
    `name`, `category`, `contact`, `aliases` (lista blanca; `updated_at` lo pone la base). Otra columna → 42501
    `VIA_PREVISTA`. Una columna nueva de `suppliers` queda protegida sola.

**No pasa:** ninguna fila cambia; ningún pago, cierre, propina ni sagrado; I5: no escribe `cash_movements`; DELETE igual
(solo owner); `_suppliers_guarda_pago`, `_suppliers_cedula`, `proveedor_alta`, `proveedor_agregar_alias` y la política de
UPDATE, tal cual. Nada sale a internet desde la base.

**Qué ve el personal:** nada. La app ya no hacía INSERT directo (PR 3, #504) y «✏ Editar» de manager y cajero ya mandaba
solo nombre, categoría y contacto (lo frena `src/shared/api/suppliers.contrato257.test.ts`). Lo único que deja de andar es
escribir directo en la tabla por la API con un token de manager, cajero o contador.

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar. Blob de `supabase/migrations/257_proveedor_via_prevista.sql`: anotar al firmar.
- Guarda (leída en PROD y staging en solo lectura el 12-dic, ledger prod 255 / staging 255, iguales): política
  `suppliers_op_insert` md5(cmd|roles|qual|with_check) `70684da4ddc1ab869ae579c412e032ea`. Además, iguales en prod y
  staging: `_suppliers_guarda_pago` `58b23d00…`, `_suppliers_cedula` `fe701092…`, `proveedor_alta` `1836bf55…`,
  `proveedor_agregar_alias` `570228c1…` (md5 de `pg_get_functiondef`) y el conjunto de políticas de `suppliers` `842ba477…`.
- Sagrados: no se tocan (hashes en el PR).

## 3. Lecturas previas en prod (solo lectura, 12-dic)

| Dato | Valor |
|---|---|
| Proveedores: total · activos | 92 · 62 |
| Grants de `authenticated` en `suppliers` | SELECT, INSERT, UPDATE, DELETE (las limita la RLS) |
| Políticas de escritura | INSERT owner/manager/cajero (215) · UPDATE owner/manager/cajero/contador (245) · DELETE owner |
| Funciones que escriben `suppliers` | `proveedor_alta`, `_fe_emisor_proveedor_a_supplier`, `_proveedor_resolver_emisor` (DEFINER) · `proveedor_agregar_alias` (INVOKER, solo `aliases`) |
| Bitácora, últimos 30 días | altas por la app: 0 · cambios del cajero: solo `aliases` (alias aprendidos) · el resto, owner |
| Otras tablas de proveedor con escritura de la API | `supplier_item_map` (solo owner) · `supplier_credits` sin política de escritura (solo RPC) |

Lo que la bitácora no registra (`category`, `contact`, `created_at`, `id`) no se puede medir hacia atrás.

## 4. Pruebas

Matriz rol × operación (batería `scripts/sql/257_pruebas.sql`: cada operación se hace y se deshace; mide **antes** sin la
257, **después** con la 257 y **después del rollback**):

| Operación | Antes (OW · CO · MA · CA) | Después (OW · CO · MA · CA) |
|---|---|---|
| INSERT directo | ok · rls · **ok** · **ok** | ok · VIA_PREVISTA · **VIA_PREVISTA** · **VIA_PREVISTA** |
| «✏ Editar» (nombre, categoría, contacto) | ok · ok · ok · ok | igual |
| alias por UPDATE directo | ok · ok · ok · ok | igual |
| UPDATE de otra columna (`created_at`) | ok · ok · **ok** · **ok** | ok · ok · **VIA_PREVISTA** · **VIA_PREVISTA** |
| datos de pago (IBAN) | ok · ok · SOLO_DUENO · SOLO_DUENO | igual |
| desactivar | ok · ok · SOLO_DUENO · SOLO_DUENO | igual |
| `proveedor_alta` | ok · ok · ok · ok | igual |
| `proveedor_agregar_alias` | ok · ok · ok · ok | igual |
| `proveedor_buscar` · leer la lista | ok · ok · ok · ok | igual |
| DELETE | ok · 0 filas · 0 filas · 0 filas | igual |

(El INSERT de contador, manager y cajero cae primero en el trigger porque un BEFORE corre antes que el WITH CHECK de la RLS.)

- **Staging** (`hwiatgic…`, conector, ledger 255→256 de otro agente durante la sesión, una transacción que aborta siempre,
  datos ficticios): **40/40** (11 antes + 11 después + C1–C5 + P2 + 11 rollback + Z9). Corrió el SQL armado sin los
  comentarios ni el bloque final de verificación de la migración (los dos corren en local). Después: staging intacto (sin
  `_suppliers_via_prevista`, con `suppliers_op_insert`, sin filas «Zzp257»).
- **Local** (Postgres 16, `local_armar_base.sh` HASTA=255 + preludios 207, 211, 215, 231 y las 215, 231, 235, 245):
  `python3 scripts/sql/257_pruebas.py --local "<local>" --semilla-local` → **40/40**; `--mutar todas` → las 5 mutaciones
  muerden (política abierta → C1 · sin lista blanca → B-U3, C4 · el trigger mira a las DEFINER → B-R1, C5 · sin segunda
  llave → B-I1, C3 · contador bloqueado → B-U*, B-R2, C4).
- **P2** (el cajero edita la categoría de los 200 proveedores, más del doble de prod, dentro de una subtransacción que se
  deshace): staging 107 ms antes → 176 ms después; local 17 → 52 ms. El uso real es de a una fila («✏ Editar», un alias):
  < 1 ms por fila.
- **Contrato estático** `src/shared/api/suppliers.contrato257.test.ts` (Gate): lista blanca base = app, «✏ Editar» de
  manager y cajero solo manda columnas de la lista, la app no hace INSERT/UPSERT directo en `suppliers`, el respaldo de
  alias solo toca `aliases`, md5 de la guarda y rollback letra por letra contra la 215, INVOKER, sin plata ni red.

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,                    -- después: con la 257
       (select count(*) from supabase_migrations.schema_migrations where version = '257') as fila_257,   -- antes 0 · después 1
       (select string_agg(policyname, ',' order by policyname) from pg_policies
         where schemaname = 'public' and tablename = 'suppliers' and cmd = 'INSERT') as pol_insert,      -- antes suppliers_op_insert · después suppliers_owner_insert
       to_regprocedure('public._suppliers_via_prevista()') is not null as via,                           -- antes false · después true
       (select count(*) from pg_trigger where tgrelid = 'public.suppliers'::regclass and not tgisinternal) as triggers, -- antes 5 · después 6
       (select count(*) from public.suppliers) as total,                                                 -- igual
       (select md5(string_agg(to_jsonb(s)::text, ',' order by s.id)) from public.suppliers s) as huella, -- igual
       (select count(*) from public.suppliers_bitacora) as bitacora;                                     -- igual
rollback;
```

## 6. Criterios de parada

- La guarda frena (md5 de la política distinto): no se toca nada; se rehace el paquete.
- Supabase Preview no queda en success, o el ledger no tiene exactamente 1 fila 257 con su `name`.
- `total`, `huella` o `bitacora` cambian.
- Un cajero avisa que «✏ Editar» o un alias ya no guarda: vuelta atrás (§7) y revisar.

## 7. Vuelta atrás

`scripts/sql/257_rollback.sql` (una transacción): borra el trigger y su función y devuelve `suppliers_op_insert` de la 215
letra por letra (lo comprueba por md5). No hay datos que deshacer. Regla 10: con la 257 en el ledger, su `.sql` se queda en
`main` y la vuelta atrás va como migración nueva con este cuerpo. Probada en staging y local dentro de la batería (Z-*).

## 8. Firma y bitácora

| Paso | Quién | Cuándo (-06:00) | Resultado |
|---|---|---|---|
| Firma sobre el SHA | dueño | | |
| Humo antes | coordinador | | |
| Merge → Branching | coordinador | | |
| Humo después | coordinador | | |
