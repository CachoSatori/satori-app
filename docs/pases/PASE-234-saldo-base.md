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
  `base = min(pagado neto, max(0, pagado neto − (factura − NC + ND)))` **solo si la factura es un caso limpio**
  (LISTA BLANCA, ronda 5, D-4 «ante la duda vale 0»); si falla cualquier condición, **0** con el motivo de la primera:
  1. **Pago:** el cruce le da UN pago (`sin_pago`), aprobado (`pago_no_aprobado`), **egreso de mercadería**
     (`no_es_pago_mercaderia`), en colones y en la moneda de la factura (`moneda`), del proveedor del emisor
     (`otro_proveedor`) y del local de la factura (`otro_local`).
  2. **Factura:** no excluida ni rechazada (`excluida`), no reclasificada (`reclasificada`), cruce **conciliado** —la foto
     calza con lo esperado; «montos distintos» y todo lo demás, a mano— (`cruce_sin_confirmar`); con total en la factura y
     en cada nota (`total_nulo`); con fecha de emisión y de pago, y el pago no en el futuro (`fecha_dudosa`); el pago
     **no es anterior al corte** (`pago_antes_del_corte`, ronda 8: créditos e ingresos se miran desde el corte, así que el
     crédito o el vuelto del día de un pago viejo no se verían).
     ⚠ **Consecuencia (ronda 6):** con el margen por defecto (1 %, mín. ₡100), una NC o ND posterior a la foto deja la
     factura en «montos distintos» → a mano (caso 43). Con «solo conciliada», el saldo que mide sola la base es el pago de
     más sin notas (o con notas dentro del margen del proveedor); las facturas con NC quedan para tratar a mano.
  3. **Foto y pago:** el pago cubre solo esa factura (cruce, fotos con todos sus documentos, elegidas a mano y grupos,
     contadas desde los hechos sin filtrar por local) (`pago_compartido`) y ninguna foto de la factura está unida a otro
     pago (`foto_en_otro_pago`). **Ninguna «hermana» sin pago** (`factura_hermana_sin_pago`, ronda 8): otra factura del
     cruce del mismo emisor y local, emitida a ±7 días, a la que el cruce no le da pago (o cuyo pago ya no existe) —el
     pago pudo cubrir las dos y la foto nombrar solo una—. Cuentan también las excluidas o reclasificadas (lado seguro).
  4. **Caja:** sin crédito aplicado al pago (`pago_con_credito`, D-4); ningún crédito de Caja del proveedor **creado desde
     el corte** —con o sin origen, vivo, aplicado o revertido; no desde el pago: la FE puede emitirse después del pago,
     «cambiar pago» deja un pago nuevo, el reloj del teléfono adelanta— ni nacido de ese pago (`credito_caja_previo`);
     ningún ingreso de Caja con ese proveedor y local desde el corte (`ingreso_proveedor`); y el pago no supera en más
     del 20 % lo esperado de la factura, factura − NC + ND (`pago_desproporcionado`: pago mal tecleado o de otra cosa).
  5. **Notas:** todas en la moneda de la factura (`nota_otra_moneda`), del mismo emisor (`nota_otro_emisor`) y decididas (`nota_por_decidir`); toda nota que
     nombra a la factura está unida a ella (`nota_sin_unir`); ninguna cubre otra factura (`nc_repartida`); ninguna nota
     del emisor y local sin unir en la ventana (`nota_sin_unir_emisor`); no superan la factura (`notas_superan_factura`);
     **ninguna NC la anula** (`nc_anula`: Hacienda anula y re-emite —Y01—. Antes daba base = el pago; era decisión del
     dueño y se resuelve del lado seguro según D-4).
  **La base nunca supera el pagado neto.** Pendiente del PR 2: los créditos que cree el propio flujo de saldos (con
  `fe_factura_id`) no tienen que contar en la condición 4.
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
| md5 de las funciones nuevas (sin espacios) | `_fe_saldo_base` `6103d6fea99c70acd8039dc4fe2c7461` · `fe_saldos` `1f7f64fe221eda7cbb32ae4290dfcbcb` |
| Sagrados | `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44` |

