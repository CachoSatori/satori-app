# Pase a PROD de la mig 212 `fe_nc_referencia` (nota de crédito / débito por referencia) — EN PROD (2-dic, #423)

Formato de `PASE-211`. Vía: **merge → Branching** (nada a mano en prod; sin secretos ni cron). **Ojo, Edge:** el PR cambia
`src/shared/fe/parseFe.ts`, que la Edge `fe-ingesta` importa (`supabase/functions/fe-ingesta/index.ts` → `ingestaFe.ts` →
`parseFe.ts`): **el merge redespliega `fe-ingesta` en prod** (regla 2). No hay archivos bajo `supabase/functions/`.
Spec: [SPEC-212-nc-por-referencia](../specs/SPEC-212-nc-por-referencia.md) (rama `claude/spec-212-nc-referencia`, cabeza
`cf60c74a`). Firma de diseño del dueño: 1-dic ~15:50 (-06:00), D1–D11 como las recomienda la §11; **D3 y D7 (costos) y la
aplicación en prod llevan su propia firma sobre el SHA**. Numeración: 212 (esta) · 213 (PR 2 de la 211).
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA de cabeza del PR, Gate
verde, batería y P2 en staging por la sesión de CC del dueño —regla 14—, verificador independiente —plata y esquema— y
validación física: el personal ve el cambio). Rama: `claude/mig212-nc-referencia`.

## 1. Qué pasa y qué no

**Pasa (una migración + parser + pantallas + guía, D11):**
- Tabla `fe_referencias` (una fila por `InformacionReferencia`, hasta 10; `clave_ref` / `consecutivo_ref` generadas; RLS de
  lectura con el local efectivo del comprobante; sin escritura por la API) + **backfill** de la primera desde `ref_*`.
- Tabla `fe_nota_decisiones` (owner y contador deciden: unir, «No tenemos esa factura», «¿Qué corrige?», «Ya lo
  descontaron»; registro, una vigente por nota).
- `fe_ref_efecto(version, codigo)` (tabla oficial, gemela TS `refEfecto` con el mismo JSON de casos) · `_fe_notas` (interna:
  vínculo y efecto en una pasada) · `fe_nota_decidir` / `fe_nota_deshacer` (owner y contador; 42501 al resto) ·
  `fe_saldos_a_favor` (lectura; **solo owner y contador**, ronda 2) · `fe_factura_notas_aviso` (aviso de la Bandeja, cualquier rol con el local).
- Reemplaza, con guarda md5 sobre el cuerpo vivo: `fe_conciliacion`, `inv_cola`, `inv_compras_sincronizar`,
  `fe_gastos_por_cuenta` (211) y `fe_ingestar` (201).
- Reglas (§4): une por clave, por consecutivo con UNA factura del mismo emisor y local (D2) o a mano; **siempre mismo
  emisor, moneda y local**; espera 15 días (D5); el **monto manda** (Σ NC ≈ total → anula; Σ > total → «excede», a revisar) y
  el código afina (06 y 01/13 parcial → devolución por líneas que calzan, D4; 02/14/09/12 → ajuste de precio, sin stock;
  05/07/15/16 → «¿Reemplaza a…?», nada automático, D9; 08/11/17 y el 02 de la v4.3 → informativa: **no suman** para anula ni
  «excede» y **no bajan** el esperado —cruce, aviso de la Bandeja, foto ↔ FE histórica—, igual que «sustituye», ronda 2; y son
  «sin efecto» **antes** de mirar anula/excede: no heredan el efecto de las otras notas de la factura, ronda 3). **Factura anulada del todo → sus compras salen del costo**
  («reemplazado», `anulada_nc:<nota>`) y vuelven solas (D3), con todas las notas cargadas (D7). Devolución: `nc` solo por la
  línea que calza, con tope en lo comprado. ND: sube el esperado, nunca stock (208). Gastos: la línea de NC sin cuenta propia
  hereda las cuentas de su factura, en proporción (D6).
