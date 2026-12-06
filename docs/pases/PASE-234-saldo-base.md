# Pase a PROD de la mig 234 `fe_saldo_base` (saldos a favor v2, PR 1: la base se deriva, solo lectura) — SIN FIRMA

Formato de `PASE-224` / `PASE-230`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron; nada
bajo `supabase/functions/`). Origen: diseño `claude/DISENO-saldos-v2-2026-12-05.md` (documentos del proyecto, no del repo)
§1, §2, §4, §6 y §7 fila «PR 1». Reemplaza a la 225 / PR #457 (cerrado sin mergear). Rama `claude/saldos-v2-pr1`.
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA de cabeza del PR,
Gate verde, batería en staging por la sesión de CC del dueño —regla 14, §8—, verificador independiente —esquema y plata—).

**Decisiones del dueño (5-dic), tal cual las recomienda el diseño:** D-1 (a) el saldo se DERIVA · D-2 (a) el exceso
resta del proveedor y local (PR 2) · D-3 (a) ampliar lo hace una persona (PR 2) · D-4 (a) lo no medible vale 0.

**Numeración:** ledger de prod 228; la 229–233 están reservadas para #461, #465 (la 230), #466, #467 y #468. La 234 entra
**después de la 230** (y de las que estén antes en el ledger): Branching rechaza una versión menor que la última aplicada.

## 1. Qué pasa y qué no

**Pasa:** dos funciones nuevas, las dos `stable` (Postgres no las deja escribir) y `security definer`:
- `_fe_saldo_base(local)` — interna (nadie la ejecuta salvo otras funciones). **La única cuenta.** Por factura del cruce
  (`fe_conciliacion` con la ventana desde el corte; el vínculo factura ↔ pago es el del cruce):
  `base = min(pagado neto, max(0, pagado neto − (factura − NC + ND)))` si es medible; **0** si no, con su motivo:
  `sin_pago` · `pago_no_aprobado` · `excluida` · `reclasificada` · `cruce_sin_confirmar` · `moneda` · `otro_proveedor` ·
  `otro_local` · `pago_compartido` · `pago_con_credito` (D-4) · `nota_por_decidir` · `nota_sin_unir` ·
  `nc_repartida` (una nota que cubre también otra factura —la «anula» repartida cuenta en cada una su total—; ronda 2:
  no se prorratea) ·
  `notas_superan_factura` (factura − NC + ND < 0; ronda 1 del verificador: una «anula» dentro del margen, un margen alto
  del proveedor, un efecto puesto a mano, una NC unida a mano a una factura más chica o varias NC que juntas pasan el total
  dejaban la base por encima de lo pagado) · `credito_caja_previo` (el pago tiene un crédito de Caja nacido de él,
  `source_movement_id`: lo pagado de más ya se convirtió en crédito; en prod hay 4) · `nota_otra_moneda` (una nota unida
  en otra moneda que la factura) · `nd_sin_unir` (una ND del mismo emisor y local que no quedó unida a ninguna factura:
  sin referencia, ilegible, de otro local…; excluidas, rechazadas y unidas a una factura histórica no cuentan). Las
  facturas que toma cada pago se cuentan **desde los hechos** (fotos por clave, elegidas a mano y grupos), sin filtrar
  por local ni por rol (ronda 4). **La base nunca supera el pagado neto.**
  NC = notas de crédito unidas, efecto anula / devolución / ajuste, recibidas desde el corte, no «ya lo descontaron».
  ND = todas las notas de débito unidas. Lo anterior al corte o fuera de la ventana no aparece (= 0).
- `fe_saldos(local)` — owner y contador (el resto 42501): las facturas con base > 0 y las «a tratar a mano» (no medibles
  con el pago por encima de lo esperado), con los números de hoy.

**No pasa:** no toca `supplier_credits`, `credit_applications`, `apply_supplier_credit`, `create_/delete_supplier_credit`,
`delete_movement_cascade`, `cash_movements` (ninguna escritura ni candado), `fe_conciliacion`, `_fe_notas`,
`fe_saldos_a_favor`, `fe_nota_decidir`, `fe_nota_deshacer`, pantallas, Caja ni sagrados. **Nada se puede aplicar
todavía**: el control al aplicar, los créditos por factura y la bitácora son el PR 2.

