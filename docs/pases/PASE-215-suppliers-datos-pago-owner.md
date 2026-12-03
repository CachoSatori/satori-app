# Pase a PROD de la mig 215 `suppliers_datos_pago_owner` (AUD-277) — EN PROD (2-dic, #430)

Formato de `PASE-212`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, secretos ni cron; nada bajo
`supabase/functions/`). Origen: hallazgo 277 de Grok (ALTO), confirmado por el coordinador en PROD en solo lectura el 2-dic
12:00 (-06:00). Numeración: 213 reservada (PR 2 de la 211) · 214 = PR #429 · **215 = esta**.
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA de cabeza del PR, Gate
verde, batería, mutaciones y P2 en staging por la sesión de CC del dueño, verificador independiente —esquema y seguridad— y
validación física: el cajero y el encargado ven el cambio). Rama: `claude/suppliers-datos-pago-owner`.

## 1. Qué pasa y qué no

**Pasa:**
- `public.suppliers_bitacora` (solo inserción): proveedor, acción (alta · cambio · baja), columna, antes, después, quién
  (uid), rol, cuándo. **IBAN enmascarado** (`••••` + últimos 4). Lee: owner y contador. Nadie la edita ni la borra (sin
  grants de escritura y trigger de inmutabilidad, también para postgres).
- `public._suppliers_guarda_pago()` (BEFORE INSERT/UPDATE/DELETE, SECURITY DEFINER, `search_path = public, pg_temp`):
  - Columnas de pago: `cuenta_iban`, `metodo_pago`, `moneda`, `ciclo_pago`, `email`, `whatsapp`, `notificar_pago`,
    `is_active`. **UPDATE de cualquiera → solo owner** (o «sistema»: sin usuario en el JWT —postgres, service_role, cron—).
    Si no: `42501 SOLO_DUENO`. En texto, `''` = `null` y se ignoran espacios en los extremos (no frena una edición sin cambios).
  - **INSERT de cajero o manager (D1 = B):** moneda, ciclo y método libres; IBAN, email y WhatsApp vacíos, `notificar_pago =
    'no'`, activo. Si no: `42501`.
  - **DELETE → solo owner** (o sistema).
  - Anota cada columna de pago, `name` y `aliases` que cambian (también del owner); en el alta, las que traen valor; en el
    borrado, una fila. Nombre y alias siguen editables por cajero y manager, pero con rastro (ronda 2: renombrar o agregar
    un alias puede desviar facturas o pagos a otro proveedor).
- Políticas: `suppliers_op_write` (ALL) → `suppliers_op_insert` + `suppliers_op_update` (owner/manager/cajero, mismo texto)
  + `suppliers_owner_delete` (solo owner). Las de lectura no cambian.
- App: Proveedores muestra los datos de pago en gris para cajero y manager con «🔒 Solo el dueño puede cambiar los datos de
  pago»; el «×» (desactivar) solo lo ve el owner; la edición manda solo lo que el rol puede tocar (`payloadProveedor`, sin
  `is_active` ni valores por defecto); el error de la base se traduce al mismo texto.

**No pasa:** no toca plata ni sagrados (`cash_movements`, pagos, cierres, propinas; contrato 215 lo frena). No cambia
`pago-notificar` (lee `suppliers` como antes). `proveedor_agregar_alias` (153) sigue andando: `aliases` no es de pago
(batería C12). No carga datos ni migra la historia: la bitácora arranca vacía.

**Lo que va a ver el encargado (manager) y el cajero:** en Caja → «Proveedores», al tocar «✏», los campos IBAN, método,
moneda, ciclo, email, WhatsApp y notificar en gris con «🔒 Solo el dueño puede cambiar los datos de pago.»; nombre, categoría
y contacto se siguen editando. En «+ Nuevo Proveedor» eligen moneda, ciclo y método; IBAN, email, WhatsApp y notificar en
gris («… El resto lo podés cargar vos.»). Ya no ven el «×» para desactivar. El alta desde Caja (turno), el asistente y la
Bandeja siguen igual (no mandan IBAN ni contacto).

## 2. Huellas