- Parser (`parseFe.ts`): manda `referencias` (hasta 10; la 11.ª no entra y queda el motivo). `fe_ingestar` las guarda; si la
  Edge vieja no las manda, guarda la primera desde `ref_*` (los dos órdenes de despliegue funcionan).
- `supabase/migraciones-reservadas.json`: 212 registrada, 213 reservada, `ultimo_ledger_prod` 210 → **211**.

**No pasa:** la relectura de los XML (referencias 2–10 y `fecha_ref` de lo ya cargado: va con la 213 —simulada primero—). No
crea, edita ni borra nada en `cash_movements`, `fe_pago_grupos` ni `documents` (batería N17d: huella de las dos tablas igual).
No toca sagrados, Caja, cobro ni pagos. El saldo a favor es una lista: si el proveedor devuelve plata, el cajero registra el
ingreso como siempre (regla 11).

**Decisiones del dueño (1-dic, ronda 2):**
1. **Regla del «saldo a favor», aceptada tal como está:** saldo = Σ de las notas de crédito (anula, devolución, ajuste de
   precio o por decidir; no «sustituye», «excede» ni informativas) **recibidas después de aprobar el pago** de la factura y
   **no marcadas «Ya lo descontaron»**. Es una lista: no crea ni cambia nada de Caja.
2. **El manager NO ve «Saldos a favor»:** solo owner y contador. En la pantalla (la tarjeta no se dibuja y el manager no la
   pide) **y** en la base: `fe_saldos_a_favor` da 42501 a todo rol que no sea owner o contador, y `fe_conciliacion` le da
   `saldo_a_favor` = 0 al manager (batería N18e y N18f).

**Lo que va a ver el encargado (manager):** en «🔗 Cruce de compras», debajo de cada factura con notas «Tiene 1 nota de
crédito: devolución · ₡… · Total a pagar ₡…»; en cada nota «Corrige la factura …0001 de …»; estados nuevos «Nota:
esperando su factura» y «⚠ Nota sin su factura»; la tarjeta «Notas por resolver» **sin botones** («Lo resuelve el dueño o
el contador.»); **no ve «Saldos a favor»** (decisión del dueño, ronda 2). En «Líneas y costos → Productos → Últimas compras», «Devolución
(NC)» y las compras de una factura anulada tachadas («No cuenta: la factura se anuló con la nota …0002»). **El cajero**, en
la Bandeja, al confirmar una factura con su clave que ya tiene NC: «ⓘ Esta factura tiene una nota de crédito. Total a pagar:
₡…» (no bloquea ni cambia el monto). Nadie tiene que hacer nada nuevo.

## 2. Huellas (SHA de la rama: ver la cabeza del PR al firmar)

| Qué | Valor |
|---|---|
| Guarda R13 — cuerpo vivo esperado | `fe_conciliacion e86fb1f8` · `inv_cola 07b57c79` · `inv_compras_sincronizar 0c904430` · `fe_gastos_por_cuenta d74f9d8e` · `fe_ingestar 927be5f6` |
| Guarda releída en PROD (1-dic ~16:40 -06:00, solo lectura) | ledger **211** · los cinco md5 de arriba **iguales** · sin `fe_referencias` ni `fe_nota_decisiones` |
| Cuerpos DESPUÉS (md5 sin espacios) | `fe_conciliacion 39d116d5` · `inv_cola 7500926e` · `inv_compras_sincronizar 4a3afc49` · `fe_gastos_por_cuenta c12b7b27` · `fe_ingestar d8c4a232` · `_fe_notas 327633cb` · `fe_ref_efecto 4b67f6f4` · `fe_nota_decidir 14b46630` · `fe_nota_deshacer b94096cd` · `fe_saldos_a_favor 82db7fa2` · `fe_factura_notas_aviso 72cedffa` · `_fe212_ts 6d7805a0` (ronda 3: cambia solo `_fe_notas`) |
| `sha256` (16) | `212_fe_nc_referencia.sql 5dbbcc457400741d` · `212_rollback.sql 4d3517992273f1a2` (ronda 3; el rollback no cambia) |
| Contratos | `src/shared/api/feNotas.contrato212.test.ts` (guarda, vuelta atrás letra por letra, nada de la 211/201 perdido salvo la lista, tabla de códigos TS↔SQL, permisos, nada en Caja) · `src/shared/fe/refEfecto.casos.json` (lo corren vitest y la batería) |

