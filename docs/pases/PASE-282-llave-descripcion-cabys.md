# Pase a PROD de la mig 282 (llave de la línea de FE por descripción cuando el código comercial es el CABYS) — CON FIRMA

⛔ **DECISIÓN DEL DUEÑO (18-dic: «separar por descripción»):** esquema (`_inv_llave` reemplazada, función y tabla nuevas) y
datos (las reglas vigentes con llave CABYS pasan a una regla por descripción). No se mergea ni se aplica sin su firma por
chat sobre el SHA de cabeza del PR.

Vía: **merge → Branching** (regla 1; sin Edge, sin secretos, sin cron). Rama `claude/llave-descripcion-cabys`.
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma sobre el SHA, Gate verde; verificador
independiente recomendado: esquema + datos). Número 282: 280 y 281 reservadas para otros PRs en curso. **Orden de merge: 280 → 281 → 282**; si alguna de las dos
llega tarde (después de la 282), se renumera por encima (R16). **Validación física:** no hace falta pantalla nueva; lo que cambia lo ve quien
asocia líneas (ver §1, «Qué ve el encargado»).

## 1. Qué pasa y qué no

**Pasa:**
- `_inv_norm_llave(texto)` nueva: `_inv_norm` sin «lote …», «vence/vto/fv/exp … fecha» ni fechas sueltas.
- `_inv_llave` reemplazada (guarda md5 = la de la 208, misma firma): con código comercial vacío o **igual al CABYS**, la
  llave es «d|cabys|descripción|unidad»; con otro código, igual que antes. Además de inv_compras_sincronizar, inv_cola,
  inv_linea_resolver, fe_conciliacion, fe_gastos_por_cuenta e inv_lote_aceptar, la siguen **`_fe_gemelas` y el cruce de
  líneas de `_fe_notas`** (comparan llaves de líneas): el verificador lo midió en prod, sin cambio en sus resultados.
- Lote y fechas: solo un «lote» con forma de código («:»/«#», letra+número o número+1–2 letras que no son una unidad:
  kg, g, gr, ml, l, lt, cl, oz, lb, ud, un; «lote 6 latas» y «lote 6kg» quedan) y
  fechas con forma real (d/m/aaaa con año 19xx/20xx o dd/mm/aa con ceros, con «/», «-» o «.»; aaaa-mm-dd válida).
  «Caja 12/6/24» y «1-3/16» no son fechas. Gemela TS (`llave`, `normalizarLlave`) con prueba
  de contrato contra Postgres (`src/shared/fe/llave282.contrato.json`, generado con `scripts/sql/282_contrato.sql`).
- Las reglas vigentes con llave CABYS se pasan: por cada descripción de las líneas que resolvían nace una regla igual (mismo
  artículo y factor, o misma cuenta; creada por quien creó la vieja) y la vieja queda reemplazada. Bitácora `inv_llave_282`.
  Si ya hay otra regla vigente con la llave nueva: mismo destino → se deja («ya_habia»); **otro destino → la migración
  frena**. Líneas de esa regla con el mismo código pero OTRO CABYS siguen con la llave vieja: la regla vieja **se queda**
  vigente («se_queda»). En prod hoy: 0 «ya_habia» y 0 «se_queda».
- En el cliente, la sugerencia «mismo código, otra unidad» no corre si el código es el CABYS.

**No pasa:** reglas con código propio o sin código (misma llave; guarda), `_inv_norm` y `detalle_norm`, `inv_movimientos`
(no se edita: la próxima sincronización hace lo de siempre en un cambio de regla), `inv_factor_compra` (guarda), costos a
mano, sagrados, `cash_movements` (I5).

**Qué ve el encargado (owner, contador, manager en «🧮 Líneas y costos»):** las líneas nuevas de un proveedor que repite el
CABYS como código salen en «sin asociar» **una por descripción** (antes caían solas en el artículo de la primera); lo ya
asociado sigue igual (mismo artículo, factor y costo).

## 2. Lecturas previas en prod (solo lectura, 18-dic)

| Qué | Valor |
|---|---|
| ledger | 279 |
| md5 `_inv_llave` (sin espacios) | `847949438b92561cd3292e7e1f3f4151` (= 208) |
| reglas vigentes con llave CABYS | 4 de producto + 1 de cuenta (4 proveedores, 77 líneas, 19 descripciones; 67 compras vigentes) |
| reglas «sin código» o líneas que cambiarían de llave por lote/fecha | 0 |
| «factor solo para esta compra» sobre esas reglas | 0 |
| volumen | 6 422 líneas de FE, 464 reglas de producto y 121 de cuenta vigentes |