- SHA de la rama: el de la cabeza del PR al firmar.
- **R13 — lo que reemplaza:** la política `suppliers_op_write`. md5(`cmd|roles|qual|with_check`) leído en PROD (solo lectura,
  2-dic ~12:15 CR, ledger 212) = `34ced79d78f93b7b4c4bb399541396cf`. La migración aborta si no coincide; la vuelta atrás la
  devuelve letra por letra (el texto de la 012) y verifica el mismo md5.
- PROD 2-dic: ningún trigger de usuario en `suppliers` salvo `trg_suppliers_updated_at` (`handle_updated_at`); los nombres
  `suppliers_bitacora`, `_suppliers_guarda_pago`, `_iban_enmascarado`, `_suppliers_bitacora_inmutable` están libres.

## 3. Lectura previa en PROD (solo lectura, `begin read only … rollback`, ref `yiczgdti…` leído antes; solo conteos)

| Qué | Valor (2-dic) |
|---|---|
| Proveedores · activos | 91 · 64 |
| Con IBAN cargado | **0** (los 91 tienen `''`; ninguno `null`) |
| Con email · con WhatsApp · con aviso por email | 5 · 3 · 4 |
| Con `updated_at` en los últimos 30 días (bruto · descontando altas) | 28 · 27 |
| Altas en los últimos 30 días | 2 |
| Con alias (153) | 14 |
| Sin ningún movimiento de Caja (borrables por el owner sin FK) | 40 |
| Roles activos | owner 3 · manager 1 · cajero 1 · contador 1 |

Lectura: hoy no hay IBAN cargado, así que el riesgo inmediato es el **correo/WhatsApp** del comprobante (5 y 3) y desactivar.
Los 27 cambios de 30 días no se pueden atribuir (no hay bitácora): desde la 215 sí.

## 4. Prueba en staging (P2 incluida) — la corre la sesión de CC del dueño

Ver «Prompt P2 en staging» en el PR. Criterios: `215_pruebas.py --psql <staging>` → **40/40 ok**; `--mutar todas` → **16/16
muerden**; `--medir` → `cumple: true` con las METAS (ms, mediana, 1000 proveedores ×11 de prod): update de 1 IBAN (owner)
≤ 5 · update de nombre (cajero) ≤ 5 · alta (cajero) ≤ 5 · update de los 1000 ≤ 400 · `getSuppliers` ≤ 20.
Local (Postgres 16 + `215_preludio_local.sql`, 2-dic, ronda 2): 40/40 · 16/16 · antes → después (ms): 0,47 → 0,78 · 0,42 → 0,53 ·
0,08 → 0,19 · 28 → 65 · 6,2 → 6,4.

## 5. Humo antes y después (solo lectura)