## 3. Pruebas

**Batería** (`scripts/sql/212_pruebas.py`, transacción con ROLLBACK, datos ficticios): **102/102 en Postgres 16 local** (base de
las migraciones del repo hasta la 211 + preludios R38; ronda 3: +N29 anula + informativa (esperado 0, la 08 sin_efecto),
N30 excede + informativa (esperado −2000), N31 saldo a favor con informativa (10000, no 10500), A4 aviso anula + informativa,
N32 «sin efecto» a mano sobre una NC 01 total; el segundo N18e pasa a N18g; ronda 2: +N27, N27b, N28, H27, A3, N18e, N18f; N5 mira también «a
confirmar»: en la ronda 1 la mutación «NC sin efecto a stock» NO mordía N5 —el `nc` caía en «a confirmar» por costo raro y la
prueba solo miraba vigentes—). **27 mutaciones, todas muerden** (`--mutar todas`). Ronda 3: informativa hereda el efecto (orden viejo del CASE) →
N29/N30/N31/A4 · ignora el efecto a mano → N32 · informativa suma → N28/N29/N31/A4 (N27 sola ya no depende de la suma: la
cubre «NC sin efecto a stock»). Ronda 2: informativa suma → N27/N28 ·
informativa baja el esperado del cruce → N27b/N28 · del aviso → A3 · de la FE histórica → H27 · saldos al manager → N18e ·
saldo en el cruce del manager → N18f · gastos salta siempre `_fe_notas` → N4g. Ronda 1: sin mismo emisor →
N8 · consecutivo sin unicidad → N14 · sin espera → N6 · el monto no manda → N1/N10/N13/N14/N15 · sin «excede» → N11 · sin calce
ignorado → N3b · sustituye sin aviso → N19 · no excluir anuladas → N1/N10/N13 · NC sin efecto a stock → N1/N5/N10 · sin tope →
N20 · sin «volvió» → N12 · gastos sin herencia → N4g · saldo ignora «descontado» → N17c · saltar guarda de rol / deshacer
manager → N18a · RLS de referencias abierta → N18b · aviso sin local → A1 · sin guarda md5 → 91. **Staging: NO corrida**
(regla 14: la corre la sesión de CC del dueño con el prompt del PR).

**Medición P2** (`--medir`, semilla de la 211 + 60 notas ficticias en 40 facturas: 1260 FE, 5760 líneas, 600 fotos, 2200
egresos; mediana; **local**, no staging):

| Llamada | Antes (211) | Después (212) | Meta | ¿Cumple? |
|---|---|---|---|---|
| `fe_conciliacion(local, 120)` | 39–42 ms | 57–72 ms | ≤ 1,2× y < 2 s | < 2 s sí · ×1,2 **no** (~+20 ms fijos de `_fe_notas`) |
| `fe_conciliacion(local, 400)` | 41–42 ms | 57–61 ms | ≤ 1,2× y < 3 s | < 3 s sí · ×1,2 **no** |
| `inv_cola(local)` | 419–444 ms | 459–549 ms | ≤ 1,2× y < 3 s | sí (×1,1–1,24) |
| `fe_gastos_por_cuenta(local, mes)` con NC sin cuenta en el mes | 27 ms | 42–51 ms (r2: 40–50, igual: hace falta `_fe_notas`) | ≤ 1,2× y < 1 s | < 1 s sí · ×1,2 **no** |
| `fe_gastos_por_cuenta(local, mes)` **sin** NC sin cuenta (ronda 2) | 21–22 ms | r1: 30–35 ms (×1,48) · **r2: 21–36, mediana 25 ms (×1,14)** | ≤ 1,2× y < 1 s | **sí** (no llama a `_fe_notas`) |
| `inv_compras_sincronizar` 1.ª · 2.ª | 91–95 · 25–34 ms | 86–90 · 30–31 ms | < 3 s · < 1 s | sí |
| `fe_nota_decidir` · `fe_saldos_a_favor` | — | 9–16 · 49–64 ms | < 1 s | sí |
| manager `fe_conciliacion(null, 120)` | 7,5–8 ms | 20–28 ms | (referencia) | — |