**Lo que ve el personal:** nada (ninguna pantalla llama a `fe_saldos` hasta el PR 3).

## 2. Huellas (SHA de la rama: la cabeza del PR al firmar)

| Qué | Valor |
|---|---|
| Cabeza del PR | `<SHA del PR>` |
| md5 vivos que exige la guarda (sin espacios) | `fe_conciliacion` `1d361f8a4ca16ba4135749c265276678` (216) · `fe_corte_historico` `bd52bfbba0ab3fdd72dbfe9be337ae98` (209) · `_fe_rol_compras` `88a1994ee678b4e3640426fb3e88260e` (207) · `_fe211_puede_local` `687c670838af5a67b5b77c014c4058fa` (211) |
| md5 de las funciones nuevas (sin espacios) | `_fe_saldo_base` `b286b432efc7809b80d0b541eec55a02` · `fe_saldos` `1f7f64fe221eda7cbb32ae4290dfcbcb` |
| Sagrados | `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44` |

## 3. Lecturas previas en PROD (ref `yiczgdti…`; SOLO SELECT)

Corridas por el **agente constructor** con el conector, 2026-12-05 (tarde, -06:00), solo SELECT. Sin montos ni nombres acá.

```sql
-- 3.1 ledger y que la 234 no exista
select max(version) from supabase_migrations.schema_migrations;                                   -- 228
select count(*) from pg_proc where proname in ('_fe_saldo_base', 'fe_saldos');                     -- 0
-- 3.2 md5 de los cuerpos que lee la 234 (tienen que ser los de la guarda)
select p.oid::regprocedure, md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p join pg_namespace s on s.oid = p.pronamespace
 where s.nspname = 'public' and p.proname in ('fe_conciliacion', 'fe_corte_historico', '_fe_rol_compras', '_fe211_puede_local');
-- 3.3 columnas que lee (cash_movements.currency, credit_applications.reversed, …) y moneda de los pagos desde el corte
select coalesce(currency::text, '(null)'), status, count(*) from public.cash_movements
 where movement_type = 'egreso_mercaderia' and created_at >= public.fe_corte_historico() group by 1, 2;
-- 3.4 facturas desde el corte con alguna nota que las nombra por clave: pago por la foto, estado, crédito (cuenta a mano)
--     (la consulta completa está en la bitácora de la sesión; devuelve solo banderas por factura, sin montos)
```

| Qué | Valor |
|---|---|
| Ledger | **228** ✔ (la 234 entra después de la 229–233 que estén antes) |
| `_fe_saldo_base` / `fe_saldos` | no existen ✔ |
| md5 vivos | los cuatro = la guarda ✔ (también `apply_supplier_credit` `f3117871…`, `_fe_notas` `327633cb…`: no se tocan) |
| Pagos de mercadería desde el corte | todos en `CRC` (aprobados y pendientes); **ninguno en otra moneda ni sin moneda** |
| Facturas con nota (por clave) desde el corte | **8**: 7 sin pago unido por la foto (→ `sin_pago`, base 0) y 1 con pago **pendiente** y un crédito de Caja aplicado (→ `pago_no_aprobado`, base 0, «a mano» porque el pago supera lo esperado) |

**Cuenta a mano (lo que tiene que dar `fe_saldos(null)` el día del merge):** **ninguna factura con base > 0**; a lo sumo
**una** fila «a mano» (la del pago pendiente con crédito). Si el pago se aprobó entre tanto, sigue «a mano» por
`pago_con_credito` (D-4). Límite de la cuenta a mano: mira la foto por `clave_fe`; una foto unida por la regla 2 (sin
clave) no la ve: si `fe_saldos` trae una factura más, se explica con su motivo antes de seguir.

## 4. Pruebas (local, Postgres 16, base con las migraciones de `main` + la 230; ROLLBACK)

`python3 scripts/sql/234_pruebas.py --psql "<base local>" --local` → **73/73**, ~60 s.