```sql
begin read only;
select (select count(*) from public.suppliers) prov,
       (select count(*) from public.suppliers where is_active) activos,
       (select count(*) from pg_policies where schemaname='public' and tablename='suppliers' and cmd in ('INSERT','UPDATE','DELETE','ALL')) pol_escritura,
       (select string_agg(policyname, ',' order by policyname) from pg_policies where schemaname='public' and tablename='suppliers') politicas,
       (select count(*) from pg_trigger where tgrelid='public.suppliers'::regclass and not tgisinternal) triggers,
       to_regclass('public.suppliers_bitacora') is not null bitacora,
       (select max(version) from supabase_migrations.schema_migrations) ledger;
rollback;
```
Antes: 91 · 64 · 1 · `Managers y owners ven proveedores,suppliers_contador_select,suppliers_op_write,suppliers_proveedor_select`
· 1 · false · 212 (o 214 si entró el #429). Después: igual en prov/activos · 3 · `…,suppliers_op_insert,suppliers_op_update,
suppliers_owner_delete,…` · 2 · true · 215, y **1 fila del ledger para la 215 con su `name`**.

## 6. Criterios de parada

- La guarda aborta (md5 distinto o trigger nuevo en `suppliers`) → no se fuerza: se relee la política viva y se rehace el PR.
- Después del merge, si el cajero no puede editar el nombre de un proveedor o dar de alta uno desde el turno → vuelta atrás.
- Check «Supabase Preview» en rojo o ledger sin la fila 215 → se para y se avisa (no `repair`).

## 7. Vuelta atrás

`scripts/sql/215_rollback.sql` (una transacción): saca el trigger, la función y las 3 políticas nuevas, **devuelve
`suppliers_op_write` letra por letra** (verifica el md5 `34ced79d…`), borra la bitácora **solo si está vacía** (si tiene
filas se conserva: es el rastro) y la fila 215 del ledger. En el mismo momento, un PR que saca el `.sql` de `main`
(regla 10). App: revert del merge (los campos vuelven a ser editables; sin la 215 la base deja escribir como hoy).

**Límites conocidos (ronda 2, verificador):**
- **Rollback con la bitácora llena impide reaplicar la 215:** la vuelta atrás conserva `suppliers_bitacora` si tiene filas, y
  la guarda de la 215 para si la tabla ya existe. Para volver a aplicarla hay que decidir antes qué hacer con esas filas
  (renombrarla o exportarla); no se borra el rastro sin firma.
- **`INSERT … ON CONFLICT DO UPDATE`:** el trigger BEFORE INSERT corre antes de detectar el conflicto, así que un upsert
  deja filas «alta» en la bitácora aunque termine en UPDATE (y el UPDATE pasa además por la guarda). La app no usa upsert
  sobre `suppliers` (`upsertSupplier` hace insert o update por separado).
- **`contact` es texto libre** y no es columna de pago: cajero y manager lo editan y no queda en la bitácora. Si alguien
  escribe ahí un IBAN o un correo, la regla no lo cubre. La guía 6.2 dice que los datos de pago van solo en sus campos, nunca
  en notas; `pago-notificar` no lee `contact`.

## 7 bis. Cola (preexistente, NO se arregla en este PR)

- El rol `proveedor` lee **todas** las filas de `suppliers` (`suppliers_proveedor_select`, `get_my_role()::text = 'proveedor'`,
  sin filtro por fila): incluye correo, WhatsApp e IBAN de otros proveedores. Va a su propio PR.
- `anon` y `authenticated` tienen **TRUNCATE** en 20 y 44 tablas (dato del verificador). No se alcanza por PostgREST; quitarlo
  es blindaje. Va a su propio PR.

## 8. Orden

1. Firma del dueño sobre el SHA (con D1 decidida). 2. Gate verde sobre ese SHA. 3. Batería + mutaciones + P2 en staging
(sesión de CC del dueño) y verificador independiente. 4. Validación física (cajero y encargado). 5. Humo «antes». 6. Merge en
ventana. 7. Branching aplica. 8. Humo «después» + ledger. 9. Bitácora acá y ⚡ARRANQUE.

## 9. Firma y bitácora

| Cuándo (-06:00) | Quién | Qué |
|---|---|---|
| 2026-12-02 ~12:15 | agente constructor | Lectura previa en PROD (solo lectura, §3) y md5 de la política (§2). PR en borrador. |
| 2026-12-02 | dueño | D1 = B (lo implementado). |
| 2026-12-02 | agente constructor | Ronda 2 (menores del verificador, que dio LISTO): `aliases` en la bitácora (B5), S3 (authenticated sin `sub`), límites y cola en el PASE, main `86f02019`. 40/40 · 16/16 local. |
| 2026-12-02 | dueño | Firma sobre el SHA, por chat. |
| 2026-12-02 14:43 | sesión coordinadora | Merge de #430 y humo en prod: ledger 215 · políticas `op_insert` / `op_update` / `owner_delete` · trigger `trg_suppliers_guarda_pago` · bitácora con 0 filas · 91 proveedores · caja igual. |
| 2026-12-02 18:26 | sesión de CC del dueño | Aplicada en staging, con su propio `begin`/`commit` y la fila del ledger aparte. |
| 2026-12-02 | dueño | Excepción P2: las metas de `select_activos` y del update masivo están mal calibradas; se corrigen en la cola. |
| | dueño | Pendiente: validación de Caja → Proveedores como cajero. |