Lectura: todo muy por debajo de los techos absolutos; la proporción ×1,2 no se cumple porque las llamadas «antes» duran
decenas de ms y `_fe_notas` agrega un costo fijo de ~8–20 ms (todas las notas, D7). **Lo decide el dueño con la medición de
staging** (la manda la sesión de CC; el PR trae el prompt).

## 4. Lecturas previas en PROD (1-dic, solo lectura, `begin read only`, ref `yiczgdti…` leído antes, solo conteos)

Se corrió el cuerpo de `_fe_notas` como SELECT (con `fe_referencias` armada en la consulta desde `ref_*`, como el backfill):

| Medida | Valor |
|---|---|
| Notas (NC + ND) · filas que va a crear el backfill (NC + facturas con referencia 99/06 a órdenes de compra, ninguna a una factura nuestra) | 30 · **64** |
| Vínculo / efecto | `historica/anula` 8 · `historica/devolucion` 7 · `historica/por_decidir` 3 · `historica/ajuste_precio` 2 · `unida/devolucion` 3 · `unida/anula` 2 · `sin_factura` 2 · `no_cuenta` 3 (2 «revisar» + 1 rechazada/receptor) |
| Facturas anuladas del todo (D3, D7) | **10 facturas anuladas (8 históricas); 5 de ellas con 14 compras vigentes de 11 productos** |
| Movimientos `nc` vigentes hoy · los que siguen (devolución que calza) | **34** vigentes · **15** siguen (los otros 19 quedan «fuera» en el primer «Actualizar») |
| Devoluciones con tope · líneas de devolución que calzan | 0 · 18 |
| Referencias de facturas que «sustituyen» a una factura nuestra (D9) | 0 |
| `cash_movements` · `fe_pago_grupos` · `inv_movimientos` | 2776 · 0 · 4626 |
| Ronda 2 (1-dic ~18:20 -06:00, solo lectura): notas informativas (08/11/17 v4.4; 02 v4.3) | 0 de v4.4 · 1 de v4.3 (02), **sin su factura cargada** → no cambia ningún número de arriba |
| Ronda 3 (orden del CASE: informativa antes de anula/excede) | sin lectura nueva: con 0 informativas unidas en prod (fila de arriba), el cambio de orden no mueve ningún número de §4 |

## 5. Humo antes y después

**Antes del merge (solo lectura):** ledger = 211 · los cinco md5 de §2 iguales · conteos de §4 (`cash_movements`,
`fe_pago_grupos` exactos; anotarlos con la hora).

**Después del merge (Branching):**
1. Ledger: **1 fila** `212` con su `name`; check «Supabase Preview» en success.
2. `fe_referencias` = 64 (+ las que hayan entrado desde la lectura) · `fe_nota_decisiones` = 0.
3. `select vinculo, efecto, count(*) from public._fe_notas(null, null) group by 1, 2` (como postgres, solo lectura) = la fila
   de §4 (± notas nuevas).
4. **Edge `fe-ingesta`:** versión nueva, `verify_jwt = false`, `ezbr_sha256` distinto de `8d47b7ac` (código de `main`); siguen
   entrando FE (bitácora de la ingesta con filas nuevas después del merge). Las 8 Edge restantes: mismo `ezbr_sha256`.
5. Sin «Actualizar» todavía, `inv_movimientos` = igual que antes (la migración no escribe movimientos).
6. **El dueño toca «Actualizar» en «Líneas y costos»** (o la sesión con su JWT): resultado con `anuladas` ≈ 14;
   `inv_movimientos` con `motivo_estado like 'anulada_nc:%'` = **14 (rango 12–16)**; `nc` vigentes = **15 (rango 13–17)**;
   `cash_movements` y `fe_pago_grupos` **iguales** a los de antes (conteo y `max(updated_at)` / huella).