Esperado al aplicar: `inv_llave_282` con 19 filas «nueva» (0 «ya_habia», 0 «se_queda») (14 + 2 + 1 + 1 de producto, 1 de cuenta); 5 reglas viejas
reemplazadas; 19 nuevas vigentes. Después de la primera sincronización: las 67 compras quedan «reemplazado · regla_nueva» y
nacen 67 iguales (mismo artículo, cantidad y costo; la guarda ×3 no frena: dentro de cada artículo los costos están a menos
de 3 veces).

## 3. Prueba en staging

- Batería `scripts/sql/282_pruebas.py` (una transacción descartada, staging y Postgres 16 local): **20/20**, mutaciones
  m1–m11 y m7c **muerden** (código = CABYS por código, sin quitar lote, sin quitar fechas, lote sin forma de código, fecha sin
  forma real, llave con `_inv_norm`, sin pasar reglas ×2, sin «se_queda», «ya_habia» sin mirar el destino, rollback que
  reactiva la fila vieja). Rollback de punta a punta dentro de la misma transacción (R1–R3).
- **P2 (volumen de prod ×3):** `_inv_llave` sobre 19 300 líneas (todas con lote y fecha, el peor caso) 0,75 s local /
  1,7 s staging (la de la 208: 0,19 s local). `inv_compras_sincronizar` con 6 000 líneas ficticias de un proveedor
  (3 000 compras NUEVAS de una vez) 10,3 s staging / 2,4–4,9 s local; en régimen (sin compras nuevas) 0,9 s local. La primera
  corrida de prod mueve 67 compras, no 3 000. `inv_cola` 6 000 líneas: 6,2 s staging / 3,0 s local (2,7 s con la 208).
- Aplicada en staging el 18-dic (archivo tal cual + fila del ledger `282`); md5 de `_inv_llave` y `_inv_norm_llave` en
  staging = las del archivo (`505a79fe…`, `b8b45d15…`; re-aplicada el 18-dic con la ronda 3).

## 4. Humo antes y después (solo lectura)

Antes: las lecturas de §2. Después: ledger con 1 fila `282`; md5 de las dos funciones como en §3; `inv_llave_282` con las
filas esperadas; 0 reglas vigentes con llave `c|` cuyo código sea el CABYS; cada línea que antes tenía regla tiene una
vigente con su llave nueva al mismo artículo (consulta C7 de la batería, sobre prod).

## 5. Criterios de parada

Cualquier guarda que frene; conteos de §2 distintos el día del pase (re-leer y re-firmar); una línea antes asociada que quede
sin regla.

## 6. Vuelta atrás

`scripts/sql/282_rollback.sql` (en prod, como migración nueva: regla 10): las reglas nuevas quedan reemplazadas y por cada
vieja nace una **copia vigente** (misma llave CABYS, mismo artículo y factor o cuenta); también la «se_queda» se apaga y
nace como copia (ronda 3: si no, la línea que pasó a regla nueva quedaba sin compra vigente, 4 → 3 en staging). No se reactiva la fila vieja: sus
compras quedaron «reemplazado · regla_nueva» y la sincronización solo revive las «fuera» (así quedaban 0 compras vigentes:
hallazgo del verificador, ronda 1). Con la copia, la sincronización hace lo de siempre y las compras vuelven iguales.
`_inv_llave` vuelve exacta a la 208. **Probado de punta a punta** (sync → 282 → sync → rollback → sync) en staging y
local, **con un caso «se_queda»**: compras vigentes de antes = después (8 = 8 en staging), mismo artículo, cantidad,
costo y estado (R3; las versiones viejas del rollback, m10 y m11, hacen caer la prueba). Lo asociado después con llave por descripción (p. ej. el script
de datos de vinos) deja de resolver: se avisa con NOTICE.

## 7. Después del merge (aparte, con su propia firma)

Script de datos de los vinos de un distribuidor (fuera del repo: tiene nombres reales): pasa cada vino de su «surtido» a su
ficha de conteo por la vía de la app (`inv_linea_resolver`), con guardas de ledger 282, conteos y vuelta atrás.

## 8. Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién |
|---|---|---|
| 2026-12-18 | Aplicada en staging (archivo + ledger) | agente |
| | Firma del dueño sobre el SHA | |
| | Merge → Branching; humo después | |
