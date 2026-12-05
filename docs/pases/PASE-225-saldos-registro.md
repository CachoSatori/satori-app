# PASE-225 · Registro de saldos a favor de notas de crédito electrónicas (ítem 40, PR-A)

> **Estado: SIN FIRMA.** PR #457 en borrador. Vía: **merge → Branching** (regla 1). Nada se aplica a mano. Staging: lo corre
> la sesión de CC del dueño (§8), una llamada por vez.

## 1. Qué pasa y qué no
- **Pasa (ronda 3: + `fe_notas`, `revisar_en`, `revisar_motivo`; índice único por nota; triggers `_credito_fe_una_por_nota`
  y `trg_caja_pago_fe_revisar`; `fe_saldo_confirmar`; reemplaza también `fe_nota_deshacer`):** `supplier_credits` + 11 columnas (local, nota, factura, origen, pago y fecha real del pago, rol, cierre) con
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
- **Ronda 3 (auditor Grok: NO-GO por 344 y 345; los dos REPRODUCIDOS en PG16 local sobre `9024b2f3`, §4):**
  - **344 (Alta) · una nota, un crédito vivo.** Antes: el índice era por (nota, factura) y la detección solo excluía esa
    pareja; `fe_nota_decidir` no miraba `supplier_credits`. Reproducido: abrir n/f20 → «unir» n a f21 (mismo emisor, pagada)
    → n/f21 aparece «por_abrir» → se abre → **2 créditos vivos de la misma nota (₡1 600 por una NC de ₡800)**; y marcar la
    nota descontada o sin efecto con el crédito vivo pasaba (saldo ₡600 seguía aplicable). Arreglo: columna `fe_notas`
    (TODAS las notas del saldo; en una diferencia de pago, las anteriores al pago) · índice único parcial por `fe_nota_id`
    (vivo = no revertido) · trigger `_credito_fe_una_por_nota` (ninguna nota en dos créditos vivos, aunque esté dentro de
    una diferencia) · la detección excluye por nota (`fe_notas && ids`) · `fe_saldo_abrir` toma el candado de cada nota
    (el mismo de la 212) y frena si la nota ya tiene saldo con otra factura · `fe_nota_decidir` (unir, sin factura,
    efecto, descontado) y **`fe_nota_deshacer` (también se reemplaza, guarda md5 sobre la 212)** frenan con «primero
    deshacelo en «Saldos a favor» (si está cerrado, reabrilo y deshacelo)».
  - **Recomendado, pendiente de confirmación del dueño** (el verificador de la ronda 4 lo validó): «vivo» = **no revertido**, también un crédito CERRADO («ya lo
    descontaron», «devolvió») frena el cambio de la nota. Si cerrar liberara la nota, «Reabrir» resucitaría un crédito
    colgado de una factura que la nota ya no corrige (y la nota sumaría dos veces). Para cambiar la nota: reabrir y
    deshacer (sin nada aplicado). Con algo aplicado, la nota queda fija: es plata ya usada, se revisa a mano.
  - **345 (Media) · el pago enlazado cambia → «a revisar».** Antes: FK `on delete set null` y nada más. Reproducido: pago
    vuelto a pendiente, pago con otro monto y pago borrado (cascada de la 053) → los tres créditos se **aplicaron igual**.
    Arreglo: `revisar_en` / `revisar_motivo` (`pago_borrado` · `pago_cambio`) · trigger `trg_caja_pago_fe_revisar`
    **AFTER UPDATE** en `cash_movements` cuando cambia estado, monto, proveedor, local o moneda: **solo escribe
    `supplier_credits`** (I5) · el borrado se detecta en `supplier_credits` (el SET NULL de la FK es un UPDATE ahí:
    `_credito_fe_una_por_nota` lo marca) · `_credito_aplicar_guarda` rechaza un crédito «a revisar» (sin tocar
    `apply_supplier_credit`) · `fe_saldo_confirmar(credito, texto)` (owner y contador; bitácora «confirmar») · en la
    pantalla: «⚠ A revisar…» + «Sigue valiendo» en «🔗 Cruce de compras»; en Caja vale 0 y dice «a revisar».
  - **Convivencia con `cash_movements_unif` (042) y la 230 (#465):** triggers distintos sobre la misma tabla. La 230 solo
    reemplaza el cuerpo de `unif_on_cash_movement` (sin la rama de inventario) y no toca el trigger; su guarda mira que
    nadie más inserte en `inventory_review_task` (la 225 no). El nuestro no lee ni escribe lo que escribe el otro
    (`accounting_entries` / `inventory_review_task`), así que el orden entre ellos no importa. Tampoco toca
    `cash_movements_audit_edit` (`movement_edits`) ni `trg_cash_movements_updated_at`.
- **Quedan para otro PR (auditor, NO van acá):** 302, 307, 308, 346, 347. Pendientes en la cola del ítem 40.
- **Ronda 4 (verificador independiente: CAMBIOS sobre `9e29eaf`; lo del 344/345 aguantó todos sus intentos):**
  - **H1 (Importante, plata) · el vínculo se cae por fuera de Caja.** Al **aplicar**, `_credito_aplicar_guarda` llama a
    `_fe_saldo_vigente`: vuelve a armar el saldo con el cruce (`_fe_saldos_detectar(local, true)`, sin excluir lo que ya
    está en Caja) y exige la misma factura, el mismo origen, alguna de sus notas, **el mismo pago**, el mismo local y
    estado «por_abrir» (nada excluido, rechazado por Hacienda ni reclasificado). Si no, no se aplica. Como el error deshace
    todo, el «a revisar» lo dejan triggers que SOLO escriben `supplier_credits` (`_fe_saldo_marcar`, motivo
    `vinculo_cambio`) en `fe_clasificaciones` (reclasificar nota o factura), `fe_cruces` (resolver / deshacer el cruce a
    mano), `fe_pago_grupos` (agrupar / deshacer) y `documents` (unir, desunir, clave, estado o lectura de la foto; hasta un
    cajero). «Sigue valiendo» (`fe_saldo_confirmar`) también revalida. Lo que no tiene trigger (p. ej. Hacienda rechaza la
    nota) lo frena igual la revalidación (caso 126). **LÍMITE:** el cruce mira 400 días; una factura más vieja no se
    revalida (igual que la guarda de agrupar de la 207/209).
  - **H2 (Menor) · carrera en «Pasar a Caja».** `fe_saldo_abrir` toma el candado de **todas** las notas unidas a la factura
    (`_fe_notas`) y de `p_nota`, en orden, ANTES de calcular; si la diferencia trae una nota que no estaba, frena.
    Prueba de carrera con dos sesiones: `scripts/sql/225_carrera.py` (abre ₡400; con `--mutar candado_despues` abre
    ₡1 000 → MUERDE).
  - **H3 (Menor)** `approved_at` en el WHEN del trigger de Caja (caso 128). **H4 (Menor)** el aviso distingue: saldo ya
    usado en Caja → «no se puede cambiar. Hablalo con el contador»; cerrado sin usar → «reabrilo y deshacelo»; abierto →
    «deshacelo» (`_fe_nota_bloqueo_texto`, caso 129). **H5 (Menor)** caso 130: `fe_nota_deshacer` de la nota NO principal.
  - **P1 (TRUNCATE, preexistente):** no se toca; lo cubre la 233 (#468).
- **Ronda 5 (acotada por el dueño: V22 Importante, V20 Menor, huecos de prueba, P2 y deuda de 400 días):**
  - **V22/V20 · el saldo nunca supera la diferencia real de HOY.** `_fe_saldo_vigente` toma el monto real de la fila del
    cruce (`d.monto`) y exige que no sea menor que el **monto total del crédito**. Se compara con el total (lo aplicado
    + lo que queda) y no solo con lo que queda: si ya se aplicó una parte y la diferencia real bajó, lo que queda no
    puede llevar el total por encima de lo real (con nada aplicado es lo mismo que el pedido). Si bajó: no se aplica, no
    se confirma, y el aviso trae el monto real («la diferencia real hoy es ₡700, menos que el saldo de ₡1000»). Si subió,
    el crédito no se agranda solo (caso 142). Lo que la achica queda «a revisar» antes de aplicar: el pago que baja ya
    lo marcaba (`pago_cambio`); una nota nueva que apunta a la factura (`fe_referencias`, la ND de V22) o una nota unida
    a mano a ella (`fe_nota_decisiones`) ahora también (`vinculo_cambio`). Casos 140 (ND posterior), 141 (pago que baja
    + el contador NO puede confirmar), 142 (sube).
  - **Huecos de la revalidación (verificador):** 143 estado (el pago a otro local: la fila deja de estar «por_abrir»),
    144 local (nota, factura y pago a otro local), 145 «el pago se borró» va antes que el cruce. Cada uno con su mutación.
  - **No se encontró otra falla de plata** al hacerlo.
- **Deuda conocida (al backlog, ítem 54 de PROMPT-CONTINUACION):** la revalidación usa el cruce, que mira hasta **400
  días**: una factura más vieja no se revalida al aplicar ni al confirmar. El verificador confirmó que no muerde hasta
  **dic-2027** (corte 1-nov-2026). Antes: revalidar sin ventana o cerrar los saldos viejos.

## 2. Huellas
| Qué | Valor |
|---|---|
| `.sql` (md5 del archivo, ronda 5) | `0fd91191b992ff0388fabb74fe3cece3` |
| `fe_nota_decidir` antes (212) / después | `14b46630…` / `c661317d358edabd902f31f8081cd3bf` |
| `fe_nota_deshacer` antes (212) / después | `b94096cd04f9db5faa897214e405f8f8` / `9bcdc2f1151b39f540fdcf3404c313af` |
| `fe_saldos_registro` · `_fe_saldos_detectar` · `fe_saldo_abrir` | `b836dcac…` · `5ea63789…` · `a12fda46…` |
| `fe_saldo_cerrar` · `fe_saldo_reabrir` · `_caja_fecha_pago` | `04466e21…` · `1fad90d4…` · `263c3ed1…` |
| `_credito_aplicar_guarda` · `_credito_fe_no_borrar` | `cb77f76b…` · `f1f3f07e…` |
| `fe_saldo_confirmar` · `_credito_fe_una_por_nota` · `_caja_pago_fe_revisar` | `53dade5e…` · `97e59ca4…` · `75921ed6…` |
| `_fe_saldo_vigente` · `_fe_saldo_marcar` · `_fe_saldo_vinculo_cambio` · `_fe_nota_bloqueo_texto` (ronda 5) | `2e836c9c…` · `908b65d5…` · `aa1ed1a0…` · `3b96d772…` |
| Guardas (prod, 5-dic, ledger 224) | `fe_conciliacion` `1d361f8a…` · `apply_supplier_credit` `f3117871…` · `fe_nota_decidir` `14b46630…` · `fe_nota_deshacer` `b94096cd…` |

## 3. Lecturas previas en PROD (5-dic ~01:00 CR; ref `yiczgdti…`; solo SELECT, solo conteos)
- Ledger 224 · `supplier_credits` 4 (0 de nota de crédito) · `credit_applications` 20 (0 revertidas) · Caja con 1 local.
- **`approved_at` vacío en TODOS los egresos de mercadería aprobados** (0 de 1 093; desde el corte, 0 de 211): el saldo de
  la 216 (`fe_conciliacion.saldo_a_favor`, `pagada_con_nc_posterior`) compara contra `-infinity` y toda NC sale
  «posterior». La fecha real: primer cambio a «aprobado» en `movement_edits` (137 de 211 desde el corte) o, si nació
  aprobado, su `created_at` (74). Es `_caja_fecha_pago`.
- Coordinador, C0 (4-dic): nov 8 NC (6 con factura, 2 sueltas), 0 ND; 22 NC antes del corte; `_fe_notas` 54 ms.
- **Ronda 4 (5-dic ~08:30 CR, solo SELECT):** ledger 224 · triggers en las tablas que mira H1: solo
  `fe_pago_grupos.trg_fe_pago_grupos_candidato` (ninguno en `documents`, `fe_clasificaciones`, `fe_cruces`) ·
  `authenticated` tiene SELECT/UPDATE/DELETE sobre `documents` (un cajero puede desvincular la foto: H1c) · grupos
  vigentes 0 · cruces a mano vigentes 10.
- **Ronda 3 (5-dic ~07:30 CR, solo SELECT):** ledger **224** · md5 en prod = los de la guarda: `fe_conciliacion`
  `1d361f8a…`, `apply_supplier_credit` `f3117871…`, `fe_nota_decidir` `14b46630…`, **`fe_nota_deshacer` `b94096cd…`**
  (= local de la 212) · `supplier_credits` 4 filas, **sin triggers** · `fe_nota_decisiones` vigentes 1 · triggers de
  `cash_movements`: `cash_movements_audit_edit` (AFTER UPDATE, `log_movement_edit`), `cash_movements_unif` (AFTER
  INSERT/UPDATE, `unif_on_cash_movement`), `trg_cash_movements_updated_at` (BEFORE UPDATE) · columnas que mira el
  trigger nuevo existen: `status` (text en prod), `amount_crc`, `supplier_id`, `location_id`, `currency`.

## 4. Pruebas (local, Postgres 16, base `HASTA=224` + preludios 207/211; ROLLBACK)
- **Ronda 5:** **106/106** (+ 140–145; 114 mira otro saldo: el de n1 ahora queda «a revisar» porque el caso 80c une OTRA
  nota a su factura) · **69 mutaciones muerden + 1 informativa** (+ 5: `vigente_sin_monto`, `sin_marcar_referencia`,
  `vigente_sin_estado`, `vigente_sin_local`, `vigente_borrado_sin_prioridad`) · verificador: sus casos (130) verdes salvo
  el 92 (cuenta créditos; sus casos suman) y **v1–v13 muerden** · carrera 400 / 1 000 con la mutación · **212 + 216 + 225:
  102/102** · **P2 (C25)**, ×3 (3 600 FE, 90 NC), 3 corridas de 5 rondas, la 1.ª con Postgres reiniciado y la caché del SO
  vaciada (la siembra va en la misma transacción, así que los datos ya están en memoria): medianas **aplicar 403 / 425 /
  443 ms**, **«Sigue valiendo» 425 / 426 / 432 ms** (1.ª ronda en frío: 467 y 452 ms), registro 428–463 ms, abrir 437–467
  ms (×1,23–1,30), conciliación sola 339–358 ms. **Todo por debajo de 1 s.** Aplicar y confirmar cuestan UNA conciliación
  del local (la revalidación); en Caja con «Aplicar el máximo» son ~0,4 s por cada factura a la que se aplica.
- **Ronda 4:** **100/100** (+ 13: 117, 120–131) · **64 mutaciones muerden + 1 informativa** (`--mutar todas`: 65 ✓; + 11
  nuevas: `sin_revalidar`, `vigente_sin_pago`, `confirmar_sin_revalidar`, `sin_marcar_clasif`, `sin_marcar_cruce`,
  `sin_marcar_grupo`, `sin_marcar_foto`, `revisar_sin_approved`, `texto_sin_usado`, `deshacer_solo_principal`,
  `detectar_solo_principal`; `aplicar_sin_revisar` ahora espera solo el 112: el 111 y el 113 los frena también la
  revalidación) · **casos y mutaciones del verificador** (`mis_casos.sql` + `mutar.py`, corridos contra esta rama):
  V01–V14 verdes (V05/V06/V07/V08, los «huecos», ahora pasan) y **v1–v13 muerden las 13** (el 92 cae en su corrida solo
  porque sus casos suman créditos y cambian el conteo) · **carrera** `225_carrera.py`: 400 (bien) / 1 000 con la mutación
  · **batería 212 con 216 + 225 encima** (base HASTA=211): **102/102** (sola: 102/102) · P2 local: conciliación 359 ms ·
  registro 469 ms (×1,31) · abrir 496 ms (×1,38; suma `_fe_notas` para los candados) · cerrar 1,1 ms: dentro de las metas.
  Ajuste: 115 confirma el saldo cuyo pago solo cambió de monto (sigue armándose); 117 nuevo: con el pago en pendiente o
  borrado «Sigue valiendo» NO confirma.
- **Ronda 3:** **87/87** (+ 17: 19f, 19g, 97, 100–106 del 344, 110–116 del 345) y **53 mutaciones muerden + 1 informativa** (`--mutar todas`: 54 ✓; + 14 nuevas:
  `detectar_por_par`, `decidir_sin_guarda`, `deshacer_sin_guarda`, `abrir_sin_guarda_nota`, `fe_notas_solo_una`,
  `sin_una_por_nota`, `indice_por_par`, `aplicar_sin_revisar`, `sin_trigger_caja`, `revisar_sin_monto`, `revisar_todo`,
  `borrado_sin_revisar`, `confirmar_sin_rol`, `sin_guarda_deshacer`; `ventana_400` sigue informativa). Ajustes:
  19a carga la decisión «descontada» directo (por `fe_nota_decidir` ya no se puede: 19f), 19d usa otra nota para morder
  el índice por factura, 39b usa una nota sin crédito, `dif_dos_por_factura` apaga también la guarda por nota. **P2 local
  ronda 3:** conciliación 365 ms · registro 471 ms (×1,29) · abrir 433 ms (×1,19) · cerrar 1,1 ms: dentro de las metas.
  **Reproducción** (la 225 de `9024b2f3` con los datos nuevos): `abrir n20/f20` → abierto · `unir n20→f21` → ok ·
  n20/f21 «nc_posterior/por_abrir/800» · abierto → **2 créditos vivos, ₡1 600** · n21 descontada → ok y sin efecto → ok con
  ₡600 vivo · pagos a pendiente / otro monto / borrado → `apply_supplier_credit` **aplica los tres**.
- **Batería ronda 2** `python3 scripts/sql/225_pruebas.py --psql … --local`: **70/70** (ronda 2: + V2, V3, cambio estando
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
  'md5_deshacer', (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.fe_nota_deshacer(uuid,text)'::regprocedure),
  'objetos_225', (select count(*) from pg_proc where proname in ('fe_saldos_registro', 'fe_saldo_abrir', 'fe_saldo_cerrar', 'fe_saldo_reabrir',
                  '_fe_saldos_detectar', '_caja_fecha_pago', '_credito_aplicar_guarda', '_credito_fe_no_borrar', '_fe_saldo_bitacora_inmutable',
                  'fe_saldo_confirmar', '_credito_fe_una_por_nota', '_caja_pago_fe_revisar',
                  '_fe_saldo_vigente', '_fe_saldo_marcar', '_fe_saldo_vinculo_cambio', '_fe_nota_bloqueo_texto'))
                 + (case when to_regclass('public.fe_saldo_bitacora') is null then 0 else 1 end))::text;
rollback;
```
- **Antes:** `objetos_225` 0, `md5_decidir` `14b46630…`, `md5_deshacer` `b94096cd…`; anotar el resto.
- **Después:** ledger con **una fila 225** `fe_saldos_registro` · `objetos_225` 17 · `md5_decidir` `c661317d…` ·
  `md5_deshacer` `9bcdc2f1…` · trigger `trg_caja_pago_fe_revisar` en `cash_movements` (y los tres de antes igual) ·
  triggers `trg_fe_saldo_vinculo_*` en `fe_clasificaciones`, `fe_cruces`, `fe_pago_grupos`, `documents` (2), `fe_referencias` y `fe_nota_decisiones` (ronda 5) · **todo lo
  demás igual** (si entró un pago entre las dos lecturas, `caja_md5` cambia: repetir el antes al instante). Y:
  `select count(*) from public.supplier_credits where fe_nota_id is not null` → 0 · `fe_saldo_bitacora` 0 filas ·
  `has_function_privilege('anon', 'public.fe_saldos_registro(text)', 'EXECUTE')` → false.
- Check «Supabase Preview» en success. App: Inventario → «🔗 Cruce de compras» carga (owner) y Caja → «Pendientes» igual.

## 6. Criterios de parada
Cualquier diferencia en §5 · Branching falla · la migración aborta por una guarda (no tocó nada: se investiga, no se fuerza;
si es la de `fe_conciliacion`, alguien la cambió: se para) · «Cruce de compras» o «Pendientes» no cargan.

## 7. Vuelta atrás
`scripts/sql/225_rollback.sql` (una transacción) **y en el mismo momento** un PR que saca el `.sql` de `main` (si ya está
en el ledger, el `.sql` se queda: regla 10). Devuelve `fe_nota_decidir` y `fe_nota_deshacer` a la 212 y saca los
triggers de las rondas 3 y 4 (también el de `cash_movements` y los de `documents`, `fe_clasificaciones`, `fe_cruces` y
`fe_pago_grupos`). **Todos** los créditos de NC electrónica
quedan con **saldo 0** (monto = lo ya aplicado; lo aplicado no cambia): sin la columna de local se podrían aplicar en
cualquier local (D-B4). Lo que quedaba abierto va en la exportación; si hace falta, owner o manager lo cargan a mano. Con datos,
frena hasta exportar (encabezado del rollback) y marcar `set satori.rollback_225_exportado = 'si'`.

## 8. Prompt para la sesión de CC del dueño (staging; conector de Supabase o Management API, ref fijo)
```
TURNO DE STAGING (ref hwiatgicyyqyezqwldia = satori-staging; NO prod). Rama claude/40-saldos-a-favor, código en c196682 (ronda 5; la cabeza del PR #457 al firmar).
Objetivo: batería (106 casos) y P2 de la mig 225 en STAGING, sin dejar nada: cada bloque termina en un ERROR a propósito con
el resultado en JSON (nunca llega a commit). De a UNA llamada por vez.
0. Leé el ref en pantalla. Solo lectura:
   select max(version) from supabase_migrations.schema_migrations;   → 216 o más (necesita 212 y 216)
   select md5(regexp_replace(prosrc,'\s','','g')) from pg_proc where oid='public.fe_conciliacion(text,integer)'::regprocedure;  → 1d361f8a…
   select md5(regexp_replace(prosrc,'\s','','g')) from pg_proc where oid='public.apply_supplier_credit(uuid,uuid,numeric,uuid)'::regprocedure;  → f3117871…
   select md5(regexp_replace(prosrc,'\s','','g')) from pg_proc where oid='public.fe_nota_decidir(uuid,text,uuid,text,text,boolean)'::regprocedure;  → 14b46630…
   select md5(regexp_replace(prosrc,'\s','','g')) from pg_proc where oid='public.fe_nota_deshacer(uuid,text)'::regprocedure;  → b94096cd…
   select count(*) from information_schema.columns where table_name='supplier_credits' and column_name='fe_nota_id';  → 0
   Si un md5 no da, PARÁ y traelo (la guarda frenaría igual; staging no es espejo de prod).
1. En el clon de la rama:  python3 scripts/sql/225_pruebas.py --bloque-staging > /tmp/b225.sql
   Corré /tmp/b225.sql en UNA llamada (execute_sql del conector o la Management API).
   → ERROR «225-RESULTADO {"ok": 106, "total": 106, "fallan": []}»
2. python3 scripts/sql/225_pruebas.py --medir > /tmp/m225.sql   (sin --local) y corrélo en UNA llamada.
   → ERROR con un JSON: traé «semilla» y «mediana_ms». Metas: registro < 1500 ms y ≤ ×1,5 de «conciliacion»;
     abrir < 2000 ms y ≤ ×1,6; cerrar < 100 ms; confirmar y aplicar < 1000 ms (ronda 5). Staging no tiene el volumen: la medición siembra ×3 dentro de la transacción (R45).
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
| 2026-12-05 ~07:45 | agente constructor | Ronda 3 (auditor Grok NO-GO: 344 Alta, 345 Media). Los dos reproducidos en PG16 sobre 9024b2f3 y arreglados: una nota = un crédito vivo (`fe_notas`, índice por nota, trigger, guardas en decidir/deshacer/abrir) y «a revisar» al borrar o cambiar el pago (trigger que solo escribe `supplier_credits`, `fe_saldo_confirmar`). 87/87; 53 mutaciones muerden + 1 informativa. main (c83c143) traído por merge. Pendientes del auditor fuera de este PR: 302, 307, 308, 346, 347. Sin firma. |
| 2026-12-05 ~08:40 | agente constructor | Ronda 4 (verificador independiente: CAMBIOS; H1 bloqueaba por plata). H1 revalidación al aplicar + «a revisar» por vínculo (triggers que solo escriben `supplier_credits`); H2 candados antes de calcular (prueba de carrera); H3 `approved_at`; H4 aviso de saldo ya usado; H5 caso. 100/100; 64 + 1 informativa; casos y mutaciones del verificador verdes/muerden; 212 con la 225 encima 102/102. «Crédito cerrado bloquea la nota»: recomendado, pendiente de confirmación del dueño. Sin firma. |
| 2026-12-05 ~09:30 | agente constructor | Ronda 5 (acotada por el dueño): V22/V20 (el saldo nunca supera la diferencia real de hoy; ND posterior y pago que baja quedan «a revisar» y no se aplican), huecos de la revalidación (estado, local, pago borrado), P2 de aplicar y «Sigue valiendo» (< 0,5 s), deuda de 400 días al backlog (ítem 54). 106/106; 69 + 1 informativa. Sin firma. |
