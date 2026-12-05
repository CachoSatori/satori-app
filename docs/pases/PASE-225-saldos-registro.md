# PASE-225 · Registro de saldos a favor de notas de crédito electrónicas (ítem 40, PR-A)

> **Estado: SIN FIRMA.** PR #457 en borrador. Vía: **merge → Branching** (regla 1). Nada se aplica a mano. Staging: lo corre
> la sesión de CC del dueño (§8), una llamada por vez.

## 1. Qué pasa y qué no
- **Pasa:** `supplier_credits` + 11 columnas (local, nota, factura, origen, pago y fecha real del pago, rol, cierre) con
  dos restricciones (la del origen aparte, para el PR-B) y un índice único por nota y factura vivas · tabla
  `fe_saldo_bitacora` (solo inserción, lee owner y contador) · triggers: al aplicar un crédito (no entre locales, D-B4; no
  uno cerrado) y al borrar (un crédito de NC electrónica no se borra) · funciones `_caja_fecha_pago`,
  `_fe_saldos_detectar`, `fe_saldos_registro`, `fe_saldo_abrir`, `fe_saldo_cerrar`, `fe_saldo_reabrir` · **reemplaza
  `fe_nota_decidir`** (guarda md5 sobre la 212) con la guarda del hallazgo 276 (unir a mano: mismo emisor y local, I9).
- **No pasa:** ningún dato cambia al aplicar la migración (las columnas nuevas nacen en null; en prod hay 4 créditos, 0 de
  NC, 20 aplicaciones). No toca `fe_conciliacion`, `_fe_notas`, `apply_supplier_credit`, `create_supplier_credit`,
  `delete_supplier_credit`, `delete_movement_cascade`, `cash_movements`, `fe_pago_grupos`, la Bandeja ni sagrados.
  Ninguna función nueva escribe `cash_movements` (I5; lo prueban el caso 81 y `feSaldos.contrato225.test.ts`).