## 3. Lecturas previas en PROD (ref `yiczgdti…`; SOLO SELECT)

Corridas por el **agente constructor** con el conector, **2026-12-06** (madrugada, -06:00), solo SELECT. Sin montos ni
nombres acá. (La primera lectura, del 5-dic con ledger 228, quedó en la bitácora de §10.)

```sql
-- 3.1 ledger, que la 234 no exista, md5 de fe_conciliacion (los otros tres md5 de la guarda: igual que el 5-dic)
select max(version) from supabase_migrations.schema_migrations;                                   -- 233
select count(*) from pg_proc where proname in ('_fe_saldo_base', 'fe_saldos');                     -- 0
select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.fe_conciliacion(text,integer)'::regprocedure;
-- 3.2 lo que mira la condición 4 desde el corte
select count(*) from public.supplier_credits where created_at >= public.fe_corte_historico();
select count(*) from public.cash_movements where movement_type = 'ingreso' and supplier_id is not null and created_at >= public.fe_corte_historico();
-- 3.3 la cuenta entera por motivo: scripts/sql/234_prod_lectura.sql (la misma lógica que _fe_saldo_base, como consulta)
```

| Qué | Valor (6-dic) |
|---|---|
| Ledger | **233** ✔ (la 234 entra después) |
| `_fe_saldo_base` / `fe_saldos` | no existen ✔ |
| md5 `fe_conciliacion` | `1d361f8a…` = la guarda ✔ |
| Créditos de Caja desde el corte / ingresos con proveedor desde el corte | **3** / **0** |
| Facturas del cruce | **260** |

**Conteo por motivo (`234_prod_lectura.sql`, 6-dic, ronda 8; antes = la consulta de la ronda 7 sobre los mismos datos, en
la misma transacción de solo lectura):**

| Motivo | Facturas antes | Base > 0 antes | Facturas después | Base > 0 después | «A mano» después |
|---|---|---|---|---|---|
| `sin_pago` | 182 | 0 | 182 | 0 | 0 |
| medible (sin motivo) | 25 | **5** | 11 | **3** | — |
| `otro_proveedor` | 21 | 0 | 21 | 0 | 9 |
| `pago_no_aprobado` | 20 | 0 | 20 | 0 | 6 |
| `factura_hermana_sin_pago` (nuevo) | — | — | 14 | 0 | 2 |
| `cruce_sin_confirmar` | 7 | 0 | 7 | 0 | 1 |
| `credito_caja_previo` | 4 | 0 | 4 | 0 | 3 |
| `pago_con_credito` | 1 | 0 | 1 | 0 | 0 |
| `pago_antes_del_corte` (nuevo) | — | — | 0 | 0 | 0 |

Las 14 que pasan a `factura_hermana_sin_pago` eran medibles; **2 tenían base > 0 y ahora valen 0** (el hallazgo 1 del
verificador de la ronda 7). Ningún pago del cruce es anterior al corte hoy (el hallazgo 2 es latente).

**Lo que tiene que dar `fe_saldos(null)` el día del merge:** lo mismo que `234_prod_lectura.sql` corrida **ese mismo día**
(los datos cambian: no se compara contra la tabla de arriba). Hoy serían **3** facturas con base > 0 y **21** «a mano».
Que haya base > 0 no es un problema: es lo que la 234 tiene que mostrar.

## 4. Pruebas (local, Postgres 16, base con las migraciones de `main` hasta la 233; ROLLBACK)