- **Casos fijos, uno por fila de la tabla §6 del diseño** (y V01–V04, V07 del verificador de la 225): 01 NC+ND (0) ·
  02 el pago baja (3000 → 0) · 03 neto antes de la NC (0, no se lista) · 04 dif + NC + ND (500) · 05 USD: factura y pago
  que pasa a dólares (0) · 07 la misma NC no cuenta en dos facturas · 08 pago pendiente, rechazado, de otro proveedor,
  borrado · 09 reclasificar (personal, otro local, ND excluida) · 10 otro local y la lectura por local · 11 foto
  desvinculada, cruce descartado, FE «a revisar» con pago · 12 agrupar y foto con dos facturas · 13 notas que llegan o
  cambian · 14 NC descontada, «sin efecto» y antes del corte · 15 anterior al corte · 16 D-4 pago con crédito · 17 NC que
  anula · 18 NC que excede, misma clave en dos fotos, sin proveedor · 19 ND sola.
- **Permisos y forma:** 20 owner y contador leen, manager y cajero 42501 · 21 anon no ejecuta · 22 `_fe_saldo_base`
  interna · 23 `stable` + `security definer` + `search_path` · 24 ningún cuerpo escribe ni toma candados · 25 la lista
  solo trae base > 0 o «a mano» · 26 contador = owner · 27 base ≥ 0 y 0 si no es medible.
- **Verificador independiente, ronda 1 (V01–V16):** la base nunca supera lo pagado (NC «anula» dentro del margen, margen
  del proveedor al 20 %, efecto «devolución» a mano sobre una que excede, NC unida a mano a una factura más chica, dos NC
  que juntas pasan el total), foto + grupo, segunda foto (recibo), ND en USD, NC repartida, pago parcial, invariantes
  base ≤ pagado neto y base por local = sin local (V12, V13), ND descontada, ND de otro local por consecutivo (V15), ND
  unida a mano y excluida (V16) · **28** motivo propio «notas_superan_factura» en V01–V05.
- **Ronda 2 (V17–V18):** NC «anula» repartida 9 950 sobre 4 000 + 6 000 pagadas enteras (antes daba 10 000) · efecto
  «anula» a mano + otra que excede (V18) · **29** las facturas de una NC repartida (V10, V17) quedan «nc_repartida» ·
  **30** una NC con dos referencias unida a mano a una tercera factura: la tercera también «nc_repartida».
- **Ronda 4 (W01–W19, verificador nuevo):** foto tomada por dos facturas y una pasa a otro local (W01, W18) · ND sin
  unir del mismo emisor (W02 ilegible, W03 sin referencia) · sobrepago convertido en crédito de Caja (W04) · ND repartida
  (W05) · ND excluida (W06) · un pago con dos fotos (W07) · grupo de otro local (W08) · NC unida a mano a una más chica
  (W09) · ND en USD unida a mano (W10) · créditos revertidos y vivos (W11) · margen alto (W12) · otro local (W13) ·
  desunir y volver a unir (W14) · la lectura no escribe (W15) · «sustituye» (W17) · sonda W19 · **31** una NC que excede
  no infla `nc` ni `bruto` · **32** motivos propios de H1–H4. Las ND sin unir de los casos se excluyen después de
  probarlas (una ND sin unir deja a mano TODAS las facturas de su emisor y local) · **33** una ND unida a una factura
  histórica no bloquea al emisor.
- **Oráculo (O1):** 12 secuencias × 120 pasos (semilla **234**), 10 080 controles (base > 0 en 789, no medible en 8 566):
  después de CADA paso la base y si es medible de cada factura = la cuenta a mano en Python (sin SQL compartido), y un
  controles globales: **ninguna base supera el pagado neto**, **por nota** lo que suman las bases de las facturas que
  nombra una NC con varias referencias no pasa su monto, y cada 10 pasos **la base leyendo el local a = la base sin
  local**. Eventos: elegir a mano la foto de otra factura, ND sin referencia, ND en USD unida a mano, crédito de Caja
  nacido del pago, NC repartida entre dos facturas (calza o no con la suma), editar, borrar, rechazar y cambiar moneda/local/proveedor
  del pago; NC (grandes, cerca o por encima del total, varias) y ND; descontar, poner el efecto a mano, mover y excluir
  notas; margen del proveedor (1, 5, 10 o 20 %); reclasificar; desvincular la foto; descartar el cruce; agrupar; aplicar
  y revertir créditos de Caja.
- **Guardas y vuelta atrás:** 90 dos veces se para · 91 `fe_conciliacion` con otro cuerpo se para · 92 la vuelta atrás deja
  el catálogo de `public` exacto (firma, md5 y permisos de cada función) · 93 los bloques se deshicieron.

