# Pase a PROD de la mig 288 (Facturas sueltas, fase 2: deshacer desde el Cruce) — CON FIRMA

⛔ No se mergea ni se aplica sin la firma del dueño por chat sobre el SHA de cabeza del PR (Gate verde de ESE SHA) y, como
el personal ve el aviso nuevo del Cruce y el nombre del grupo, sin su validación física.
Esquema: 2 disparadores, 1 función interna, 1 RPC de lectura nueva y el reemplazo de UNA función de la 274
(`fe_suelta_deshacer`, misma salida, otro orden). No escribe `cash_movements` (I5), montos ni pagos. Sin tablas ni columnas.

Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron, sin pg_net; nada bajo
`supabase/functions/`). Rama `claude/fe-sueltas-fase2` sobre `main` `4e81b95d`. Prod en ledger **286**, staging en **288**
(287 = PR #588, 288 = esta; leídos el 19-dic, prod solo lectura). Si la 287 entra antes, esta no cambia (288 > 287); si la
288 queda ≤ al ledger de prod, se renumera (R16). Ejecución = sesión coordinadora del día · control = el dueño (firma +
validación física, §6). Verificador independiente: pendiente (esquema y permisos: lo pide el coordinador).

## 1. Qué pasa y qué no

**Problema (fase 1):** una factura descartada desde «Facturas sueltas» y deshecha después en otra pantalla (Cruce →
«Deshacer», o «Emisores sin proveedor» → quitar la marca) volvía a la lista calculada, pero su decisión en
`fe_aviso_suelta` quedaba **vigente** apuntando a un descarte que ya no existe: sin baja, sin quién ni cuándo, sin bitácora.
Además el número del Inicio podía quedar hasta 5 minutos viejo y el Cruce no decía que la factura volvía a la lista.

**Pasa:**
- `_fe_aviso_suelta_cerrar_por_fuera()` + `trg_fe_cruces_cierra_suelta` (AFTER UPDATE OF vigente en `fe_cruces`, descarte
  vigente → no) y `trg_fe_emisor_destino_cierra_suelta` (marca vigente → no). Da de baja («deshecha») SOLO la decisión que
  apunta a esa fila (`ref_cruce` / `ref_destino`), con quién (`auth.uid()` o quien dio de baja la fila) y cuándo, y un
  renglón «deshacer» en la bitácora con la nota del lugar. Sin decisión que apunte, no hace nada. Sin candados consultivos.
- `fe_suelta_deshacer` (274) con guarda md5: da de baja su decisión **antes** de llamar a `fe_cruce_deshacer` /
  `fe_emisor_destino_quitar` (así el disparador no la encuentra: una baja, un renglón). Misma salida y permisos.
- `fe_suelta_estado(fe)`: ¿está suelta hoy? `{suelta, caso, pospuesta_hasta}`. Owner, contador y manager de su local
  (estricto); SECURITY DEFINER, `search_path` fijo, sin anon. La usa el Cruce después de «Deshacer».
- App: aviso del Cruce («… Volvió a «🧾 Facturas sueltas» (Sin foto, 3 días o más).»), cualquier decisión del Cruce o de
  Emisores olvida el número guardado del Inicio, y el grupo «Sin foto hace 3 días» pasa a **«Sin foto, 3 días o más»**.

**No pasa:** `fe_conciliacion`, `fe_cruce_resolver`, `fe_cruce_deshacer`, `fe_emisor_destino_quitar`, `_fe_sueltas_calc`
(guarda md5), la regla de los 3 días (sigue «3 o más»), sagrados, `cash_movements`, pg_net. Fase 3 («Es proveedor», «Unir
con una foto», «Generar pendiente») no está.

**Decisiones del dueño (19-dic):** (1) el título del grupo es «Sin foto, 3 días o más»: la regla queda **≥ 3 días** (no
cambia `_fe_sueltas_calc`). (2) Los botones «Es proveedor» y «Unir con una foto», que la spec ponía en la fase 2, **van en
la fase 3** junto con «Generar pendiente».

## 2. Huellas

- Guarda (md5 sin espacios de `prosrc`, leídos en PROD y en staging el 19-dic, iguales):
  `fe_suelta_deshacer` `f723245a95944ae193a474370ba31c5a` · `_fe_sueltas_calc` `0a1045dc498a8ecf323a0b8df7ea8931` ·
  `fe_conciliacion` `7d8d2d4acc86b578799a6570f55d6263` · `fe_cruce_resolver` `5ba72865c1aeffac1b851f3e2b763d0a` ·
  `fe_cruce_deshacer` `92a2b955bc0a34dddc879b728983a39d` · `fe_emisor_destino_quitar` `a4724be6f1d04418367499c184523f5a`.
- Después: `fe_suelta_deshacer` `182aa2fe389851a134d81adc5114c56b` (guarda del rollback; leído en staging tras aplicar).

## 3. Medición (solo lectura)

PROD (19-dic, ledger 286): `fe_aviso_suelta` **0 filas** (nadie usó todavía «Más tarde» ni «Descartar»): no hay decisiones
viejas colgadas que arreglar; el disparador actúa de acá en adelante. `fe_ajustes.sueltas_desde` = 2026-12-03.

P2 en staging (con la 288 aplicada, transacción descartada, 300 FE sueltas más en un local de prueba):
`fe_suelta_estado` **131 ms** (lee `fe_conciliacion` del local una vez, como `fe_sueltas`), `fe_sueltas` 300 abiertas en
95 ms. Se llama solo después de un «Deshacer» en el Cruce.

## 4. Prueba en staging

`hwiatgic…`. `scripts/sql/288_pruebas.py` (UNA transacción abortada; sin pg_net), con la 274 aplicada y antes de la 288:
casos T01–T09 + Q01 **10 de 10**, mutaciones **6/6 muerden** (el Cruce no da de baja, Emisores no da de baja, sin la nota
del lugar, sin quién, orden viejo en `fe_suelta_deshacer`, estado ignora «Más tarde»). El permiso de local de
`fe_suelta_estado` no tiene mutación propia: `_fe_sueltas_calc` lo vuelve a exigir (T09 prueba los dos juntos).
**Ronda 2 (19-dic):** el chequeo de **rol** sí tiene mutación: T09 ahora exige que el cajero (que tiene local) choque con
«Lo ven el dueño…» y que con una factura que no existe dé 42501 (sin el chequeo de rol sería 22023); **m7** (quita el
chequeo de rol) **muerde**. Corrido en staging sobre la 288 ya aplicada (fixtures + T09 + m7, transacción abortada).
Después, **la 288 se aplicó en staging** (archivo tal cual + fila de ledger `288 fe_sueltas_fase2`, 19-dic); con ella:
T10 (permisos y anon) ✓, Q02 (md5 de las tres funciones que no se tocan) ✓, P2 ✓, rollback (guarda, baja de todo,
`fe_suelta_deshacer` = md5 de la 274) ✓ y deshacer de la 274 andando después del rollback ✓, `cash_movements` igual ✓
(transacción descartada: staging quedó con la 288).

## 5. Humo

**Antes (solo lectura, prod):** `select max(version)` ≥ 286 y sin 288 · md5 de las seis funciones = §2 · no existen
`fe_suelta_estado`, `_fe_aviso_suelta_cerrar_por_fuera` ni los dos disparadores.
**Después:** ledger con UNA fila `288` (`fe_sueltas_fase2`) · md5 `fe_suelta_deshacer` = `182aa2fe…` · `fe_cruce_deshacer`
y `fe_conciliacion` iguales · `pg_trigger` con los dos disparadores · como owner (`begin read only`):
`fe_suelta_estado(<una factura suelta de fe_sueltas('santa-teresa')>)` → `suelta: true` · check «Supabase Preview» en success.

## 6. Validación física del dueño (después del merge, con el aviso de versión nueva resuelto)

1. `/facturas-sueltas`: el grupo se llama «Sin foto, 3 días o más».
2. En una «sin foto»: «No es de Satori / descartar» → «Repetida». Ir a Inventario → «🔗 Cruce de compras», buscar esa factura
   («Descartada») y tocar «Deshacer» → el aviso dice «… Volvió a «🧾 Facturas sueltas» (Sin foto, 3 días o más).».
3. Volver al Inicio: el número de «🧾 Facturas sueltas» ya la cuenta; en la lista está de nuevo arriba y NO figura en «Resueltas».

## 7. Criterios de parada

Guarda que no pasa (md5 distinto) → se para; el PR se rehace sobre lo vivo. Un «Deshacer» del Cruce que falla con
«solo se da de baja, una vez» → vuelta atrás. Cualquier escritura en `cash_movements` → vuelta atrás (no puede pasar: Q01).

## 8. Vuelta atrás

`scripts/sql/288_rollback.sql` (guarda: `fe_suelta_deshacer` = la de la 288): saca disparadores, `fe_suelta_estado` y la
función interna, y vuelve `fe_suelta_deshacer` al cuerpo exacto de la 274. Las decisiones ya dadas de baja por el
disparador quedan así (fueron descartes de verdad deshechos). Con la 288 en el ledger de prod, va como migración nueva
más un PR que saca el aviso del Cruce (regla 10). App sola: revert del merge del front (`fe_suelta_estado` sin uso).

## 9. Firma y bitácora

| Qué | Quién | Cuándo (-06:00) | SHA |
|---|---|---|---|
| Firma | dueño | — | — |
| Merge | coordinador | — | — |
| Humo después | coordinador | — | — |
| Validación física | dueño | — | — |