`python3 scripts/sql/234_pruebas.py --psql "<base local>" --local` → **155/155**, ~70 s.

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
- **Ronda 5 (lista blanca, Y01–Y13):** NC que anula + re-emisión (Y01) · crédito de Caja sin origen (Y02) · origen en
  NULL tras «cambiar pago» (Y03) · un ingreso tomado como pago (Y04) · pagos parciales (Y05) · foto + grupo (Y06) ·
  reclasificar y deshacer (Y07) · emisor sin proveedor activo (Y08) · NC antes del corte (Y09) · cruce deshecho y rehecho
  (Y10) · crédito «nota_credito» nacido del pago (Y11) · invariante 0 ≤ base ≤ pagado neto (Y12) · factura sin local
  (Y13) · **17** (NC que anula) ahora 0 «nc_anula» · **16** crédito revertido sigue 0, borrado vuelve · **34** NC con
  referencia por número libre · **35** la ventana arranca en el corte (no 30 días) · **36** nota sin unir de otro local
  no bloquea · **37** nota de otro emisor con el mismo consecutivo · **38** motivos de Y01–Y06 · **39** ingreso del
  proveedor (mismo local sí, otro no) · **40** crédito del proveedor anterior al pago no bloquea · **41** NC del emisor
  sin unir bloquea. Los créditos de Caja de los casos se borran después de probarlos (aislamiento).
- **Ronda 6 (Z01–Z21):** «cambiar pago» y reloj adelantado con sobrepago (Z01, Z02, Z15, Z16) · totales nulos (Z03,
  Z04) · pagos no aprobados (Z05) · USD (Z06, Z09) · ingreso y crédito en el límite exacto (Z07, Z08) · crédito viejo
  medible (Z10) · aplicación revertida (Z11) · clave con espacios en una foto de varias (Z12) · NC descontada (Z13) ·
  foto en un pago pendiente (Z14) · montos distintos por regla 2 (Z17) · NC de otro emisor (Z18) · foto elegida en un pago
  y nombrada en otro (Z19, Z20) · efecto «anula» a mano (Z21) · **42** crédito nacido del pago con fecha vieja (lo ve el
  origen) · **43** consecuencia de «solo conciliada» · **44** pago con fecha futura · **45** motivos · **46** crédito entre
  la emisión y el pago nuevo (least) · **47** nota de otro emisor dentro del margen · **48** factura sin total · **49**
  crédito en el mismo instante (>=) · **50** egreso operativo · **51** foto que calza elegida en otro pago. Los
  proveedores s1/s2 de los casos tienen margen 20 % (para probar la cuenta con notas); V18 y W19 usan proveedores con
  el margen por defecto.
- **Ronda 7 (R01–R18):** FE emitida después del pago con sobrepago ya en Caja, con y sin origen, minutos antes, reloj
  adelantado (R01–R04: ahora **cualquier crédito de Caja del proveedor desde el corte** manda a mano; Z10 pasa a 0) ·
  pago mal tecleado (R05) · vueltos como ingreso sin proveedor u otro local (R06, R07, informativos) · pagada dos veces
  (R08) · foto + grupo al mismo pago (R09) · NC dentro y fuera del margen (R10, R12) · foto que no calza (R14) · regla 2
  con FE posterior (R16, control: mide) · ND en otro local (R17) · pago futuro (R18) · **52** crédito exactamente en el
  corte · **53** `pago_desproporcionado` (R05) · **54** el límite del 120 %. Emisores 41–44 del verificador → 21–24 (los
  usa Y).