**Mutaciones** (`--mutar todas`): **62/62 como corresponde**: 56 muerden (las de las rondas 0–2, `nc_cuenta_excede` que ahora cae por 31 —W19—, 4 de H1–H4 y `nd_historica_bloquea`, y 13 del verificador de la ronda 4) y 6 son **equivalentes**, a propósito y con su porqué en `234_pruebas.py`: `sin_techo` (red de seguridad), `ploc_null_pasa` y `pmoneda_null_pasa` (`location_id` y `currency` son NOT NULL en prod, leído con SELECT), `repartida_sin_unida_varias`, `nmov_ignora`, `n_fact_mayor_1`. Tabla en el PR. Las de «tope», «tope por proveedor», «llave»,
«FOR SHARE», «calcular antes del candado» y «des-revertir» son del PR 2 (no hay nada que aplicar en el PR 1).

**I5:** `supabase/i5_cash_movements.test.ts` (gate) — ninguna migración ≥ 225 escribe `cash_movements`; la 234 tampoco.

**P2** (×3 de prod: 723 FE desde el corte con foto y pago, 27 notas, + 3 600 históricas de relleno), local ×3:
`_fe_saldo_base` 105 / 111 / 119 ms y `fe_saldos` 105 / 113 / 121 ms contra `fe_conciliacion` sola 86 / 92 / 88 ms (×1,20–1,37).
Meta < 1 s y ≤ ×1,5 de `fe_conciliacion` sola ✔. En staging: §8 (sembrar · medir · limpiar).

## 5. Humo antes y después (prod, solo lectura; la MISMA consulta)

```sql
select (select max(version) from supabase_migrations.schema_migrations) as ledger,
       (select count(*) from pg_proc where proname in ('_fe_saldo_base', 'fe_saldos')) as funciones_234,
       (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.fe_conciliacion(text,integer)'::regprocedure) as md5_conc,
       (select count(*) from public.supplier_credits) as creditos,
       (select count(*) from public.credit_applications) as aplicaciones,
       (select md5(string_agg(c::text, '|' order by c.id)) from public.supplier_credits c) as huella_creditos;
```
Esperado después = antes salvo `ledger` y `funciones_234` (0 → 2). Después, con un owner en la app (o el dueño por SQL
con su JWT, solo lectura): `fe_saldos(null)` = la cuenta a mano de §3.

## 6. Criterios de parada
- Un md5 de §3.2 no coincide: se para (la guarda también lo haría) y se rehace el paquete.
- Branching falla: no se repara a mano; se avisa.
- `fe_saldos(null)` trae una factura con base > 0 que la cuenta a mano no explica: se para antes del PR 2.

## 7. Vuelta atrás
`scripts/sql/234_rollback.sql` (saca las dos funciones; caso 92: el catálogo queda exacto). Se para si otra función
llama a `_fe_saldo_base` (el PR 2): primero su vuelta atrás. Con la 234 en el ledger, el `.sql` **se queda** (regla 10):
la vuelta atrás va como migración nueva con ese contenido. No hay datos que exportar.

