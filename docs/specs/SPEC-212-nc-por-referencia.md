# SPEC — Nota de crédito por referencia (mig 212)

> **Clase:** SPEC de DISEÑO / DECISIÓN. **No autoriza código**: se construye con la firma del dueño sobre las decisiones de
> §11. **Fecha:** 2026-12-01 (15:45 CR). **Base:** `main` `e7feb68e` (#421; ledger de prod 211). **Migración:** 212 o el
> próximo libre al abrir el PR de construcción (ojo: el «PR 2 de la 211» —lector de fecha y `fe_releer`— también lleva
> migración propia; el que abra primero reserva en `supabase/migraciones-reservadas.json`).
> Continúa [SPEC-servicios-clasificador-211](SPEC-servicios-clasificador-211.md) y
> [SPEC-lineas-y-costos-v2](SPEC-lineas-y-costos-v2.md). **No reabre** lo firmado: las ND no mueven stock y las NC no
> entran al promedio de costo (208) · corte FE histórico 2026-11-01 · la fecha del movimiento de caja es el día de
> registro (regla 11). Mediciones: prod en SOLO LECTURA el 1-dic (`begin read only`, ref verificado antes de cada
> consulta, **solo conteos**: ningún nombre, cédula, clave ni monto salió de la base).

## 0. Base de profundidad — bloque A

1. **Objetivo final y métrica.** Que cada nota de crédito (NC) o de débito (ND) quede unida sola a la factura que corrige
   y que su efecto (anula, devuelve mercadería, corrige el monto) se refleje bien en el cruce, en lo que hay que pagar y
   en el costo, sin que nadie la toque. **Métrica semanal (módulo COMPRAS, se suma a `docs/BASE-PROFUNDIDAD.md`):**
   *% de NC/ND desde el corte unidas solas a su factura y con efecto reconocido sin mano · y cantidad de facturas
   anuladas cuyas compras siguen contando en el costo (meta: 0).* Hoy: unidas por clave **28 de 30 (93 %)**; con efecto
   reconocido **0 de 30** (el código de referencia se guarda y nadie lo lee); facturas anuladas que siguen en el costo: **5**.
2. **Lo que haría el mejor profesional y nadie pidió.** (a) No confiar en el código que puso el proveedor: **9 de las 17
   NC con código 01 «anula» son parciales**; manda el monto y el código solo afina. (b) Exigir **mismo emisor** entre la
   nota y su factura (hoy el cruce no lo exige). (c) Llevar el **saldo a favor por proveedor** (factura ya pagada que
   después recibe una NC) como lista de cobro, sin tocar Caja. (d) Leer **las hasta 10 referencias**, no solo la primera.
   (e) Tratar igual a la cadena «sustituye» (códigos 07, 15 y 16) aunque hoy no haya casos.
3. **Dato más crudo.** Las 30 NC de `fe_comprobantes` de prod (todas desde el 1-jun; 8 desde el corte), sus 56 líneas,
   los 4546 movimientos de `inv_movimientos` y el anexo oficial v4.4. El XML guardado (Storage, `xml_path`) **no se
   puede leer por SQL**: cuántas NC traen más de una referencia queda sin medir hasta la relectura simulada (§7).
4. **Métodos de experto.** Tabla oficial de la nota 9 (códigos de referencia) y de la nota 10 (tipo de documento) del
   anexo «Anexos y Estructuras v4.4» de Hacienda, por versión del XML; cruce de tres vías (pedido/recepción, factura,
   pago) con la nota como cuarta pata; la misma llave de línea de la 208 (`_inv_llave`) para emparejar líneas de la nota
   con las de su factura (medido: calza en 44 de 50 líneas).
5. **Qué demuestra que está bien.** Batería SQL en transacción descartada con mutaciones (§8), contrato TS↔SQL de la
   tabla de códigos, medición P2 con volumen de prod, verificador independiente (plata y esquema) y, después del pase,
   las consultas de §1.3 otra vez en prod: las cifras tienen que dar lo que predice §7.
6. **Causa raíz y otros caminos.** La causa: la referencia se modeló como **cuatro columnas sueltas** de la cabecera
   (`ref_*`, mig 199) y cada función la reinterpreta por su cuenta: `fe_conciliacion` (une por `ref_clave`, sin mirar
   emisor ni código), `inv_compras_sincronizar` (toda NC es «resta stock si su línea tiene regla»), `inv_cola`,
   `fe_gastos_por_cuenta` (resta por línea de la nota) y el emparejamiento histórico de la 211. Mismo problema en: ND,
   facturas que **sustituyen** a otra (07/15/16 → posible doble compra), y el recibo electrónico de pago (código 17).
   Qué más puede romperse: los cuerpos de la 211 se reemplazan con guarda md5; un estado nuevo que la app vieja no conoce
   se muestra «Para revisar» (`cruce.ts`, a propósito), así que el orden app→base no rompe nada.

## 1. Problema, con evidencia

### 1.1 Qué hace hoy el código (`main` @ `e7feb68e`)

- `src/shared/fe/parseFe.ts` lee **solo la primera** `InformacionReferencia` y guarda `ref_tipo_doc`, `ref_clave`,
  `ref_codigo`, `ref_razon` (no la fecha). Una nota sin `Numero` va a «revisar».
- `ref_codigo` y `ref_tipo_doc` **no los usa nadie**: solo aparecen en los `insert` de las migs 199 y 201.
- `fe_conciliacion` (cuerpo vigente: mig 211) une la nota a su factura si `factura.clave = nota.ref_clave`, misma moneda,
  nota leída «ok» y no rechazada, **y las dos dentro de la ventana y después del corte**. **No pide mismo emisor.** La
  factura queda `anulada_nc` si total − NC (+ ND) cae dentro del margen; si no, baja el «esperado». La nota sola queda
  `nota_credito` / `nota_debito`, o «Para revisar» con «nota sin su factura en el período (o en otra moneda)».
- `inv_compras_sincronizar` (211): una línea de NC con regla vigente (mismo proveedor y llave), cantidad y subtotal > 0
  genera un movimiento `nc` con **cantidad negativa**, sea cual sea el código. El promedio solo mira `tipo = 'compra'`
  (firma de la 208: se respeta). **Las compras de una factura `anulada_nc` siguen vigentes y en el promedio.**
- Pagos: el cruce solo avisa `pagada_con_nc_posterior` (pago aprobado antes de que llegara la NC). No hay saldo a favor.

### 1.2 Tabla oficial (verificada el 1-dic contra el PDF de Hacienda)

Nota 9, v4.4: **01** anula · **02 corrige monto** · 04 referencia a otro documento · 05 sustituye provisional por
contingencia · **06 devolución de mercancía** · 07 sustituye comprobante · 08 endosada · **09 NC financiera** · 10 ND
financiera · 11 no domiciliado · **12 NC por exoneración posterior** · **13 anula por error material** · **14 corrige
monto por error material** · 15 sustituye por error material · 16 sustituye rechazado · 17 pago a comprobante · 99 otros.
**El 03 no existe en v4.4.** En v4.3 era 02 = corrige texto y 03 = corrige monto: la tabla se elige por `version_xml`
(29 de 30 NC son 4.4). `InformacionReferencia` se repite de 0 a 10 veces y es obligatoria en NC y ND. `Numero` es la
clave (50) **o** el consecutivo (20) del documento de referencia.

### 1.3 Medidas en prod (1-dic, solo lectura, agregados)

| Medida | Desde 1-jun | Desde el corte (1-nov) |
|---|---|---|
| NC · ND (de 1205 comprobantes; 1 local, 13 emisores con NC) | 30 · 0 | 8 · 0 |
| Con referencia · con clave de 50 dígitos · con otra forma | 30 · 29 · 1 (6 caracteres) | 8 · 8 · 0 |
| Apuntan a una factura que tenemos · que no tenemos | 28 · 2 | 8 · 0 |
| …de otro emisor · otra moneda · otro local | 0 · 0 · 0 | 0 · 0 · 0 |
| …a una factura histórica (anterior al corte) | 21 | 1 |
| Total de la nota = total de la factura (margen de la 207) · parcial · mayor | 11 · 17 · 0 | 3 · 5 · 0 |
| Leídas «ok» · «revisar» · receptor distinto · rechazadas por Hacienda | 27 · 2 · 1 · 1 | (2 de las «revisar» son post-corte, por fecha) |
| Facturas con NC · anuladas del todo · con más de una NC | 27 · 10 · 1 (2 NC) | 7 · 2 · 0 |
| NC emitidas antes que su factura | 0 | 0 |

**Por código (30 NC):** 01 → 17 (7 totales, 9 parciales, 1 sin factura) · 02 → 3 (2 parciales, 1 sin factura) · 04 → 3 ·
06 → 3 · 09 → 2 · 14 → 1 · 99 → 1. **Tres NC declaran `TipoDocIR` 02 o 03 (ND/NC) y la clave apunta a una factura**: el
tipo declarado tampoco es confiable; vale el tipo del documento que tenemos.

**Costos hoy:** 32 movimientos `nc` vigentes, de 13 NC (31 de código 01, 1 de código 06; **0** de 02, 09 y 14: sus líneas
dicen «ajuste…» y no calzan con ninguna regla). **5 facturas anuladas del todo conservan 14 compras vigentes** que
siguen en el promedio. De 50 líneas de NC con factura, **44 tienen la misma llave** que una línea de su factura (y
cantidad ≤). **Pagos:** 0 facturas con NC unidas a un pago agrupado; 1 con foto y pago de Caja. Decisiones a mano sobre
facturas con NC: 0.

## 2. Qué se propone, en corto

1. **Una tabla de referencias** (`fe_referencias`, hasta 10 por comprobante) y **una sola función** que resuelve nota →
   factura y su **efecto**; conciliación, costos, cola y gastos leen de ahí.
2. **El monto manda; el código afina.** Suma de notas ≈ total → anulada. Parcial: 06, o 01/13 → devolución por líneas;
   02, 14, 09, 12 → ajuste de precio (sin stock); el resto → lo decide una persona.
3. **Factura anulada del todo → sus compras salen del costo** (quedan «reemplazado», con vuelta). No es una NC entrando
   al promedio: es una compra que no existió saliendo de él. Va como **D3**.
4. **Nada mueve plata.** Caja y la Bandeja solo muestran avisos; el saldo a favor es una lista de lectura.
5. **Backfill** desde las columnas `ref_*` que ya existen; las referencias 2 a 10, con la relectura del XML.

## 3. Modelo de datos (mig 212)

**`fe_referencias`** — una fila por `InformacionReferencia`, tal cual el XML. La escribe SOLO `fe_ingestar` (Edge, service
role) y el backfill de la migración.

| Columna | Tipo | Nota |
|---|---|---|
| `comprobante_id` · `orden` | uuid FK · smallint 1–10 | PK compuesta |
| `tipo_doc` · `codigo` | text | notas 10 y 9, sin interpretar |
| `numero` | text ≤ 50 | crudo |
| `clave_ref` · `consecutivo_ref` | text | generadas: `numero` si son 50 dígitos / 20 dígitos |
| `fecha_ref` | timestamptz null | `FechaEmisionIR` (no legible → null, no manda a «revisar») |
| `razon` | text ≤ 180 | |

Índices: `(clave_ref) where clave_ref is not null`, `(consecutivo_ref) where consecutivo_ref is not null`. Las columnas
`ref_*` de `fe_comprobantes` se quedan (compatibilidad y vuelta atrás) y siguen llenándose con la primera.

**`fe_nota_decisiones`** — lo que decide una persona sobre una nota (solo inserción, una vigente por nota, como
`fe_cruces`): `comprobante_id` (la nota), `location_id`, `decision` (`unir` · `sin_factura` · `efecto`), `factura_id`
null, `efecto` null (`anula` · `devolucion` · `ajuste_precio` · `sin_efecto`), `nota` (obligatoria), `por`, `rol`, `en`,
`vigente`, `reemplazada_en`. La escriben SOLO `fe_nota_decidir` y `fe_nota_deshacer`.

**Funciones.** `fe_ref_efecto(version, codigo)` (inmutable; gemela TS con contrato) · `_fe_notas(p_local, p_desde)` (set:
nota, factura resuelta, `vinculo`, `efecto`, `origen` auto|manual; **una pasada**, joins por igualdad) ·
`fe_nota_decidir` / `fe_nota_deshacer` · `fe_saldos_a_favor(p_local)` (lectura) · cuerpos nuevos, con guarda md5 sobre los
de la 211, de `fe_conciliacion`, `inv_cola`, `inv_compras_sincronizar` y `fe_gastos_por_cuenta`. `inv_movimientos` **no
cambia de forma** (siguen `compra` y `nc`, cantidad ≠ 0): solo aparecen dos motivos de estado nuevos.

**RLS y permisos.** Las dos tablas: `select` para `authenticated` con la política de la 211 (owner y contador todo;
manager solo sus locales con `_fe211_puede_local`; sin local, nada); `fe_referencias` hereda el local del comprobante
padre (local efectivo si se reclasificó). Sin `insert/update/delete` directos. Decidir: owner y contador (**D8**). `anon`,
nada. **Multi-local:** todo se resuelve por local efectivo; nota y factura en locales distintos → no se unen solas,
`vinculo = 'otro_local'` y decide una persona. Nada asume un solo local.

## 4. Reglas de negocio

**4.1 Unir (en este orden; la primera que da una sola factura gana).** (1) alguna `clave_ref` de la nota = clave de una
factura, tiquete o factura de compra que tenemos. (2) **D2:** `consecutivo_ref` = consecutivo de **una sola** factura del
mismo emisor y local. (3) decisión a mano `unir`. Condiciones siempre: **mismo emisor**, misma moneda, nota «ok», no
rechazada, no «otra empresa» ni «personal». Con varias referencias a facturas distintas: se une a cada una solo si el
código lo permite repartir (anula: cada factura por su total); si no, a mano.

| `vinculo` | Cuándo | Qué pasa |
|---|---|---|
| `unida` | reglas 1–3 | efecto según 4.2 |
| `espera_factura` | la clave no está y la nota tiene ≤ 15 días (**D5**) | sin aviso; se une sola si la factura llega |
| `sin_factura` | pasó el plazo, o `numero` no es clave ni consecutivo | «Para revisar»: unir a mano o «No tenemos esa factura» |
| `historica` | la factura es anterior al corte | como hoy (209): fuera del cruce; para costos, **D7** |
| `otro_emisor` · `otra_moneda` · `otro_local` | la clave existe pero no cumple | **nunca** efecto automático; decide owner o contador |
| `sin_referencia` | nota sin `Numero` | como hoy: «revisar» por lectura |

**NC antes que su factura:** el vínculo se calcula al leer, no se guarda: cuando entra la factura, la nota pasa sola de
`espera_factura` a `unida` y el efecto se aplica en el siguiente «Actualizar». Reingresar el mismo XML no duplica nada.

**4.2 Efecto (monto primero, después el código de `fe_ref_efecto`).**

| Caso | Efecto | Cruce | Stock y costo |
|---|---|---|---|
| Σ notas vigentes ≈ total de la factura (margen de la 207), cualquier código | `anula` | `anulada_nc` (como hoy) | compras de la factura → «reemplazado» (`anulada_nc`); la nota no genera movimiento (**D3**) |
| Parcial, 06 · o 01/13 (**D4**) | `devolucion` | baja el «esperado» | movimiento `nc` negativo **solo** por líneas de la nota que calzan (llave) con una línea de la factura, con el producto y factor de **esa** línea, tope = cantidad comprada. No entra al promedio |
| Parcial, 02 · 14 · 09 · 12 (v4.3: 03) | `ajuste_precio` | baja el «esperado» | **ningún movimiento**. No toca stock ni promedio (firma 208). El monto resta en gastos (4.4) |
| Parcial, 04 · 99 · sin código · línea que no calza | `por_decidir` | baja el «esperado»; la nota a «Para revisar» | nada hasta que owner o contador elija devolución o ajuste de precio |
| 05 · 07 · 15 · 16 (sustituye), en factura o nota | `sustituye` | las dos a «Para revisar» con «¿Reemplaza a …?» | nada automático (**D9**; 0 casos hoy) |
| 08 · 11 · 17 · v4.3 02 (texto) | `sin_efecto` | la nota queda informativa | nada |
| ND (10 u otro) | — | sube el «esperado» (como hoy) | **no mueve stock** (firma 208) |
| Σ notas > total + margen | `excede` | «Para revisar»: «las notas suman más que la factura» | nada |

**4.3 Pagos y «Pagado por Caja».** La 212 **no crea, edita ni borra** movimientos de caja ni uniones de pago. Factura con
pago unido (recepción, grupo o «Pagado por Caja» de la 211) que queda con Σ pagos > esperado → aparece en
`fe_saldos_a_favor` con la diferencia («El proveedor te debe…»); se va sola cuando el esperado y lo pagado vuelven a
calzar o cuando owner o contador la marca «ya lo descontaron» (decisión `efecto`, con nota). Si algún día el proveedor
devuelve plata, eso es un ingreso que el cajero registra como siempre, con la fecha del día (regla 11). `pagada_con_nc_posterior`
se mantiene.

**4.4 Gastos (`fe_gastos_por_cuenta`).** La nota sigue restando en su mes de emisión (como hoy). Cambio: una línea de NC
sin regla propia **hereda la cuenta de la línea de la factura** con la que calza; si es `ajuste_precio` sin línea que
calce, se reparte en proporción a las cuentas de la factura (**D6**). Factura anulada y su nota: suman cero, como hoy.

**4.5 Bandeja y Caja.** Solo lectura: al confirmar o pagar una recepción cuya factura tiene notas, la Bandeja muestra el
total esperado. No bloquea ni cambia el monto que escribe el cajero (**D10**).

## 5. Qué ve cada rol (voseo)

| Rol | Dónde | Qué ve |
|---|---|---|
| Owner · contador | Inventario → Cruce | En la factura: «Tiene 1 nota de crédito: devolución · ₡… · Total a pagar ₡…». En la nota: «Corrige la factura …0001 de Proveedor A» con enlace. Filtro «Notas por resolver» (N) |
| Owner · contador | Ficha de la nota | «¿De qué factura es esta nota?» (lista del mismo emisor) · «No tenemos esa factura» · «¿Qué corrige?» → «Devolvieron mercadería» / «Solo cambió el precio» / «Anula la factura». Nota obligatoria; «Deshacer» siempre visible |
| Owner · contador | Cruce → «Saldos a favor» | «Proveedor A te debe ₡… por la nota …0002 (factura ya pagada)». Botón «Ya lo descontaron» |
| Owner · contador · manager | Líneas y costos | Movimiento «Devolución (NC)» con su factura; compras de factura anulada tachadas: «No cuenta: la factura se anuló con la nota …0002» |
| Manager (su local) | Cruce | Lo mismo, **sin** botones de decidir: «Lo resuelve el dueño o el contador» |
| Cajero | Bandeja | Aviso: «Esta factura tiene una nota de crédito. Total a pagar: ₡…». Nada más |

Estados nuevos en `cruce.ts`: `nota_espera_factura` («Nota: esperando su factura», neutro) y `nota_sin_factura` («Nota
sin su factura», aviso). Guía a actualizar en el PR de construcción: la de Inventario/Compras de `docs/sop-app/`.

## 6. Efecto en lo que ya existe

`fe_conciliacion`: la CTE `nc` pasa a leer `_fe_notas`; se suman `nc_efecto`, `nc_vinculo` y `saldo_a_favor` al JSON; la
factura referida puede estar fuera de la ventana de días (hoy la nota queda «sin su factura» si la factura salió de la
ventana). `inv_cola`: las líneas de NC `ajuste_precio` dejan de ofrecerse como «producto nuevo». `inv_compras_sincronizar`:
tres cambios (compras de anuladas fuera; `nc` solo por devolución y con la regla de la línea de la factura; nada por
ajuste de precio), todo idempotente y con «volvió» si la nota se rechaza, se reclasifica o se deshace la decisión.
Emparejamiento histórico de la 211 (`hn`): lee de `fe_referencias`. **No se toca:** Caja, propinas, sagrados, lector del
correo (Apps Script), `fe_pago_grupos`.

## 7. Backfill

1. **En la migración (SQL puro, sin XML):** una fila `orden = 1` en `fe_referencias` por cada comprobante con `ref_clave`
   o `ref_codigo` (hoy: 30 NC; + las facturas que traigan referencia). Sin fecha de referencia.
2. **Referencias 2–10 y `fecha_ref`:** con el modo «releer» de la Edge (PR 2 de la 211). Primero **simulado**: cuenta
   cuántos XML traen más de una referencia; si es 0, no se relee nada. **Dependencia**, no bloquea el pase.
3. **Costos:** no hay paso aparte: el primer «Actualizar» de «Líneas y costos» aplica las reglas. Esperado en prod (**D7**
   decide el alcance): 14 compras de 5 facturas anuladas → «reemplazado»; de los 32 `nc`, los de facturas anuladas salen
   con ellas y el resto queda igual o cambia de regla a la de la línea de su factura. El PASE lleva el antes/después por
   conteo y el promedio de los productos tocados (solo cantidad de productos y variación %, sin montos).

## 8. Pruebas esperadas (datos ficticios; SQL en transacción descartada, con mutación)

| # | Caso | Esperado |
|---|---|---|
| N1 | NC total, código 01, misma clave | factura `anulada_nc`; sus compras «reemplazado»; 0 movimientos `nc` |
| N2 | NC parcial 06, 1 de 3 cajas, línea que calza | `nc` −1 caja con el producto de la línea de la factura; promedio igual |
| N3 | NC parcial 01 (el caso real más común) | como N2 (o «por decidir» según D4) |
| N4 | NC 02 de 10 % | sin movimiento; esperado −10 %; gastos −10 % en la cuenta de la factura |
| N5 | v4.3 con 02 (texto) y con 03 (monto) | `sin_efecto` · `ajuste_precio` |
| N6 | NC llega antes que su factura | `espera_factura` → al entrar la factura, `unida` sola; idempotente |
| N7 | NC con clave que no tenemos, día 16 | `nota_sin_factura`; «unir a mano» la deja `unida` (origen manual); «deshacer» vuelve |
| N8 | Clave de una factura de **otro emisor** | no une, no anula, no toca costos |
| N9 | Otra moneda · otro local | no une sola |
| N10 | Dos NC parciales que suman el total | `anulada_nc` |
| N11 | Σ NC > total | «Para revisar», sin efecto |
| N12 | NC rechazada por Hacienda después | las compras «vuelven» (`volvio`) |
| N13 | NC de factura histórica | fuera del cruce; costos según D7 |
| N14 | `Numero` = consecutivo de 20, una sola factura del emisor · dos facturas | une · no une |
| N15 | NC con 3 referencias (2 facturas) | 3 filas en `fe_referencias`; reparte solo si anula |
| N16 | ND | sube el esperado; 0 movimientos |
| N17 | Factura pagada + NC posterior | aparece en saldos a favor; **0 filas nuevas o cambiadas en `cash_movements` y `fe_pago_grupos`** (se compara el conteo y el `max(updated_at)`) |
| N18 | Manager de otro local · manager sin local · cajero · anon | 42501 al decidir; no ve filas ajenas |
| N19 | Código 16 en una factura | las dos «¿Reemplaza a…?»; sin efecto |
| N20 | Devolución mayor a lo comprado | tope en la cantidad comprada + «Para revisar» |

Contrato: la tabla `codigo × versión → efecto` es **un** JSON que corren vitest y SQL (falla si difieren). Parser: 0, 1 y
10 referencias; la 11.ª se ignora con motivo; `TipoDoc` de v4.3. Mutaciones mínimas: quitar «mismo emisor» (cae N8),
quitar el tope (N20), dejar pasar `ajuste_precio` a stock (N4), no excluir anuladas (N1), saltar la guarda de rol (N18).

**Medición P2** (staging, semilla de la 211 + 60 notas ficticias en 40 facturas, 3 corridas, mediana, como `authenticated`
de owner y de manager; `explain (analyze, buffers)` en el PR):

| Llamada | Meta |
|---|---|
| `fe_conciliacion(local, 120)` · `(local, 400)` | ≤ 1,2× el «antes» y < 2 s · < 3 s |
| `inv_cola(local)` · `fe_gastos_por_cuenta(local, mes)` | ≤ 1,2× el «antes» y < 3 s · < 1 s |
| `inv_compras_sincronizar(local)` 1.ª · 2.ª | < 3 s · < 1 s |
| `fe_nota_decidir` · `fe_saldos_a_favor` | < 1 s cada una |

## 9. Riesgos

| Riesgo | Mitigación |
|---|---|
| Sacar del costo compras que sí existieron (nota mal emitida) | solo con Σ ≈ total, mismo emisor y nota «ok»; se ve tachado con el motivo; «volvió» automático; **D3** permite que sea a mano |
| Devolución aplicada a la línea equivocada | solo por llave idéntica y con tope; el resto, «por decidir» |
| Código mal puesto por el proveedor (medido: 9 de 17) | el monto manda; **D4** |
| Tres cuerpos grandes reemplazados (conciliación, cola, sincronizar) | guarda md5 sobre la 211, P2, verificador independiente, tope de 3 rondas |
| La app vieja recibe estados nuevos | ya cae en «Para revisar» (`estadoFe`); se despliega app y base en el mismo merge |
| Choque de número con el PR 2 de la 211 | reservar al abrir; el segundo toma el siguiente |

## 10. Vuelta atrás

`scripts/sql/212_rollback.sql`: restaura los cuatro cuerpos de la 211 (texto guardado en el rollback), borra las funciones
nuevas y **conserva** `fe_referencias` y `fe_nota_decisiones` (datos de personas; quedan sin uso). Un «Actualizar» con los
cuerpos viejos deja `inv_movimientos` como antes: los `anulada_nc` vuelven por el camino «volvió». Nada que revertir en
Caja porque nada se escribió ahí. El `.sql` de la 212 no se borra del repo (regla 10).

## 11. Decisiones para el dueño

| # | Decisión | Opciones | Recomendación | ¿Firma? |
|---|---|---|---|---|
| D1 | Dónde vive la referencia | **A** tabla `fe_referencias` (hasta 10) + una función que resuelve · **B** seguir con las columnas `ref_*` y solo leer el código | **A** | sí (esquema) |
| D2 | Unir por consecutivo cuando no viene la clave | **A** sí, si hay una sola factura de ese emisor y local · **B** solo por clave; el resto a mano | **A** (hoy 0–1 casos; cuesta poco) | sí |
| D3 | Factura anulada del todo: ¿sus compras salen solas del costo? | **A** solas, con el motivo a la vista y vuelta automática · **B** se proponen y las confirma owner o contador · **C** como hoy (siguen contando) | **A** (5 facturas, 14 compras hoy) | **sí (costos)** |
| D4 | NC parcial con código 01/13 «anula» | **A** se trata como devolución por las líneas que calzan · **B** siempre «por decidir» | **A**; lo que no calza, a mano | sí |
| D5 | Días que una nota espera a su factura sin avisar | 7 · **15** · 30 | **15** (igual que la ventana «antes» de la 207) | sí |
| D6 | Cuenta de gastos de una NC sin regla propia | **A** hereda la de la línea de su factura (o proporcional) · **B** queda «sin cuenta» hasta asignarla | **A** | sí (consultar al contador) |
| D7 | Alcance del efecto en costos | **A** todas las notas cargadas (desde 1-jun), porque el costo ya usa las históricas (209) · **B** solo notas desde el corte | **A**; el cruce y los pagos siguen solo desde el corte | **sí (dato en prod)** |
| D8 | Quién decide una nota a mano | owner y contador · también el manager de su local | **owner y contador** (el manager ve) | sí (permisos) |
| D9 | Facturas que «sustituyen» a otra (07/15/16) | **A** aviso «¿Reemplaza a…?» y decide una persona · **B** dejarlo afuera de la 212 | **A**, sin efecto automático | no |
| D10 | Aviso al cajero en la Bandeja | **A** aviso con el total a pagar, sin bloquear · **B** nada en la Bandeja | **A** (lleva validación física) | sí (lo ve el personal) |
| D11 | Entrega | **A** un PR (mig 212 + parser + pantallas + guía) y la relectura con el PR 2 de la 211 · **B** esperar la Edge «releer» y todo junto | **A** | sí (orden de pase) |

## 11 bis. Firma de diseño del dueño (1-dic-2026, ~15:50 CR, por el chat)
- **D1–D11 firmadas tal como las recomienda la §11.** D3 y D7 (costos) quedan firmadas como diseño; la migración y el backfill en prod llevan su propia firma sobre el SHA, con batería y medición P2 en staging.
- D6: hereda la cuenta de su factura; queda la consulta al contador (no bloquea la construcción).
- **Numeración:** la NC por referencia es la **212**; el PR 2 de la 211 toma la **213**.

## 12. Qué queda afuera y qué no se verificó

- **Afuera:** bajar el costo por una NC de precio (lo impide la firma de la 208; si se quiere, es reabrirla aparte) ·
  recibo electrónico de pago como evidencia de pago · aviso de «rechazado por Hacienda» al contador · alta de proveedor.
- **No verificado:** cuántas NC traen más de una referencia (el XML no se lee por SQL) · el XSD (se usó el PDF oficial) ·
  `fe_conciliacion` no se ejecutó en prod (pide rol de la app): los estados de §1.3 se recalcularon con sus mismas reglas ·
  nada se corrió en staging · la tabla v4.3 (02 texto / 03 monto) sale de la norma anterior, no del PDF de hoy.

## Anexo A — Contraste con la entrega del auditor (G-017 y G-016 v2)

| Dice la entrega | En el repo / prod |
|---|---|
| «Las NC **siempre** restan stock» (hallazgo 266) | Solo si la línea de la nota tiene regla vigente del mismo proveedor y llave. En prod: 32 movimientos de 13 de las 30 NC, y **ninguno** de códigos 02, 09 o 14. El daño medido es otro: 5 facturas anuladas siguen en el promedio |
| 02/09/14 → movimiento de «ajuste de costo» con cantidad 0 y promedio −10 % | Choca con la firma de la 208 (NC fuera del promedio) y con `inv_movimientos` (`cantidad <> 0`, tipos `compra` y `nc`) |
| 01 → reemplaza los movimientos de la factura | 9 de las 17 NC con 01 son parciales: el código solo no alcanza |
| ND → ajuste de costo hacia arriba | Fuera de alcance (firma 208); 0 ND en prod |
| `ref_codigo` no lo usa nadie · se lee solo la primera referencia · tabla de la nota 9 | **Coincide** (verificado). Las líneas citadas se corrieron: el lector está en `parseFe.ts` 233–264 y los cuerpos vigentes en la mig 211 |
| El cruce une por `ref_clave` | Coincide; no dice que **no se exige mismo emisor** ni que las dos tienen que estar en la ventana |
| Tabla `fe_referencias` (comprobante, clave, código, tipo) | Se adopta, con `orden`, `numero` crudo, consecutivo, fecha y razón |
| G-016 v2: 11 correos con NC en 90 días; un emisor manda cada NC dos veces | Compatible con prod (la idempotencia por clave lo absorbe); no se pudo contrastar el número exacto |