- **Ronda 8 (excepción a P1 firmada por el dueño el 6-dic):** V01, V02, V03, V06 y V18 del verificador de la ronda 7,
  portados como **V7-01…V7-18** (V03 era el control «1000» y pasa a 0 `pago_antes_del_corte`) · **P01** hermana sin pago a
  7 días (borde) · **P02** a 8 días no cuenta · **P03** sin pago en otro local o de otro emisor no cuenta · **P04** hermana
  con pago propio no cuenta; se borra su pago y cuenta · **P05** pago justo en el corte mide · **P06** 1 s antes, 0 · **P07**
  hermana excluida cuenta. Los ayudantes `b`, `bl`, `bases`, `lista` y el control del oráculo comparan el valor crudo
  (`trim_scale`) en vez de `to_char(…, 'FM99999990.##')`, que redondeaba (0,505 → «1»). Aislamiento: `pg_temp.aislar()`
  corre antes del corte las facturas sin pago de los casos anteriores (una factura sin pago deja a mano a sus hermanas),
  y cada secuencia del oráculo corre las de las anteriores; dos facturas sin pago de los casos 12 y V16 pasan a 9 días
  de su par (si no, eran su hermana).
- **Oráculo (O1):** 12 secuencias × 120 pasos (semilla **234**), 10 080 controles (ronda 8: base > 0 en 237, no medible
  en 9 478; las 7 facturas de cada secuencia se emiten los días 1, 9 y 17 desde el corte para que la regla de la hermana
  no apague casi todo; el oráculo la modela por emisor, local y día):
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

**Mutaciones** (`--mutar todas`): **104/104 como corresponde**: 96 muerden (una por condición de la lista blanca —ronda 8: `r8_sin_hermana` → V7-06, P01, P04, P07, O1 · `r8_hermana_menos_dias` → P01 · `r8_hermana_mas_dias` → P02, O1 · `r8_hermana_sin_local` → P03 · `r8_hermana_sin_emisor` → P03 y otros · `r8_hermana_con_pago` → P04 y otros · `r8_sin_antes_corte` → V7-01, V7-02, V7-03, P06 · `r8_corte_inclusivo` → P05 · `r8_base_redondea` → V7-18; ronda 7: `credito_desde_least` → R01–R04 y Z10, `z_cred_estricto` → 52, `sin_desproporcionado` → 53, 54, O1, `desproporcion_estricta` → 54—, las de los verificadores y las de las rondas anteriores) y 8 son **equivalentes**, a propósito y con su porqué en `234_pruebas.py`: `sin_techo`, `ploc_null_pasa` y `pmoneda_null_pasa` (columnas NOT NULL en prod; y una FE sin local nunca queda «ok»: siempre es «receptor distinto», Y13), `repartida_sin_unida_varias`, `nmov_ignora`, `n_fact_mayor_1`, `z_anula_solo_estado`, `z_hf_sin_grupos`. Tabla en el PR. Las de «tope», «tope por proveedor», «llave»,
«FOR SHARE», «calcular antes del candado» y «des-revertir» son del PR 2 (no hay nada que aplicar en el PR 1).

**I5:** `supabase/i5_cash_movements.test.ts` (gate) — ninguna migración ≥ 225 escribe `cash_movements`; la 234 tampoco.

**P2** (×3 de prod: 723 FE desde el corte con foto y pago, 27 notas, + 3 600 históricas de relleno), local ×3:
`_fe_saldo_base` 122 / 132 / 127 ms y `fe_saldos` 120 / 131 / 132 ms contra `fe_conciliacion` sola 91 / 90 / 89 ms (×1,33–1,48; meta ≤ ×1,5: **cerca del límite**, con ruido de la máquina). (La primera versión de la lista blanca daba ~800 ms: las fotos por factura y los créditos e ingresos por proveedor pasaron a agregados; la fecha de emisión sale del JSON del cruce, sin otro join.)
Ronda 8 (6 corridas intercaladas con la 234 de la ronda 7, misma máquina): `_fe_saldo_base` 98–147 ms y `fe_saldos`
98–167 ms contra `fe_conciliacion` 72–117 ms; mediana **×1,32 / ×1,39** (la de la ronda 7, en las mismas corridas: ×1,35 /
×1,37). La máquina es ruidosa: corridas sueltas pasan ×1,5 con las dos versiones (máx. ×1,56 la nueva, ×1,57 la vieja).
Meta < 1 s y ≤ ×1,5 de `fe_conciliacion` sola ✔ en mediana. En staging: §8 (sembrar · medir · limpiar).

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
con su JWT, solo lectura): `fe_saldos(null)` = `scripts/sql/234_prod_lectura.sql` corrida en el mismo momento.