- **Orden de pase:** la **225 primero**. El cruce «exacta» se renumeró a **226** (#459), va después y **no toca
  `fe_conciliacion`** (constancia del coordinador, ronda 2). La guarda acepta una lista de md5 de `fe_conciliacion` (hoy
  solo el de la 216, `1d361f8a…`).
- **Ronda 2 (verificador independiente, CAMBIOS sobre `67d9a9f1`):** (I7/V2) UNA diferencia de pago por factura: guarda en
  la detección + índice único `supplier_credits_fe_dif_un` + candado por factura · (V3) la fecha del pago es la ÚLTIMA
  entrada vigente a «aprobado» (un cambio estando aprobado no cuenta; si hoy no está aprobado, no hay fecha) · las
  facturas de un pago se cuentan también fuera del cruce (fotos unidas y pagos agrupados): una anterior al corte vuelve el
  pago «compartido» · la vuelta atrás deja todos los créditos de NC con saldo 0 (sin local se aplicarían en cualquiera).

## 2. Huellas
| Qué | Valor |
|---|---|
| `.sql` (md5 del archivo) | `759e57f487a92305f637bcf3ea9b7315` |
| `fe_nota_decidir` antes (212) / después | `14b46630…` / `346080184ab03fafea565af68fd630f5` |
| `fe_saldos_registro` · `_fe_saldos_detectar` · `fe_saldo_abrir` | `36373ce7…` · `505634fc…` · `3b051c3b…` |
| `fe_saldo_cerrar` · `fe_saldo_reabrir` · `_caja_fecha_pago` | `04466e21…` · `1fad90d4…` · `263c3ed1…` |
| `_credito_aplicar_guarda` · `_credito_fe_no_borrar` | `d3da4c92…` · `f1f3f07e…` |
| Guardas (prod, 5-dic, ledger 224) | `fe_conciliacion` `1d361f8a…` · `apply_supplier_credit` `f3117871…` · `fe_nota_decidir` `14b46630…` |

## 3. Lecturas previas en PROD (5-dic ~01:00 CR; ref `yiczgdti…`; solo SELECT, solo conteos)
- Ledger 224 · `supplier_credits` 4 (0 de nota de crédito) · `credit_applications` 20 (0 revertidas) · Caja con 1 local.
- **`approved_at` vacío en TODOS los egresos de mercadería aprobados** (0 de 1 093; desde el corte, 0 de 211): el saldo de
  la 216 (`fe_conciliacion.saldo_a_favor`, `pagada_con_nc_posterior`) compara contra `-infinity` y toda NC sale
  «posterior». La fecha real: primer cambio a «aprobado» en `movement_edits` (137 de 211 desde el corte) o, si nació
  aprobado, su `created_at` (74). Es `_caja_fecha_pago`.
- Coordinador, C0 (4-dic): nov 8 NC (6 con factura, 2 sueltas), 0 ND; 22 NC antes del corte; `_fe_notas` 54 ms.

## 4. Pruebas (local, Postgres 16, base `HASTA=224` + preludios 207/211; ROLLBACK)
- **Batería** `python3 scripts/sql/225_pruebas.py --psql … --local`: **70/70** (ronda 2: + V2, V3, cambio estando
  aprobado, NC por ₡0, NC antes del corte, otro local en la detección, pago con factura anterior al corte, índice único,
  factura sin local al abrir, unir sin cédulas). Detección (posterior, pago de más con
  tope, pagado neto, sin decidir, antes del corte, dos notas, local b, fecha real por `movement_edits`, pago compartido,
  filtro por local, proveedor del pago) · permisos (manager, manager de otro local, cajero y anon no; internas cerradas;
  nadie escribe directo) · pasar a Caja (campos, idempotente, bitácora, revalida en la base, D-B2) · aplicar con la 053
  (tope, D-B4 en los dos sentidos, crédito viejo sin local igual) · cerrar / reabrir / deshacer (con y sin aplicado) ·
  B1 por nota · no se borra · bitácora inmutable · saldo ≥ 0 · cascada de la 053 repone · 276 (otro emisor, otro local,
  mismo) · I5 · guardas (dos veces, md5 de `fe_conciliacion` y de `fe_nota_decidir`), vuelta atrás con y sin exportar,
  reaplicar. **Caja y pagos agrupados sin cambios** al leer y pasar a Caja (huella de toda la tabla).
- **Mutaciones: 39 muerden + 1 informativa** (`--mutar todas`: 40 ✓; `--lista` dice qué casos caen con cada una).
  `ventana_400` NO muerde a propósito: documenta que la ventana desde el corte no cambia el resultado (el cruce ya
  excluye lo anterior al corte).
- **Sin camino real (no se prueban, ronda 2):** `cerrar_sin_local` (solo owner y contador llegan y ven todos los locales;
  un crédito de NC siempre tiene local: restricción) · `trigger_null_pasa` (`cash_movements.location_id` es NOT NULL) ·
  `sin_lock_cerrar` (carrera de dos sesiones; el cierre relee y escribe en una sola sentencia con `for update`; no hay
  prueba de carrera para esto).
- **P2 local** (`--medir --local`: 3 600 FE de 60 emisores con foto y pago, 90 NC ≈ ×3 de las de prod desde jun),
  medianas de 5 (ronda 2): `fe_conciliacion` sola 334 ms · **`fe_saldos_registro` 420 ms (×1,26)** · **`fe_saldo_abrir`
  394 ms (×1,18)** · `fe_saldo_cerrar` 1,0 ms. Metas: registro < 1,5 s y ≤ ×1,5 · abrir < 2 s y ≤ ×1,6 · cerrar < 100 ms.
- **Staging: NO corrido** (lo corre la sesión del dueño: §8).
- **NO PROBADO:** pantallas en un teléfono real por rol; staging.

## 5. Humo antes y después (prod, solo lectura; la MISMA consulta)
```sql
begin read only;
select jsonb_build_object(
  'ledger', (select max(version) from supabase_migrations.schema_migrations),
  'creditos', (select count(*) from public.supplier_credits),
  'creditos_md5', (select md5(string_agg(id || '|' || amount_crc || '|' || supplier_id, ',' order by id)) from public.supplier_credits),
  'aplicaciones', (select count(*) from public.credit_applications),
  'caja_md5', (select md5(string_agg(id || '|' || status || '|' || amount_crc, ',' order by id)) from public.cash_movements),
  'md5_decidir', (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.fe_nota_decidir(uuid,text,uuid,text,text,boolean)'::regprocedure),
  'objetos_225', (select count(*) from pg_proc where proname in ('fe_saldos_registro', 'fe_saldo_abrir', 'fe_saldo_cerrar', 'fe_saldo_reabrir',
                  '_fe_saldos_detectar', '_caja_fecha_pago', '_credito_aplicar_guarda', '_credito_fe_no_borrar', '_fe_saldo_bitacora_inmutable'))
                 + (case when to_regclass('public.fe_saldo_bitacora') is null then 0 else 1 end))::text;
rollback;
```
- **Antes:** `objetos_225` 0, `md5_decidir` `14b46630…`; anotar el resto.
- **Después:** ledger con **una fila 225** `fe_saldos_registro` · `objetos_225` 10 · `md5_decidir` `34608018…` · **todo lo
  demás igual** (si entró un pago entre las dos lecturas, `caja_md5` cambia: repetir el antes al instante). Y:
  `select count(*) from public.supplier_credits where fe_nota_id is not null` → 0 · `fe_saldo_bitacora` 0 filas ·
  `has_function_privilege('anon', 'public.fe_saldos_registro(text)', 'EXECUTE')` → false.
- Check «Supabase Preview» en success. App: Inventario → «🔗 Cruce de compras» carga (owner) y Caja → «Pendientes» igual.

## 6. Criterios de parada
Cualquier diferencia en §5 · Branching falla · la migración aborta por una guarda (no tocó nada: se investiga, no se fuerza;
si es la de `fe_conciliacion`, alguien la cambió: se para) · «Cruce de compras» o «Pendientes» no cargan.

## 7. Vuelta atrás
`scripts/sql/225_rollback.sql` (una transacción) **y en el mismo momento** un PR que saca el `.sql` de `main` (si ya está
en el ledger, el `.sql` se queda: regla 10). Devuelve `fe_nota_decidir` a la 212. **Todos** los créditos de NC electrónica
quedan con **saldo 0** (monto = lo ya aplicado; lo aplicado no cambia): sin la columna de local se podrían aplicar en
cualquier local (D-B4). Lo que quedaba abierto va en la exportación; si hace falta, owner o manager lo cargan a mano. Con datos,
frena hasta exportar (encabezado del rollback) y marcar `set satori.rollback_225_exportado = 'si'`.

## 8. Prompt para la sesión de CC del dueño (staging; conector de Supabase o Management API, ref fijo)
```
TURNO DE STAGING (ref hwiatgicyyqyezqwldia = satori-staging; NO prod). Rama claude/40-saldos-a-favor, código en c1497b06 (la cabeza del PR #457 al firmar).
Objetivo: batería (70 casos) y P2 de la mig 225 en STAGING, sin dejar nada: cada bloque termina en un ERROR a propósito con
el resultado en JSON (nunca llega a commit). De a UNA llamada por vez.
0. Leé el ref en pantalla. Solo lectura:
   select max(version) from supabase_migrations.schema_migrations;   → 216 o más (necesita 212 y 216)
   select md5(regexp_replace(prosrc,'\s','','g')) from pg_proc where oid='public.fe_conciliacion(text,integer)'::regprocedure;  → 1d361f8a…
   select md5(regexp_replace(prosrc,'\s','','g')) from pg_proc where oid='public.apply_supplier_credit(uuid,uuid,numeric,uuid)'::regprocedure;  → f3117871…
   select md5(regexp_replace(prosrc,'\s','','g')) from pg_proc where oid='public.fe_nota_decidir(uuid,text,uuid,text,text,boolean)'::regprocedure;  → 14b46630…
   select count(*) from information_schema.columns where table_name='supplier_credits' and column_name='fe_nota_id';  → 0
   Si un md5 no da, PARÁ y traelo (la guarda frenaría igual; staging no es espejo de prod).
1. En el clon de la rama:  python3 scripts/sql/225_pruebas.py --bloque-staging > /tmp/b225.sql
   Corré /tmp/b225.sql en UNA llamada (execute_sql del conector o la Management API).
   → ERROR «225-RESULTADO {"ok": 70, "total": 70, "fallan": []}»
2. python3 scripts/sql/225_pruebas.py --medir > /tmp/m225.sql   (sin --local) y corrélo en UNA llamada.
   → ERROR con un JSON: traé «semilla» y «mediana_ms». Metas: registro < 1500 ms y ≤ ×1,5 de «conciliacion»;
     abrir < 2000 ms y ≤ ×1,6; cerrar < 100 ms. Staging no tiene el volumen: la medición siembra ×3 dentro de la transacción (R45).
3. Repetí el último SELECT del 0 (→ 0) y: select count(*) from public.suppliers where name like 'Proveedor %225%';  → 0
Guardrails: no apliques la 225 en staging ni toques prod. Si el conector pide confirmar un drop/delete, NO reescribas el SQL
para esquivarlo (regla 14): pará y avisá. Si fallan casos, no reintentes: traé la salida tal cual.
Entrega: las dos salidas, hora CR y SHA.
```

## 9. Decisiones
- Del dueño: D-B1 sí · D-B2 pide confirmación · D-B4 no entre locales · D-B5 no (el manager sigue viendo montos de NC) ·
  D-C1 ratificada · D-40-1 · D-40-2 · D-40-3 (PR-B). Del arquitecto (para la firma): **D-A1** un solo libro de saldos en
  Caja (`supplier_credits`), sin `fe_saldo_movs` · **D-A5** no abrir saldos en USD hasta ver un caso.
- Propias: ver la descripción del PR.

## 10. Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| 2026-12-05 ~01:30 | agente constructor | Mig 225 armada; batería 59/59, 29/29 mutaciones, P2 local. Staging pendiente (§8). Sin firma. |
| 2026-12-05 | agente constructor | Ronda 2 (verificador: CAMBIOS sobre 67d9a9f1): V2/I7, V3, pago con factura anterior al corte, vuelta atrás sin local, 7 mutaciones nuevas. 70/70; 39 + 1 informativa. Sin firma. |