## 8. Prompt para la sesión de CC del dueño (staging; conector o Management API, ref fijo)
```
TURNO DE STAGING (ref hwiatgicyyqyezqwldia = satori-staging; NO prod). Rama claude/saldos-v2-pr1, cabeza <SHA del PR>.
Objetivo: batería de la mig 234 en STAGING sin aplicarla: cada bloque la aplica dentro de su transacción y termina en un
ERROR a propósito con el resultado en JSON (nunca llega a commit). De a UNA llamada por vez; cada bloque < 95 KB y < 2 min.
0. Leé el ref en pantalla. Solo lectura:
   select max(version) from supabase_migrations.schema_migrations;                       → anotá (sin la 234)
   select md5(regexp_replace(prosrc,'\s','','g')) from pg_proc where oid='public.fe_conciliacion(text,integer)'::regprocedure;
                                                                                          → 1d361f8a4ca16ba4135749c265276678
1. Casos fijos, del verificador y permisos (1 bloque):  python3 scripts/sql/234_pruebas.py --bloque-staging --parte casos
   → ERROR «234-RESULTADO {"ok": 68, "total": 68, "fallan": []…}»
   Guardas y vuelta atrás (1 bloque):  python3 scripts/sql/234_pruebas.py --bloque-staging --parte guardas
   → ERROR «234-RESULTADO {"ok": 4, "total": 4, "fallan": []…}»
2. Oráculo (3 bloques, 2 secuencias × 120 pasos cada uno):
   python3 scripts/sql/234_pruebas.py --bloque-staging --parte oraculo --semilla 234
   … --semilla 236 · … --semilla 238      → cada uno «"ok": 1, "total": 1», con la cobertura en «oraculo»
3. P2 partida (×3 de prod; la siembra queda entre 3a y 3c, en el local de prueba 'prueba-234m', inactivo):
   3a. python3 scripts/sql/234_pruebas.py --p2-staging sembrar   → sin error (COMMIT: es la única que deja filas)
   3b. python3 scripts/sql/234_pruebas.py --p2-staging medir     → ERROR con mediana_ms {conciliacion, base, saldos} (×3 la
       misma llamada; anotá las tres). Meta: base y saldos < 1000 ms y ≤ ×1,5 de conciliacion.
   3c. python3 scripts/sql/234_pruebas.py --p2-staging limpiar   → NOTICE «siembra limpia»
       (borra el owner ficticio de la siembra: la guarda SEC-01 exige que quede otro owner activo, como en staging)
4. Repetí el 0 y además:
   select count(*) from public.locations where id like 'prueba-234%';                     → 0
   select count(*) from auth.users where id::text like '00000000-0000-4000-8234-%';        → 0
Guardrails: no apliques la 234 en staging ni toques prod. Si algo pide confirmar un drop/delete/truncate, NO reescribas el SQL
para esquivarlo (regla 14): pará y avisá (la limpieza 3c borra solo filas de prueba 'prueba-234m'). Si fallan casos, no
reintentes: traé la salida tal cual.
Entrega: las salidas, hora CR y SHA.
```

## 9. Decisiones abiertas
- Ninguna de firma nueva. A confirmar en el PR 2 (no bloquean el PR 1): **D-234-1** margen al proponer: la base no usa el
  margen del cruce (una diferencia de ₡1 cuenta); la lista trae `margen` para que la pantalla (PR 3) pueda esconder lo
  menor · **D-234-2** «pago hecho en parte con crédito» vale 0 (D-4) aunque el diseño §1 diga «pagado neto = pago −
  créditos»: hoy la resta nunca llega a usarse; queda escrita para cuando se construya el caso (hoy 18 pagos en prod).

## 10. Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| 2026-12-05 | Agente constructor | PR en borrador; §3 en prod (solo SELECT); batería local 31/31 (oráculo 10 080 controles), mutaciones 27/27, P2 local ×3 ✔; §8 (staging) pendiente |
| 2026-12-05 | Agente constructor | Ronda 1 del verificador (bloquea): la base podía superar lo pagado. Regla «notas_superan_factura» (no medible) + techo `least(pagado neto, …)`; oráculo corregido con control global base ≤ pagado neto, NC grandes, efectos a mano y márgenes de proveedor; V01–V16 y 28 en la batería (48/48); mutaciones 41/41; P2 ×3 ✔ |
| 2026-12-05 | Agente constructor | Ronda 2 del verificador (cambios): «nc_repartida» (una nota que cubre más de una factura → a mano, sin prorratear); V17, V18, 29 y 30; oráculo con NC repartidas y control por nota (Σ bases ≤ monto); `sin_decidir_sin_excede` deja de ser equivalente (V18); batería 52/52, mutaciones 43/43, P2 ×3 ✔; staging partido en casos · guardas · oráculo |
| 2026-12-05 | Agente constructor | Ronda 4 (verificador nuevo, cambios): H1 facturas por pago desde los hechos (sin filtro de local; V13 cada 10 pasos en el oráculo) · H2 `nd_sin_unir` · H3 `credito_caja_previo` · H4 `nota_otra_moneda` · H5 `nc_cuenta_excede` ya no es equivalente (31); W01–W19, 31–33; oráculo con fotos compartidas, ND sin unir, créditos previos y monedas mezcladas; batería 73/73, mutaciones 62/62 (56 + 6 equivalentes), P2 ×3 ✔ |