## 6. Criterios de parada
- Un md5 de §3.2 no coincide: se para (la guarda también lo haría) y se rehace el paquete.
- Branching falla: no se repara a mano; se avisa.
- `fe_saldos(null)` no coincide con `234_prod_lectura.sql` corrida en el mismo momento (mismas facturas con base > 0, misma
  base y mismos «a mano»): se para antes del PR 2 y se busca la diferencia. (Antes decía «se para si hay base > 0»: con 5
  medibles en prod hoy, eso frenaba el pase sin motivo; se corrigió en la ronda 7.)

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
   → ERROR «234-RESULTADO {"ok": 69, "total": 69, "fallan": []…}»
   Ronda 5, lista blanca (1 bloque):  python3 scripts/sql/234_pruebas.py --bloque-staging --parte casos5
   → ERROR «234-RESULTADO {"ok": 81, "total": 81, "fallan": []…}»   (rondas 5–8: Y, Z, R, V7, P y 34–54)
   Guardas (3 bloques):  … --parte guardas → 90 y 93 · … --parte guardas2 → 92 y 93 · … --parte guardas3 → 91 y 93
                         (cada uno «"ok": 2, "total": 2»)
2. Oráculo (3 bloques, 2 secuencias × 100 pasos cada uno):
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
| 2026-12-06 | Agente constructor | Ronda 5: cambio de enfoque a LISTA BLANCA (D-4): base > 0 solo en un caso limpio (pago de mercadería único, foto de una sola factura y en ese pago, sin créditos de Caja del proveedor desde el pago ni ingresos, notas todas unidas, en la moneda, sin anular ni repartir, sin notas sueltas del emisor). Caso 17 pasa a «nc_anula» (decisión del dueño resuelta del lado seguro). Y01–Y13, casos 34–41; oráculo con tipo de pago e ingresos; batería 94/94, mutaciones 75/75 (68 + 7 equivalentes), P2 ×3 ✔ |
| 2026-12-06 | Agente constructor | Ronda 6 (cambios): créditos desde least(pago, emisión), solo «conciliada», `nota_otro_emisor`, `total_nulo`, `fecha_dudosa`; Z01–Z21 y casos 42–51; oráculo con fechas cruzadas, totales nulos y notas de otro emisor; batería 125/125, mutaciones 92/92 (84 + 8 equivalentes), P2 ×3 ✔ (×1,34–1,47) |
| 2026-12-06 | Agente constructor | Ronda 7 (cambios): créditos de Caja del proveedor desde el corte; `pago_desproporcionado` (>20 %); R01–R18 y casos 52–54; §3 con prod del 6-dic (ledger 233; 5 con base > 0, 19 a mano) y `scripts/sql/234_prod_lectura.sql`; criterio de parada corregido (comparar con la lectura del mismo día); main traído con merge; batería 143/143, mutaciones 95/95 (87 + 8), P2 ×3 ✔ |
| 2026-12-06 | Agente constructor | Ronda 8 (FINAL, excepción a P1 firmada por el dueño): `factura_hermana_sin_pago` (otra factura del emisor y local a ±7 días sin pago propio; prod: 14 facturas, 2 con base > 0 pasan a 0) y `pago_antes_del_corte` (prod: 0, latente); ayudantes de la batería con valor crudo (`trim_scale`); V7-01/02/03/06/18 y P01–P07; batería 155/155, mutaciones 104/104 (96 + 8), P2 mediana ×1,32–1,39; prod hoy 3 con base > 0 y 21 a mano. Los hallazgos 3–5 de la ronda 7 van al PR 2 |