7. Variación del costo de los 11 productos tocados (solo cantidad de productos y % de variación del promedio, sin montos):
   la consulta va en el prompt de la sesión.
8. En la app (validación física): Cruce → una factura con NC dice «Tiene 1 nota de crédito…»; una nota dice «Corrige la
   factura…»; el filtro «Notas por resolver (N)» abre las 2 `sin_factura` + las `por_decidir`.

## 6. Criterios de parada

Cualquiera de estos → se para y se avisa (no se improvisa): ledger con más de una fila o sin la 212 · md5 de la guarda
distintos antes del merge · `cash_movements` o `fe_pago_grupos` cambian · `anulada_nc` fuera de 12–16 o `nc` vigentes fuera de
13–17 después del «Actualizar» · `fe-ingesta` con 401/500 o sin filas nuevas en la bitácora.

## 7. Vuelta atrás

`scripts/sql/212_rollback.sql` (una transacción, con firma): restaura letra por letra los cinco cuerpos (211 y 201), borra las
7 funciones nuevas, **conserva** `fe_referencias` y `fe_nota_decisiones`, y pasa a «fuera» lo que la 212 sacó del costo
(`anulada_nc:%`) para que el primer «Actualizar» viejo lo devuelva («volvio»; batería 92b). En el mismo momento, un PR que
saca el `.sql` de la 212 de `main` **solo si no se aplicó** (si está en el ledger, el `.sql` se queda: regla 10) y revierte el
código de la app (vuelve el parser viejo: la Edge redesplegada deja de mandar `referencias`; `fe_ingestar` viejo no las lee).
Nada que revertir en Caja: no se escribió.

## 8. Orden

1. Sesión de CC del dueño: batería y P2 en **staging** (cuando staging tenga la 211) con el prompt del PR → resultados al PR.
2. Verificador independiente (plata y esquema) sobre el SHA de cabeza.
3. Validación física del dueño (Cruce, Productos, Bandeja con el cajero).
4. Humo «antes» (§5) → firma del dueño sobre el SHA → merge (ventana D1) → humo «después» (§5, puntos 1–5) → «Actualizar»
   (punto 6) → puntos 7–8 → bitácora.

## 9. Firma y bitácora

| Hora (-06:00) | Quién | Qué |
|---|---|---|
| — | — | (pendiente) |

## Bitácora (2-dic)

- **Firma del dueño:** 09:44 CR, sobre `6b0bda7a`.
- **Antes (09:50):** ledger 211; los cinco md5 de la guarda iguales; sin tablas nuevas; `cash_movements` 2785; `fe_pago_grupos` 0; `inv_movimientos` 4626; `nc` vigentes 34.
- **Merge:** 09:50 → `185fcc60` (#423).
- **Después (09:54):** ledger 212 con nombre; `fe_referencias` 64; `fe_nota_decisiones` 0; los 12 md5 «después» iguales a §2; `_fe_notas` por vínculo y efecto igual a §4; `cash_movements`, pagos e `inv_movimientos` iguales; `fe-ingesta` v11 con `ezbr` ≠ `8d47b7ac`, `verify_jwt` false; latido del PoS al día sin error. Las demás Edge se reempaquetaron (código = `main`).
- **Cierres posteriores (2-dic):** §5.6 cerrado 2-dic 10:06 (14 anuladas de 11 productos; `nc` vigentes 34 → 15) · §5.4 cerrado (FE nueva a las 10:16 después del merge) · staging aplicada 2-dic 10:10 (`fe_referencias` 0 por falta de datos, correcto).
- **Pendiente (al momento del merge):** §5.6 «Actualizar» del dueño · §5.7 variación de costo · §5.8 validación física · aplicar la 212 en staging.
- **Excepción P2 aceptada por el dueño:** `fe_conciliacion(local,120)` 1,32× (+27 ms; absoluto muy bajo de 2 s); optimizarla va a la cola.
