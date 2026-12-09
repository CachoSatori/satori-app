# Pase a PROD de la mig 241 `caja_reemplazo_foto_y_borrado_directo` (resto de los hallazgos 377 y 385) — SIN FIRMA

PR #495. Entra a prod **solo por merge** (Branching corre `migrate`, regla 1), con la firma del dueño sobre el SHA y
dentro de la ventana de merge (regla 3). Ref de prod `yiczgdti…`; staging `hwiatgic…`.

## 1. Qué pasa y qué no
- **Nuevo:** `terminar_reemplazo_pago(viejo, nuevo, …)` (SECURITY DEFINER), la tabla `cash_reemplazo_pares` (sin acceso
  de la API; solo la escribe esa función) y el trigger `trg_cash_movements_borrado_directo` (+ `_cash_movements_borrado_directo`,
  INVOKER, y `_cash_movement_ligado`, DEFINER).
- **Escribe `cash_movements` por delegación:** `terminar_reemplazo_pago` borra el pago viejo llamando a
  `delete_movement_cascade` (la de la 238). No tiene `insert/update/delete` sobre `cash_movements` en su texto, por eso la
  guarda estática de I5 pasa sin tocar la lista blanca; **no** se agregó a la lista blanca: si cuenta para I5 lo firma el
  dueño.
- **No toca:** `reemplazar_pago_caja`, `delete_movement_cascade`, `delete_supplier_credit` (238), la 071, políticas,
  permisos ni datos existentes.
- **Qué ve el personal:** «Terminar el cambio» (Caja Diaria y Cierre del día) deja la foto de la Bandeja con el pago
  nuevo. Si la base dice que el par no es legítimo (otro proveedor u otro turno, o el nuevo ya reemplazó a otro pago), se
  suelta el cambio con el aviso «No se terminó el cambio: el pago nuevo no corresponde al anterior…» y se ven los dos
  pagos; el encargado borra el que sobra con «Borrar».

## 2. Lecturas previas en PROD (el día del pase, `begin read only … rollback`)
```sql
select max(version) from supabase_migrations.schema_migrations;                      -- = 240 (sin la 241)
select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
 where oid in (to_regprocedure('public.reemplazar_pago_caja(uuid,jsonb,text,text)'),
               to_regprocedure('public.delete_movement_cascade(uuid,text,text,text)'));  -- 94a2133d… y 4a5d9a92… (238)
select count(*) from cash_movements m
 where m.subcategory in ('Ventas cierre','Ajuste de cierre','Caja Fuerte → Banco')
   and (exists (select 1 from documents d where d.linked_movement_id = m.id)
     or exists (select 1 from inventory_movements i where i.cash_movement_id = m.id));   -- = 0 (el cierre no se frena)
```
Si alguna no da lo esperado: **no** se mergea (la guarda de la 241 también se para sola si las huellas no son las de la 238).

## 3. Prueba en staging (9-dic, conector, una transacción con ROLLBACK)
`scripts/sql/241_pruebas.py --armar --staging`: dentro de la transacción entran las dos funciones de la 238 (staging va
en 237), la 241 y la batería. **42/42**, borrado de 300 filas con ~2.900 movimientos y ~830 fotos en ~255 ms. Después:
staging igual que antes (37 movimientos, 25 fotos, 27 borrados, sin trigger ni tabla, ledger 237). Mutaciones: 19, todas
muerden (local, Postgres 16, `--local --mutar todas`).

## 4. Verificación después del merge (prod, solo lectura)
```sql
select max(version) from supabase_migrations.schema_migrations;                      -- = 241
select to_regprocedure('public.terminar_reemplazo_pago(uuid,uuid,text,text)') is not null,
       to_regclass('public.cash_reemplazo_pares') is not null,
       exists (select 1 from pg_trigger where tgname = 'trg_cash_movements_borrado_directo');   -- t, t, t
select has_function_privilege('anon', 'public.terminar_reemplazo_pago(uuid,uuid,text,text)', 'execute'),
       has_table_privilege('authenticated', 'public.cash_reemplazo_pares', 'select');           -- f, f
select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
 where proname in ('reemplazar_pago_caja','delete_movement_cascade');                    -- siguen las de la 238
```
Humo de la app: el run «Deploy to GitHub Pages» del SHA en verde; el primer cierre del día después del pase sella sin
error (los borrados de la 071 pasan por el trigger). Si un cierre o «Deshacer cierre» falla con SA385: criterio de parada.

## 5. Criterios de parada
- La guarda se para (huellas distintas de la 238) → Branching falla: no reintentar, avisar al dueño.
- Un cierre o deshacer cierre falla con SA379/SA385 → vuelta atrás (abajo) y avisar.

## 6. Vuelta atrás
`scripts/sql/241_rollback.sql`, en una transacción. Como la 241 ya estará en el ledger, se aplica como **migración nueva**
con ese cuerpo y el próximo número libre del bloque 200–249 (regla 10: el `.sql` de la 241 no se borra). Saca el trigger
y las tres funciones; la tabla `cash_reemplazo_pares` se saca solo si está vacía (con filas es el rastro de qué pago
reemplazó a cuál). La app cae sola al borrado de siempre cuando la función no está.

## 7. Firma y bitácora
Firma del dueño: _pendiente_ (SHA: ____). Merge: ____ CR. Verificación §4: ____.
